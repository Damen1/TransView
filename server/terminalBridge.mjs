import net from 'node:net';
import { Client } from 'ssh2';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;

function stripAndNegotiateTelnet(buf, socket) {
  const out = [];
  const replies = [];
  let i = 0;

  while (i < buf.length) {
    if (buf[i] === IAC && i + 1 < buf.length) {
      const cmd = buf[i + 1];
      if (cmd === IAC) {
        out.push(IAC);
        i += 2;
      } else if ((cmd === DO || cmd === DONT || cmd === WILL || cmd === WONT) && i + 2 < buf.length) {
        const opt = buf[i + 2];
        if (cmd === DO) replies.push(IAC, WONT, opt);
        else if (cmd === WILL) replies.push(IAC, DONT, opt);
        i += 3;
      } else if (cmd === SB) {
        let j = i + 2;
        while (j + 1 < buf.length && !(buf[j] === IAC && buf[j + 1] === SE)) {
          j++;
        }
        i = j + 2;
      } else {
        i += 2;
      }
    } else {
      out.push(buf[i]);
      i++;
    }
  }

  if (replies.length > 0 && !socket.destroyed) {
    socket.write(Buffer.from(replies));
  }
  return Buffer.from(out).toString('utf8');
}

/**
 * 交互式 SSH2 终端会话
 */
function openSshSession({ host, port = 22, username, password, cols = 110, rows = 30 }, hooks) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('未配置设备维护 IP'));
    if (!username) return reject(new Error('未配置 SSH 登录账号'));

    const client = new Client();
    let ready = false;
    let shellStream = null;

    const connectTimer = setTimeout(() => {
      if (!ready) {
        try {
          client.end();
        } catch {
          // ignore
        }
        reject(new Error(`SSH 连接超时 (${host}:${port})`));
      }
    }, 6500);

    client.on('error', (err) => {
      clearTimeout(connectTimer);
      if (!ready) {
        reject(new Error(`SSH 错误: ${err.message}`));
      } else {
        hooks.onData(`\r\n[SSH 连接异常] ${err.message}\r\n`);
        hooks.onClose('SSH 会话异常中断');
      }
    });

    client.on('keyboard-interactive', (_name, _instr, _lang, _prompts, respond) => {
      respond([password || '']);
    });

    client.on('ready', () => {
      client.shell({ term: 'xterm', cols, rows }, (err, stream) => {
        clearTimeout(connectTimer);
        if (err) {
          try {
            client.end();
          } catch {
            // ignore
          }
          return reject(new Error(`打开 SSH 交互终端失败: ${err.message}`));
        }

        ready = true;
        shellStream = stream;

        stream.on('data', (chunk) => {
          hooks.onData(chunk.toString('utf8'));
        });

        stream.on('close', () => {
          hooks.onClose('SSH 会话已关闭');
          try {
            client.end();
          } catch {
            // ignore
          }
        });

        resolve({
          protocol: 'ssh',
          write(input) {
            if (shellStream && !shellStream.destroyed) {
              shellStream.write(input);
            }
          },
          resize(nextCols, nextRows) {
            try {
              shellStream?.setWindow(nextRows, nextCols, 0, 0);
            } catch {
              // ignore
            }
          },
          close() {
            try {
              shellStream?.end();
              client.end();
            } catch {
              // ignore
            }
          },
        });
      });
    });

    client.connect({
      host,
      port: Number(port) || 22,
      username,
      password: password || '',
      readyTimeout: 6000,
      tryKeyboard: true,
      algorithms: {
        kex: [
          'curve25519-sha256',
          'ecdh-sha2-nistp256',
          'diffie-hellman-group-exchange-sha256',
          'diffie-hellman-group14-sha256',
          'diffie-hellman-group14-sha1',
          'diffie-hellman-group1-sha1',
        ],
        cipher: [
          'aes128-gcm@openssh.com',
          'aes128-ctr',
          'aes256-ctr',
          'aes128-cbc',
          '3des-cbc',
        ],
      },
    });
  });
}

/**
 * 交互式 Telnet 终端会话（支持自动填充账号密码 + 实时双向交互）
 */
