import { useState } from "react";
import type { IpImportSummary } from "../api";
import { importIpList } from "../api";

/** Die manuell gepflegte Fixed-IP-Textliste importieren (Dry-Run-Vorschau → Übernehmen). */
export function IpamImport({ onImported }: { onImported: () => void }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<IpImportSummary | null>(null);
  const [summary, setSummary] = useState<IpImportSummary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const doPreview = () =>
    run("preview", async () => {
      setSummary(null);
      setPreview(await importIpList(text, true));
    });
  const doImport = () =>
    run("import", async () => {
      const s = await importIpList(text, false);
      setSummary(s);
      setPreview(null);
      onImported();
    });

  return (
    <div className="card" style={{ marginTop: 12 }}>
      <h3 style={{ cursor: "pointer" }} onClick={() => setOpen((o) => !o)}>
        {open ? "▾" : "▸"} Liste importieren
      </h3>
      {open && (
        <>
          <p className="muted" style={{ fontSize: 12 }}>
            Die Textliste einfügen (eine Zeile <code>IP Label</code>). <code>--</code> davor =
            stillgelegt/wieder frei, <code>???</code> = unklar, nur IP ohne Label = reservierter
            Slot. Dry-Run zeigt zuerst Anlegen/Aktualisieren/Konflikte. Idempotent (Upsert je IP).
          </p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="10.120.20.10 BLS-SRV-DC10&#10;--10.120.20.41 BLS-SRV-RTMWEB&#10;10.120.20.96 ???"
            rows={8}
            style={{ width: "100%", fontFamily: "monospace" }}
          />
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
            <button onClick={doPreview} disabled={busy !== null || !text.trim()}>
              {busy === "preview" ? "Lade…" : "👁 Vorschau (Dry-Run)"}
            </button>
            <button
              onClick={() => {
                if (confirm("Liste jetzt in die IP-Reservierungen übernehmen?")) void doImport();
              }}
              disabled={busy !== null || !preview}
            >
              {busy === "import" ? "Importiere…" : "⬇ Übernehmen"}
            </button>
            {preview && (
              <span className="muted">
                {preview.created.length} anlegen, {preview.updated.length} aktualisieren
                {preview.conflicts.length > 0 ? `, ${preview.conflicts.length} Konflikte` : ""}
              </span>
            )}
          </div>
          {error && <p className="error">{error}</p>}
          {summary && (
            <ul>
              <li>
                Angelegt ({summary.created.length}): {summary.created.join(", ") || "—"}
              </li>
              <li>
                Aktualisiert ({summary.updated.length}): {summary.updated.join(", ") || "—"}
              </li>
              {summary.conflicts.length > 0 && (
                <li className="error">Konflikte: {summary.conflicts.join(" | ")}</li>
              )}
            </ul>
          )}
          {preview && preview.rows.length > 0 && (
            <div className="scrolltable" style={{ marginTop: 8, maxHeight: 320 }}>
              <table>
                <thead>
                  <tr>
                    <th>Aktion</th>
                    <th>IP</th>
                    <th>Host / Label</th>
                    <th>Zone</th>
                    <th>Status</th>
                    <th>Notiz</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.ip}>
                      <td>
                        <span className="badge">{r.action}</span>
                      </td>
                      <td>{r.ip}</td>
                      <td>{r.hostname ?? <span className="muted">—</span>}</td>
                      <td>{r.zone}</td>
                      <td>{r.status}</td>
                      <td className="muted">{r.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {preview && preview.conflicts.length > 0 && (
            <p className="error" style={{ marginTop: 6 }}>
              ⚠️ {preview.conflicts.join(" | ")}
            </p>
          )}
        </>
      )}
    </div>
  );
}
