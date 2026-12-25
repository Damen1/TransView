import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CornerDownLeft,
  Eraser,
  KeyRound,
  PlugZap,
  RefreshCw,
  Terminal,
  Unplug,
  X,
} from 'lucide-react';
import type { DeviceCredentialMasked } from '../services/topologyApi';
import type { DeviceNode } from '../types/topology';

type TermProtocol = 'auto' | 'ssh' | 'telnet' | 'mock';
type ConnStatus = 'idle' | 'connecting' | 'connected' | 'error' | 'closed';

interface DeviceTerminalModalProps {
  device: DeviceNode | null;
  topologyId: string | null;
  backendOnline: boolean;
  credential?: DeviceCredentialMasked;
  onClose: () => void;
}

const QUICK_COMMANDS = [
  { label: 'display interface brief', cmd: 'display interface brief' },
  { label: 'display transceiver', cmd: 'display transceiver' },
  { label: 'display version', cmd: 'display version' },
  { label: 'display alarm active', cmd: 'display alarm active' },
  { label: 'show interface brief', cmd: 'show interface brief' },
  { label: 'help', cmd: 'help' },
];

/**
 * 清理设备回显中的 ANSI 颜色/光标控制符，保证 Web 终端清爽可读
 */
function sanitizeAnsi(raw: string): string {
  return raw
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b\][^\u0007]*\u0007/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

