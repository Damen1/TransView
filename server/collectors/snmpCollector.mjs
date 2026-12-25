import snmp from 'net-snmp';
import { formatSpeedFromMbps, inferPortMedia } from './parser.mjs';

const OID_IF_DESCR = '1.3.6.1.2.1.2.2.1.2';
const OID_IF_TYPE = '1.3.6.1.2.1.2.2.1.3';
const OID_IF_SPEED = '1.3.6.1.2.1.2.2.1.5';
const OID_IF_ADMIN_STATUS = '1.3.6.1.2.1.2.2.1.7';
const OID_IF_OPER_STATUS = '1.3.6.1.2.1.2.2.1.8';
const OID_IF_NAME = '1.3.6.1.2.1.31.1.1.1.1';
const OID_IF_HIGH_SPEED = '1.3.6.1.2.1.31.1.1.1.15';

// 华为 L2IF VLAN MIB：端口链路类型 (1=trunk, 2=access, 3=hybrid) 与 PVID
const OID_HW_L2IF_PORT_TYPE = '1.3.6.1.4.1.2011.5.25.42.1.1.1.3.1.3';
const OID_HW_L2IF_PVID = '1.3.6.1.4.1.2011.5.25.42.1.1.1.3.1.4';
// 标准 Q-BRIDGE-MIB PVID 兜底
const OID_DOT1Q_PVID = '1.3.6.1.2.1.17.7.1.4.5.1.1';

function walkSubtree(session, oid) {
  return new Promise((resolve, reject) => {
    const entries = new Map();
    session.subtree(
      oid,
      20,
      (varbinds) => {
        for (const vb of varbinds) {
          if (snmp.isVarbindError(vb)) continue;
          const idx = vb.oid.slice(oid.length + 1);
          entries.set(idx, vb.value);
        }
      },
      (err) => {
        if (err) reject(err);
        else resolve(entries);
      }
    );
  });
}

function mapHwPortType(rawVal) {
  const n = Number(rawVal);
  if (n === 1) return 'trunk';
  if (n === 2) return 'access';
  if (n === 3) return 'hybrid';
  return undefined;
}

/**
 * 通过标准 SNMP v2c IF-MIB + 扩展 MIB 采集设备接口：
 * - 状态 (UP / DOWN / ADMIN_DOWN)
 * - 真实速率 (ifHighSpeed / ifSpeed)
 * - 光/电口精确识别 (ifType + ifDescr + 真实速率)
 * - 端口链路类型 (Access / Trunk / Hybrid) 与 PVID
 */
export async function collectViaSnmp({ host, port = 161, community = 'public', timeoutMs = 3500 }) {
  if (!host) throw new Error('未配置设备管理 IP');
  const safeCommunity = community && community.trim() ? community.trim() : 'public';

  const session = snmp.createSession(host, safeCommunity, {
    port: Number(port) || 161,
    retries: 1,
    timeout: timeoutMs,
    version: snmp.Version2c,
  });

  try {
    const [
      descrMap,
      typeMap,
      speedBpsMap,
      adminMap,
      operMap,
      nameMap,
      highSpeedMap,
      hwPortTypeMap,
      hwPvidMap,
      dot1qPvidMap,
    ] = await Promise.all([
      walkSubtree(session, OID_IF_DESCR),
      walkSubtree(session, OID_IF_TYPE).catch(() => new Map()),
      walkSubtree(session, OID_IF_SPEED).catch(() => new Map()),
      walkSubtree(session, OID_IF_ADMIN_STATUS),
      walkSubtree(session, OID_IF_OPER_STATUS),
      walkSubtree(session, OID_IF_NAME).catch(() => new Map()),
      walkSubtree(session, OID_IF_HIGH_SPEED).catch(() => new Map()),
      walkSubtree(session, OID_HW_L2IF_PORT_TYPE).catch(() => new Map()),
      walkSubtree(session, OID_HW_L2IF_PVID).catch(() => new Map()),
      walkSubtree(session, OID_DOT1Q_PVID).catch(() => new Map()),
    ]);

    const indices = new Set([...descrMap.keys(), ...nameMap.keys(), ...operMap.keys()]);
    if (indices.size === 0) {
      throw new Error('SNMP 未返回任何接口表 (IF-MIB)');
    }

    const interfaces = [];
    for (const idx of indices) {
      const ifDescr = String(descrMap.get(idx) ?? '').trim();
      const rawName = String(nameMap.get(idx) ?? ifDescr ?? `if-${idx}`).trim();
      // 过滤常见虚拟回环/空接口
      if (/^(null0|loopback|lo\b|inloopback|meth|vlanif|eth-trunk)/i.test(rawName)) {
        continue;
      }

      const adminVal = Number(adminMap.get(idx) ?? 1);
      const operVal = Number(operMap.get(idx) ?? 0);

      let status = 'unknown';
      if (adminVal === 2) {
        status = 'admin_down';
      } else if (operVal === 1) {
        status = 'up';
      } else if (operVal === 2 || operVal === 6 || operVal === 7) {
        status = 'down';
      }

      // 真实速率：优先 ifHighSpeed (Mbps)，回退 ifSpeed (bps)
      const highMbps = Number(highSpeedMap.get(idx) ?? 0);
      const lowMbps = Math.round(Number(speedBpsMap.get(idx) ?? 0) / 1_000_000);
      const speedMbps = highMbps > 0 ? highMbps : lowMbps;
      const speed = formatSpeedFromMbps(speedMbps) || '1G';

      const ifType = Number(typeMap.get(idx) ?? 0);
      const media = inferPortMedia(rawName, {
        ifDescr,
        ifType,
        speedMbps,
      });

      const linkType = mapHwPortType(hwPortTypeMap.get(idx));
      const rawPvid = hwPvidMap.get(idx) ?? dot1qPvidMap.get(idx);
      const pvid = rawPvid !== undefined && Number(rawPvid) > 0 ? String(rawPvid) : undefined;

      interfaces.push({
        rawName,
        ifIndex: idx,
        status,
        speed,
        media,
        ...(linkType ? { linkType } : {}),
        ...(pvid ? { pvid } : {}),
      });
    }

    return interfaces;
  } finally {
    try {
      session.close();
    } catch {
      // ignore close error
    }
  }
}
