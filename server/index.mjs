import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer } from 'ws';
import { decryptSecret, encryptSecret } from './crypto.mjs';
import { pollDeviceWithFallback } from './collectors/index.mjs';
import { createTerminalSession } from './terminalBridge.mjs';
import { runBatchDiscovery } from './discovery/index.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_PATH = path.join(DATA_DIR, 'transview.db');
const PORT = Number(process.env.API_PORT || 3001);

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS topologies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    nodes_json TEXT NOT NULL,
    edges_json TEXT NOT NULL,
    device_count INTEGER DEFAULT 0,
    link_count INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS device_credentials (
    topology_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    mgmt_ip TEXT DEFAULT '',
    username TEXT DEFAULT '',
    password_enc TEXT DEFAULT '',
    snmp_community_enc TEXT DEFAULT '',
    ssh_port INTEGER DEFAULT 22,
    telnet_port INTEGER DEFAULT 23,
    snmp_port INTEGER DEFAULT 161,
    preferred_protocol TEXT DEFAULT 'auto',
    enable_fallback INTEGER DEFAULT 1,
    cli_command TEXT DEFAULT '',
    last_protocol TEXT DEFAULT '',
    last_error TEXT DEFAULT '',
    last_synced_at TEXT DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (topology_id, device_id)
  );

  CREATE TABLE IF NOT EXISTS polling_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER DEFAULT 0,
    interval_seconds INTEGER DEFAULT 30,
    default_mode TEXT DEFAULT 'mock',
    protocol_order_json TEXT DEFAULT '["snmp","ssh","telnet"]',
    enable_fallback INTEGER DEFAULT 1,
    active_topology_id TEXT DEFAULT '',
    updated_at TEXT NOT NULL
  );
`);

// 初始化默认轮询配置（单例 id = 1）
const existingSettings = db.prepare('SELECT id FROM polling_settings WHERE id = 1').get();
if (!existingSettings) {
  db.prepare(`
    INSERT INTO polling_settings (id, enabled, interval_seconds, default_mode, protocol_order_json, enable_fallback, active_topology_id, updated_at)
    VALUES (1, 0, 30, 'mock', '["snmp","ssh","telnet"]', 1, '', ?)
  `).run(new Date().toISOString());
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 10 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function rowToSummary(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    deviceCount: Number(row.device_count ?? 0),
    linkCount: Number(row.link_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToDetail(row) {
  return {
    ...rowToSummary(row),
    nodes: JSON.parse(row.nodes_json || '[]'),
    edges: JSON.parse(row.edges_json || '[]'),
  };
}

function rowToMaskedCredential(row) {
  return {
    topologyId: row.topology_id,
    deviceId: row.device_id,
    mgmtIp: row.mgmt_ip || '',
    username: row.username || '',
    hasPassword: Boolean(row.password_enc),
    hasSnmpCommunity: Boolean(row.snmp_community_enc),
    sshPort: Number(row.ssh_port || 22),
    telnetPort: Number(row.telnet_port || 23),
    snmpPort: Number(row.snmp_port || 161),
    preferredProtocol: row.preferred_protocol || 'auto',
    enableFallback: Boolean(row.enable_fallback),
    cliCommand: row.cli_command || '',
    lastProtocol: row.last_protocol || '',
    lastError: row.last_error || '',
    lastSyncedAt: row.last_synced_at || '',
    updatedAt: row.updated_at || '',
  };
}

function rowToDecryptedCredential(row) {
  if (!row) return null;
  return {
    mgmtIp: row.mgmt_ip || '',
    username: row.username || '',
    password: decryptSecret(row.password_enc, DATA_DIR),
    snmpCommunity: decryptSecret(row.snmp_community_enc, DATA_DIR) || 'public',
    sshPort: Number(row.ssh_port || 22),
    telnetPort: Number(row.telnet_port || 23),
    snmpPort: Number(row.snmp_port || 161),
    preferredProtocol: row.preferred_protocol || 'auto',
    enableFallback: Boolean(row.enable_fallback),
    cliCommand: row.cli_command || '',
  };
}

function getPollingSettings() {
  const row = db.prepare('SELECT * FROM polling_settings WHERE id = 1').get();
  let protocolOrder = ['snmp', 'ssh', 'telnet'];
  try {
    const parsed = JSON.parse(row.protocol_order_json || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) protocolOrder = parsed;
  } catch {
    // keep default
  }
  return {
    enabled: Boolean(row.enabled),
    intervalSeconds: Math.max(5, Number(row.interval_seconds || 30)),
    defaultMode: row.default_mode === 'real' ? 'real' : 'mock',
    protocolOrder,
    enableFallback: Boolean(row.enable_fallback),
    activeTopologyId: row.active_topology_id || '',
    updatedAt: row.updated_at,
  };
}

const stmtList = db.prepare(`
  SELECT id, name, description, device_count, link_count, created_at, updated_at
  FROM topologies
  ORDER BY updated_at DESC