export function DeviceTerminalModal({
  device,
  topologyId,
  backendOnline,
  credential,
  onClose,
}: DeviceTerminalModalProps) {
  const [protocol, setProtocol] = useState<TermProtocol>('auto');
  const [connStatus, setConnStatus] = useState<ConnStatus>('idle');
  const [activeProtocol, setActiveProtocol] = useState<string>('');
  const [statusHint, setStatusHint] = useState<string>('');
  const [output, setOutput] = useState<string>('');

  const [cmdInput, setCmdInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);

  // 临时覆盖登录参数栏（如未提前保存账号密码，可在此直接填完点连接）
  const [showLoginBar, setShowLoginBar] = useState(false);
  const [overrideIp, setOverrideIp] = useState('');
  const [overrideUser, setOverrideUser] = useState('');
  const [overridePass, setOverridePass] = useState('');
  const [overrideSshPort, setOverrideSshPort] = useState('22');
  const [overrideTelnetPort, setOverrideTelnetPort] = useState('23');

  const wsRef = useRef<WebSocket | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 自动滚到底部
  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [output]);

  // Esc 关闭
  useEffect(() => {
    if (!device) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [device, onClose]);

  const disconnectSession = useCallback(() => {
    const ws = wsRef.current;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'term_disconnect' }));
        }
        ws.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setConnStatus('closed');
    setActiveProtocol('');
  }, []);

  const connectSession = useCallback(
    (
      targetProto: TermProtocol,
      explicitOverride?: {
        mgmtIp?: string;
        username?: string;
        password?: string;
        sshPort?: number;
        telnetPort?: number;
      }
    ) => {
      if (!device) return;
      if (!backendOnline) {
        setConnStatus('error');
        setStatusHint('后端服务未启动，请先运行 npm run server');
        return;
      }

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      const effIp = (explicitOverride?.mgmtIp ?? overrideIp).trim() || device.data.mgmtIp;
      const effUser = (explicitOverride?.username ?? overrideUser).trim();
      const effPass = explicitOverride?.password ?? overridePass;
      const effSshPort = explicitOverride?.sshPort ?? (Number.parseInt(overrideSshPort, 10) || 22);
      const effTelnetPort =
        explicitOverride?.telnetPort ?? (Number.parseInt(overrideTelnetPort, 10) || 23);

      setConnStatus('connecting');
      setActiveProtocol('');
      setStatusHint(`正在连接 ${effIp || '设备'}...`);
      setOutput((prev) =>
        prev
          ? `${prev}\n--- 重新连接 (${targetProto.toUpperCase()}) ---\n`
          : `[TransView] 正在建立 ${targetProto.toUpperCase()} 后台终端会话...\n`
      );

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${wsProto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'term_connect',
            topologyId: topologyId || '',
            deviceId: device.id,
            protocol: targetProto,
            cols: 110,
            rows: 30,
            override: {
              deviceName: device.data.name,
              mgmtIp: effIp,
              username: effUser || undefined,
              password: effPass || undefined,
              sshPort: effSshPort,
              telnetPort: effTelnetPort,
            },
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type: string;
            data?: string;
            protocol?: string;
            host?: string;
            text?: string;
            error?: string;
            reason?: string;
          };

          if (msg.type === 'term_status' && msg.text) {
            setStatusHint(msg.text);
          } else if (msg.type === 'term_ready') {
            setConnStatus('connected');
            setActiveProtocol(msg.protocol || targetProto);
            setStatusHint(
              msg.protocol === 'mock'
                ? '仿真终端已就绪（可切换 SSH / Telnet 连真机）'
                : `已登录 ${msg.host || ''} (${(msg.protocol || '').toUpperCase()})`
            );
            setTimeout(() => inputRef.current?.focus(), 40);
          } else if (msg.type === 'term_data' && msg.data) {
            const clean = sanitizeAnsi(msg.data);
            setOutput((prev) => (prev + clean).slice(-45000));
          } else if (msg.type === 'term_error') {
            setConnStatus('error');
            setStatusHint(msg.error || '连接失败');
            setOutput((prev) => `${prev}\n[连接失败] ${msg.error || '未知错误'}\n`);
          } else if (msg.type === 'term_closed') {
            setConnStatus('closed');
            setStatusHint(msg.reason || '会话已关闭');
          }
        } catch {
          // ignore
        }
      };

      ws.onerror = () => {
        setConnStatus('error');
        setStatusHint('WebSocket 终端通道连接失败');
      };

      ws.onclose = () => {
        setConnStatus((prev) => (prev === 'error' ? 'error' : 'closed'));
      };
    },
    [
      backendOnline,
      device,
      overrideIp,
      overridePass,
      overrideSshPort,
      overrideTelnetPort,
      overrideUser,
      topologyId,
    ]
  );

  // 打开设备终端时：同步参数并立即以正确的协议建立首连（无过期闭包问题）
  useEffect(() => {
    if (!device) return;
    const initIp = credential?.mgmtIp || device.data.mgmtIp || '';
    const initUser = credential?.username || '';
    const initSshPort = credential?.sshPort || 22;
    const initTelnetPort = credential?.telnetPort || 23;

    setOverrideIp(initIp);
    setOverrideUser(initUser);
    setOverridePass('');
    setOverrideSshPort(String(initSshPort));
    setOverrideTelnetPort(String(initTelnetPort));
    setOutput('');

    const hasRealCred = Boolean(credential?.username || credential?.hasPassword);
    const defaultProto: TermProtocol =
      credential?.preferredProtocol === 'ssh' || credential?.preferredProtocol === 'telnet'
        ? credential.preferredProtocol
        : hasRealCred
        ? 'auto'
        : 'mock';
    setProtocol(defaultProto);

    const timer = window.setTimeout(() => {
      connectSession(defaultProto, {
        mgmtIp: initIp,
        username: initUser,
        password: '',
        sshPort: initSshPort,
        telnetPort: initTelnetPort,
      });
    }, 30);

    return () => {
      window.clearTimeout(timer);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.id]);

  const sendRawInput = useCallback((raw: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'term_input', data: raw }));
  }, []);

  const handleSendCommand = useCallback(
    (commandText?: string) => {
      const text = commandText !== undefined ? commandText : cmdInput;
      if (connStatus !== 'connected') return;

      sendRawInput(`${text}\r\n`);
      if (text.trim()) {
        setHistory((prev) => [text.trim(), ...prev.filter((h) => h !== text.trim())].slice(0, 50));
      }
      setHistoryIdx(-1);
      if (commandText === undefined) {
        setCmdInput('');
      }
      inputRef.current?.focus();
    },
    [cmdInput, connStatus, sendRawInput]
  );

  if (!device) return null;

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-zinc-950/35 p-4"
      onClick={onClose}
    >
      <div
        className="popover-shadow flex h-[560px] max-h-[88vh] w-[820px] max-w-full flex-col overflow-hidden rounded-xl border border-zinc-700 bg-[#0d1117] text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 顶栏：设备标识 + 协议切换 + 连接状态 */}
        <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-zinc-800 bg-[#161b22] px-3">
          <div className="flex min-w-0 items-center gap-2">
            <Terminal className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="truncate text-[11px] font-semibold text-white">
              {device.data.name}
            </span>
            <span className="font-mono-tech text-[10px] text-zinc-400">
              {overrideIp || device.data.mgmtIp || '未配 IP'}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] font-medium ${
                connStatus === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : connStatus === 'connecting'
                  ? 'bg-amber-500/15 text-amber-300'
                  : connStatus === 'error'
                  ? 'bg-red-500/15 text-red-300'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connStatus === 'connected'
                    ? 'bg-emerald-400'
                    : connStatus === 'connecting'
                    ? 'bg-amber-400 animate-pulse'
                    : connStatus === 'error'
                    ? 'bg-red-400'
                    : 'bg-zinc-500'
                }`}
              />
              {connStatus === 'connected'
                ? activeProtocol === 'mock'
                  ? '仿真终端'
                  : `已连 ${activeProtocol.toUpperCase()}`
                : connStatus === 'connecting'
                ? '连接中'
                : connStatus === 'error'
                ? '连接失败'
                : '已断开'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <select
              value={protocol}
              onChange={(e) => {
                const next = e.target.value as TermProtocol;
                setProtocol(next);
                connectSession(next);
              }}
              className="h-6 rounded border border-zinc-700 bg-[#0d1117] px-1.5 text-[10px] text-zinc-200 focus:border-zinc-500 focus:outline-none cursor-pointer"
              title="切换登录协议"
            >
              <option value="auto">自动 (SSH→Telnet)</option>
              <option value="ssh">SSH2</option>
              <option value="telnet">Telnet</option>
              <option value="mock">本地仿真终端</option>
            </select>

            <button
              type="button"
              onClick={() => setShowLoginBar((v) => !v)}
              className={`flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] transition-colors cursor-pointer ${
                showLoginBar
                  ? 'border-blue-500 bg-blue-500/15 text-blue-300'
                  : 'border-zinc-700 bg-zinc-800/70 text-zinc-300 hover:bg-zinc-700'
              }`}
              title="临时修改登录 IP / 账号 / 密码"
            >
              <KeyRound className="h-2.5 w-2.5" />
              <span>账号</span>
            </button>

            {connStatus === 'connected' ? (
              <button
                type="button"
                onClick={disconnectSession}
                className="flex h-6 items-center gap-1 rounded border border-zinc-700 bg-zinc-800/70 px-1.5 text-[10px] text-zinc-300 hover:border-red-500/60 hover:text-red-300 cursor-pointer"
                title="断开当前会话"
              >
                <Unplug className="h-2.5 w-2.5" />
                <span>断开</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => connectSession(protocol)}
                className="flex h-6 items-center gap-1 rounded bg-emerald-600 px-2 text-[10px] font-medium text-white hover:bg-emerald-500 cursor-pointer"
                title="重新连接设备"
              >
                <PlugZap className="h-2.5 w-2.5" />
                <span>连接</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setOutput('')}
              className="flex h-6 w-6 items-center justify-center rounded border border-zinc-700 bg-zinc-800/70 text-zinc-400 hover:text-white cursor-pointer"
              title="清空屏幕"
            >
              <Eraser className="h-3 w-3" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-white cursor-pointer"
              title="关闭终端 (Esc)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 可展开的临时登录凭据条（未提前配置凭据时直接填完点连） */}
        {showLoginBar && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-800 bg-[#12171f] px-3 py-2 text-[10px]">
            <input
              type="text"
              value={overrideIp}
              onChange={(e) => setOverrideIp(e.target.value)}
              placeholder="维护 IP"
              className="h-6 w-28 rounded border border-zinc-700 bg-[#0d1117] px-2 font-mono-tech text-zinc-100 focus:border-zinc-500 focus:outline-none"
            />
            <input
              type="text"
              value={overrideUser}
              onChange={(e) => setOverrideUser(e.target.value)}
              placeholder="账号"
              className="h-6 w-24 rounded border border-zinc-700 bg-[#0d1117] px-2 text-zinc-100 focus:border-zinc-500 focus:outline-none"
            />
            <input
              type="password"
              value={overridePass}
              onChange={(e) => setOverridePass(e.target.value)}
              placeholder={credential?.hasPassword ? '留空用已存密码' : '密码'}
              className="h-6 w-28 rounded border border-zinc-700 bg-[#0d1117] px-2 text-zinc-100 focus:border-zinc-500 focus:outline-none"
            />
            <input
              type="number"
              value={overrideSshPort}
              onChange={(e) => setOverrideSshPort(e.target.value)}
              title="SSH 端口"
              className="h-6 w-14 rounded border border-zinc-700 bg-[#0d1117] px-1.5 font-mono-tech text-zinc-200 focus:border-zinc-500 focus:outline-none"
            />
            <input
              type="number"
              value={overrideTelnetPort}
              onChange={(e) => setOverrideTelnetPort(e.target.value)}
              title="Telnet 端口"
              className="h-6 w-14 rounded border border-zinc-700 bg-[#0d1117] px-1.5 font-mono-tech text-zinc-200 focus:border-zinc-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => connectSession(protocol === 'mock' ? 'auto' : protocol)}
              className="ml-auto flex h-6 items-center gap-1 rounded bg-emerald-600 px-2.5 font-medium text-white hover:bg-emerald-500 cursor-pointer"
            >
              <RefreshCw className="h-2.5 w-2.5" />
              以此凭据重连
            </button>
          </div>
        )}

        {/* 快捷运维命令栏 */}
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-zinc-800/90 bg-[#12161d] px-3 py-1.5">
          <span className="mr-1 text-[9.5px] text-zinc-500">快捷命令:</span>
          {QUICK_COMMANDS.map((item) => (
            <button
              key={item.cmd}
              type="button"
              disabled={connStatus !== 'connected'}
              onClick={() => handleSendCommand(item.cmd)}
              className="rounded border border-zinc-700/80 bg-zinc-800/70 px-1.5 py-0.5 font-mono-tech text-[9.5px] text-zinc-300 transition-colors hover:border-zinc-500 hover:bg-zinc-700 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            disabled={connStatus !== 'connected'}
            onClick={() => sendRawInput(' ')}
            className="rounded border border-zinc-700/80 bg-zinc-800/70 px-1.5 py-0.5 font-mono-tech text-[9.5px] text-zinc-400 hover:bg-zinc-700 hover:text-white disabled:opacity-40 cursor-pointer"
            title="发送空格以翻页 (--More--)"
          >
            Space翻页
          </button>
          <button
            type="button"
            disabled={connStatus !== 'connected'}
            onClick={() => sendRawInput('\x03')}
            className="rounded border border-zinc-700/80 bg-zinc-800/70 px-1.5 py-0.5 font-mono-tech text-[9.5px] text-amber-300/90 hover:bg-zinc-700 disabled:opacity-40 cursor-pointer"
            title="发送 Ctrl+C 中断当前命令"
          >
            Ctrl+C
          </button>
        </div>

        {/* 终端输出主屏幕 */}
        <pre
          ref={outputRef}
          onClick={() => inputRef.current?.focus()}
          className="flex-1 overflow-y-auto whitespace-pre-wrap break-all bg-[#0b0e14] p-3 font-mono-tech text-[11px] leading-[1.55] text-zinc-200 selection:bg-blue-500/30"
        >
          {output || (statusHint ? `[${statusHint}]` : '等待连接...')}
        </pre>

        {/* 底部命令下发栏（支持 ↑/↓ 历史命令回溯） */}
        <div className="flex shrink-0 items-center gap-2 border-t border-zinc-800 bg-[#161b22] px-3 py-2">
          <span className="font-mono-tech text-[11px] font-bold text-emerald-400">$&gt;</span>
          <input
            ref={inputRef}
            type="text"
            value={cmdInput}
            disabled={connStatus !== 'connected'}
            onChange={(e) => setCmdInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSendCommand();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (history.length > 0) {
                  const nextIdx = Math.min(history.length - 1, historyIdx + 1);
                  setHistoryIdx(nextIdx);
                  setCmdInput(history[nextIdx]);
                }
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (historyIdx > 0) {
                  const nextIdx = historyIdx - 1;
                  setHistoryIdx(nextIdx);
                  setCmdInput(history[nextIdx]);
                } else {
                  setHistoryIdx(-1);
                  setCmdInput('');
                }
              } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                sendRawInput('\x03');
              }
            }}
            placeholder={
              connStatus === 'connected'
                ? '输入交换机命令按 Enter 下发（支持 ↑/↓ 历史命令）'
                : statusHint || '请先点击右上角「连接」'
            }
            className="h-7 flex-1 rounded border border-zinc-700 bg-[#0d1117] px-2.5 font-mono-tech text-[11px] text-white placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            disabled={connStatus !== 'connected'}
            onClick={() => handleSendCommand()}
            className="flex h-7 items-center gap-1 rounded bg-emerald-600 px-3 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-45 cursor-pointer"
          >
            <CornerDownLeft className="h-3 w-3" />
            <span>下发</span>
          </button>
        </div>
      </div>
    </div>
  );
}
