import type { DevicePort } from '../types/topology';

export type BankMediaKind = 'copper' | 'optical' | 'mixed';

export interface PortBank {
  index: number;
  top: DevicePort[];
  bottom: DevicePort[];
  mediaKind: BankMediaKind;
}

/**
 * 按参考图 1U 交换机标准：每 12 口（2×6）组成一个金属屏蔽框端口组；
 * 自动识别该组是纯电口（RJ45）、纯光口（SFP+）还是光电混插。
 */
export function buildSwitchBanks(ports: DevicePort[]): PortBank[] {
  const topCount = Math.ceil(ports.length / 2);
  const topRow = ports.slice(0, topCount);
  const bottomRow = ports.slice(topCount);

  const chunkSize = 6;
  const bankCount = Math.ceil(topCount / chunkSize);
  const banks: PortBank[] = [];

  for (let i = 0; i < bankCount; i++) {
    const top = topRow.slice(i * chunkSize, i * chunkSize + chunkSize);
    const bottom = bottomRow.slice(i * chunkSize, i * chunkSize + chunkSize);
    const allInBank = [...top, ...bottom];
    const hasCopper = allInBank.some((p) => p.media === 'copper');
    const hasOptical = allInBank.some((p) => p.media !== 'copper');
    const mediaKind: BankMediaKind =
      hasCopper && hasOptical ? 'mixed' : hasOptical ? 'optical' : 'copper';

    banks.push({
      index: i,
      top,
      bottom,
      mediaKind,
    });
  }

  return banks;
}

/**
 * 克制的企业级网管状态指示色（翠绿 UP / 亮天蓝高速光口 UP / 暖琥珀插线中断 / 暗红故障）
 */
export function getPortLedColor(port: DevicePort, connected: boolean): string {
  switch (port.status) {
    case 'up':
      if (port.media !== 'copper' && /^(40g|100g|25g)/i.test(port.speed)) {
        return '#0ea5e9';
      }
      return '#10b981';
    case 'down':
      return connected ? '#d97706' : '#ef4444';
    case 'admin_down':
      return '#b91c1c';
    default:
      return '#334155';
  }
}

/**
 * 四层精细二维端口 SVG（高辨识度区分电口 RJ45 vs 光口 SFP+）：
 * - 电口（RJ45）：暖银金属护罩 + 明显阶梯形（倒 T）黑腔 + 清晰金黄色铜针；插线后显示深灰水晶头+金色卡扣
 * - 光口（SFP+）：冰蓝钢化光笼框 + 规整矩形 Tx/Rx 双工分腔 [□|□]；插模块后显示亮银光模块 + 蓝/白 LC 双工插头
 */
