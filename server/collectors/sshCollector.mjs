import { Client } from 'ssh2';
import { getDefaultCliCommand, parseCliInterfaces } from './parser.mjs';

/**
 * 通过 SSH2 登录传输/数通设备并抓取接口状态
 * 兼容新老设备的加密与密钥交换算法（如华为/中兴/烽火老传输设备）
 */
export function collectViaSsh({
  host,
  port = 22,
  username,
  password,
  vendor,
  cliCommand,
  timeoutMs = 6500,
}) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('未配置设备管理 IP'));
    if (!username) return reject(new Error('未配置 SSH 登录账号'));

    const client = new Client();
    let settled = false;
    let outputBuffer = '';
    let commandSent = false;
    let idleTimer = null;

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
      if (outputBuffer.length > 40) {
        const parsed = parseCliInterfaces(outputBuffer);
        if (parsed.length > 0) return finish(null, parsed);
      }
      finish(new Error(`SSH 连接或采集超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    client.on('error', (err) => {
      finish(new Error(`SSH 错误: ${err.message}`));
    });

    client.on('ready', () => {
      const cmd = getDefaultCliCommand(vendor, cliCommand);
      const isHuaweiLike = /display/i.test(cmd);

      client.shell({ term: 'vt100', cols: 200, rows: 48 }, (err, stream) => {
        if (err) return finish(new Error(`SSH Shell 打开失败: ${err.message}`));

        const triggerDoneSoon = () => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            const parsed = parseCliInterfaces(outputBuffer);
            if (parsed.length === 0) {
              return finish(new Error('SSH 已登录但未解析到有效端口状态，请检查查询命令'));
            }
            finish(null, parsed);
          }, 950);
        };

        stream.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          outputBuffer += text;

          // 自动处理翻页提示
          if (/--\s*more\s*--|----\s*more\s*----/i.test(text)) {
            stream.write(' ');
          }

          if (!commandSent && /[>#\]]\s*$/.test(outputBuffer.trim())) {
            commandSent = true;
            if (isHuaweiLike) {
              stream.write('screen-length 0 temporary\n');
            } else {
              stream.write('terminal length 0\n');
            }
            setTimeout(() => {
              stream.write(`${cmd}\n`);
            }, 250);
          }

          if (commandSent) {
            triggerDoneSoon();
          }
        });

        stream.on('close', () => {
          const parsed = parseCliInterfaces(outputBuffer);
          if (parsed.length > 0) finish(null, parsed);
          else finish(new Error('SSH 会话已关闭且未获取到端口信息'));
        });

        // 若设备初始不吐提示符，兜底触发一次回车
        setTimeout(() => {
          if (!commandSent) stream.write('\n');
        }, 600);
      });
    });

    client.connect({
      host,
      port: Number(port) || 22,
      username,
      password: password || '',
      readyTimeout: Math.min(timeoutMs, 5000),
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

    client.on('keyboard-interactive', (_name, _instr, _lang, _prompts, respond) => {
      respond([password || '']);
    });
  });
}
