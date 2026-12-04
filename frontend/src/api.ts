// Typed API client for the NetBuddy backend (proxied via Vite in dev).

export interface TopologyNode {
  id: string;
  label: string;
  type: "site" | "switch" | "firewall" | "router" | "ap" | "unknown" | "other";
  parent: string | null;
  role?: "core" | "distribution" | null; // Backbone-Switch → Wurzel bzw. 2. Ebene im Baum-Layout
  stack?: string | null; // logischer Stack-Name (Member liegen nebeneinander)
}
export interface TopologyEdge {
  source: string;
  target: string;
  type: "lldp" | "uplink" | "inferred" | "vpn" | "wireless" | "stack";
  label?: string | null;
  up?: boolean | null;
}
export interface Topology {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

export interface CapabilityStatus {
  capability: string;
  validated: boolean;
  last_status: string | null;
  last_checked_at: string | null;
  devices_checked: number;
}
export interface AdapterInfo {
  adapter_id: string;
  provenance: string | null;
  capabilities: CapabilityStatus[];
}

export interface Device {
  id: string;
  hostname: string;
  mgmt_ip: string;
  vendor: string;
  model: string | null;
  os_version: string | null;
  serial_number: string | null;
  device_type: string;
  adapter_id: string;
  site_id: string | null;
  enabled: boolean;
  last_seen: string | null;
}
export interface DeviceCreate {
  hostname: string;
  mgmt_ip: string;
  vendor: string;
  adapter_id: string;
  device_type?: string;
  model?: string | null;
  site_id?: string | null;
  credential_id?: string | null;
}

export interface Credential {
  id: string;
  name: string;
  username: string | null;
  ssh_port: number;
  base_url: string | null;
  extra: Record<string, unknown>;
  snmp_version: string | null;
  kind: "ssh" | "telnet" | "api";
  has_password: boolean;
  has_api_token: boolean;
  has_snmp_community: boolean;
  created_at: string;
}
export interface CredentialUpdate {
  name?: string;
  username?: string | null;
  password?: string | null;
  enable_password?: string | null;
  ssh_port?: number;
  base_url?: string | null;
  api_token?: string | null;
  snmp_community?: string | null;
  snmp_version?: string | null;
  extra?: Record<string, unknown>;
}
export interface CredentialCreate {
  name: string;
  username?: string | null;
  password?: string | null;
  enable_password?: string | null;
  ssh_port?: number;
  base_url?: string | null;
  api_token?: string | null;
  snmp_community?: string | null;
  snmp_version?: string | null;
  extra?: Record<string, unknown>;
}

export interface SiteSubnet {
  id: string;
  cidr: string;
  description: string | null;
}
export interface Site {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  mgmt_ip_template: string | null;
  subnets: SiteSubnet[];
}

export interface SuggestedDevice {
  key: string;
  sources: ("lldp" | "mac")[];
  name: string | null;
  dns_name: string | null;
  ip_address: string | null;
  ip_guessed: boolean;
  vendor: string | null;
  chassis_id: string | null;
  system_description: string | null;
  guessed_adapter: string | null;
  seen_on: string[];
}

export interface Interface {
  id: string;
  name: string;
  if_index: number | null;
  description: string | null;
  admin_status: "up" | "down" | "unknown";
  oper_status: "up" | "down" | "testing" | "unknown";
  mac_address: string | null;
  speed_mbps: number | null;
  mtu: number | null;
  interface_type: string | null;
  parent_name: string | null;
  vlan_id: number | null;
  last_polled: string | null;
}
export interface LldpNeighborRow {
  id: string;
  local_interface_id: string;
  remote_chassis_id: string;
  remote_port_id: string;
  remote_port_description: string | null;
  remote_system_name: string | null;
  remote_system_description: string | null;
  resolved_ip: string | null;
  resolved_name: string | null;
  guessed_vendor: string | null;
}
export interface MacEntry {
  id: string;
  interface_id: string;
  mac_address: string;
  vlan_id: number | null;
  entry_type: string;
}
export interface ArpEntry {
  id: string;
  ip_address: string;
  mac: string;
  vlan_id: number | null;
}
export interface DiscoveryRunResult {
  id: string;
  status: "running" | "success" | "partial" | "failed";
  triggered_by: string;
  devices_found: number;
  errors: { capability?: string; error: string }[];
  started_at: string;
  finished_at: string | null;
}
export interface CapabilityReport {
  capability: string;
  status: "ok" | "empty" | "error";
  row_count: number;
  coverage: Record<string, number>;
  message: string | null;
}
export interface ValidationReport {
  adapter_id: string;
  healthy: boolean;
  capabilities: CapabilityReport[];
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${init?.method ?? "GET"} ${path} → HTTP ${res.status} ${text}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const fetchTopology = () => http<Topology>("/topology");
export const fetchAdapters = () => http<AdapterInfo[]>("/adapters");

export const fetchDevices = () => http<Device[]>("/devices?limit=500");
export const createDevice = (body: DeviceCreate) =>
  http<Device>("/devices", { method: "POST", body: JSON.stringify(body) });
export const deleteDevice = (id: string) => http<void>(`/devices/${id}`, { method: "DELETE" });
export const updateDevice = (id: string, body: Partial<DeviceCreate>) =>
  http<Device>(`/devices/${id}`, { method: "PATCH", body: JSON.stringify(body) });

// Read-only Live-Aktionen + Inventar-Lesesichten (Geräte-Detail).
export const discoverDevice = (id: string) =>
  http<DiscoveryRunResult>(`/devices/${id}/discover`, { method: "POST" });
export const validateDevice = (id: string) =>
  http<ValidationReport>(`/devices/${id}/validate`, { method: "POST" });
export const fetchInterfaces = (id: string) => http<Interface[]>(`/devices/${id}/interfaces`);
export const fetchMacTable = (id: string) => http<MacEntry[]>(`/devices/${id}/mac-table`);
export const fetchLldpNeighbors = (id: string) =>
  http<LldpNeighborRow[]>(`/devices/${id}/lldp-neighbors`);
export const fetchArp = (id: string) => http<ArpEntry[]>(`/devices/${id}/arp`);
export const backupDevice = (id: string) =>
  http<{ changed: boolean; sha256: string }>(`/devices/${id}/backup`, { method: "POST" });

export interface LldpStatus {
  supported: boolean;
  enabled: boolean | null;
}
export const lldpStatus = (id: string) =>
  http<LldpStatus>(`/devices/${id}/lldp/status`, { method: "POST" });
export interface LldpEnableResult {
  was_enabled: boolean;
  backed_up: boolean;
  interfaces_configured: number;
  enabled_after: boolean;
}
export const enableLldp = (id: string) =>
  http<LldpEnableResult>(`/devices/${id}/lldp/enable`, { method: "POST" });

export interface PortVlanResult {
  interface: string;
  vlan_id: number;
  backed_up: boolean;
  saved: boolean | null;
  verified: boolean | null;
}
export const assignPortVlan = (id: string, iface: string, vlanId: number) =>
  http<PortVlanResult>(`/devices/${id}/interfaces/port-vlan`, {
    method: "POST",
    body: JSON.stringify({ interface: iface, vlan_id: vlanId }),
  });
export const resetPortVlan = (id: string, iface: string) =>
  http<PortVlanResult>(`/devices/${id}/interfaces/port-vlan/reset`, {
    method: "POST",
    body: JSON.stringify({ interface: iface }),
  });

export const fetchCredentials = () => http<Credential[]>("/credentials");
export const updateCredential = (id: string, body: CredentialUpdate) =>
  http<Credential>(`/credentials/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const createCredential = (body: CredentialCreate) =>
  http<Credential>("/credentials", { method: "POST", body: JSON.stringify(body) });
export const deleteCredential = (id: string) =>
  http<void>(`/credentials/${id}`, { method: "DELETE" });

export const fetchSites = () => http<Site[]>("/sites");
export const createSite = (
  body: { name: string; code?: string; description?: string; mgmt_ip_template?: string },
) => http<Site>("/sites", { method: "POST", body: JSON.stringify(body) });
export const updateSite = (id: string, body: Partial<Omit<Site, "id">>) =>
  http<Site>(`/sites/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const deleteSite = (id: string) => http<void>(`/sites/${id}`, { method: "DELETE" });
export const addSubnet = (siteId: string, cidr: string, description?: string) =>
  http<SiteSubnet>(`/sites/${siteId}/subnets`, {
    method: "POST",
    body: JSON.stringify({ cidr, description }),
  });
export const deleteSubnet = (siteId: string, subnetId: string) =>
  http<void>(`/sites/${siteId}/subnets/${subnetId}`, { method: "DELETE" });

// --- VLANs (zentrale Verwaltung, gleiche VLAN-ID überall, Subnetz pro Standort) ---
export interface VlanSubnet {
  id: string;
  site_id: string;
  site_name?: string | null;
  cidr: string;
  gateway?: string | null;
}
export interface Vlan {
  id: string;
  vlan_id: number;
  name: string;
  description?: string | null;
  created_at: string;
  subnets: VlanSubnet[];
}
export const fetchVlans = () => http<Vlan[]>("/vlans");

// --- VLAN-Survey (Ist-Zustand pro Standort) ---
export interface SurveyVlan {
  vlan_id: number;
  names: string[];
  gateways: { device: string; ip: string }[];
  dhcp_servers: string[];
  dhcp_helpers: { device: string; helpers: string[] }[];
  carriers: string[];
  access_ports: number;
}
export interface VlanSurvey {
  id: string;
  created_at: string;
  data: {
    sites: Record<string, SurveyVlan[]>;
    device_errors: { device: string; error: string }[];
  };
}
export const fetchVlanSurvey = () => http<VlanSurvey | null>("/vlans/survey");
export const startVlanSurvey = () =>
  http<{ status: string }>("/vlans/survey/run", { method: "POST" });
export const vlanSurveyStatus = () => http<{ running: boolean }>("/vlans/survey/status");
export const createVlan = (body: { vlan_id: number; name: string; description?: string }) =>
  http<Vlan>("/vlans", { method: "POST", body: JSON.stringify(body) });
export const updateVlan = (id: string, body: { name?: string; description?: string | null }) =>
  http<Vlan>(`/vlans/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const deleteVlan = (id: string) => http<void>(`/vlans/${id}`, { method: "DELETE" });
export const setVlanSubnet = (
  vlanId: string,
  body: { site_id: string; cidr: string; gateway?: string },
) => http<VlanSubnet>(`/vlans/${vlanId}/subnets`, { method: "PUT", body: JSON.stringify(body) });
export const deleteVlanSubnet = (vlanId: string, siteId: string) =>
  http<void>(`/vlans/${vlanId}/subnets/${siteId}`, { method: "DELETE" });

export interface VpnTunnel {
  id: string;
  name: string;
  remote_gateway: string | null;
  is_up: boolean;
  relevant: boolean;
  local_subnets: string[];
  remote_subnets: string[];
}
export const fetchVpnTunnels = (deviceId: string) =>
  http<VpnTunnel[]>(`/devices/${deviceId}/vpn-tunnels`);
export const updateVpnTunnel = (deviceId: string, tunnelId: string, relevant: boolean) =>
  http<VpnTunnel>(`/devices/${deviceId}/vpn-tunnels/${tunnelId}`, {
    method: "PATCH",
    body: JSON.stringify({ relevant }),
  });

export const fetchSuggestions = () => http<SuggestedDevice[]>("/discovery/suggestions");

export interface LocateResult {
  kind: "host" | "mac" | "lldp";
  match: string;
  device_id: string;
  device_hostname: string;
  port: string;
  vlan: number | null;
  mac: string | null;
  ip_address: string | null;
  name: string | null;
  system_name: string | null;
  mgmt_address: string | null;
}
export const searchEndpoints = (q: string) =>
  http<LocateResult[]>(`/search?q=${encodeURIComponent(q)}`);

export interface ResolveHostsResult {
  hosts: number;
  resolved: number;
}
export const resolveHosts = () =>
  http<ResolveHostsResult>("/discovery/resolve-hosts", { method: "POST" });

export interface CrawlReport {
  seeds: number;
  discovered: string[];
  added: { hostname: string; mgmt_ip: string; adapter_id: string }[];
  errors: { device: string; error: string }[];
}
export const startCrawl = (
  seedDeviceIds: string[],
  credentialId: string,
  maxDepth: number,
  defaultAdapterId: string | null,
) =>
  http<CrawlReport>("/discovery/crawl", {
    method: "POST",
    body: JSON.stringify({
      seed_device_ids: seedDeviceIds,
      credential_id: credentialId,
      max_depth: maxDepth,
      default_adapter_id: defaultAdapterId,
    }),
  });

// --- Auth / Users ---

export interface AuthUser {
  id: string;
  username: string;
  role: "admin" | "operator" | "viewer";
  enabled: boolean;
}
export const fetchSetupStatus = () => http<{ setup_needed: boolean }>("/auth/setup-status");
export const authSetup = (username: string, password: string) =>
  http<{ token: string; user: AuthUser }>("/auth/setup", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
export const authLogin = (username: string, password: string) =>
  http<{ token: string; user: AuthUser }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
export const authLogout = () => http<void>("/auth/logout", { method: "POST" });
export const fetchMe = () => http<AuthUser>("/auth/me");

export const fetchUsers = () => http<AuthUser[]>("/users");
export const createUser = (username: string, password: string, role: string) =>
  http<AuthUser>("/users", { method: "POST", body: JSON.stringify({ username, password, role }) });
export const deleteUser = (id: string) => http<void>(`/users/${id}`, { method: "DELETE" });

// --- Entra-ID-(Azure-AD-)SSO -----------------------------------------------------------------
export const fetchOidcStatus = () => http<{ enabled: boolean }>("/auth/oidc-status");

export interface OidcConfig {
  enabled: boolean;
  tenant_id: string | null;
  client_id: string | null;
  redirect_uri: string | null;
  group_admin_id: string | null;
  group_operator_id: string | null;
  group_viewer_id: string | null;
  has_secret: boolean;
}
export interface OidcConfigUpdate {
  enabled: boolean;
  tenant_id: string | null;
  client_id: string | null;
  client_secret: string | null; // leer lassen = bestehendes Secret behalten
  redirect_uri: string | null;
  group_admin_id: string | null;
  group_operator_id: string | null;
  group_viewer_id: string | null;
}
export const fetchOidcConfig = () => http<OidcConfig>("/auth/oidc-config");
export const updateOidcConfig = (body: OidcConfigUpdate) =>
  http<OidcConfig>("/auth/oidc-config", { method: "PUT", body: JSON.stringify(body) });

export interface DeviceCredentialRow {
  device_id: string;
  credential_id: string;
  protocol: string;
  credential_name: string;
  kind: "ssh" | "telnet" | "api";
}
export const fetchDeviceCredentials = () => http<DeviceCredentialRow[]>("/device-credentials");
export const linkCredential = (deviceId: string, credentialId: string, protocol = "ssh") =>
  http<unknown>(`/devices/${deviceId}/credentials`, {
    method: "POST",
    body: JSON.stringify({ credential_id: credentialId, protocol }),
  });
export const unlinkCredential = (deviceId: string, credentialId: string, protocol = "ssh") =>
  http<void>(`/devices/${deviceId}/credentials/${credentialId}?protocol=${protocol}`, {
    method: "DELETE",
  });

// --- UniFi-Cloud (Hosts/Konsolen + Import) ---------------------------------------------------
export interface UnifiHost {
  id: string;
  host_id: string;
  name: string;
  enabled: boolean;
}
export interface UnifiImportSummary {
  created: number;
  updated: number;
  skipped_disabled: number;
  skipped_other: number;
}
export const fetchUnifiHosts = () => http<UnifiHost[]>("/unifi/hosts");
export const syncUnifiHosts = () => http<UnifiHost[]>("/unifi/sync", { method: "POST" });
export const toggleUnifiHost = (hostId: string, enabled: boolean) =>
  http<UnifiHost>(`/unifi/hosts/${encodeURIComponent(hostId)}`, {
    method: "PATCH",
    body: JSON.stringify({ enabled }),
  });
export const runUnifiImport = () =>
  http<UnifiImportSummary>("/unifi/import", { method: "POST" });

// --- Cato Networks (Sites/Netze/Geräte-Inventar) ---------------------------------------------
export interface CatoSocket {
  serial: string | null;
  name: string | null;
  platform: string | null;
  version: string | null;
  is_primary: boolean | null;
  internal_ip: string | null;
  connected: boolean | null;
  ha_role: string | null;
}
export interface CatoRange {
  id: string | null;
  name: string | null;
  subnet: string | null;
  translated_subnet: string | null;
  vlan: number | null;
  gateway: string | null;
  local_ip: string | null;
  range_type: string | null;
  dhcp_type: string | null;
  dhcp_range: string | null;
  internet_only: boolean | null;
}
export interface CatoSite {
  id: string;
  name: string;
  type: string | null;
  conn_type: string | null;
  connectivity: string | null;
  pop: string | null;
  is_ha: boolean | null;
  host_count: number | null;
  sockets: CatoSocket[];
  ranges: CatoRange[];
}
export interface CatoCandidate {
  id: string | null;
  name: string | null;
  ip: string | null;
  mac: string | null;
  nic_vendor: string | null;
  site: string | null;
  network_name: string | null;
  subnet: string | null;
  hw_type: string | null;
  hw_model: string | null;
  manufacturer: string | null;
  os: string | null;
  category: string | null;
  first_seen: string | null;
  last_seen: string | null;
  is_managed: boolean | null;
  reason: string;
  guessed_adapter: string | null;
  known_device_id: string | null;
}
export interface CatoSyncSummary {
  dry_run: boolean;
  sites_created: string[];
  sites_matched: string[];
  sites_skipped: string[];
  subnets_created: string[];
  subnets_existing: number;
  subnets_conflict: string[];
  sockets_created: number;
  sockets_updated: number;
  sockets_skipped: string[];
}
export interface CatoRule {
  kind: string;
  index: number | null;
  name: string;
  description: string | null;
  section: string | null;
  enabled: boolean;
  action: string | null;
  direction: string | null;
  sites: string | null;
  source: string;
  destination: string;
  application: string | null;
  service: string | null;
  extra: string | null;
}
export interface CatoPolicy {
  kind: string;
  enabled: boolean | null;
  published_at: string | null;
  published_by: string | null;
  rules: CatoRule[];
}
export const fetchCatoSites = () => http<CatoSite[]>("/cato/sites");
export const fetchCatoHosts = (infraOnly: boolean) =>
  http<CatoCandidate[]>(`/cato/hosts?infra_only=${infraOnly}`);
export const fetchCatoPolicy = (kind: string) => http<CatoPolicy>(`/cato/policies/${kind}`);
export const syncCato = (dryRun: boolean) =>
  http<CatoSyncSummary>(`/cato/sync?dry_run=${dryRun}`, { method: "POST" });
export const fetchCatoDevices = (infraOnly: boolean) =>
  http<CatoCandidate[]>(`/cato/devices?infra_only=${infraOnly}`);

// --- PoE / AP-Verortung ---
export interface ApLocationInfo {
  ap_mac: string;
  ap_name: string;
  ap_model: string | null;
  ap_ip: string | null;
  status: string;
  device_id: string | null;
  device_hostname: string | null;
  port: string | null;
  source: string | null;
  mesh: boolean;
  mesh_reason: string | null;
}
export interface StuckCandidate {
  device_id: string;
  hostname: string;
  port: string;
  poe_status: string;
  poe_state: string | null;
  link_up: boolean | null;
  ap_mac: string | null;
  ap_name: string | null;
  reason: string;
}
export interface RecoverResult {
  device_id: string;
  hostname: string;
  port: string;
  action: string;
  status_before: string | null;
  status_after: string | null;
  ap_name: string | null;
  detail: string;
}
export interface PoeEventRow {
  device_id: string;
  port: string;
  ap_name: string | null;
  action: string;
  status_before: string | null;
  status_after: string | null;
  actor: string | null;
  detail: string | null;
  created_at: string;
}
export const fetchApLocations = (refresh = true) =>
  http<ApLocationInfo[]>(`/endpoints/aps?refresh=${refresh}`);
export const fetchStuck = (refresh = true) =>
  http<StuckCandidate[]>(`/poe/stuck?refresh=${refresh}`);
export const recoverAllStuck = () =>
  http<RecoverResult[]>("/poe/recover", { method: "POST" });
export const recoverPort = (deviceId: string, port: string) =>
  http<RecoverResult>(`/poe/devices/${deviceId}/recover`, {
    method: "POST",
    body: JSON.stringify({ port }),
  });
export const fetchPoeEvents = () => http<PoeEventRow[]>("/poe/events");

export interface ClientLocation {
  mac: string;
  hostname: string | null;
  ip: string | null;
  kind: string; // wired | wireless
  via_device: string | null;
  port: number | null;
  site: string;
  oui: string | null;
}
export const fetchClients = () => http<ClientLocation[]>("/endpoints/clients");

export interface PwPreviewRow {
  password_id: number;
  title: string;
  username: string | null;
  hostname: string | null;
  url: string | null;
  description: string | null;
  has_password: boolean;
  action: string;
  credential_name: string;
  devices: string[];
}
export interface PwImportSummary {
  dry_run: boolean;
  created: string[];
  updated: string[];
  skipped: string[];
  linked: string[];
}
export interface PwList {
  list_id: number;
  name: string;
  tree_path: string | null;
  description: string | null;
}
export const fetchPasswordstateLists = () => http<PwList[]>("/passwordstate/lists");
export const previewPasswordstate = (listId: string) =>
  http<PwPreviewRow[]>(`/passwordstate/preview${listId ? `?list_id=${encodeURIComponent(listId)}` : ""}`);
export const importPasswordstate = (listId: string, dryRun: boolean) =>
  http<PwImportSummary>(
    `/passwordstate/import?dry_run=${dryRun}${listId ? `&list_id=${encodeURIComponent(listId)}` : ""}`,
    { method: "POST" },
  );

// --- Server-/Storage-Kategorien (physisch, virtuell, Storage) --------------------------------
export interface PhysicalServer {
  id: string;
  hostname: string;
  dns_name: string | null;
  site_id: string | null;
  site_name: string | null;
  server_role: "esxi_host" | "hyperv_host" | "bare_metal" | "appliance" | "unknown";
  vendor: string | null;
  model: string | null;
  service_tag: string | null;
  cpu_model: string | null;
  cpu_sockets: number | null;
  cpu_cores: number | null;
  cpu_threads: number | null;
  ram_mb: number | null;
  os_name: string | null;
  os_version: string | null;
  mgmt_ip: string | null;
  reachable_ip: string | null;
  oob_type: string | null;
  ilo_ip: string | null;
  ip_addresses: string[];
  hardware_status: "ok" | "warning" | "critical" | "unknown";
  hardware_detail: string | null;
  warranty_start_estimated?: boolean;
  warranty_provider: string | null;
  warranty_start: string | null;
  warranty_end: string | null;
  warranty_status: "active" | "expired" | "unknown";
  warranty_checked_at: string | null;
  source: string | null;
  last_seen: string | null;
  notes: string | null;
  created_at: string;
}

export interface VirtualServer {
  id: string;
  name: string;
  dns_name: string | null;
  site_id: string | null;
  site_name: string | null;
  power_state: "on" | "off" | "suspended" | "unknown";
  vcpu: number | null;
  ram_mb: number | null;
  cluster: string | null;
  esxi_host: string | null;
  physical_server_id: string | null;
  vcenter: string | null;
  guest_os: string | null;
  vmware_tools: string | null;
  disk_count: number | null;
  disk_total_gb: number | null;
  disks: Record<string, unknown>[];
  datastores: string[];
  ip_addresses: string[];
  networks: string[];
  source: string | null;
  last_seen: string | null;
  notes: string | null;
  created_at: string;
}

export interface StorageDevice {
  id: string;
  name: string;
  dns_name: string | null;
  site_id: string | null;
  site_name: string | null;
  storage_type: "enterprise_array" | "nas" | "backup_target" | "san_switch" | "unknown";
  vendor: string | null;
  model: string | null;
  service_tag: string | null;
  firmware: string | null;
  hardware_status: "ok" | "warning" | "critical" | "unknown";
  hardware_detail: string | null;
  disk_count: number | null;
  disks: Record<string, unknown>[];
  capacity_raw_gb: number | null;
  capacity_usable_gb: number | null;
  capacity_used_gb: number | null;
  mgmt_ip: string | null;
  reachable_ip: string | null;
  ip_addresses: string[];
  protocols: string[];
  connections: Record<string, unknown>[];
  warranty_provider: string | null;
  warranty_start: string | null;
  warranty_end: string | null;
  warranty_status: "active" | "expired" | "unknown";
  warranty_checked_at: string | null;
  source: string | null;
  last_seen: string | null;
  notes: string | null;
  created_at: string;
}

export const fetchPhysicalServers = () => http<PhysicalServer[]>("/physical-servers");
export const updatePhysicalServer = (id: string, body: Partial<PhysicalServer>) =>
  http<PhysicalServer>(`/physical-servers/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const deletePhysicalServer = (id: string) =>
  http<void>(`/physical-servers/${id}`, { method: "DELETE" });

export const fetchVirtualServers = () => http<VirtualServer[]>("/virtual-servers");
export const updateVirtualServer = (id: string, body: Partial<VirtualServer>) =>
  http<VirtualServer>(`/virtual-servers/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const deleteVirtualServer = (id: string) =>
  http<void>(`/virtual-servers/${id}`, { method: "DELETE" });

export const fetchStorageDevices = () => http<StorageDevice[]>("/storage-devices");
export const updateStorageDevice = (id: string, body: Partial<StorageDevice>) =>
  http<StorageDevice>(`/storage-devices/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const deleteStorageDevice = (id: string) =>
  http<void>(`/storage-devices/${id}`, { method: "DELETE" });

// --- vCenter-Kategorie -----------------------------------------------------------------------
export interface VcenterCluster {
  datacenter: string;
  name: string;
  host_count: number;
  hosts: string[];
  vm_count: number;
}
export interface Vcenter {
  id: string;
  name: string;
  host: string | null;
  version: string | null;
  build: string | null;
  full_name: string | null;
  api_type: string | null;
  datacenters: string[];
  clusters: VcenterCluster[];
  hosts: Record<string, unknown>[];
  host_count: number | null;
  vm_count: number | null;
  source: string | null;
  last_seen: string | null;
  notes: string | null;
  created_at: string;
}
export const fetchVcenters = () => http<Vcenter[]>("/vcenters");
export const syncVcenters = () =>
  http<Record<string, unknown>[]>("/inventory/vcenter/sync", { method: "POST" });

export interface StorageAttachment { kind: "vm" | "physical"; name: string; protocol: string | null; }
export interface StorageChild {
  id: string; name: string; storage_type: string;
  capacity_usable_gb: number | null; capacity_used_gb: number | null;
  datastore_type: string | null; attachments: StorageAttachment[];
}
export interface StorageTreeNode {
  key: string; name: string; vendor: string | null; model: string | null;
  site_name: string | null; storage_type: string; mgmt_ip: string | null; reachable_ip: string | null;
  service_tag: string | null; capacity_usable_gb: number | null; capacity_used_gb: number | null;
  is_group: boolean; children: StorageChild[];
}
export const fetchStorageTree = () => http<StorageTreeNode[]>("/storage-devices/tree");

// --- IPAM (feste IP-Liste) -------------------------------------------------------------------
export interface IpReservation {
  id: string;
  ip: string;
  hostname: string | null;
  site_id: string | null;
  site_name: string | null;
  zone: string | null;
  status: string;
  source: string | null;
  notes: string | null;
  last_verified_at: string | null;
  verified_result: string | null;
  fqdn: string | null;
  linked_server_id: string | null;
  linked_server_kind: string | null;
  created_at: string;
}
export interface IpMatchReport {
  reservations: number;
  matched: number;
  matched_by_ip: number;
  matched_by_name: number;
  server_unmatched: { ip: string; hostname: string | null }[];
  servers_not_in_list: { ip: string; kind: string; name: string }[];
}
export interface IpImportRow {
  ip: string;
  hostname: string | null;
  zone: string;
  status: string;
  action: string;
  notes: string | null;
}
export interface IpImportSummary {
  dry_run: boolean;
  created: string[];
  updated: string[];
  conflicts: string[];
  rows: IpImportRow[];
}

export const fetchIpReservations = (params?: {
  site_id?: string;
  zone?: string;
  status?: string;
  q?: string;
}) => {
  const qs = new URLSearchParams();
  if (params?.site_id) qs.set("site_id", params.site_id);
  if (params?.zone) qs.set("zone", params.zone);
  if (params?.status) qs.set("status", params.status);
  if (params?.q) qs.set("q", params.q);
  const s = qs.toString();
  return http<IpReservation[]>(`/ipam/reservations${s ? `?${s}` : ""}`);
};
export const createIpReservation = (body: {
  ip: string;
  hostname?: string | null;
  zone?: string | null;
  status?: string;
  notes?: string | null;
}) => http<IpReservation>("/ipam/reservations", { method: "POST", body: JSON.stringify(body) });
export const updateIpReservation = (id: string, body: Partial<IpReservation>) =>
  http<IpReservation>(`/ipam/reservations/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const deleteIpReservation = (id: string) =>
  http<void>(`/ipam/reservations/${id}`, { method: "DELETE" });
export const fetchFreeIps = (cidr: string, limit = 20) =>
  http<string[]>(`/ipam/free?cidr=${encodeURIComponent(cidr)}&limit=${limit}`);
export const allocateIp = (body: {
  hostname: string;
  site_id?: string;
  cidr?: string;
  zone?: string | null;
  do_live_verify?: boolean;
  do_ping?: boolean;
}) => http<IpReservation>("/ipam/allocate", { method: "POST", body: JSON.stringify(body) });
export const matchIpServers = () =>
  http<IpMatchReport>("/ipam/match", { method: "POST" });
export const importIpList = (text: string, dryRun: boolean) =>
  http<IpImportSummary>(`/ipam/import?dry_run=${dryRun}`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
