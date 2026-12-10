import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { TabItem, ThemePalette } from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { registry, type TabViewController } from '../../core/module-registry';
import { store } from '../../core/store';

function paletteToXtermTheme(p: ThemePalette) {
  return {
    background: p.bgBase,
    foreground: p.textPrimary,
    cursor: p.accent,
    cursorAccent: p.bgBase,
    selectionBackground: `${p.accent}44`,
    black: p.bgBase,
    red: p.danger,
    green: p.success,
    yellow: p.warning,
    blue: p.accent,
    magenta: p.accentHover,
    cyan: p.info,
    white: p.textPrimary,
    brightBlack: p.textMuted,
    brightRed: p.danger,
    brightGreen: p.success,
    brightYellow: p.warning,
    brightBlue: p.accentHover,
    brightMagenta: p.accent,
    brightCyan: p.info,
    brightWhite: p.textPrimary,
  };
}

export class TerminalTabView implements TabViewController {
  private term: Terminal | null = null;
  private fitAddon: FitAddon | null = null;
  private sessionId: string | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private unsubData: (() => void) | null = null;
  private unsubExit: (() => void) | null = null;
  private unsubTheme: (() => void) | null = null;

  constructor(private readonly tab: TabItem) {}

  public async mount(container: HTMLElement): Promise<void> {
    container.innerHTML = '';

    const shell = document.createElement('div');
    shell.className = 'terminal-tab-shell';

    const host = document.createElement('div');
    host.className = 'terminal-xterm-host';
    shell.appendChild(host);
    container.appendChild(shell);

    const term = new Terminal({
      fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
      fontSize: 13.5,
      lineHeight: 1.35,
      cursorBlink: true,
      allowProposedApi: true,
      theme: paletteToXtermTheme(store.themeStatus.palette),
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(host);

    this.term = term;
    this.fitAddon = fitAddon;

    requestAnimationFrame(() => {
      try {
        fitAddon.fit();
      } catch {
        // Ignora antes do layout estabilizar
      }
    });

    const cwd =
      this.tab.terminalCwd ||
      store.getEffectiveTargetFolder() ||
      store.vaultSnapshot.vaultPath;

    const sessionId = await window.synapse.terminal.create({
      cwd,
      cols: term.cols || 90,
      rows: term.rows || 24,
    });
    this.sessionId = sessionId;

    term.onData((data) => {
      if (this.sessionId) {
        void window.synapse.terminal.write(this.sessionId, data);
      }
    });

    this.unsubData = window.synapse.terminal.onData(({ sessionId: sid, data }) => {
      if (sid === this.sessionId) {
        term.write(data);
      }
    });

    this.unsubExit = window.synapse.terminal.onExit(({ sessionId: sid, code }) => {
      if (sid === this.sessionId) {
        term.write(`\r\n\x1b[90m[Processo encerrado com código ${code}]\x1b[0m\r\n`);
      }
    });

    this.unsubTheme = bus.on('theme:updated', (status) => {
      if (this.term) {
        this.term.options.theme = paletteToXtermTheme(status.palette);
      }
    });

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.fitAddon || !this.term) return;
      try {
        this.fitAddon.fit();
        if (this.sessionId) {
          void window.synapse.terminal.resize(
            this.sessionId,
            this.term.cols,
            this.term.rows
          );
        }
      } catch {
        // Ignora durante transições de layout
      }
    });
    this.resizeObserver.observe(host);

    term.focus();
  }

  public dispose(): void {
    this.resizeObserver?.disconnect();
    this.unsubData?.();
    this.unsubExit?.();
    this.unsubTheme?.();
    if (this.sessionId) {
      void window.synapse.terminal.kill(this.sessionId);
      this.sessionId = null;
    }
    this.term?.dispose();
    this.term = null;
    this.fitAddon = null;
  }
}

export function registerTerminalModule(): void {
  registry.registerTabView('terminal', (tab: TabItem) => {
    return new TerminalTabView(tab);
  });
}
