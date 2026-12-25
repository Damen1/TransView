import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type EdgeTypes,
  type NodeTypes,
} from '@xyflow/react';
import { PanelLeftOpen } from 'lucide-react';
import { BatchDiscoveryModal } from './components/BatchDiscoveryModal';
import { DeviceNode as DeviceNodeComponent } from './components/DeviceNode';
import { DevicePalette } from './components/DevicePalette';
import { DeviceTerminalModal } from './components/DeviceTerminalModal';
import { InspectorPanel } from './components/InspectorPanel';
import { SearchFilterBar } from './components/SearchFilterBar';
import { TopBar } from './components/TopBar';
import type { SaveState } from './components/TopologySwitcher';
import { TransmissionEdge } from './components/TransmissionEdge';
import {
  TopologyContext,
  type PortConnectionInfo,
  type StatusFilterValue,
} from './context/TopologyContext';
import {
  createDemoTopology,
  createPortsForTemplate,
  type DeviceTemplate,
} from './data/templates';
import { defaultStatusProvider } from './services/statusProvider';
import {
  topologyApi,
  type DeviceCredentialInput,
  type DeviceCredentialMasked,
  type DevicePollResult,
  type DiscoveryDeviceInput,
  type DiscoveryResponse,
  type PollingSettings,
  type PortTelemetryItem,
  type TopologyPollResponse,
  type TopologySummary,
} from './services/topologyApi';
import {
  computeLinkHealth,
  generatePorts,
  type DeviceNode,
  type DeviceNodeData,
  type DevicePort,
  type LinkEdge,
  type LinkEdgeData,
  type PortMedia,
  type PortStatus,
  type TopologySnapshot,
} from './types/topology';
import {
  exportConnectionLedgerCsv,
  exportTopologyImage,
} from './utils/exportUtils';
import { autoLayoutTopology, computeEdgeRoutingLanes } from './utils/autoLayout';

const STORAGE_KEY = 'transview-topology-v4';
const ACTIVE_TOPO_STORAGE_KEY = 'transview-active-topology-id';

const DEFAULT_POLLING_SETTINGS: PollingSettings = {
  enabled: false,
  intervalSeconds: 30,
  defaultMode: 'mock',
  protocolOrder: ['snmp', 'ssh', 'telnet'],
  enableFallback: true,
  activeTopologyId: '',
};

const nodeTypes: NodeTypes = {
  deviceNode: DeviceNodeComponent,
};

const edgeTypes: EdgeTypes = {
  transmissionLink: TransmissionEdge,
};

interface ToastMessage {
  id: number;
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

function loadLocalFallback(): { nodes: DeviceNode[]; edges: LinkEdge[] } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TopologySnapshot>;
      if (Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
        return { nodes: parsed.nodes, edges: parsed.edges };
      }
    }
  } catch {
    // Fallback to demo topology
  }
  return createDemoTopology();
}

