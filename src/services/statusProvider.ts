import type { DeviceNode, PortStatus } from '../types/topology';

/**
 * 端口遥测结果 —— 后期接入真实传输设备 (SNMP / SSH CLI / NETCONF / 网管北向 API) 时，
 * 后端接口只需返回此统一格式即可无缝驱动前端画布更新。
 */
export interface PortTelemetry {
  portId: string;
  status: PortStatus;
  rxPower?: string;
  txPower?: string;
  updatedAt: string;
}

export type DeviceTelemetryMap = Record<string, PortTelemetry[]>;

export interface DeviceStatusProvider {
  readonly name: string;
  pollAllDevices(nodes: DeviceNode[]): Promise<DeviceTelemetryMap>;
}

/**
 * 第一阶段：本地模拟采集器（用于无真机环境下的状态展示与故障演练）
 */
export class MockDeviceStatusProvider implements DeviceStatusProvider {
  readonly name = '模拟采集器 (Mock)';

  async pollAllDevices(nodes: DeviceNode[]): Promise<DeviceTelemetryMap> {
    // 模拟网络采集延迟
    await new Promise((resolve) => setTimeout(resolve, 450));
    const now = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const result: DeviceTelemetryMap = {};

    for (const node of nodes) {
      result[node.id] = node.data.ports.map((port) => {
        // 保留 admin_down，对其余端口进行轻度真实感模拟：大概率 UP，小概率 DOWN
        let nextStatus: PortStatus = port.status;
        if (port.status === 'unknown') {
          nextStatus = Math.random() < 0.8 ? 'up' : 'down';
        } else if (port.status !== 'admin_down') {
          // 88% 保持稳定，12% 发生抖动切换，方便演示
          if (Math.random() < 0.12) {
            nextStatus = port.status === 'up' ? 'down' : 'up';
          }
        }

        const isOptical = port.media !== 'copper';
        return {
          portId: port.id,
          status: nextStatus,
          rxPower:
            nextStatus === 'up' && isOptical
              ? `-${(7.5 + Math.random() * 8.5).toFixed(1)} dBm`
              : undefined,
          txPower:
            nextStatus === 'up' && isOptical
              ? `-${(1.5 + Math.random() * 2.2).toFixed(1)} dBm`
              : undefined,
          updatedAt: now,
        };
      });
    }

    return result;
  }
}

/**
 * 后期扩展示例：对接 FastAPI 后端采集服务（SNMP / SSH / NETCONF）
 * 只需将 App 中的 provider 实例切换为 new ApiDeviceStatusProvider('/api') 即可。
 */
export class ApiDeviceStatusProvider implements DeviceStatusProvider {
  readonly name = '实体设备后端采集 (API)';
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async pollAllDevices(nodes: DeviceNode[]): Promise<DeviceTelemetryMap> {
    const res = await fetch(`${this.baseUrl}/devices/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        devices: nodes.map((n) => ({
          id: n.id,
          mgmtIp: n.data.mgmtIp,
          vendor: n.data.vendor,
          protocol: n.data.collectorProtocol,
          ports: n.data.ports.map((p) => ({ id: p.id, name: p.name })),
        })),
      }),
    });
    if (!res.ok) {
      throw new Error(`设备状态采集失败: HTTP ${res.status}`);
    }
    return (await res.json()) as DeviceTelemetryMap;
  }
}

export const defaultStatusProvider: DeviceStatusProvider = new MockDeviceStatusProvider();
