import { collectViaSnmp } from './snmpCollector.mjs';
import { collectViaSsh } from './sshCollector.mjs';
import { collectViaTelnet } from './telnetCollector.mjs';
import { matchCollectedPortsToDevice } from './parser.mjs';

const VALID_REAL_PROTOCOLS = ['snmp', 'ssh', 'telnet'];

function buildMockResult(deviceNode, nowStr) {
  const ports = (deviceNode.data?.ports || []).map((port) => {
    let nextStatus = port.status;
    if (port.status === 'unknown') {
      nextStatus = Math.random() < 0.8 ? 'up' : 'down';
    } else if (port.status !== 'admin_down') {
      if (Math.random() < 0.12) {
        nextStatus = port.status === 'up' ? 'down' : 'up';
      }
    }
    const isOptical = port.media !== 'copper';
    return {
      portId: port.id,
      status: nextStatus,
      rxPower:
        nextStatus === 'up' && isOptical
          ? `-${(7.5 + Math.random() * 8.5).toFixed(1)} dBm`
          : undefined,
      txPower:
        nextStatus === 'up' && isOptical
          ? `-${(1.5 + Math.random() * 2.2).toFixed(1)} dBm`
          : undefined,
      updatedAt: nowStr,
    };
  });

  return {
    deviceId: deviceNode.id,
    deviceName: deviceNode.data?.name || deviceNode.id,
    ok: true,
    usedProtocol: 'mock',
    matchedCount: ports.length,
    attempts: [
      {
        protocol: 'mock',
        ok: true,
        durationMs: 12,
        detail: `模拟刷新 ${ports.length} 个端口`,
      },
    ],
    ports,
    syncedAt: nowStr,
  };
}

/**
 * 计算当前设备的协议尝试顺序（支持「主协议失败时自动换另一种协议重试」）
 */
function resolveProtocolChain(deviceNode, credential, globalSettings) {
  const devProto = credential?.preferredProtocol || deviceNode.data?.collectorProtocol || 'auto';
  const globalOrder = Array.isArray(globalSettings?.protocolOrder)
    ? globalSettings.protocolOrder.filter((p) => VALID_REAL_PROTOCOLS.includes(p))
    : ['snmp', 'ssh', 'telnet'];

  const fallbackOrder = globalOrder.length > 0 ? globalOrder : ['snmp', 'ssh', 'telnet'];

  // 显式指定 mock，或全局设为模拟模式且设备未指定实机协议
  if (devProto === 'mock') return ['mock'];
  if (devProto === 'auto' && globalSettings?.defaultMode === 'mock') return ['mock'];

  const enableFallback =
    credential?.enableFallback !== undefined
      ? Boolean(credential.enableFallback)
      : globalSettings?.enableFallback !== false;

  if (VALID_REAL_PROTOCOLS.includes(devProto)) {
    if (!enableFallback) return [devProto];
    return [devProto, ...fallbackOrder.filter((p) => p !== devProto)];
  }

  return enableFallback ? fallbackOrder : [fallbackOrder[0]];
}

/**
 * 统一采集入口：按协议优先级依次尝试，一种方式不通自动切备用协议
 */
export async function pollDeviceWithFallback(deviceNode, credential, globalSettings) {
  const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const chain = resolveProtocolChain(deviceNode, credential, globalSettings);

  if (chain[0] === 'mock') {
    return buildMockResult(deviceNode, nowStr);
  }

  const host = (credential?.mgmtIp || deviceNode.data?.mgmtIp || '').trim();
  const vendor = deviceNode.data?.vendor || '';
  const devicePorts = deviceNode.data?.ports || [];
  const attempts = [];

  if (!host) {
    return {
      deviceId: deviceNode.id,
      deviceName: deviceNode.data?.name || deviceNode.id,
      ok: false,
      usedProtocol: null,
      matchedCount: 0,
      attempts: [{ protocol: chain[0], ok: false, durationMs: 0, error: '未配置维护管理 IP' }],
      ports: [],
      syncedAt: nowStr,
    };
  }

  for (const proto of chain) {
    const start = Date.now();
    try {
      let rawInterfaces = [];

      if (proto === 'snmp') {
        rawInterfaces = await collectViaSnmp({
          host,
          port: credential?.snmpPort || 161,
          community: credential?.snmpCommunity || 'public',
          timeoutMs: 3200,
        });
      } else if (proto === 'ssh') {
        rawInterfaces = await collectViaSsh({
          host,
          port: credential?.sshPort || 22,
          username: credential?.username || '',
          password: credential?.password || '',
          vendor,
          cliCommand: credential?.cliCommand || '',
          timeoutMs: 6000,
        });
      } else if (proto === 'telnet') {
        rawInterfaces = await collectViaTelnet({
          host,
          port: credential?.telnetPort || 23,
          username: credential?.username || '',
          password: credential?.password || '',
          vendor,
          cliCommand: credential?.cliCommand || '',
          timeoutMs: 6000,
        });
      }

      const { telemetry, matchedCount } = matchCollectedPortsToDevice(
        devicePorts,
        rawInterfaces,
        nowStr
      );

      attempts.push({
        protocol: proto,
        ok: true,
        durationMs: Date.now() - start,
        detail: `读取 ${rawInterfaces.length} 个设备接口，匹配画布 ${matchedCount} 口`,
      });

      return {
        deviceId: deviceNode.id,
        deviceName: deviceNode.data?.name || deviceNode.id,
        ok: true,
        usedProtocol: proto,
        matchedCount,
        attempts,
        ports: telemetry,
        syncedAt: nowStr,
      };
    } catch (err) {
      attempts.push({
        protocol: proto,
        ok: false,
        durationMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    deviceId: deviceNode.id,
    deviceName: deviceNode.data?.name || deviceNode.id,
    ok: false,
    usedProtocol: null,
    matchedCount: 0,
    attempts,
    ports: [],
    syncedAt: nowStr,
  };
}
