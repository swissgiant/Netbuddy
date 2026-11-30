import { useEffect, useState } from "react";
import type { AuthUser } from "./api";
import { authLogout, fetchMe } from "./api";
import { applyTheme, initialTheme, type Theme } from "./theme";
import { CatoView } from "./views/CatoView";
import { CredentialsView } from "./views/CredentialsView";
import { DevicesView } from "./views/DevicesView";
import { DiscoveryView } from "./views/DiscoveryView";
import { IpamView } from "./views/IpamView";
import { LoginView } from "./views/LoginView";
import { PhysicalServersView } from "./views/PhysicalServersView";
import { PoeView } from "./views/PoeView";
import { SitesView } from "./views/SitesView";
import { StorageDevicesView } from "./views/StorageDevicesView";
import { SsoView } from "./views/SsoView";
import { TopologyView } from "./views/TopologyView";
import { UnifiView } from "./views/UnifiView";
import { UsersView } from "./views/UsersView";
import { VcenterView } from "./views/VcenterView";
import { VirtualServersView } from "./views/VirtualServersView";
import { VlanTopologyView } from "./views/VlanTopologyView";
import { VlanView } from "./views/VlanView";

type View =
  | "topology"
  | "vlantopo"
  | "devices"
  | "discovery"
  | "poe"
  | "sites"
  | "vlans"
  | "ipam"
  | "pservers"
  | "vservers"
  | "storage"
  | "vcenter"
  | "credentials"
  | "unifi"
  | "cato"
  | "users"
  | "sso";

const NAV: { key: View; label: string; adminOnly?: boolean }[] = [
  { key: "topology", label: "🌐 Topologie" },
  { key: "vlantopo", label: "🗺️ VLAN-Topologie" },
  { key: "devices", label: "🖥️ Geräte" },
  { key: "discovery", label: "🔍 Discovery" },
  { key: "poe", label: "🔌 PoE/AP" },
  { key: "sites", label: "📍 Standorte" },
  { key: "vlans", label: "🏷️ VLANs" },
  { key: "ipam", label: "📑 IP-Liste" },
  { key: "pservers", label: "🖥️ Phys. Server" },
  { key: "vservers", label: "🧩 Virt. Server" },
  { key: "storage", label: "💾 Storage" },
  { key: "vcenter", label: "☁️ vCenter" },
  { key: "credentials", label: "🔑 Credentials" },
  { key: "unifi", label: "📶 UniFi", adminOnly: true },
  { key: "cato", label: "☁️ Cato", adminOnly: true },
  { key: "users", label: "👤 Benutzer", adminOnly: true },
  { key: "sso", label: "🔐 SSO", adminOnly: true },
];

export default function App() {
  const [view, setView] = useState<View>("topology");
  const [pserverQuery, setPserverQuery] = useState<string | undefined>();
  const [vserverQuery, setVserverQuery] = useState<string | undefined>();
  const [theme, setTheme] = useState<Theme>(initialTheme());

  // Querlink aus der IP-Liste auf den Server (öffnet die Liste mit vorgefülltem Filter)
  const openServer = (kind: string, query: string) => {
    if (kind === "virtual") {
      setVserverQuery(query);
      setView("vservers");
    } else {
      setPserverQuery(query);
      setView("pservers");
    }
  };
  // undefined = lädt, null = nicht angemeldet
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined);

  useEffect(() => {
    fetchMe()
      .then(setUser)
      .catch(() => setUser(null));
  }, []);

  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyTheme(next);
  };

  const logout = async () => {
    await authLogout().catch(() => {});
    setUser(null);
  };

  if (user === undefined) return <p style={{ padding: 20 }}>Lade…</p>;
  if (user === null) return <LoginView onLogin={setUser} />;

  return (
    <div className="app">
      <nav className="nav">
        <h1>NetBuddy</h1>
        {NAV.filter((n) => !n.adminOnly || user.role === "admin").map((n) => (
          <button
            key={n.key}
            className={`navitem ${view === n.key ? "active" : ""}`}
            onClick={() => setView(n.key)}
          >
            {n.label}
          </button>
        ))}
        <div className="spacer" />
        <div className="muted" style={{ fontSize: 12, padding: "0 6px 6px" }}>
          {user.username} · {user.role}
        </div>
        <button className="ghost" onClick={toggleTheme}>
          {theme === "dark" ? "☀️ Light" : "🌙 Dark"}
        </button>
        <button className="ghost" onClick={logout} style={{ marginTop: 6 }}>
          ⎋ Abmelden
        </button>
      </nav>
      <main className="main">
        {view === "topology" && <TopologyView theme={theme} />}
        {view === "vlantopo" && <VlanTopologyView theme={theme} />}
        {view === "devices" && <DevicesView />}
        {view === "discovery" && <DiscoveryView />}
        {view === "poe" && <PoeView />}
        {view === "sites" && <SitesView />}
        {view === "vlans" && <VlanView />}
        {view === "ipam" && <IpamView onOpenServer={openServer} />}
        {view === "pservers" && <PhysicalServersView initialQuery={pserverQuery} />}
        {view === "vservers" && <VirtualServersView initialQuery={vserverQuery} />}
        {view === "storage" && <StorageDevicesView />}
        {view === "vcenter" && <VcenterView />}
        {view === "credentials" && <CredentialsView />}
        {view === "unifi" && <UnifiView />}
        {view === "cato" && <CatoView />}
        {view === "users" && <UsersView me={user} />}
        {view === "sso" && <SsoView />}
      </main>
    </div>
  );
}
