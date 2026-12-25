import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Clock, Radio, Wifi, WifiOff } from 'lucide-react';
import type { PollingSettings, RealProtocol } from '../services/topologyApi';

interface PollingControlPopoverProps {
  settings: PollingSettings;
  wsConnected: boolean;
  backendOnline: boolean;
  lastSyncedAt: string | null;
  onUpdateSettings: (patch: Partial<PollingSettings>) => Promise<void>;
  onPollNow: () => void;
}

const INTERVAL_PRESETS = [
  { seconds: 10, label: '10秒' },
  { seconds: 30, label: '30秒' },
  { seconds: 60, label: '1分钟' },
  { seconds: 300, label: '5分钟' },
];

const PROTOCOL_ORDER_PRESETS: { label: string; value: RealProtocol[]; desc: string }[] = [
  {
    label: 'SNMP → SSH → Telnet',
    value: ['snmp', 'ssh', 'telnet'],
    desc: '优先轻量 SNMP，不通依次试 SSH、Telnet',
  },
  {
    label: 'SSH → Telnet → SNMP',
    value: ['ssh', 'telnet', 'snmp'],
    desc: '优先 CLI 登录采集，不通自动切 Telnet / SNMP',
  },
  {
    label: 'Telnet → SSH → SNMP',
    value: ['telnet', 'ssh', 'snmp'],
    desc: '适合传统老式传输设备（优先 Telnet）',
  },
];

