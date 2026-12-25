import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Radar,
  Sparkles,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DiscoveryDeviceInput,
  DiscoveryResponse,
} from '../services/topologyApi';

interface BatchDiscoveryModalProps {
  open: boolean;
  backendOnline: boolean;
  activeTopologyId: string | null;
  onClose: () => void;
  onRunDiscovery: (payload: {
    topologyName?: string;
    targetTopologyId?: string;
    mode: 'new' | 'replace' | 'merge';
    allowMockFallback: boolean;
    devices: DiscoveryDeviceInput[];
  }) => Promise<DiscoveryResponse | null>;
}

const SAMPLE_DEMO_CSV = `维护IP,设备名称,账号,密码,SNMP团体字,协议,SSH端口,Telnet端口,SNMP端口,厂商
10.20.0.1,总机房-核心交换-48口,admin,Admin@123,public,mock,22,23,161,华三
10.20.1.11,城东汇聚-PTN-24口,admin,Admin@123,public,mock,22,23,161,华为
10.20.1.12,城西汇聚-PTN-24口,admin,Admin@123,public,mock,22,23,161,华为
10.20.2.21,北区接入-OTN-6口,admin,Admin@123,public,mock,22,23,161,华为
10.20.2.22,南区站点-SDH-4口,admin,Admin@123,public,mock,22,23,161,中兴
10.20.2.23,工业园-WDM-8口,admin,Admin@123,public,mock,22,23,161,烽火`;

const TEMPLATE_CSV = `维护IP,设备名称,账号,密码,SNMP团体字,协议(auto/snmp/ssh/telnet/mock),SSH端口,Telnet端口,SNMP端口,厂商
10.10.0.1,核心交换-48口,admin,YourPassword,public,auto,22,23,161,华三
10.10.1.11,东区汇聚-PTN,admin,YourPassword,public,auto,22,23,161,华为
10.10.2.21,南区接入-OTN,admin,YourPassword,public,auto,22,23,161,华为`;

/**
 * 解析 CSV 或从 Excel 直接复制粘贴的 Tab/逗号分隔文本为设备登录清单
 */
function parseDeviceListText(rawText: string): DiscoveryDeviceInput[] {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const splitLine = (line: string) => {
    // 兼容从 Excel 直接 Ctrl+C 的 Tab 分隔，以及标准逗号 CSV
    const sep = line.includes('\t') ? '\t' : ',';
    return line.split(sep).map((cell) => cell.trim().replace(/^"|"$/g, ''));
  };

  const firstCells = splitLine(lines[0]);
  const looksLikeHeader =
    /ip|地址|设备|name|host|账号|user/i.test(firstCells[0] || '') &&
    !/^\d{1,3}(\.\d{1,3}){3}$/.test(firstCells[0] || '');

  const dataLines = looksLikeHeader ? lines.slice(1) : lines;
  const result: DiscoveryDeviceInput[] = [];

  for (const line of dataLines) {
    const c = splitLine(line);
    const mgmtIp = (c[0] || '').trim();
    if (!mgmtIp) continue;

    const rawProto = (c[5] || 'auto').toLowerCase();
    const preferredProtocol: DiscoveryDeviceInput['preferredProtocol'] =
      rawProto === 'snmp' || rawProto === 'ssh' || rawProto === 'telnet' || rawProto === 'mock'
        ? rawProto
        : 'auto';

    result.push({
      mgmtIp,
      name: c[1] || undefined,
      username: c[2] || undefined,
      password: c[3] || undefined,
      snmpCommunity: c[4] || undefined,
      preferredProtocol,
      sshPort: Number.parseInt(c[6] || '22', 10) || 22,
      telnetPort: Number.parseInt(c[7] || '23', 10) || 23,
      snmpPort: Number.parseInt(c[8] || '161', 10) || 161,
      vendor: c[9] || undefined,
    });
  }

  return result;
}