`);
const stmtGet = db.prepare(`SELECT * FROM topologies WHERE id = ?`);
const stmtInsert = db.prepare(`
  INSERT INTO topologies (id, name, description, nodes_json, edges_json, device_count, link_count, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const stmtUpdate = db.prepare(`
  UPDATE topologies
  SET name = ?, description = ?, nodes_json = ?, edges_json = ?, device_count = ?, link_count = ?, updated_at = ?
  WHERE id = ?
`);
const stmtDelete = db.prepare(`DELETE FROM topologies WHERE id = ?`);

const stmtListCreds = db.prepare(`SELECT * FROM device_credentials WHERE topology_id = ?`);
const stmtGetCred = db.prepare(`SELECT * FROM device_credentials WHERE topology_id = ? AND device_id = ?`);
const stmtUpsertCred = db.prepare(`
  INSERT INTO device_credentials (
    topology_id, device_id, mgmt_ip, username, password_enc, snmp_community_enc,
    ssh_port, telnet_port, snmp_port, preferred_protocol, enable_fallback, cli_command,
    last_protocol, last_error, last_synced_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(topology_id, device_id) DO UPDATE SET
    mgmt_ip = excluded.mgmt_ip,
    username = excluded.username,
    password_enc = excluded.password_enc,
    snmp_community_enc = excluded.snmp_community_enc,
    ssh_port = excluded.ssh_port,
    telnet_port = excluded.telnet_port,
    snmp_port = excluded.snmp_port,
    preferred_protocol = excluded.preferred_protocol,
    enable_fallback = excluded.enable_fallback,
    cli_command = excluded.cli_command,
    updated_at = excluded.updated_at
`);
const stmtUpdateCredSync = db.prepare(`
  INSERT INTO device_credentials (
    topology_id, device_id, mgmt_ip, last_protocol, last_error, last_synced_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(topology_id, device_id) DO UPDATE SET
    last_protocol = excluded.last_protocol,
    last_error = excluded.last_error,
    last_synced_at = excluded.last_synced_at,
    updated_at = excluded.updated_at
`);
const stmtDeleteCredsByTopo = db.prepare(`DELETE FROM device_credentials WHERE topology_id = ?`);

// ================= WebSocket 广播与并发采集引擎 =================
let wss = null;
let pollTimer = null;
let isPollCycleRunning = false;

function broadcastWs(payload) {
  if (!wss) return;
  const text = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      try {
        client.send(text);
      } catch {
        // ignore broken socket
      }
    }
  }
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

/**
 * 对指定拓扑内全部设备执行一次多协议采集（含失败自动降级），落盘并经 WebSocket 推送给前端
 */
