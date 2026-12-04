"""IPAM-lite: feste IP-Reservierungen, freie-Adresse-Suche und Zuweisung mit Live-Verify.

- :func:`parse_fixed_list` parst die manuell gepflegte Fixed-IP-Textliste (mit ihren Eigenheiten:
  ``--`` = stillgelegt, ``???`` = unklar, namenlose Reserve-Slots, Oktett-Normalisierung ``.09``).
- :func:`used_ips` vereint alle belegten IPs aus Reservierungen **und** dem gesamten Inventar
  (Device/PhysicalServer/StorageDevice/VirtualServer/ARP/Host).
- :func:`free_ips` liefert die nächsten freien Adressen eines Subnetzes.
- :func:`allocate` wählt die erste freie Adresse, verifiziert sie **live über die FortiGate-ARP-
  Tabelle** des Standorts und legt die Reservierung an (mit Audit-Log).
"""

import asyncio
import collections
import ipaddress
import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from netbuddy.adapters import connect
from netbuddy.db.models import (
    ArpEntry,
    Credential,
    Device,
    DeviceCredential,
    DeviceType,
    Host,
    IpReservation,
    IpReservationStatus,
    PhysicalServer,
    StorageDevice,
    User,
    VirtualServer,
)
from netbuddy.services.audit import audit
from netbuddy.services.sites_net import site_for_ip

# Zonen-Heuristik je 3-Oktett-Präfix (erste passende gewinnt).
_ZONE_PREFIXES: list[tuple[str, str]] = [
    ("10.120.20.", "server"),
    ("10.121.20.", "server"),
    ("10.250.21.", "oob"),
    ("10.121.21.", "oob"),
    ("10.120.10.", "infra"),
    ("10.121.10.", "infra"),
    ("10.120.11.", "machine"),
    ("192.168.248.", "dmz"),
    ("192.168.221.", "storage"),
    ("192.168.222.", "storage"),
    ("192.168.241.", "storage"),
    ("62.204.100.", "external"),
]

_LINE_IP = re.compile(r"^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b(.*)$")


def zone_for_ip(ip: str) -> str:
    for prefix, zone in _ZONE_PREFIXES:
        if ip.startswith(prefix):
            return zone
    return "unknown"


@dataclass
class ParsedEntry:
    ip: str
    hostname: str | None
    status: IpReservationStatus
    zone: str
    notes: str | None


def _normalize_ip(a: str, b: str, c: str, d: str) -> str | None:
    """``.09`` → ``.9``; ungültige Oktette (>255) → None."""
    try:
        octets = [int(x) for x in (a, b, c, d)]
    except ValueError:
        return None
    if any(o < 0 or o > 255 for o in octets):
        return None
    return ".".join(str(o) for o in octets)


def parse_fixed_list(text: str) -> tuple[list[ParsedEntry], list[str]]:
    """Parst die Textliste. Rückgabe: (Einträge, Konflikt-Meldungen).

    Doppelte IPs → erster gewinnt, weitere als Konflikt gemeldet (nicht still verworfen).
    """
    entries: list[ParsedEntry] = []
    conflicts: list[str] = []
    seen: dict[str, str] = {}  # ip -> erste Quelle (Label)
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        decommissioned = False
        if line.startswith("--"):
            decommissioned = True
            line = line[2:].strip()
        m = _LINE_IP.match(line)
        if not m:
            continue  # Section-/Rauschzeile ohne IP am Zeilenanfang
        ip = _normalize_ip(m.group(1), m.group(2), m.group(3), m.group(4))
        if ip is None:
            continue
        label = (m.group(5) or "").strip()
        if ip in seen:
            conflicts.append(
                f"{ip}: doppelt ('{seen[ip]}' vs '{label or '—'}') — erster übernommen"
            )
            continue
        seen[ip] = label

        hostname: str | None
        notes: str | None = None
        if decommissioned:
            status = IpReservationStatus.FREE
            hostname = label[:255] or None
            notes = "stillgelegt"
        elif label == "???":
            status = IpReservationStatus.UNKNOWN
            hostname = None
            notes = "unklar (???)"
        elif not label:
            status = IpReservationStatus.RESERVED
            hostname = None
        else:
            status = IpReservationStatus.ACTIVE
            hostname = label[:255]
        entries.append(
            ParsedEntry(ip=ip, hostname=hostname, status=status, zone=zone_for_ip(ip), notes=notes)
        )
    return entries, conflicts