function TopologyWorkspace() {
  const initialLocal = useMemo(() => loadLocalFallback(), []);
  const [nodes, setNodes, onNodesChange] = useNodesState<DeviceNode>(initialLocal.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<LinkEdge>(initialLocal.edges);

  // 多拓扑图 & 第三阶段采集状态
  const [backendOnline, setBackendOnline] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [topologies, setTopologies] = useState<TopologySummary[]>([]);
  const [activeTopologyId, setActiveTopologyId] = useState<string | null>(null);
  const [activeTopologyName, setActiveTopologyName] = useState<string>('城域核心传输拓扑（示例）');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [pollingSettings, setPollingSettings] = useState<PollingSettings>(DEFAULT_POLLING_SETTINGS);
  const [credentialsMap, setCredentialsMap] = useState<Record<string, DeviceCredentialMasked>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  // 界面交互状态
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [configuringDeviceId, setConfiguringDeviceId] = useState<string | null>(null);
  const [terminalDeviceId, setTerminalDeviceId] = useState<string | null>(null);
  const [discoveryModalOpen, setDiscoveryModalOpen] = useState(false);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedPortId, setSelectedPortId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);

  const [isPolling, setIsPolling] = useState(false);
  const [animateUpLinks, setAnimateUpLinks] = useState(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const faultyCursorRef = useRef(0);
  const skipNextAutoSaveRef = useRef(true);
  const hydratedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const activeTopoIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeTopoIdRef.current = activeTopologyId;
  }, [activeTopologyId]);

  const { screenToFlowPosition, setCenter, fitView } = useReactFlow();

  const pushToast = useCallback((text: string, type: ToastMessage['type'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  // 应用来自后端或 WebSocket 的遥测更新（标记跳过回写避免死循环）
  const applyTelemetryMap = useCallback(
    (telemetryByDevice: Record<string, PortTelemetryItem[]>, syncedAt: string) => {
      skipNextAutoSaveRef.current = true;
      setNodes((nds) =>
        nds.map((n) => {
          const list = telemetryByDevice[n.id];
          if (!list || list.length === 0) return n;
          const tMap = new Map(list.map((t) => [t.portId, t]));
          return {
            ...n,
            data: {
              ...n.data,
              lastSyncedAt: syncedAt,
              ports: n.data.ports.map((p) => {
                const t = tMap.get(p.id);
                if (!t) return p;
                return {
                  ...p,
                  status: t.status,
                  rxPower: t.rxPower,
                  txPower: t.txPower,
                  updatedAt: t.updatedAt,
                };
              }),
            },
          };
        })
      );
      setLastSyncedAt(syncedAt);
    },
    [setNodes]
  );

  const refreshCredentials = useCallback(async (topoId: string) => {
    try {
      const map = await topologyApi.getCredentials(topoId);
      setCredentialsMap(map);
    } catch {
      // ignore
    }
  }, []);

  // 启动时加载后端 SQLite 拓扑 + 轮询配置 + 凭据摘要
  useEffect(() => {
    let cancelled = false;

    async function initFromBackend() {
      try {
        const [list, settings] = await Promise.all([
          topologyApi.list(),
          topologyApi.getPollingSettings().catch(() => DEFAULT_POLLING_SETTINGS),
        ]);
        if (cancelled) return;
        setBackendOnline(true);
        setPollingSettings(settings);

        if (list.length === 0) {
          const demo = createDemoTopology();
          const created = await topologyApi.create({
            name: '城域核心传输拓扑（示例）',
            description: '含 4口 SDH / 6口 OTN / 24口 PTN / 48口核心交换机',
            nodes: demo.nodes,
            edges: demo.edges,
          });
          if (cancelled) return;
          skipNextAutoSaveRef.current = true;
          setTopologies([
            {
              id: created.id,
              name: created.name,
              description: created.description,
              deviceCount: created.deviceCount,
              linkCount: created.linkCount,
              createdAt: created.createdAt,
              updatedAt: created.updatedAt,
            },
          ]);
          setActiveTopologyId(created.id);
          setActiveTopologyName(created.name);
          setNodes(created.nodes);
          setEdges(created.edges);
          localStorage.setItem(ACTIVE_TOPO_STORAGE_KEY, created.id);
          void topologyApi.updatePollingSettings({ activeTopologyId: created.id }).catch(() => {});
          setSaveState('saved');
          hydratedRef.current = true;
          setTimeout(() => fitView({ padding: 0.16, duration: 300 }), 80);
          return;
        }

        const savedId = localStorage.getItem(ACTIVE_TOPO_STORAGE_KEY);
        const targetId = list.some((t) => t.id === savedId) ? savedId! : list[0].id;
        const [detail, creds] = await Promise.all([
          topologyApi.get(targetId),
          topologyApi.getCredentials(targetId).catch(() => ({})),
        ]);
        if (cancelled) return;

        skipNextAutoSaveRef.current = true;
        setTopologies(list);
        setActiveTopologyId(detail.id);
        setActiveTopologyName(detail.name);
        setNodes(detail.nodes);
        setEdges(detail.edges);
        setCredentialsMap(creds);
        localStorage.setItem(ACTIVE_TOPO_STORAGE_KEY, detail.id);
        void topologyApi.updatePollingSettings({ activeTopologyId: detail.id }).catch(() => {});
        setSaveState('saved');
        hydratedRef.current = true;
        setTimeout(() => fitView({ padding: 0.16, duration: 300 }), 80);
      } catch {
        if (cancelled) return;
        setBackendOnline(false);
        setSaveState('offline');
        setTopologies([
          {
            id: 'local-offline',
            name: '本地拓扑（离线）',
            description: '',
            deviceCount: initialLocal.nodes.length,
            linkCount: initialLocal.edges.length,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ]);
        setActiveTopologyId('local-offline');
        setActiveTopologyName('本地拓扑（离线）');
        hydratedRef.current = true;
      }
    }

    initFromBackend();
    return () => {
      cancelled = true;
    };
  }, [fitView, initialLocal.edges.length, initialLocal.nodes.length, setEdges, setNodes]);

  // WebSocket 实时状态推送连接（自动断线重连）
  useEffect(() => {
    if (!backendOnline) return;

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        return;
      }

      ws.onopen = () => {
        if (!disposed) setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as
            | TopologyPollResponse
            | { type: 'connected' | 'polling_settings'; settings?: PollingSettings };

          if ((msg.type === 'connected' || msg.type === 'polling_settings') && msg.settings) {
            setPollingSettings(msg.settings);
            return;
          }

          if (msg.type === 'telemetry_update') {
            if (msg.topologyId === activeTopoIdRef.current) {
              applyTelemetryMap(msg.telemetryByDevice, msg.syncedAt);
              void refreshCredentials(msg.topologyId);
            }
          }
        } catch {
          // ignore malformed message
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 3000);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [applyTelemetryMap, backendOnline, refreshCredentials]);

  // 本地备份 + 防抖自动保存到后端 SQLite
  useEffect(() => {
    try {
      const snapshot: TopologySnapshot = {
        version: '1.0',
        exportedAt: new Date().toISOString(),
        nodes,
        edges,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // ignore quota error
    }

    if (!hydratedRef.current) return;

    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }

    if (!backendOnline || !activeTopologyId) return;

    setSaveState('saving');
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }

    const currentId = activeTopologyId;
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const updated = await topologyApi.update(currentId, { nodes, edges });
        setSaveState('saved');
        setTopologies((prev) =>
          prev.map((item) =>
            item.id === updated.id
              ? {
                  ...item,
                  name: updated.name,
                  deviceCount: updated.deviceCount,
                  linkCount: updated.linkCount,
                  updatedAt: updated.updatedAt,
                }
              : item
          )
        );
      } catch {
        setSaveState('error');
      }
    }, 550);

    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [nodes, edges, backendOnline, activeTopologyId]);

  const flushActiveTopology = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!backendOnline || !activeTopologyId) return;
    try {
      await topologyApi.update(activeTopologyId, { nodes, edges });
      setSaveState('saved');
    } catch {
      // ignore flush error
    }
  }, [activeTopologyId, backendOnline, edges, nodes]);

  // 多拓扑管理操作
  const handleSelectTopology = useCallback(
    async (id: string) => {
      if (!backendOnline) return;
      await flushActiveTopology();
      try {
        const [detail, creds] = await Promise.all([
          topologyApi.get(id),
          topologyApi.getCredentials(id).catch(() => ({})),
        ]);
        skipNextAutoSaveRef.current = true;
        setActiveTopologyId(detail.id);
        setActiveTopologyName(detail.name);
        setNodes(detail.nodes);
        setEdges(detail.edges);
        setCredentialsMap(creds);
        setSelectedNodeId(null);
        setConfiguringDeviceId(null);
        setSelectedEdgeId(null);
        setSelectedPortId(null);
        setStatusFilter('all');
        localStorage.setItem(ACTIVE_TOPO_STORAGE_KEY, detail.id);
        void topologyApi.updatePollingSettings({ activeTopologyId: detail.id }).catch(() => {});
        setTimeout(() => fitView({ padding: 0.16, duration: 350 }), 60);
        pushToast(`已切换至：${detail.name}`, 'info');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '加载拓扑失败', 'error');
      }
    },
    [backendOnline, fitView, flushActiveTopology, pushToast, setEdges, setNodes]
  );

  const handleCreateTopology = useCallback(
    async (mode: 'blank' | 'demo') => {
      if (!backendOnline) {
        pushToast('后端服务未连接，请先运行 npm run server', 'warning');
        return;
      }
      await flushActiveTopology();
      try {
        const payload =
          mode === 'demo'
            ? {
                name: `传输拓扑示例 ${topologies.length + 1}`,
                ...createDemoTopology(),
              }
            : {
                name: `新建拓扑 ${topologies.length + 1}`,
                nodes: [],
                edges: [],
              };
        const created = await topologyApi.create(payload);
        skipNextAutoSaveRef.current = true;
        setTopologies((prev) => [
          {
            id: created.id,
            name: created.name,
            description: created.description,
            deviceCount: created.deviceCount,
            linkCount: created.linkCount,
            createdAt: created.createdAt,
            updatedAt: created.updatedAt,
          },
          ...prev,
        ]);
        setActiveTopologyId(created.id);
        setActiveTopologyName(created.name);
        setNodes(created.nodes);
        setEdges(created.edges);
        setCredentialsMap({});
        setSelectedNodeId(null);
        setConfiguringDeviceId(null);
        setSelectedEdgeId(null);
        setSelectedPortId(null);
        setStatusFilter('all');
        localStorage.setItem(ACTIVE_TOPO_STORAGE_KEY, created.id);
        void topologyApi.updatePollingSettings({ activeTopologyId: created.id }).catch(() => {});
        if (created.nodes.length > 0) {
          setTimeout(() => fitView({ padding: 0.16, duration: 350 }), 60);
        }
        pushToast(`已创建拓扑：${created.name}`, 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '新建拓扑失败', 'error');
      }
    },
    [backendOnline, fitView, flushActiveTopology, pushToast, setEdges, setNodes, topologies.length]
  );

  const handleRenameTopology = useCallback(
    async (id: string, nextName: string) => {
      if (!backendOnline) {
        setActiveTopologyName(nextName);
        return;
      }
      try {
        const updated = await topologyApi.update(id, { name: nextName });
        setTopologies((prev) =>
          prev.map((item) =>
            item.id === id
              ? { ...item, name: updated.name, updatedAt: updated.updatedAt }
              : item
          )
        );
        if (activeTopologyId === id) {
          setActiveTopologyName(updated.name);
        }
        pushToast(`已重命名为：${updated.name}`, 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '重命名失败', 'error');
      }
    },
    [activeTopologyId, backendOnline, pushToast]
  );

  const handleDuplicateTopology = useCallback(
    async (id: string) => {
      if (!backendOnline) return;
      await flushActiveTopology();
      try {
        const cloned = await topologyApi.duplicate(id);
        skipNextAutoSaveRef.current = true;
        setTopologies((prev) => [
          {
            id: cloned.id,
            name: cloned.name,
            description: cloned.description,
            deviceCount: cloned.deviceCount,
            linkCount: cloned.linkCount,
            createdAt: cloned.createdAt,
            updatedAt: cloned.updatedAt,
          },
          ...prev,
        ]);
        setActiveTopologyId(cloned.id);
        setActiveTopologyName(cloned.name);
        setNodes(cloned.nodes);
        setEdges(cloned.edges);
        setCredentialsMap({});
        localStorage.setItem(ACTIVE_TOPO_STORAGE_KEY, cloned.id);
        void topologyApi.updatePollingSettings({ activeTopologyId: cloned.id }).catch(() => {});
        setTimeout(() => fitView({ padding: 0.16, duration: 350 }), 60);
        pushToast(`已复制拓扑：${cloned.name}`, 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '复制拓扑失败', 'error');
      }
    },
    [backendOnline, fitView, flushActiveTopology, pushToast, setEdges, setNodes]
  );

  const handleDeleteTopology = useCallback(
    async (id: string) => {
      if (!backendOnline) return;
      try {
        await topologyApi.remove(id);
        const remaining = topologies.filter((t) => t.id !== id);
        setTopologies(remaining);
        if (activeTopologyId === id && remaining.length > 0) {
          await handleSelectTopology(remaining[0].id);
        }
        pushToast('已删除拓扑图', 'info');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '删除拓扑失败', 'error');
      }
    },
    [activeTopologyId, backendOnline, handleSelectTopology, pushToast, topologies]
  );

  // 一键自动分层布局当前画布
  const handleAutoLayout = useCallback(() => {
    if (nodes.length === 0) {
      pushToast('当前画布暂无设备可排布', 'warning');
      return;
    }
    const arranged = autoLayoutTopology(nodes, edges);
    setNodes(arranged);
    setTimeout(() => fitView({ padding: 0.22, duration: 420 }), 120);
    pushToast(`已按传输层级自动排布 ${arranged.length} 台设备`, 'success');
  }, [edges, fitView, nodes, pushToast, setNodes]);

  // 一键导入设备清单 -> 后端自动发现端口与 LLDP 邻居 -> 自动分层排布并落盘
  const handleRunBatchDiscovery = useCallback(
    async (payload: {
      topologyName?: string;
      targetTopologyId?: string;
      mode: 'new' | 'replace' | 'merge';
      allowMockFallback: boolean;
      devices: DiscoveryDeviceInput[];
    }): Promise<DiscoveryResponse | null> => {
      if (!backendOnline) {
        pushToast('后端服务未连接，请先运行 npm run server', 'warning');
        return null;
      }
      await flushActiveTopology();
      try {
        const res = await topologyApi.discoverDevices(payload);
        // 用精准分层防交叉布局算法重排自动发现出来的节点
        const laidOutNodes = autoLayoutTopology(res.topology.nodes, res.topology.edges);

        // 将排布好的坐标写回 SQLite，确保刷新后保持整齐布局
        const updatedTopo = await topologyApi.update(res.topology.id, {
          nodes: laidOutNodes,
          edges: res.topology.edges,
        });

        const [latestList, latestCreds] = await Promise.all([
          topologyApi.list(),
          topologyApi.getCredentials(updatedTopo.id).catch(() => ({})),
        ]);

        skipNextAutoSaveRef.current = true;
        setTopologies(latestList);
        setActiveTopologyId(updatedTopo.id);
        setActiveTopologyName(updatedTopo.name);
        setNodes(laidOutNodes);
        setEdges(updatedTopo.edges);
        setCredentialsMap(latestCreds);
        setSelectedNodeId(null);
        setConfiguringDeviceId(null);
        setSelectedEdgeId(null);
        setSelectedPortId(null);
        setStatusFilter('all');
        localStorage.setItem(ACTIVE_TOPO_STORAGE_KEY, updatedTopo.id);
        void topologyApi.updatePollingSettings({ activeTopologyId: updatedTopo.id }).catch(() => {});
        setTimeout(() => fitView({ padding: 0.22, duration: 450 }), 140);

        pushToast(
          `自动建图完成：${res.discoveredDeviceCount} 台设备、${res.discoveredLinkCount} 条链路并已自动排布`,
          'success'
        );

        return {
          ...res,
          topology: {
            ...updatedTopo,
            nodes: laidOutNodes,
          },
        };
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '自动发现建图失败', 'error');
        return null;
      }
    },
    [backendOnline, fitView, flushActiveTopology, pushToast, setEdges, setNodes]
  );

  // 更新全局轮询配置
  const handleUpdatePollingSettings = useCallback(
    async (patch: Partial<PollingSettings>) => {
      if (!backendOnline) {
        pushToast('后端服务未连接，无法修改定时轮询设置', 'warning');
        return;
      }
      try {
        const updated = await topologyApi.updatePollingSettings({
          ...patch,
          activeTopologyId: activeTopologyId ?? patch.activeTopologyId ?? '',
        });
        setPollingSettings(updated);
        pushToast(
          updated.enabled
            ? `定时采集已开启（每 ${updated.intervalSeconds} 秒 · ${updated.defaultMode === 'real' ? '实机模式' : '模拟模式'}）`
            : '采集策略已更新',
          'success'
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '保存采集策略失败', 'error');
      }
    },
    [activeTopologyId, backendOnline, pushToast]
  );

  // 保存单台设备加密凭据
  const handleSaveCredential = useCallback(
    async (deviceId: string, payload: DeviceCredentialInput): Promise<DeviceCredentialMasked | null> => {
      if (!backendOnline || !activeTopologyId) {
        pushToast('后端未连接，无法保存加密凭据', 'warning');
        return null;
      }
      try {
        const saved = await topologyApi.saveCredential(activeTopologyId, deviceId, payload);
        setCredentialsMap((prev) => ({ ...prev, [deviceId]: saved }));
        pushToast('设备连接凭据已 AES-256 加密保存', 'success');
        return saved;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '保存凭据失败', 'error');
        return null;
      }
    },
    [activeTopologyId, backendOnline, pushToast]
  );

  // 单台设备测试连接与试采
  const handleTestPollDevice = useCallback(
    async (deviceId: string, payload: DeviceCredentialInput): Promise<DevicePollResult | null> => {
      if (!backendOnline || !activeTopologyId) {
        pushToast('后端未连接，无法发起实机测试', 'warning');
        return null;
      }
      await flushActiveTopology();
      try {
        const result = await topologyApi.testPollDevice(activeTopologyId, deviceId, payload);
        if (result.ok && result.ports && result.ports.length > 0) {
          applyTelemetryMap({ [deviceId]: result.ports }, result.syncedAt);
          pushToast(
            `连接成功（${result.usedProtocol?.toUpperCase()}），已更新 ${result.matchedCount} 个端口状态`,
            'success'
          );
        }
        return result;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '测试连接请求失败', 'error');
        return null;
      }
    },
    [activeTopologyId, applyTelemetryMap, backendOnline, flushActiveTopology, pushToast]
  );

  // 计算端口连接索引表
  const portConnections = useMemo(() => {
    const map = new Map<string, PortConnectionInfo>();
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    for (const edge of edges) {
      if (!edge.sourceHandle || !edge.targetHandle) continue;
      const srcNode = nodeMap.get(edge.source);
      const tgtNode = nodeMap.get(edge.target);
      const srcPort = srcNode?.data.ports.find((p) => p.id === edge.sourceHandle);
      const tgtPort = tgtNode?.data.ports.find((p) => p.id === edge.targetHandle);

      if (srcNode && tgtNode) {
        map.set(`${edge.source}::${edge.sourceHandle}`, {
          edgeId: edge.id,
          peerDeviceId: tgtNode.id,
          peerDeviceName: tgtNode.data.name,
          peerPortId: edge.targetHandle,
          peerPortName: tgtPort?.name ?? edge.targetHandle,
        });
        map.set(`${edge.target}::${edge.targetHandle}`, {
          edgeId: edge.id,
          peerDeviceId: srcNode.id,
          peerDeviceName: srcNode.data.name,
          peerPortId: edge.sourceHandle,
          peerPortName: srcPort?.name ?? edge.sourceHandle,
        });
      }
    }
    return map;
  }, [nodes, edges]);

  // 为所有连线分配防重叠平行走线轨道
  const edgeLanes = useMemo(() => computeEdgeRoutingLanes(nodes, edges), [nodes, edges]);

  // 统计链路健康 & 按状态筛选匹配集
  const { upLinkCount, downLinkCount, faultyEdgeIds, matchingEdgeIds, matchingNodeIds } =
    useMemo(() => {
      let up = 0;
      let down = 0;
      const faultyIds: string[] = [];
      const matchEdges = new Set<string>();
      const matchNodes = new Set<string>();
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));

      for (const edge of edges) {
        const sPort = nodeMap.get(edge.source)?.data.ports.find((p) => p.id === edge.sourceHandle);
        const tPort = nodeMap.get(edge.target)?.data.ports.find((p) => p.id === edge.targetHandle);
        const health = computeLinkHealth(sPort, tPort);
        if (health.status === 'up') up++;
        else if (health.status === 'down') {
          down++;
          faultyIds.push(edge.id);
        }

        const matchesFilter =
          statusFilter === 'all' ||
          health.status === statusFilter ||
          (statusFilter === 'unknown' &&
            (health.status === 'unknown' || health.status === 'admin_down'));

        if (matchesFilter) {
          matchEdges.add(edge.id);
          matchNodes.add(edge.source);
          matchNodes.add(edge.target);
        }
      }

      for (const node of nodes) {
        if (statusFilter === 'all') {
          matchNodes.add(node.id);
        } else {
          const hasMatchingPort = node.data.ports.some((p) =>
            statusFilter === 'unknown'
              ? p.status === 'unknown' || p.status === 'admin_down'
              : p.status === statusFilter
          );
          if (hasMatchingPort) matchNodes.add(node.id);
        }
      }

      return {
        upLinkCount: up,
        downLinkCount: down,
        faultyEdgeIds: faultyIds,
        matchingEdgeIds: matchEdges,
        matchingNodeIds: matchNodes,
      };
    }, [nodes, edges, statusFilter]);

  const handleSelectEdge = useCallback(
    (edgeId: string) => {
      setSelectedEdgeId(edgeId);
      setConfiguringDeviceId(null);
      setSelectedNodeId(null);
      setSelectedPortId(null);
      setEdges((eds) => eds.map((e) => ({ ...e, selected: e.id === edgeId })));
      setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
    },
    [setEdges, setNodes]
  );

  const handleConfigureDevice = useCallback(
    (deviceId: string) => {
      setSelectedNodeId(deviceId);
      setConfiguringDeviceId(deviceId);
      setTerminalDeviceId(null);
      setSelectedEdgeId(null);
      setSelectedPortId(null);
      setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === deviceId })));
      setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
    },
    [setEdges, setNodes]
  );

  const handleOpenTerminal = useCallback(
    (deviceId: string) => {
      const target = nodes.find((n) => n.id === deviceId);
      if (target?.data.deviceType === 'BBU') return;
      setSelectedNodeId(deviceId);
      setTerminalDeviceId(deviceId);
      setConfiguringDeviceId(null);
      setSelectedEdgeId(null);
      setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === deviceId })));
      setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
    },
    [nodes, setEdges, setNodes]
  );

  const handleSelectPort = useCallback(
    (deviceId: string, portId: string) => {
      setSelectedNodeId(deviceId);
      setConfiguringDeviceId(deviceId);
      setSelectedPortId(portId);
      setSelectedEdgeId(null);
      setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === deviceId })));
      setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
    },
    [setEdges, setNodes]
  );

  const handleCloseSelection = useCallback(() => {
    setSelectedNodeId(null);
    setConfiguringDeviceId(null);
    setSelectedEdgeId(null);
    setSelectedPortId(null);
    setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
    setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
  }, [setEdges, setNodes]);

  const addDeviceFromTemplate = useCallback(
    (template: DeviceTemplate, position: { x: number; y: number }) => {
      const prefix = template.namePrefix || template.label;
      const countWithPrefix =
        nodes.filter((n) => n.data.name.startsWith(prefix)).length + 1;
      const id = `dev-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const isAlwaysUpEndpoint =
        template.deviceType === 'BBU' || template.deviceType === 'SERVER';
      const newNode: DeviceNode = {
        id,
        type: 'deviceNode',
        position,
        selected: true,
        data: {
          name: `${prefix}-${String(countWithPrefix).padStart(2, '0')}`,
          deviceType: template.deviceType,
          vendor: template.vendor,
          model: template.model,
          mgmtIp: `10.10.${Math.min(254, nodes.length + 1)}.${10 + countWithPrefix}`,
          layoutMode: template.defaultLayout,
          bbuSlots: template.deviceType === 'BBU' ? [6, 7] : undefined,
          bbuSlotMode: template.deviceType === 'BBU' ? 'both' : undefined,
          ports: createPortsForTemplate(template, isAlwaysUpEndpoint ? 'up' : 'unknown'),
          collectorProtocol: 'auto',
        },
      };

      setNodes((nds) => [...nds.map((n) => ({ ...n, selected: false })), newNode]);
      setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
      setSelectedNodeId(id);
      setSelectedEdgeId(null);
      setSelectedPortId(null);
      if (template.openConfigOnAdd) {
        setConfiguringDeviceId(id);
        pushToast(`已添加：${newNode.data.name}，请在弹窗中选择端口数并配置光/电口`, 'info');
      } else {
        pushToast(`已添加：${newNode.data.name}（双击可随时调整端口数与光/电口）`, 'success');
      }
    },
    [nodes, pushToast, setEdges, setNodes]
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData('application/transview-template');
      if (!raw) return;
      try {
        const template = JSON.parse(raw) as DeviceTemplate;
        const pos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
        addDeviceFromTemplate(template, { x: Math.round(pos.x - 120), y: Math.round(pos.y - 40) });
      } catch {
        // ignore invalid drop
      }
    },
    [addDeviceFromTemplate, screenToFlowPosition]
  );

  const handleQuickAdd = useCallback(
    (template: DeviceTemplate) => {
      const offset = (nodes.length % 6) * 38;
      addDeviceFromTemplate(template, { x: 240 + offset, y: 160 + offset });
    },
    [addDeviceFromTemplate, nodes.length]
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      const { source, target, sourceHandle, targetHandle } = connection;
      if (!source || !target || !sourceHandle || !targetHandle) return;

      if (source === target && sourceHandle === targetHandle) {
        pushToast('不能将端口连接到自身', 'warning');
        return;
      }

      if (portConnections.has(`${source}::${sourceHandle}`)) {
        pushToast('起始端口已有连线，请先断开或选择空闲端口', 'warning');
        return;
      }

      if (portConnections.has(`${target}::${targetHandle}`)) {
        pushToast('目标端口已有连线，请先断开或选择空闲端口', 'warning');
        return;
      }

      const srcNode = nodes.find((n) => n.id === source);
      const tgtNode = nodes.find((n) => n.id === target);
      const srcPort = srcNode?.data.ports.find((p) => p.id === sourceHandle);
      const tgtPort = tgtNode?.data.ports.find((p) => p.id === targetHandle);

      const newEdgeId = `link-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const srcIsCopper = srcPort?.media === 'copper';
      const tgtIsCopper = tgtPort?.media === 'copper';
      const isMixedMedia = srcIsCopper !== tgtIsCopper;
      const cableType =
        srcIsCopper && tgtIsCopper
          ? '双绞线'
          : srcPort?.media === 'wavelength' || tgtPort?.media === 'wavelength'
          ? '波道/OTN'
          : srcPort?.media === 'multi_mode' || tgtPort?.media === 'multi_mode'
          ? '多模光纤'
          : isMixedMedia
          ? '双绞线'
          : '单模光纤';

      const newEdge: LinkEdge = {
        id: newEdgeId,
        type: 'transmissionLink',
        source,
        sourceHandle,
        target,
        targetHandle,
        selected: true,
        data: {
          label: `${srcPort?.name ?? sourceHandle} ⇄ ${tgtPort?.name ?? targetHandle}`,
          cableType,
          bandwidth: srcPort?.speed ?? '10G',
          createdAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        },
      };

      setEdges((eds) => addEdge(newEdge, eds.map((e) => ({ ...e, selected: false }))));
      setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
      setSelectedEdgeId(newEdgeId);
      setConfiguringDeviceId(null);
      setSelectedNodeId(null);
      setSelectedPortId(null);
      if (isMixedMedia) {
        pushToast(
          `已连线（注意：一端为光口、一端为电口，请确认介质匹配或经光电转换）`,
          'warning'
        );
      } else {
        const mediaText = srcIsCopper ? '网线 (双绞线)' : `光纤 (${cableType})`;
        pushToast(
          `已连接${mediaText}：${srcNode?.data.name ?? ''} (${srcPort?.name ?? ''}) ⇄ ${tgtNode?.data.name ?? ''} (${tgtPort?.name ?? ''})`,
          'success'
        );
      }
    },
    [nodes, portConnections, pushToast, setEdges, setNodes]
  );

  const handleUpdateDevice = useCallback(
    (deviceId: string, patch: Partial<DeviceNodeData>) => {
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id !== deviceId) return n;
          const nextData: DeviceNodeData = { ...n.data, ...patch };

          if (patch.deviceType === 'BBU' && (!nextData.bbuSlots || nextData.bbuSlots.length < 2)) {
            nextData.bbuSlots = [6, 7];
            nextData.bbuSlotMode = nextData.bbuSlotMode ?? 'both';
          }

          if (patch.deviceType === 'BBU' || patch.deviceType === 'SERVER') {
            nextData.ports = nextData.ports.map((p) =>
              p.status === 'unknown'
                ? {
                    ...p,
                    status: 'up',
                    rxPower: p.media !== 'copper' ? p.rxPower ?? '-9.4 dBm' : undefined,
                    txPower: p.media !== 'copper' ? p.txPower ?? '-2.1 dBm' : undefined,
                  }
                : p
            );
          }

          // 当 BBU 修改槽位号或单/双槽模式时，同步更新自动生成的端口名（GE-slot/idx、SFP-slot/idx）
          if (
            nextData.deviceType === 'BBU' &&
            (patch.bbuSlots !== undefined || patch.bbuSlotMode !== undefined)
          ) {
            const pair: [number, number] =
              Array.isArray(nextData.bbuSlots) && nextData.bbuSlots.length >= 2
                ? [nextData.bbuSlots[0], nextData.bbuSlots[1]]
                : [6, 7];
            const mode = nextData.bbuSlotMode ?? 'both';
            const renameGroup = (list: DevicePort[], slotNo: number) => {
              let copperIdx = 0;
              let opticalIdx = 0;
              return list.map((port) => {
                const isAutoName = /^(GE|SFP|BBU)-\d+\/\d+$/i.test(port.name);
                const nextName = isAutoName
                  ? port.media === 'copper'
                    ? `GE-${slotNo}/${copperIdx++}`
                    : `SFP-${slotNo}/${opticalIdx++}`
                  : port.name;
                return { ...port, name: nextName };
              });
            };

            if (mode === 'left') {
              nextData.ports = renameGroup(nextData.ports, pair[0]);
            } else if (mode === 'right') {
              nextData.ports = renameGroup(nextData.ports, pair[1]);
            } else {
              const half = Math.ceil(nextData.ports.length / 2);
              nextData.ports = [
                ...renameGroup(nextData.ports.slice(0, half), pair[0]),
                ...renameGroup(nextData.ports.slice(half), pair[1]),
              ];
            }
          }

          return { ...n, data: nextData };
        })
      );
    },
    [setNodes]
  );

  const handleChangePortCount = useCallback(
    (deviceId: string, nextCount: number) => {
      const targetNode = nodes.find((n) => n.id === deviceId);
      if (!targetNode) return;

      const clamped = Math.max(1, Math.min(64, nextCount));
      const samplePort = targetNode.data.ports[0];
      const defaultStatus: PortStatus =
        targetNode.data.deviceType === 'BBU' || targetNode.data.deviceType === 'SERVER'
          ? 'up'
          : 'unknown';
      const nextPorts = generatePorts(clamped, targetNode.data.deviceType, {
        defaultSpeed: samplePort?.speed ?? '10G',
        defaultMedia: samplePort?.media ?? 'single_mode',
        defaultStatus,
        existingPorts: targetNode.data.ports,
      });
      const validPortIds = new Set(nextPorts.map((p) => p.id));

      let removedEdgeCount = 0;
      setEdges((eds) =>
        eds.filter((e) => {
          const invalidSource =
            e.source === deviceId && e.sourceHandle && !validPortIds.has(e.sourceHandle);
          const invalidTarget =
            e.target === deviceId && e.targetHandle && !validPortIds.has(e.targetHandle);
          if (invalidSource || invalidTarget) {
            removedEdgeCount++;
            return false;
          }
          return true;
        })
      );

      setNodes((nds) =>
        nds.map((n) =>
          n.id === deviceId ? { ...n, data: { ...n.data, ports: nextPorts } } : n
        )
      );

      if (removedEdgeCount > 0) {
        pushToast(`端口数已调整为 ${clamped}，并自动清理了 ${removedEdgeCount} 条失效连线`, 'warning');
      } else {
        pushToast(`${targetNode.data.name} 端口数已更新为 ${clamped} 口`, 'success');
      }
    },
    [nodes, pushToast, setEdges, setNodes]
  );

  const handleUpdatePort = useCallback(
    (deviceId: string, portId: string, patch: Partial<DevicePort>) => {
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id !== deviceId) return n;
          return {
            ...n,
            data: {
              ...n.data,
              ports: n.data.ports.map((p) => (p.id === portId ? { ...p, ...patch } : p)),
            },
          };
        })
      );
    },
    [setNodes]
  );

  const handleBatchUpdatePortsMedia = useCallback(
    (deviceId: string, portIds: string[], media: PortMedia) => {
      const idSet = new Set(portIds);
      const isOptical = media !== 'copper';
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id !== deviceId) return n;
          return {
            ...n,
            data: {
              ...n.data,
              ports: n.data.ports.map((p) => {
                if (!idSet.has(p.id)) return p;
                return {
                  ...p,
                  media,
                  speed: isOptical
                    ? p.speed === '1G' || p.speed === '100M'
                      ? '10G'
                      : p.speed
                    : p.speed === '10G'
                    ? '1G'
                    : p.speed,
                  rxPower:
                    p.status === 'up' && isOptical ? p.rxPower ?? '-10.2 dBm' : undefined,
                  txPower:
                    p.status === 'up' && isOptical ? p.txPower ?? '-2.1 dBm' : undefined,
                };
              }),
            },
          };
        })
      );
    },
    [setNodes]
  );

  const handleBatchSetDevicePortsStatus = useCallback(
    (deviceId: string, status: PortStatus) => {
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id !== deviceId) return n;
          return {
            ...n,
            data: {
              ...n.data,
              ports: n.data.ports.map((p) => ({
                ...p,
                status,
                rxPower: status === 'up' && p.media !== 'copper' ? p.rxPower ?? '-10.4 dBm' : undefined,
                txPower: status === 'up' && p.media !== 'copper' ? p.txPower ?? '-2.1 dBm' : undefined,
              })),
            },
          };
        })
      );
    },
    [setNodes]
  );

  const handleDeleteDevice = useCallback(
    (deviceId: string) => {
      const target = nodes.find((n) => n.id === deviceId);
      setNodes((nds) => nds.filter((n) => n.id !== deviceId));
      setEdges((eds) => eds.filter((e) => e.source !== deviceId && e.target !== deviceId));
      if (selectedNodeId === deviceId) setSelectedNodeId(null);
      if (configuringDeviceId === deviceId) {
        setConfiguringDeviceId(null);
        setSelectedPortId(null);
      }
      if (target) pushToast(`已删除设备：${target.data.name}`, 'info');
    },
    [configuringDeviceId, nodes, pushToast, selectedNodeId, setEdges, setNodes]
  );

  const handleUpdateEdge = useCallback(
    (edgeId: string, patch: Partial<LinkEdgeData>) => {
      setEdges((eds) =>
        eds.map((e) =>
          e.id === edgeId
            ? {
                ...e,
                data: {
                  label: e.data?.label ?? '',
                  cableType: e.data?.cableType ?? '单模光纤',
                  ...e.data,
                  ...patch,
                },
              }
            : e
        )
      );
    },
    [setEdges]
  );

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      setEdges((eds) => eds.filter((e) => e.id !== edgeId));
      if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
      pushToast('已删除连线', 'info');
    },
    [pushToast, selectedEdgeId, setEdges]
  );

  // 立即采集：在线时走后端多协议降级采集 + WebSocket 推送；离线时走本地 Mock
  const handlePollStatuses = useCallback(async () => {
    if (nodes.length === 0) {
      pushToast('画布中暂无设备可采集', 'warning');
      return;
    }
    setIsPolling(true);
    try {
      if (backendOnline && activeTopologyId) {
        await flushActiveTopology();
        const res = await topologyApi.pollTopology(activeTopologyId);
        applyTelemetryMap(res.telemetryByDevice, res.syncedAt);
        void refreshCredentials(activeTopologyId);
        if (res.failedCount > 0) {
          pushToast(
            `采集完成：${res.successCount} 台成功，${res.failedCount} 台失败（双击设备查看失败原因）`,
            'warning'
          );
        } else {
          pushToast(
            `已完成 ${res.successCount} 台设备状态采集（${pollingSettings.defaultMode === 'real' ? '实机多协议' : '模拟'}）`,
            'success'
          );
        }
      } else {
        const telemetryMap = await defaultStatusProvider.pollAllDevices(nodes);
        const now = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        applyTelemetryMap(telemetryMap, now);
        pushToast(`已完成 ${nodes.length} 台设备模拟采集（离线模式）`, 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '状态采集失败', 'error');
    } finally {
      setIsPolling(false);
    }
  }, [
    activeTopologyId,
    applyTelemetryMap,
    backendOnline,
    flushActiveTopology,
    nodes,
    pollingSettings.defaultMode,
    pushToast,
    refreshCredentials,
  ]);

  const handleSetAllPortsUp = useCallback(() => {
    const now = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        data: {
          ...n.data,
          lastSyncedAt: now,
          ports: n.data.ports.map((p) => ({
            ...p,
            status: 'up',
            rxPower: p.media !== 'copper' ? p.rxPower ?? '-9.8 dBm' : undefined,
            txPower: p.media !== 'copper' ? p.txPower ?? '-2.0 dBm' : undefined,
          })),
        },
      }))
    );
    pushToast('已将全部设备端口设为 UP 状态', 'success');
  }, [pushToast, setNodes]);

  const handleFocusDevice = useCallback(
    (deviceId: string, portId?: string) => {
      const node = nodes.find((n) => n.id === deviceId);
      if (!node) return;
      const w = node.measured?.width ?? 220;
      const h = node.measured?.height ?? 80;
      setCenter(node.position.x + w / 2, node.position.y + h / 2, { zoom: 1.15, duration: 450 });
      setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === deviceId })));
      setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
      setSelectedNodeId(deviceId);
      setSelectedEdgeId(null);
      setSelectedPortId(portId ?? null);
    },
    [nodes, setCenter, setEdges, setNodes]
  );

  const handleFocusNextFaultyLink = useCallback(() => {
    if (faultyEdgeIds.length === 0) return;
    const idx = faultyCursorRef.current % faultyEdgeIds.length;
    faultyCursorRef.current++;
    const edgeId = faultyEdgeIds[idx];
    handleSelectEdge(edgeId);

    const edge = edges.find((e) => e.id === edgeId);
    const src = nodes.find((n) => n.id === edge?.source);
    const tgt = nodes.find((n) => n.id === edge?.target);
    if (src && tgt) {
      const cx = (src.position.x + tgt.position.x) / 2 + 120;
      const cy = (src.position.y + tgt.position.y) / 2 + 60;
      setCenter(cx, cy, { zoom: 1.0, duration: 450 });
    }
  }, [edges, faultyEdgeIds, handleSelectEdge, nodes, setCenter]);

  const handleExportPng = useCallback(async () => {
    try {
      await exportTopologyImage(nodes, activeTopologyName, 'png');
      pushToast('已导出 2x 高清拓扑图 (PNG)', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '导出 PNG 失败', 'error');
    }
  }, [activeTopologyName, nodes, pushToast]);

  const handleExportSvg = useCallback(async () => {
    try {
      await exportTopologyImage(nodes, activeTopologyName, 'svg');
      pushToast('已导出矢量拓扑图 (SVG)', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : '导出 SVG 失败', 'error');
    }
  }, [activeTopologyName, nodes, pushToast]);

  const handleExportCsv = useCallback(() => {
    if (edges.length === 0) {
      pushToast('当前拓扑暂无连线可导出台账', 'warning');
      return;
    }
    exportConnectionLedgerCsv(nodes, edges, activeTopologyName);
    pushToast(`已导出端口连接台账（共 ${edges.length} 条记录，Excel 可直接打开）`, 'success');
  }, [activeTopologyName, edges, nodes, pushToast]);

  const handleExportJson = useCallback(() => {
    const snapshot: TopologySnapshot = {
      version: '1.0',
      exportedAt: new Date().toISOString(),
      nodes,
      edges,
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeTopologyName}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('已导出拓扑 JSON 配置快照', 'success');
  }, [activeTopologyName, edges, nodes, pushToast]);

  const handleImportJson = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result)) as Partial<TopologySnapshot>;
          if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
            throw new Error('JSON 格式不符合拓扑快照规范');
          }
          setNodes(parsed.nodes);
          setEdges(parsed.edges);
          setSelectedNodeId(null);
          setConfiguringDeviceId(null);
          setSelectedEdgeId(null);
          setSelectedPortId(null);
          setStatusFilter('all');
          setTimeout(() => fitView({ padding: 0.2, duration: 350 }), 60);
          pushToast(`已导入 ${parsed.nodes.length} 台设备、${parsed.edges.length} 条连线`, 'success');
        } catch (err) {
          pushToast(err instanceof Error ? err.message : '导入失败，请检查文件格式', 'error');
        }
      };
      reader.readAsText(file);
    },
    [fitView, pushToast, setEdges, setNodes]
  );

  const handleResetDemo = useCallback(() => {
    const demo = createDemoTopology();
    setNodes(demo.nodes);
    setEdges(demo.edges);
    setSelectedNodeId(null);
    setConfiguringDeviceId(null);
    setSelectedEdgeId(null);
    setSelectedPortId(null);
    setStatusFilter('all');
    setTimeout(() => fitView({ padding: 0.16, duration: 400 }), 60);
    pushToast('已重置当前拓扑为示例数据', 'info');
  }, [fitView, pushToast, setEdges, setNodes]);

  const handleClearCanvas = useCallback(() => {
    if (nodes.length === 0 && edges.length === 0) return;
    setNodes([]);
    setEdges([]);
    setSelectedNodeId(null);
    setConfiguringDeviceId(null);
    setSelectedEdgeId(null);
    setSelectedPortId(null);
    setStatusFilter('all');
    pushToast('画布已清空，可从左侧拖拽新设备开始绘制', 'info');
  }, [edges.length, nodes.length, pushToast, setEdges, setNodes]);

  const contextValue = useMemo(
    () => ({
      nodes,
      edges,
      selectedNodeId,
      selectedEdgeId,
      selectedPortId,
      hoveredEdgeId,
      animateUpLinks,
      statusFilter,
      matchingNodeIds,
      matchingEdgeIds,
      edgeLanes,
      portConnections,
      onSelectPort: handleSelectPort,
      onConfigureDevice: handleConfigureDevice,
      onOpenTerminal: handleOpenTerminal,
      onSelectEdge: handleSelectEdge,
      onHoverEdge: setHoveredEdgeId,
    }),
    [
      nodes,
      edges,
      selectedNodeId,
      selectedEdgeId,
      selectedPortId,
      hoveredEdgeId,
      animateUpLinks,
      statusFilter,
      matchingNodeIds,
      matchingEdgeIds,
      edgeLanes,
      portConnections,
      handleSelectPort,
      handleConfigureDevice,
      handleOpenTerminal,
      handleSelectEdge,
    ]
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#f3f2ed]">
      <TopBar
        topologies={topologies}
        activeTopologyId={activeTopologyId}
        activeTopologyName={activeTopologyName}
        saveState={saveState}
        backendOnline={backendOnline}
        wsConnected={wsConnected}
        pollingSettings={pollingSettings}
        lastSyncedAt={lastSyncedAt}
        deviceCount={nodes.length}
        linkCount={edges.length}
        upLinkCount={upLinkCount}
        downLinkCount={downLinkCount}
        isPolling={isPolling}
        animateUpLinks={animateUpLinks}
        onSelectTopology={handleSelectTopology}
        onCreateTopology={handleCreateTopology}
        onRenameTopology={handleRenameTopology}
        onDuplicateTopology={handleDuplicateTopology}
        onDeleteTopology={handleDeleteTopology}
        onUpdatePollingSettings={handleUpdatePollingSettings}
        onOpenDiscovery={() => setDiscoveryModalOpen(true)}
        onAutoLayout={handleAutoLayout}
        onToggleAnimate={() => setAnimateUpLinks((v) => !v)}
        onPollStatuses={handlePollStatuses}
        onSetAllPortsUp={handleSetAllPortsUp}
        onExportPng={handleExportPng}
        onExportSvg={handleExportSvg}
        onExportCsv={handleExportCsv}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
        onResetDemo={handleResetDemo}
        onClearCanvas={handleClearCanvas}
        onFocusNextFaultyLink={handleFocusNextFaultyLink}
      />

      <div className="flex flex-1 overflow-hidden">
        <DevicePalette
          collapsed={paletteCollapsed}
          onToggleCollapse={() => setPaletteCollapsed((v) => !v)}
          onQuickAdd={handleQuickAdd}
        />

        <main className="relative flex-1 overflow-hidden">
          {paletteCollapsed && (
            <button
              type="button"
              onClick={() => setPaletteCollapsed(false)}
              className="absolute left-2 top-2 z-20 flex h-6 items-center gap-1 rounded border border-[#d4d2ca] bg-[#faf9f6] px-1.5 text-[10px] font-medium text-zinc-800 shadow-2xs transition-colors hover:border-zinc-400 hover:bg-white cursor-pointer"
              title="展开左侧设备组件库"
            >
              <PanelLeftOpen className="h-2.5 w-2.5 text-zinc-600" strokeWidth={1.75} />
              <span>设备库</span>
            </button>
          )}

          <SearchFilterBar
            nodes={nodes}
            statusFilter={statusFilter}
            onChangeStatusFilter={setStatusFilter}
            onLocateDevice={handleFocusDevice}
          />

          <TopologyContext.Provider value={contextValue}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={handleConnect}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              connectionMode={ConnectionMode.Loose}
              connectionLineType={ConnectionLineType.SmoothStep}
              connectionLineStyle={{ stroke: '#0284c7', strokeWidth: 2, strokeDasharray: '5 3' }}
              connectionRadius={26}
              onNodeClick={(_, node) => {
                setSelectedNodeId(node.id);
                setSelectedEdgeId(null);
              }}
              onEdgeClick={(_, edge) => {
                handleSelectEdge(edge.id);
              }}
              onPaneClick={handleCloseSelection}
              fitView
              fitViewOptions={{ padding: 0.16 }}
              minZoom={0.25}
              maxZoom={2}
              deleteKeyCode={['Backspace', 'Delete']}
              proOptions={{ hideAttribution: true }}
              className="bg-[#f3f2ed]"
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={24}
                size={1.1}
                color="#d5d2c8"
              />
              <Controls position="bottom-left" showInteractive={false} />
            </ReactFlow>
          </TopologyContext.Provider>

          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="rounded-xl border border-dashed border-[#c8c5bc] bg-[#faf9f6] px-7 py-5 text-center">
                <div className="text-sm font-semibold text-zinc-900">画布为空</div>
                <p className="mt-1 text-xs text-zinc-500">
                  从左侧设备组件库拖入传输设备，或点击顶部恢复示例按钮加载演示拓扑
                </p>
              </div>
            </div>
          )}

          {toasts.length > 0 && (
            <div className="pointer-events-none absolute left-1/2 top-2 z-50 flex -translate-x-1/2 flex-col items-center gap-1">
              {toasts.map((t) => (
                <div
                  key={t.id}
                  className={`rounded border px-2.5 py-0.5 text-[10px] font-medium shadow-sm ${
                    t.type === 'success'
                      ? 'border-emerald-200 bg-[#f2fbf5] text-emerald-900'
                      : t.type === 'warning'
                      ? 'border-amber-200 bg-[#fefaf2] text-amber-900'
                      : t.type === 'error'
                      ? 'border-red-200 bg-[#fef5f5] text-red-800'
                      : 'border-[#d4d2ca] bg-[#faf9f6] text-zinc-900'
                  }`}
                >
                  {t.text}
                </div>
              ))}
            </div>
          )}

          <InspectorPanel
            nodes={nodes}
            edges={edges}
            backendOnline={backendOnline}
            credentialsMap={credentialsMap}
            configuringDeviceId={configuringDeviceId}
            selectedEdgeId={selectedEdgeId}
            selectedPortId={selectedPortId}
            portConnections={portConnections}
            onCloseSelection={handleCloseSelection}
            onUpdateDevice={handleUpdateDevice}
            onChangePortCount={handleChangePortCount}
            onUpdatePort={handleUpdatePort}
            onBatchUpdatePortsMedia={handleBatchUpdatePortsMedia}
            onBatchSetDevicePortsStatus={handleBatchSetDevicePortsStatus}
            onDeleteDevice={handleDeleteDevice}
            onOpenTerminal={handleOpenTerminal}
            onSaveCredential={handleSaveCredential}
            onTestPollDevice={handleTestPollDevice}
            onUpdateEdge={handleUpdateEdge}
            onDeleteEdge={handleDeleteEdge}
            onSelectEdge={handleSelectEdge}
            onSelectPort={handleSelectPort}
            onFocusDevice={handleFocusDevice}
          />
          <DeviceTerminalModal
            device={terminalDeviceId ? nodes.find((n) => n.id === terminalDeviceId) ?? null : null}
            topologyId={activeTopologyId}
            backendOnline={backendOnline}
            credential={terminalDeviceId ? credentialsMap[terminalDeviceId] : undefined}
            onClose={() => setTerminalDeviceId(null)}
          />

          <BatchDiscoveryModal
            open={discoveryModalOpen}
            backendOnline={backendOnline}
            activeTopologyId={activeTopologyId}
            onClose={() => {
              setDiscoveryModalOpen(false);
              setTimeout(() => fitView({ padding: 0.2, duration: 360 }), 80);
            }}
            onRunDiscovery={handleRunBatchDiscovery}
          />
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <TopologyWorkspace />
    </ReactFlowProvider>
  );
}
