import { useEffect, useMemo, useState } from "react";
import type { IpReservation, Site } from "../api";
import {
  allocateIp,
  deleteIpReservation,
  fetchFreeIps,
  fetchIpReservations,
  fetchSites,
  updateIpReservation,
} from "../api";
import { Th, useSort } from "../sort";
import { IpamImport } from "./IpamImport";

const ZONES = ["server", "infra", "oob", "storage", "dmz", "machine", "external", "unknown"];
const STATUSES = ["active", "free", "reserved", "unknown"];
const STATUS_ICON: Record<string, string> = {
  active: "🟢",
  free: "⚪",
  reserved: "🟡",
  unknown: "❔",
};

// /24-Präfix einer IP (für das Subnetz-Filter)
const slash24 = (ip: string) => {
  const p = ip.split(".");
  return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.0/24` : "";
};
const ipKey = (ip: string) =>
  ip
    .split(".")
    .map((o) => o.padStart(3, "0"))
    .join(".");

export function IpamView() {
  const [rows, setRows] = useState<IpReservation[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [q, setQ] = useState("");
  const [zoneFilter, setZoneFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [subnetFilter, setSubnetFilter] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // Zuweisen-Formular
  const [cidr, setCidr] = useState("");
  const [hostname, setHostname] = useState("");
  const [liveVerify, setLiveVerify] = useState(true);
  const [free, setFree] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const reload = () => {
    fetchIpReservations().then(setRows).catch((e) => setErr(String(e)));
    fetchSites().then(setSites).catch(() => {});
  };
  useEffect(reload, []);

  // bekannte Subnetze: aus Reservierungen (/24) + aus den Site-Segmenten
  const subnets = useMemo(() => {
    const s = new Set<string>();
    rows.forEach((r) => s.add(slash24(r.ip)));
    sites.forEach((site) => site.subnets.forEach((sn) => s.add(sn.cidr)));
    return [...s].filter(Boolean).sort();
  }, [rows, sites]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (zoneFilter && r.zone !== zoneFilter) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (subnetFilter && slash24(r.ip) !== subnetFilter) return false;
      if (!needle) return true;
      const hay = [r.ip, r.hostname, r.site_name, r.zone, r.status, r.notes, r.source]
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    });
  }, [rows, q, zoneFilter, statusFilter, subnetFilter]);

  const { sorted, sort, toggle } = useSort(filtered, {
    ip: (r) => ipKey(r.ip),
    site: (r) => r.site_name,
  });

  const patch = (id: string, body: Partial<IpReservation>) =>
    updateIpReservation(id, body).then(reload).catch((e) => setErr(String(e)));

  const showFree = async () => {
    setErr(null);
    setFree(null);
    if (!cidr.trim()) return;
    try {
      setFree(await fetchFreeIps(cidr.trim(), 15));
    } catch (e) {
      setErr(String(e));
    }
  };

  const doAllocate = async () => {
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      const row = await allocateIp({
        cidr: cidr.trim(),
        hostname: hostname.trim(),
        do_live_verify: liveVerify,
      });
      setMsg(
        `✅ ${row.ip} → ${row.hostname} eingetragen` +
          (row.verified_result ? ` (Live-Check: ${row.verified_result})` : ""),
      );
      setHostname("");
      setFree(null);
      reload();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="content">
      <h2>
        📑 Feste IP-Liste <span className="badge">{filtered.length}/{rows.length}</span>
      </h2>
      {err && <p className="error">{err}</p>}

      {/* Freie Adresse finden + zuweisen */}
      <div className="card">
        <h3>Freie Adresse finden &amp; zuweisen</h3>
        <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            list="ipam-subnets"
            placeholder="Subnetz, z.B. 10.120.20.0/24"
            value={cidr}
            onChange={(e) => setCidr(e.target.value)}
            style={{ minWidth: 220 }}
          />
          <datalist id="ipam-subnets">
            {subnets.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <input
            placeholder="Hostname / Label"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            style={{ minWidth: 200 }}
          />
          <label className="muted" style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={liveVerify}
              onChange={(e) => setLiveVerify(e.target.checked)}
            />
            Live-Verify (FortiGate-ARP)
          </label>
          <button className="ghost" onClick={showFree} disabled={!cidr.trim()}>
            Freie anzeigen
          </button>
          <button onClick={doAllocate} disabled={busy || !cidr.trim() || !hostname.trim()}>
            {busy ? "Trage ein…" : "Nächste freie zuweisen"}
          </button>
        </div>
        {msg && <p style={{ color: "var(--ok)" }}>{msg}</p>}
        {free && (
          <div className="muted" style={{ marginTop: 6 }}>
            {free.length ? (
              <>
                Frei: {free.map((ip) => (
                  <span key={ip} className="badge" style={{ marginRight: 4 }}>
                    {ip}
                  </span>
                ))}
              </>
            ) : (
              "Keine freie Adresse in diesem Subnetz gefunden."
            )}
          </div>
        )}
      </div>

      {/* Import der manuellen Liste */}
      <IpamImport onImported={reload} />

      {/* Filter */}
      <div
        className="toolbar"
        style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}
      >
        <input placeholder="Suche…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={subnetFilter} onChange={(e) => setSubnetFilter(e.target.value)}>
          <option value="">Alle Subnetze</option>
          {subnets
            .filter((s) => s.endsWith("/24"))
            .map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
        </select>
        <select value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value)}>
          <option value="">Alle Zonen</option>
          {ZONES.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">Alle Status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="scrolltable">
        <table>
          <thead>
            <tr>
              <Th k="ip" sort={sort} onSort={toggle}>
                IP
              </Th>
              <Th k="hostname" sort={sort} onSort={toggle}>
                Host / Label
              </Th>
              <Th k="zone" sort={sort} onSort={toggle}>
                Zone
              </Th>
              <Th k="site" sort={sort} onSort={toggle}>
                Standort
              </Th>
              <Th k="status" sort={sort} onSort={toggle}>
                Status
              </Th>
              <Th k="notes" sort={sort} onSort={toggle}>
                Notiz
              </Th>
              <Th k="source" sort={sort} onSort={toggle}>
                Quelle
              </Th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.id}>
                <td>{r.ip}</td>
                <td>{r.hostname ?? <span className="muted">—</span>}</td>
                <td>{r.zone ? <span className="badge">{r.zone}</span> : ""}</td>
                <td>{r.site_name ?? <span className="muted">—</span>}</td>
                <td title={r.verified_result ?? ""}>
                  <select
                    value={r.status}
                    onChange={(e) => patch(r.id, { status: e.target.value })}
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_ICON[s]} {s}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="muted">{r.notes}</td>
                <td className="muted">{r.source}</td>
                <td>
                  <button
                    onClick={() =>
                      confirm(`${r.ip} (${r.hostname ?? "—"}) löschen?`) &&
                      deleteIpReservation(r.id).then(reload)
                    }
                  >
                    🗑️
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
