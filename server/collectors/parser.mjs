/**
 * 传输/数通设备接口名称规范化与多厂商 CLI 输出解析器
 * 支持：华为 (VRP)、华三 (Comware)、中兴 (ZXR10/ZXMP)、思科 (IOS)、烽火及通用表格输出
 * 覆盖：接口状态与速率、光模块 (display transceiver)、链路类型与 VLAN (display port vlan / switchport)
 */

export function normalizePortName(raw) {
  if (!raw) return '';
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/^hundredgige|^hundredgigabitethernet/i, '100ge')
    .replace(/^fortygige|^fortygigabitethernet/i, '40ge')
    .replace(/^twentyfivegige|^25ge/i, '25ge')
    .replace(/^ten-?gigabitethernet|^xgigabitethernet|^tengige|^10ge/i, 'xge')
    .replace(/^gigabitethernet|^gei[_-]?/i, 'ge')
    .replace(/^fastethernet/i, 'fe')
    .replace(/^ethernet/i, 'eth')
    .replace(/\s+/g, '');
}

/**
 * 提取接口槽位/端口号数字元组，如 "GE0/1/15" -> "0/1/15", "Eth1/0/19" -> "1/0/19"
 */
export function extractPortTuple(raw) {
  if (!raw) return '';
  const match = String(raw).match(/(\d+(?:[\/:-]\d+)+)$/);
  if (match) return match[1].replace(/[:-]/g, '/');
  const tailNum = String(raw).match(/(\d+)$/);
  return tailNum ? tailNum[1] : '';
}

/**
 * 将 Mbps 数值规范化为标准速率标签（如 100 -> 100M, 1000 -> 1G, 10000 -> 10G）
 */
export function formatSpeedFromMbps(mbps) {
  const n = Number(mbps);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 100000) return '100G';
  if (n >= 40000) return '40G';
  if (n >= 25000) return '25G';
  if (n >= 10000) return '10G';
  if (n >= 2500) return '2.5G';
  if (n >= 1000) return '1G';
  if (n >= 100) return '100M';
  return '100M';
}

/**
 * 从命令行单行文本中提取真实端口速率（如 1000M(a), 10G(a), 25G, 100M, a-1000, 10000）
 */
export function extractSpeedFromLine(line) {
  const text = String(line || '');
  const gMatch = text.match(/\b(100|40|25|10|2\.5|1)\s*g(?:bps|b)?(?:\([a-z]+\))?\b/i);
  if (gMatch) {
    const val = gMatch[1];
    return `${val}G`;
  }
  const mMatch = text.match(/\b(?:a-)?(100000|40000|25000|10000|2500|1000|100)\s*m?(?:\([a-z]+\))?\b/i);
  if (mMatch) {
    return formatSpeedFromMbps(Number(mMatch[1]));
  }
  if (/\bauto\b/i.test(text)) return 'auto';
  return '';
}

/**
 * 将厂商命令行状态文本映射为统一端口状态
 */
export function mapRawStatus(phyRaw, protoRaw) {
  const phy = String(phyRaw || '').trim().toLowerCase();
  const proto = String(protoRaw || '').trim().toLowerCase();

  if (phy.includes('adm') || phy.startsWith('*down') || phy.includes('administratively')) {
    return 'admin_down';
  }
  if (phy === 'up' || phy === 'active' || phy === 'connected') {
    if (proto === 'down') return 'down';
    return 'up';
  }
  if (phy === 'down' || phy === 'notconnect' || phy === 'err-disabled' || phy === 'los') {
    return 'down';
  }
  return 'unknown';
}

/**
 * 精准判断接口物理介质（光口 single_mode/multi_mode/wavelength vs 电口 copper）
 * 优先级：光模块实采信息 > SNMP ifType/描述 > 真实速率 > 接口命名特征
 */
