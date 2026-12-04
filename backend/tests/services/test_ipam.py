"""Tests für IPAM: Parser-Edgecases, used/free-Logik, allocate ohne Live-Verify."""

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from netbuddy.db.models import (
    Device,
    DeviceType,
    IpReservation,
    IpReservationStatus,
    PhysicalServer,
    VirtualServer,
)
from netbuddy.services import ipam

SAMPLE = """
10.120.20.09 BLS-RootCA
10.120.20.10 BLS-SRV-DC10
--10.120.20.41 BLS-SRV-RTMWEB
10.120.20.96 ???
10.120.10.31
DMZ
192.168.248.1     Firewall
ö Huawei StorageA
192.168.222.10 Huawei StorageA
192.168.222.10 Huawei StorageB
"""


def test_parse_fixed_list_edgecases() -> None:
    entries, conflicts = ipam.parse_fixed_list(SAMPLE)
    by_ip = {e.ip: e for e in entries}

    # Oktett-Normalisierung .09 -> .9
    assert "10.120.20.9" in by_ip
    assert by_ip["10.120.20.9"].hostname == "BLS-RootCA"
    assert by_ip["10.120.20.9"].status == IpReservationStatus.ACTIVE
    assert by_ip["10.120.20.9"].zone == "server"

    # '--' => stillgelegt/frei
    assert by_ip["10.120.20.41"].status == IpReservationStatus.FREE
    assert by_ip["10.120.20.41"].notes == "stillgelegt"

    # '???' => unknown, kein Hostname
    assert by_ip["10.120.20.96"].status == IpReservationStatus.UNKNOWN
    assert by_ip["10.120.20.96"].hostname is None

    # Namenloser Slot => reserved
    assert by_ip["10.120.10.31"].status == IpReservationStatus.RESERVED
    assert by_ip["10.120.10.31"].hostname is None
    assert by_ip["10.120.10.31"].zone == "infra"

    # Zone-Heuristik DMZ
    assert by_ip["192.168.248.1"].zone == "dmz"

    # Section-/Rauschzeilen ignoriert
    assert all(e.ip not in ("DMZ", "admin") for e in entries)

    # Duplikat gemeldet, nicht still verworfen
    assert any("192.168.222.10" in c for c in conflicts)
    assert by_ip["192.168.222.10"].hostname == "Huawei StorageA"  # erster gewinnt


@pytest.mark.asyncio
async def test_free_ips_excludes_used_and_gateway(db_session: AsyncSession) -> None:
    # belegte Adressen aus verschiedenen Quellen
    db_session.add(
        Device(
            hostname="sw1",
            mgmt_ip="10.120.20.10",
            vendor="dell",
            device_type=DeviceType.SWITCH,
            adapter_id="dell_os6",
        )
    )
    db_session.add(PhysicalServer(hostname="srv", mgmt_ip="10.120.20.11"))
    db_session.add(
        IpReservation(ip="10.120.20.12", hostname="x", status=IpReservationStatus.ACTIVE)
    )
    # frei-markierte zählt NICHT als belegt
    db_session.add(
        IpReservation(ip="10.120.20.13", hostname="alt", status=IpReservationStatus.FREE)
    )
    await db_session.flush()

    free = await ipam.free_ips(db_session, "10.120.20.0/24", limit=10)
    assert "10.120.20.1" not in free  # Gateway-Konvention
    assert "10.120.20.10" not in free  # Device
    assert "10.120.20.11" not in free  # PhysicalServer
    assert "10.120.20.12" not in free  # aktive Reservierung
    assert "10.120.20.13" in free  # stillgelegt => wieder frei
    assert "10.120.20.2" in free  # erste echte freie


@pytest.mark.asyncio
async def test_allocate_without_live_verify(db_session: AsyncSession) -> None:
    db_session.add(
        IpReservation(ip="10.120.20.2", hostname="busy", status=IpReservationStatus.ACTIVE)
    )
    await db_session.flush()

    row = await ipam.allocate(
        db_session,
        cidr="10.120.20.0/24",
        hostname="neu-host",
        do_live_verify=False,
        do_ping=False,
    )
    assert row.ip == "10.120.20.3"  # .1 Gateway, .2 belegt -> .3
    assert row.hostname == "neu-host"
    assert row.status == IpReservationStatus.ACTIVE
    assert row.source == "allocated"
    assert row.zone == "server"


@pytest.mark.asyncio
async def test_match_servers_links_and_reports(db_session: AsyncSession) -> None:
    # Reservierung mit Inventar-Treffer (per IP) -> wird verlinkt + FQDN gesetzt
    db_session.add(
        IpReservation(
            ip="10.120.20.50",
            hostname="BLS-SRV-X",
            zone="server",
            status=IpReservationStatus.ACTIVE,
        )
    )
    # Reservierung ohne Treffer (server-artig) -> gilt als ggf. gelöscht
    db_session.add(
        IpReservation(
            ip="10.120.20.51",
            hostname="BLS-SRV-Weg",
            zone="server",
            status=IpReservationStatus.ACTIVE,
        )
    )
    db_session.add(PhysicalServer(hostname="irrelevant", mgmt_ip="10.9.9.9"))
    db_session.add(
        VirtualServer(
            name="BLS-SRV-X", dns_name="bls-srv-x.bls.local", ip_addresses=["10.120.20.50"]
        )
    )
    # VM im Server-Netz, aber nicht in der Liste -> fehlt
    db_session.add(VirtualServer(name="BLS-SRV-New", ip_addresses=["10.120.20.52"]))
    await db_session.flush()

    report = await ipam.match_servers(db_session)
    rows = {
        str(r.ip): r
        for r in (await db_session.execute(select(IpReservation))).scalars().all()
    }

    assert rows["10.120.20.50"].fqdn == "bls-srv-x.bls.local"
    assert rows["10.120.20.50"].linked_server_kind == "virtual"
    assert rows["10.120.20.50"].linked_server_id is not None
    assert rows["10.120.20.51"].linked_server_id is None
    assert any(m.ip == "10.120.20.51" for m in report.server_unmatched)
    assert any(m.ip == "10.120.20.52" for m in report.servers_not_in_list)
