import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Cloud,
  CloudOff,
  Copy,
  FilePlus2,
  FolderKanban,
  Loader2,
  Pencil,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { TopologySummary } from '../services/topologyApi';

export type SaveState = 'saved' | 'saving' | 'offline' | 'error';

interface TopologySwitcherProps {
  topologies: TopologySummary[];
  activeId: string | null;
  activeName: string;
  saveState: SaveState;
  backendOnline: boolean;
  onSelect: (id: string) => void;
  onCreate: (mode: 'blank' | 'demo') => void;
  onRename: (id: string, nextName: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export function TopologySwitcher({
  topologies,
  activeId,
  activeName,
  saveState,
  backendOnline,
  onSelect,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
}: TopologySwitcherProps) {
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setEditingId(null);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const commitRename = (id: string) => {
    const trimmed = nameDraft.trim();
    if (trimmed) {
      onRename(id, trimmed);
    }
    setEditingId(null);
  };

  return (
    <div ref={containerRef} className="relative flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-6 max-w-[165px] items-center gap-1 rounded border border-[#dfddd6] bg-white px-1.5 text-[10px] font-medium text-zinc-900 transition-colors hover:border-[#c8c5bc] hover:bg-[#f3f2ed] cursor-pointer"
        title="切换或管理多张拓扑图"
      >
        <FolderKanban className="h-2.5 w-2.5 shrink-0 text-zinc-500" strokeWidth={1.75} />
        <span className="truncate">{activeName}</span>
        <ChevronDown
          className={`h-2.5 w-2.5 shrink-0 text-zinc-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {/* 保存状态指示 */}
      <span
        className="hidden items-center gap-1 text-[9.5px] text-zinc-500 sm:inline-flex"
        title={
          backendOnline
            ? '已连接本地 SQLite 数据库并开启自动保存'
            : '后端服务未连接，当前暂存于浏览器 localStorage'
        }
      >
        {saveState === 'saving' ? (
          <>
            <Loader2 className="h-2.5 w-2.5 animate-spin text-zinc-500" />
            <span>保存中</span>
          </>
        ) : backendOnline ? (
          <>
            <Cloud className="h-2.5 w-2.5 text-emerald-600" />
            <span>{saveState === 'error' ? '重试中' : '已保存'}</span>
          </>
        ) : (
          <>
            <CloudOff className="h-2.5 w-2.5 text-amber-600" />
            <span>离线</span>
          </>
        )}
      </span>

      {/* 多拓扑管理下拉浮层 */}
      {open && (
        <div className="popover-shadow absolute left-0 top-full z-50 mt-1.5 w-72 overflow-hidden rounded-lg border border-[#d4d2ca] bg-white">
          <div className="flex items-center justify-between border-b border-[#eceae3] bg-[#faf9f6] px-3 py-2">
            <span className="text-[11px] font-semibold text-zinc-800">
              拓扑图管理 ({topologies.length})
            </span>
            <span className="text-[10px] text-zinc-500">
              {backendOnline ? 'SQLite 自动持久化' : '本地暂存'}
            </span>
          </div>

          <div className="max-h-72 divide-y divide-[#f0efe9] overflow-y-auto py-1">
            {topologies.map((topo) => {
              const isActive = topo.id === activeId;
              const isEditing = editingId === topo.id;

              return (
                <div
                  key={topo.id}
                  className={`group flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                    isActive ? 'bg-[#f3f2ed]' : 'hover:bg-[#faf9f6]'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex flex-1 items-center gap-1">
                      <input
                        type="text"
                        autoFocus
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(topo.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        onBlur={() => commitRename(topo.id)}
                        className="h-7 flex-1 rounded border border-zinc-900 bg-white px-2 text-xs text-zinc-900 focus:outline-none"
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (!isActive) onSelect(topo.id);
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-zinc-900" />}
                        <span
                          className={`truncate text-xs ${
                            isActive ? 'font-semibold text-zinc-900' : 'font-medium text-zinc-700'
                          }`}
                        >
                          {topo.name}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[10px] text-zinc-400 font-tabular">
                        <span>{topo.deviceCount} 设备</span>
                        <span>·</span>
                        <span>{topo.linkCount} 链路</span>
                        {topo.updatedAt && (
                          <>
                            <span>·</span>
                            <span>{formatShortTime(topo.updatedAt)}</span>
                          </>
                        )}
                      </div>
                    </button>
                  )}

                  {!isEditing && (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingId(topo.id);
                          setNameDraft(topo.name);
                        }}
                        className="rounded p-1 text-zinc-500 hover:bg-white hover:text-zinc-900 cursor-pointer"
                        title="重命名"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicate(topo.id);
                          setOpen(false);
                        }}
                        className="rounded p-1 text-zinc-500 hover:bg-white hover:text-zinc-900 cursor-pointer"
                        title="复制副本"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      {topologies.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDelete(topo.id);
                          }}
                          className="rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          title="删除此拓扑"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5 border-t border-[#eceae3] bg-[#faf9f6] p-2">
            <button
              type="button"
              onClick={() => {
                onCreate('blank');
                setOpen(false);
              }}
              className="flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#d4d2ca] bg-white text-xs font-medium text-zinc-800 transition-colors hover:bg-[#f3f2ed] cursor-pointer"
            >
              <FilePlus2 className="h-3.5 w-3.5 text-zinc-600" />
              新建空白拓扑
            </button>
            <button
              type="button"
              onClick={() => {
                onCreate('demo');
                setOpen(false);
              }}
              className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-zinc-900 text-xs font-medium text-white transition-colors hover:bg-zinc-800 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              新建示例拓扑
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