export function inferPortMedia(rawName, options = {}) {
  if (options.transceiverMedia) return options.transceiverMedia;

  const descr = String(options.ifDescr || rawName || '').toLowerCase();
  const ifType = Number(options.ifType || 0);
  const speedMbps = Number(options.speedMbps || 0);

  // 1. 描述中明确带铜/电口或光/模块关键词
  if (/base-?t\b|copper|rj45|1000base_t|10gbase_t/i.test(descr)) {
    return 'copper';
  }
  if (/dwdm|cwdm|wdm|ch-\d+/i.test(descr)) {
    return 'wavelength';
  }
  if (/multi[-_ ]?mode|1000base[-_ ]?sx|10gbase[-_ ]?sr|25gbase[-_ ]?sr|\bmm\b/i.test(descr)) {
    return 'multi_mode';
  }
  if (/sfp|qsfp|xfp|fiber|fibre|optical|single[-_ ]?mode|10gbase[-_ ]?lr|1000base[-_ ]?lx/i.test(descr)) {
    return 'single_mode';
  }

  // 2. SNMP ifType 明确光口类型（62/69 FastEtherFX, 56 FibreChannel, 39 SONET, 195/196 OTN）
  if ([39, 56, 62, 69, 195, 196].includes(ifType)) {
    return 'single_mode';
  }

  // 3. 明确高速接口（>=10G）默认光口
  if (speedMbps >= 10000) {
    return 'single_mode';
  }

  // 4. 按接口名前缀兜底判断
  const name = String(rawName || '').trim().toLowerCase();
  if (/^(xge|xgigabit|ten-?gigabit|10ge|25ge|40ge|100ge|hundred|forty|twentyfive|pos|stm|otn|1\/1\/)/i.test(name)) {
    return 'single_mode';
  }
  if (/^ch[-_]/i.test(name)) {
    return 'wavelength';
  }
  if (/^(eth|ethernet|fe|fastethernet)/i.test(name)) {
    return 'copper';
  }

  // 如果已执行过光模块采集（hasTransceiverScan=true），但该 GE 口未出现在光模块表中，说明是板载电口
  if (options.hasTransceiverScan && /^(ge|gigabit|gi)/i.test(name)) {
    return 'copper';
  }

  return 'single_mode';
}

/**
 * 解析常见传输/交换机命令行输出（display interface brief / show interface brief）
 * 返回 [{ rawName, status, speed? }]
 */