export function SwitchPortSvg({
  port,
  connected,
  highlighted,
  isTopRow = true,
}: {
  port: DevicePort;
  connected: boolean;
  highlighted: boolean;
  isTopRow?: boolean;
}) {
  const isOptical = port.media !== 'copper';
  const ledColor = getPortLedColor(port, connected);
  const isLit = port.status === 'up' || port.status === 'down' || port.status === 'admin_down';

  // 上排端口：LED 在上；下排端口：LED 在下
  const ledY = isTopRow ? 0.4 : 14.2;
  const socketY = isTopRow ? 3.2 : 1.0;

  return (
    <svg
      width="15"
      height="17"
      viewBox="0 0 15 17"
      fill="none"
      className="block shrink-0"
      aria-hidden="true"
    >
      {/* Layer 3: 锐利微矩形状态指示灯 */}
      <rect
        x="4.5"
        y={ledY}
        width="6"
        height="2"
        rx="0.6"
        fill={isLit ? ledColor : '#2b3340'}
      />
      {isLit && (
        <rect
          x="5.7"
          y={ledY + 0.5}
          width="3.6"
          height="0.7"
          rx="0.3"
          fill="#ffffff"
          fillOpacity="0.48"
        />
      )}

      {isOptical ? (
        /* ================= SFP+ 光口笼子（冷冰蓝矩形双工光腔） ================= */
        <g>
          {/* 光口专属冷银蓝金属笼框 */}
          <rect
            x="0.8"
            y={socketY}
            width="13.4"
            height="12"
            rx="1.2"
            fill="#0c1522"
            stroke={highlighted ? '#7dd3fc' : '#38bdf8'}
            strokeOpacity={highlighted ? 1 : 0.78}
            strokeWidth={highlighted ? 1.25 : 0.95}
          />
          {/* 左右 EMI 金属弹片高光（光口笼子特征） */}
          <line
            x1="1.5"
            y1={socketY + 2.2}
            x2="1.5"
            y2={socketY + 9.8}
            stroke="#bae6fd"
            strokeOpacity="0.55"
            strokeWidth="0.75"
          />
          <line
            x1="13.5"
            y1={socketY + 2.2}
            x2="13.5"
            y2={socketY + 9.8}
            stroke="#bae6fd"
            strokeOpacity="0.55"
            strokeWidth="0.75"
          />

          {connected ? (
            /* 已插 SFP+ 光模块 + 双工 LC 光纤插头 */
            <g>
              {/* 亮银拉丝 SFP+ 金属模块体 */}
              <rect
                x="2.1"
                y={socketY + 1.2}
                width="10.8"
                height="9.6"
                rx="0.9"
                fill="#a3b1c2"
                stroke="#e2e8f0"
                strokeWidth="0.55"
              />
              {/* 双工 LC 深黑槽 */}
              <rect x="2.9" y={socketY + 2.3} width="4" height="5.4" rx="0.5" fill="#0f172a" />
              <rect x="8.1" y={socketY + 2.3} width="4" height="5.4" rx="0.5" fill="#0f172a" />
              {/* 亮蓝 / 冰白 LC 光纤双工插芯 */}
              <rect
                x="3.5"
                y={socketY + 3.1}
                width="2.8"
                height="3.8"
                rx="0.4"
                fill={port.status === 'down' ? '#f59e0b' : '#0ea5e9'}
              />
              <rect
                x="8.7"
                y={socketY + 3.1}
                width="2.8"
                height="3.8"
                rx="0.4"
                fill={port.status === 'down' ? '#fde68a' : '#bae6fd'}
              />
              {/* 底部银白解锁拉环 */}
              <line
                x1="4.4"
                y1={socketY + 9.4}
                x2="10.6"
                y2={socketY + 9.4}
                stroke="#f8fafc"
                strokeWidth="1"
                strokeLinecap="round"
              />
            </g>
          ) : (
            /* 空置 SFP+ 光口：标志性 Tx / Rx 双工矩形分腔 [□|□] */
            <g>
              {/* 左腔 (Tx) */}
              <rect
                x="2.6"
                y={socketY + 2.2}
                width="4.2"
                height="7.6"
                rx="0.6"
                fill="#070d16"
                stroke="#38bdf8"
                strokeOpacity="0.45"
                strokeWidth="0.65"
              />
              {/* 右腔 (Rx) */}
              <rect
                x="8.2"
                y={socketY + 2.2}
                width="4.2"
                height="7.6"
                rx="0.6"
                fill="#070d16"
                stroke="#38bdf8"
                strokeOpacity="0.45"
                strokeWidth="0.65"
              />
              {/* 中间光学隔板微反光 */}
              <line
                x1="7.5"
                y1={socketY + 1.8}
                x2="7.5"
                y2={socketY + 10.2}
                stroke="#7dd3fc"
                strokeOpacity="0.55"
                strokeWidth="0.7"
              />
            </g>
          )}
        </g>
      ) : (
        /* ================= RJ45 网口 / 电口（暖银金属护罩 + 倒 T 阶梯孔 + 金黄铜针） ================= */
        <g>
          {/* 电口专属暖银锡金属护罩（底色更亮，清晰衬出内部黑色倒 T 孔洞） */}
          <rect
            x="0.8"
            y={socketY}
            width="13.4"
            height="12"
            rx="1.2"
            fill="#4b5563"
            stroke={highlighted ? '#fbbf24' : '#cbd5e1'}
            strokeOpacity={highlighted ? 1 : 0.85}
            strokeWidth={highlighted ? 1.25 : 0.9}
          />
          {/* 顶部暖金属倒角高光 */}
          <line
            x1="1.6"
            y1={socketY + 0.6}
            x2="13.4"
            y2={socketY + 0.6}
            stroke="#f1f5f9"
            strokeOpacity="0.45"
            strokeWidth="0.65"
          />

          {connected ? (
            /* 已插网线 RJ45 水晶头 + 琥珀金透明卡扣 */
            <g>
              {/* 黑色模压护套 */}
              <rect
                x="2.2"
                y={socketY + 1.4}
                width="10.6"
                height="9.2"
                rx="1"
                fill="#1e242d"
                stroke="#64748b"
                strokeWidth="0.65"
              />
              {/* 醒目的琥珀金水晶头弹性卡扣（一眼识别已插网线） */}
              <rect
                x="4.8"
                y={isTopRow ? socketY + 1.4 : socketY + 8.1}
                width="5.4"
                height="2.5"
                rx="0.5"
                fill="#eab308"
              />
              {/* 尾套防折纹 */}
              <line x1="4" y1={socketY + 5.6} x2="11" y2={socketY + 5.6} stroke="#94a3b8" strokeWidth="0.8" />
              <line x1="4.7" y1={socketY + 7.2} x2="10.3" y2={socketY + 7.2} stroke="#64748b" strokeWidth="0.75" />
            </g>
          ) : (
            /* 空置 RJ45：明显倒 T 阶梯接口 + 高对比金黄色 8 芯铜触点针 */
            <g>
              <path
                d={
                  isTopRow
                    ? `M4.8 ${socketY + 1.1}H10.2V${socketY + 3.1}H12.5V${socketY + 10.7}H2.5V${socketY + 3.1}H4.8V${socketY + 1.1}Z`
                    : `M2.5 ${socketY + 1.3}H12.5V${socketY + 8.9}H10.2V${socketY + 10.9}H4.8V${socketY + 8.9}H2.5V${socketY + 1.3}Z`
                }
                fill="#090c11"
                stroke="#1e293b"
                strokeWidth="0.6"
              />
              {/* 金黄色铜针排（远看即可辨认是 RJ45 电口） */}
              {[3.9, 5.3, 6.7, 8.1, 9.5, 10.9].map((px) => (
                <line
                  key={px}
                  x1={px}
                  y1={isTopRow ? socketY + 7.4 : socketY + 1.9}
                  x2={px}
                  y2={isTopRow ? socketY + 10.1 : socketY + 4.6}
                  stroke="#f5b942"
                  strokeWidth="0.85"
                  strokeLinecap="round"
                />
              ))}
            </g>
          )}
        </g>
      )}
    </svg>
  );
}