function openTelnetSession({ host, port = 23, username, password }, hooks) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('未配置设备维护 IP'));

    const socket = new net.Socket();
    let connected = false;
    let userSent = false;
    let passSent = false;
    let recentBuf = '';

    const connectTimer = setTimeout(() => {
      if (!connected) {
        socket.destroy();
        reject(new Error(`Telnet 连接超时 (${host}:${port})`));
      }
    }, 6000);

    socket.on('error', (err) => {
      clearTimeout(connectTimer);
      if (!connected) {
        reject(new Error(`Telnet 错误: ${err.message}`));
      } else {
        hooks.onData(`\r\n[Telnet 连接异常] ${err.message}\r\n`);
        hooks.onClose('Telnet 连接中断');
      }
    });

    socket.on('connect', () => {
      clearTimeout(connectTimer);
      connected = true;
      resolve({
        protocol: 'telnet',
        write(input) {
          if (!socket.destroyed) {
            socket.write(input);
          }
        },
        resize() {
          // Telnet NAWS optional
        },
        close() {
          try {
            socket.destroy();
          } catch {
            // ignore
          }
        },
      });
    });

    socket.on('data', (chunk) => {
      const text = stripAndNegotiateTelnet(chunk, socket);
      if (!text) return;
      hooks.onData(text);

      recentBuf = (recentBuf + text).slice(-240);
      if (!userSent && username && /(username|login|user\s*name)\s*[:>]\s*$/i.test(recentBuf.trim())) {
        userSent = true;
        socket.write(`${username}\r\n`);
      } else if (!passSent && password && /password\s*[:>]\s*$/i.test(recentBuf.trim())) {
        passSent = true;
        socket.write(`${password}\r\n`);
      }
    });

    socket.on('close', () => {
      if (connected) {
        hooks.onClose('Telnet 会话已断开');
      }
    });

    socket.connect(Number(port) || 23, host);
  });
}

/**
 * 交互式模拟交换机 CLI（无真机或演示模式下，基于画布真实设备与端口数据响应命令）
 */