async function pollTopology(topologyId, options = {}) {
  const row = stmtGet.get(topologyId);
  if (!row) {
    throw new Error('目标拓扑不存在');
  }

  const settings = {
    ...getPollingSettings(),
    ...(options.overrideSettings || {}),
  };

  const nodes = JSON.parse(row.nodes_json || '[]');
  const credRows = stmtListCreds.all(topologyId);
  const credMap = new Map(credRows.map((c) => [c.device_id, rowToDecryptedCredential(c)]));

  const pollResults = await runWithConcurrency(nodes, 4, async (node) => {
    const cred = credMap.get(node.id) || null;
    return pollDeviceWithFallback(node, cred, settings);
  });

  const resultMap = new Map(pollResults.map((r) => [r.deviceId, r]));
  const nowIso = new Date().toISOString();
  const syncedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });

  // 将成功采集回来的端口状态写回 SQLite 中的拓扑节点
  const updatedNodes = nodes.map((node) => {
    const res = resultMap.get(node.id);
    if (!res) return node;

    const lastErr = res.ok
      ? ''
      : res.attempts.map((a) => `${a.protocol.toUpperCase()}: ${a.error}`).join(' ; ');

    stmtUpdateCredSync.run(
      topologyId,
      node.id,
      node.data?.mgmtIp || '',
      res.usedProtocol || '',
      lastErr,
      res.syncedAt,
      nowIso
    );

    if (!res.ok || res.ports.length === 0) return node;

    const portPatchMap = new Map(res.ports.map((p) => [p.portId, p]));
    return {
      ...node,
      data: {
        ...node.data,
        lastSyncedAt: res.syncedAt,
        ports: (node.data?.ports || []).map((p) => {
          const patch = portPatchMap.get(p.id);
          if (!patch) return p;
          return {
            ...p,
            status: patch.status,
            rxPower: patch.rxPower,
            txPower: patch.txPower,
            updatedAt: patch.updatedAt,
          };
        }),
      },
    };
  });

  // 仅当至少有一台成功时更新节点数据
  const successCount = pollResults.filter((r) => r.ok).length;
  if (successCount > 0) {
    stmtUpdate.run(
      row.name,
      row.description ?? '',
      JSON.stringify(updatedNodes),
      row.edges_json,
      updatedNodes.length,
      Number(row.link_count || 0),
      nowIso,
      topologyId
    );
  }

  const telemetryByDevice = {};
  for (const r of pollResults) {
    if (r.ok) {
      telemetryByDevice[r.deviceId] = r.ports;
    }
  }

  const payload = {
    type: 'telemetry_update',
    topologyId,
    syncedAt,
    totalDevices: nodes.length,
    successCount,
    failedCount: nodes.length - successCount,
    telemetryByDevice,
    results: pollResults.map((r) => ({
      deviceId: r.deviceId,
      deviceName: r.deviceName,
      ok: r.ok,
      usedProtocol: r.usedProtocol,
      matchedCount: r.matchedCount,
      attempts: r.attempts,
      syncedAt: r.syncedAt,
    })),
  };

  broadcastWs(payload);
  return payload;
}

function reschedulePollingTimer() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  const settings = getPollingSettings();
  if (!settings.enabled) return;

  const intervalMs = Math.max(5, settings.intervalSeconds) * 1000;
  pollTimer = setInterval(async () => {
    if (isPollCycleRunning) return;
    isPollCycleRunning = true;
    try {
      const latest = getPollingSettings();
      if (!latest.enabled) return;

      let targetTopoId = latest.activeTopologyId;
      if (!targetTopoId || !stmtGet.get(targetTopoId)) {
        const first = stmtList.all()[0];
        targetTopoId = first?.id || '';
      }
      if (!targetTopoId) return;

      await pollTopology(targetTopoId);
    } catch (err) {
      console.error('[TransView Scheduler Error]', err);
    } finally {
      isPollCycleRunning = false;
    }
  }, intervalMs);
}

