import {
  type DevicePort,
  type DeviceType,
  type NodeLayoutMode,
  type PortMedia,
  type PortStatus,
  generatePorts,
} from '../types/topology';

export type TemplateAccent = 'optical' | 'copper' | 'custom' | 'bbu' | 'server';

export interface DeviceTemplate {
  id: string;
  label: string;
  namePrefix: string;
  description: string;
  accent: TemplateAccent;
  deviceType: DeviceType;
  vendor: string;
  model: string;
  defaultPortCount: number;
  defaultSpeed: string;
  defaultMedia: PortMedia;
  /** 可选：将最右侧一组端口设为 10G SFP+ 光口上联（其余为电口） */
  opticalUplinkBank?: boolean;
  /** 添加到画布后是否自动弹出配置窗口（用于自定义交换机） */
  openConfigOnAdd?: boolean;
  defaultLayout: NodeLayoutMode;
}

/**
 * 左侧设备库：
 * 1. 光口交换机  2. 电口交换机  3. 自定义交换机  4. 基站 BBU  5. 服务器
 * 所有设备的端口数（1~64）与每个端口的光/电介质均可在配置面板中随时自由修改。
 */
export const DEVICE_TEMPLATES: DeviceTemplate[] = [
  {
    id: 'tpl-switch-optical',
    label: '光口交换机',
    namePrefix: '光口交换机',
    description: '默认 24 个 SFP+ 光口 · 可自由调整端口数及光/电口',
    accent: 'optical',
    deviceType: 'SWITCH',
    vendor: '华为',
    model: 'S6730-H24X',
    defaultPortCount: 24,
    defaultSpeed: '10G',
    defaultMedia: 'single_mode',
    defaultLayout: 'auto',
  },
  {
    id: 'tpl-switch-copper',
    label: '电口交换机',
    namePrefix: '电口交换机',
    description: '默认 24 个 RJ45 电口 · 可自由调整端口数及光/电口',
    accent: 'copper',
    deviceType: 'SWITCH',
    vendor: '华为',
    model: 'S5735-L24T',
    defaultPortCount: 24,
    defaultSpeed: '1G',
    defaultMedia: 'copper',
    defaultLayout: 'auto',
  },
  {
    id: 'tpl-switch-custom',
    label: '自定义交换机',
    namePrefix: '自定义交换机',
    description: '自由定制 1~64 端口数与任意光/电口组合（添加后立即配置）',
    accent: 'custom',
    deviceType: 'SWITCH',
    vendor: '通用',
    model: 'Custom-SW',
    defaultPortCount: 12,
    defaultSpeed: '1G',
    defaultMedia: 'copper',
    opticalUplinkBank: true,
    openConfigOnAdd: true,
    defaultLayout: 'auto',
  },
  {
    id: 'tpl-bbu',
    label: '基站 BBU',
    namePrefix: '基站-BBU',
    description: '1U 双槽主/备基站主控单元（Slot 6 / Slot 7）· 默认 4电+4光，可自由定制',
    accent: 'bbu',
    deviceType: 'BBU',
    vendor: '华为',
    model: 'BBU5900 UMPT',
    defaultPortCount: 8,
    defaultSpeed: '10G',
    defaultMedia: 'copper',
    opticalUplinkBank: true,
    defaultLayout: 'panel',
  },
  {
    id: 'tpl-server',
    label: '服务器',
    namePrefix: '服务器',
    description: '2U 机架式双电源服务器 · 默认 4电+4光（板载网口+PCIe光口），可自由定制',
    accent: 'server',
    deviceType: 'SERVER',
    vendor: '华为',
    model: 'FusionServer 2288H',
    defaultPortCount: 8,
    defaultSpeed: '10G',
    defaultMedia: 'copper',
    opticalUplinkBank: true,
    defaultLayout: 'panel',
  },
];

/**
 * 为模板生成端口列表；
 * - 基站 BBU：按华为主控标准槽位 [6, 7] 为每块槽位分配「左电口 + 右光口」（默认 UP）
 * - 服务器：前半为板载 RJ45 网口，后半为 PCIe 高速 SFP+ 光口（默认 UP）
 * - 交换机：启用 opticalUplinkBank 时将最右侧一组端口设为 10G SFP+ 光口上联
 */
export function createPortsForTemplate(
  template: DeviceTemplate,
  defaultStatus: PortStatus = 'unknown'
): DevicePort[] {
  const ports = generatePorts(template.defaultPortCount, template.deviceType, {
    defaultSpeed: template.defaultSpeed,
    defaultMedia: template.defaultMedia,
    defaultStatus,
  });

  if (!template.opticalUplinkBank || ports.length < 2) {
    return ports;
  }

  if (template.deviceType === 'BBU') {
    const slotNumbers = [6, 7];
    const half = Math.ceil(ports.length / 2);
    return ports.map((p, idx) => {
      const inSlot0 = idx < half;
      const slotNo = inSlot0 ? slotNumbers[0] : slotNumbers[1];
      const slotLen = inSlot0 ? half : ports.length - half;
      const localIdx = inSlot0 ? idx : idx - half;
      const isOptical = localIdx >= Math.ceil(slotLen / 2);
      const status: PortStatus = defaultStatus === 'unknown' ? 'up' : defaultStatus;
      return {
        ...p,
        name: isOptical
          ? `SFP-${slotNo}/${localIdx - Math.ceil(slotLen / 2)}`
          : `GE-${slotNo}/${localIdx}`,
        speed: isOptical ? '10G' : '1G',
        media: isOptical ? 'single_mode' : 'copper',
        status,
        rxPower:
          status === 'up' && isOptical ? `-${(8.6 + (idx % 5) * 0.6).toFixed(1)} dBm` : undefined,
        txPower: status === 'up' && isOptical ? '-2.1 dBm' : undefined,
      };
    });
  }

  if (template.deviceType === 'SERVER') {
    const half = Math.ceil(ports.length / 2);
    return ports.map((p, idx) => {
      const isOptical = idx >= half;
      const status: PortStatus = defaultStatus === 'unknown' ? 'up' : defaultStatus;
      return {
        ...p,
        name: isOptical ? `SFP28-${idx - half + 1}` : `LAN-${idx + 1}`,
        speed: isOptical ? '25G' : '10G',
        media: isOptical ? 'single_mode' : 'copper',
        status,
        rxPower:
          status === 'up' && isOptical ? `-${(8.2 + (idx % 5) * 0.5).toFixed(1)} dBm` : undefined,
        txPower: status === 'up' && isOptical ? '-1.9 dBm' : undefined,
      };
    });
  }

  const topCount = Math.ceil(ports.length / 2);
  const uplinkCols = ports.length >= 24 ? 6 : Math.max(2, Math.floor(topCount / 3));

  return ports.map((p) => {
    const isRightmostTop = p.index > topCount - uplinkCols && p.index <= topCount;
    const isRightmostBottom = p.index > ports.length - uplinkCols;
    if (isRightmostTop || isRightmostBottom) {
      return {
        ...p,
        name: `XGE1/0/${p.index}`,
        speed: '10G',
        media: 'single_mode',
      };
    }
    return p;
  });
}