function openMockSession(deviceNode, hooks) {
  const data = deviceNode?.data || {};
  const devName = data.name || 'Switch-Demo';
  const promptBase = devName.replace(/\s+/g, '-');
  let sysView = false;
  let currentIntf = null;
  let lineBuffer = '';

  const getPrompt = () => {
    if (currentIntf) return `[${promptBase}-${currentIntf.name}] `;
    if (sysView) return `[${promptBase}] `;
    return `<${promptBase}> `;
  };

  const welcome = [
    `Connected to ${devName} (${data.mgmtIp || '127.0.0.1'}) [本地仿真 CLI 模式]`,
    `Vendor: ${data.vendor || '通用'} ${data.model || ''} | Ports: ${(data.ports || []).length}`,
    `提示: 可输入 display interface brief / display transceiver / display version / system-view / help`,
    '',
  ].join('\r\n');

  setTimeout(() => {
    hooks.onData(`${welcome}${getPrompt()}`);
  }, 60);

  function executeCommand(rawCmd) {
    const cmd = rawCmd.trim();
    const lower = cmd.toLowerCase();
    const ports = data.ports || [];

    if (!cmd) {
      hooks.onData(`\r\n${getPrompt()}`);
      return;
    }

    if (lower === 'help' || lower === '?') {
      hooks.onData(
        [
          '',
          '常用命令列表 (仿真模式):',
          '  display interface brief    查看所有端口物理/协议 UP/DOWN 状态',
          '  display transceiver        查看光模块收发光功率 (Rx/Tx dBm)',
          '  display version            查看设备型号、维护 IP 与版本信息',
          '  display alarm active       查看当前 DOWN 端口告警列表',
          '  system-view                进入系统视图 (支持 interface <端口名>)',
          '  quit / return              退出当前视图或断开会话',
          '',
        ].join('\r\n') + getPrompt()
      );
      return;
    }

    if (lower === 'system-view' || lower === 'sys' || lower === 'conf t') {
      sysView = true;
      currentIntf = null;
      hooks.onData(`\r\nEnter system view, return user view with Ctrl+Z or quit.\r\n${getPrompt()}`);
      return;
    }

    if (lower === 'return') {
      sysView = false;
      currentIntf = null;
      hooks.onData(`\r\n${getPrompt()}`);
      return;
    }

    if (lower === 'quit' || lower === 'exit') {
      if (currentIntf) {
        currentIntf = null;
        hooks.onData(`\r\n${getPrompt()}`);
        return;
      }
      if (sysView) {
        sysView = false;
        hooks.onData(`\r\n${getPrompt()}`);
        return;
      }
      hooks.onData('\r\nConnection closed by remote host.\r\n');
      hooks.onClose('已退出仿真终端');
      return;
    }

    if (/^(interface|int)\s+/i.test(cmd)) {
      const targetName = cmd.replace(/^(interface|int)\s+/i, '').trim().toLowerCase();
      const hit = ports.find(
        (p) => p.name.toLowerCase() === targetName || String(p.index) === targetName
      );
      if (!hit) {
        hooks.onData(`\r\nError: Interface "${targetName}" not found.\r\n${getPrompt()}`);
      } else {
        sysView = true;
        currentIntf = hit;
        hooks.onData(`\r\n${getPrompt()}`);
      }
      return;
    }

    if (currentIntf && (lower === 'shutdown' || lower === 'undo shutdown' || lower === 'no shutdown')) {
      const nextStatus = lower === 'shutdown' ? 'admin_down' : 'up';
      currentIntf.status = nextStatus;
      hooks.onData(
        `\r\nInfo: Interface ${currentIntf.name} set to ${nextStatus.toUpperCase()} (${cmd}).\r\n${getPrompt()}`
      );
      return;
    }

    if (currentIntf && (/^speed\s+/i.test(lower) || /^negotiation\s+auto/i.test(lower) || /^undo\s+negotiation\s+auto/i.test(lower))) {
      if (/^speed\s+(\d+)/i.test(lower)) {
        const mbps = Number(lower.match(/^speed\s+(\d+)/i)[1]);
        currentIntf.speed = mbps >= 1000 ? `${mbps / 1000}G` : `${mbps}M`;
      } else if (/^speed\s+auto/i.test(lower) || /^negotiation\s+auto/i.test(lower)) {
        currentIntf.speed = 'auto';
      }
      hooks.onData(
        `\r\nInfo: Interface ${currentIntf.name} speed updated -> ${currentIntf.speed} (${cmd}).\r\n${getPrompt()}`
      );
      return;
    }

    if (currentIntf && /^port\s+link-type\s+(access|trunk|hybrid)/i.test(lower)) {
      const linkType = lower.match(/^port\s+link-type\s+(access|trunk|hybrid)/i)[1];
      currentIntf.linkType = linkType;
      hooks.onData(
        `\r\nInfo: Interface ${currentIntf.name} link-type set to ${linkType.toUpperCase()}.\r\n${getPrompt()}`
      );
      return;
    }

    if (currentIntf && /^port\s+(default|trunk|hybrid)\s+/i.test(lower)) {
      hooks.onData(
        `\r\nInfo: Interface ${currentIntf.name} VLAN command applied (${cmd}).\r\n${getPrompt()}`
      );
      return;
    }

    if (/^(display|dis|show|sh)\s+(ip\s+)?(interface|int)\s+br/i.test(lower)) {
      const header = [
        '',
        'PHY: physical  *down: administratively down',
        'Interface                PHY       Protocol  Speed     LinkType  Media',
        '------------------------------------------------------------------------------',
      ];
      const rows = ports.map((p) => {
        const phy =
          p.status === 'up'
            ? 'up'
            : p.status === 'down'
            ? 'down'
            : p.status === 'admin_down'
            ? '*down'
            : 'unknown';
        const proto = p.status === 'up' ? 'up' : 'down';
        return `${String(p.name).padEnd(25)}${phy.padEnd(10)}${proto.padEnd(10)}${String(p.speed || '').padEnd(10)}${String(p.linkType || 'access').padEnd(10)}${p.media || ''}`;
      });
      hooks.onData(`${[...header, ...rows, ''].join('\r\n')}\r\n${getPrompt()}`);
      return;
    }

    if (/^(display|dis|show|sh)\s+transceiver/i.test(lower)) {
      const header = [
        '',
        'Port                     Status    RxPower       TxPower',
        '--------------------------------------------------------------',
      ];
      const rows = ports
        .filter((p) => p.media !== 'copper')
        .slice(0, 24)
        .map(
          (p) =>
            `${String(p.name).padEnd(25)}${String(p.status).toUpperCase().padEnd(10)}${String(p.rxPower || '--').padEnd(14)}${p.txPower || '--'}`
        );
      hooks.onData(`${[...header, ...rows, ''].join('\r\n')}\r\n${getPrompt()}`);
      return;
    }

    if (/^(display|dis|show|sh)\s+ver/i.test(lower)) {
      hooks.onData(
        [
          '',
          `${data.vendor || 'Generic'} ${data.model || 'Transmission-Device'} Software`,
          `Device Name : ${devName}`,
          `Device Type : ${data.deviceType || 'SWITCH'}`,
          `Mgmt IP     : ${data.mgmtIp || 'N/A'}`,
          `Total Ports : ${ports.length}`,
          `Uptime      : 42 days, 11 hours, 18 minutes`,
          '',
        ].join('\r\n') + getPrompt()
      );
      return;
    }

    if (/^(display|dis|show|sh)\s+alarm/i.test(lower)) {
      const downPorts = ports.filter((p) => p.status === 'down');
      if (downPorts.length === 0) {
        hooks.onData(`\r\nInfo: No active port alarms.\r\n${getPrompt()}`);
      } else {
        const lines = [
          '',
          `Active Port Alarms (${downPorts.length}):`,
          ...downPorts.map(
            (p, idx) => `  [${idx + 1}] MAJOR  LINK_DOWN  Interface ${p.name} physical link is down`
          ),
          '',
        ];
        hooks.onData(`${lines.join('\r\n')}${getPrompt()}`);
      }
      return;
    }

    hooks.onData(`\r\n% Unrecognized command "${cmd}". Type "help" for available commands.\r\n${getPrompt()}`);
  }

  return Promise.resolve({
    protocol: 'mock',
    write(input) {
      if (input === '\x03') {
        lineBuffer = '';
        hooks.onData(`^C\r\n${getPrompt()}`);
        return;
      }
      const normalized = String(input).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const parts = normalized.split('\n');
      for (let i = 0; i < parts.length; i++) {
        const piece = parts[i];
        if (i < parts.length - 1) {
          const fullLine = lineBuffer + piece;
          lineBuffer = '';
          hooks.onData(piece);
          executeCommand(fullLine);
        } else {
          lineBuffer += piece;
          if (piece) hooks.onData(piece);
        }
      }
    },
    resize() {
      // noop
    },
    close() {
      // noop
    },
  });
}

