import { memo, useEffect, useMemo, useState } from 'react';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { Link2, Settings2, Terminal } from 'lucide-react';
import { useTopologyContext } from '../context/TopologyContext';
import {
  PORT_MEDIA_LABEL,
  PORT_STATUS_META,
  resolveEffectiveLayout,
  type DeviceNode as DeviceNodeType,
  type DevicePort,
} from '../types/topology';
import {
  BbuThumbscrewSvg,
  DarkRackEarSvg,
  ServerPsuStackSvg,
  SilverRackEarSvg,
  SwitchPortSvg,
  buildBbuSlots,
  buildServerBays,
  buildSwitchBanks,
  getPortLedColor,
} from './SwitchModels';

export const DeviceNode = memo(function DeviceNode({
  id,
  data,
  selected,
}: NodeProps<DeviceNodeType>) {
  const updateNodeInternals = useUpdateNodeInternals();
  const {
    edges,
    selectedEdgeId,
    selectedNodeId,
    selectedPortId,
    hoveredEdgeId,
    statusFilter,
    matchingNodeIds,
    portConnections,
    onSelectPort,
    onConfigureDevice,
    onOpenTerminal,
  } = useTopologyContext();

  const isDimmed = statusFilter !== 'all' && !matchingNodeIds.has(id);
  const [hoveredPortId, setHoveredPortId] = useState<string | null>(null);

  const effectiveLayout = resolveEffectiveLayout(data.ports.length, data.layoutMode);

  const isBbu = data.deviceType === 'BBU';
  const isServer = data.deviceType === 'SERVER';

  const portSignature = useMemo(
    () =>
      `${data.deviceType}:${effectiveLayout}:${data.bbuSlotMode ?? 'both'}:${(data.bbuSlots ?? []).join('-')}:${data.ports.map((p) => `${p.id}:${p.media}`).join(',')}`,
    [data.deviceType, effectiveLayout, data.bbuSlotMode, data.bbuSlots, data.ports]
  );

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, portSignature, updateNodeInternals]);

  const highlightedPortIds = useMemo(() => {
    const set = new Set<string>();
    const activeEdgeIds = [selectedEdgeId, hoveredEdgeId].filter(Boolean) as string[];
    for (const edgeId of activeEdgeIds) {
      const edge = edges.find((e) => e.id === edgeId);
      if (!edge) continue;
      if (edge.source === id && edge.sourceHandle) set.add(edge.sourceHandle);
      if (edge.target === id && edge.targetHandle) set.add(edge.targetHandle);
    }
    if (selectedNodeId === id && selectedPortId) {
      set.add(selectedPortId);
    }
    return set;
  }, [edges, id, selectedEdgeId, hoveredEdgeId, selectedNodeId, selectedPortId]);

  const hoveredPort = useMemo(
    () => (hoveredPortId ? data.ports.find((p) => p.id === hoveredPortId) ?? null : null),
    [hoveredPortId, data.ports]
  );

  const hasAnyDown = useMemo(
    () => data.ports.some((p) => p.status === 'down'),
    [data.ports]
  );

  // 左右分布（≤ 8 口）
  const halfIndex = Math.ceil(data.ports.length / 2);
  const leftPorts = data.ports.slice(0, halfIndex);
  const rightPorts = data.ports.slice(halfIndex);

  // 2×6 银钢屏蔽端口组（交换机/传输设备）
  const switchBanks = useMemo(() => buildSwitchBanks(data.ports), [data.ports]);

  // 基站 BBU 固定双槽位插板（单槽时未插板一端保留空槽假面板，不删除）
  const bbuSlots = useMemo(
    () => (isBbu ? buildBbuSlots(data.ports, data.bbuSlots, data.bbuSlotMode) : []),
    [isBbu, data.ports, data.bbuSlots, data.bbuSlotMode]
  );

  // 悬停端口所属 BBU 槽位号（用于浮卡展示 Slot 信息）
  const hoveredBbuSlotLabel = useMemo(() => {
    if (!isBbu || !hoveredPortId) return null;
    for (const s of bbuSlots) {
      if (s.top.some((p) => p.id === hoveredPortId) || s.bottom.some((p) => p.id === hoveredPortId)) {
        return s.label;
      }
    }
    return null;
  }, [isBbu, hoveredPortId, bbuSlots]);

  // 2U 服务器板载 LAN + PCIe 网卡扩展槽
  const serverBays = useMemo(
    () => (isServer ? buildServerBays(data.ports) : null),
    [isServer, data.ports]
  );

  // 4~8 口设备的整机介质特征（用于小机框左右端口笼配色与丝印）
  const sideMediaKind = useMemo(() => {
    const hasCopper = data.ports.some((p) => p.media === 'copper');
    const hasOptical = data.ports.some((p) => p.media !== 'copper');
    return hasCopper && hasOptical ? 'mixed' : hasOptical ? 'optical' : 'copper';
  }, [data.ports]);

  /**
   * 单个交互式端口：渲染参考图同款四层二维金属端口 SVG，Handle 精确贴靠机身外沿
   */
  const renderPortSlot = (
    port: DevicePort,
    position: Position,
    isTopRow = true
  ) => {
    const conn = portConnections.get(`${id}::${port.id}`);
    const isHighlighted = highlightedPortIds.has(port.id);
    const ledColor = getPortLedColor(port, Boolean(conn));

    const isHovered = hoveredPortId === port.id;
    const isOptical = port.media !== 'copper';
    const edgeDotColor = conn || isHighlighted ? ledColor : isOptical ? '#38bdf8' : '#f59e0b';

    const edgeDotPosStyle: React.CSSProperties =
      position === Position.Top
        ? { top: -3, left: '50%', transform: 'translateX(-50%)' }
        : position === Position.Bottom
        ? { bottom: -3, left: '50%', transform: 'translateX(-50%)' }
        : position === Position.Left
        ? { left: -3, top: '50%', transform: 'translateY(-50%)' }
        : { right: -3, top: '50%', transform: 'translateY(-50%)' };

    return (
      <div
        key={port.id}
        className="relative flex items-center justify-center rounded-[2px] transition-transform hover:scale-110"
        onMouseEnter={() => setHoveredPortId(port.id)}
        onMouseLeave={() => setHoveredPortId((prev) => (prev === port.id ? null : prev))}
      >
        <div className="pointer-events-none flex items-center justify-center">
          <SwitchPortSvg
            port={port}
            connected={Boolean(conn)}
            highlighted={isHighlighted || isHovered}
            isTopRow={isTopRow}
          />
        </div>

        {/* 外沿微指示圆点：已连线、高亮或悬停空口时清晰可见，提示从此拉出线缆 */}
        {(conn || isHighlighted || isHovered) && (
          <span
            className="pointer-events-none absolute z-20 rounded-full"
            style={{
              ...edgeDotPosStyle,
              width: isHighlighted || isHovered ? 7 : 5,
              height: isHighlighted || isHovered ? 7 : 5,
              background: edgeDotColor,
              border: '1.5px solid #0f141c',
              boxShadow: isHovered ? `0 0 0 2px ${isOptical ? 'rgba(56,189,248,0.35)' : 'rgba(245,158,11,0.35)'}` : undefined,
            }}
          />
        )}

        {/* 铺满整个端口本体的 Handle：直接按住任意端口拖拽即可拉出光纤/网线，点击可配置 */}
        <Handle
          type="source"
          id={port.id}
          position={position}
          onClick={(e) => {
            e.stopPropagation();
            onSelectPort(id, port.id);
          }}
          style={{
            position: 'absolute',
            inset: 0,
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: '100%',
            height: '100%',
            transform: 'none',
            borderRadius: 2,
            background: 'transparent',
            border: 'none',
            cursor: 'crosshair',
            zIndex: 15,
          }}
        />
      </div>
    );
  };

  return (
    <div
      onDoubleClick={() => onConfigureDevice(id)}
      className={`group relative flex flex-col items-center transition-opacity duration-200 ${
        isDimmed ? 'opacity-25' : 'opacity-100'
      }`}
    >
      {/* 精致小巧的居中设备名称 + 悬停终端与配置快捷按钮 */}
      <div className="relative z-20 mb-1 flex items-center justify-center">
        <span
          className={`whitespace-nowrap rounded px-1.5 py-0 text-[9.5px] leading-tight tracking-[0.02em] transition-colors ${
            selected
              ? 'bg-[#f3f2ed] font-semibold text-[#0f172a]'
              : 'bg-[#f3f2ed] font-medium text-[#475569]'
          }`}
        >
          {data.name}
        </span>

        <div className="nodrag absolute left-full ml-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
          {!isBbu && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTerminal(id);
              }}
              className="flex h-4 w-4 items-center justify-center rounded border border-[#d4d2ca] bg-[#faf9f6] text-zinc-600 hover:border-zinc-900 hover:bg-zinc-900 hover:text-white cursor-pointer"
              title="登录后台终端下发命令 (SSH / Telnet)"
            >
              <Terminal className="h-2.5 w-2.5" strokeWidth={2} />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onConfigureDevice(id);
            }}
            className="flex h-4 w-4 items-center justify-center rounded border border-[#d4d2ca] bg-[#faf9f6] text-zinc-500 hover:border-zinc-400 hover:bg-white hover:text-zinc-900 cursor-pointer"
            title={isBbu ? '配置 BBU 槽位、端口数与光/电口（或双击设备）' : '配置设备名称、端口数与实机凭据（或双击设备）'}
          >
            <Settings2 className="h-2.5 w-2.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* 按设备类型渲染专属二维工业机身：基站 BBU / 2U 服务器 / 传输交换机 */}
      {isBbu ? (
        /* ================= 基站 BBU：1U 深钛灰双槽水平插框 + 标志红条 + 银色拉手条 ================= */
        <div className="relative">
          <DarkRackEarSvg side="left" />
          <DarkRackEarSvg side="right" />

          <div
            className={`relative z-10 overflow-hidden rounded-[4px] border bg-[#1d2229] transition-shadow ${
              selected
                ? 'border-red-500 chassis-bbu2d-selected'
                : 'border-[#3d4450] chassis-bbu2d hover:border-[#586274]'
            }`}
          >
            {/* 顶部标志性通信基站红色装饰条（复刻参考图 Huawei BBU 红线特征） */}
            <div
              className="pointer-events-none h-[2.5px] w-full bg-gradient-to-r from-[#b91c1c] via-[#ef4444] to-[#b91c1c]"
              aria-hidden="true"
            />

            <div className="flex items-stretch gap-1.5 px-1.5 py-1.5">
              {bbuSlots.map((slot) => {
                if (slot.isEmpty) {
                  /* 单槽模式下的空槽假面板（保留物理槽位框与拉手条，不删掉另一端） */
                  return (
                    <div
                      key={slot.slotIndex}
                      className="flex min-w-[116px] flex-1 items-center justify-between gap-1.5 rounded-[3px] border border-dashed border-[#3a424f] bg-[#14181f]/85 px-1 py-1"
                    >
                      <BbuThumbscrewSvg side="left" />

                      <div className="flex flex-1 flex-col items-center justify-center gap-1 px-1 py-0.5">
                        <div className="flex w-full items-center justify-between gap-2 leading-none">
                          <span className="font-mono-tech text-[7px] font-medium tracking-wider text-slate-500">
                            BBU · {slot.label}
                          </span>
                          <span className="font-mono-tech text-[6.5px] text-slate-600">
                            EMPTY
                          </span>
                        </div>
                        {/* 金属防尘假面板压纹槽 */}
                        <div className="flex h-[25px] w-full flex-col items-center justify-center gap-[3px] rounded-[2px] border border-slate-700/60 bg-[#181d26] px-2">
                          <span className="h-[1px] w-full bg-slate-700/60" />
                          <span className="font-mono-tech text-[7px] tracking-widest text-slate-500">
                            空槽位
                          </span>
                          <span className="h-[1px] w-full bg-slate-700/60" />
                        </div>
                      </div>

                      <BbuThumbscrewSvg side="right" />
                    </div>
                  );
                }

                const slotPorts = [...slot.top, ...slot.bottom];
                const slotHasDown = slotPorts.some((p) => p.status === 'down');
                return (
                  <div
                    key={slot.slotIndex}
                    className="flex items-center gap-1.5 rounded-[3px] border border-[#3a424f] bg-[#14181f] px-1 py-1"
                  >
                    <BbuThumbscrewSvg side="left" />

                    <div className="flex flex-col gap-1">
                      {/* 单板顶部极细铭牌条（BBU · SLOT XX） */}
                      <div
                        className="flex items-center justify-between gap-2 px-0.5 leading-none"
                        aria-hidden="true"
                      >
                        <span className="font-mono-tech text-[7px] font-semibold tracking-wider text-slate-300">
                          BBU · {slot.label}
                        </span>
                        <span
                          className={`font-mono-tech text-[6.5px] ${
                            slot.isActive ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        >
                          {slot.isActive ? 'ACT' : 'STBY'}
                        </span>
                      </div>

                      {/* 仅保留光口和网口（支持单排或高密双排） */}
                      <div className="flex flex-col gap-1 rounded-[2px] border border-slate-700/80 bg-[#0d1117] px-1.5 py-1">
                        {slot.top.length > 0 && (
                          <div className="flex items-center gap-[3px]">
                            {slot.top.map((port) => renderPortSlot(port, Position.Top, true))}
                          </div>
                        )}
                        {slot.bottom.length > 0 && (
                          <div className="flex items-center gap-[3px]">
                            {slot.bottom.map((port) =>
                              renderPortSlot(port, Position.Bottom, !slot.singleRow ? false : true)
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 右侧 RUN / ALM / ACT 三灯柱 */}
                    <div
                      className="flex flex-col items-center justify-center gap-1 px-0.5"
                      aria-hidden="true"
                    >
                      <span className="h-[3px] w-[3px] rounded-full bg-emerald-400" title="RUN" />
                      <span
                        className={`h-[3px] w-[3px] rounded-full ${
                          slotHasDown ? 'bg-red-500' : 'bg-slate-600'
                        }`}
                        title="ALM"
                      />
                      <span
                        className={`h-[3px] w-[3px] rounded-full ${
                          slot.isActive ? 'bg-emerald-400' : 'bg-amber-400/70'
                        }`}
                        title="ACT"
                      />
                    </div>

                    <BbuThumbscrewSvg side="right" />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : isServer && serverBays ? (
        /* ================= 企业级服务器：2U 银白拉丝机架机身 + 双热插拔电源 + 散热网孔 + 板载网口 + PCIe 扩展槽 ================= */
        <div className="relative">
          <SilverRackEarSvg side="left" />
          <SilverRackEarSvg side="right" />

          <div
            className={`relative z-10 rounded-[4px] border bg-[#d2d8e2] transition-shadow ${
              selected
                ? 'border-sky-600 chassis-server2d-selected'
                : 'border-[#8f9bad] chassis-server2d hover:border-[#64748b]'
            }`}
          >
            {/* 顶部 2px 金属拉丝亮边 */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px] rounded-t-[3px] bg-gradient-to-r from-white/50 via-white/90 to-white/50"
              aria-hidden="true"
            />

            <div className="flex items-stretch gap-2 px-2 py-1.5">
              {/* 左侧：2U 双冗余热插拔电源风扇模块 */}
              <div className="flex flex-col items-center justify-center border-r border-slate-400/70 pr-2">
                <ServerPsuStackSvg hasAlarm={hasAnyDown} />
              </div>

              {/* 中间区：上方散热网孔 + 下方板载网口区（LAN） */}
              <div className="flex flex-col justify-between gap-1.5">
                {/* 精密冲压散热网孔条 */}
                <div
                  className="flex h-[18px] min-w-[76px] items-center justify-between gap-1 rounded-[2px] border border-slate-500/50 bg-[#2c3440]/85 px-1.5"
                  aria-hidden="true"
                >
                  <div
                    className="h-[10px] flex-1 opacity-80"
                    style={{
                      backgroundImage:
                        'radial-gradient(#0f141c 1.2px, transparent 1.2px)',
                      backgroundSize: '4px 4px',
                    }}
                  />
                  <span className="font-mono-tech text-[6.5px] font-semibold tracking-wider text-slate-300">
                    2U
                  </span>
                </div>

                {/* 下方板载端口槽（混合时放 RJ45 网口，支持多口换行） */}
                {serverBays.lanBottomPorts.length > 0 && (
                  <div className="flex flex-col items-start gap-[2px]">
                    <span className="font-mono-tech text-[6.5px] font-semibold tracking-wider text-slate-700">
                      {serverBays.lanBottomPorts.every((p) => p.media === 'copper')
                        ? 'LAN · RJ45 网口'
                        : serverBays.lanBottomPorts.every((p) => p.media !== 'copper')
                        ? 'LAN · SFP+ 光口'
                        : 'LAN · 端口区'}
                    </span>
                    <div className="flex max-w-[230px] flex-wrap items-center gap-[3px] rounded-[3px] border border-slate-500 bg-[#151b24] px-1.5 py-1 shadow-inner">
                      {serverBays.lanBottomPorts.map((port) =>
                        renderPortSlot(port, Position.Bottom, false)
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 右侧：PCIe 网卡扩展槽区（混合时放 SFP+/QSFP 光口，独立金属挡板视觉） */}
              {serverBays.pcieTopPorts.length > 0 && (
                <div className="flex flex-col justify-between gap-1 border-l border-slate-400/75 pl-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tech text-[6.5px] font-semibold tracking-wider text-slate-700">
                      {serverBays.pcieTopPorts.every((p) => p.media !== 'copper')
                        ? 'PCIe · SFP+ 光口'
                        : serverBays.pcieTopPorts.every((p) => p.media === 'copper')
                        ? 'PCIe · RJ45 网口'
                        : 'PCIe · 扩展网卡'}
                    </span>
                    <span className="h-[3px] w-[3px] rounded-full bg-sky-500" aria-hidden="true" />
                  </div>

                  {/* PCIe 槽位金属护板框 */}
                  <div className="flex max-w-[230px] flex-wrap items-center gap-[3px] rounded-[3px] border border-slate-500 bg-[#111926] px-1.5 py-1 shadow-inner">
                    {serverBays.pcieTopPorts.map((port) =>
                      renderPortSlot(port, Position.Top, true)
                    )}
                  </div>

                  {/* 下方 PCIe 挡板微散热条 */}
                  <div
                    className="flex h-[8px] items-center justify-between rounded-[2px] border border-slate-400/80 bg-[#b8c2cf] px-1.5"
                    aria-hidden="true"
                  >
                    <div
                      className="h-[4px] flex-1 opacity-65"
                      style={{
                        backgroundImage:
                          'radial-gradient(#334155 1px, transparent 1px)',
                        backgroundSize: '4px 4px',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ================= 交换机 / 传输设备：深石墨阳极氧化 1U 金属机身 + 银钢屏蔽框端口组 ================= */
        <div className="relative">
          {/* 24/48 口机框左右深色拉丝机架挂耳 */}
          {effectiveLayout === 'panel' && (
            <>
              <DarkRackEarSvg side="left" />
              <DarkRackEarSvg side="right" />
            </>
          )}

          <div
            className={`relative z-10 rounded-[4px] border bg-[#20262f] transition-shadow ${
              selected
                ? 'border-[#38bdf8] chassis-switch2d-selected'
                : 'border-[#3d4654] chassis-switch2d hover:border-[#556175]'
            }`}
          >
            {/* 顶部 2px 金属倒角反光边（赋予 2D 机身真实金属厚度质感） */}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px] rounded-t-[3px] bg-gradient-to-r from-white/10 via-white/25 to-white/10"
              aria-hidden="true"
            />

            {effectiveLayout === 'side' ? (
              /* 4~8 口紧凑深金属机身 + 左右屏蔽端口笼（光口冷蓝框 / 电口暖银框） */
              <div className="flex min-w-[114px] items-center justify-between gap-3 px-2 py-2">
                <div
                  className={`flex flex-col items-center gap-1 rounded-[3px] px-1 py-1 ${
                    sideMediaKind === 'optical'
                      ? 'switch-shield-bank-optical border border-sky-400/50 bg-[#0d1624]'
                      : 'switch-shield-bank border border-[#8a95a5] bg-[#121720]'
                  }`}
                >
                  {leftPorts.map((p) => renderPortSlot(p, Position.Left, true))}
                </div>

                {/* 机身中央光/电介质丝印 */}
                <div className="flex flex-col items-center justify-center px-0.5" aria-hidden="true">
                  <span
                    className={`font-mono-tech text-[7px] font-semibold leading-none tracking-wider ${
                      sideMediaKind === 'optical'
                        ? 'text-sky-400/90'
                        : sideMediaKind === 'copper'
                        ? 'text-amber-300/90'
                        : 'text-slate-400'
                    }`}
                  >
                    {sideMediaKind === 'optical' ? 'SFP+' : sideMediaKind === 'copper' ? 'RJ45' : 'MIX'}
                  </span>
                </div>

                <div
                  className={`flex flex-col items-center gap-1 rounded-[3px] px-1 py-1 ${
                    sideMediaKind === 'optical'
                      ? 'switch-shield-bank-optical border border-sky-400/50 bg-[#0d1624]'
                      : 'switch-shield-bank border border-[#8a95a5] bg-[#121720]'
                  }`}
                >
                  {rightPorts.map((p) => renderPortSlot(p, Position.Right, true))}
                </div>
              </div>
            ) : (
              /* 24 / 48 口参考图同款 1U 交换机前面板：2×6 屏蔽框端口组 */
              <div className="flex items-center px-2.5 py-2">
                {/* 每 12 口（2×6）一组：电口组暖银框 + RJ45 丝印，光口组冷蓝框 + SFP+ 丝印 */}
                <div className="flex items-center gap-2">
                  {switchBanks.map((bank, idx) => {
                    const showCenterSeam =
                      switchBanks.length >= 4 && idx === Math.floor(switchBanks.length / 2);
                    const isOpticalBank = bank.mediaKind === 'optical';
                    const isCopperBank = bank.mediaKind === 'copper';

                    return (
                      <div key={bank.index} className="flex items-center gap-2">
                        {showCenterSeam && (
                          <span
                            className="h-9 w-[1px] bg-slate-600/50"
                            aria-hidden="true"
                          />
                        )}
                        <div className="flex flex-col items-center gap-[3px]">
                          <div
                            className={`flex flex-col items-center gap-1 rounded-[3px] px-1.5 py-1 ${
                              isOpticalBank
                                ? 'switch-shield-bank-optical border border-sky-400/50 bg-[#0d1624]'
                                : 'switch-shield-bank border border-[#8a95a5] bg-[#121720]'
                            }`}
                          >
                            <div className="flex items-center gap-[3px]">
                              {bank.top.map((port) => renderPortSlot(port, Position.Top, true))}
                            </div>
                            {bank.bottom.length > 0 && (
                              <div className="flex items-center gap-[3px]">
                                {bank.bottom.map((port) => renderPortSlot(port, Position.Bottom, false))}
                              </div>
                            )}
                          </div>
                          {/* 机身面板微丝印（不标端口号，仅区分电口 RJ45 / 光口 SFP+） */}
                          <div
                            className="pointer-events-none flex items-center gap-1 leading-none"
                            aria-hidden="true"
                          >
                            <span
                              className={`h-[3px] w-[3px] rounded-full ${
                                isOpticalBank
                                  ? 'bg-sky-400'
                                  : isCopperBank
                                  ? 'bg-amber-400'
                                  : 'bg-slate-400'
                              }`}
                            />
                            <span
                              className={`font-mono-tech text-[7px] font-medium tracking-[0.06em] ${
                                isOpticalBank
                                  ? 'text-sky-300/85'
                                  : isCopperBank
                                  ? 'text-amber-200/80'
                                  : 'text-slate-400'
                              }`}
                            >
                              {isOpticalBank ? 'SFP+ 光口' : isCopperBank ? 'RJ45 电口' : '电/光混插'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 悬停端口时在机身下方弹出参考图风格暗色详情卡（明确标注光口/电口 + 物理插拔态 + 光功率） */}
      {hoveredPort && (
        <div className="pointer-events-none absolute top-full left-1/2 z-50 mt-2 w-max max-w-[300px] -translate-x-1/2 rounded-md border border-[#2a3649] bg-[#131924] px-2.5 py-1.5 text-[10.5px] text-slate-100 shadow-xl">
          <div className="flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${PORT_STATUS_META[hoveredPort.status].dotClass}`} />
            <span className="font-mono-tech font-semibold text-white">{hoveredPort.name}</span>
            {hoveredBbuSlotLabel && (
              <span className="rounded border border-red-400/40 bg-red-500/15 px-1 py-[1px] font-mono-tech text-[9px] font-medium leading-none text-red-300">
                {hoveredBbuSlotLabel}
              </span>
            )}
            <span
              className={`rounded border px-1 py-[1px] text-[9px] font-medium leading-none ${
                hoveredPort.media === 'copper'
                  ? 'border-amber-400/35 bg-amber-500/15 text-amber-300'
                  : 'border-sky-400/35 bg-sky-500/15 text-sky-300'
              }`}
            >
              {hoveredPort.media === 'copper' ? '电口 RJ45' : '光口 SFP+'}
            </span>
            <span className="text-[10px] text-slate-400">{hoveredPort.speed}</span>
            <span className="text-[10px] text-slate-200">
              {PORT_STATUS_META[hoveredPort.status].shortLabel}
            </span>
          </div>
          {(() => {
            const conn = portConnections.get(`${id}::${hoveredPort.id}`);
            const plugLabel = conn
              ? hoveredPort.media === 'copper'
                ? '网线已插入'
                : '光模块已插入'
              : hoveredPort.media === 'copper'
              ? '空置电口'
              : `空置${PORT_MEDIA_LABEL[hoveredPort.media].split(' ')[0]}`;
            return (
              <div className="mt-1 space-y-0.5 border-t border-[#222d3e] pt-1 text-[10px] text-slate-300">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">{plugLabel}</span>
                  {hoveredPort.rxPower && (
                    <span className="font-mono-tech text-sky-300">
                      Rx {hoveredPort.rxPower}
                    </span>
                  )}
                </div>
                {conn ? (
                  <div className="flex items-center gap-1 text-slate-200">
                    <Link2 className="h-3 w-3 shrink-0 text-slate-400" />
                    <span className="truncate">
                      {conn.peerDeviceName} · {conn.peerPortName}
                    </span>
                  </div>
                ) : (
                  <div className="text-[9.5px] text-slate-400">
                    按住端口拖拽到另一端口即可连线
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
});