export type BbuSlotMode = 'both' | 'left' | 'right';

export interface BbuSlot {
  slotIndex: number;
  slotNumber: number;
  label: string;
  isActive: boolean;
  isEmpty: boolean;
  top: DevicePort[];
  bottom: DevicePort[];
  singleRow: boolean;
}

/**
 * 规范化 BBU 槽位配置：固定为华为主控 Slot 6（左）与 Slot 7（右），
 * 支持仅选 Slot 6、仅选 Slot 7、或双选（未选一端保留空槽假面板）。
 */
export function normalizeBbuSlotConfig(
  slotNumbers?: number[],
  slotMode?: BbuSlotMode
): { slots: [number, number]; mode: BbuSlotMode } {
  if (slotMode === 'left' || slotMode === 'right' || slotMode === 'both') {
    return { slots: [6, 7], mode: slotMode };
  }
  if (Array.isArray(slotNumbers) && slotNumbers.length === 1) {
    return {
      slots: [6, 7],
      mode: slotNumbers[0] === 7 ? 'right' : 'left',
    };
  }
  return {
    slots: [6, 7],
    mode: 'both',
  };
}

/**
 * 将基站 BBU 端口分配到固定双槽位 1U 机框（左槽 + 右槽）：
 * - both：左右两槽均插板；
 * - left：仅左槽有板，右槽保留为空槽位（假面板）；
 * - right：仅右槽有板，左槽保留为空槽位（假面板）。
 */
