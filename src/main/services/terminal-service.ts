import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const PYTHON_PTY_BRIDGE = `
import fcntl, os, pty, select, signal, struct, sys, termios

shell = os.environ.get("SHELL", "/bin/bash")
cols = int(sys.argv[1]) if len(sys.argv) > 1 else 80
rows = int(sys.argv[2]) if len(sys.argv) > 2 else 24

pid, master_fd = pty.fork()
if pid == 0:
    os.execvpe(shell, [shell, "-i"], os.environ)

def set_size(c, r):
    try:
        winsize = struct.pack("HHHH", r, c, 0, 0)
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, winsize)
        os.kill(pid, signal.SIGWINCH)
    except Exception:
        pass

set_size(cols, rows)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
buf = b""
PREFIX = b"\\x1b]9999;"

try:
    while True:
        rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 0.25)
        if master_fd in rlist:
            try:
                data = os.read(master_fd, 4096)
                if not data:
                    break
                os.write(stdout_fd, data)
            except OSError:
                break
        if stdin_fd in rlist:
            try:
                chunk = os.read(stdin_fd, 4096)
                if not chunk:
                    break
                buf += chunk
                while PREFIX in buf:
                    idx = buf.index(PREFIX)
                    if idx > 0:
                        os.write(master_fd, buf[:idx])
                    end_idx = buf.find(b"\\x07", idx)
                    if end_idx == -1:
                        buf = buf[idx:]
                        break
                    payload = buf[idx + len(PREFIX):end_idx].decode("ascii", "ignore")
                    parts = payload.split(";")
                    if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                        set_size(int(parts[0]), int(parts[1]))
                    buf = buf[end_idx + 1:]
                if PREFIX not in buf and buf:
                    os.write(master_fd, buf)
                    buf = b""
            except OSError:
                break
        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            break
finally:
    try:
        os.close(master_fd)
    except Exception:
        pass
`;

export class TerminalService {
  private sessions = new Map<string, ChildProcess>();
  private counter = 0;

  public createSession(
    options: { cwd?: string; cols?: number; rows?: number },
    callbacks: {
      onData: (sessionId: string, data: string) => void;
      onExit: (sessionId: string, code: number) => void;
    }
  ): string {
    this.counter += 1;
    const sessionId = `term-${Date.now().toString(36)}-${this.counter}`;
    const cols = Math.max(20, options.cols ?? 90);
    const rows = Math.max(6, options.rows ?? 26);
    const safeCwd =
      options.cwd && fs.existsSync(options.cwd) ? options.cwd : os.homedir();

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    };

    const child = spawn(
      'python3',
      ['-u', '-c', PYTHON_PTY_BRIDGE, String(cols), String(rows)],
      {
        cwd: safeCwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );

    this.sessions.set(sessionId, child);

    child.stdout.on('data', (buf: Buffer) => {
      callbacks.onData(sessionId, buf.toString('utf-8'));
    });

    child.stderr.on('data', (buf: Buffer) => {
      callbacks.onData(sessionId, buf.toString('utf-8'));
    });

    child.on('close', (code) => {
      this.sessions.delete(sessionId);
      callbacks.onExit(sessionId, code ?? 0);
    });

    child.on('error', (err) => {
      callbacks.onData(sessionId, `\r\n[Erro no terminal: ${err.message}]\r\n`);
      this.sessions.delete(sessionId);
      callbacks.onExit(sessionId, 1);
    });

    return sessionId;
  }

  public write(sessionId: string, data: string): void {
    const proc = this.sessions.get(sessionId);
    if (proc && !proc.killed && proc.stdin?.writable) {
      proc.stdin.write(data);
    }
  }

  public resize(sessionId: string, cols: number, rows: number): void {
    const proc = this.sessions.get(sessionId);
    if (proc && !proc.killed && proc.stdin?.writable) {
      const safeCols = Math.max(20, Math.round(cols));
      const safeRows = Math.max(6, Math.round(rows));
      proc.stdin.write(`\x1b]9999;${safeCols};${safeRows}\x07`);
    }
  }

  public kill(sessionId: string): void {
    const proc = this.sessions.get(sessionId);
    if (!proc) return;
    try {
      proc.kill('SIGTERM');
    } catch {
      // Ignora
    }
    this.sessions.delete(sessionId);
  }

  public disposeAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.kill(id);
    }
  }
}
