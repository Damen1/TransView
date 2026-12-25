import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  Image as ImageIcon,
  LayoutGrid,
  Radar,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react';
import type { PollingSettings, TopologySummary } from '../services/topologyApi';
import { PollingControlPopover } from './PollingControlPopover';
import { TopologySwitcher, type SaveState } from './TopologySwitcher';

interface TopBarProps {
  topologies: TopologySummary[];
  activeTopologyId: string | null;
  activeTopologyName: string;
  saveState: SaveState;
  backendOnline: boolean;
  wsConnected: boolean;
  pollingSettings: PollingSettings;
  lastSyncedAt: string | null;
  deviceCount: number;
  linkCount: number;
  upLinkCount: number;
  downLinkCount: number;
  isPolling: boolean;
  animateUpLinks: boolean;
  onSelectTopology: (id: string) => void;
  onCreateTopology: (mode: 'blank' | 'demo') => void;
  onRenameTopology: (id: string, nextName: string) => void;
  onDuplicateTopology: (id: string) => void;
  onDeleteTopology: (id: string) => void;
  onUpdatePollingSettings: (patch: Partial<PollingSettings>) => Promise<void>;
  onOpenDiscovery: () => void;
  onAutoLayout: () => void;
  onToggleAnimate: () => void;
  onPollStatuses: () => void;
  onSetAllPortsUp: () => void;
  onExportPng: () => void;
  onExportSvg: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onImportJson: (file: File) => void;
  onResetDemo: () => void;
  onClearCanvas: () => void;
  onFocusNextFaultyLink: () => void;
}