export function buildBbuSlots(
  ports: DevicePort[],
  slotNumbers?: number[],
  slotMode?: BbuSlotMode
): BbuSlot[] {
  const { slots: pair, mode } = normalizeBbuSlotConfig(slotNumbers, slotMode);

  const buildPopulatedSlot = (
    slotIndex: number,
    slotNumber: number,
    list: DevicePort[],
    isActive: boolean,
    exitTop: boolean
  ): BbuSlot => {
    const singleRow = list.length <= 6;
    if (singleRow) {
      return {
        slotIndex,
        slotNumber,
        label: `SLOT ${slotNumber}`,
        isActive,
        isEmpty: false,
        top: exitTop ? list : [],
        bottom: exitTop ? [] : list,
        singleRow: true,
      };
    }
    const mid = Math.ceil(list.length / 2);
    return {
      slotIndex,
      slotNumber,
      label: `SLOT ${slotNumber}`,
      isActive,
      isEmpty: false,
      top: list.slice(0, mid),
      bottom: list.slice(mid),
      singleRow: false,
    };
  };

  const buildEmptySlot = (slotIndex: number, slotNumber: number): BbuSlot => ({
    slotIndex,
    slotNumber,
    label: `SLOT ${slotNumber}`,
    isActive: false,
    isEmpty: true,
    top: [],
    bottom: [],
    singleRow: true,
  });

  if (mode === 'left') {
    return [
      buildPopulatedSlot(0, pair[0], ports, true, true),
      buildEmptySlot(1, pair[1]),
    ];
  }

  if (mode === 'right') {
    return [
      buildEmptySlot(0, pair[0]),
      buildPopulatedSlot(1, pair[1], ports, true, true),
    ];
  }

  const half = Math.ceil(ports.length / 2);
  const leftPorts = ports.slice(0, half);
  const rightPorts = ports.slice(half);

  return [
    buildPopulatedSlot(0, pair[0], leftPorts, true, true),
    rightPorts.length > 0
      ? buildPopulatedSlot(1, pair[1], rightPorts, false, false)
      : buildEmptySlot(1, pair[1]),
  ];
}

export interface ServerBays {
  /** 右侧 PCIe 网卡扩展区（上出线，混合介质时优先放光口） */
  pcieTopPorts: DevicePort[];
  /** 中下板载 LAN 网卡区（下出线，混合介质时优先放电口） */
  lanBottomPorts: DevicePort[];
  isMixed: boolean;
}

/**
 * 将 2U 服务器端口分配至「板载 LAN 区」与「右侧 PCIe 网卡扩展槽」：
 * - 光电混配时：电口归板载 LAN 区，光口归右侧 PCIe 槽；
 * - 纯光或纯电时：上下均匀分布，保持 2U 服务器对称工业造型。
 */
export function buildServerBays(ports: DevicePort[]): ServerBays {
  const opticalPorts = ports.filter((p) => p.media !== 'copper');
  const copperPorts = ports.filter((p) => p.media === 'copper');

  if (opticalPorts.length > 0 && copperPorts.length > 0) {
    return {
      pcieTopPorts: opticalPorts,
      lanBottomPorts: copperPorts,
      isMixed: true,
    };
  }

  const half = Math.ceil(ports.length / 2);
  return {
    pcieTopPorts: ports.slice(0, half),
    lanBottomPorts: ports.slice(half),
    isMixed: false,
  };
}