export function parseCliInterfaces(cliOutput) {
  const results = [];
  if (!cliOutput || typeof cliOutput !== 'string') return results;

  const lines = cliOutput.replace(/\r/g, '\n').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (
      /^[-=*_]{3,}/.test(line) ||
      /^(interface|port|phy|protocol|name|inuti|oututi|display|show|screen-length|terminal|total|note)/i.test(line) ||
      /^[<\[]/.test(line)
    ) {
      continue;
    }

    // 过滤常见虚拟回环/管理口
    if (/^(null0|loopback|lo\b|inloopback|meth|vlanif|eth-trunk)/i.test(line)) {
      continue;
    }

    // 模式 1：Huawei / H3C "display interface brief"
    // 例: GE0/0/1   up   up   1000M(a)  full  ...
    // 例: Eth1/0/19 *down down 0%  0%
    const huaweiMatch = line.match(
      /^([A-Za-z0-9_./:-]+)\s+(\*?up|\*?down|adm(?:in)?(?:\s+down)?|up\(s\)|down\(s\))\s+(up|down|--|adm(?:in)?)\b(.*)$/i
    );
    if (huaweiMatch) {
      const [, rawName, phy, proto, rest] = huaweiMatch;
      if (/\d/.test(rawName)) {
        const speed = extractSpeedFromLine(rest);
        results.push({
          rawName,
          status: mapRawStatus(phy, proto),
          ...(speed ? { speed } : {}),
        });
        continue;
      }
    }

    // 模式 2：Cisco / ZTE / H3C "show interface status" / "show ip interface brief"
    // 例: GigabitEthernet0/1  unassigned  YES  unset  up  up
    // 例: gei_1/1  1000M  full  up  up
    const genericMatch = line.match(
      /^([A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)\s+(.*)\b(administratively\s+down|adm(?:in)?\s*down|\*down|up|down|connected|notconnect)\b(?:\s+(up|down))?(.*)$/i
    );
    if (genericMatch) {
      const [, rawName, mid, phy, proto, tail] = genericMatch;
      const speed = extractSpeedFromLine(`${mid} ${tail}`);
      results.push({
        rawName,
        status: mapRawStatus(phy, proto),
        ...(speed ? { speed } : {}),
      });
    }
  }

  return results;
}

/**
 * 解析光模块信息（华为 display transceiver / display transceiver brief / 思科 show interfaces transceiver）
 * 返回 [{ rawName, media, speed?, rxPower?, txPower? }]
 */
export function parseTransceiverCli(cliOutput) {
  const results = [];
  if (!cliOutput || typeof cliOutput !== 'string') return results;

  const classifyType = (typeText) => {
    const t = String(typeText || '').toLowerCase();
    if (/base[-_ ]?t\b|copper|rj45/i.test(t)) return 'copper';
    if (/dwdm|cwdm|wdm/i.test(t)) return 'wavelength';
    if (/multi[-_ ]?mode|base[-_ ]?sx|base[-_ ]?sr|\bmm\b|50um|62\.5um/i.test(t)) return 'multi_mode';
    return 'single_mode';
  };

  const lines = cliOutput.replace(/\r/g, '\n').split('\n');
  let current = null;

  const flushCurrent = () => {
    if (current && current.rawName) {
      results.push(current);
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. 块状格式头（华为/华三：XGigabitEthernet0/0/1 transceiver information:）
    const blockHeader = line.match(
      /^([A-Za-z][A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)\s+transceiver\s+information/i
    );
    if (blockHeader) {
      flushCurrent();
      current = {
        rawName: blockHeader[1],
        media: 'single_mode',
      };
      continue;
    }

    if (current) {
      if (/^(?:transceiver\s+type|type)\s*[:：]\s*(.+)$/i.test(line)) {
        const typeVal = line.replace(/^(?:transceiver\s+type|type)\s*[:：]\s*/i, '').trim();
        current.media = classifyType(typeVal);
        const sp = extractSpeedFromLine(typeVal);
        if (sp) current.speed = sp;
        continue;
      }
      if (/transfer\s+distance|fiber\s+type/i.test(line)) {
        if (/50um|62\.5um|multi/i.test(line)) current.media = 'multi_mode';
        continue;
      }
      if (/rx\s*power/i.test(line)) {
        const m = line.match(/(-?\d+(?:\.\d+)?)\s*(?:dbm)?/i);
        if (m) current.rxPower = `${m[1]} dBm`;
        continue;
      }
      if (/tx\s*power/i.test(line)) {
        const m = line.match(/(-?\d+(?:\.\d+)?)\s*(?:dbm)?/i);
        if (m) current.txPower = `${m[1]} dBm`;
        continue;
      }
      if (/^[<\[]/.test(line)) {
        flushCurrent();
        continue;
      }
    }

    // 2. 表格格式（display transceiver brief / diagnosis / show interfaces transceiver）
    // 例: XGE0/0/1   Normal   10GBASE-LR-SFP+   -8.42   -2.15
    // 例: GE0/0/24   -        1000BASE-SX-SFP   -5.10   -4.20
    if (
      /^[-=*_]{3,}/.test(line) ||
      /^(port|interface|status|type|display|show|rx|tx|temp|volt)/i.test(line) ||
      /^[<\[]/.test(line)
    ) {
      continue;
    }

    const tableMatch = line.match(
      /^([A-Za-z][A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)\s+.*?(100g|40g|25g|10g|1000|100|sfp\+?|qsfp\d*|xfp|base[-_ ]?[a-z0-9]+|dwdm|cwdm|copper|optical)([^\n]*)$/i
    );
    if (tableMatch) {
      const rawName = tableMatch[1];
      const descPart = `${tableMatch[2]}${tableMatch[3]}`;
      if (/absent|not\s+present|offline/i.test(line)) continue;
      const media = classifyType(descPart);
      const speed = extractSpeedFromLine(descPart);
      const dbmNums = [...descPart.matchAll(/(?:^|\s)(-\d+\.\d+)(?=\s|$)/g)].map((m) => m[1]);
      results.push({
        rawName,
        media,
        ...(speed ? { speed } : {}),
        ...(dbmNums[0] ? { rxPower: `${dbmNums[0]} dBm` } : {}),
        ...(dbmNums[1] ? { txPower: `${dbmNums[1]} dBm` } : {}),
      });
    }
  }
  flushCurrent();

  return results;
}

/**
 * 解析端口链路类型（access / trunk / hybrid）与 VLAN 配置
 * 支持：华为/华三 `display port vlan`、思科 `show interfaces switchport`
 * 返回 [{ rawName, linkType, pvid?, allowedVlans? }]
 */
export function parsePortVlanCli(cliOutput) {
  const results = [];
  if (!cliOutput || typeof cliOutput !== 'string') return results;

  const lines = cliOutput.replace(/\r/g, '\n').split('\n');
  let ciscoCurrent = null;

  const flushCisco = () => {
    if (ciscoCurrent && ciscoCurrent.rawName && ciscoCurrent.linkType) {
      results.push(ciscoCurrent);
    }
    ciscoCurrent = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. 思科 "show interfaces switchport" 块格式
    const ciscoName = line.match(/^Name:\s*([A-Za-z0-9_./:-]+)$/i);
    if (ciscoName) {
      flushCisco();
      ciscoCurrent = { rawName: ciscoName[1] };
      continue;
    }
    if (ciscoCurrent) {
      const modeMatch = line.match(/(?:Operational|Administrative)\s+Mode:\s*(.+)$/i);
      if (modeMatch) {
        const m = modeMatch[1].toLowerCase();
        if (m.includes('trunk')) ciscoCurrent.linkType = 'trunk';
        else if (m.includes('access')) ciscoCurrent.linkType = 'access';
        continue;
      }
      const accVlan = line.match(/Access\s+Mode\s+VLAN:\s*(\d+)/i);
      if (accVlan && ciscoCurrent.linkType === 'access') {
        ciscoCurrent.pvid = accVlan[1];
        continue;
      }
      const nativeVlan = line.match(/Trunking\s+Native\s+Mode\s+VLAN:\s*(\d+)/i);
      if (nativeVlan) {
        ciscoCurrent.pvid = nativeVlan[1];
        continue;
      }
      const allowVlan = line.match(/Trunking\s+VLANs\s+Enabled:\s*(.+)$/i);
      if (allowVlan) {
        ciscoCurrent.allowedVlans = allowVlan[1].trim();
        continue;
      }
    }

    // 2. 华为 / 华三 "display port vlan" 表格格式
    // 例: GigabitEthernet0/0/1    access       10    -
    // 例: XGigabitEthernet0/0/1   trunk        1     1 10 20
    // 例: GE0/0/3                 hybrid       1     10 to 20
    if (
      /^[-=*_]{3,}/.test(line) ||
      /^(port|interface|link\s+type|display|show|vlan|total)/i.test(line) ||
      /^[<\[]/.test(line)
    ) {
      continue;
    }

    const hwVlan = line.match(
      /^([A-Za-z][A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)\s+(access|trunk|hybrid)\s+(\d+|-)\s*(.*)$/i
    );
    if (hwVlan) {
      const rawName = hwVlan[1];
      const linkType = hwVlan[2].toLowerCase();
      const pvid = hwVlan[3] !== '-' ? hwVlan[3] : undefined;
      const tail = (hwVlan[4] || '').trim();
      const allowedVlans = tail && tail !== '-' && tail !== '--' ? tail : undefined;
      results.push({
        rawName,
        linkType,
        ...(pvid ? { pvid } : {}),
        ...(allowedVlans ? { allowedVlans } : {}),
      });
    }
  }
  flushCisco();

  return results;
}

/**
 * 将采集到的设备端口列表精准匹配到画布上该设备自定义的端口列表
 */
export function matchCollectedPortsToDevice(devicePorts, collectedList, updatedAt) {
  const exactMap = new Map();
  const normMap = new Map();
  const tupleMap = new Map();

  for (const item of collectedList) {
    const lower = String(item.rawName || '').trim().toLowerCase();
    const norm = normalizePortName(item.rawName);
    const tuple = extractPortTuple(item.rawName);

    if (lower && !exactMap.has(lower)) exactMap.set(lower, item);
    if (norm && !normMap.has(norm)) normMap.set(norm, item);
    if (tuple && !tupleMap.has(tuple)) tupleMap.set(tuple, item);
  }

  let matchedCount = 0;
  const telemetry = devicePorts.map((port) => {
    const lower = String(port.name || '').trim().toLowerCase();
    const norm = normalizePortName(port.name);
    const tuple = extractPortTuple(port.name);

    let hit = exactMap.get(lower) || normMap.get(norm) || (tuple ? tupleMap.get(tuple) : undefined);

    if (!hit && collectedList.length >= port.index && port.index > 0) {
      const byIndex = collectedList[port.index - 1];
      if (byIndex && /^(port|stm|ch)[-_]?\d+$/i.test(port.name.trim())) {
        hit = byIndex;
      }
    }

    if (hit) {
      matchedCount++;
      return {
        portId: port.id,
        status: hit.status,
        rxPower: hit.rxPower ?? port.rxPower,
        txPower: hit.txPower ?? port.txPower,
        updatedAt,
      };
    }

    return {
      portId: port.id,
      status: port.status,
      rxPower: port.rxPower,
      txPower: port.txPower,
      updatedAt,
    };
  });

  return { telemetry, matchedCount };
}

/**
 * 根据厂商返回最常用的端口状态查询命令
 */
export function getDefaultCliCommand(vendor, customCommand) {
  if (customCommand && customCommand.trim()) return customCommand.trim();
  const v = String(vendor || '').toLowerCase();
  if (v.includes('华为') || v.includes('huawei') || v.includes('华三') || v.includes('h3c')) {
    return 'display interface brief';
  }
  if (v.includes('中兴') || v.includes('zte') || v.includes('思科') || v.includes('cisco') || v.includes('烽火') || v.includes('fiberhome')) {
    return 'show interface brief';
  }
  return 'display interface brief';
}
