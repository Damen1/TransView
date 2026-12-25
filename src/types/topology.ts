import type { Edge, Node } from '@xyflow/react';

export type PortStatus = 'up' | 'down' | 'admin_down' | 'unknown';

export type PortMedia = 'single_mode' | 'multi_mode' | 'copper' | 'wavelength';

export type PortLinkType = 'access' | 'trunk' | 'hybrid';

export type DeviceType = 'OTN' | 'SDH' | 'PTN' | 'WDM' | 'SWITCH' | 'BBU' | 'SERVER' | 'CUSTOM';

export type NodeLayoutMode = 'auto' | 'side' | 'panel';

export type CollectorProtocol = 'auto' | 'snmp' | 'ssh' | 'telnet' | 'mock';

export type CableType = '单模光纤' | '多模光纤' | '波道/OTN' | '双绞线' | '尾纤跳线';

export interface DevicePort {
  id: string;
  index: number;
  name: string;
  speed: string;
  media: PortMedia;
  linkType?: PortLinkType;
  pvid?: string;
  allowedVlans?: string;
  status: PortStatus;
  rxPower?: string;
  txPower?: string;
  remark?: string;
  updatedAt?: string;
}

export interface DeviceNodeData extends Record<string, unknown> {
  name: string;
  deviceType: DeviceType;
  vendor: string;
  model: string;
  mgmtIp: string;
  location?: string;
  layoutMode: NodeLayoutMode;
  /** 基站 BBU 专属：左右两个物理槽位编号（始终 2 个，如 [16, 17]、[6, 7]） */
  bbuSlots?: number[];
  /** 基站 BBU 专属：槽位插板模式（both=双槽、left=仅左槽有板右空、right=仅右槽有板左空） */
  bbuSlotMode?: 'both' | 'left' | 'right';
  ports: DevicePort[];
  collectorProtocol: CollectorProtocol;
  lastSyncedAt?: string;
}

export interface LinkEdgeData extends Record<string, unknown> {
  label: string;
  cableType: CableType;
  fiberCode?: string;
  bandwidth?: string;
  remark?: string;
  createdAt?: string;
}

export type DeviceNode = Node<DeviceNodeData, 'deviceNode'>;
export type LinkEdge = Edge<LinkEdgeData, 'transmissionLink'>;

export interface TopologySnapshot {
  version: string;
  exportedAt: string;
  nodes: DeviceNode[];
  edges: LinkEdge[];
}

export interface LinkHealth {
  status: PortStatus;
  label: string;
  reason: string;
  color: string;
  bgColor: string;
  borderColor: string;
}

/**
 * 语义状态色板：严格收敛，去除霓虹发光，确保异常 (DOWN) 第一眼可读
 */
export const PORT_STATUS_META: Record<
  PortStatus,
  { label: string; shortLabel: string; color: string; dotClass: string; badgeClass: string }
> = {
  up: {
    label: 'UP · 正常',
    shortLabel: 'UP',
    color: '#15803d',
    dotClass: 'bg-emerald-600',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200/90',
  },
  down: {
    label: 'DOWN · 中断',
    shortLabel: 'DOWN',
    color: '#dc2626',
    dotClass: 'bg-red-600',
    badgeClass: 'bg-red-50 text-red-700 border-red-200/90',
  },
  admin_down: {
    label: '管理关闭',
    shortLabel: '关闭',
    color: '#b45309',
    dotClass: 'bg-amber-600',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/90',
  },
  unknown: {
    label: '未采集',
    shortLabel: '未知',
    color: '#9ca3af',
    dotClass: 'bg-zinc-400',
    badgeClass: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  },
};

export const PORT_MEDIA_LABEL: Record<PortMedia, string> = {
  single_mode: '单模光口 (SM)',
  multi_mode: '多模光口 (MM)',
  copper: '电口 (RJ45)',
  wavelength: '波分光口 (WDM)',
};

export const PORT_LINK_TYPE_META: Record<
  PortLinkType,
  { label: string; shortLabel: string; badgeClass: string; darkBadgeClass: string }
> = {
  access: {
    label: 'Access（接入）',
    shortLabel: 'Access',
    badgeClass: 'border-zinc-200 bg-zinc-50 text-zinc-700',
    darkBadgeClass: 'border-slate-500/45 bg-slate-500/20 text-slate-200',
  },
  trunk: {
    label: 'Trunk（中继）',
    shortLabel: 'Trunk',
    badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-800',
    darkBadgeClass: 'border-indigo-400/45 bg-indigo-500/20 text-indigo-200',
  },
  hybrid: {
    label: 'Hybrid（混杂）',
    shortLabel: 'Hybrid',
    badgeClass: 'border-violet-200 bg-violet-50 text-violet-800',
    darkBadgeClass: 'border-violet-400/45 bg-violet-500/20 text-violet-200',
  },
};

/**
 * 统一的工业设备铭牌标签（放弃花哨多色渐变，保持同源精密硬件质感）
 */
export const DEVICE_TYPE_THEME: Record<
  DeviceType,
  { label: string; code: string }