/**
 * 统一终端连接入口：支持 SSH / Telnet / 自动降级 (SSH -> Telnet) / 本地仿真 CLI
 */
export async function createTerminalSession({
  deviceNode,
  credential,
  requestedProtocol = 'auto',
  cols = 110,
  rows = 30,
  hooks,
}) {
  const host = (credential?.mgmtIp || deviceNode?.data?.mgmtIp || '').trim();
  const proto = requestedProtocol || 'auto';

  if (proto === 'mock') {
    return openMockSession(deviceNode, hooks);
  }

  if (proto === 'ssh') {
    hooks.onStatus(`正在通过 SSH 连接 ${host}:${credential?.sshPort || 22}...`);
    return openSshSession(
      {
        host,
        port: credential?.sshPort || 22,
        username: credential?.username || '',
        password: credential?.password || '',
        cols,
        rows,
      },
      hooks
    );
  }

  if (proto === 'telnet') {
    hooks.onStatus(`正在通过 Telnet 连接 ${host}:${credential?.telnetPort || 23}...`);
    return openTelnetSession(
      {
        host,
        port: credential?.telnetPort || 23,
        username: credential?.username || '',
        password: credential?.password || '',
      },
      hooks
    );
  }

  // auto：先试 SSH，不通自动回退 Telnet
  hooks.onStatus(`正在通过 SSH 尝试连接 ${host}:${credential?.sshPort || 22}...`);
  try {
    return await openSshSession(
      {
        host,
        port: credential?.sshPort || 22,
        username: credential?.username || '',
        password: credential?.password || '',
        cols,
        rows,
      },
      hooks
    );
  } catch (sshErr) {
    hooks.onData(
      `[TransView] SSH 连接失败 (${sshErr instanceof Error ? sshErr.message : String(sshErr)})，正在自动切换 Telnet (${host}:${credential?.telnetPort || 23})...\r\n`
    );
    hooks.onStatus(`SSH 不可达，正切换 Telnet (${host}:${credential?.telnetPort || 23})...`);
    return openTelnetSession(
      {
        host,
        port: credential?.telnetPort || 23,
        username: credential?.username || '',
        password: credential?.password || '',
      },
      hooks
    );
  }
}