# --- Import ------------------------------------------------------------------------------------


class ImportPreviewRow(BaseModel):
    ip: str
    hostname: str | None
    zone: str
    status: str
    action: str  # "anlegen" | "aktualisieren"
    notes: str | None


class ImportSummary(BaseModel):
    dry_run: bool
    created: list[str] = []
    updated: list[str] = []
    conflicts: list[str] = []
    rows: list[ImportPreviewRow] = []


async def import_fixed_list(session: AsyncSession, text: str, *, dry_run: bool) -> ImportSummary:
    """Importiert die Textliste (idempotent, Upsert per IP). ``dry_run`` = nur Preview."""
    parsed, conflicts = parse_fixed_list(text)
    existing = {
        str(r.ip): r
        for r in (
            await session.execute(select(IpReservation).where(IpReservation.deleted_at.is_(None)))
        ).scalars()
    }
    summary = ImportSummary(dry_run=dry_run, conflicts=conflicts)
    for e in parsed:
        row = existing.get(e.ip)
        action = "aktualisieren" if row is not None else "anlegen"
        summary.rows.append(
            ImportPreviewRow(
                ip=e.ip,
                hostname=e.hostname,
                zone=e.zone,
                status=e.status.value,
                action=action,
                notes=e.notes,
            )
        )
        site_id = await site_for_ip(session, e.ip)
        if row is None:
            summary.created.append(e.ip)
            if not dry_run:
                session.add(
                    IpReservation(
                        ip=e.ip,
                        hostname=e.hostname,
                        site_id=site_id,
                        zone=e.zone,
                        status=e.status,
                        notes=e.notes,
                        source="manual-list",
                    )
                )
        else:
            summary.updated.append(e.ip)
            if not dry_run:
                row.hostname = e.hostname
                row.site_id = site_id
                row.zone = e.zone
                row.status = e.status
                if e.notes:
                    row.notes = e.notes
    if not dry_run:
        await session.flush()
    return summary


# --- Freie-IP-Logik ----------------------------------------------------------------------------


def _in_net(ip: str, net: ipaddress.IPv4Network | ipaddress.IPv6Network) -> bool:
    try:
        return ipaddress.ip_address(ip) in net
    except ValueError:
        return False


async def used_ips(session: AsyncSession, cidr: str) -> set[str]:
    """Alle belegten IPs innerhalb ``cidr`` (Reservierungen active/reserved + gesamtes Inventar)."""
    net = ipaddress.ip_network(cidr, strict=False)
    ips: set[str] = set()

    # Reservierungen (frei zählt NICHT als belegt)
    for (ip,) in (
        await session.execute(
            select(IpReservation.ip).where(
                IpReservation.deleted_at.is_(None),
                IpReservation.status.in_(
                    [IpReservationStatus.ACTIVE, IpReservationStatus.RESERVED]
                ),
            )
        )
    ).all():
        if ip:
            ips.add(str(ip))

    # Device (nur mgmt_ip)
    for (ip,) in (
        await session.execute(select(Device.mgmt_ip).where(Device.deleted_at.is_(None)))
    ).all():
        if ip:
            ips.add(str(ip))

    # PhysicalServer + StorageDevice: mgmt_ip, reachable_ip, ip_addresses
    for model in (PhysicalServer, StorageDevice):
        for mg, rc, addrs in (
            await session.execute(
                select(model.mgmt_ip, model.reachable_ip, model.ip_addresses).where(
                    model.deleted_at.is_(None)
                )
            )
        ).all():
            if mg:
                ips.add(str(mg))
            if rc:
                ips.add(str(rc))
            for a in addrs or []:
                ips.add(str(a))

    # VirtualServer: ip_addresses
    for (addrs,) in (
        await session.execute(
            select(VirtualServer.ip_addresses).where(VirtualServer.deleted_at.is_(None))
        )
    ).all():
        for a in addrs or []:
            ips.add(str(a))

    # ARP + Host (keine Soft-Delete-Spalte)
    for (ip,) in (await session.execute(select(ArpEntry.ip_address))).all():
        if ip:
            ips.add(str(ip))
    for (ip,) in (await session.execute(select(Host.ip_address))).all():
        if ip:
            ips.add(str(ip))

    return {ip for ip in ips if _in_net(ip, net)}


