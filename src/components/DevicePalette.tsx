import type { DragEvent } from 'react';
import {
  Cable,
  HardDrive,
  PanelLeftClose,
  Plus,
  RadioTower,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { DEVICE_TEMPLATES, type DeviceTemplate } from '../data/templates';

interface DevicePaletteProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onQuickAdd: (template: DeviceTemplate) => void;
}

function getTemplateIcon(accent: DeviceTemplate['accent']) {
  switch (accent) {
    case 'optical':
      return <Sparkles className="h-3 w-3 text-sky-600" strokeWidth={1.9} />;
    case 'copper':
      return <Cable className="h-3 w-3 text-amber-600" strokeWidth={1.9} />;
    case 'bbu':
      return <RadioTower className="h-3 w-3 text-red-600" strokeWidth={1.9} />;
    case 'server':
      return <HardDrive className="h-3 w-3 text-slate-700" strokeWidth={1.9} />;
    default:
      return <Sliders className="h-3 w-3 text-zinc-600" strokeWidth={1.9} />;
  }
}

function getIconBoxClass(accent: DeviceTemplate['accent']) {
  switch (accent) {
    case 'optical':
      return 'border-sky-200 bg-sky-50';
    case 'copper':
      return 'border-amber-200 bg-amber-50';
    case 'bbu':
      return 'border-red-200 bg-red-50';
    case 'server':
      return 'border-slate-300 bg-slate-100';
    default:
      return 'border-[#dfddd6] bg-white';
  }
}

export function DevicePalette({
  collapsed,
  onToggleCollapse,
  onQuickAdd,
}: DevicePaletteProps) {
  const handleDragStart = (event: DragEvent<HTMLDivElement>, template: DeviceTemplate) => {
    event.dataTransfer.setData('application/transview-template', JSON.stringify(template));
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <aside
      className={`relative flex h-full shrink-0 flex-col bg-[#faf9f6] transition-all duration-200 ease-out overflow-hidden ${
        collapsed ? 'w-0 border-r-0' : 'w-40 border-r border-[#dfddd6]'
      }`}
    >
      <div className="flex h-7 w-40 items-center justify-between border-b border-[#dfddd6] px-2">
        <span className="text-[10px] font-semibold text-zinc-700">设备库</span>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="收起左侧设备库"
          className="flex h-5 w-5 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-[#eeede7] hover:text-zinc-900 cursor-pointer"
        >
          <PanelLeftClose className="h-3 w-3" strokeWidth={1.75} />
        </button>
      </div>

      <div className="w-40 flex-1 space-y-0.5 overflow-y-auto p-1">
        {DEVICE_TEMPLATES.map((tpl) => (
          <div
            key={tpl.id}
            draggable
            onDragStart={(e) => handleDragStart(e, tpl)}
            title={`${tpl.label} · ${tpl.description}（拖拽或点击 + 添加）`}
            className="group flex h-7 cursor-grab items-center gap-1.5 rounded px-1.5 transition-colors hover:bg-white hover:shadow-[0_1px_2px_rgba(24,24,27,0.05)] active:cursor-grabbing"
          >
            <div
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${getIconBoxClass(tpl.accent)}`}
            >
              {getTemplateIcon(tpl.accent)}
            </div>

            <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-zinc-800">
              {tpl.label}
            </span>

            <span className="shrink-0 font-mono-tech text-[9px] text-zinc-400">
              {tpl.openConfigOnAdd ? '自选' : `${tpl.defaultPortCount}口`}
            </span>

            <button
              type="button"
              onClick={() => onQuickAdd(tpl)}
              title={`点击添加 ${tpl.label}`}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-zinc-400 opacity-70 transition-all hover:bg-[#eeede7] hover:text-zinc-900 group-hover:opacity-100 cursor-pointer"
            >
              <Plus className="h-2.5 w-2.5" strokeWidth={2} />
            </button>
          </div>
        ))}
      </div>
    </aside>
  );
}
