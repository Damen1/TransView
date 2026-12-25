import {
  resolveEffectiveLayout,
  type DeviceNode,
  type LinkEdge,
} from '../types/topology';
import { buildBbuSlots, buildServerBays } from '../components/SwitchModels';

export type PortSide = 'top' | 'bottom' | 'left' | 'right';

export interface EdgeLaneInfo {
  offset: number;
  centerYShift: number;
  centerXShift: number;
}

/**
 * 计算某个端口在当前设备排版下的真实出线方向
 */
export function getPortSide(node: DeviceNode, portId?: string | null): PortSide {
  const ports = node.data.ports;
  if (node.data.deviceType === 'SERVER') {
    const bays = buildServerBays(ports);
    if (bays.pcieTopPorts.some((p) => p.id === portId)) return 'top';
    return 'bottom';
  }
  if (node.data.deviceType === 'BBU') {
    const slots = buildBbuSlots(ports, node.data.bbuSlots, node.data.bbuSlotMode);
    for (const s of slots) {
      if (s.top.some((p) => p.id === portId)) return 'top';
      if (s.bottom.some((p) => p.id === portId)) return 'bottom';
    }
    return 'top';
  }
  const layout = resolveEffectiveLayout(ports.length, node.data.layoutMode);
  const idx = ports.findIndex((p) => p.id === portId);
  const half = Math.ceil(ports.length / 2);

  if (layout === 'side') {
    return idx >= 0 && idx >= half ? 'right' : 'left';
  }
  return idx >= 0 && idx >= half ? 'bottom' : 'top';
}

/**
 * 计算端口相对于设备左上角的水平偏移比例 (0..1)，用于子设备精准对齐父端口下方
 */
function getPortHorizontalRatio(node: DeviceNode, portId?: string | null): number {
  const ports = node.data.ports;
  const layout = resolveEffectiveLayout(ports.length, node.data.layoutMode);
  const idx = ports.findIndex((p) => p.id === portId);
  if (idx < 0 || ports.length <= 1) return 0.5;

  const half = Math.ceil(ports.length / 2);
  if (layout === 'side') {
    return idx >= half ? 0.92 : 0.08;
  }
  const rowIndex = idx >= half ? idx - half : idx;
  const rowCount = idx >= half ? Math.max(1, ports.length - half) : half;
  return (rowIndex + 0.5) / rowCount;
}

/**
 * 精确估算传输设备节点在画布上的实际渲染宽高
 */
export function estimateNodeSize(node: DeviceNode): { width: number; height: number } {
  if (node.measured?.width && node.measured?.height) {
    return { width: node.measured.width, height: node.measured.height };
  }

  const portCount = node.data.ports.length;

  if (node.data.deviceType === 'BBU') {
    const slots = buildBbuSlots(node.data.ports, node.data.bbuSlots, node.data.bbuSlotMode);
    const totalCols = slots.reduce(
      (sum, s) => sum + (s.isEmpty ? 4 : Math.max(s.top.length, s.bottom.length, 1)),
      0
    );
    const hasDualRow = slots.some((s) => !s.isEmpty && !s.singleRow);
    return {
      width: Math.max(250, slots.length * 46 + totalCols * 19 + 24),
      height: hasDualRow ? 98 : 78,
    };
  }

  if (node.data.deviceType === 'SERVER') {
    const bays = buildServerBays(node.data.ports);
    const lanW = Math.min(230, Math.max(88, bays.lanBottomPorts.length * 19 + 18));
    const pcieW = Math.min(230, Math.max(88, bays.pcieTopPorts.length * 19 + 18));
    return {
      width: 68 + lanW + pcieW,
      height: 92,
    };
  }

  const layout = resolveEffectiveLayout(portCount, node.data.layoutMode);

  if (layout === 'side') {
    const rows = Math.ceil(portCount / 2);
    return {
      width: 118,
      height: Math.max(72, rows * 16 + 44),
    };
  }

  const topCols = Math.ceil(portCount / 2);
  const bankCount = Math.ceil(topCols / 6);
  const seamExtra = bankCount >= 4 ? 12 : 0;
  return {
    width: Math.max(210, 56 + bankCount * 116 + seamExtra),
    height: 82,
  };
}

/**
 * 端口出线方向感知的智能分层自动拓扑布局：
 * 1. 优先尊重实际连线的端口朝向（上机箱下排口 → 下机箱上排口），彻底避免连线绕弯掉头压字；
 * 2. 对于 4~8 口左右出线的侧边设备，智能排布在对应层级或对端侧方，减少跨层穿插；
 * 3. 层内按已放置父节点端口的真实 X 坐标做重心对齐，最大程度消除连线交叉；
 * 4. 留足水平与垂直光纤走线走廊，保证节点零重叠、画面条理清晰。
 */