// ================= HTTP & WebSocket 服务 =================
const server = http.createServer(async (req, res) => {
  if (!req.url || !req.method) {
    return sendJson(res, 400, { error: 'Bad request' });
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;

  try {
    // 健康检查
    if (req.method === 'GET' && pathname === '/api/health') {
      const countRow = db.prepare('SELECT COUNT(*) as cnt FROM topologies').get();
      return sendJson(res, 200, {
        ok: true,
        engine: 'sqlite',
        wsClients: wss ? wss.clients.size : 0,
        polling: getPollingSettings(),
        topologyCount: Number(countRow?.cnt ?? 0),
      });
    }

    // 全局定时采集配置读写
    if (pathname === '/api/polling/settings') {
      if (req.method === 'GET') {
        return sendJson(res, 200, getPollingSettings());
      }
      if (req.method === 'PUT') {
        const current = getPollingSettings();
        const body = await readRequestBody(req);
        const nextEnabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : (current.enabled ? 1 : 0);
        const nextInterval =
          body.intervalSeconds !== undefined
            ? Math.max(5, Math.min(3600, Math.floor(Number(body.intervalSeconds) || 30)))
            : current.intervalSeconds;
        const nextMode =
          body.defaultMode === 'real' || body.defaultMode === 'mock'
            ? body.defaultMode
            : current.defaultMode;
        const nextOrder =
          Array.isArray(body.protocolOrder) && body.protocolOrder.length > 0
            ? body.protocolOrder.filter((p) => ['snmp', 'ssh', 'telnet'].includes(p))
            : current.protocolOrder;
        const nextFallback =
          body.enableFallback !== undefined
            ? body.enableFallback
              ? 1
              : 0
            : current.enableFallback
            ? 1
            : 0;
        const nextActiveTopo =
          typeof body.activeTopologyId === 'string'
            ? body.activeTopologyId
            : current.activeTopologyId;

        db.prepare(`
          UPDATE polling_settings
          SET enabled = ?, interval_seconds = ?, default_mode = ?, protocol_order_json = ?, enable_fallback = ?, active_topology_id = ?, updated_at = ?
          WHERE id = 1
        `).run(
          nextEnabled,
          nextInterval,
          nextMode,
          JSON.stringify(nextOrder.length > 0 ? nextOrder : ['snmp', 'ssh', 'telnet']),
          nextFallback,
          nextActiveTopo,
          new Date().toISOString()
        );

        reschedulePollingTimer();
        const updated = getPollingSettings();
        broadcastWs({ type: 'polling_settings', settings: updated });
        return sendJson(res, 200, updated);
      }
    }

    // 批量导入设备登录清单：自动发现端口/LLDP邻居 + 加密存凭据 + 自动建拓扑
    if (req.method === 'POST' && pathname === '/api/discover') {
      const body = await readRequestBody(req);
      const entries = Array.isArray(body.devices) ? body.devices : [];
      if (entries.length === 0) {
        return sendJson(res, 400, { error: '设备清单不能为空，请至少填写一台设备的维护 IP' });
      }

      const settings = getPollingSettings();
      const discovery = await runBatchDiscovery(entries, {
        protocolOrder: settings.protocolOrder,
        enableFallback: settings.enableFallback,
        allowMockFallback: Boolean(body.allowMockFallback),
      });

      const mode = body.mode === 'replace' || body.mode === 'merge' ? body.mode : 'new';
      const now = new Date().toISOString();
      let targetTopoId = typeof body.targetTopologyId === 'string' ? body.targetTopologyId : '';
      let finalNodes = discovery.nodes;
      let finalEdges = discovery.edges;

      if (mode === 'new' || !targetTopoId || !stmtGet.get(targetTopoId)) {
        targetTopoId = `topo-${randomUUID().slice(0, 8)}`;
        const topoName =
          typeof body.topologyName === 'string' && body.topologyName.trim()
            ? body.topologyName.trim()
            : `自动发现拓扑 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
        stmtInsert.run(
          targetTopoId,
          topoName,
          `由批量导入自动发现生成（${finalNodes.length} 台设备，${finalEdges.length} 条链路）`,
          JSON.stringify(finalNodes),
          JSON.stringify(finalEdges),
          finalNodes.length,
          finalEdges.length,
          now,
          now
        );
      } else {
        const existing = stmtGet.get(targetTopoId);
        if (mode === 'merge') {
          const prevNodes = JSON.parse(existing.nodes_json || '[]');
          const prevEdges = JSON.parse(existing.edges_json || '[]');
          finalNodes = [...prevNodes, ...discovery.nodes];
          finalEdges = [...prevEdges, ...discovery.edges];
        } else {
          stmtDeleteCredsByTopo.run(targetTopoId);
        }
        stmtUpdate.run(
          existing.name,
          existing.description ?? '',
          JSON.stringify(finalNodes),
          JSON.stringify(finalEdges),
          finalNodes.length,
          finalEdges.length,
          now,
          targetTopoId
        );
      }

      // 将导入清单中所有设备的账号、密码、SNMP 团体字 AES-256-GCM 加密写入凭据表
      for (const c of discovery.credentialInputs) {
        stmtUpsertCred.run(
          targetTopoId,
          c.deviceId,
          c.mgmtIp,
          c.username,
          c.password ? encryptSecret(c.password, DATA_DIR) : '',
          c.snmpCommunity ? encryptSecret(c.snmpCommunity, DATA_DIR) : '',
          c.sshPort,
          c.telnetPort,
          c.snmpPort,
          c.preferredProtocol,
          c.enableFallback ? 1 : 0,
          c.cliCommand,
          '',
          '',
          '',
          now
        );
      }

      const topoDetail = rowToDetail(stmtGet.get(targetTopoId));
      return sendJson(res, 200, {
        topology: topoDetail,
        discoveredDeviceCount: discovery.nodes.length,
        discoveredLinkCount: discovery.edges.length,
        report: discovery.report,
      });
    }

    // 拓扑列表 & 新建
    if (req.method === 'GET' && pathname === '/api/topologies') {
      const rows = stmtList.all();
      return sendJson(res, 200, { items: rows.map(rowToSummary) });
    }

    if (req.method === 'POST' && pathname === '/api/topologies') {
      const body = await readRequestBody(req);
      const id =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim()
          : `topo-${randomUUID().slice(0, 8)}`;
      const name =
        typeof body.name === 'string' && body.name.trim() ? body.name.trim() : '未命名拓扑';
      const description = typeof body.description === 'string' ? body.description : '';
      const nodes = Array.isArray(body.nodes) ? body.nodes : [];
      const edges = Array.isArray(body.edges) ? body.edges : [];
      const now = new Date().toISOString();

      stmtInsert.run(
        id,
        name,
        description,
        JSON.stringify(nodes),
        JSON.stringify(edges),
        nodes.length,
        edges.length,
        now,
        now
      );

      const created = stmtGet.get(id);
      return sendJson(res, 201, rowToDetail(created));
    }

    // 立即采集整张拓扑：POST /api/topologies/:topoId/poll
    const topoPollMatch = pathname.match(/^\/api\/topologies\/([^/]+)\/poll$/);
    if (req.method === 'POST' && topoPollMatch) {
      const topoId = decodeURIComponent(topoPollMatch[1]);
      const body = await readRequestBody(req);
      const result = await pollTopology(topoId, {
        overrideSettings: body.overrideSettings,
      });
      return sendJson(res, 200, result);
    }

    // 读取某拓扑下所有设备的脱敏连接凭据：GET /api/topologies/:topoId/credentials
    const credsListMatch = pathname.match(/^\/api\/topologies\/([^/]+)\/credentials$/);
    if (req.method === 'GET' && credsListMatch) {
      const topoId = decodeURIComponent(credsListMatch[1]);
      const rows = stmtListCreds.all(topoId);
      const map = {};
      for (const r of rows) {
        map[r.device_id] = rowToMaskedCredential(r);
      }
      return sendJson(res, 200, { items: map });
    }

    // 保存单台设备连接配置（AES-256-GCM 加密存储）：PUT /api/topologies/:topoId/devices/:deviceId/credentials
    const credUpsertMatch = pathname.match(
      /^\/api\/topologies\/([^/]+)\/devices\/([^/]+)\/credentials$/
    );
    if (req.method === 'PUT' && credUpsertMatch) {
      const topoId = decodeURIComponent(credUpsertMatch[1]);
      const deviceId = decodeURIComponent(credUpsertMatch[2]);
      const body = await readRequestBody(req);
      const existing = stmtGetCred.get(topoId, deviceId);

      // 未传新密码时保留原加密密码；显式传 clearPassword: true 时清空
      let passwordEnc = existing?.password_enc || '';
      if (body.clearPassword) {
        passwordEnc = '';
      } else if (typeof body.password === 'string' && body.password.length > 0) {
        passwordEnc = encryptSecret(body.password, DATA_DIR);
      }

      let communityEnc = existing?.snmp_community_enc || '';
      if (body.clearSnmpCommunity) {
        communityEnc = '';
      } else if (typeof body.snmpCommunity === 'string' && body.snmpCommunity.length > 0) {
        communityEnc = encryptSecret(body.snmpCommunity, DATA_DIR);
      }

      const now = new Date().toISOString();
      stmtUpsertCred.run(
        topoId,
        deviceId,
        typeof body.mgmtIp === 'string' ? body.mgmtIp.trim() : (existing?.mgmt_ip || ''),
        typeof body.username === 'string' ? body.username.trim() : (existing?.username || ''),
        passwordEnc,
        communityEnc,
        Number(body.sshPort) || Number(existing?.ssh_port) || 22,
        Number(body.telnetPort) || Number(existing?.telnet_port) || 23,
        Number(body.snmpPort) || Number(existing?.snmp_port) || 161,
        typeof body.preferredProtocol === 'string'
          ? body.preferredProtocol
          : (existing?.preferred_protocol || 'auto'),
        body.enableFallback !== undefined
          ? body.enableFallback
            ? 1
            : 0
          : existing?.enable_fallback ?? 1,
        typeof body.cliCommand === 'string' ? body.cliCommand.trim() : (existing?.cli_command || ''),
        existing?.last_protocol || '',
        existing?.last_error || '',
        existing?.last_synced_at || '',
        now
      );

      const saved = stmtGetCred.get(topoId, deviceId);
      return sendJson(res, 200, rowToMaskedCredential(saved));
    }

    // 单台设备测试连接与试采：POST /api/topologies/:topoId/devices/:deviceId/test-poll
    const testPollMatch = pathname.match(
      /^\/api\/topologies\/([^/]+)\/devices\/([^/]+)\/test-poll$/
    );
    if (req.method === 'POST' && testPollMatch) {
      const topoId = decodeURIComponent(testPollMatch[1]);
      const deviceId = decodeURIComponent(testPollMatch[2]);
      const body = await readRequestBody(req);

      const topoRow = stmtGet.get(topoId);
      if (!topoRow) return sendJson(res, 404, { error: '拓扑不存在' });
      const nodes = JSON.parse(topoRow.nodes_json || '[]');
      const targetNode = nodes.find((n) => n.id === deviceId);
      if (!targetNode) return sendJson(res, 404, { error: '设备不存在' });

      const stored = rowToDecryptedCredential(stmtGetCred.get(topoId, deviceId)) || {};
      // 允许用户直接用弹窗中尚未保存的临时表单值进行测试
      const effectiveCred = {
        ...stored,
        mgmtIp: typeof body.mgmtIp === 'string' && body.mgmtIp.trim() ? body.mgmtIp.trim() : (stored.mgmtIp || targetNode.data?.mgmtIp || ''),
        username: typeof body.username === 'string' ? body.username.trim() : (stored.username || ''),
        password: typeof body.password === 'string' && body.password.length > 0 ? body.password : (stored.password || ''),
        snmpCommunity:
          typeof body.snmpCommunity === 'string' && body.snmpCommunity.length > 0
            ? body.snmpCommunity.trim()
            : (stored.snmpCommunity || 'public'),
        sshPort: Number(body.sshPort) || stored.sshPort || 22,
        telnetPort: Number(body.telnetPort) || stored.telnetPort || 23,
        snmpPort: Number(body.snmpPort) || stored.snmpPort || 161,
        preferredProtocol:
          typeof body.preferredProtocol === 'string'
            ? body.preferredProtocol
            : (stored.preferredProtocol || 'auto'),
        enableFallback:
          body.enableFallback !== undefined ? Boolean(body.enableFallback) : (stored.enableFallback ?? true),
        cliCommand: typeof body.cliCommand === 'string' ? body.cliCommand.trim() : (stored.cliCommand || ''),
      };

      const settings = getPollingSettings();
      // 如果用户在测试实机连接且选了 auto，默认强制用 real 模式测试
      const testSettings = {
        ...settings,
        defaultMode: effectiveCred.preferredProtocol === 'mock' ? 'mock' : 'real',
      };

      const result = await pollDeviceWithFallback(targetNode, effectiveCred, testSettings);
      return sendJson(res, 200, result);
    }

    // 复制拓扑
    const dupMatch = pathname.match(/^\/api\/topologies\/([^/]+)\/duplicate$/);
    if (req.method === 'POST' && dupMatch) {
      const sourceId = decodeURIComponent(dupMatch[1]);
      const sourceRow = stmtGet.get(sourceId);
      if (!sourceRow) return sendJson(res, 404, { error: '源拓扑不存在' });

      const newId = `topo-${randomUUID().slice(0, 8)}`;
      const newName = `${sourceRow.name} - 副本`;
      const now = new Date().toISOString();
      stmtInsert.run(
        newId,
        newName,
        sourceRow.description ?? '',
        sourceRow.nodes_json,
        sourceRow.edges_json,
        sourceRow.device_count,
        sourceRow.link_count,
        now,
        now
      );
      const created = stmtGet.get(newId);
      return sendJson(res, 201, rowToDetail(created));
    }

    // 单张拓扑读写删
    const itemMatch = pathname.match(/^\/api\/topologies\/([^/]+)$/);
    if (itemMatch) {
      const id = decodeURIComponent(itemMatch[1]);

      if (req.method === 'GET') {
        const row = stmtGet.get(id);
        if (!row) return sendJson(res, 404, { error: '拓扑不存在' });
        return sendJson(res, 200, rowToDetail(row));
      }

      if (req.method === 'PUT') {
        const existing = stmtGet.get(id);
        if (!existing) return sendJson(res, 404, { error: '拓扑不存在' });

        const body = await readRequestBody(req);
        const nextName =
          typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
        const nextDesc =
          typeof body.description === 'string' ? body.description : (existing.description ?? '');
        const nextNodes = Array.isArray(body.nodes) ? body.nodes : JSON.parse(existing.nodes_json);
        const nextEdges = Array.isArray(body.edges) ? body.edges : JSON.parse(existing.edges_json);
        const now = new Date().toISOString();

        stmtUpdate.run(
          nextName,
          nextDesc,
          JSON.stringify(nextNodes),
          JSON.stringify(nextEdges),
          nextNodes.length,
          nextEdges.length,
          now,
          id
        );

        const updated = stmtGet.get(id);
        return sendJson(res, 200, rowToDetail(updated));
      }

      if (req.method === 'DELETE') {
        const existing = stmtGet.get(id);
        if (!existing) return sendJson(res, 404, { error: '拓扑不存在' });
        stmtDelete.run(id);
        stmtDeleteCredsByTopo.run(id);
        return sendJson(res, 200, { ok: true, id });
      }
    }

    return sendJson(res, 404, { error: 'API route not found' });
  } catch (err) {
    console.error('[TransView API Error]', err);
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal server error',
    });
  }
});

wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (socket) => {
  let activeTermSession = null;

  const sendSafe = (obj) => {
    if (socket.readyState === 1) {
      try {
        socket.send(JSON.stringify(obj));
      } catch {
        // ignore broken socket
      }
    }
  };

  sendSafe({
    type: 'connected',
    settings: getPollingSettings(),
  });

  socket.on('message', async (rawMsg) => {
    let msg;
    try {
      msg = JSON.parse(String(rawMsg));
    } catch {
      return;
    }

    if (msg.type === 'term_disconnect') {
      activeTermSession?.close();
      activeTermSession = null;
      sendSafe({ type: 'term_closed', reason: '已手动断开连接' });
      return;
    }

    if (msg.type === 'term_input') {
      if (activeTermSession && typeof msg.data === 'string') {
        activeTermSession.write(msg.data);
      }
      return;
    }

    if (msg.type === 'term_resize') {
      if (activeTermSession) {
        activeTermSession.resize(Number(msg.cols) || 110, Number(msg.rows) || 30);
      }
      return;
    }

    if (msg.type === 'term_connect') {
      activeTermSession?.close();
      activeTermSession = null;

      const topoId = String(msg.topologyId || '');
      const deviceId = String(msg.deviceId || '');
      const requestedProtocol = String(msg.protocol || 'auto');
      const override = msg.override && typeof msg.override === 'object' ? msg.override : {};

      const topoRow = topoId ? stmtGet.get(topoId) : null;
      const nodes = topoRow ? JSON.parse(topoRow.nodes_json || '[]') : [];
      const deviceNode = nodes.find((n) => n.id === deviceId) || {
        id: deviceId,
        data: { name: String(override.deviceName || deviceId), mgmtIp: String(override.mgmtIp || ''), ports: [] },
      };

      const stored = topoId ? rowToDecryptedCredential(stmtGetCred.get(topoId, deviceId)) || {} : {};
      const credential = {
        ...stored,
        mgmtIp: typeof override.mgmtIp === 'string' && override.mgmtIp.trim()
          ? override.mgmtIp.trim()
          : (stored.mgmtIp || deviceNode.data?.mgmtIp || ''),
        username: typeof override.username === 'string' && override.username.trim()
          ? override.username.trim()
          : (stored.username || ''),
        password: typeof override.password === 'string' && override.password.length > 0
          ? override.password
          : (stored.password || ''),
        sshPort: Number(override.sshPort) || stored.sshPort || 22,
        telnetPort: Number(override.telnetPort) || stored.telnetPort || 23,
      };

      try {
        const session = await createTerminalSession({
          deviceNode,
          credential,
          requestedProtocol,
          cols: Number(msg.cols) || 110,
          rows: Number(msg.rows) || 30,
          hooks: {
            onStatus(text) {
              sendSafe({ type: 'term_status', text });
            },
            onData(chunk) {
              sendSafe({ type: 'term_data', data: chunk });
            },
            onClose(reason) {
              activeTermSession = null;
              sendSafe({ type: 'term_closed', reason });
            },
          },
        });

        activeTermSession = session;
        sendSafe({
          type: 'term_ready',
          protocol: session.protocol,
          host: credential.mgmtIp,
        });
      } catch (err) {
        sendSafe({
          type: 'term_error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  socket.on('close', () => {
    activeTermSession?.close();
    activeTermSession = null;
  });
});

reschedulePollingTimer();

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[TransView API] SQLite + Collector + WebSocket running at http://127.0.0.1:${PORT}`);
  console.log(`[TransView API] WebSocket endpoint: ws://127.0.0.1:${PORT}/ws`);
  console.log(`[TransView API] Database file: ${DB_PATH}`);
});