/**
 * 基站 BBU 单板拉手条 + 银色松不脱滚花螺钉（复刻参考图 UMPT 插板左右特征）
 */
export function BbuThumbscrewSvg({ side }: { side: 'left' | 'right' }) {
  return (
    <svg
      width="10"
      height="38"
      viewBox="0 0 10 38"
      fill="none"
      className="shrink-0"
      aria-hidden="true"
    >
      {/* 银色垂直拉手条立柱 */}
      <rect
        x={side === 'left' ? 1 : 2.5}
        y="2"
        width="6.5"
        height="34"
        rx="1.5"
        fill="#8c97a8"
        stroke="#cbd5e1"
        strokeWidth="0.6"
      />
      {/* 金属高光条 */}
      <line
        x1={side === 'left' ? 2.4 : 4}
        y1="3.5"
        x2={side === 'left' ? 2.4 : 4}
        y2="34.5"
        stroke="#f1f5f9"
        strokeOpacity="0.55"
        strokeWidth="0.8"
      />
      {/* 滚花松不脱螺钉 */}
      <circle
        cx={side === 'left' ? 4.3 : 5.7}
        cy="17"
        r="3.2"
        fill="#cbd5e1"
        stroke="#475569"
        strokeWidth="0.8"
      />
      <line
        x1={side === 'left' ? 2.8 : 4.2}
        y1="17"
        x2={side === 'left' ? 5.8 : 7.2}
        y2="17"
        stroke="#475569"
        strokeWidth="0.8"
      />
      <line
        x1={side === 'left' ? 4.3 : 5.7}
        y1="15.5"
        x2={side === 'left' ? 4.3 : 5.7}
        y2="18.5"
        stroke="#475569"
        strokeWidth="0.8"
      />
      {/* 底部金属扳手舌片 */}
      <rect
        x={side === 'left' ? 0.5 : 1.5}
        y="32.5"
        width="8"
        height="3.5"
        rx="1"
        fill="#dbe2ec"
        stroke="#64748b"
        strokeWidth="0.5"
      />
    </svg>
  );
}

/**
 * 2U 服务器银白拉丝机架挂耳
 */
export function SilverRackEarSvg({ side }: { side: 'left' | 'right' }) {
  const gradId = `silverEarGrad-${side}`;
  return (
    <div
      className={`pointer-events-none absolute top-1/2 -translate-y-1/2 ${
        side === 'left' ? '-left-[11px]' : '-right-[11px]'
      }`}
      aria-hidden="true"
    >
      <svg width="11" height="66" viewBox="0 0 11 66" fill="none">
        <path
          d={
            side === 'left'
              ? 'M11 1H2.5C1.4 1 0.5 1.9 0.5 3V63C0.5 64.1 1.4 65 2.5 65H11V1Z'
              : 'M0 1H8.5C9.6 1 10.5 1.9 10.5 3V63C10.5 64.1 9.6 65 8.5 65H0V1Z'
          }
          fill={`url(#${gradId})`}
          stroke="#8c96a6"
          strokeWidth="0.9"
        />
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e2e7ee" />
            <stop offset="50%" stopColor="#cbd3de" />
            <stop offset="100%" stopColor="#adb7c6" />
          </linearGradient>
        </defs>
        {[10, 26, 48].map((y) => (
          <rect
            key={y}
            x="3.3"
            y={y}
            width="4.4"
            height="7.5"
            rx="2.1"
            fill="#64748b"
            stroke="#f1f5f9"
            strokeWidth="0.6"
          />
        ))}
      </svg>
    </div>
  );
}

/**
 * 2U 服务器左侧双冗余热插拔电源风扇模块（复刻参考图 PSU 1 / PSU 2 风扇网罩 + 电源指示灯）
 */