async def free_ips(
    session: AsyncSession, cidr: str, *, limit: int = 20, start: str | None = None
) -> list[str]:
    """Nächste freie Host-Adressen in ``cidr`` (ohne ``.1``-Gateway und belegte)."""
    net = ipaddress.ip_network(cidr, strict=False)
    used = await used_ips(session, cidr)
    gateway = net.network_address + 1  # Konvention: .1 = Gateway
    start_addr = None
    if start:
        try:
            start_addr = ipaddress.ip_address(start)
        except ValueError:
            start_addr = None
    out: list[str] = []
    for host in net.hosts():
        if host == gateway:
            continue
        if start_addr is not None and int(host) < int(start_addr):
            continue
        s = str(host)
        if s in used:
            continue
        out.append(s)
        if len(out) >= limit:
            break
    return out


# --- Live-Verify über FortiGate ----------------------------------------------------------------


async def _site_firewall_arp(
    session: AsyncSession, site_id: uuid.UUID | None
) -> tuple[set[str], str]:
    """(IP-Set der FortiGate-ARP-Tabelle des Standorts, Status). Leeres Set = kein Check möglich."""
    if site_id is None:
        return set(), "no-site"
    device = (
        (
            await session.execute(
                select(Device).where(
                    Device.site_id == site_id,
                    Device.adapter_id == "fortigate",
                    Device.device_type == DeviceType.FIREWALL,
                    Device.deleted_at.is_(None),
                    Device.enabled.is_(True),
                )
            )
        )
        .scalars()
        .first()
    )
    if device is None:
        return set(), "no-firewall"
    cred = await _load_api_credential(session, device)
    if cred is None:
        return set(), "no-credential"
    try:
        adapter, transport = connect(device, cred)
        async with transport:
            arp = await adapter.get_arp()
        return {a.ip_address for a in arp}, "ok"
    except Exception as exc:
        return set(), f"arp-unavailable:{type(exc).__name__}"