export function PollingControlPopover({
  settings,
  wsConnected,
  backendOnline,
  lastSyncedAt,
  onUpdateSettings,
  onPollNow,
}: PollingControlPopoverProps) {
  const [open, setOpen] = useState(false);
  const [customSeconds, setCustomSeconds] = useState(String(settings.intervalSeconds));
  const [saving, setSaving] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCustomSeconds(String(settings.intervalSeconds));
  }, [settings.intervalSeconds]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [open]);

  const applyPatch = async (patch: Partial<PollingSettings>) => {
    setSaving(true);
    try {
      await onUpdateSettings(patch);
    } finally {
      setSaving(false);
    }
  };

  const handleApplyCustomSeconds = () => {
    const parsed = Number.parseInt(customSeconds, 10);
    if (Number.isNaN(parsed)) return;
    const clamped = Math.max(5, Math.min(3600, parsed));
    setCustomSeconds(String(clamped));
    void applyPatch({ intervalSeconds: clamped });
  };

  const currentOrderKey = settings.protocolOrder.join(',');

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] font-medium transition-colors cursor-pointer ${
          settings.enabled
            ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100/80'
            : 'border-[#dfddd6] bg-white text-zinc-700 hover:border-[#c8c5bc] hover:bg-[#f3f2ed]'
        }`}
        title="配置定时采集间隔、SNMP/SSH/Telnet 协议顺序与 WebSocket 实时推送"
      >
        <Clock className="h-2.5 w-2.5" />
        <span className="font-tabular">
          {settings.enabled
            ? `定时 ${settings.intervalSeconds}s · ${settings.defaultMode === 'real' ? '实机' : '模拟'}`
            : `策略 · ${settings.defaultMode === 'real' ? '实机' : '模拟'}`}
        </span>
        <ChevronDown className="h-2.5 w-2.5 opacity-60" />
      </button>

      {open && (
        <div className="popover-shadow absolute right-0 top-full z-50 mt-1.5 w-76 overflow-hidden rounded-lg border border-[#d4d2ca] bg-white">
          {/* 顶栏：WebSocket 连接状态 */}
          <div className="flex items-center justify-between border-b border-[#eceae3] bg-[#faf9f6] px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <Radio className="h-3.5 w-3.5 text-zinc-600" />
              定时轮询与采集策略
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                wsConnected
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              {wsConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {wsConnected ? 'WS 实时推送' : 'WS 未连'}
            </span>
          </div>

          <div className="space-y-3.5 p-3.5 text-xs">
            {!backendOnline && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
                后端服务未连接，请先启动 <code className="font-mono-tech">npm run server</code>
              </div>
            )}

            {/* 1. 自动定时开关 */}
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium text-zinc-900">开启定时自动采集</div>
                <div className="text-[10px] text-zinc-500">
                  {lastSyncedAt ? `上次同步：${lastSyncedAt}` : '后台按间隔自动轮询并推送变色'}
                </div>
              </div>
              <button
                type="button"
                disabled={!backendOnline || saving}
                onClick={() => void applyPatch({ enabled: !settings.enabled })}
                className={`relative h-5 w-9 rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                  settings.enabled ? 'bg-emerald-600' : 'bg-zinc-300'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                    settings.enabled ? 'left-[18px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            {/* 2. 轮询间隔可配 */}
            <div className="space-y-1.5 border-t border-[#f0efe9] pt-3">
              <div className="flex items-center justify-between">
                <span className="font-medium text-zinc-800">轮询间隔时间</span>
                <span className="font-mono-tech text-[10px] text-zinc-400">5 ~ 3600 秒</span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {INTERVAL_PRESETS.map((p) => (
                  <button
                    key={p.seconds}
                    type="button"
                    disabled={!backendOnline || saving}
                    onClick={() => void applyPatch({ intervalSeconds: p.seconds })}
                    className={`h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer ${
                      settings.intervalSeconds === p.seconds
                        ? 'border-zinc-900 bg-zinc-900 text-white'
                        : 'border-[#d4d2ca] bg-white text-zinc-700 hover:bg-[#f3f2ed]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5 pt-0.5">
                <input
                  type="number"
                  min={5}
                  max={3600}
                  value={customSeconds}
                  onChange={(e) => setCustomSeconds(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyCustomSeconds();
                  }}
                  className="h-7 w-24 rounded border border-[#d4d2ca] px-2 font-mono-tech text-xs focus:border-zinc-900 focus:outline-none"
                />
                <span className="text-[11px] text-zinc-500">秒</span>
                <button
                  type="button"
                  disabled={!backendOnline || saving}
                  onClick={handleApplyCustomSeconds}
                  className="ml-auto h-7 rounded border border-[#d4d2ca] bg-[#faf9f6] px-2.5 text-[11px] font-medium text-zinc-800 hover:bg-[#eeede7] cursor-pointer"
                >
                  应用间隔
                </button>
              </div>
            </div>

            {/* 3. 默认数据源模式：模拟 vs 实机 */}
            <div className="space-y-1.5 border-t border-[#f0efe9] pt-3">
              <div className="font-medium text-zinc-800">默认采集模式</div>
              <div className="grid grid-cols-2 gap-1 rounded-md border border-[#dfddd6] bg-[#eeede7] p-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={!backendOnline || saving}
                  onClick={() => void applyPatch({ defaultMode: 'mock' })}
                  className={`rounded py-1 font-medium transition-colors cursor-pointer ${
                    settings.defaultMode === 'mock'
                      ? 'bg-white text-zinc-900 shadow-2xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  模拟数据 (Mock)
                </button>
                <button
                  type="button"
                  disabled={!backendOnline || saving}
                  onClick={() => void applyPatch({ defaultMode: 'real' })}
                  className={`rounded py-1 font-medium transition-colors cursor-pointer ${
                    settings.defaultMode === 'real'
                      ? 'bg-white text-zinc-900 shadow-2xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  实体设备采集
                </button>
              </div>
            </div>

            {/* 4. 实机协议尝试顺序 + 失败自动切换 */}
            <div className="space-y-1.5 border-t border-[#f0efe9] pt-3">
              <div className="font-medium text-zinc-800">实机协议尝试顺序</div>
              <div className="space-y-1">
                {PROTOCOL_ORDER_PRESETS.map((preset) => {
                  const active = currentOrderKey === preset.value.join(',');
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={!backendOnline || saving}
                      onClick={() => void applyPatch({ protocolOrder: preset.value })}
                      className={`flex w-full items-start justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-zinc-900 bg-[#faf9f6]'
                          : 'border-[#e5e3db] bg-white hover:bg-[#faf9f6]'
                      }`}
                    >
                      <div>
                        <div className="font-mono-tech text-[11px] font-semibold text-zinc-900">
                          {preset.label}
                        </div>
                        <div className="text-[10px] text-zinc-500">{preset.desc}</div>
                      </div>
                      {active && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-900" />}
                    </button>
                  );
                })}
              </div>

              <label className="mt-2 flex items-center gap-2 pt-1 text-[11px] text-zinc-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.enableFallback}
                  disabled={!backendOnline || saving}
                  onChange={(e) => void applyPatch({ enableFallback: e.target.checked })}
                  className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900"
                />
                <span>主方式不通时，自动换下一种协议重试</span>
              </label>
            </div>
          </div>

          <div className="border-t border-[#eceae3] bg-[#faf9f6] p-2.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onPollNow();
              }}
              className="flex h-8 w-full items-center justify-center rounded-md bg-zinc-900 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
            >
              立即执行一次采集
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