export function autoLayoutTopology(nodes: DeviceNode[], edges: LinkEdge[]): DeviceNode[] {
  if (nodes.length === 0) return nodes;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const sizeMap = new Map(nodes.map((n) => [n.id, estimateNodeSize(n)]));

  // 统计每对节点之间的垂直方向投票：aboveVotes[u->v] > 0 表示 u 应该在 v 上方
  const aboveWeight = new Map<string, number>();
  const leftWeight = new Map<string, number>();
  const undirectedAdj = new Map<string, Set<string>>();
  for (const n of nodes) undirectedAdj.set(n.id, new Set());

  const addWeight = (map: Map<string, number>, a: string, b: string, w: number) => {
    const key = `${a}>>${b}`;
    map.set(key, (map.get(key) ?? 0) + w);
  };

  for (const e of edges) {
    if (e.source === e.target) continue;
    const u = nodeMap.get(e.source);
    const v = nodeMap.get(e.target);
    if (!u || !v) continue;

    undirectedAdj.get(u.id)?.add(v.id);
    undirectedAdj.get(v.id)?.add(u.id);

    const sideU = getPortSide(u, e.sourceHandle);
    const sideV = getPortSide(v, e.targetHandle);

    // 明确的上下出线关系：bottom -> top 说明 u 应在 v 上方
    if (sideU === 'bottom' && sideV === 'top') {
      addWeight(aboveWeight, u.id, v.id, 3);
    } else if (sideU === 'top' && sideV === 'bottom') {
      addWeight(aboveWeight, v.id, u.id, 3);
    } else if (sideU === 'bottom' && (sideV === 'left' || sideV === 'right')) {
      addWeight(aboveWeight, u.id, v.id, 2);
    } else if (sideV === 'bottom' && (sideU === 'left' || sideU === 'right')) {
      addWeight(aboveWeight, v.id, u.id, 2);
    } else if (sideU === 'right' && sideV === 'left') {
      addWeight(leftWeight, u.id, v.id, 3);
    } else if (sideU === 'left' && sideV === 'right') {
      addWeight(leftWeight, v.id, u.id, 3);
    } else if (sideU === 'right' && (sideV === 'top' || sideV === 'bottom')) {
      addWeight(leftWeight, u.id, v.id, 2);
    } else if (sideV === 'right' && (sideU === 'top' || sideU === 'bottom')) {
      addWeight(leftWeight, v.id, u.id, 2);
    }
  }

  // 构建无环垂直有向边 u -> v（u 在 v 上方）
  const outEdges = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();
  for (const n of nodes) {
    outEdges.set(n.id, new Set());
    inDegree.set(n.id, 0);
  }

  const visitedPairs = new Set<string>();
  for (const e of edges) {
    if (e.source === e.target) continue;
    const pairKey = [e.source, e.target].sort().join('--');
    if (visitedPairs.has(pairKey)) continue;
    visitedPairs.add(pairKey);

    const a = e.source;
    const b = e.target;
    const wAB = aboveWeight.get(`${a}>>${b}`) ?? 0;
    const wBA = aboveWeight.get(`${b}>>${a}`) ?? 0;
    const lAB = leftWeight.get(`${a}>>${b}`) ?? 0;
    const lBA = leftWeight.get(`${b}>>${a}`) ?? 0;

    // 如果主要是左右出线连接（例如 4~6 口 OTN/SDH 连到右侧 24/48 口机框），尽量保持同层左右排布
    if (Math.max(lAB, lBA) >= 2 && Math.max(wAB, wBA) === 0) {
      continue;
    }

    if (wAB > wBA) {
      outEdges.get(a)?.add(b);
      inDegree.set(b, (inDegree.get(b) ?? 0) + 1);
    } else if (wBA > wAB) {
      outEdges.get(b)?.add(a);
      inDegree.set(a, (inDegree.get(a) ?? 0) + 1);
    } else {
      // 无明确上下端口约束时，按端口数量从大到小分层（48口 -> 24口 -> 4~8口）
      const pA = nodeMap.get(a)!.data.ports.length;
      const pB = nodeMap.get(b)!.data.ports.length;
      if (pA > pB + 4) {
        outEdges.get(a)?.add(b);
        inDegree.set(b, (inDegree.get(b) ?? 0) + 1);
      } else if (pB > pA + 4) {
        outEdges.get(b)?.add(a);
        inDegree.set(a, (inDegree.get(a) ?? 0) + 1);
      }
    }
  }

  // Kahn 拓扑分层（自动防环）
  const tierMap = new Map<string, number>();
  const queue: string[] = [];
  const remIn = new Map(inDegree);

  for (const n of nodes) {
    if ((remIn.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
      tierMap.set(n.id, 0);
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curTier = tierMap.get(cur) ?? 0;
    for (const next of outEdges.get(cur) ?? []) {
      const candidate = curTier + 1;
      if (candidate > (tierMap.get(next) ?? 0)) {
        tierMap.set(next, candidate);
      }
      const nextIn = (remIn.get(next) ?? 1) - 1;
      remIn.set(next, nextIn);
      if (nextIn === 0) {
        queue.push(next);
      }
    }
  }

  // 兜底处理残余环路节点
  for (const n of nodes) {
    if (!tierMap.has(n.id)) {
      const pCount = n.data.ports.length;
      tierMap.set(n.id, pCount >= 32 ? 0 : pCount >= 12 ? 1 : 2);
    }
  }

  // 针对「左右互联」的小设备（如 OTN-01 / SDH-02），将其对齐到它所连主设备的同一层
  for (const n of nodes) {
    const isSide = resolveEffectiveLayout(n.data.ports.length, n.data.layoutMode) === 'side';
    if (!isSide) continue;
    // 若该设备没有作为 vertical child 被明确指向，检查它是否通过左右口连向某台机框
    const hasVerticalParent = (inDegree.get(n.id) ?? 0) > 0;
    if (hasVerticalParent) continue;

    let bestPeer: string | null = null;
    let bestW = 0;
    for (const nb of undirectedAdj.get(n.id) ?? []) {
      const w = (leftWeight.get(`${n.id}>>${nb}`) ?? 0) + (leftWeight.get(`${nb}>>${n.id}`) ?? 0);
      if (w > bestW) {
        bestW = w;
        bestPeer = nb;
      }
    }
    if (bestPeer && tierMap.has(bestPeer)) {
      tierMap.set(n.id, tierMap.get(bestPeer)!);
    }
  }

  // 按层分组
  const layers = new Map<number, DeviceNode[]>();
  for (const n of nodes) {
    const t = tierMap.get(n.id) ?? 0;
    const arr = layers.get(t) ?? [];
    arr.push(n);
    layers.set(t, arr);
  }

  const tierKeys = Array.from(layers.keys()).sort((a, b) => a - b);
  const gapX = 115;
  const gapY = 195;
  const maxPerRow = 4;

  // 记录已放置节点的最终位置，供下一层做精准端口重心对齐
  const posMap = new Map<string, { x: number; y: number }>();
  let currentY = 64;

  // 先预估最大行宽，作为全局对称中轴
  const maxRowWidthEstimate = Math.max(
    680,
    ...tierKeys.map((t) => {
      const group = (layers.get(t) ?? []).slice(0, maxPerRow);
      return (
        group.reduce((acc, n) => acc + (sizeMap.get(n.id)?.width ?? 160), 0) +
        Math.max(0, group.length - 1) * gapX
      );
    })
  );
  const centerX = Math.round(maxRowWidthEstimate / 2 + 120);

  for (const tier of tierKeys) {
    const group = layers.get(tier) ?? [];

    // 1. 计算层内每个节点的期望 X 中心（依据已放置上层邻居端口的真实 X 坐标 + 同层左右偏好）
    const desiredCenterX = new Map<string, number>();

    for (const n of group) {
      let sumX = 0;
      let count = 0;
      for (const e of edges) {
        const isSrc = e.source === n.id;
        const isTgt = e.target === n.id;
        if (!isSrc && !isTgt) continue;
        const peerId = isSrc ? e.target : e.source;
        const peerPos = posMap.get(peerId);
        const peerNode = nodeMap.get(peerId);
        if (!peerPos || !peerNode) continue;

        const peerSize = sizeMap.get(peerId)!;
        const peerPortId = isSrc ? e.targetHandle : e.sourceHandle;
        const portX = peerPos.x + peerSize.width * getPortHorizontalRatio(peerNode, peerPortId);
        sumX += portX;
        count++;
      }

      if (count > 0) {
        desiredCenterX.set(n.id, sumX / count);
      }
    }

    // 2. 层内排序：优先按同层左右偏好（如左侧 OTN 在右侧 PTN 左边），再按上层端口重心排序
    group.sort((a, b) => {
      const lAB = leftWeight.get(`${a.id}>>${b.id}`) ?? 0;
      const lBA = leftWeight.get(`${b.id}>>${a.id}`) ?? 0;
      if (lAB !== lBA) return lBA - lAB; // lAB > 0 -> a 在 b 左边

      const xA = desiredCenterX.get(a.id);
      const xB = desiredCenterX.get(b.id);
      if (xA !== undefined && xB !== undefined && Math.abs(xA - xB) > 2) {
        return xA - xB;
      }
      // 有左出线偏好的小设备放左侧
      const sideA = resolveEffectiveLayout(a.data.ports.length, a.data.layoutMode) === 'side' ? 0 : 1;
      const sideB = resolveEffectiveLayout(b.data.ports.length, b.data.layoutMode) === 'side' ? 0 : 1;
      if (sideA !== sideB) return sideA - sideB;
      return b.data.ports.length - a.data.ports.length;
    });

    // 3. 折行排版并做理想重心吸附 + 防碰撞推开
    for (let i = 0; i < group.length; i += maxPerRow) {
      const row = group.slice(i, i + maxPerRow);
      const sizes = row.map((n) => sizeMap.get(n.id)!);
      const maxH = Math.max(...sizes.map((s) => s.height), 72);
      const totalW =
        sizes.reduce((sum, s) => sum + s.width, 0) + Math.max(0, row.length - 1) * gapX;

      // 先从居中基线初始化位置
      const xs: number[] = [];
      let cursor = centerX - totalW / 2;
      for (let j = 0; j < row.length; j++) {
        xs.push(cursor);
        cursor += sizes[j].width + gapX;
      }

      // 若该行节点有明确的上层父端口重心，则向父端口正下方温和吸附（保持最小 gapX 防碰撞）
      const hasAnyDesired = row.some((n) => desiredCenterX.has(n.id));
      if (hasAnyDesired && row.length > 0) {
        const targets = row.map((n, j) => {
          const d = desiredCenterX.get(n.id);
          return d !== undefined ? d - sizes[j].width / 2 : xs[j];
        });

        // 从左向右推开确保最小间隔 gapX
        const placed = [...targets];
        for (let j = 1; j < placed.length; j++) {
          const minX = placed[j - 1] + sizes[j - 1].width + gapX;
          if (placed[j] < minX) placed[j] = minX;
        }
        // 整体回中微调（避免整行偏离中轴太远）
        const rowLeft = placed[0];
        const rowRight = placed[placed.length - 1] + sizes[placed.length - 1].width;
        const rowMid = (rowLeft + rowRight) / 2;
        const drift = rowMid - centerX;
        const shift = Math.abs(drift) > 140 ? -drift * 0.45 : 0;

        for (let j = 0; j < row.length; j++) {
          xs[j] = placed[j] + shift;
        }
      }

      for (let j = 0; j < row.length; j++) {
        const node = row[j];
        const sz = sizes[j];
        const offsetY = Math.round((maxH - sz.height) / 2);
        posMap.set(node.id, {
          x: Math.round(xs[j]),
          y: Math.round(currentY + offsetY),
        });
      }

      currentY += maxH + gapY;
    }
  }

  return nodes.map((n) => {
    const pos = posMap.get(n.id);
    return pos ? { ...n, position: pos } : n;
  });
}

/**
 * 为每条连线分配独立的平行走线通道（Bus Lanes），彻底杜绝多条线水平/垂直叠成一根线
 */
export function computeEdgeRoutingLanes(
  nodes: DeviceNode[],
  edges: LinkEdge[]
): Map<string, EdgeLaneInfo> {
  const result = new Map<string, EdgeLaneInfo>();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  // 按「起止垂直走廊桶」分组（相同垂直区间内穿行的连线分配不同水平轨道 Y 偏移）
  const corridorGroups = new Map<string, LinkEdge[]>();

  for (const edge of edges) {
    const src = nodeMap.get(edge.source);
    const tgt = nodeMap.get(edge.target);
    if (!src || !tgt) {
      result.set(edge.id, { offset: 24, centerYShift: 0, centerXShift: 0 });
      continue;
    }

    const srcBucket = Math.round(src.position.y / 140);
    const tgtBucket = Math.round(tgt.position.y / 140);
    const corridorKey = [srcBucket, tgtBucket].sort((a, b) => a - b).join(':');
    const list = corridorGroups.get(corridorKey) ?? [];
    list.push(edge);
    corridorGroups.set(corridorKey, list);
  }

  for (const group of corridorGroups.values()) {
    // 按起点 X 排序，让左边的线走低/高顺次通道，避免交叉
    const sorted = [...group].sort((a, b) => {
      const nA = nodeMap.get(a.source);
      const nB = nodeMap.get(b.source);
      const xA = (nA?.position.x ?? 0) + (nA ? estimateNodeSize(nA).width * getPortHorizontalRatio(nA, a.sourceHandle) : 0);
      const xB = (nB?.position.x ?? 0) + (nB ? estimateNodeSize(nB).width * getPortHorizontalRatio(nB, b.sourceHandle) : 0);
      return xA - xB;
    });

    const total = sorted.length;
    const laneSpacing = 18; // 每条平行走线轨道间距 18px，肉眼清晰可辨绝不粘连

    sorted.forEach((edge, idx) => {
      const centeredIdx = idx - (total - 1) / 2;
      const offset = 20 + (idx % 6) * 10;
      result.set(edge.id, {
        offset,
        centerYShift: Math.round(centeredIdx * laneSpacing),
        centerXShift: Math.round(centeredIdx * 14),
      });
    });
  }

  return result;
}
