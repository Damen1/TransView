import type { DeviceNode, LinkEdge, PortStatus } from '../types/topology';

export interface TopologySummary {
  id: string;
  name: string;
  description: string;
  deviceCount: number;
  linkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TopologyRecord extends TopologySummary {
  nodes: DeviceNode[];
  edges: LinkEdge[];
}

export type RealProtocol = 'snmp' | 'ssh' | 'telnet';

export interface PollingSettings {
  enabled: boolean;
  intervalSeconds: number;
  defaultMode: 'mock' | 'real';
  protocolOrder: RealProtocol[];
  enableFallback: boolean;
  activeTopologyId: string;
  updatedAt?: string;
}

export interface DeviceCredentialMasked {
  topologyId: string;
  deviceId: string;
  mgmtIp: string;
  username: string;
  hasPassword: boolean;
  hasSnmpCommunity: boolean;
  sshPort: number;
  telnetPort: number;
  snmpPort: number;
  preferredProtocol: 'auto' | 'snmp' | 'ssh' | 'telnet' | 'mock';
  enableFallback: boolean;
  cliCommand: string;
  lastProtocol: string;
  lastError: string;
  lastSyncedAt: string;
  updatedAt: string;
}

export interface DeviceCredentialInput {
  mgmtIp?: string;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  snmpCommunity?: string;
  clearSnmpCommunity?: boolean;
  sshPort?: number;
  telnetPort?: number;
  snmpPort?: number;
  preferredProtocol?: 'auto' | 'snmp' | 'ssh' | 'telnet' | 'mock';
  enableFallback?: boolean;
  cliCommand?: string;
}

export interface PollAttempt {
  protocol: string;
  ok: boolean;
  durationMs: number;
  detail?: string;
  error?: string;
}

export interface PortTelemetryItem {
  portId: string;
  status: PortStatus;
  rxPower?: string;
  txPower?: string;
  updatedAt: string;
}

export interface DevicePollResult {
  deviceId: string;
  deviceName: string;
  ok: boolean;
  usedProtocol: string | null;
  matchedCount: number;
  attempts: PollAttempt[];
  ports?: PortTelemetryItem[];
  syncedAt: string;
}

export interface TopologyPollResponse {
  type: 'telemetry_update';
  topologyId: string;
  syncedAt: string;
  totalDevices: number;
  successCount: number;
  failedCount: number;
  telemetryByDevice: Record<string, PortTelemetryItem[]>;
  results: DevicePollResult[];
}

export interface DiscoveryDeviceInput {
  mgmtIp: string;
  name?: string;
  username?: string;
  password?: string;
  snmpCommunity?: string;
  preferredProtocol?: 'auto' | 'snmp' | 'ssh' | 'telnet' | 'mock';
  sshPort?: number;
  telnetPort?: number;
  snmpPort?: number;
  vendor?: string;
  deviceType?: 'OTN' | 'SDH' | 'PTN' | 'WDM' | 'SWITCH' | 'BBU' | 'SERVER' | 'CUSTOM';
  portCount?: number;
  cliCommand?: string;
}

export interface DiscoveryReportItem {
  deviceId: string;
  name: string;
  mgmtIp: string;
  ok: boolean;
  usedProtocol: string | null;
  portCount: number;
  neighborCount: number;
  attempts: PollAttempt[];
}

export interface DiscoveryResponse {
  topology: TopologyRecord;
  discoveredDeviceCount: number;
  discoveredLinkCount: number;
  report: DiscoveryReportItem[];
}

const API_BASE = '/api';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody.error) message = errBody.error;
    } catch {
      // ignore non-json error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const topologyApi = {
  async checkHealth(): Promise<boolean> {
    try {
      const data = await requestJson<{ ok: boolean }>('/health');
      return Boolean(data.ok);
    } catch {
      return false;
    }
  },

  async list(): Promise<TopologySummary[]> {
    const data = await requestJson<{ items: TopologySummary[] }>('/topologies');
    return data.items;
  },

  async get(id: string): Promise<TopologyRecord> {
    return requestJson<TopologyRecord>(`/topologies/${encodeURIComponent(id)}`);
  },

  async create(payload: {
    name: string;
    description?: string;
    nodes: DeviceNode[];
    edges: LinkEdge[];
  }): Promise<TopologyRecord> {
    return requestJson<TopologyRecord>('/topologies', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async update(
    id: string,
    payload: {
      name?: string;
      description?: string;
      nodes?: DeviceNode[];
      edges?: LinkEdge[];
    }
  ): Promise<TopologyRecord> {
    return requestJson<TopologyRecord>(`/topologies/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  async duplicate(id: string): Promise<TopologyRecord> {
    return requestJson<TopologyRecord>(`/topologies/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
    });
  },

  async remove(id: string): Promise<void> {
    await requestJson<{ ok: boolean }>(`/topologies/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // ================= 第三阶段：加密凭据、多协议采集与定时轮询 =================
  async getCredentials(topoId: string): Promise<Record<string, DeviceCredentialMasked>> {
    const data = await requestJson<{ items: Record<string, DeviceCredentialMasked> }>(
      `/topologies/${encodeURIComponent(topoId)}/credentials`
    );
    return data.items;
  },

  async saveCredential(
    topoId: string,
    deviceId: string,
    payload: DeviceCredentialInput
  ): Promise<DeviceCredentialMasked> {
    return requestJson<DeviceCredentialMasked>(
      `/topologies/${encodeURIComponent(topoId)}/devices/${encodeURIComponent(deviceId)}/credentials`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  async testPollDevice(
    topoId: string,
    deviceId: string,
    payload: DeviceCredentialInput
  ): Promise<DevicePollResult> {
    return requestJson<DevicePollResult>(
      `/topologies/${encodeURIComponent(topoId)}/devices/${encodeURIComponent(deviceId)}/test-poll`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async pollTopology(topoId: string): Promise<TopologyPollResponse> {
    return requestJson<TopologyPollResponse>(
      `/topologies/${encodeURIComponent(topoId)}/poll`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      }
    );
  },

  async getPollingSettings(): Promise<PollingSettings> {
    return requestJson<PollingSettings>('/polling/settings');
  },

  async updatePollingSettings(patch: Partial<PollingSettings>): Promise<PollingSettings> {
    return requestJson<PollingSettings>('/polling/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  async discoverDevices(payload: {
    topologyName?: string;
    targetTopologyId?: string;
    mode: 'new' | 'replace' | 'merge';
    allowMockFallback?: boolean;
    devices: DiscoveryDeviceInput[];
  }): Promise<DiscoveryResponse> {
    return requestJson<DiscoveryResponse>('/discover', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