export function BatchDiscoveryModal({
  open,
  backendOnline,
  activeTopologyId,
  onClose,
  onRunDiscovery,
}: BatchDiscoveryModalProps) {
  const [rawText, setRawText] = useState('');
  const [mode, setMode] = useState<'new' | 'replace' | 'merge'>('new');
  const [topologyName, setTopologyName] = useState('');
  const [allowMockFallback, setAllowMockFallback] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<DiscoveryResponse | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const parsedDevices = useMemo(() => parseDeviceListText(rawText), [rawText]);

  if (!open) return null;

  const handleDownloadTemplate = () => {
    const blob = new Blob(['\uFEFF' + TEMPLATE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'TransView-设备登录信息批量导入模板.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleUploadFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      setRawText(String(reader.result || ''));
      setResult(null);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleStart = async () => {
    if (parsedDevices.length === 0) return;
    setRunning(true);
    setResult(null);
    try {
      const res = await onRunDiscovery({
        topologyName: topologyName.trim() || undefined,
        targetTopologyId: activeTopologyId || undefined,
        mode,
        allowMockFallback,
        devices: parsedDevices,
      });
      if (res) {
        setResult(res);
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4"
      onClick={onClose}
    >
      <div
        className="popover-shadow flex max-h-[88vh] w-[780px] max-w-full flex-col overflow-hidden rounded-xl border border-[#d4d2ca] bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-[#dfddd6] bg-[#faf9f6] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-zinc-800" />
            <h2 className="text-xs font-semibold text-zinc-900">
              一键导入设备登录信息 · 自动发现建拓扑与自动布局
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:bg-[#eeede7] hover:text-zinc-900 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-[11px]">
          {!backendOnline && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
              需要启动后端服务（<code className="font-mono-tech">npm run server</code>）才能执行自动发现与凭据加密入库。
            </div>
          )}

          {/* 快捷导入工具条 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-7 items-center gap-1 rounded border border-[#d4d2ca] bg-white px-2.5 text-[11px] font-medium text-zinc-800 hover:bg-[#f3f2ed] cursor-pointer"
              >
                <Upload className="h-3 w-3" />
                上传 CSV 文件
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    handleUploadFile(f);
                    e.target.value = '';
                  }
                }}
              />

              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="flex h-7 items-center gap-1 rounded border border-[#d4d2ca] bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-[#f3f2ed] cursor-pointer"
              >
                <Download className="h-3 w-3" />
                下载 CSV 模板
              </button>

              <button
                type="button"
                onClick={() => {
                  setRawText(SAMPLE_DEMO_CSV);
                  setTopologyName('自动发现演示拓扑（6台分层）');
                  setResult(null);
                }}
                className="flex h-7 items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100 cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                填入 6 台演示清单
              </button>
            </div>

            <span className="text-[10px] text-zinc-400">
              支持直接从 Excel 复制粘贴（Tab 或逗号分隔）
            </span>
          </div>

          {/* 批量文本输入区 */}
          <div>
            <textarea
              rows={6}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setResult(null);
              }}
              placeholder={`每行一台设备，列顺序：\n维护IP, 设备名称(可空), 账号, 密码, SNMP团体字, 协议(auto/snmp/ssh/telnet/mock), SSH端口, Telnet端口, SNMP端口, 厂商\n\n例如：\n10.10.0.1, 核心交换-48口, admin, Pass@123, public, auto, 22, 23, 161, 华三`}
              className="w-full rounded-lg border border-[#d4d2ca] bg-[#faf9f6] p-2.5 font-mono-tech text-[10.5px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </div>

          {/* 解析预览表 */}
          {parsedDevices.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-[#dfddd6]">
              <div className="flex items-center justify-between border-b border-[#eceae3] bg-[#faf9f6] px-3 py-1.5">
                <span className="flex items-center gap-1.5 font-semibold text-zinc-800">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-zinc-500" />
                  已识别待发现设备 ({parsedDevices.length} 台)
                </span>
                <span className="text-[10px] text-zinc-500">
                  账号密码将通过 AES-256 加密存入本地 SQLite
                </span>
              </div>
              <div className="max-h-36 overflow-y-auto">
                <table className="w-full text-left font-mono-tech text-[10px]">
                  <thead className="sticky top-0 bg-[#f3f2ed] text-zinc-500">
                    <tr>
                      <th className="px-2.5 py-1 font-medium">维护 IP</th>
                      <th className="px-2.5 py-1 font-medium">名称</th>
                      <th className="px-2.5 py-1 font-medium">账号</th>
                      <th className="px-2.5 py-1 font-medium">密码</th>
                      <th className="px-2.5 py-1 font-medium">协议</th>
                      <th className="px-2.5 py-1 font-medium">端口 (SSH/Telnet/SNMP)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0efe9] bg-white text-zinc-700">
                    {parsedDevices.map((d, idx) => (
                      <tr key={`${d.mgmtIp}-${idx}`}>
                        <td className="px-2.5 py-1 font-semibold text-zinc-900">{d.mgmtIp}</td>
                        <td className="px-2.5 py-1 font-sans">{d.name || '(自动识别)'}</td>
                        <td className="px-2.5 py-1">{d.username || '—'}</td>
                        <td className="px-2.5 py-1">{d.password ? '••••••' : '—'}</td>
                        <td className="px-2.5 py-1 uppercase">{d.preferredProtocol || 'auto'}</td>
                        <td className="px-2.5 py-1 text-zinc-500">
                          {d.sshPort}/{d.telnetPort}/{d.snmpPort}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 建图方式与参数 */}
          <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-[#dfddd6] bg-[#faf9f6] p-3 sm:grid-cols-2">
            <div>
              <label className="block text-[10px] font-medium text-zinc-500">建图写入方式</label>
              <div className="mt-1 grid grid-cols-3 gap-1 rounded bg-[#eeede7] p-0.5 text-[10px]">
                {(
                  [
                    { id: 'new', label: '新建拓扑图' },
                    { id: 'replace', label: '覆盖当前图' },
                    { id: 'merge', label: '合并到当前' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`rounded py-1 font-medium transition-colors cursor-pointer ${
                      mode === m.id
                        ? 'bg-white text-zinc-900 shadow-2xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-medium text-zinc-500">
                新拓扑名称（新建模式生效）
              </label>
              <input
                type="text"
                disabled={mode !== 'new'}
                value={topologyName}
                onChange={(e) => setTopologyName(e.target.value)}
                placeholder="留空自动生成名称"
                className="mt-1 h-7 w-full rounded border border-[#d4d2ca] bg-white px-2 text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none disabled:opacity-50"
              />
            </div>

            <label className="flex items-center gap-2 text-[10.5px] text-zinc-600 sm:col-span-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allowMockFallback}
                onChange={(e) => setAllowMockFallback(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-zinc-900"
              />
              <span>若真实设备网络暂不可达，自动降级为仿真数据生成拓扑（仅用于离线演示）</span>
            </label>
          </div>

          {/* 发现结果报告 */}
          {result && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>
                    自动建图并布局完成：发现 {result.discoveredDeviceCount} 台设备、自动建立{' '}
                    {result.discoveredLinkCount} 条连线
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded bg-emerald-700 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-emerald-800 cursor-pointer"
                >
                  查看画布
                </button>
              </div>
              <div className="mt-2 max-h-32 space-y-1 overflow-y-auto font-mono-tech text-[10px]">
                {result.report.map((r) => (
                  <div key={r.deviceId} className="flex items-center justify-between gap-2 rounded bg-white/80 px-2 py-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {r.ok ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle className="h-3 w-3 shrink-0 text-red-500" />
                      )}
                      <span className="truncate font-sans font-medium text-zinc-900">{r.name}</span>
                      <span className="text-zinc-500">({r.mgmtIp})</span>
                    </div>
                    <div className="shrink-0 text-zinc-600">
                      {r.ok
                        ? `${(r.usedProtocol || '').toUpperCase()} · ${r.portCount}口`
                        : '占位节点（采集未通）'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="flex items-center justify-between border-t border-[#dfddd6] bg-[#faf9f6] px-4 py-2.5">
          <span className="text-[10px] text-zinc-500">
            将按 SNMP → SSH → Telnet 自动查端口与 LLDP 邻居，建图后自动分层排布
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-7 rounded border border-[#d4d2ca] bg-white px-3 text-[11px] font-medium text-zinc-700 hover:bg-[#f3f2ed] cursor-pointer"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={!backendOnline || parsedDevices.length === 0 || running}
              onClick={() => void handleStart()}
              className="flex h-7 items-center gap-1.5 rounded bg-zinc-900 px-3.5 text-[11px] font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              {running ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Radar className="h-3 w-3" />
              )}
              <span>{running ? '自动发现建图中...' : `一键发现并建图 (${parsedDevices.length}台)`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
