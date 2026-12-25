import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Link2,
  Loader2,
  Play,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  PORT_MEDIA_LABEL,
  PORT_STATUS_META,
  computeLinkHealth,
  type CableType,
  type CollectorProtocol,
  type DeviceNode,
  type DeviceNodeData,
  type DevicePort,
  type DeviceType,
  type LinkEdge,
  type LinkEdgeData,
  type PortMedia,
  type PortStatus,
} from '../types/topology';
import {
  buildBbuSlots,
  buildSwitchBanks,
  normalizeBbuSlotConfig,
  type BbuSlotMode,
} from './SwitchModels';
import type { PortConnectionInfo } from '../context/TopologyContext';
import type {
  DeviceCredentialInput,
  DeviceCredentialMasked,
  DevicePollResult,
} from '../services/topologyApi';

interface InspectorPanelProps {
  nodes: DeviceNode[];
  edges: LinkEdge[];
  backendOnline: boolean;
  credentialsMap: Record<string, DeviceCredentialMasked>;
  configuringDeviceId: string | null;
  selectedEdgeId: string | null;
  selectedPortId: string | null;
  portConnections: Map<string, PortConnectionInfo>;
  onCloseSelection: () => void;
  onUpdateDevice: (deviceId: string, patch: Partial<DeviceNodeData>) => void;
  onChangePortCount: (deviceId: string, nextCount: number) => void;
  onUpdatePort: (deviceId: string, portId: string, patch: Partial<DevicePort>) => void;
  onBatchUpdatePortsMedia: (deviceId: string, portIds: string[], media: PortMedia) => void;
  onBatchSetDevicePortsStatus: (deviceId: string, status: PortStatus) => void;
  onDeleteDevice: (deviceId: string) => void;
  onOpenTerminal: (deviceId: string) => void;
  onSaveCredential: (
    deviceId: string,
    payload: DeviceCredentialInput
  ) => Promise<DeviceCredentialMasked | null>;
  onTestPollDevice: (
    deviceId: string,
    payload: DeviceCredentialInput
  ) => Promise<DevicePollResult | null>;
  onUpdateEdge: (edgeId: string, patch: Partial<LinkEdgeData>) => void;
  onDeleteEdge: (edgeId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onSelectPort: (deviceId: string, portId: string) => void;
  onFocusDevice: (deviceId: string) => void;
}

const PORT_COUNT_PRESETS = [4, 6, 8, 12, 16, 24, 36, 48];
const SPEED_OPTIONS = ['100M', '1G', '2.5G', '10G', '25G', '40G', '100G'];
const CABLE_OPTIONS: CableType[] = ['单模光纤', '多模光纤', '波道/OTN', '双绞线', '尾纤跳线'];
const STATUS_OPTIONS: PortStatus[] = ['up', 'down', 'admin_down', 'unknown'];

export function InspectorPanel({
  nodes,
  edges,
  backendOnline,
  credentialsMap,
  configuringDeviceId,
  selectedEdgeId,
  selectedPortId,
  portConnections,
  onCloseSelection,
  onUpdateDevice,
  onChangePortCount,
  onUpdatePort,
  onBatchUpdatePortsMedia,
  onBatchSetDevicePortsStatus,
  onDeleteDevice,
  onOpenTerminal,
  onSaveCredential,
  onTestPollDevice,
  onUpdateEdge,
  onDeleteEdge,
  onSelectEdge,
  onSelectPort,
  onFocusDevice,
}: InspectorPanelProps) {
  const selectedEdge = useMemo(
    () => (selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [edges, selectedEdgeId]
  );

  const selectedNode = useMemo(
    () => (configuringDeviceId ? nodes.find((n) => n.id === configuringDeviceId) ?? null : null),
    [nodes, configuringDeviceId]
  );

  const [leftTab, setLeftTab] = useState<'basic' | 'connect'>('basic');
  const [portCountDraft, setPortCountDraft] = useState<string>('6');
  const [portSearch, setPortSearch] = useState('');
  const [portFilter, setPortFilter] = useState<'all' | 'optical' | 'copper' | 'connected' | 'down'>('all');
  const [expandedPortId, setExpandedPortId] = useState<string | null>(null);
  const [showLinkEdit, setShowLinkEdit] = useState(false);
  const [rangeStart, setRangeStart] = useState('1');
  const [rangeEnd, setRangeEnd] = useState('12');
  const [paintMedia, setPaintMedia] = useState<PortMedia | null>(null);

  // 实机连接凭据表单状态（明文仅存在临时编辑态，保存后经后端 AES-256-GCM 加密存库）
  const [credUsername, setCredUsername] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [credCommunity, setCredCommunity] = useState('');
  const [credSshPort, setCredSshPort] = useState('22');
  const [credTelnetPort, setCredTelnetPort] = useState('23');
  const [credSnmpPort, setCredSnmpPort] = useState('161');
  const [credProtocol, setCredProtocol] = useState<CollectorProtocol>('auto');
  const [credFallback, setCredFallback] = useState(true);
  const [credCliCmd, setCredCliCmd] = useState('');
  const [savingCred, setSavingCred] = useState(false);
  const [testingCred, setTestingCred] = useState(false);
  const [testResult, setTestResult] = useState<DevicePollResult | null>(null);

  const activeCred = selectedNode ? credentialsMap[selectedNode.id] : undefined;

  useEffect(() => {
    if (selectedNode) {
      setPortCountDraft(String(selectedNode.data.ports.length));
      const c = credentialsMap[selectedNode.id];
      setCredUsername(c?.username ?? '');
      setCredPassword('');
      setCredCommunity('');
      setShowPassword(false);
      setCredSshPort(String(c?.sshPort ?? 22));
      setCredTelnetPort(String(c?.telnetPort ?? 23));
      setCredSnmpPort(String(c?.snmpPort ?? 161));
      setCredProtocol(c?.preferredProtocol ?? selectedNode.data.collectorProtocol ?? 'auto');
      setCredFallback(c?.enableFallback ?? true);
      setCredCliCmd(c?.cliCommand ?? '');
      setTestResult(null);
    }
  }, [selectedNode?.id]); // 仅切换设备时重置编辑表单

  useEffect(() => {
    if (selectedNode) {
      setPortCountDraft(String(selectedNode.data.ports.length));
      setRangeStart('1');
      setRangeEnd(String(Math.min(12, selectedNode.data.ports.length)));
    }
  }, [selectedNode?.data.ports.length]);

  useEffect(() => {
    if (!paintMedia) return;
    const stopPainting = () => setPaintMedia(null);
    window.addEventListener('mouseup', stopPainting);
    return () => window.removeEventListener('mouseup', stopPainting);
  }, [paintMedia]);

  useEffect(() => {
    if (selectedPortId) {
      setExpandedPortId(selectedPortId);
    }
  }, [selectedPortId]);

  useEffect(() => {
    setShowLinkEdit(false);
  }, [selectedEdgeId]);

  useEffect(() => {
    if (!selectedEdge && !selectedNode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseSelection();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedEdge, selectedNode, onCloseSelection]);

  if (!selectedEdge && !selectedNode) {
    return null;
  }

  // =========================================================================
  // 浮窗 1：点击连线 —— 底部居中「A 端 ⇄ B 端」精密端口对照卡片
  // =========================================================================
  if (selectedEdge) {
    const srcNode = nodes.find((n) => n.id === selectedEdge.source);
    const tgtNode = nodes.find((n) => n.id === selectedEdge.target);
    const srcPort = srcNode?.data.ports.find((p) => p.id === selectedEdge.sourceHandle);
    const tgtPort = tgtNode?.data.ports.find((p) => p.id === selectedEdge.targetHandle);
    const health = computeLinkHealth(srcPort, tgtPort);

    const renderEndpointCard = (
      sideTitle: string,
      node: DeviceNode | undefined,
      port: DevicePort | undefined
    ) => {
      if (!node || !port) {
        return (
          <div className="rounded-lg border border-dashed border-[#d4d2ca] bg-[#faf9f6] p-3 text-xs text-zinc-400">
            未找到 {sideTitle} 端口信息
          </div>
        );
      }
      const statusMeta = PORT_STATUS_META[port.status];
      const isEndpointSwitchLike =
        node.data.deviceType !== 'BBU' && node.data.deviceType !== 'SERVER';

      return (
        <div className="rounded-lg border border-[#dfddd6] bg-[#faf9f6] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 rounded border border-[#d4d2ca] bg-white px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-zinc-700">
                {sideTitle}
              </span>
              <span className="truncate text-xs font-semibold text-zinc-900">
                {node.data.name}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onFocusDevice(node.id)}
              className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-600 transition-colors hover:bg-[#eeede7] hover:text-zinc-900 cursor-pointer"
              title="居中定位该设备"
            >
              <Crosshair className="h-3 w-3" />
              定位
            </button>
          </div>

          <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-500 font-tabular">
            <span>{node.data.deviceType}</span>
            <span className="text-zinc-300">·</span>
            <span className="font-mono-tech">{node.data.mgmtIp || '未配 IP'}</span>
          </div>

          <div className="mt-2.5 rounded-md border border-[#dfddd6] bg-white p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] text-zinc-400">端口</div>
                <div className="truncate font-mono-tech text-sm font-semibold text-zinc-900">
                  {port.name}
                  <span className="ml-1.5 text-[11px] font-normal text-zinc-400">
                    #{port.index}
                  </span>
                </div>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                {statusMeta.shortLabel}
              </span>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-[#f0efe9] pt-2 text-[11px] font-tabular">
              <div className="flex justify-between">
                <span className="text-zinc-400">速率</span>
                <span className="font-mono-tech font-medium text-zinc-800">{port.speed}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">介质</span>
                <span className="truncate font-medium text-zinc-800">
                  {PORT_MEDIA_LABEL[port.media].split(' ')[0]}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">收光 Rx</span>
                <span className="font-mono-tech text-zinc-800">{port.rxPower ?? '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">发光 Tx</span>
                <span className="font-mono-tech text-zinc-800">{port.txPower ?? '—'}</span>
              </div>
            </div>

            {isEndpointSwitchLike && (
              <div className="mt-2 flex items-center justify-between border-t border-[#f0efe9] pt-2">
                <span className="text-[10px] text-zinc-400">手动切换</span>
                <div className="flex items-center gap-1">
                  {STATUS_OPTIONS.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() =>
                        onUpdatePort(node.id, port.id, {
                          status: st,
                          rxPower:
                            st === 'up' && port.media !== 'copper'
                              ? port.rxPower ?? '-10.2 dBm'
                              : undefined,
                          txPower:
                            st === 'up' && port.media !== 'copper'
                              ? port.txPower ?? '-2.1 dBm'
                              : undefined,
                        })
                      }
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                        port.status === st
                          ? 'bg-zinc-900 text-white'
                          : 'bg-[#f3f2ed] text-zinc-600 hover:bg-[#e5e3db]'
                      }`}
                    >
                      {PORT_STATUS_META[st].shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      );
    };

    return (
      <div className="pointer-events-auto popover-shadow absolute bottom-4 left-1/2 z-40 w-[760px] max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-xl border border-[#d4d2ca] bg-white">
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-t-[11px] border-b px-4 py-2.5"
          style={{
            backgroundColor: health.bgColor,
            borderColor: health.borderColor,
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: health.color }}
            />
            <span className="text-xs font-semibold" style={{ color: health.color }}>
              {health.label}
            </span>
            <span className="text-zinc-300">|</span>
            <span className="truncate text-xs font-semibold text-zinc-900">
              {selectedEdge.data?.label || '未命名连线'}
            </span>
            <span className="hidden text-[11px] text-zinc-500 sm:inline">
              — {health.reason}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowLinkEdit((v) => !v)}
              className={`h-7 rounded-md border px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                showLinkEdit
                  ? 'border-zinc-900 bg-zinc-900 text-white'
                  : 'border-[#d4d2ca] bg-white text-zinc-700 hover:bg-[#f3f2ed]'
              }`}
            >
              {showLinkEdit ? '收起编辑' : '编辑链路'}
            </button>
            <button
              type="button"
              onClick={() => onDeleteEdge(selectedEdge.id)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[#d4d2ca] bg-white text-zinc-500 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
              title="删除此连线"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onCloseSelection}
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-black/5 hover:text-zinc-900 cursor-pointer"
              title="关闭 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-3.5">
          <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
            {renderEndpointCard('A 端', srcNode, srcPort)}

            <div className="flex flex-row items-center justify-center gap-1.5 md:flex-col">
              <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[#dfddd6] bg-[#faf9f6] text-zinc-600">
                <ArrowRightLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
              </div>
              <span className="text-[10px] font-medium text-zinc-600">
                {selectedEdge.data?.cableType || '光纤'}
              </span>
              {selectedEdge.data?.fiberCode && (
                <span className="font-mono-tech text-[10px] text-zinc-400">
                  {selectedEdge.data.fiberCode}
                </span>
              )}
            </div>

            {renderEndpointCard('B 端', tgtNode, tgtPort)}
          </div>

          {showLinkEdit && (
            <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-[#eceae3] pt-3 sm:grid-cols-4">
              <div>
                <label className="block text-[11px] font-medium text-zinc-500">链路名称</label>
                <input
                  type="text"
                  value={selectedEdge.data?.label ?? ''}
                  onChange={(e) => onUpdateEdge(selectedEdge.id, { label: e.target.value })}
                  className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-500">线缆类型</label>
                <select
                  value={selectedEdge.data?.cableType ?? '单模光纤'}
                  onChange={(e) =>
                    onUpdateEdge(selectedEdge.id, { cableType: e.target.value as CableType })
                  }
                  className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                >
                  {CABLE_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-500">纤芯 / 波道号</label>
                <input
                  type="text"
                  value={selectedEdge.data?.fiberCode ?? ''}
                  onChange={(e) => onUpdateEdge(selectedEdge.id, { fiberCode: e.target.value })}
                  placeholder="SM-A01/02"
                  className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2 font-mono-tech text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-500">备注</label>
                <input
                  type="text"
                  value={selectedEdge.data?.remark ?? ''}
                  onChange={(e) => onUpdateEdge(selectedEdge.id, { remark: e.target.value })}
                  placeholder="路由或维护说明"
                  className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 浮窗 2：设备与端口配置弹窗（含「基础与端口」+「连接与加密凭据」双页签）
  // =========================================================================
  if (selectedNode) {
    const { data } = selectedNode;
    const isBbuDevice = data.deviceType === 'BBU';
    const isSwitchManaged = !isBbuDevice && data.deviceType !== 'SERVER';
    const opticalCount = data.ports.filter((p) => p.media !== 'copper').length;
    const copperCount = data.ports.length - opticalCount;
    const bbuSlotCfg = normalizeBbuSlotConfig(data.bbuSlots, data.bbuSlotMode);
    const activeBbuMode = bbuSlotCfg.mode;
    const hasSlot6 = activeBbuMode === 'both' || activeBbuMode === 'left';
    const hasSlot7 = activeBbuMode === 'both' || activeBbuMode === 'right';
    const bbuVisualSlots = isBbuDevice
      ? buildBbuSlots(data.ports, [6, 7], activeBbuMode)
      : null;
    const visualBanks = !isBbuDevice && data.ports.length > 8 ? buildSwitchBanks(data.ports) : null;

    const handleChangeBbuSlotMode = (nextMode: BbuSlotMode) => {
      onUpdateDevice(selectedNode.id, {
        bbuSlots: [6, 7],
        bbuSlotMode: nextMode,
      });
    };

    const handleToggleBbuSlot = (slotNo: 6 | 7) => {
      const next6 = slotNo === 6 ? !hasSlot6 : hasSlot6;
      const next7 = slotNo === 7 ? !hasSlot7 : hasSlot7;
      // 两个槽位至少选一个
      if (!next6 && !next7) return;
      const nextMode: BbuSlotMode = next6 && next7 ? 'both' : next6 ? 'left' : 'right';
      handleChangeBbuSlotMode(nextMode);
    };

    const filteredPorts = data.ports.filter((p) => {
      const conn = portConnections.get(`${selectedNode.id}::${p.id}`);
      if (portFilter === 'optical' && p.media === 'copper') return false;
      if (portFilter === 'copper' && p.media !== 'copper') return false;
      if (portFilter === 'connected' && !conn) return false;
      if (portFilter === 'down' && p.status !== 'down') return false;
      if (portSearch.trim()) {
        const kw = portSearch.trim().toLowerCase();
        return (
          p.name.toLowerCase().includes(kw) ||
          String(p.index).includes(kw) ||
          (conn?.peerDeviceName.toLowerCase().includes(kw) ?? false)
        );
      }
      return true;
    });

    const handleApplyRangeMedia = (media: PortMedia) => {
      const s = Math.max(1, Math.min(data.ports.length, Number.parseInt(rangeStart, 10) || 1));
      const e = Math.max(1, Math.min(data.ports.length, Number.parseInt(rangeEnd, 10) || data.ports.length));
      const lo = Math.min(s, e);
      const hi = Math.max(s, e);
      const ids = data.ports.filter((p) => p.index >= lo && p.index <= hi).map((p) => p.id);
      if (ids.length > 0) {
        onBatchUpdatePortsMedia(selectedNode.id, ids, media);
      }
    };

    const handlePresetCopperPlusOptical = (opticalTailCount: number) => {
      const total = data.ports.length;
      const tail = Math.min(total, Math.max(1, opticalTailCount));
      const copperIds = data.ports.slice(0, total - tail).map((p) => p.id);
      const opticalIds = data.ports.slice(total - tail).map((p) => p.id);
      if (copperIds.length > 0) onBatchUpdatePortsMedia(selectedNode.id, copperIds, 'copper');
      if (opticalIds.length > 0) onBatchUpdatePortsMedia(selectedNode.id, opticalIds, 'single_mode');
    };

    const handlePresetRightBankOptical = () => {
      if (visualBanks && visualBanks.length >= 2) {
        const rightBank = visualBanks[visualBanks.length - 1];
        const opticalIdSet = new Set([...rightBank.top, ...rightBank.bottom].map((p) => p.id));
        const opticalIds = data.ports.filter((p) => opticalIdSet.has(p.id)).map((p) => p.id);
        const copperIds = data.ports.filter((p) => !opticalIdSet.has(p.id)).map((p) => p.id);
        if (copperIds.length > 0) onBatchUpdatePortsMedia(selectedNode.id, copperIds, 'copper');
        if (opticalIds.length > 0) onBatchUpdatePortsMedia(selectedNode.id, opticalIds, 'single_mode');
      } else {
        const half = Math.ceil(data.ports.length / 2);
        const copperIds = data.ports.slice(0, half).map((p) => p.id);
        const opticalIds = data.ports.slice(half).map((p) => p.id);
        if (copperIds.length > 0) onBatchUpdatePortsMedia(selectedNode.id, copperIds, 'copper');
        if (opticalIds.length > 0) onBatchUpdatePortsMedia(selectedNode.id, opticalIds, 'single_mode');
      }
    };

    const handleApplyPortCount = () => {
      const parsed = Number.parseInt(portCountDraft, 10);
      if (Number.isNaN(parsed)) return;
      const clamped = Math.max(1, Math.min(64, parsed));
      setPortCountDraft(String(clamped));
      onChangePortCount(selectedNode.id, clamped);
    };

    const buildCredPayload = (): DeviceCredentialInput => ({
      mgmtIp: data.mgmtIp,
      username: credUsername.trim(),
      password: credPassword || undefined,
      snmpCommunity: credCommunity.trim() || undefined,
      sshPort: Number.parseInt(credSshPort, 10) || 22,
      telnetPort: Number.parseInt(credTelnetPort, 10) || 23,
      snmpPort: Number.parseInt(credSnmpPort, 10) || 161,
      preferredProtocol: credProtocol,
      enableFallback: credFallback,
      cliCommand: credCliCmd.trim(),
    });

    const handleSaveCredentials = async () => {
      setSavingCred(true);
      try {
        onUpdateDevice(selectedNode.id, { collectorProtocol: credProtocol });
        const saved = await onSaveCredential(selectedNode.id, buildCredPayload());
        if (saved) {
          setCredPassword('');
          setCredCommunity('');
        }
      } finally {
        setSavingCred(false);
      }
    };

    const handleTestConnection = async () => {
      setTestingCred(true);
      setTestResult(null);
      try {
        const res = await onTestPollDevice(selectedNode.id, buildCredPayload());
        setTestResult(res);
      } finally {
        setTestingCred(false);
      }
    };

    return (
      <div
        className="absolute inset-0 z-40 flex items-center justify-center bg-zinc-950/25 p-4"
        onClick={onCloseSelection}
      >
        <div
          className="popover-shadow flex max-h-[90vh] w-[880px] max-w-full flex-col overflow-hidden rounded-xl border border-[#d4d2ca] bg-white"
          onClick={(e) => e.stopPropagation()}
        >
          {/* 弹窗顶栏 */}
          <div className="flex items-center justify-between border-b border-[#dfddd6] bg-[#faf9f6] px-5 py-3">
            <div className="flex items-baseline gap-2.5">
              <h2 className="text-sm font-semibold text-zinc-900">{data.name}</h2>
              <span className="font-mono-tech text-xs text-zinc-500">
                {data.deviceType} · {data.ports.length} 口 · {data.mgmtIp || '未配 IP'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {!isBbuDevice && (
                <button
                  type="button"
                  onClick={() => onOpenTerminal(selectedNode.id)}
                  className="flex h-7 items-center gap-1 rounded-md bg-zinc-900 px-2.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 cursor-pointer"
                  title="登录该设备 SSH / Telnet 后台终端下发命令"
                >
                  <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                  后台终端
                </button>
              )}
              <button
                type="button"
                onClick={() => onDeleteDevice(selectedNode.id)}
                className="flex h-7 items-center gap-1 rounded-md border border-[#d4d2ca] bg-white px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除设备
              </button>
              <button
                type="button"
                onClick={onCloseSelection}
                className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-[#eeede7] hover:text-zinc-900 cursor-pointer"
                title="关闭 (Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 双栏主体 */}
          <div className="grid flex-1 grid-cols-1 divide-y divide-[#dfddd6] overflow-hidden md:grid-cols-[335px_1fr] md:divide-x md:divide-y-0">
            {/* 左栏：基础与端口数（非 BBU 设备附带「实机连接凭据」页签） */}
            <div className="flex flex-col overflow-hidden bg-[#faf9f6]/60">
              {!isBbuDevice && (
                <div className="grid grid-cols-2 border-b border-[#dfddd6] bg-[#f3f2ed] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setLeftTab('basic')}
                    className={`rounded-md py-1.5 font-medium transition-colors cursor-pointer ${
                      leftTab === 'basic'
                        ? 'bg-white text-zinc-900 shadow-2xs'
                        : 'text-zinc-500 hover:text-zinc-800'
                    }`}
                  >
                    基础与端口数
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftTab('connect')}
                    className={`flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition-colors cursor-pointer ${
                      leftTab === 'connect'
                        ? 'bg-white text-zinc-900 shadow-2xs'
                        : 'text-zinc-500 hover:text-zinc-800'
                    }`}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    实机连接凭据
                  </button>
                </div>
              )}

              {isBbuDevice || leftTab === 'basic' ? (
                <div className="flex-1 space-y-4 overflow-y-auto p-4">
                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500">设备名称</label>
                      <input
                        type="text"
                        value={data.name}
                        onChange={(e) => onUpdateDevice(selectedNode.id, { name: e.target.value })}
                        className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2.5 text-xs font-medium text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500">设备类型</label>
                        <select
                          value={data.deviceType}
                          onChange={(e) =>
                            onUpdateDevice(selectedNode.id, {
                              deviceType: e.target.value as DeviceType,
                            })
                          }
                          className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                        >
                          <option value="SWITCH">传输交换机</option>
                          <option value="BBU">基站 BBU</option>
                          <option value="SERVER">服务器</option>
                          <option value="OTN">OTN 光传输</option>
                          <option value="SDH">SDH 接入</option>
                          <option value="PTN">PTN 汇聚</option>
                          <option value="WDM">WDM 波分</option>
                          <option value="CUSTOM">自定义设备</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-zinc-500">维护管理 IP</label>
                        <input
                          type="text"
                          value={data.mgmtIp}
                          onChange={(e) => onUpdateDevice(selectedNode.id, { mgmtIp: e.target.value })}
                          placeholder="10.10.1.1"
                          className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2.5 font-mono-tech text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500">厂商 / 型号</label>
                      <input
                        type="text"
                        value={`${data.vendor}${data.model ? ` ${data.model}` : ''}`}
                        onChange={(e) => {
                          const parts = e.target.value.split(' ');
                          onUpdateDevice(selectedNode.id, {
                            vendor: parts[0] ?? '',
                            model: parts.slice(1).join(' '),
                          });
                        }}
                        className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* 基站 BBU 专属：Slot 6 / Slot 7 复选（至少选一个，未选一端保留空槽假面板） */}
                  {isBbuDevice && (
                    <div className="space-y-2 border-t border-[#dfddd6] pt-4">
                      <div className="flex items-baseline justify-between">
                        <span className="text-xs font-semibold text-zinc-900">BBU 槽位 (Slot)</span>
                        <span className="text-[10.5px] text-zinc-500">至少选一个</span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { slotNo: 6 as const, checked: hasSlot6, locked: hasSlot6 && !hasSlot7 },
                            { slotNo: 7 as const, checked: hasSlot7, locked: hasSlot7 && !hasSlot6 },
                          ]
                        ).map((item) => (
                          <button
                            key={item.slotNo}
                            type="button"
                            onClick={() => handleToggleBbuSlot(item.slotNo)}
                            title={
                              item.locked
                                ? 'Slot 6 与 Slot 7 至少保留一个槽位'
                                : item.checked
                                ? `点击清空 Slot ${item.slotNo}（保留空槽位）`
                                : `点击启用 Slot ${item.slotNo}`
                            }
                            className={`flex h-9 items-center justify-between rounded-md border px-2.5 transition-colors ${
                              item.checked
                                ? 'border-red-600 bg-red-50/80 text-zinc-900'
                                : 'border-dashed border-[#d4d2ca] bg-white text-zinc-400 hover:border-zinc-400 hover:text-zinc-700'
                            } ${item.locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-[9px] font-bold ${
                                  item.checked
                                    ? 'border-red-600 bg-red-600 text-white'
                                    : 'border-zinc-300 bg-white text-transparent'
                                }`}
                              >
                                ✓
                              </span>
                              <span className="font-mono-tech text-xs font-semibold">
                                Slot {item.slotNo}
                              </span>
                            </div>
                            <span
                              className={`text-[10px] font-medium ${
                                item.checked ? 'text-red-700' : 'text-zinc-400'
                              }`}
                            >
                              {item.checked ? '有板' : '空槽'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 自定义端口数 */}
                  <div className="space-y-2.5 border-t border-[#dfddd6] pt-4">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs font-semibold text-zinc-900">自定义端口数</span>
                      <span className="font-mono-tech text-[11px] text-zinc-500">
                        光 {opticalCount} · 电 {copperCount}
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-1">
                      {PORT_COUNT_PRESETS.map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => onChangePortCount(selectedNode.id, num)}
                          className={`h-7 rounded-md border font-mono-tech text-xs font-medium transition-colors cursor-pointer ${
                            data.ports.length === num
                              ? 'border-zinc-900 bg-zinc-900 text-white'
                              : 'border-[#d4d2ca] bg-white text-zinc-700 hover:bg-[#eeede7]'
                          }`}
                        >
                          {num} 口
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={64}
                        value={portCountDraft}
                        onChange={(e) => setPortCountDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleApplyPortCount();
                        }}
                        className="h-8 w-24 rounded-md border border-[#d4d2ca] bg-white px-2.5 font-mono-tech text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleApplyPortCount}
                        className="h-8 rounded-md bg-zinc-900 px-3 text-xs font-medium text-white transition-colors hover:bg-zinc-800 cursor-pointer"
                      >
                        应用端口数
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* 实机连接与 AES-256 加密凭据配置页签 */
                <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                  {!backendOnline && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
                      需启动后端服务 (<code className="font-mono-tech">npm run server</code>) 以加密保存凭据并发起实机采集
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500">维护管理 IP</label>
                      <input
                        type="text"
                        value={data.mgmtIp}
                        onChange={(e) => onUpdateDevice(selectedNode.id, { mgmtIp: e.target.value })}
                        placeholder="如 10.10.1.11"
                        className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2.5 font-mono-tech text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500">首选采集协议</label>
                      <select
                        value={credProtocol}
                        onChange={(e) => setCredProtocol(e.target.value as CollectorProtocol)}
                        className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      >
                        <option value="auto">跟随全局策略</option>
                        <option value="snmp">SNMP v2c</option>
                        <option value="ssh">SSH2 登录</option>
                        <option value="telnet">Telnet 登录</option>
                        <option value="mock">Mock 模拟</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={credFallback}
                      onChange={(e) => setCredFallback(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-zinc-900"
                    />
                    <span>首选方式不通时，自动换其他协议重试 (SNMP/SSH/Telnet)</span>
                  </label>

                  <div className="grid grid-cols-2 gap-2 border-t border-[#eceae3] pt-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500">
                        登录账号 (SSH/Telnet)
                      </label>
                      <input
                        type="text"
                        value={credUsername}
                        onChange={(e) => setCredUsername(e.target.value)}
                        placeholder="如 admin"
                        autoComplete="off"
                        className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-500">
                        登录密码 {activeCred?.hasPassword && <span className="text-emerald-700">· 已加密</span>}
                      </label>
                      <div className="relative mt-1">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={credPassword}
                          onChange={(e) => setCredPassword(e.target.value)}
                          placeholder={activeCred?.hasPassword ? '留空保持原密码' : '输入登录密码'}
                          autoComplete="new-password"
                          className="h-8 w-full rounded-md border border-[#d4d2ca] bg-white pl-2.5 pr-7 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500">
                      SNMP 只读团体字 (Community){' '}
                      {activeCred?.hasSnmpCommunity && <span className="text-emerald-700">· 已加密</span>}
                    </label>
                    <input
                      type="text"
                      value={credCommunity}
                      onChange={(e) => setCredCommunity(e.target.value)}
                      placeholder={
                        activeCred?.hasSnmpCommunity ? '留空保持原团体字' : '默认 public'
                      }
                      className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2.5 font-mono-tech text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-zinc-500">SSH 端口</label>
                      <input
                        type="number"
                        value={credSshPort}
                        onChange={(e) => setCredSshPort(e.target.value)}
                        className="mt-1 h-7 w-full rounded-md border border-[#d4d2ca] bg-white px-2 font-mono-tech text-xs focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-zinc-500">Telnet 端口</label>
                      <input
                        type="number"
                        value={credTelnetPort}
                        onChange={(e) => setCredTelnetPort(e.target.value)}
                        className="mt-1 h-7 w-full rounded-md border border-[#d4d2ca] bg-white px-2 font-mono-tech text-xs focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-zinc-500">SNMP 端口</label>
                      <input
                        type="number"
                        value={credSnmpPort}
                        onChange={(e) => setCredSnmpPort(e.target.value)}
                        className="mt-1 h-7 w-full rounded-md border border-[#d4d2ca] bg-white px-2 font-mono-tech text-xs focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500">
                      自定义 CLI 查询命令（选填）
                    </label>
                    <input
                      type="text"
                      value={credCliCmd}
                      onChange={(e) => setCredCliCmd(e.target.value)}
                      placeholder="留空按厂商自动识别（如 display interface brief）"
                      className="mt-1 h-8 w-full rounded-md border border-[#d4d2ca] bg-white px-2.5 font-mono-tech text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </div>

                  {/* 保存凭据 + 测试连接按钮 */}
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      disabled={!backendOnline || savingCred}
                      onClick={() => void handleSaveCredentials()}
                      className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-zinc-900 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                    >
                      {savingCred ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      保存加密凭据
                    </button>
                    <button
                      type="button"
                      disabled={!backendOnline || testingCred}
                      onClick={() => void handleTestConnection()}
                      className="flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#d4d2ca] bg-white text-xs font-medium text-zinc-800 hover:bg-[#f3f2ed] disabled:opacity-50 cursor-pointer"
                    >
                      {testingCred ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      测试连接试采
                    </button>
                  </div>

                  {/* 实时测试协议降级轨迹 */}
                  {testResult && (
                    <div
                      className={`rounded-lg border p-2.5 text-[11px] ${
                        testResult.ok
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                          : 'border-red-200 bg-red-50/70 text-red-900'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        {testResult.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-red-600" />
                        )}
                        <span>
                          {testResult.ok
                            ? `采集成功（命中 ${testResult.usedProtocol?.toUpperCase()} · 匹配 ${testResult.matchedCount} 口）`
                            : '所有尝试方式均未连通'}
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-1 font-mono-tech text-[10px]">
                        {testResult.attempts.map((a, idx) => (
                          <div key={idx} className="flex items-start gap-1.5">
                            <span className={a.ok ? 'text-emerald-700' : 'text-red-600'}>
                              {a.ok ? '✓' : '✗'}
                            </span>
                            <span className="uppercase font-semibold">{a.protocol}</span>
                            <span className="text-zinc-500">({a.durationMs}ms)</span>
                            <span className="break-all text-zinc-700">
                              {a.ok ? a.detail : a.error}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 最近一次后台采集记录 */}
                  {!testResult && activeCred?.lastSyncedAt && (
                    <div className="rounded-md border border-[#dfddd6] bg-white p-2 text-[10px] text-zinc-500">
                      <div>
                        上次采集：{activeCred.lastSyncedAt}
                        {activeCred.lastProtocol && (
                          <span className="ml-1.5 rounded bg-emerald-50 px-1 py-0.2 font-mono-tech text-emerald-700">
                            {activeCred.lastProtocol.toUpperCase()}
                          </span>
                        )}
                      </div>
                      {activeCred.lastError && (
                        <div className="mt-1 break-all text-red-600">{activeCred.lastError}</div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 右栏：光/电口可视化快速配置 + 端口列表逐口编辑 */}
            <div className="flex flex-col overflow-hidden p-4">
              {/* 顶部：光/电口快捷设置面板（一键预设 + 区间批量 + 拖拽刷选矩阵） */}
              <div className="rounded-lg border border-[#dfddd6] bg-[#faf9f6] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-zinc-900">光/电口快捷配置</span>
                    <span className="text-[10px] text-zinc-500">单击切换，按住拖动连片刷选</span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] font-tabular">
                    <span className="inline-flex items-center gap-1 text-sky-700">
                      <span className="h-2 w-2 rounded-[2px] bg-sky-500" />
                      光口 {opticalCount}
                    </span>
                    <span className="inline-flex items-center gap-1 text-amber-700">
                      <span className="h-2 w-2 rounded-[2px] bg-amber-500" />
                      电口 {copperCount}
                    </span>
                  </div>
                </div>

                {/* 一键预设 + 按区间批量设置 */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        onBatchUpdatePortsMedia(
                          selectedNode.id,
                          data.ports.map((p) => p.id),
                          'single_mode'
                        )
                      }
                      className="rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
                    >
                      全设光口
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onBatchUpdatePortsMedia(
                          selectedNode.id,
                          data.ports.map((p) => p.id),
                          'copper'
                        )
                      }
                      className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                    >
                      全设电口
                    </button>
                    {data.ports.length >= 6 && (
                      <button
                        type="button"
                        onClick={() => handlePresetCopperPlusOptical(4)}
                        className="rounded border border-[#d4d2ca] bg-white px-2 py-0.5 text-[10.5px] font-medium text-zinc-700 hover:bg-[#eeede7] cursor-pointer"
                        title="前 N-4 个端口设为 RJ45 电口，后 4 个端口设为 SFP+ 光口上联"
                      >
                        前电后4光
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handlePresetRightBankOptical}
                      className="rounded border border-[#d4d2ca] bg-white px-2 py-0.5 text-[10.5px] font-medium text-zinc-700 hover:bg-[#eeede7] cursor-pointer"
                      title="左侧设为电口，最右侧一组（或右半侧）设为光口"
                    >
                      左电右光
                    </button>
                  </div>

                  <div className="flex items-center gap-1 text-[10.5px] text-zinc-600">
                    <span>区间</span>
                    <input
                      type="number"
                      min={1}
                      max={data.ports.length}
                      value={rangeStart}
                      onChange={(e) => setRangeStart(e.target.value)}
                      className="h-6 w-11 rounded border border-[#d4d2ca] bg-white px-1 text-center font-mono-tech text-[10.5px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                    <span>~</span>
                    <input
                      type="number"
                      min={1}
                      max={data.ports.length}
                      value={rangeEnd}
                      onChange={(e) => setRangeEnd(e.target.value)}
                      className="h-6 w-11 rounded border border-[#d4d2ca] bg-white px-1 text-center font-mono-tech text-[10.5px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleApplyRangeMedia('single_mode')}
                      className="h-6 rounded border border-sky-200 bg-sky-50 px-1.5 text-[10px] font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
                    >
                      设光
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyRangeMedia('copper')}
                      className="h-6 rounded border border-amber-200 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                    >
                      设电
                    </button>
                  </div>
                </div>

                {/* 可视化端口刷选矩阵（按端口数/BBU 槽位自动均分铺满，消除左右留白） */}
                <div className="mt-2 select-none rounded-md border border-[#2c3440] bg-[#1a2029] p-2">
                  {bbuVisualSlots ? (
                    <div className="grid grid-cols-2 gap-2">
                      {bbuVisualSlots.map((slot) => {
                        if (slot.isEmpty) {
                          return (
                            <div
                              key={`${slot.slotIndex}-${slot.slotNumber}-empty`}
                              className="flex flex-col justify-between gap-1 rounded border border-dashed border-slate-600/70 bg-[#11161e]/60 p-1.5"
                            >
                              <div className="flex items-center justify-between gap-1.5 px-0.5">
                                <span className="font-mono-tech text-[9.5px] font-medium text-slate-400">
                                  {slot.label}
                                  <span className="ml-1 text-[8.5px] text-slate-500">空槽</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleChangeBbuSlotMode('both')}
                                  className="rounded bg-slate-800 px-1.5 py-[1px] text-[9px] text-slate-300 hover:bg-slate-700 hover:text-white cursor-pointer"
                                >
                                  启用双槽
                                </button>
                              </div>
                              <div className="flex h-6 items-center justify-center rounded-[3px] border border-dashed border-slate-700/80 bg-[#0d1117]/70 font-mono-tech text-[9px] tracking-widest text-slate-500">
                                空槽位 · 未插板
                              </div>
                            </div>
                          );
                        }

                        const slotPorts = [...slot.top, ...slot.bottom];
                        const slotPortIds = slotPorts.map((p) => p.id);
                        const slotIsAllOptical =
                          slotPorts.length > 0 && slotPorts.every((p) => p.media !== 'copper');
                        return (
                          <div
                            key={`${slot.slotIndex}-${slot.slotNumber}`}
                            className="flex flex-col gap-1 rounded border border-red-500/35 bg-[#11161e] p-1.5"
                          >
                            <div className="flex items-center justify-between gap-1.5 px-0.5">
                              <span className="font-mono-tech text-[9.5px] font-semibold text-red-300">
                                {slot.label}
                                <span className="ml-1 text-[8.5px] font-normal text-slate-400">
                                  {slot.isActive ? '主' : '备'}
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onBatchUpdatePortsMedia(
                                    selectedNode.id,
                                    slotPortIds,
                                    slotIsAllOptical ? 'copper' : 'single_mode'
                                  )
                                }
                                className="rounded bg-slate-800 px-1.5 py-[1px] text-[9px] text-slate-300 hover:bg-slate-700 hover:text-white cursor-pointer"
                              >
                                {slotIsAllOptical ? '整槽转电' : '整槽转光'}
                              </button>
                            </div>
                            <div
                              className="grid gap-1"
                              style={{
                                gridTemplateColumns: `repeat(${Math.min(6, Math.max(1, slotPorts.length))}, minmax(0, 1fr))`,
                              }}
                            >
                              {slotPorts.map((port) => {
                                const isOpt = port.media !== 'copper';
                                return (
                                  <button
                                    key={port.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      const next: PortMedia = isOpt ? 'copper' : 'single_mode';
                                      setPaintMedia(next);
                                      onBatchUpdatePortsMedia(selectedNode.id, [port.id], next);
                                    }}
                                    onMouseEnter={() => {
                                      if (!paintMedia) return;
                                      const alreadyMatches =
                                        paintMedia === 'copper' ? !isOpt : isOpt;
                                      if (!alreadyMatches) {
                                        onBatchUpdatePortsMedia(selectedNode.id, [port.id], paintMedia);
                                      }
                                    }}
                                    title={`${port.name}（${slot.label} · ${isOpt ? '光口 SFP+' : '电口 RJ45'}，单击或拖动刷选切换）`}
                                    className={`flex h-6 w-full flex-col items-center justify-center rounded-[3px] border font-mono-tech text-[9px] font-semibold leading-none transition-colors cursor-pointer ${
                                      isOpt
                                        ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 hover:bg-sky-500/35'
                                        : 'border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/35'
                                    }`}
                                  >
                                    <span>{port.index}</span>
                                    <span className="text-[7px] font-normal opacity-85">
                                      {isOpt ? '光' : '电'}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : visualBanks ? (
                    (() => {
                      const bankCols =
                        visualBanks.length === 1
                          ? 1
                          : visualBanks.length === 3 || visualBanks.length >= 5
                          ? 3
                          : 2;
                      const isCompactThreeCol = bankCols === 3;
                      return (
                        <div
                          className={`grid gap-2 ${
                            bankCols === 1
                              ? 'grid-cols-1'
                              : bankCols === 3
                              ? 'grid-cols-3'
                              : 'grid-cols-2'
                          }`}
                        >
                          {visualBanks.map((bank) => {
                            const bankPortIds = [...bank.top, ...bank.bottom].map((p) => p.id);
                            const bankIsAllOptical = bank.mediaKind === 'optical';
                            return (
                              <div
                                key={bank.index}
                                className={`flex flex-col gap-1 rounded border border-slate-600/60 bg-[#11161e] ${
                                  isCompactThreeCol ? 'p-1' : 'p-1.5'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5 px-0.5">
                                  <span className="font-mono-tech text-[9px] text-slate-400">
                                    组 {bank.index + 1}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onBatchUpdatePortsMedia(
                                        selectedNode.id,
                                        bankPortIds,
                                        bankIsAllOptical ? 'copper' : 'single_mode'
                                      )
                                    }
                                    className="rounded bg-slate-800 px-1.5 py-[1px] text-[9px] text-slate-300 hover:bg-slate-700 hover:text-white cursor-pointer"
                                    title={`将第 ${bank.index + 1} 组全部切换为${bankIsAllOptical ? '电口' : '光口'}`}
                                  >
                                    {bankIsAllOptical ? '整组转电' : '整组转光'}
                                  </button>
                                </div>
                                {[bank.top, bank.bottom].map(
                                  (row, rIdx) =>
                                    row.length > 0 && (
                                      <div
                                        key={rIdx}
                                        className={`grid grid-cols-6 ${
                                          isCompactThreeCol ? 'gap-[2px]' : 'gap-1'
                                        }`}
                                      >
                                        {row.map((port) => {
                                          const isOpt = port.media !== 'copper';
                                          return (
                                            <button
                                              key={port.id}
                                              type="button"
                                              onMouseDown={(e) => {
                                                e.preventDefault();
                                                const next: PortMedia = isOpt
                                                  ? 'copper'
                                                  : 'single_mode';
                                                setPaintMedia(next);
                                                onBatchUpdatePortsMedia(
                                                  selectedNode.id,
                                                  [port.id],
                                                  next
                                                );
                                              }}
                                              onMouseEnter={() => {
                                                if (!paintMedia) return;
                                                const alreadyMatches =
                                                  paintMedia === 'copper' ? !isOpt : isOpt;
                                                if (!alreadyMatches) {
                                                  onBatchUpdatePortsMedia(
                                                    selectedNode.id,
                                                    [port.id],
                                                    paintMedia
                                                  );
                                                }
                                              }}
                                              title={`${port.name}（当前：${isOpt ? '光口 SFP+' : '电口 RJ45'}，单击或拖动刷选切换）`}
                                              className={`flex h-6 w-full flex-col items-center justify-center rounded-[3px] border font-mono-tech text-[9px] font-semibold leading-none transition-colors cursor-pointer ${
                                                isOpt
                                                  ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 hover:bg-sky-500/35'
                                                  : 'border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/35'
                                              }`}
                                            >
                                              <span>{port.index}</span>
                                              <span className="text-[7px] font-normal opacity-85">
                                                {isOpt ? '光' : '电'}
                                              </span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()
                  ) : (
                    <div
                      className="grid justify-center gap-1.5"
                      style={{
                        gridTemplateColumns:
                          data.ports.length <= 3
                            ? `repeat(${Math.max(1, data.ports.length)}, minmax(0, 110px))`
                            : `repeat(${data.ports.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {data.ports.map((port) => {
                        const isOpt = port.media !== 'copper';
                        return (
                          <button
                            key={port.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              const next: PortMedia = isOpt ? 'copper' : 'single_mode';
                              setPaintMedia(next);
                              onBatchUpdatePortsMedia(selectedNode.id, [port.id], next);
                            }}
                            onMouseEnter={() => {
                              if (!paintMedia) return;
                              const alreadyMatches = paintMedia === 'copper' ? !isOpt : isOpt;
                              if (!alreadyMatches) {
                                onBatchUpdatePortsMedia(selectedNode.id, [port.id], paintMedia);
                              }
                            }}
                            title={`${port.name}（当前：${isOpt ? '光口 SFP+' : '电口 RJ45'}，单击或拖动刷选切换）`}
                            className={`flex h-8 w-full flex-col items-center justify-center rounded border font-mono-tech text-[10px] font-semibold leading-none transition-colors cursor-pointer ${
                              isOpt
                                ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 hover:bg-sky-500/35'
                                : 'border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/35'
                            }`}
                          >
                            <span>#{port.index}</span>
                            <span className="mt-0.5 text-[8px] font-normal opacity-90">
                              {isOpt ? '光口' : '电口'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-900 font-tabular">
                  端口列表 ({filteredPorts.length} / {data.ports.length})
                </span>
                {isSwitchManaged && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onBatchSetDevicePortsStatus(selectedNode.id, 'up')}
                      title="仅在本地拓扑图中将全部端口置为 UP（不下发至实体设备）"
                      className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      全设 UP
                    </button>
                    <button
                      type="button"
                      onClick={() => onBatchSetDevicePortsStatus(selectedNode.id, 'down')}
                      title="仅在本地拓扑图中将全部端口置为 DOWN（不下发至实体设备）"
                      className="rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                    >
                      全设 DOWN
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-2 flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={portSearch}
                    onChange={(e) => setPortSearch(e.target.value)}
                    placeholder="搜索端口名、序号或对端设备"
                    className="h-8 w-full rounded-md border border-[#d4d2ca] bg-white pl-8 pr-2 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                  />
                </div>
                <select
                  value={portFilter}
                  onChange={(e) =>
                    setPortFilter(
                      e.target.value as 'all' | 'optical' | 'copper' | 'connected' | 'down'
                    )
                  }
                  className="h-8 rounded-md border border-[#d4d2ca] bg-white px-2.5 text-xs text-zinc-700 focus:border-zinc-900 focus:outline-none"
                >
                  <option value="all">全部端口</option>
                  <option value="optical">仅光口 ({opticalCount})</option>
                  <option value="copper">仅电口 ({copperCount})</option>
                  <option value="connected">仅已连线</option>
                  <option value="down">仅 DOWN</option>
                </select>
              </div>

              <div className="mt-2.5 flex-1 divide-y divide-[#eceae3] overflow-y-auto rounded-lg border border-[#dfddd6] bg-white">
                {filteredPorts.length === 0 ? (
                  <div className="py-12 text-center text-xs text-zinc-400">
                    没有符合条件的端口
                  </div>
                ) : (
                  filteredPorts.map((port) => {
                    const conn = portConnections.get(`${selectedNode.id}::${port.id}`);
                    const meta = PORT_STATUS_META[port.status];
                    const isExpanded = expandedPortId === port.id;

                    return (
                      <div
                        key={port.id}
                        className={isExpanded ? 'bg-[#faf9f6]' : 'hover:bg-[#faf9f6]/60'}
                      >
                        <div
                          className="flex items-center justify-between gap-2 px-3 py-2 cursor-pointer"
                          onClick={() => {
                            const next = isExpanded ? null : port.id;
                            setExpandedPortId(next);
                            if (next) onSelectPort(selectedNode.id, port.id);
                          }}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            )}
                            <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`} />
                            <span className="truncate font-mono-tech text-xs font-medium text-zinc-900">
                              {port.name}
                            </span>
                            {conn && (
                              <span className="inline-flex items-center gap-1 truncate text-[11px] text-zinc-500">
                                <Link2 className="h-3 w-3 shrink-0 text-zinc-400" />
                                {conn.peerDeviceName} ({conn.peerPortName})
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {/* 交换机速率只读展示（固定列宽确保所有行垂直对齐） */}
                            {isSwitchManaged && (
                              <span className="w-[38px] text-right font-mono-tech text-[11px] text-zinc-400">
                                {port.speed}
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const nextMedia: PortMedia =
                                  port.media === 'copper' ? 'single_mode' : 'copper';
                                onBatchUpdatePortsMedia(selectedNode.id, [port.id], nextMedia);
                              }}
                              className={`h-5 w-[38px] rounded border text-center text-[10px] font-medium transition-colors cursor-pointer ${
                                port.media === 'copper'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                  : 'border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100'
                              }`}
                              title="一键切换 光口 / 电口"
                            >
                              {port.media === 'copper' ? '电口' : '光口'}
                            </button>

                            {/* 交换机本地状态切换按钮（仅改画布显示，不下发实机命令；固定等宽严格对齐） */}
                            {isSwitchManaged && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const nextStatus: PortStatus = port.status === 'up' ? 'down' : 'up';
                                  onUpdatePort(selectedNode.id, port.id, {
                                    status: nextStatus,
                                    rxPower:
                                      nextStatus === 'up' && port.media !== 'copper'
                                        ? port.rxPower ?? '-10.5 dBm'
                                        : undefined,
                                    txPower:
                                      nextStatus === 'up' && port.media !== 'copper'
                                        ? port.txPower ?? '-2.0 dBm'
                                        : undefined,
                                  });
                                }}
                                className={`h-5 w-[48px] rounded border text-center text-[10px] font-semibold cursor-pointer ${meta.badgeClass}`}
                                title="仅本地切换 UP / DOWN 显示（不下发实机命令）"
                              >
                                {meta.shortLabel}
                              </button>
                            )}
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="space-y-2.5 border-t border-[#eceae3] px-4 py-3 text-xs">
                            <div className="grid grid-cols-2 gap-2.5">
                              <div>
                                <label className="text-[11px] text-zinc-500">端口名称</label>
                                <input
                                  type="text"
                                  value={port.name}
                                  onChange={(e) =>
                                    onUpdatePort(selectedNode.id, port.id, { name: e.target.value })
                                  }
                                  className="mt-1 h-7 w-full rounded border border-[#d4d2ca] bg-white px-2 font-mono-tech text-xs focus:border-zinc-900 focus:outline-none"
                                />
                              </div>
                              {isSwitchManaged ? (
                                <div>
                                  <label className="text-[11px] text-zinc-500">端口状态</label>
                                  <select
                                    value={port.status}
                                    onChange={(e) => {
                                      const st = e.target.value as PortStatus;
                                      onUpdatePort(selectedNode.id, port.id, {
                                        status: st,
                                        rxPower:
                                          st === 'up' && port.media !== 'copper'
                                            ? port.rxPower ?? '-10.5 dBm'
                                            : undefined,
                                        txPower:
                                          st === 'up' && port.media !== 'copper'
                                            ? port.txPower ?? '-2.0 dBm'
                                            : undefined,
                                      });
                                    }}
                                    className="mt-1 h-7 w-full rounded border border-[#d4d2ca] bg-white px-2 text-xs focus:border-zinc-900 focus:outline-none"
                                  >
                                    {STATUS_OPTIONS.map((st) => (
                                      <option key={st} value={st}>
                                        {PORT_STATUS_META[st].label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              ) : (
                                <div>
                                  <label className="text-[11px] text-zinc-500">接口介质</label>
                                  <select
                                    value={port.media}
                                    onChange={(e) =>
                                      onUpdatePort(selectedNode.id, port.id, {
                                        media: e.target.value as PortMedia,
                                      })
                                    }
                                    className="mt-1 h-7 w-full rounded border border-[#d4d2ca] bg-white px-2 text-xs focus:border-zinc-900 focus:outline-none"
                                  >
                                    {(Object.keys(PORT_MEDIA_LABEL) as PortMedia[]).map((m) => (
                                      <option key={m} value={m}>
                                        {PORT_MEDIA_LABEL[m]}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>

                            {isSwitchManaged && (
                              <div className="grid grid-cols-2 gap-2.5">
                                <div>
                                  <label className="text-[11px] text-zinc-500">速率</label>
                                  <select
                                    value={port.speed}
                                    onChange={(e) =>
                                      onUpdatePort(selectedNode.id, port.id, { speed: e.target.value })
                                    }
                                    className="mt-1 h-7 w-full rounded border border-[#d4d2ca] bg-white px-2 text-xs focus:border-zinc-900 focus:outline-none"
                                  >
                                    {SPEED_OPTIONS.map((sp) => (
                                      <option key={sp} value={sp}>
                                        {sp}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="text-[11px] text-zinc-500">接口介质</label>
                                  <select
                                    value={port.media}
                                    onChange={(e) =>
                                      onUpdatePort(selectedNode.id, port.id, {
                                        media: e.target.value as PortMedia,
                                      })
                                    }
                                    className="mt-1 h-7 w-full rounded border border-[#d4d2ca] bg-white px-2 text-xs focus:border-zinc-900 focus:outline-none"
                                  >
                                    {(Object.keys(PORT_MEDIA_LABEL) as PortMedia[]).map((m) => (
                                      <option key={m} value={m}>
                                        {PORT_MEDIA_LABEL[m]}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>
                            )}

                            {conn && (
                              <div className="flex items-center justify-between rounded-md border border-[#dfddd6] bg-white px-2.5 py-1.5 text-[11px] text-zinc-700">
                                <span className="truncate">
                                  已连线至 {conn.peerDeviceName} ({conn.peerPortName})
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onSelectEdge(conn.edgeId)}
                                  className="shrink-0 font-semibold text-zinc-900 underline underline-offset-2 hover:text-zinc-600 cursor-pointer"
                                >
                                  查看两端详情
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
