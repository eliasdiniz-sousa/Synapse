import type {
  LoadedPluginPackage,
  PluginManifest,
  SynapseConfig,
  TabItem,
  ThemeStatus,
} from '../../shared/types';
import { bus, type SynapseEvents } from './event-bus';
import { registry, type TabViewController } from './module-registry';
import { matchesShortcut } from './shortcuts';
import { store } from './store';
import { closeModal, confirmModal, promptModal } from '../ui/modal';
import { showToast } from '../ui/toast';

export interface PluginSettingsPanelDef {
  title?: string;
  mount: (container: HTMLElement) => void | (() => void);
}

export interface SynapsePluginContext {
  plugin: PluginManifest;
  templateHtml: string;
  readAsset: (relPath: string) => Promise<string>;
  styles: {
    add: (css: string) => () => void;
  };
  ui: {
    addActivityBarItem: (opts: {
      id: string;
      label: string;
      iconSvg?: string;
      position?: 'top' | 'bottom';
      shortcutHint?: string;
      onClick?: () => void;
      mountSection?: (sectionEl: HTMLElement) => void | (() => void);
    }) => () => void;
    addTitlebarButton: (opts: {
      id: string;
      title: string;
      label?: string;
      iconSvg?: string;
      onClick: () => void;
    }) => () => void;
    addSidebarWidget: (opts: {
      id: string;
      position?: 'top' | 'bottom';
      mount: (container: HTMLElement) => void | (() => void);
    }) => () => void;
    showToast: (
      message: string,
      variant?: 'info' | 'success' | 'error'
    ) => void;
    openModal: (opts: {
      title: string;
      width?: number;
      mount: (bodyEl: HTMLElement, close: () => void) => void | (() => void);
    }) => () => void;
    confirm: (opts: {
      title: string;
      message: string;
      confirmText?: string;
      danger?: boolean;
    }) => Promise<boolean>;
    prompt: (opts: {
      title: string;
      label: string;
      defaultValue?: string;
      placeholder?: string;
    }) => Promise<string | null>;
  };
  workspace: {
    registerTabType: (
      tabType: string,
      mount: (container: HTMLElement, tab: TabItem) => void | (() => void)
    ) => () => void;
    openTab: (opts: {
      type: string;
      title: string;
      data?: unknown;
      inNewTab?: boolean;
    }) => void;
    openFloatingWindow: (opts: {
      title: string;
      width?: number;
      height?: number;
      mount: (container: HTMLElement, close: () => void) => void | (() => void);
    }) => () => void;
  };
  dom: {
    enhance: (
      selector: string,
      handler: (el: HTMLElement) => void | (() => void)
    ) => () => void;
    query: <T extends Element = Element>(selector: string) => T | null;
    queryAll: <T extends Element = Element>(selector: string) => T[];
  };
  settings: {
    getAll: () => Record<string, unknown>;
    get: <T = unknown>(key: string, fallback?: T) => T;
    set: (key: string, value: unknown) => Promise<void>;
    registerPanel: (panel: PluginSettingsPanelDef) => () => void;
  };
  events: {
    on: <K extends keyof SynapseEvents>(
      event: K,
      handler: (payload: SynapseEvents[K]) => void
    ) => () => void;
  };
  vault: {
    getSnapshot: () => ReturnType<typeof window.synapse.vault.getSnapshot>;
    readDocument: (filePath: string) => ReturnType<typeof window.synapse.vault.readDocument>;
    writeDocument: (filePath: string, content: string) => ReturnType<typeof window.synapse.vault.writeDocument>;
    createDocument: (folderPath: string, name: string, content?: string) => ReturnType<typeof window.synapse.vault.createDocument>;
    getGraph: () => ReturnType<typeof window.synapse.vault.getGraph>;
    openMarkdown: (filePath: string, inNewTab?: boolean) => void;
  };
  commands: {
    register: (opts: {
      id: string;
      label: string;
      shortcut?: string;
      run: () => void;
    }) => () => void;
  };
  app: {
    getConfig: () => SynapseConfig;
    getTheme: () => ThemeStatus;
    setSection: (section: string) => void;
    reload: () => void;
  };
}