> = {
  OTN: { label: 'OTN 光传输', code: 'OTN' },
  SDH: { label: 'SDH 接入', code: 'SDH' },
  PTN: { label: 'PTN 汇聚', code: 'PTN' },
  WDM: { label: 'WDM 波分', code: 'WDM' },
  SWITCH: { label: '传输交换机', code: 'SW' },
  BBU: { label: '基站 BBU', code: 'BBU' },
  SERVER: { label: '服务器', code: 'SRV' },
  CUSTOM: { label: '自定义设备', code: 'DEV' },
};

export function resolveEffectiveLayout(portCount: number, mode: NodeLayoutMode): 'side' | 'panel' {
  if (mode === 'side') return 'side';
  if (mode === 'panel') return 'panel';
  return portCount > 8 ? 'panel' : 'side';
}

export function createPortName(deviceType: DeviceType, index: number): string {
  switch (deviceType) {
    case 'OTN':
      return `1/1/${index}`;
    case 'SDH':
      return `STM-${index}`;
    case 'PTN':
      return `GE0/1/${index}`;
    case 'WDM':
      return `CH-${String(index).padStart(2, '0')}`;
    case 'SWITCH':
      return `Eth1/0/${index}`;
    case 'BBU':
      return `BBU-0/${index}`;
    case 'SERVER':
      return `NIC-${index}`;
    default:
      return `Port-${index}`;
  }
}

export function generatePorts(
  count: number,
  deviceType: DeviceType,
  options?: {
    defaultSpeed?: string;
    defaultMedia?: PortMedia;
    defaultStatus?: PortStatus;
    existingPorts?: DevicePort[];
  }
): DevicePort[] {
  const safeCount = Math.max(1, Math.min(64, Math.floor(count)));
  const existing = options?.existingPorts ?? [];
  const defaultSpeed = options?.defaultSpeed ?? (deviceType === 'OTN' || deviceType === 'WDM' ? '10G' : '1G');
  const defaultMedia: PortMedia =
    options?.defaultMedia ?? (deviceType === 'SWITCH' ? 'copper' : deviceType === 'WDM' ? 'wavelength' : 'single_mode');
  const defaultStatus: PortStatus = options?.defaultStatus ?? 'unknown';

  const result: DevicePort[] = [];
  for (let i = 1; i <= safeCount; i++) {
    const prev = existing.find((p) => p.index === i);
    if (prev) {
      result.push(prev);
    } else {
      const isOptical = defaultMedia !== 'copper';
      result.push({
        id: `p-${i}`,
        index: i,
        name: createPortName(deviceType, i),
        speed: defaultSpeed,
        media: defaultMedia,
        status: defaultStatus,
        rxPower: defaultStatus === 'up' && isOptical ? `-${(8 + (i % 7) * 0.9).toFixed(1)} dBm` : undefined,
        txPower: defaultStatus === 'up' && isOptical ? `-${(1.8 + (i % 4) * 0.3).toFixed(1)} dBm` : undefined,
      });
    }
  }
  return result;
}

export function computeLinkHealth(sourcePort?: DevicePort, targetPort?: DevicePort): LinkHealth {
  if (!sourcePort || !targetPort) {
    return {
      status: 'unknown',
      label: '端口缺失',
      reason: '无法找到一端或两端的端口定义',
      color: '#9ca3af',
      bgColor: '#f7f7f5',
      borderColor: '#dfddd6',
    };
  }

  const s = sourcePort.status;
  const t = targetPort.status;

  if (s === 'up' && t === 'up') {
    return {
      status: 'up',
      label: '链路正常',
      reason: '两端端口均为 UP，通信正常',
      color: '#15803d',
      bgColor: '#f2fbf5',
      borderColor: '#ccebd7',
    };
  }

  if (s === 'down' || t === 'down') {
    const reason =
      s === 'down' && t === 'down'
        ? 'A 端与 B 端端口均为 DOWN，链路完全中断'
        : s === 'down'
        ? `A 端端口 (${sourcePort.name}) 为 DOWN`
        : `B 端端口 (${targetPort.name}) 为 DOWN`;
    return {
      status: 'down',
      label: '链路中断',
      reason,
      color: '#dc2626',
      bgColor: '#fef5f5',
      borderColor: '#f8d2d2',
    };
  }

  if (s === 'admin_down' || t === 'admin_down') {
    const reason =
      s === 'admin_down' && t === 'admin_down'
        ? '两端端口均为管理关闭'
        : s === 'admin_down'
        ? `A 端端口 (${sourcePort.name}) 已管理关闭`
        : `B 端端口 (${targetPort.name}) 已管理关闭`;
    return {
      status: 'admin_down',
      label: '管理关闭',
      reason,
      color: '#b45309',
      bgColor: '#fefaf2',
      borderColor: '#f4dfbc',
    };
  }

  return {
    status: 'unknown',
    label: '状态未采集',
    reason: '存在尚未采集状态的端口',
    color: '#9ca3af',
    bgColor: '#f7f7f5',
    borderColor: '#dfddd6',
  };
}
