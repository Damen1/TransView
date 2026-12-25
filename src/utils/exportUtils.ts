import { getNodesBounds, getViewportForBounds } from '@xyflow/react';
import { toPng, toSvg } from 'html-to-image';
import {
  PORT_MEDIA_LABEL,
  PORT_STATUS_META,
  computeLinkHealth,
  type DeviceNode,
  type LinkEdge,
} from '../types/topology';

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'transview-topology';
}

function triggerDownload(url: string, filename: string, revokeAfter = false) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (revokeAfter) {
    URL.revokeObjectURL(url);
  }
}

/**
 * 导出高清 PNG / 矢量 SVG 拓扑图（自动包围全部设备节点，不受当前缩放和平移裁切）
 */
export async function exportTopologyImage(
  nodes: DeviceNode[],
  topologyName: string,
  format: 'png' | 'svg'
): Promise<void> {
  if (nodes.length === 0) {
    throw new Error('当前画布暂无设备可导出');
  }

  const viewportEl = document.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewportEl) {
    throw new Error('未找到画布渲染层');
  }

  const bounds = getNodesBounds(nodes);
  const padding = 80;
  const imageWidth = Math.max(960, Math.ceil(bounds.width + padding * 2));
  const imageHeight = Math.max(560, Math.ceil(bounds.height + padding * 2));

  const viewport = getViewportForBounds(
    bounds,
    imageWidth,
    imageHeight,
    0.5,
    2,
    0.12
  );

  const options = {
    backgroundColor: '#f3f2ed',
    width: imageWidth,
    height: imageHeight,
    pixelRatio: format === 'png' ? 2 : 1,
    style: {
      width: `${imageWidth}px`,
      height: `${imageHeight}px`,
      transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
    },
  };

  const safeName = sanitizeFileName(topologyName);
  const dateTag = new Date().toISOString().slice(0, 10);

  if (format === 'png') {
    const dataUrl = await toPng(viewportEl, options);
    triggerDownload(dataUrl, `${safeName}-${dateTag}.png`);
  } else {
    const dataUrl = await toSvg(viewportEl, options);
    triggerDownload(dataUrl, `${safeName}-${dateTag}.svg`);
  }
}

function escapeCsvCell(val: string | number | undefined | null): string {
  const str = val === undefined || val === null ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * 导出端口连接台账（UTF-8 BOM CSV，Excel / WPS 双击直接打开无乱码）
 */
export function exportConnectionLedgerCsv(
  nodes: DeviceNode[],
  edges: LinkEdge[],
  topologyName: string
): void {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  const headers = [
    '序号',
    '所属拓扑',
    '链路名称',
    '链路综合状态',
    '故障/状态说明',
    'A端设备',
    'A端类型',
    'A端管理IP',
    'A端端口',
    'A端状态',
    'A端速率',
    'A端介质',
    'A端收光(Rx)',
    'A端发光(Tx)',
    'B端设备',
    'B端类型',
    'B端管理IP',
    'B端端口',
    'B端状态',
    'B端速率',
    'B端介质',
    'B端收光(Rx)',
    'B端发光(Tx)',
    '线缆类型',
    '纤芯/波道号',
    '备注',
  ];

  const rows = edges.map((edge, idx) => {
    const srcNode = nodeMap.get(edge.source);
    const tgtNode = nodeMap.get(edge.target);
    const srcPort = srcNode?.data.ports.find((p) => p.id === edge.sourceHandle);
    const tgtPort = tgtNode?.data.ports.find((p) => p.id === edge.targetHandle);
    const health = computeLinkHealth(srcPort, tgtPort);

    return [
      idx + 1,
      topologyName,
      edge.data?.label || `${srcPort?.name ?? ''} ⇄ ${tgtPort?.name ?? ''}`,
      health.label,
      health.reason,
      srcNode?.data.name ?? edge.source,
      srcNode?.data.deviceType ?? '',
      srcNode?.data.mgmtIp ?? '',
      srcPort?.name ?? edge.sourceHandle ?? '',
      srcPort ? PORT_STATUS_META[srcPort.status].shortLabel : '',
      srcPort?.speed ?? '',
      srcPort ? PORT_MEDIA_LABEL[srcPort.media] : '',
      srcPort?.rxPower ?? '',
      srcPort?.txPower ?? '',
      tgtNode?.data.name ?? edge.target,
      tgtNode?.data.deviceType ?? '',
      tgtNode?.data.mgmtIp ?? '',
      tgtPort?.name ?? edge.targetHandle ?? '',
      tgtPort ? PORT_STATUS_META[tgtPort.status].shortLabel : '',
      tgtPort?.speed ?? '',
      tgtPort ? PORT_MEDIA_LABEL[tgtPort.media] : '',
      tgtPort?.rxPower ?? '',
      tgtPort?.txPower ?? '',
      edge.data?.cableType ?? '',
      edge.data?.fiberCode ?? '',
      edge.data?.remark ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const safeName = sanitizeFileName(topologyName);
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerDownload(url, `${safeName}-端口连接台账-${dateTag}.csv`, true);
}