interface ActivePluginInstance {
  pkg: LoadedPluginPackage;
  disposers: Array<() => void>;
  deactivateFn?: () => void;
  runtimeError?: string;
}

class PluginRuntimeManager {
  private packages: LoadedPluginPackage[] = [];
  private readonly active = new Map<string, ActivePluginInstance>();
  private readonly tabFactories = new Map<
    string,
    (container: HTMLElement, tab: TabItem) => void | (() => void)
  >();
  private readonly settingsPanels = new Map<string, PluginSettingsPanelDef>();
  private initialized = false;

  public async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    const list = await window.synapse.plugins.list();
    this.syncPlugins(list);
    window.synapse.plugins.onChanged((next) => {
      this.syncPlugins(next);
    });
  }

  public getPackages(): LoadedPluginPackage[] {
    return this.packages;
  }

  public getRuntimeError(pluginId: string): string | undefined {
    return this.active.get(pluginId)?.runtimeError;
  }

  public getSettingsPanel(pluginId: string): PluginSettingsPanelDef | undefined {
    return this.settingsPanels.get(pluginId);
  }

  public getAllSettingsPanels(): Array<{
    pluginId: string;
    name: string;
    version: string;
    author?: string;
    panel: PluginSettingsPanelDef;
  }> {
    const result: Array<{
      pluginId: string;
      name: string;
      version: string;
      author?: string;
      panel: PluginSettingsPanelDef;
    }> = [];
    for (const [pluginId, panel] of this.settingsPanels.entries()) {
      const inst = this.active.get(pluginId);
      if (!inst) continue;
      result.push({
        pluginId,
        name: inst.pkg.manifest.name,
        version: inst.pkg.manifest.version,
        author: inst.pkg.manifest.author,
        panel,
      });
    }
    return result;
  }

  public syncPlugins(nextPackages: LoadedPluginPackage[]): void {
    this.packages = nextPackages;
    const nextById = new Map(nextPackages.map((p) => [p.manifest.id, p]));

    // Desativa plugins removidos ou desabilitados
    for (const [id] of this.active) {
      const next = nextById.get(id);
      if (!next || !next.enabled || next.error) {
        this.deactivatePlugin(id);
      }
    }

    // Ativa plugins habilitados que ainda não estão ativos
    for (const pkg of nextPackages) {
      if (pkg.enabled && !pkg.error && !this.active.has(pkg.manifest.id)) {
        this.activatePlugin(pkg);
      }
    }

    bus.emit('activity-bar:updated', undefined);
    bus.emit('plugins:updated', undefined);
  }

  public reloadPlugin(pluginId: string): void {
    this.deactivatePlugin(pluginId);
    const pkg = this.packages.find((p) => p.manifest.id === pluginId);
    if (pkg && pkg.enabled && !pkg.error) {
      this.activatePlugin(pkg);
    }
    bus.emit('activity-bar:updated', undefined);
    bus.emit('plugins:updated', undefined);
  }

  public mountTab(
    tab: TabItem,
    container: HTMLElement
  ): (() => void) | undefined {
    const key = `${tab.pluginId ?? ''}::${tab.pluginTabType ?? ''}`;
    const factory = this.tabFactories.get(key);
    if (!factory) {
      container.innerHTML = `<div style="padding:28px;color:var(--color-text-muted);">Aba de plugin indisponível (${tab.pluginId ?? 'desconhecido'}).</div>`;
      return undefined;
    }
    const cleanup = factory(container, tab);
    return typeof cleanup === 'function' ? cleanup : undefined;
  }

  private deactivatePlugin(pluginId: string): void {
    const inst = this.active.get(pluginId);
    if (!inst) return;
    this.active.delete(pluginId);

    try {
      inst.deactivateFn?.();
    } catch {
      // Ignora erro no teardown do plugin
    }

    for (let i = inst.disposers.length - 1; i >= 0; i--) {
      try {
        inst.disposers[i]();
      } catch {
        // Ignora erro em disposer individual
      }
    }

    this.settingsPanels.delete(pluginId);
    store.closeTabsByPlugin(pluginId);
  }

  private activatePlugin(pkg: LoadedPluginPackage): void {
    const pluginId = pkg.manifest.id;
    const disposers: Array<() => void> = [];
    const settingsState: Record<string, unknown> = { ...(pkg.settings ?? {}) };

    const addStyle = (css: string): (() => void) => {
      if (!css.trim()) return () => {};
      const styleEl = document.createElement('style');
      styleEl.dataset.synapsePluginStyle = pluginId;
      styleEl.textContent = css;
      document.head.appendChild(styleEl);
      const remove = () => styleEl.remove();
      disposers.push(remove);
      return remove;
    };

    if (pkg.stylesCss) {
      addStyle(pkg.stylesCss);
    }

    const ctx: SynapsePluginContext = {
      plugin: pkg.manifest,
      templateHtml: pkg.templateHtml,
      readAsset: (relPath) => window.synapse.plugins.readAsset(pluginId, relPath),
      styles: {
        add: addStyle,
      },
      ui: {
        addActivityBarItem: (opts) => {
          registry.registerActivityItem({
            id: opts.id,
            label: opts.label,
            iconSvg: opts.iconSvg,
            position: opts.position ?? 'top',
            shortcutHint: opts.shortcutHint,
            onClick: opts.onClick,
          });
          let sectionEl: HTMLElement | null = null;
          let sectionCleanup: (() => void) | void;
          if (opts.mountSection) {
            const shellBody = document.querySelector('.shell-body');
            if (shellBody) {
              sectionEl = document.createElement('section');
              sectionEl.id = `section-${opts.id}`;
              sectionEl.className = 'app-section';
              sectionEl.hidden = store.activeSection !== opts.id;
              shellBody.appendChild(sectionEl);
              sectionCleanup = opts.mountSection(sectionEl);
            }
          }
          bus.emit('activity-bar:updated', undefined);
          const dispose = () => {
            registry.unregisterActivityItem(opts.id);
            if (typeof sectionCleanup === 'function') sectionCleanup();
            sectionEl?.remove();
            if (store.activeSection === opts.id) {
              store.setSection('panel');
            }
            bus.emit('activity-bar:updated', undefined);
          };
          disposers.push(dispose);
          return dispose;
        },
        addTitlebarButton: (opts) => {
          const right = document.querySelector('.titlebar-right');
          if (!right) return () => {};
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'titlebar-badge';
          btn.dataset.pluginTitlebarBtn = `${pluginId}:${opts.id}`;
          btn.title = opts.title;
          btn.style.cursor = 'pointer';
          btn.innerHTML = `${opts.iconSvg ?? ''}${opts.label ? `<span>${opts.label}</span>` : ''}`;
          btn.addEventListener('click', opts.onClick);
          const gitBadge = document.getElementById('titlebar-git-badge');
          if (gitBadge && gitBadge.parentElement === right) {
            right.insertBefore(btn, gitBadge);
          } else {
            right.prepend(btn);
          }
          const dispose = () => btn.remove();
          disposers.push(dispose);
          return dispose;
        },
        addSidebarWidget: (opts) => {
          const sidebar = document.getElementById('vault-sidebar');
          if (!sidebar) return () => {};
          const host = document.createElement('div');
          host.dataset.pluginSidebarWidget = `${pluginId}:${opts.id}`;
          if (opts.position === 'top') {
            sidebar.prepend(host);
          } else {
            sidebar.appendChild(host);
          }
          const cleanup = opts.mount(host);
          const dispose = () => {
            if (typeof cleanup === 'function') cleanup();
            host.remove();
          };
          disposers.push(dispose);
          return dispose;
        },
        showToast: (message, variant = 'info') => showToast(message, variant),
        openModal: (opts) => {
          const layer = document.getElementById('modal-layer');
          if (!layer) return () => {};
          const backdrop = document.createElement('div');
          backdrop.className = 'modal-backdrop';
          const card = document.createElement('div');
          card.className = 'modal-card';
          if (opts.width) card.style.width = `min(${opts.width}px, 92vw)`;
          const header = document.createElement('div');
          header.className = 'modal-header';
          const h3 = document.createElement('h3');
          h3.textContent = opts.title;
          header.appendChild(h3);
          const body = document.createElement('div');
          card.append(header, body);
          backdrop.appendChild(card);
          layer.innerHTML = '';
          layer.appendChild(backdrop);

          let cleanup: (() => void) | void;
          const close = () => {
            if (typeof cleanup === 'function') cleanup();
            closeModal();
          };
          cleanup = opts.mount(body, close);
          backdrop.addEventListener('click', (ev) => {
            if (ev.target === backdrop) close();
          });
          disposers.push(close);
          return close;
        },
        confirm: (opts) => confirmModal(opts),
        prompt: (opts) => promptModal(opts),
      },
      workspace: {
        registerTabType: (tabType, mount) => {
          const key = `${pluginId}::${tabType}`;
          this.tabFactories.set(key, mount);
          const dispose = () => {
            this.tabFactories.delete(key);
          };
          disposers.push(dispose);
          return dispose;
        },
        openTab: (opts) => {
          store.openPluginTab({
            pluginId,
            pluginTabType: opts.type,
            title: opts.title,
            data: opts.data,
            inNewTab: opts.inNewTab,
          });
          store.setSection('panel');
        },
        openFloatingWindow: (opts) => {
          const layer =
            document.getElementById('floating-windows-layer') ?? document.body;
          const win = document.createElement('div');
          win.className = 'floating-tab-window';
          win.style.width = `${opts.width ?? 420}px`;
          win.style.height = `${opts.height ?? 300}px`;
          win.style.left = '120px';
          win.style.top = '90px';
          win.style.zIndex = '520';

          const header = document.createElement('div');
          header.className = 'floating-win-header';
          const titleEl = document.createElement('span');
          titleEl.className = 'floating-win-title';
          titleEl.textContent = opts.title;
          const closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.className = 'icon-btn';
          closeBtn.textContent = '✕';
          header.append(titleEl, closeBtn);

          const body = document.createElement('div');
          body.className = 'floating-win-body';
          win.append(header, body);
          layer.appendChild(win);

          let dragStartX = 0;
          let dragStartY = 0;
          let origLeft = 120;
          let origTop = 90;
          header.addEventListener('mousedown', (ev) => {
            if ((ev.target as HTMLElement).closest('button')) return;
            dragStartX = ev.clientX;
            dragStartY = ev.clientY;
            origLeft = parseInt(win.style.left || '120', 10);
            origTop = parseInt(win.style.top || '90', 10);
            const onMove = (mv: MouseEvent) => {
              win.style.left = `${origLeft + (mv.clientX - dragStartX)}px`;
              win.style.top = `${Math.max(32, origTop + (mv.clientY - dragStartY))}px`;
            };
            const onUp = () => {
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
          });

          let cleanup: (() => void) | void;
          const close = () => {
            if (typeof cleanup === 'function') cleanup();
            win.remove();
          };
          closeBtn.addEventListener('click', close);
          cleanup = opts.mount(body, close);
          disposers.push(close);
          return close;
        },
      },
      dom: {
        enhance: (selector, handler) => {
          const seen = new WeakSet<Element>();
          const cleanups: Array<() => void> = [];
          const scan = () => {
            document.querySelectorAll<HTMLElement>(selector).forEach((el) => {
              if (seen.has(el)) return;
              seen.add(el);
              const c = handler(el);
              if (typeof c === 'function') cleanups.push(c);
            });
          };
          scan();
          const observer = new MutationObserver(() => scan());
          observer.observe(document.body, { childList: true, subtree: true });
          const dispose = () => {
            observer.disconnect();
            for (const c of cleanups) {
              try {
                c();
              } catch {
                // Ignora erro
              }
            }
          };
          disposers.push(dispose);
          return dispose;
        },
        query: <T extends Element = Element>(selector: string) =>
          document.querySelector<T>(selector),
        queryAll: <T extends Element = Element>(selector: string) =>
          Array.from(document.querySelectorAll<T>(selector)),
      },
      settings: {
        getAll: () => ({ ...settingsState }),
        get: <T = unknown>(key: string, fallback?: T): T =>
          (key in settingsState ? settingsState[key] : fallback) as T,
        set: async (key: string, value: unknown) => {
          settingsState[key] = value;
          pkg.settings[key] = value;
          await window.synapse.plugins.saveSettings(pluginId, settingsState);
        },
        registerPanel: (panel) => {
          this.settingsPanels.set(pluginId, panel);
          const dispose = () => {
            this.settingsPanels.delete(pluginId);
          };
          disposers.push(dispose);
          return dispose;
        },
      },
      events: {
        on: (event, handler) => {
          const unsub = bus.on(event, handler);
          disposers.push(unsub);
          return unsub;
        },
      },
      vault: {
        getSnapshot: () => window.synapse.vault.getSnapshot(),
        readDocument: (filePath) => window.synapse.vault.readDocument(filePath),
        writeDocument: (filePath, content) =>
          window.synapse.vault.writeDocument(filePath, content),
        createDocument: (folderPath, name, content) =>
          window.synapse.vault.createDocument(folderPath, name, content),
        getGraph: () => window.synapse.vault.getGraph(),
        openMarkdown: (filePath, inNewTab) => {
          store.openMarkdownTab(filePath, inNewTab);
          store.setSection('panel');
        },
      },
      commands: {
        register: (opts) => {
          if (!opts.shortcut) return () => {};
          const onKeyDown = (ev: KeyboardEvent) => {
            if (store.isRecordingShortcut) return;
            if (matchesShortcut(ev, opts.shortcut!)) {
              ev.preventDefault();
              opts.run();
            }
          };
          window.addEventListener('keydown', onKeyDown);
          const dispose = () => window.removeEventListener('keydown', onKeyDown);
          disposers.push(dispose);
          return dispose;
        },
      },
      app: {
        getConfig: () => store.config,
        getTheme: () => store.themeStatus,
        setSection: (section) => store.setSection(section),
        reload: () => window.location.reload(),
      },
    };

    const inst: ActivePluginInstance = {
      pkg,
      disposers,
    };
    this.active.set(pluginId, inst);

    try {
      const mod: { exports: Record<string, unknown> } = { exports: {} };
      const fn = new Function(
        'module',
        'exports',
        pkg.compiledCode
      ) as (module: { exports: Record<string, unknown> }, exports: Record<string, unknown>) => void;
      fn(mod, mod.exports);

      const activate =
        (typeof mod.exports.activate === 'function'
          ? mod.exports.activate
          : typeof (mod.exports.default as { activate?: unknown })?.activate === 'function'
            ? (mod.exports.default as { activate: (c: SynapsePluginContext) => unknown }).activate
            : typeof mod.exports.default === 'function'
              ? (mod.exports.default as (c: SynapsePluginContext) => unknown)
              : null) as ((c: SynapsePluginContext) => unknown) | null;

      if (typeof mod.exports.deactivate === 'function') {
        inst.deactivateFn = mod.exports.deactivate as () => void;
      }

      if (activate) {
        const ret = activate(ctx);
        if (typeof ret === 'function') {
          disposers.push(ret as () => void);
        }
      }
    } catch (err) {
      inst.runtimeError = (err as Error).message;
      showToast(
        `Erro ao executar plugin "${pkg.manifest.name}": ${inst.runtimeError}`,
        'error'
      );
    }
  }
}

export const pluginRuntime = new PluginRuntimeManager();

class PluginTabView implements TabViewController {
  private readonly tab: TabItem;
  private cleanup?: () => void;

  constructor(tab: TabItem) {
    this.tab = tab;
  }

  public mount(container: HTMLElement): void {
    container.style.height = '100%';
    container.style.overflow = 'auto';
    this.cleanup = pluginRuntime.mountTab(this.tab, container);
  }

  public dispose(): void {
    this.cleanup?.();
  }
}

export function registerPluginTabModule(): void {
  registry.registerTabView('plugin', (tab) => new PluginTabView(tab));
}
