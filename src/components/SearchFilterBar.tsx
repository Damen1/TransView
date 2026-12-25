import { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Search, Server, X } from 'lucide-react';
import type { StatusFilterValue } from '../context/TopologyContext';
import type { DeviceNode } from '../types/topology';

interface SearchFilterBarProps {
  nodes: DeviceNode[];
  statusFilter: StatusFilterValue;
  onChangeStatusFilter: (filter: StatusFilterValue) => void;
  onLocateDevice: (deviceId: string, portId?: string) => void;
}

interface SearchHit {
  deviceId: string;
  deviceName: string;
  mgmtIp: string;
  deviceType: string;
  portCount: number;
  downCount: number;
  matchedPortId?: string;
  matchedPortName?: string;
}

const FILTER_ITEMS: { id: StatusFilterValue; label: string; dotClass?: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'up', label: '正常', dotClass: 'bg-emerald-600' },
  { id: 'down', label: '中断', dotClass: 'bg-red-600' },
  { id: 'unknown', label: '未采集', dotClass: 'bg-zinc-400' },
];

export function SearchFilterBar({
  nodes,
  statusFilter,
  onChangeStatusFilter,
  onLocateDevice,
}: SearchFilterBarProps) {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Ctrl+K 快速聚焦搜索栏
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!focused) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [focused]);

  const hits = useMemo<SearchHit[]>(() => {
    const kw = query.trim().toLowerCase();
    const list: SearchHit[] = [];

    for (const node of nodes) {
      const { name, mgmtIp, deviceType, vendor, model, ports } = node.data;
      const downCount = ports.filter((p) => p.status === 'down').length;

      if (!kw) {
        list.push({
          deviceId: node.id,
          deviceName: name,
          mgmtIp,
          deviceType,
          portCount: ports.length,
          downCount,
        });
        continue;
      }

      const matchDevice =
        name.toLowerCase().includes(kw) ||
        mgmtIp.toLowerCase().includes(kw) ||
        deviceType.toLowerCase().includes(kw) ||
        vendor.toLowerCase().includes(kw) ||
        model.toLowerCase().includes(kw);

      const matchedPort = ports.find(
        (p) => p.name.toLowerCase().includes(kw) || String(p.index) === kw
      );

      if (matchDevice || matchedPort) {
        list.push({
          deviceId: node.id,
          deviceName: name,
          mgmtIp,
          deviceType,
          portCount: ports.length,
          downCount,
          matchedPortId: !matchDevice ? matchedPort?.id : undefined,
          matchedPortName: !matchDevice ? matchedPort?.name : undefined,
        });
      }
    }

    return list.slice(0, 10);
  }, [nodes, query]);

  return (
    <div
      ref={wrapRef}
      className="absolute right-2 top-2 z-20 flex items-center gap-1 rounded border border-[#d4d2ca] bg-[#faf9f6]/95 p-0.5 shadow-2xs backdrop-blur"
    >
      {/* 全局设备/IP/端口搜索定位 */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-1.5 top-1/2 h-2.5 w-2.5 -translate-y-1/2 text-zinc-400" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setFocused(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuery('');
              setFocused(false);
              inputRef.current?.blur();
            } else if (e.key === 'Enter' && hits.length > 0) {
              const first = hits[0];
              onLocateDevice(first.deviceId, first.matchedPortId);
              setFocused(false);
            }
          }}
          placeholder="搜索设备 / IP / 端口"
          title="按 Ctrl+K 快速搜索定位设备或端口"
          className="h-5 w-32 rounded border border-transparent bg-white pl-5 pr-4 text-[10px] text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none sm:w-36"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        )}

        {/* 搜索结果定位下拉 */}
        {focused && (
          <div className="popover-shadow absolute left-0 top-full z-50 mt-1.5 w-64 overflow-hidden rounded-lg border border-[#d4d2ca] bg-white">
            <div className="border-b border-[#eceae3] bg-[#faf9f6] px-2.5 py-1 text-[10px] font-medium text-zinc-500">
              {query.trim() ? `匹配结果 (${hits.length})` : `设备快速定位 (${nodes.length})`}
            </div>
            <div className="max-h-56 divide-y divide-[#f0efe9] overflow-y-auto">
              {hits.length === 0 ? (
                <div className="py-5 text-center text-[11px] text-zinc-400">
                  未找到匹配的设备或端口
                </div>
              ) : (
                hits.map((hit) => (
                  <button
                    key={`${hit.deviceId}-${hit.matchedPortId ?? ''}`}
                    type="button"
                    onClick={() => {
                      onLocateDevice(hit.deviceId, hit.matchedPortId);
                      setFocused(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[#f3f2ed] cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <Server className="h-3 w-3 shrink-0 text-zinc-400" />
                      <div className="min-w-0">
                        <div className="truncate text-[11px] font-medium text-zinc-900">
                          {hit.deviceName}
                        </div>
                        <div className="flex items-center gap-1 text-[9.5px] text-zinc-500 font-tabular">
                          <span className="font-mono-tech">{hit.mgmtIp || '未配 IP'}</span>
                          <span>·</span>
                          <span>{hit.portCount}口</span>
                          {hit.matchedPortName && (
                            <span className="rounded bg-blue-50 px-1 text-blue-700 font-mono-tech">
                              {hit.matchedPortName}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {hit.downCount > 0 && (
                        <span className="rounded bg-red-50 px-1 py-0.2 font-mono-tech text-[9.5px] font-medium text-red-700">
                          {hit.downCount}断
                        </span>
                      )}
                      <Crosshair className="h-3 w-3 text-zinc-400" />
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <span className="h-3 w-px bg-[#dfddd6]" />

      {/* 按链路/端口状态全局筛选 */}
      <div className="flex items-center gap-0.5 text-[9.5px]">
        {FILTER_ITEMS.map((item) => {
          const active = statusFilter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeStatusFilter(item.id)}
              className={`flex h-5 items-center gap-1 rounded px-1.5 font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-zinc-900 text-white'
                  : 'text-zinc-600 hover:bg-[#eeede7] hover:text-zinc-900'
              }`}
            >
              {item.dotClass && (
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    active && item.id === 'unknown' ? 'bg-zinc-300' : item.dotClass
                  }`}
                />
              )}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