export function TopBar({
  topologies,
  activeTopologyId,
  activeTopologyName,
  saveState,
  backendOnline,
  wsConnected,
  pollingSettings,
  lastSyncedAt,
  deviceCount,
  linkCount,
  upLinkCount,
  downLinkCount,
  isPolling,
  animateUpLinks,
  onSelectTopology,
  onCreateTopology,
  onRenameTopology,
  onDuplicateTopology,
  onDeleteTopology,
  onUpdatePollingSettings,
  onOpenDiscovery,
  onAutoLayout,
  onToggleAnimate,
  onPollStatuses,
  onSetAllPortsUp,
  onExportPng,
  onExportSvg,
  onExportCsv,
  onExportJson,
  onImportJson,
  onResetDemo,
  onClearCanvas,
  onFocusNextFaultyLink,
}: TopBarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    if (!exportOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [exportOpen]);

  return (
    <header className="relative z-50 flex h-8 shrink-0 items-center justify-between border-b border-[#dfddd6] bg-[#faf9f6] px-2.5">
      {/* 左侧：品牌标识 + 多拓扑图切换与自动保存状态 */}
      <div className="flex items-center gap-2">
        <h1 className="text-[11px] font-semibold tracking-tight text-zinc-900">
          TransView
        </h1>
        <span className="h-2.5 w-px bg-[#dfddd6]" />
        <TopologySwitcher
          topologies={topologies}
          activeId={activeTopologyId}
          activeName={activeTopologyName}
          saveState={saveState}
          backendOnline={backendOnline}
          onSelect={onSelectTopology}
          onCreate={onCreateTopology}
          onRename={onRenameTopology}
          onDuplicate={onDuplicateTopology}
          onDelete={onDeleteTopology}
        />
      </div>

      {/* 中间：精简运行统计 */}
      <div className="hidden items-center gap-2.5 text-[10px] text-zinc-600 font-tabular xl:flex">
        <span>
          设备 <strong className="font-semibold text-zinc-900">{deviceCount}</strong>
        </span>
        <span className="h-2.5 w-px bg-[#dfddd6]" />
        <span>
          链路 <strong className="font-semibold text-zinc-900">{linkCount}</strong>
        </span>
        <span className="h-2.5 w-px bg-[#dfddd6]" />
        <span className="flex items-center gap-1">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
          正常 <strong className="font-semibold text-zinc-900">{upLinkCount}</strong>
        </span>
        <span className="h-2.5 w-px bg-[#dfddd6]" />
        <button
          type="button"
          onClick={onFocusNextFaultyLink}
          disabled={downLinkCount === 0}
          className={`flex items-center gap-1 rounded px-1.5 py-0.2 transition-colors ${
            downLinkCount > 0
              ? 'bg-red-50 text-red-700 ring-1 ring-red-200 hover:bg-red-100 cursor-pointer'
              : 'text-zinc-400 cursor-default'
          }`}
          title={downLinkCount > 0 ? '点击定位中断链路' : '当前无中断链路'}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              downLinkCount > 0 ? 'bg-red-600' : 'bg-zinc-300'
            }`}
          />
          <span>
            中断 <strong className="font-semibold">{downLinkCount}</strong>
          </span>
        </button>
      </div>

      {/* 右侧：发现建图 + 自动布局 + 状态采集 + 定时策略 + 多格式导出 + 导入/重置 */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenDiscovery}
          className="flex h-6 items-center gap-1 rounded border border-blue-200 bg-blue-50 px-1.5 text-[10px] font-medium text-blue-700 transition-colors hover:bg-blue-100 cursor-pointer"
          title="批量导入设备维护 IP 与账号密码，自动查端口/邻居并建立拓扑"
        >
          <Radar className="h-2.5 w-2.5" />
          <span>导入建图</span>
        </button>

        <button
          type="button"
          onClick={onAutoLayout}
          className="flex h-6 items-center gap-1 rounded border border-[#dfddd6] bg-white px-1.5 text-[10px] font-medium text-zinc-700 transition-colors hover:border-[#c8c5bc] hover:bg-[#f3f2ed] cursor-pointer"
          title="按核心/汇聚/接入层级自动整理拓扑布局并减少连线交叉"
        >
          <LayoutGrid className="h-2.5 w-2.5 text-zinc-600" />
          <span className="hidden sm:inline">自动布局</span>
        </button>

        <span className="mx-0.5 h-3 w-px bg-[#dfddd6]" />

        <button
          type="button"
          onClick={onPollStatuses}
          disabled={isPolling}
          className="flex h-6 items-center gap-1 rounded bg-zinc-900 px-2 text-[10px] font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-55 cursor-pointer"
          title="立即执行一次全部设备状态采集"
        >
          <RefreshCw className={`h-2.5 w-2.5 ${isPolling ? 'animate-spin' : ''}`} />
          <span>{isPolling ? '采集中' : '立即采集'}</span>
        </button>

        <PollingControlPopover
          settings={pollingSettings}
          wsConnected={wsConnected}
          backendOnline={backendOnline}
          lastSyncedAt={lastSyncedAt}
          onUpdateSettings={onUpdatePollingSettings}
          onPollNow={onPollStatuses}
        />

        <button
          type="button"
          onClick={onSetAllPortsUp}
          className="flex h-6 items-center gap-1 rounded border border-[#dfddd6] bg-white px-1.5 text-[10px] font-medium text-zinc-700 transition-colors hover:border-[#c8c5bc] hover:bg-[#f3f2ed] cursor-pointer"
          title="将所有端口快速置为 UP"
        >
          <Zap className="h-2.5 w-2.5 text-zinc-600" />
          <span className="hidden sm:inline">全部 UP</span>
        </button>

        <button
          type="button"
          onClick={onToggleAnimate}
          className={`flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] font-medium transition-colors cursor-pointer ${
            animateUpLinks
              ? 'border-zinc-900 bg-zinc-900/5 text-zinc-900'
              : 'border-[#dfddd6] bg-white text-zinc-500 hover:bg-[#f3f2ed]'
          }`}
          title="开关正常链路光流脉冲"
        >
          <Activity className="h-2.5 w-2.5" />
          <span className="hidden 2xl:inline">光流</span>
        </button>

        <span className="mx-0.5 h-3 w-px bg-[#dfddd6]" />

        {/* 导出下拉菜单：PNG / SVG / 台账 CSV / JSON */}
        <div ref={exportRef} className="relative">
          <button
            type="button"
            onClick={() => setExportOpen((v) => !v)}
            className="flex h-6 items-center gap-1 rounded border border-[#dfddd6] bg-white px-1.5 text-[10px] font-medium text-zinc-700 transition-colors hover:border-[#c8c5bc] hover:bg-[#f3f2ed] cursor-pointer"
            title="导出拓扑图片、端口台账或 JSON"
          >
            <Download className="h-2.5 w-2.5 text-zinc-600" />
            <span className="hidden md:inline">导出</span>
            <ChevronDown className="h-2.5 w-2.5 text-zinc-400" />
          </button>

          {exportOpen && (
            <div className="popover-shadow absolute right-0 top-full z-50 mt-1 w-44 overflow-hidden rounded-lg border border-[#d4d2ca] bg-white py-1 text-[10px]">
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExportPng();
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-zinc-700 transition-colors hover:bg-[#f3f2ed] hover:text-zinc-900 cursor-pointer"
              >
                <ImageIcon className="h-3 w-3 text-zinc-500" />
                <div>
                  <div className="font-medium">高清拓扑图 (PNG)</div>
                  <div className="text-[9px] text-zinc-400">2x 超清无裁切</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExportSvg();
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-zinc-700 transition-colors hover:bg-[#f3f2ed] hover:text-zinc-900 cursor-pointer"
              >
                <FileCode2 className="h-3 w-3 text-zinc-500" />
                <div>
                  <div className="font-medium">矢量拓扑图 (SVG)</div>
                  <div className="text-[9px] text-zinc-400">无损缩放打印</div>
                </div>
              </button>

              <div className="my-0.5 border-t border-[#f0efe9]" />

              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExportCsv();
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-zinc-700 transition-colors hover:bg-[#f3f2ed] hover:text-zinc-900 cursor-pointer"
              >
                <FileSpreadsheet className="h-3 w-3 text-zinc-500" />
                <div>
                  <div className="font-medium">端口连接台账 (CSV)</div>
                  <div className="text-[9px] text-zinc-400">Excel / WPS 打开</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onExportJson();
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-zinc-700 transition-colors hover:bg-[#f3f2ed] hover:text-zinc-900 cursor-pointer"
              >
                <FileJson className="h-3 w-3 text-zinc-500" />
                <div>
                  <div className="font-medium">拓扑配置快照 (JSON)</div>
                  <div className="text-[9px] text-zinc-400">可再次导入备份</div>
                </div>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="flex h-6 items-center gap-1 rounded border border-[#dfddd6] bg-white px-1.5 text-[10px] font-medium text-zinc-700 transition-colors hover:border-[#c8c5bc] hover:bg-[#f3f2ed] cursor-pointer"
          title="从 JSON 导入拓扑到当前画布"
        >
          <Upload className="h-2.5 w-2.5 text-zinc-600" />
          <span className="hidden md:inline">导入</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              onImportJson(file);
              e.target.value = '';
            }
          }}
        />

        <button
          type="button"
          onClick={onResetDemo}
          className="flex h-6 w-6 items-center justify-center rounded border border-[#dfddd6] bg-white text-zinc-600 transition-colors hover:border-[#c8c5bc] hover:bg-[#f3f2ed] hover:text-zinc-900 cursor-pointer"
          title="重置当前拓扑为示例数据"
        >
          <RotateCcw className="h-2.5 w-2.5" />
        </button>

        <button
          type="button"
          onClick={onClearCanvas}
          className="flex h-6 w-6 items-center justify-center rounded border border-[#dfddd6] bg-white text-zinc-500 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
          title="清空当前画布"
        >
          <Trash2 className="h-2.5 w-2.5" />
        </button>
      </div>
    </header>
  );
}