export function ServerPsuStackSvg({ hasAlarm }: { hasAlarm: boolean }) {
  const renderPsu = (yOffset: number, ok: boolean) => (
    <g transform={`translate(0, ${yOffset})`} key={yOffset}>
      {/* 电源抽屉金属外壳 */}
      <rect
        x="0.5"
        y="0.5"
        width="34"
        height="27"
        rx="2"
        fill="#272e38"
        stroke="#64748b"
        strokeWidth="0.8"
      />
      {/* 圆形风扇散热网罩 */}
      <circle cx="13" cy="14" r="9.5" fill="#131820" stroke="#475569" strokeWidth="0.8" />
      <circle cx="13" cy="14" r="6" fill="none" stroke="#334155" strokeWidth="0.6" />
      <line x1="5" y1="14" x2="21" y2="14" stroke="#334155" strokeWidth="0.7" />
      <line x1="13" y1="6" x2="13" y2="22" stroke="#334155" strokeWidth="0.7" />
      <line x1="7.4" y1="8.4" x2="18.6" y2="19.6" stroke="#334155" strokeWidth="0.6" />
      <line x1="18.6" y1="8.4" x2="7.4" y2="19.6" stroke="#334155" strokeWidth="0.6" />
      <circle cx="13" cy="14" r="2.6" fill="#475569" />
      {/* 右侧 IEC 电源插座轮廓 */}
      <rect x="25" y="4.5" width="7" height="11" rx="1" fill="#0f141c" stroke="#475569" strokeWidth="0.6" />
      <rect x="26.8" y="6.8" width="1.1" height="3" fill="#64748b" />
      <rect x="29.1" y="6.8" width="1.1" height="3" fill="#64748b" />
      <rect x="27.9" y="10.8" width="1.2" height="2.4" fill="#64748b" />
      {/* 底部热插拔电源状态灯 */}
      <circle cx="28.5" cy="21.5" r="1.8" fill={ok ? '#10b981' : '#f59e0b'} />
    </g>
  );

  return (
    <svg
      width="35"
      height="58"
      viewBox="0 0 35 58"
      fill="none"
      className="shrink-0"
      aria-hidden="true"
    >
      {renderPsu(0, true)}
      {renderPsu(30, !hasAlarm)}
    </svg>
  );
}

/**
 * 参考图风格：深空灰拉丝金属 1U 机架挂耳（带上下圆角长条固定螺孔）
 */
export function DarkRackEarSvg({ side }: { side: 'left' | 'right' }) {
  const gradId = `rackEarGrad-${side}`;
  return (
    <div
      className={`pointer-events-none absolute top-1/2 -translate-y-1/2 ${
        side === 'left' ? '-left-[10px]' : '-right-[10px]'
      }`}
      aria-hidden="true"
    >
      <svg width="10" height="48" viewBox="0 0 10 48" fill="none">
        <path
          d={
            side === 'left'
              ? 'M10 1H2.4C1.3 1 0.5 1.8 0.5 2.9V45.1C0.5 46.2 1.3 47 2.4 47H10V1Z'
              : 'M0 1H7.6C8.7 1 9.5 1.8 9.5 2.9V45.1C9.5 46.2 8.7 47 7.6 47H0V1Z'
          }
          fill={`url(#${gradId})`}
          stroke="#434d5b"
          strokeWidth="0.9"
        />
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#353d49" />
            <stop offset="50%" stopColor="#262c36" />
            <stop offset="100%" stopColor="#1b2028" />
          </linearGradient>
        </defs>
        {/* 上下两个机架长圆安装孔 */}
        <rect
          x="3"
          y="7"
          width="4"
          height="8"
          rx="2"
          fill="#0f141c"
          stroke="#525e6f"
          strokeWidth="0.7"
        />
        <rect
          x="3"
          y="33"
          width="4"
          height="8"
          rx="2"
          fill="#0f141c"
          stroke="#525e6f"
          strokeWidth="0.7"
        />
      </svg>
    </div>
  );
}
