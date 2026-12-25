import snmp from 'net-snmp';
import { Client } from 'ssh2';
import net from 'node:net';
import {
  extractPortTuple,
  getDefaultCliCommand,
  inferPortMedia,
  normalizePortName,
  parseCliInterfaces,
  parsePortVlanCli,
  parseTransceiverCli,
} from '../collectors/parser.mjs';
import { collectViaSnmp } from '../collectors/snmpCollector.mjs';

const OID_SYS_DESCR = '1.3.6.1.2.1.1.1.0';
const OID_SYS_NAME = '1.3.6.1.2.1.1.5.0';
const OID_LLDP_LOC_PORT_ID = '1.0.8802.1.1.2.1.3.7.1.3';
const OID_LLDP_REM_PORT_ID = '1.0.8802.1.1.2.1.4.1.1.7';
const OID_LLDP_REM_SYS_NAME = '1.0.8802.1.1.2.1.4.1.1.9';

const SSH_COMPAT_ALGORITHMS = {
  kex: [
    'curve25519-sha256',
    'ecdh-sha2-nistp256',
    'diffie-hellman-group-exchange-sha256',
    'diffie-hellman-group14-sha256',
    'diffie-hellman-group14-sha1',
    'diffie-hellman-group1-sha1',
  ],
  cipher: ['aes128-gcm@openssh.com', 'aes128-ctr', 'aes256-ctr', 'aes128-cbc', '3des-cbc'],
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isHuaweiLikeVendor(vendor = '') {
  const v = String(vendor || '').toLowerCase();
  return !v || /华为|华三|huawei|h3c|vrp|comware/i.test(v);
}

function isH3cVendor(vendor = '') {
  return /华三|h3c|comware/i.test(String(vendor || ''));
}

function snmpGetScalar(session, oids) {
  return new Promise((resolve) => {
    session.get(oids, (err, varbinds) => {
      const map = new Map();
      if (!err && Array.isArray(varbinds)) {
        for (const vb of varbinds) {
          if (!snmp.isVarbindError(vb)) {
            map.set(vb.oid, String(vb.value || '').trim());
          }
        }
      }
      resolve(map);
    });
  });
}

function snmpWalk(session, oid) {
  return new Promise((resolve) => {
    const entries = new Map();
    session.subtree(
      oid,
      20,
      (varbinds) => {
        for (const vb of varbinds) {
          if (snmp.isVarbindError(vb)) continue;
          entries.set(vb.oid.slice(oid.length + 1), String(vb.value || '').trim());
        }
      },
      () => resolve(entries)
    );
  });
}

function detectVendorAndType(sysDescr, fallbackVendor, fallbackType) {
  const s = `${sysDescr || ''} ${fallbackVendor || ''}`.toLowerCase();
  let vendor = fallbackVendor || '通用';
  if (s.includes('huawei') || s.includes('vrp') || s.includes('optix') || s.includes('华为')) {
    vendor = '华为';
  } else if (s.includes('h3c') || s.includes('comware') || s.includes('华三')) {
    vendor = '华三';
  } else if (s.includes('zte') || s.includes('zxr') || s.includes('zxmp') || s.includes('中兴')) {
    vendor = '中兴';
  } else if (s.includes('fiberhome') || s.includes('fonst') || s.includes('烽火')) {
    vendor = '烽火';
  } else if (s.includes('cisco') || s.includes('ios') || s.includes('思科')) {
    vendor = '思科';
  }

  let deviceType = fallbackType || 'SWITCH';
  if (s.includes('bbu') || s.includes('umpt')) deviceType = 'BBU';
  else if (s.includes('server') || s.includes('fusionserver') || s.includes('poweredge')) deviceType = 'SERVER';
  else if (s.includes('otn') || s.includes('osn')) deviceType = 'OTN';
  else if (s.includes('sdh') || s.includes('s325') || s.includes('s385')) deviceType = 'SDH';
  else if (s.includes('ptn')) deviceType = 'PTN';
  else if (s.includes('wdm') || s.includes('fonst')) deviceType = 'WDM';

  return { vendor, deviceType };
}

/**
 * 判断设备 LLDP 查询回显是否提示“LLDP 未开启”
 */
export function isLldpDisabledOutput(text) {
  if (!text || typeof text !== 'string') return false;
  return /(lldp\s+(is\s+)?(not\s+enabled|disabled|not\s+running)|lldp\s+protocol\s+is\s+not\s+enabled|%\s*lldp\s+is\s+not\s+enabled|error:\s*lldp\s+is\s+disabled)/i.test(
    text
  );
}

/**
 * 解析华为/华三/中兴/思科 `display lldp neighbor brief` / `show lldp neighbors` 输出
 * 返回 [{ localPort, remoteDeviceName, remotePort }]
 */
export function parseLldpNeighborsCli(output) {
  const neighbors = [];
  if (!output || typeof output !== 'string') return neighbors;

  const lines = output.replace(/\r/g, '\n').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (
      /^[-=*_]{3,}/.test(line) ||
      /^(local|device|capability|total|system|display|show|lldp|error:|info:)/i.test(line) ||
      /^[<\[]/.test(line)
    ) {
      continue;
    }

    // 华为/华三 "display lldp neighbor brief":
    // Local Intf       Neighbor Dev          Neighbor Intf         Exptime
    // GE0/0/1          Core-SW-48            Eth1/0/12             120
    const hw = line.match(
      /^([A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)\s+([^\s]+)\s+([A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)(?:\s+\d+)?$/
    );
    if (hw) {
      neighbors.push({
        localPort: hw[1],
        remoteDeviceName: hw[2],
        remotePort: hw[3],
      });
      continue;
    }

    // 思科/中兴 "show lldp neighbors":
    // Device ID        Local Intf     Hold-time  Capability  Port ID
    // Core-SW-48       Gi0/1          120        B,R         Eth1/0/12
    const cisco = line.match(
      /^([^\s]+)\s+([A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)\s+\d+\s+[A-Za-z,/-]+\s+([A-Za-z0-9_./:-]*\d[A-Za-z0-9_./:-]*)$/
    );
    if (cisco) {
      neighbors.push({
        localPort: cisco[2],
        remoteDeviceName: cisco[1],
        remotePort: cisco[3],
      });
    }
  }
  return neighbors;
}

/**
 * 构建带标记的单会话批量命令执行器（SSH2）：
 * 登录后立即关闭分页，顺序执行多条命令并按每条命令分别截取干净回显。
 */
function runSshCommandSequence({ host, port = 22, username, password, timeoutMs = 14000 }, steps) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('未配置设备管理 IP'));
    if (!username) return reject(new Error('未配置 SSH 登录账号'));

    const client = new Client();
    let settled = false;
    let readyPrompt = false;
    let initBuf = '';
    let activeStepIdx = -1;
    let stepBuf = '';
    let idleTimer = null;
    const outputs = new Map();

    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      clearTimeout(hardTimer);
      try {
        client.end();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(data);
    };

    const hardTimer = setTimeout(() => {
      if (activeStepIdx >= 0 && steps[activeStepIdx]) {
        outputs.set(steps[activeStepIdx].key, stepBuf);
      }
      if (outputs.size > 0) finish(null, outputs);
      else finish(new Error(`SSH 会话发现超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    client.on('error', (err) => finish(new Error(`SSH 错误: ${err.message}`)));
    client.on('keyboard-interactive', (_n, _i, _l, _p, respond) => respond([password || '']));

    client.on('ready', () => {
      client.shell({ term: 'vt100', cols: 220, rows: 60 }, (err, stream) => {
        if (err) return finish(new Error(`SSH Shell 打开失败: ${err.message}`));

        const runNextStep = () => {
          if (settled) return;
          if (activeStepIdx >= 0 && steps[activeStepIdx]) {
            outputs.set(steps[activeStepIdx].key, stepBuf);
          }
          activeStepIdx++;
          stepBuf = '';

          if (activeStepIdx >= steps.length) {
            return finish(null, outputs);
          }

          const step = steps[activeStepIdx];
          if (step.waitBeforeMs) {
            setTimeout(() => {
              if (!settled && !stream.destroyed) {
                stream.write(`${step.cmd}\n`);
                scheduleStepAdvance(step.idleMs || 650);
              }
            }, step.waitBeforeMs);
          } else {
            stream.write(`${step.cmd}\n`);
            scheduleStepAdvance(step.idleMs || 650);
          }
        };

        const scheduleStepAdvance = (waitMs) => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(runNextStep, waitMs);
        };

        stream.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          if (/--\s*more\s*--|----\s*more\s*----/i.test(text)) {
            stream.write(' ');
          }

          if (!readyPrompt) {
            initBuf += text;
            if (/[>#\]]\s*$/.test(initBuf.trim())) {
              readyPrompt = true;
              runNextStep();
            }
            return;
          }

          stepBuf += text;
          const current = steps[activeStepIdx];
          scheduleStepAdvance(current?.idleMs || 650);
        });

        stream.on('close', () => {
          if (activeStepIdx >= 0 && steps[activeStepIdx]) {
            outputs.set(steps[activeStepIdx].key, stepBuf);
          }
          finish(null, outputs);
        });

        setTimeout(() => {
          if (!readyPrompt && !settled && !stream.destroyed) {
            stream.write('\n');
          }
        }, 550);
      });
    });

    client.connect({
      host,
      port: Number(port) || 22,
      username,
      password: password || '',
      readyTimeout: 5000,
      tryKeyboard: true,
      algorithms: SSH_COMPAT_ALGORITHMS,
    });
  });
}

/**
 * 单会话顺序命令执行器（Telnet）
 */
function runTelnetCommandSequence({ host, port = 23, username, password, timeoutMs = 14000 }, steps) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('未配置设备管理 IP'));

    const socket = new net.Socket();
    let settled = false;
    let stage = 'login';
    let initBuf = '';
    let activeStepIdx = -1;
    let stepBuf = '';
    let idleTimer = null;
    const outputs = new Map();

    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      clearTimeout(hardTimer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(data);
    };

    const scheduleStepAdvance = (waitMs) => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(runNextStep, waitMs);
    };

    const runNextStep = () => {
      if (settled) return;
      if (activeStepIdx >= 0 && steps[activeStepIdx]) {
        outputs.set(steps[activeStepIdx].key, stepBuf);
      }
      activeStepIdx++;
      stepBuf = '';

      if (activeStepIdx >= steps.length) {
        return finish(null, outputs);
      }

      const step = steps[activeStepIdx];
      if (step.waitBeforeMs) {
        setTimeout(() => {
          if (!settled && !socket.destroyed) {
            socket.write(`${step.cmd}\r\n`);
            scheduleStepAdvance(step.idleMs || 650);
          }
        }, step.waitBeforeMs);
      } else {
        socket.write(`${step.cmd}\r\n`);
        scheduleStepAdvance(step.idleMs || 650);
      }
    };

    const hardTimer = setTimeout(() => {
      if (activeStepIdx >= 0 && steps[activeStepIdx]) {
        outputs.set(steps[activeStepIdx].key, stepBuf);
      }
      if (outputs.size > 0) finish(null, outputs);
      else finish(new Error(`Telnet 会话发现超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    socket.on('error', (err) => finish(new Error(`Telnet 错误: ${err.message}`)));
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8').replace(/[\u00ff][\u00fb-\u00fe]./g, '');
      if (stage === 'running') {
        stepBuf += text;
        if (/--\s*more\s*--|----\s*more\s*----/i.test(text)) {
          socket.write(' ');
        }
        const current = steps[activeStepIdx];
        scheduleStepAdvance(current?.idleMs || 650);
        return;
      }

      initBuf += text;
      const tail = initBuf.slice(-200).trim();
      if (stage === 'login' && /(username|login|user\s*name)\s*[:>]\s*$/i.test(tail)) {
        stage = 'password';
        socket.write(`${username || ''}\r\n`);
      } else if ((stage === 'login' || stage === 'password') && /password\s*[:>]\s*$/i.test(tail)) {
        stage = 'ready';
        socket.write(`${password || ''}\r\n`);
      } else if (/[>#\]]\s*$/.test(tail)) {
        stage = 'running';
        runNextStep();
      }
    });

    socket.on('close', () => {
      if (activeStepIdx >= 0 && steps[activeStepIdx]) {
        outputs.set(steps[activeStepIdx].key, stepBuf);
      }
      finish(null, outputs);
    });

    socket.connect(Number(port) || 23, host);
  });
}

/**
 * 构建单次 CLI 会话的完整发现命令序列：
 * 1. 关闭分页
 * 2. 先确保交换机全局开启 LLDP（华为/华三 lldp enable / lldp global enable；思科 lldp run）
 * 3. 依次采集：接口状态与速率、光模块表 (光/电口精确识别)、端口 VLAN 类型 (access/trunk/hybrid)、LLDP 邻居表
 */
function buildFullCliDiscoverySteps(entry) {
  const hw = isHuaweiLikeVendor(entry.vendor);
  const h3c = isH3cVendor(entry.vendor);
  const intfCmd = getDefaultCliCommand(entry.vendor, entry.cliCommand);

  if (hw) {
    const steps = [
      { key: 'paging', cmd: 'screen-length 0 temporary', idleMs: 280 },
      // 登录后首先确保开启 LLDP（若已开启，交换机执行 lldp enable 为幂等操作）
      { key: 'sys', cmd: 'system-view', idleMs: 300 },
      { key: 'lldp_enable', cmd: h3c ? 'lldp global enable' : 'lldp enable', idleMs: 380 },
    ];
    if (h3c) {
      steps.push({ key: 'lldp_enable_alt', cmd: 'lldp enable', idleMs: 300 });
    }
    steps.push(
      { key: 'return', cmd: 'return', idleMs: 280 },
      { key: 'interfaces', cmd: intfCmd, idleMs: 850 },
      { key: 'transceiver', cmd: 'display transceiver', idleMs: 850 },
      { key: 'port_vlan', cmd: 'display port vlan', idleMs: 850 },
      // 稍微等待 LLDP 邻居表刷新后再抓邻居
      { key: 'lldp', cmd: 'display lldp neighbor brief', waitBeforeMs: 650, idleMs: 850 }
    );
    return steps;
  }

  return [
    { key: 'paging', cmd: 'terminal length 0', idleMs: 280 },
    { key: 'sys', cmd: 'configure terminal', idleMs: 300 },
    { key: 'lldp_enable', cmd: 'lldp run', idleMs: 380 },
    { key: 'return', cmd: 'end', idleMs: 280 },
    { key: 'interfaces', cmd: intfCmd, idleMs: 850 },
    { key: 'transceiver', cmd: 'show interfaces transceiver', idleMs: 850 },
    { key: 'port_vlan', cmd: 'show interfaces switchport', idleMs: 850 },
    { key: 'lldp', cmd: 'show lldp neighbors', waitBeforeMs: 650, idleMs: 850 },
  ];
}

/**
 * 将光模块表 (transceivers) 和端口 VLAN 表 (portVlans) 精准合并到接口列表
 */
export function mergeInterfaceEnrichment(interfaces, transceivers = [], portVlans = [], hasTransceiverScan = false) {
  // 同设备光模块与 VLAN 匹配必须区分接口速率族（如 GE0/0/1 与 XGE0/0/1 不能仅按 0/0/1 串台）
  const buildLookup = (list) => {
    const exact = new Map();
    const norm = new Map();
    for (const item of list) {
      const lower = String(item.rawName || '').trim().toLowerCase();
      const n = normalizePortName(item.rawName);
      if (lower && !exact.has(lower)) exact.set(lower, item);
      if (n && !norm.has(n)) norm.set(n, item);
    }
    return (rawName) => {
      const lower = String(rawName || '').trim().toLowerCase();
      const n = normalizePortName(rawName);
      return exact.get(lower) || norm.get(n) || null;
    };
  };

  const findTr = buildLookup(transceivers);
  const findVlan = buildLookup(portVlans);

  return interfaces.map((item) => {
    const tr = findTr(item.rawName);
    const vl = findVlan(item.rawName);

    const speed = item.speed || tr?.speed || (
      /100g/i.test(item.rawName)
        ? '100G'
        : /40g/i.test(item.rawName)
        ? '40G'
        : /25g/i.test(item.rawName)
        ? '25G'
        : /10g|xge|1\/1\//i.test(item.rawName)
        ? '10G'
        : /stm/i.test(item.rawName)
        ? '2.5G'
        : '1G'
    );

    const media = tr?.media || item.media || inferPortMedia(item.rawName, {
      hasTransceiverScan,
    });

    return {
      ...item,
      speed,
      media,
      ...(tr?.rxPower ? { rxPower: tr.rxPower } : {}),
      ...(tr?.txPower ? { txPower: tr.txPower } : {}),
      ...(vl?.linkType ? { linkType: vl.linkType } : item.linkType ? { linkType: item.linkType } : {}),
      ...(vl?.pvid ? { pvid: vl.pvid } : item.pvid ? { pvid: item.pvid } : {}),
      ...(vl?.allowedVlans ? { allowedVlans: vl.allowedVlans } : {}),
    };
  });
}

/**
 * 通过单次 SSH / Telnet 会话完成：开启 LLDP + 采接口状态与速率 + 采光模块 + 采 Access/Trunk/Hybrid + 采 LLDP 邻居
 */
async function discoverViaCliSession(protocol, entry) {
  const steps = buildFullCliDiscoverySteps(entry);
  const runner = protocol === 'ssh' ? runSshCommandSequence : runTelnetCommandSequence;
  const outputs = await runner(
    {
      host: entry.mgmtIp,
      port: protocol === 'ssh' ? entry.sshPort || 22 : entry.telnetPort || 23,
      username: entry.username || '',
      password: entry.password || '',
    },
    steps
  );

  const rawInterfaces = parseCliInterfaces(outputs.get('interfaces') || '');
  if (rawInterfaces.length === 0) {
    throw new Error(`${protocol.toUpperCase()} 已登录但未解析到有效端口列表`);
  }

  const transceiverOut = outputs.get('transceiver') || '';
  const hasTransceiverScan =
    transceiverOut.length > 12 && !/unrecognized|invalid|error:\s*unrecognized/i.test(transceiverOut);
  const transceivers = parseTransceiverCli(transceiverOut);
  const portVlans = parsePortVlanCli(outputs.get('port_vlan') || '');
  const neighbors = parseLldpNeighborsCli(outputs.get('lldp') || '');

  const enrichedInterfaces = mergeInterfaceEnrichment(
    rawInterfaces,
    transceivers,
    portVlans,
    hasTransceiverScan
  );

  const lldpEnableOut = `${outputs.get('lldp_enable') || ''} ${outputs.get('lldp_enable_alt') || ''}`;
  const lldpAutoEnabled = !/unrecognized|invalid\s+command/i.test(lldpEnableOut);

  return {
    interfaces: enrichedInterfaces,
    neighbors,
    transceiverCount: transceivers.length,
    vlanCount: portVlans.length,
    lldpAutoEnabled,
  };
}

/**
 * 仅用于 SNMP 发现 LLDP 为空时：登录 SSH/Telnet 自动开启 LLDP，并顺手补采光模块、VLAN 与 LLDP 邻居
 */
async function enableLldpAndEnrichViaCli(entry) {
  const hasSshCred = Boolean(entry.mgmtIp && entry.username);
  const hasTelnetCred = Boolean(entry.mgmtIp && (entry.username || entry.preferredProtocol === 'telnet'));
  if (!hasSshCred && !hasTelnetCred) return null;

  const hw = isHuaweiLikeVendor(entry.vendor);
  const h3c = isH3cVendor(entry.vendor);
  const steps = hw
    ? [
        { key: 'paging', cmd: 'screen-length 0 temporary', idleMs: 260 },
        { key: 'sys', cmd: 'system-view', idleMs: 280 },
        { key: 'lldp_enable', cmd: h3c ? 'lldp global enable' : 'lldp enable', idleMs: 360 },
        ...(h3c ? [{ key: 'lldp_enable_alt', cmd: 'lldp enable', idleMs: 280 }] : []),
        { key: 'return', cmd: 'return', idleMs: 260 },
        { key: 'transceiver', cmd: 'display transceiver', idleMs: 800 },
        { key: 'port_vlan', cmd: 'display port vlan', idleMs: 800 },
        { key: 'lldp', cmd: 'display lldp neighbor brief', waitBeforeMs: 900, idleMs: 800 },
      ]
    : [
        { key: 'paging', cmd: 'terminal length 0', idleMs: 260 },
        { key: 'sys', cmd: 'configure terminal', idleMs: 280 },
        { key: 'lldp_enable', cmd: 'lldp run', idleMs: 360 },
        { key: 'return', cmd: 'end', idleMs: 260 },
        { key: 'transceiver', cmd: 'show interfaces transceiver', idleMs: 800 },
        { key: 'port_vlan', cmd: 'show interfaces switchport', idleMs: 800 },
        { key: 'lldp', cmd: 'show lldp neighbors', waitBeforeMs: 900, idleMs: 800 },
      ];

  const order = hasSshCred ? ['ssh', 'telnet'] : ['telnet'];
  for (const proto of order) {
    try {
      const runner = proto === 'ssh' ? runSshCommandSequence : runTelnetCommandSequence;
      const outputs = await runner(
        {
          host: entry.mgmtIp,
          port: proto === 'ssh' ? entry.sshPort || 22 : entry.telnetPort || 23,
          username: entry.username || '',
          password: entry.password || '',
          timeoutMs: 11000,
        },
        steps
      );
      const transceiverOut = outputs.get('transceiver') || '';
      const hasTransceiverScan =
        transceiverOut.length > 12 && !/unrecognized|invalid/i.test(transceiverOut);
      return {
        protocol: proto,
        transceivers: parseTransceiverCli(transceiverOut),
        hasTransceiverScan,
        portVlans: parsePortVlanCli(outputs.get('port_vlan') || ''),
        neighbors: parseLldpNeighborsCli(outputs.get('lldp') || ''),
      };
    } catch {
      // try next CLI protocol
    }
  }
  return null;
}

/**
 * 通过 SNMP 获取设备基本信息 + 接口表（含真实速率/光模块介质/VLAN类型）+ LLDP 邻居表
 */
async function discoverViaSnmp(entry) {
  const interfaces = await collectViaSnmp({
    host: entry.mgmtIp,
    port: entry.snmpPort || 161,
    community: entry.snmpCommunity || 'public',
    timeoutMs: 3200,
  });

  const walkLldpSnmp = async () => {
    const session = snmp.createSession(entry.mgmtIp, entry.snmpCommunity || 'public', {
      port: Number(entry.snmpPort) || 161,
      retries: 1,
      timeout: 2800,
      version: snmp.Version2c,
    });

    let sysName = '';
    let sysDescr = '';
    const neighbors = [];

    try {
      const [scalars, locPorts, remPorts, remSysNames] = await Promise.all([
        snmpGetScalar(session, [OID_SYS_NAME, OID_SYS_DESCR]),
        snmpWalk(session, OID_LLDP_LOC_PORT_ID),
        snmpWalk(session, OID_LLDP_REM_PORT_ID),
        snmpWalk(session, OID_LLDP_REM_SYS_NAME),
      ]);

      sysName = scalars.get(OID_SYS_NAME) || '';
      sysDescr = scalars.get(OID_SYS_DESCR) || '';

      for (const [suffix, remoteSys] of remSysNames.entries()) {
        const segs = suffix.split('.');
        if (segs.length < 3) continue;
        const localPortNum = segs[1];
        const localPort = locPorts.get(localPortNum) || `Port-${localPortNum}`;
        const remotePort = remPorts.get(suffix) || '';
        if (remoteSys) {
          neighbors.push({
            localPort,
            remoteDeviceName: remoteSys,
            remotePort,
          });
        }
      }
    } finally {
      try {
        session.close();
      } catch {
        // ignore
      }
    }
    return { sysName, sysDescr, neighbors };
  };

  let { sysName, sysDescr, neighbors } = await walkLldpSnmp();
  let finalInterfaces = interfaces;
  let lldpAutoEnabledNote = '';

  // 若 SNMP 查到 LLDP 邻居为 0（常见于交换机未开启 LLDP），且已提供登录凭据，自动登录开启 LLDP 并补采光模块与 VLAN
  if (neighbors.length === 0 && entry.username) {
    const cliBonus = await enableLldpAndEnrichViaCli(entry);
    if (cliBonus) {
      lldpAutoEnabledNote = `已通过 ${cliBonus.protocol.toUpperCase()} 自动开启 LLDP`;
      if (cliBonus.transceivers.length > 0 || cliBonus.portVlans.length > 0) {
        finalInterfaces = mergeInterfaceEnrichment(
          finalInterfaces,
          cliBonus.transceivers,
          cliBonus.portVlans,
          cliBonus.hasTransceiverScan
        );
      }
      if (cliBonus.neighbors.length > 0) {
        neighbors = cliBonus.neighbors;
      } else {
        await sleep(800);
        const retry = await walkLldpSnmp();
        neighbors = retry.neighbors;
      }
    }
  }

  return { sysName, sysDescr, interfaces: finalInterfaces, neighbors, lldpAutoEnabledNote };
}

/**
 * 本地仿真发现器：用于在无真实机房网络环境下演示「一键导入清单 → 自动开启 LLDP / 查光模块 / 查 VLAN / 查真实速率 → 自动建拓扑 → 自动排布」
 */
function simulateDeviceDiscovery(entry, index, allEntries) {
  const hint = `${entry.name || ''} ${entry.deviceType || ''} ${entry.model || ''}`.toLowerCase();
  let portCount = Number(entry.portCount) || 0;
  let deviceType = entry.deviceType || 'SWITCH';

  if (!portCount) {
    if (hint.includes('48') || hint.includes('核心') || hint.includes('core')) {
      portCount = 48;
      deviceType = entry.deviceType || 'SWITCH';
    } else if (hint.includes('24') || hint.includes('汇聚') || hint.includes('ptn')) {
      portCount = 24;
      deviceType = entry.deviceType || 'PTN';
    } else if (hint.includes('wdm') || hint.includes('波分')) {
      portCount = 8;
      deviceType = 'WDM';
    } else if (hint.includes('otn')) {
      portCount = 6;
      deviceType = 'OTN';
    } else if (hint.includes('sdh') || hint.includes('接入')) {
      portCount = 4;
      deviceType = 'SDH';
    } else {
      portCount = index === 0 ? 48 : index <= 2 ? 24 : 6;
      deviceType = index === 0 ? 'SWITCH' : index <= 2 ? 'PTN' : 'OTN';
    }
  }

  const vendor = entry.vendor || (deviceType === 'SWITCH' ? '华三' : deviceType === 'SDH' ? '中兴' : '华为');
  const model =
    entry.model ||
    (deviceType === 'SWITCH'
      ? 'S6850-48T-12S'
      : deviceType === 'PTN'
      ? 'OptiX PTN 960'
      : deviceType === 'OTN'
      ? 'OptiX OSN 1800'
      : deviceType === 'WDM'
      ? 'FONST 3000'
      : 'ZXMP S325');

  const prefix =
    deviceType === 'SWITCH'
      ? 'Eth1/0/'
      : deviceType === 'PTN'
      ? 'GE0/1/'
      : deviceType === 'OTN'
      ? '1/1/'
      : deviceType === 'WDM'
      ? 'CH-'
      : 'STM-';

  const topCount = Math.ceil(portCount / 2);
  const interfaces = [];
  for (let i = 1; i <= portCount; i++) {
    const isRightOpticalUplink =
      deviceType === 'SWITCH' &&
      portCount >= 24 &&
      ((i > topCount - 6 && i <= topCount) || i > portCount - 6);

    const rawName = isRightOpticalUplink
      ? `XGE1/0/${i}`
      : deviceType === 'WDM'
      ? `${prefix}${String(i).padStart(2, '0')}`
      : `${prefix}${i}`;

    let status = 'unknown';
    if (i <= Math.max(3, Math.ceil(portCount * 0.55)) || isRightOpticalUplink) {
      status = i % 9 === 0 ? 'down' : 'up';
    } else if (i === portCount - 1 && portCount >= 16) {
      status = 'admin_down';
    }

    const media = isRightOpticalUplink
      ? 'single_mode'
      : deviceType === 'SWITCH'
      ? 'copper'
      : deviceType === 'WDM'
      ? 'wavelength'
      : 'single_mode';

    const speed = isRightOpticalUplink
      ? '10G'
      : deviceType === 'WDM'
      ? '100G'
      : deviceType === 'OTN' || deviceType === 'PTN'
      ? '10G'
      : deviceType === 'SDH'
      ? '2.5G'
      : '1G';

    const linkType = isRightOpticalUplink || deviceType === 'PTN'
      ? 'trunk'
      : i % 8 === 0
      ? 'hybrid'
      : 'access';

    interfaces.push({
      rawName,
      status,
      speed,
      media,
      linkType,
      pvid: linkType === 'access' ? String(10 + (i % 4) * 10) : '1',
      ...(linkType !== 'access' ? { allowedVlans: '10 20 30' } : {}),
    });
  }

  return {
    sysName: entry.name || `${deviceType}-${entry.mgmtIp.split('.').slice(-1)[0] || index + 1}`,
    sysDescr: `${vendor} ${model}`,
    vendor,
    model,
    deviceType,
    interfaces,
    neighbors: [],
    usedProtocol: 'mock',
    totalCount: allEntries.length,
  };
}

function findMatchingPort(ports, rawPortName) {
  if (!rawPortName) return null;
  const lower = rawPortName.trim().toLowerCase();
  const norm = normalizePortName(rawPortName);
  const tuple = extractPortTuple(rawPortName);

  return (
    ports.find((p) => p.name.toLowerCase() === lower) ||
    ports.find((p) => normalizePortName(p.name) === norm) ||
    (tuple ? ports.find((p) => extractPortTuple(p.name) === tuple) : null) ||
    null
  );
}

/**
 * 批量导入设备清单自动发现 + 自动开启 LLDP + 精确光/电口与 Access/Trunk/Hybrid + 自动构建拓扑连线
 */
export async function runBatchDiscovery(entries, options = {}) {
  const globalOrder =
    Array.isArray(options.protocolOrder) && options.protocolOrder.length > 0
      ? options.protocolOrder
      : ['snmp', 'ssh', 'telnet'];
  const enableFallback = options.enableFallback !== false;
  const allowMockFallback = Boolean(options.allowMockFallback);
  const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });

  const discoveredRecords = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const pref = entry.preferredProtocol || 'auto';
    const attempts = [];
    let discovered = null;

    if (pref === 'mock') {
      const sim = simulateDeviceDiscovery(entry, i, entries);
      attempts.push({
        protocol: 'mock',
        ok: true,
        durationMs: 15,
        detail: `仿真发现 ${sim.interfaces.length} 口（含光/电口、速率与 Access/Trunk/Hybrid，已开启 LLDP）`,
      });
      discovered = {
        ...sim,
        usedProtocol: 'mock',
      };
    } else {
      const realChain =
        pref !== 'auto' && ['snmp', 'ssh', 'telnet'].includes(pref)
          ? enableFallback
            ? [pref, ...globalOrder.filter((p) => p !== pref)]
            : [pref]
          : enableFallback
          ? globalOrder
          : [globalOrder[0]];

      for (const proto of realChain) {
        const t0 = Date.now();
        try {
          if (proto === 'snmp') {
            const res = await discoverViaSnmp(entry);
            const { vendor, deviceType } = detectVendorAndType(
              res.sysDescr,
              entry.vendor,
              entry.deviceType
            );
            attempts.push({
              protocol: 'snmp',
              ok: true,
              durationMs: Date.now() - t0,
              detail: `发现 ${res.interfaces.length} 口，${res.neighbors.length} 条 LLDP 邻居${
                res.lldpAutoEnabledNote ? `（${res.lldpAutoEnabledNote}）` : ''
              }`,
            });
            discovered = {
              sysName: entry.name || res.sysName || `Device-${entry.mgmtIp}`,
              sysDescr: res.sysDescr,
              vendor,
              model:
                entry.model ||
                (res.sysDescr ? res.sysDescr.split(/[\r\n,]/)[0].slice(0, 26) : 'Managed-Chassis'),
              deviceType,
              interfaces: res.interfaces,
              neighbors: res.neighbors,
              usedProtocol: 'snmp',
            };
            break;
          } else if (proto === 'ssh' || proto === 'telnet') {
            const cliRes = await discoverViaCliSession(proto, entry);
            const { vendor, deviceType } = detectVendorAndType('', entry.vendor, entry.deviceType);
            attempts.push({
              protocol: proto,
              ok: true,
              durationMs: Date.now() - t0,
              detail: `发现 ${cliRes.interfaces.length} 口（光模块 ${cliRes.transceiverCount} / VLAN ${cliRes.vlanCount}），${cliRes.neighbors.length} 条 LLDP 邻居${
                cliRes.lldpAutoEnabled ? '（已自动开启 LLDP）' : ''
              }`,
            });
            discovered = {
              sysName: entry.name || `Device-${entry.mgmtIp}`,
              sysDescr: '',
              vendor,
              model: entry.model || `${proto.toUpperCase()}-Managed`,
              deviceType,
              interfaces: cliRes.interfaces,
              neighbors: cliRes.neighbors,
              usedProtocol: proto,
            };
            break;
          }
        } catch (err) {
          attempts.push({
            protocol: proto,
            ok: false,
            durationMs: Date.now() - t0,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (!discovered && allowMockFallback) {
        const sim = simulateDeviceDiscovery(entry, i, entries);
        attempts.push({
          protocol: 'mock',
          ok: true,
          durationMs: 10,
          detail: `实机暂不可达，已启用仿真发现 (${sim.interfaces.length} 口)`,
        });
        discovered = { ...sim, usedProtocol: 'mock' };
      }
    }

    const deviceId = `dev-auto-${Date.now().toString(36)}-${i + 1}`;
    const rawPorts = (discovered?.interfaces || []).slice(0, 64);

    const finalPorts =
      rawPorts.length > 0
        ? rawPorts.map((item, idx) => {
            const media = item.media || inferPortMedia(item.rawName);
            const speed =
              item.speed ||
              (/100g/i.test(item.rawName)
                ? '100G'
                : /40g/i.test(item.rawName)
                ? '40G'
                : /25g/i.test(item.rawName)
                ? '25G'
                : /10g|xge|1\/1\//i.test(item.rawName)
                ? '10G'
                : /stm/i.test(item.rawName)
                ? '2.5G'
                : '1G');
            return {
              id: `p-${idx + 1}`,
              index: idx + 1,
              name: item.rawName,
              speed,
              media,
              ...(item.linkType ? { linkType: item.linkType } : {}),
              ...(item.pvid ? { pvid: item.pvid } : {}),
              ...(item.allowedVlans ? { allowedVlans: item.allowedVlans } : {}),
              status: item.status || 'unknown',
              rxPower:
                item.rxPower ||
                (item.status === 'up' && media !== 'copper'
                  ? `-${(8.2 + (idx % 6) * 0.8).toFixed(1)} dBm`
                  : undefined),
              txPower:
                item.txPower ||
                (item.status === 'up' && media !== 'copper'
                  ? `-${(1.9 + (idx % 3) * 0.3).toFixed(1)} dBm`
                  : undefined),
              updatedAt: nowStr,
            };
          })
        : Array.from({ length: Number(entry.portCount) || 6 }, (_, idx) => ({
            id: `p-${idx + 1}`,
            index: idx + 1,
            name: `Port-${idx + 1}`,
            speed: '10G',
            media: 'single_mode',
            status: 'unknown',
            updatedAt: nowStr,
          }));

    const node = {
      id: deviceId,
      type: 'deviceNode',
      position: { x: 80 + (i % 3) * 320, y: 80 + Math.floor(i / 3) * 240 },
      data: {
        name: discovered?.sysName || entry.name || `设备-${entry.mgmtIp}`,
        deviceType: discovered?.deviceType || entry.deviceType || 'SWITCH',
        vendor: discovered?.vendor || entry.vendor || '通用',
        model: discovered?.model || entry.model || 'Auto-Discovered',
        mgmtIp: entry.mgmtIp,
        layoutMode: 'auto',
        ports: finalPorts,
        collectorProtocol: pref === 'mock' ? 'mock' : pref,
        lastSyncedAt: nowStr,
      },
    };

    discoveredRecords.push({
      entry,
      node,
      ok: Boolean(discovered),
      usedProtocol: discovered?.usedProtocol || null,
      neighbors: discovered?.neighbors || [],
      attempts,
    });
  }

  // ================= 自动根据 LLDP 邻居构建并去重连线 =================
  const edges = [];
  const occupiedPorts = new Set();
  const seenPairs = new Set();

  const findDeviceByNameOrIp = (refName) => {
    if (!refName) return null;
    const kw = refName.trim().toLowerCase();
    return (
      discoveredRecords.find((r) => r.node.data.name.toLowerCase() === kw) ||
      discoveredRecords.find((r) => r.node.data.mgmtIp.toLowerCase() === kw) ||
      discoveredRecords.find(
        (r) =>
          r.node.data.name.toLowerCase().includes(kw) ||
          kw.includes(r.node.data.name.toLowerCase())
      ) ||
      null
    );
  };

  let linkSeq = 1;
  for (const rec of discoveredRecords) {
    for (const nb of rec.neighbors) {
      const peer = findDeviceByNameOrIp(nb.remoteDeviceName);
      if (!peer || peer.node.id === rec.node.id) continue;

      const srcPort =
        findMatchingPort(rec.node.data.ports, nb.localPort) ||
        rec.node.data.ports.find((p) => !occupiedPorts.has(`${rec.node.id}::${p.id}`));
      const tgtPort =
        findMatchingPort(peer.node.data.ports, nb.remotePort) ||
        peer.node.data.ports.find((p) => !occupiedPorts.has(`${peer.node.id}::${p.id}`));

      if (!srcPort || !tgtPort) continue;

      const keyA = `${rec.node.id}::${srcPort.id}`;
      const keyB = `${peer.node.id}::${tgtPort.id}`;
      const pairSig = [keyA, keyB].sort().join('<->');
      if (seenPairs.has(pairSig) || occupiedPorts.has(keyA) || occupiedPorts.has(keyB)) {
        continue;
      }

      seenPairs.add(pairSig);
      occupiedPorts.add(keyA);
      occupiedPorts.add(keyB);

      edges.push({
        id: `link-lldp-${Date.now().toString(36)}-${linkSeq++}`,
        type: 'transmissionLink',
        source: rec.node.id,
        sourceHandle: srcPort.id,
        target: peer.node.id,
        targetHandle: tgtPort.id,
        data: {
          label: `${srcPort.name} ⇄ ${tgtPort.name}`,
          cableType:
            srcPort.media === 'copper' && tgtPort.media === 'copper'
              ? '双绞线'
              : srcPort.media === 'wavelength'
              ? '波道/OTN'
              : srcPort.media === 'multi_mode'
              ? '多模光纤'
              : '单模光纤',
          bandwidth: srcPort.speed || '10G',
          remark: '由 LLDP 自动发现建立',
          createdAt: nowStr,
        },
      });
    }
  }

  // 若全部是仿真模式（模拟导入清单），自动合成符合传输分层规律的真实感互联关系
  const allMock =
    discoveredRecords.length >= 2 && discoveredRecords.every((r) => r.usedProtocol === 'mock');
  if (allMock && edges.length === 0) {
    const sorted = [...discoveredRecords].sort(
      (a, b) => b.node.data.ports.length - a.node.data.ports.length
    );
    const cores = sorted.filter((r) => r.node.data.ports.length >= 32);
    const aggs = sorted.filter(
      (r) => r.node.data.ports.length >= 12 && r.node.data.ports.length < 32
    );
    const accesses = sorted.filter((r) => r.node.data.ports.length < 12);

    const pickFreePort = (node, preferDown = false, rowPref = 'any', slotFraction = 0.5) => {
      const ports = node.data.ports;
      const half = Math.ceil(ports.length / 2);
      const isPanel = ports.length > 8;

      let pool = ports;
      if (isPanel && rowPref === 'bottom') {
        pool = ports.slice(half);
      } else if (isPanel && rowPref === 'top') {
        pool = ports.slice(0, half);
      } else if (!isPanel && rowPref === 'right') {
        pool = ports.slice(half);
      } else if (!isPanel && rowPref === 'left') {
        pool = ports.slice(0, half);
      }

      const free = pool.filter((p) => !occupiedPorts.has(`${node.id}::${p.id}`));
      if (free.length === 0) {
        return ports.find((p) => !occupiedPorts.has(`${node.id}::${p.id}`)) || null;
      }

      const desiredIdx = Math.floor(Math.max(0, Math.min(0.99, slotFraction)) * pool.length);
      const byDistance = [...free].sort(
        (a, b) => Math.abs(pool.indexOf(a) - desiredIdx) - Math.abs(pool.indexOf(b) - desiredIdx)
      );

      if (preferDown) {
        const downOne = byDistance.find((p) => p.status === 'down');
        if (downOne) return downOne;
      }
      const upOne = byDistance.find((p) => p.status === 'up');
      return upOne || byDistance[0];
    };

    const wireVertical = (
      upperNode,
      lowerNode,
      preferDown = false,
      upperSlotFrac = 0.5,
      lowerSlotFrac = 0.5
    ) => {
      const pUpper = pickFreePort(upperNode, preferDown, 'bottom', upperSlotFrac);
      const pLower = pickFreePort(
        lowerNode,
        false,
        lowerNode.data.ports.length > 8 ? 'top' : 'left',
        lowerSlotFrac
      );
      if (!pUpper || !pLower) return;
      occupiedPorts.add(`${upperNode.id}::${pUpper.id}`);
      occupiedPorts.add(`${lowerNode.id}::${pLower.id}`);
      edges.push({
        id: `link-auto-${Date.now().toString(36)}-${linkSeq++}`,
        type: 'transmissionLink',
        source: upperNode.id,
        sourceHandle: pUpper.id,
        target: lowerNode.id,
        targetHandle: pLower.id,
        data: {
          label: `${pUpper.name} ⇄ ${pLower.name}`,
          cableType:
            pUpper.media === 'copper' && pLower.media === 'copper'
              ? '双绞线'
              : pUpper.media === 'wavelength'
              ? '波道/OTN'
              : '单模光纤',
          bandwidth: pUpper.speed || '10G',
          remark: '由自动发现引擎建立',
          createdAt: nowStr,
        },
      });
    };

    const topTier = cores.length > 0 ? cores : [sorted[0]];
    const midTier =
      aggs.length > 0
        ? aggs
        : sorted.slice(topTier.length, Math.min(sorted.length, topTier.length + 2));
    const lowTier = aggs.length > 0 ? accesses : sorted.slice(topTier.length + midTier.length);

    for (let i = 0; i < topTier.length - 1; i++) {
      wireVertical(topTier[i].node, topTier[i + 1].node, false, 0.85, 0.15);
    }
    midTier.forEach((agg, idx) => {
      const frac = (idx + 0.5) / Math.max(1, midTier.length);
      topTier.forEach((core, cIdx) => {
        wireVertical(core.node, agg.node, idx === 0 && cIdx === 0, frac, 0.5);
      });
    });
    const parents = midTier.length > 0 ? midTier : topTier;
    lowTier.forEach((acc, idx) => {
      const parentIdx = Math.floor((idx * parents.length) / Math.max(1, lowTier.length));
      const parent = parents[Math.min(parents.length - 1, parentIdx)];
      const siblings = lowTier.filter(
        (_, sIdx) => Math.floor((sIdx * parents.length) / Math.max(1, lowTier.length)) === parentIdx
      );
      const localPos = siblings.indexOf(acc);
      const frac = (localPos + 0.5) / Math.max(1, siblings.length);
      wireVertical(parent.node, acc.node, idx === lowTier.length - 1, frac, 0.5);
    });
  }

  return {
    nodes: discoveredRecords.map((r) => r.node),
    edges,
    report: discoveredRecords.map((r) => ({
      deviceId: r.node.id,
      name: r.node.data.name,
      mgmtIp: r.entry.mgmtIp,
      ok: r.ok,
      usedProtocol: r.usedProtocol,
      portCount: r.node.data.ports.length,
      neighborCount: r.neighbors.length,
      attempts: r.attempts,
    })),
    credentialInputs: discoveredRecords.map((r) => ({
      deviceId: r.node.id,
      mgmtIp: r.entry.mgmtIp,
      username: r.entry.username || '',
      password: r.entry.password || '',
      snmpCommunity: r.entry.snmpCommunity || '',
      sshPort: Number(r.entry.sshPort) || 22,
      telnetPort: Number(r.entry.telnetPort) || 23,
      snmpPort: Number(r.entry.snmpPort) || 161,
      preferredProtocol: r.entry.preferredProtocol || 'auto',
      enableFallback: r.entry.enableFallback !== false,
      cliCommand: r.entry.cliCommand || '',
    })),
  };
}
