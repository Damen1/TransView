import net from 'node:net';
import { getDefaultCliCommand, parseCliInterfaces } from './parser.mjs';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;

/**
 * 处理标准 RFC 854 Telnet IAC 选项协商，并剥离控制字节返回纯文本
 */
function processTelnetChunk(buf, socket) {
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
        if (cmd === DO) {
          replies.push(IAC, WONT, opt);
        } else if (cmd === WILL) {
          replies.push(IAC, DONT, opt);
        }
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
 * 通过原生 TCP Socket + Telnet IAC 协商登录老式传输设备并采集端口状态
 */
export function collectViaTelnet({
  host,
  port = 23,
  username,
  password,
  vendor,
  cliCommand,
  timeoutMs = 6500,
}) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('未配置设备管理 IP'));

    const socket = new net.Socket();
    let settled = false;
    let stage = 'login'; // login -> password -> ready -> queried
    let rawText = '';
    let commandOutput = '';
    let idleTimer = null;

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

    const hardTimer = setTimeout(() => {
      if (commandOutput.length > 40) {
        const parsed = parseCliInterfaces(commandOutput);
        if (parsed.length > 0) return finish(null, parsed);
      }
      finish(new Error(`Telnet 连接或采集超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    const cmd = getDefaultCliCommand(vendor, cliCommand);
    const isHuaweiLike = /display/i.test(cmd);

    const triggerDoneSoon = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        const parsed = parseCliInterfaces(commandOutput);
        if (parsed.length === 0) {
          return finish(new Error('Telnet 已登录但未解析到端口列表，请核对查询命令'));
        }
        finish(null, parsed);
      }, 1000);
    };

    socket.on('error', (err) => {
      finish(new Error(`Telnet 错误: ${err.message}`));
    });

    socket.on('data', (chunk) => {
      const text = processTelnetChunk(chunk, socket);
      if (!text) return;
      rawText += text;

      if (stage === 'queried') {
        commandOutput += text;
        if (/--\s*more\s*--|----\s*more\s*----/i.test(text)) {
          socket.write(' ');
        }
        triggerDoneSoon();
        return;
      }

      if (/(authentication failed|login incorrect|invalid password|error:\s*password)/i.test(text)) {
        return finish(new Error('Telnet 账号或密码认证失败'));
      }

      if (stage === 'login' && /(username|login|user\s*name)\s*[:>]\s*$/i.test(rawText.trim())) {
        if (!username) return finish(new Error('设备要求账号，但未配置 Telnet 账号'));
        stage = 'password';
        socket.write(`${username}\r\n`);
        return;
      }

      if ((stage === 'login' || stage === 'password') && /password\s*[:>]\s*$/i.test(rawText.trim())) {
        stage = 'ready';
        socket.write(`${password || ''}\r\n`);
        return;
      }

      if (/[>#\]]\s*$/.test(rawText.trim())) {
        stage = 'queried';
        if (isHuaweiLike) {
          socket.write('screen-length 0 temporary\r\n');
        } else {
          socket.write('terminal length 0\r\n');
        }
        setTimeout(() => {
          if (!socket.destroyed) {
            socket.write(`${cmd}\r\n`);
          }
        }, 250);
      }
    });

    socket.on('close', () => {
      const parsed = parseCliInterfaces(commandOutput);
      if (parsed.length > 0) finish(null, parsed);
      else finish(new Error('Telnet 连接提前断开'));
    });

    socket.connect(Number(port) || 23, host);
  });
}