async def _load_api_credential(session: AsyncSession, device: Device) -> Credential | None:
    dcs = (
        (
            await session.execute(
                select(DeviceCredential).where(
                    DeviceCredential.device_id == device.id,
                    DeviceCredential.deleted_at.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    creds: list[Credential] = []
    for dc in dcs:
        c = await session.get(Credential, dc.credential_id)
        if c is not None and c.deleted_at is None:
            creds.append(c)
    for c in creds:  # API-Credential (base_url) bevorzugen
        if c.base_url:
            return c
    return creds[0] if creds else None


async def _ping(ip: str) -> bool | None:
    """True = antwortet (belegt), False = keine Antwort (frei), None = Ping nicht möglich."""
    try:
        proc = await asyncio.create_subprocess_exec(
            "ping",
            "-c",
            "1",
            "-W",
            "1",
            ip,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
    except (FileNotFoundError, PermissionError, OSError):
        return None
    try:
        async with asyncio.timeout(2.5):
            rc = await proc.wait()
    except TimeoutError:
        proc.kill()
        return False
    return rc == 0


async def server_subnet_for_site(session: AsyncSession, site_id: uuid.UUID) -> str | None:
    """Dominantes /24 unter den ``server``-Reservierungen eines Standorts (= dessen Server-LAN)."""
    rows = (
        await session.execute(
            select(IpReservation.ip).where(
                IpReservation.site_id == site_id,
                IpReservation.deleted_at.is_(None),
                IpReservation.zone == "server",
            )
        )
    ).all()
    counts = collections.Counter(_slash24(str(ip)) for (ip,) in rows if _slash24(str(ip)))
    return counts.most_common(1)[0][0] if counts else None


class AllocationError(Exception):
    """Keine freie Adresse (ggf. nach Live-Verify/Ping) verfügbar."""


async def allocate(
    session: AsyncSession,
    *,
    cidr: str,
    hostname: str,
    zone: str | None = None,
    actor: User | None = None,
    do_live_verify: bool = True,
    do_ping: bool = True,
) -> IpReservation:
    """Freie Adresse wählen, live verifizieren (FortiGate-ARP + ICMP-Ping), anlegen (Audit)."""
    net = ipaddress.ip_network(cidr, strict=False)
    site_id = await site_for_ip(session, str(net.network_address + 1))
    arp_ips: set[str] = set()
    arp_status = "skipped"
    if do_live_verify:
        arp_ips, arp_status = await _site_firewall_arp(session, site_id)

    candidates = await free_ips(session, cidr, limit=50)
    chosen: str | None = None
    ping_status = "skipped"
    for ip in candidates:
        if ip in arp_ips:  # live belegt (ARP), obwohl in NetBuddy unbekannt
            continue
        if do_ping:
            replied = await _ping(ip)
            if replied is True:  # antwortet -> belegt, nächster Kandidat
                continue
            ping_status = "no-reply" if replied is False else "unavailable"
        chosen = ip
        break
    if chosen is None:
        raise AllocationError(
            f"Keine freie Adresse in {cidr} (ARP: {arp_status}, Ping: {ping_status})"
        )

    now = datetime.now(UTC)
    verified = f"arp:{arp_status}|ping:{ping_status}"[:32]
    row = IpReservation(
        ip=chosen,
        hostname=hostname,
        site_id=site_id or await site_for_ip(session, chosen),
        zone=zone or zone_for_ip(chosen),
        status=IpReservationStatus.ACTIVE,
        source="allocated",
        last_verified_at=now if (do_live_verify or do_ping) else None,
        verified_result=verified if (do_live_verify or do_ping) else None,
    )
    session.add(row)
    await session.flush()
    await audit(
        session,
        actor,
        "ip.allocate",
        chosen,
        {"hostname": hostname, "cidr": cidr, "arp": arp_status, "ping": ping_status},
    )
    return row


# --- Abgleich gegen die Serverliste (physical/virtual) -----------------------------------------


class MatchRow(BaseModel):
    ip: str
    hostname: str | None


class ServerRow(BaseModel):
    ip: str
    kind: str
    name: str


class MatchReport(BaseModel):
    reservations: int
    matched: int
    matched_by_ip: int
    matched_by_name: int
    server_unmatched: list[MatchRow] = []  # server-artige Reservierung ohne Inventar-Treffer
    servers_not_in_list: list[ServerRow] = []  # Inventar-Server im Server-Netz, nicht in der Liste


def _norm_name(n: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (n or "").lower())


def _slash24(ip: str) -> str:
    p = ip.split(".")
    return f"{p[0]}.{p[1]}.{p[2]}.0/24" if len(p) == 4 else ""


async def match_servers(session: AsyncSession) -> MatchReport:
    """Reservierungen gegen physical/virtual Server (vCenter) abgleichen.

    Setzt je Treffer ``fqdn`` + ``linked_server_id``/``linked_server_kind`` (Querlink); Treffer per
    IP (autoritativ), sonst per eindeutigem Namen. Liefert einen Reconciliation-Report.
    """
    res = (
        (await session.execute(select(IpReservation).where(IpReservation.deleted_at.is_(None))))
        .scalars()
        .all()
    )
    phys = (
        (await session.execute(select(PhysicalServer).where(PhysicalServer.deleted_at.is_(None))))
        .scalars()
        .all()
    )
    virt = (
        (await session.execute(select(VirtualServer).where(VirtualServer.deleted_at.is_(None))))
        .scalars()
        .all()
    )

    # IP -> (kind, id, display, dns)
    ipidx: dict[str, tuple[str, uuid.UUID, str, str | None]] = {}
    for p in phys:
        for ip in filter(None, [str(p.mgmt_ip) if p.mgmt_ip else None, *(p.ip_addresses or [])]):
            ipidx.setdefault(ip, ("physical", p.id, p.hostname, p.dns_name))
    for v in virt:
        for ip in v.ip_addresses or []:
            ipidx.setdefault(str(ip), ("virtual", v.id, v.name, v.dns_name))

    # Name -> Eintrag; mehrdeutige Namen ausschließen (nicht verlinken)
    nameidx: dict[str, tuple[str, uuid.UUID, str, str | None]] = {}
    ambiguous: set[str] = set()

    def _add_name(key: str, entry: tuple[str, uuid.UUID, str, str | None]) -> None:
        if not key:
            return
        if key in nameidx and nameidx[key][1] != entry[1]:
            ambiguous.add(key)
        else:
            nameidx[key] = entry

    for p in phys:
        entry = ("physical", p.id, p.hostname, p.dns_name)
        _add_name(_norm_name(p.hostname), entry)
        if p.dns_name:
            _add_name(_norm_name(p.dns_name.split(".")[0]), entry)
    for v in virt:
        entry = ("virtual", v.id, v.name, v.dns_name)
        _add_name(_norm_name(v.name.split(".")[0]), entry)
        if v.dns_name:
            _add_name(_norm_name(v.dns_name.split(".")[0]), entry)

    resips = {str(r.ip) for r in res}
    server_subnets = {_slash24(str(r.ip)) for r in res if r.zone == "server"}

    # DNS-Suffix je Standort aus vorhandenen FQDNs ableiten (z.B. Sulgen -> bls.local),
    # um den vollen Domainnamen auch an VM-Namen ohne dns_name anzuhängen.
    dom_by_site: dict[uuid.UUID | None, collections.Counter[str]] = collections.defaultdict(
        collections.Counter
    )
    for p in phys:
        if p.dns_name and "." in p.dns_name:
            dom_by_site[p.site_id][p.dns_name.split(".", 1)[1].lower()] += 1
    for v in virt:
        if v.dns_name and "." in v.dns_name:
            dom_by_site[v.site_id][v.dns_name.split(".", 1)[1].lower()] += 1
    site_domain = {
        sid: counter.most_common(1)[0][0] for sid, counter in dom_by_site.items() if counter
    }

    def _make_fqdn(dns: str | None, display: str, site_id: uuid.UUID | None) -> str:
        if dns and "." in dns:
            return dns  # echter FQDN aus dem Inventar
        base = dns or display
        if base and "." not in base and site_domain.get(site_id):
            return f"{base.lower()}.{site_domain[site_id]}"  # Suffix anhängen
        return base

    report = MatchReport(reservations=len(res), matched=0, matched_by_ip=0, matched_by_name=0)
    for r in res:
        ip = str(r.ip)
        hit = ipidx.get(ip)
        by_ip = hit is not None
        if hit is None and r.hostname:
            key = _norm_name(r.hostname)
            if key not in ambiguous:
                hit = nameidx.get(key)
        if hit is not None:
            kind, sid, display, dns = hit
            r.fqdn = _make_fqdn(dns, display, r.site_id)
            r.linked_server_id = sid
            r.linked_server_kind = kind
            report.matched += 1
            if by_ip:
                report.matched_by_ip += 1
            else:
                report.matched_by_name += 1
        else:
            r.fqdn = None
            r.linked_server_id = None
            r.linked_server_kind = None
            name = _norm_name(r.hostname)
            looks_server = r.zone == "server" and not any(
                x in name for x in ("drac", "storage", "computer")
            )
            if looks_server:
                report.server_unmatched.append(MatchRow(ip=ip, hostname=r.hostname))

    for ip, (kind, _sid, display, _dns) in ipidx.items():
        if _slash24(ip) in server_subnets and ip not in resips:
            report.servers_not_in_list.append(ServerRow(ip=ip, kind=kind, name=display))

    report.server_unmatched.sort(key=lambda m: ipaddress.ip_address(m.ip))
    report.servers_not_in_list.sort(key=lambda m: ipaddress.ip_address(m.ip))
    await session.flush()
    return report
