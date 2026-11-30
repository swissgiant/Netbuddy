import { useEffect, useMemo, useState } from "react";
import type { IpMatchReport, IpReservation, Site } from "../api";
import {
  allocateIp,
  deleteIpReservation,
  fetchFreeIps,
  fetchIpReservations,
  fetchSites,
  matchIpServers,
  updateIpReservation,
} from "../api";
import { Th, useSort } from "../sort";

const ZONES = ["server", "infra", "oob", "storage", "dmz", "machine", "external", "unknown"];
const STATUSES = ["active", "free", "reserved", "unknown"];
const STATUS_ICON: Record<string, string> = {
  active: "🟢",
  free: "⚪",
  reserved: "🟡",
  unknown: "❔",
};

const slash24 = (ip: string) => {
  const p = ip.split(".");
  return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.0/24` : "";
};
const ipKey = (ip: string) =>
  ip
    .split(".")
    .map((o) => o.padStart(3, "0"))
    .join(".");

export function IpamView({ onOpenServer }: { onOpenServer: (kind: string, query: string) => void }) {
  const [rows, setRows] = useState<IpReservation[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [q, setQ] = useState("");
  const [zoneFilter, setZoneFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [subnetFilter, setSubnetFilter] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // Neuer-Server-Formular
  const [siteId, setSiteId] = useState("");
  const [hostname, setHostname] = useState("");
  const [liveVerify, setLiveVerify] = useState(true);
  const [doPing, setDoPing] = useState(true);
  const [free, setFree] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Abgleich-Report
  const [match, setMatch] = useState<IpMatchReport | null>(null);
  const [matching, setMatching] = useState(false);

  const reload = () => {
    fetchIpReservations().then(setRows).catch((e) => setErr(String(e)));
    fetchSites().then(setSites).catch(() => {});
  };
  useEffect(reload, []);

  // Server-Netz (/24) eines Standorts aus den vorhandenen server-Reservierungen ableiten
  const serverSubnet = useMemo(() => {
    if (!siteId) return "";
    const counts: Record<string, number> = {};
    rows
      .filter((r) => r.site_id === siteId && r.zone === "server")
      .forEach((r) => {
        const s = slash24(r.ip);
        if (s) counts[s] = (counts[s] ?? 0) + 1;
      });
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  }, [rows, siteId]);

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
      const hay = [r.ip, r.hostname, r.fqdn, r.site_name, r.zone, r.status, r.notes]
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    });
  }, [rows, q, zoneFilter, statusFilter, subnetFilter]);

  const { sorted, sort, toggle } = useSort(filtered, {
    ip: (r) => ipKey(r.ip),
    site: (r) => r.site_name,
    name: (r) => r.fqdn ?? r.hostname,
  });

  const patch = (id: string, body: Partial<IpReservation>) =>
    updateIpReservation(id, body).then(reload).catch((e) => setErr(String(e)));

  const showFree = async () => {
    setErr(null);
    setFree(null);
    if (!serverSubnet) return;
    try {
      setFree(await fetchFreeIps(serverSubnet, 15));
    } catch (e) {
      setErr(String(e));
    }
  };

  const createServer = async () => {
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      const row = await allocateIp({
        site_id: siteId,
        hostname: hostname.trim(),
        do_live_verify: liveVerify,
        do_ping: doPing,
      });
      setMsg(
        `✅ ${row.ip} → ${row.hostname} angelegt` +
          (row.verified_result ? ` (Prüfung: ${row.verified_result})` : ""),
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

  const runMatch = async () => {
    setErr(null);
    setMatching(true);
    try {
      setMatch(await matchIpServers());
      reload();
    } catch (e) {
      setErr(String(e));
    } finally {
      setMatching(false);
    }
  };

  return (
    <div className="content">
      <h2>
        📑 Feste IP-Liste <span className="badge">{filtered.length}/{rows.length}</span>
      </h2>
      {err && <p className="error">{err}</p>}

      {/* Neuer Server: Standort -> freie IP (DB/Liste + ARP + Ping geprüft) -> anlegen */}
      <div className="card">
        <h3>➕ Neuer Server</h3>
        <div className="row" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Standort wählen…</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {siteId && (
            <span className="muted">
              Server-Netz: {serverSubnet || <span className="error">unbekannt</span>}
            </span>
          )}
          <input
            placeholder="Hostname / Label"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            style={{ minWidth: 200 }}
          />
          <label className="muted" style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input type="checkbox" checked={liveVerify} onChange={(e) => setLiveVerify(e.target.checked)} />
            FortiGate-ARP
          </label>
          <label className="muted" style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input type="checkbox" checked={doPing} onChange={(e) => setDoPing(e.target.checked)} />
            Ping-Prüfung
          </label>
          <button className="ghost" onClick={showFree} disabled={!serverSubnet}>
            Freie anzeigen
          </button>
          <button onClick={createServer} disabled={busy || !serverSubnet || !hostname.trim()}>
            {busy ? "Prüfe & lege an…" : "Prüfen & anlegen"}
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
              "Keine freie Adresse im Server-Netz gefunden."
            )}
          </div>
        )}
      </div>

      {/* Abgleich gegen die Serverliste */}
      <div className="card" style={{ marginTop: 12 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button onClick={runMatch} disabled={matching}>
            {matching ? "Gleiche ab…" : "🔗 Mit Serverliste abgleichen"}
          </button>
          {match && (
            <span className="muted">
              {match.matched}/{match.reservations} verlinkt ({match.matched_by_ip} per IP,{" "}
              {match.matched_by_name} per Name)
            </span>
          )}
        </div>
        {match && (match.server_unmatched.length > 0 || match.servers_not_in_list.length > 0) && (
          <div style={{ marginTop: 8, display: "flex", gap: 24, flexWrap: "wrap" }}>
            {match.server_unmatched.length > 0 && (
              <div>
                <strong style={{ color: "var(--warn, #b80)" }}>
                  ⚠️ Nicht im NetBuddy-Inventar — z.B. Hyper-V/extern/umbenannt oder gelöscht (
                  {match.server_unmatched.length})
                </strong>
                <ul style={{ margin: "4px 0" }}>
                  {match.server_unmatched.map((m) => (
                    <li key={m.ip}>
                      <code>{m.ip}</code> {m.hostname}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {match.servers_not_in_list.length > 0 && (
              <div>
                <strong>➕ Server im Inventar, nicht in der Liste ({match.servers_not_in_list.length})</strong>
                <ul style={{ margin: "4px 0" }}>
                  {match.servers_not_in_list.map((m) => (
                    <li key={m.ip}>
                      <code>{m.ip}</code> [{m.kind}] {m.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filter */}
      <div className="toolbar" style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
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
              <Th k="ip" sort={sort} onSort={toggle}>IP</Th>
              <Th k="name" sort={sort} onSort={toggle}>Host / FQDN</Th>
              <Th k="zone" sort={sort} onSort={toggle}>Zone</Th>
              <Th k="site" sort={sort} onSort={toggle}>Standort</Th>
              <Th k="status" sort={sort} onSort={toggle}>Status</Th>
              <Th k="notes" sort={sort} onSort={toggle}>Notiz</Th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const label = r.fqdn ?? r.hostname;
              return (
                <tr key={r.id}>
                  <td>{r.ip}</td>
                  <td>
                    {label == null ? (
                      <span className="muted">—</span>
                    ) : r.linked_server_id && r.linked_server_kind ? (
                      <button
                        className="linklike"
                        title={`Zum ${r.linked_server_kind === "virtual" ? "virtuellen" : "physischen"} Server`}
                        onClick={() => onOpenServer(r.linked_server_kind!, label)}
                        style={{
                          background: "none",
                          border: "none",
                          padding: 0,
                          color: "var(--accent)",
                          cursor: "pointer",
                          textDecoration: "underline",
                        }}
                      >
                        {label} 🔗
                      </button>
                    ) : (
                      <span title={r.zone === "server" ? "nicht im Inventar verlinkt" : ""}>
                        {label}
                        {r.zone === "server" && <span className="muted"> ⚠️</span>}
                      </span>
                    )}
                  </td>
                  <td>{r.zone ? <span className="badge">{r.zone}</span> : ""}</td>
                  <td>{r.site_name ?? <span className="muted">—</span>}</td>
                  <td title={r.verified_result ?? ""}>
                    <select value={r.status} onChange={(e) => patch(r.id, { status: e.target.value })}>
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {STATUS_ICON[s]} {s}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="muted">{r.notes}</td>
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
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
