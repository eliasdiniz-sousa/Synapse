import type { SynapseConfig, ThemeMode, ThemePalette } from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { pluginRuntime } from '../../core/plugin-runtime';
import {
  formatKeyboardEvent,
  getDefaultShortcuts,
  SHORTCUT_DEFINITIONS,
} from '../../core/shortcuts';
import { store } from '../../core/store';
import { applyTypographyConfig } from '../../core/theme-applier';
import { openColorPickerPopover } from '../../ui/color-picker';
import {
  openExitGitModeModal,
  openGitBranchesModal,
  openGitPushModal,
} from '../../ui/git-modals';
import { iconSvg, type IconName } from '../../ui/icons';
import { confirmModal } from '../../ui/modal';
import { showToast } from '../../ui/toast';
import { refreshVaultSnapshot } from '../sidebar-panel/sidebar-panel';

type SettingsCategory =
  | 'appearance'
  | 'directories'
  | 'editor'
  | 'graph'
  | 'projects'
  | 'gitSync'
  | 'plugins'
  | 'shortcuts'
  | `plugin:${string}`;

const CATEGORIES: Array<{ id: SettingsCategory; label: string; icon: IconName }> = [
  { id: 'appearance', label: 'Aparência e Temas', icon: 'palette' },
  { id: 'directories', label: 'Cofre e Diretórios', icon: 'folder' },
  { id: 'editor', label: 'Editor Markdown', icon: 'fileText' },
  { id: 'graph', label: 'Grafo 2D e 3D', icon: 'graph' },
  { id: 'projects', label: 'Projetos e IA', icon: 'sparkles' },
  { id: 'gitSync', label: 'Meta Cofre', icon: 'gitBranch' },
  { id: 'plugins', label: 'Plugins', icon: 'puzzle' },
  { id: 'shortcuts', label: 'Atalhos de Teclado', icon: 'keyboard' },
];

export function initSettingsView(): void {
  const sectionEl = document.getElementById('section-settings');
  if (!sectionEl) return;

  let activeCategory: SettingsCategory = 'appearance';
  let cleanupPluginPanel: (() => void) | null = null;
  const undoStack: SynapseConfig[] = [];
  const redoStack: SynapseConfig[] = [];
  const MAX_HISTORY = 40;

  const cloneConfig = (c: SynapseConfig): SynapseConfig => ({
    ...c,
    themeColorOverrides: { ...(c.themeColorOverrides ?? {}) },
  });

  const pushUndoSnapshot = (prev: SynapseConfig) => {
    undoStack.push(cloneConfig(prev));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  };

  const applyConfigSnapshot = async (
    target: SynapseConfig,
    toastMsg: string
  ) => {
    const prevVault = store.config.vaultPath;
    store.config = await window.synapse.config.update(target);
    applyTypographyConfig(store.config);
    bus.emit('config:updated', store.config);
    if (prevVault !== store.config.vaultPath) {
      store.selectFolder(store.config.vaultPath);
      await refreshVaultSnapshot();
    }
    showToast(toastMsg, 'info');
    render();
  };

  const updateConfig = async (
    patch: Partial<SynapseConfig>,
    options?: { reloadVault?: boolean; toast?: string; recordHistory?: boolean }
  ) => {
    if (options?.recordHistory !== false && store.config) {
      pushUndoSnapshot(store.config);
    }
    store.config = await window.synapse.config.update(patch);
    applyTypographyConfig(store.config);
    bus.emit('config:updated', store.config);
    if (options?.reloadVault) {
      store.selectFolder(store.config.vaultPath);
      await refreshVaultSnapshot();
    }
    if (options?.toast) {
      showToast(options.toast, 'success');
    }
    render();
  };

  // Ctrl+Z e Ctrl+Shift+Z / Ctrl+Y para desfazer e refazer alterações nas Configurações
  window.addEventListener('keydown', (ev) => {
    if (store.activeSection !== 'settings') return;
    if (!(ev.ctrlKey || ev.metaKey)) return;
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const key = ev.key.toLowerCase();
    if (key === 'z' && !ev.shiftKey) {
      const prev = undoStack.pop();
      if (!prev) return;
      ev.preventDefault();
      redoStack.push(cloneConfig(store.config));
      void applyConfigSnapshot(prev, 'Configuração desfeita (Ctrl+Z)');
    } else if ((key === 'z' && ev.shiftKey) || key === 'y') {
      const next = redoStack.pop();
      if (!next) return;
      ev.preventDefault();
      undoStack.push(cloneConfig(store.config));
      void applyConfigSnapshot(next, 'Configuração refeita');
    }
  });

  const render = () => {
    if (cleanupPluginPanel) {
      cleanupPluginPanel();
      cleanupPluginPanel = null;
    }
    const cfg = store.config;
    const theme = store.themeStatus;
    if (!cfg || !theme) return;

    sectionEl.innerHTML = '';

    const layout = document.createElement('div');
    layout.className = 'settings-layout';

    // Coluna esquerda: Navegação por categorias
    const nav = document.createElement('aside');
    nav.className = 'settings-nav';
    nav.setAttribute('aria-label', 'Categorias de Configurações');

    nav.innerHTML = `
      <div class="settings-nav-header">
        <h2 class="settings-nav-title">Configurações</h2>
        <p class="settings-nav-sub">Synapse • Preferências</p>
      </div>
    `;

    const navList = document.createElement('div');
    navList.className = 'settings-nav-list';
    for (const cat of CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const selected = activeCategory === cat.id;
      btn.className = `settings-nav-btn ${selected ? 'is-active' : ''}`.trim();
      btn.setAttribute('aria-current', selected ? 'page' : 'false');
      btn.innerHTML = `${iconSvg(cat.icon)}<span>${cat.label}</span>`;
      btn.addEventListener('click', () => {
        activeCategory = cat.id;
        render();
      });
      navList.appendChild(btn);
    }

    const pluginPanels = pluginRuntime.getAllSettingsPanels();
    if (pluginPanels.length > 0) {
      const subHeader = document.createElement('div');
      subHeader.style.cssText =
        'padding:14px 12px 6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--color-text-muted);';
      subHeader.textContent = 'Plugins';
      navList.appendChild(subHeader);

      for (const item of pluginPanels) {
        const catId: SettingsCategory = `plugin:${item.pluginId}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        const selected = activeCategory === catId;
        btn.className = `settings-nav-btn ${selected ? 'is-active' : ''}`.trim();
        btn.setAttribute('aria-current', selected ? 'page' : 'false');
        btn.innerHTML = `${iconSvg('puzzle')}<span>${item.name}</span>`;
        btn.addEventListener('click', () => {
          activeCategory = catId;
          render();
        });
        navList.appendChild(btn);
      }
    }

    nav.appendChild(navList);

    // Coluna direita: Conteúdo da categoria ativa
    const scroll = document.createElement('div');
    scroll.className = 'settings-scroll';

    const container = document.createElement('div');
    container.className = 'settings-container';

    if (activeCategory === 'appearance') {
      renderAppearanceCategory(container, cfg);
    } else if (activeCategory === 'directories') {
      renderDirectoriesCategory(container, cfg);
    } else if (activeCategory === 'editor') {
      renderEditorCategory(container, cfg);
    } else if (activeCategory === 'graph') {
      renderGraphCategory(container, cfg);
    } else if (activeCategory === 'projects') {
      renderProjectsCategory(container, cfg);
    } else if (activeCategory === 'gitSync') {
      renderGitSyncCategory(container, cfg);
    } else if (activeCategory === 'plugins') {
      renderPluginsCategory(container);
    } else if (activeCategory.startsWith('plugin:')) {
      renderPluginDedicatedSettings(container, activeCategory.slice('plugin:'.length));
    } else if (activeCategory === 'shortcuts') {
      renderShortcutsCategory(container, cfg);
    }

    scroll.appendChild(container);
    layout.append(nav, scroll);
    sectionEl.appendChild(layout);
  };

  const renderAppearanceCategory = (container: HTMLElement, cfg: SynapseConfig) => {
    const theme = store.themeStatus;
    const currentMode: ThemeMode = cfg.themeMode ?? 'dark';

    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <h1 class="settings-page-title">Aparência e Temas</h1>
      <p class="settings-page-desc">
        Escolha como o Synapse acompanha o visual do seu sistema ou personalize via arquivo <code>.json</code> ao vivo.
      </p>
    `;
    container.appendChild(header);

    // 4 Cartões Visuais de Tema (Cor do Sistema, Tema Claro, Tema Escuro, .json)
    const themeSection = document.createElement('div');
    themeSection.innerHTML = `<div class="settings-section-label">Modo de Tema</div>`;

    const grid = document.createElement('div');
    grid.className = 'theme-cards-grid';

    const cards: Array<{
      mode: ThemeMode;
      title: string;
      desc: string;
      icon: IconName;
      previewHtml: string;
    }> = [
      {
        mode: 'system',
        title: 'Cor do Sistema',
        desc: 'Sincroniza ao vivo com o tema ativo do Omarchy (igual ao VS Code).',
        icon: 'monitor',
        previewHtml: `
          <div class="theme-mini-split">
            <div class="theme-mini-half" style="background:#0b111f;">
              <div class="theme-mini-bar" style="width:72%;background:#4da3ff;"></div>
              <div class="theme-mini-bar" style="width:90%;background:#33486e;"></div>
              <div class="theme-mini-bar" style="width:55%;background:#263759;"></div>
            </div>
            <div class="theme-mini-half" style="background:#f6f8fc;border-left:1px solid rgba(128,128,128,0.22);">
              <div class="theme-mini-bar" style="width:72%;background:#1d63dc;"></div>
              <div class="theme-mini-bar" style="width:88%;background:#b8c5d9;"></div>
              <div class="theme-mini-bar" style="width:52%;background:#d8e0ec;"></div>
            </div>
          </div>
        `,
      },
      {
        mode: 'light',
        title: 'Tema Claro',
        desc: 'Off-white editorial limpo de alto contraste sem ofuscar a leitura.',
        icon: 'sun',
        previewHtml: `
          <div class="theme-mini-sidebar" style="background:#edf1f7;border-right:1px solid #d8e0ec;">
            <div class="theme-mini-bar" style="width:75%;background:#b8c5d9;"></div>
            <div class="theme-mini-bar" style="width:90%;background:#1d63dc;"></div>
            <div class="theme-mini-bar" style="width:65%;background:#cbd5e1;"></div>
          </div>
          <div class="theme-mini-main" style="background:#f6f8fc;">
            <div class="theme-mini-bar" style="width:48%;height:7px;background:#111827;"></div>
            <div class="theme-mini-bar" style="width:92%;background:#cbd5e1;"></div>
            <div class="theme-mini-bar" style="width:76%;background:#cbd5e1;"></div>
          </div>
        `,
      },
      {
        mode: 'dark',
        title: 'Tema Escuro',
        desc: 'Preto puxado para azul abissal escuro com acento safira.',
        icon: 'moon',
        previewHtml: `
          <div class="theme-mini-sidebar" style="background:#0b111f;border-right:1px solid #1a2742;">
            <div class="theme-mini-bar" style="width:75%;background:#273a61;"></div>
            <div class="theme-mini-bar" style="width:90%;background:#4da3ff;"></div>
            <div class="theme-mini-bar" style="width:65%;background:#1e2e4f;"></div>
          </div>
          <div class="theme-mini-main" style="background:#060a13;">
            <div class="theme-mini-bar" style="width:48%;height:7px;background:#e8eef9;"></div>
            <div class="theme-mini-bar" style="width:92%;background:#273a61;"></div>
            <div class="theme-mini-bar" style="width:76%;background:#1c2b47;"></div>
          </div>
        `,
      },
      {
        mode: 'json',
        title: 'Arquivo .json',
        desc: 'Carrega sua paleta personalizada de um arquivo .json com hot-reload.',
        icon: 'code',
        previewHtml: `
          <div class="theme-mini-sidebar" style="background:${theme.palette.bgSurface};border-right:1px solid ${theme.palette.borderSubtle};">
            <div class="theme-mini-bar" style="width:70%;background:${theme.palette.accent};"></div>
            <div class="theme-mini-bar" style="width:85%;background:${theme.palette.borderStrong};"></div>
            <div class="theme-mini-bar" style="width:55%;background:${theme.palette.borderSubtle};"></div>
          </div>
          <div class="theme-mini-main" style="background:${theme.palette.bgBase};">
            <div class="theme-mini-bar" style="width:52%;height:7px;background:${theme.palette.textPrimary};"></div>
            <div class="theme-mini-bar" style="width:88%;background:${theme.palette.graphNode};"></div>
            <div class="theme-mini-bar" style="width:64%;background:${theme.palette.graphEdge};"></div>
          </div>
        `,
      },
    ];

    for (const cardDef of cards) {
      const isSelected = currentMode === cardDef.mode;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `theme-option-card ${isSelected ? 'is-selected' : ''}`.trim();
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      btn.innerHTML = `
        <div class="theme-mini-preview">${cardDef.previewHtml}</div>
        <div class="theme-card-meta">
          <div>
            <div class="theme-card-title-row">
              ${iconSvg(cardDef.icon)}
              <span>${cardDef.title}</span>
            </div>
            <div class="theme-card-desc">${cardDef.desc}</div>
          </div>
          ${
            isSelected
              ? `<span class="theme-check-badge" aria-label="Selecionado">${iconSvg('check')}</span>`
              : ''
          }
        </div>
      `;

      btn.addEventListener('click', async () => {
        if (cardDef.mode === 'json' && !cfg.themeJsonPath) {
          const picked = await window.synapse.config.pickJsonFile();
          if (picked) {
            await updateConfig(
              { themeMode: 'json', themeJsonPath: picked, syncOmarchyTheme: false },
              { toast: 'Tema .json aplicado com atualização ao vivo!' }
            );
          } else {
            await updateConfig({ themeMode: 'json', syncOmarchyTheme: false });
          }
          return;
        }
        await updateConfig(
          {
            themeMode: cardDef.mode,
            syncOmarchyTheme: cardDef.mode === 'system',
          },
          { toast: `Tema alterado para ${cardDef.title}.` }
        );
      });

      grid.appendChild(btn);
    }

    themeSection.appendChild(grid);
    container.appendChild(themeSection);

    // Painel contextual do tema ativo + seletor de arquivo .json quando modo === 'json'
    const detailPanel = document.createElement('div');
    detailPanel.className = 'theme-detail-panel';

    const spectrumColors = [
      theme.palette.bgBase,
      theme.palette.bgSurface,
      theme.palette.bgElevated,
      theme.palette.accent,
      theme.palette.graphNode,
      theme.palette.textPrimary,
    ];

    detailPanel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <div class="setting-name">Ativo agora: ${theme.name}</div>
          <div class="setting-desc">${
            theme.path
              ? `Monitorando ao vivo: <code>${theme.path}</code>`
              : currentMode === 'light'
                ? 'Paleta clara nativa do Synapse.'
                : currentMode === 'dark'
                  ? 'Paleta escura azul-abissal nativa do Synapse.'
                  : 'Selecione um arquivo .json abaixo para ativar.'
          }</div>
          ${
            theme.error
              ? `<div class="setting-desc" style="color:var(--color-danger);margin-top:4px;">${theme.error}</div>`
              : ''
          }
        </div>
      </div>
      <div class="theme-spectrum-bar" title="Espectro da paleta ativa">
        ${spectrumColors.map((hex) => `<span style="background:${hex};" title="${hex}"></span>`).join('')}
      </div>
    `;

    if (currentMode === 'json') {
      const jsonControls = document.createElement('div');
      jsonControls.className = 'path-control-bar';
      jsonControls.innerHTML = `
        <span class="path-pill" title="${cfg.themeJsonPath || ''}">${
          cfg.themeJsonPath || 'Nenhum arquivo .json selecionado'
        }</span>
        <button type="button" class="btn btn-primary btn-pick-json">Escolher .json</button>
        ${
          cfg.themeJsonPath
            ? '<button type="button" class="btn btn-clear-json">Limpar</button>'
            : ''
        }
      `;
      jsonControls.querySelector('.btn-pick-json')?.addEventListener('click', async () => {
        const picked = await window.synapse.config.pickJsonFile(
          cfg.themeJsonPath || undefined
        );
        if (picked) {
          await updateConfig(
            { themeMode: 'json', themeJsonPath: picked, syncOmarchyTheme: false },
            { toast: 'Tema .json carregado com hot-reload!' }
          );
        }
      });
      jsonControls.querySelector('.btn-clear-json')?.addEventListener('click', async () => {
        await updateConfig(
          { themeJsonPath: '', themeMode: 'dark' },
          { toast: 'Arquivo .json removido. Voltou para o Tema Escuro.' }
        );
      });
      detailPanel.appendChild(jsonControls);
    }

    container.appendChild(detailPanel);

    // Personalização individual de cada cor do app (com Color Picker RGB)
    const editableColors: Array<{
      key: keyof ThemePalette;
      name: string;
      desc: string;
    }> = [
      { key: 'accent', name: 'Detalhes e Destaque', desc: 'Botões primários, foco, indicadores e luz do grafo' },
      { key: 'accentHover', name: 'Destaque (Hover)', desc: 'Realce de botões e links ao passar o mouse' },
      { key: 'bgBase', name: 'Fundo Principal', desc: 'Fundo dos documentos e do espaço do grafo' },
      { key: 'bgSurface', name: 'Painéis e Menus', desc: 'Activity Bar, barra lateral e cabeçalhos' },
      { key: 'bgElevated', name: 'Cartões e Elevações', desc: 'Abas ativas, caixas elevadas e menus' },
      { key: 'borderSubtle', name: 'Bordas e Divisórias', desc: 'Linhas sutis entre painéis e cartões' },
      { key: 'textPrimary', name: 'Texto Principal', desc: 'Títulos e corpo dos documentos Markdown' },
      { key: 'textSecondary', name: 'Texto Secundário', desc: 'Árvore de arquivos e descrições' },
      { key: 'graphNode', name: 'Nós do Grafo', desc: 'Cor padrão dos pontos no Grafo 2D e 3D' },
      { key: 'graphEdge', name: 'Linhas do Grafo', desc: 'Conexões entre documentos no Grafo' },
    ];

    const overrides = cfg.themeColorOverrides ?? {};
    const hasOverrides = Object.keys(overrides).length > 0;

    const customColorsWrap = document.createElement('div');
    customColorsWrap.innerHTML = `
      <div class="color-overrides-header">
        <div class="settings-section-label" style="margin:0;">Personalizar Cada Cor do App</div>
        ${
          hasOverrides
            ? '<button type="button" class="btn btn-reset-all-colors" style="min-height:27px;padding:3px 10px;font-size:12px;">Restaurar cores do tema</button>'
            : ''
        }
      </div>
    `;

    customColorsWrap
      .querySelector('.btn-reset-all-colors')
      ?.addEventListener('click', () => {
        void updateConfig(
          { themeColorOverrides: {} },
          { toast: 'Todas as cores restauradas para o tema ativo.' }
        );
      });

    const colorGrid = document.createElement('div');
    colorGrid.className = 'color-overrides-grid';

    let colorPersistTimer: number | null = null;
    const scheduleColorOverride = (nextOverrides: Partial<ThemePalette>) => {
      store.config = { ...store.config, themeColorOverrides: nextOverrides };
      if (colorPersistTimer !== null) window.clearTimeout(colorPersistTimer);
      colorPersistTimer = window.setTimeout(() => {
        void window.synapse.config.update({ themeColorOverrides: nextOverrides });
        colorPersistTimer = null;
      }, 120);
    };

    for (const item of editableColors) {
      const activeHex = theme.palette[item.key];
      const isOverridden = Boolean(overrides[item.key]);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `color-token-tile ${isOverridden ? 'is-overridden' : ''}`.trim();
      tile.innerHTML = `
        <div class="color-token-info">
          <span class="color-token-name">${item.name}</span>
          <span class="color-token-sub">${item.desc}</span>
        </div>
        <span class="color-token-chip">
          <span class="color-token-swatch" style="background:${activeHex};"></span>
          <span>${activeHex}</span>
        </span>
      `;

      tile.addEventListener('click', () => {
        const snapshotBeforePicker = cloneConfig(store.config);
        let pushedPickerUndo = false;
        openColorPickerPopover({
          title: item.name,
          initialHex: activeHex,
          themeFallbackHex: activeHex,
          anchorRect: tile.getBoundingClientRect(),
          onChange: (hex) => {
            if (!pushedPickerUndo) {
              pushUndoSnapshot(snapshotBeforePicker);
              pushedPickerUndo = true;
            }
            const next: Partial<ThemePalette> = {
              ...(store.config.themeColorOverrides ?? {}),
              [item.key]: hex,
            };
            scheduleColorOverride(next);
          },
          onResetToTheme: () => {
            const next: Partial<ThemePalette> = {
              ...(store.config.themeColorOverrides ?? {}),
            };
            delete next[item.key];
            void updateConfig(
              { themeColorOverrides: next },
              { toast: `"${item.name}" voltou para a cor do tema.` }
            );
          },
        });
      });

      colorGrid.appendChild(tile);
    }

    customColorsWrap.appendChild(colorGrid);
    container.appendChild(customColorsWrap);

    // Escala / Zoom independente dos menus da interface
    const zoomWrap = document.createElement('div');
    const uiZoomPct = Math.round((cfg.uiZoom ?? 1) * 100);
    zoomWrap.innerHTML = `
      <div class="settings-section-label">Escala da Interface</div>
      <div class="settings-group">
        <div class="setting-row">
          <div class="setting-info">
            <span class="setting-name">Zoom dos menus do app</span>
            <span class="setting-desc">Também acessível com <code>Ctrl + Scroll</code> fora do documento (não altera o zoom do texto).</span>
          </div>
          <div class="setting-control">
            <div class="stepper-group">
              <button type="button" class="stepper-btn btn-zoom-out" aria-label="Diminuir zoom da interface">−</button>
              <span class="stepper-value">${uiZoomPct}%</span>
              <button type="button" class="stepper-btn btn-zoom-in" aria-label="Aumentar zoom da interface">+</button>
            </div>
            <button type="button" class="btn btn-zoom-reset">100%</button>
          </div>
        </div>
      </div>
    `;

    zoomWrap.querySelector('.btn-zoom-out')?.addEventListener('click', () => {
      const next = Math.round(Math.max(0.75, (cfg.uiZoom ?? 1) - 0.05) * 100) / 100;
      void updateConfig({ uiZoom: next });
    });
    zoomWrap.querySelector('.btn-zoom-in')?.addEventListener('click', () => {
      const next = Math.round(Math.min(1.5, (cfg.uiZoom ?? 1) + 0.05) * 100) / 100;
      void updateConfig({ uiZoom: next });
    });
    zoomWrap.querySelector('.btn-zoom-reset')?.addEventListener('click', () => {
      void updateConfig({ uiZoom: 1 });
    });

    container.appendChild(zoomWrap);
  };

  const renderDirectoriesCategory = (container: HTMLElement, cfg: SynapseConfig) => {
    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <h1 class="settings-page-title">Cofre e Diretórios</h1>
      <p class="settings-page-desc">
        Defina onde ficam suas notas Markdown e a pasta raiz de código usada pelo menu Projetos.
      </p>
    `;
    container.appendChild(header);

    const group = document.createElement('div');
    group.className = 'settings-group';
    group.innerHTML = `
      <div class="setting-row-stacked">
        <div class="setting-info">
          <span class="setting-name">Diretório do Cofre (Vault)</span>
          <span class="setting-desc">Pasta principal exibida no navegador de arquivos e indexada no Grafo 2D/3D.</span>
        </div>
        <div class="path-control-bar">
          <span class="path-pill" title="${cfg.vaultPath}">${cfg.vaultPath || 'Não definido'}</span>
          <button type="button" class="btn btn-primary btn-pick-vault">Alterar pasta</button>
        </div>
      </div>

      <div class="setting-row-stacked">
        <div class="setting-info">
          <span class="setting-name">Pasta de Projetos no PC</span>
          <span class="setting-desc">Onde cada projeto criado ganha sua pasta de código com <code>VaultProj.md</code> e <code>Plan.md</code>.</span>
        </div>
        <div class="path-control-bar">
          <span class="path-pill" title="${cfg.projectsPcPath}">${cfg.projectsPcPath || 'Não definido'}</span>
          <button type="button" class="btn btn-pick-projects-pc">Alterar pasta</button>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-vault-proj-sub">Subpasta de Projetos no Cofre</label>
          <span class="setting-desc">Pasta criada dentro do cofre para anotações complementares de cada projeto.</span>
        </div>
        <div class="setting-control">
          <input id="cfg-vault-proj-sub" type="text" class="text-input input-vault-proj-sub" value="${cfg.vaultProjectsSubfolder}" style="width:190px;" />
        </div>
      </div>
    `;

    group.querySelector('.btn-pick-vault')?.addEventListener('click', async () => {
      const picked = await window.synapse.config.pickDirectory(
        'Selecionar Diretório do Cofre',
        cfg.vaultPath
      );
      if (picked) {
        await updateConfig(
          { vaultPath: picked },
          { reloadVault: true, toast: 'Diretório do cofre atualizado.' }
        );
      }
    });

    group.querySelector('.btn-pick-projects-pc')?.addEventListener('click', async () => {
      const picked = await window.synapse.config.pickDirectory(
        'Selecionar Pasta de Projetos no PC',
        cfg.projectsPcPath
      );
      if (picked) {
        await updateConfig(
          { projectsPcPath: picked },
          { toast: 'Diretório de projetos no PC atualizado.' }
        );
      }
    });

    const subInput = group.querySelector<HTMLInputElement>('.input-vault-proj-sub')!;
    subInput.addEventListener('change', () => {
      void updateConfig({
        vaultProjectsSubfolder: subInput.value.trim() || 'Projetos',
      });
    });

    container.appendChild(group);
  };

  const renderEditorCategory = (container: HTMLElement, cfg: SynapseConfig) => {
    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <h1 class="settings-page-title">Editor Markdown</h1>
      <p class="settings-page-desc">
        Ajuste tipografia, leitura confortável, propriedades YAML e salvamento automático dos documentos.
      </p>
    `;
    container.appendChild(header);

    const group = document.createElement('div');
    group.className = 'settings-group';
    group.innerHTML = `
      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-font-size">Tamanho da fonte do documento</label>
          <span class="setting-desc">Também ajustável instantaneamente com <code>Ctrl + Scroll</code> dentro do documento.</span>
        </div>
        <div class="setting-control">
          <div class="stepper-group">
            <button type="button" class="stepper-btn btn-font-dec" aria-label="Diminuir fonte">−</button>
            <span class="stepper-value">${cfg.editorFontSize}px</span>
            <button type="button" class="stepper-btn btn-font-inc" aria-label="Aumentar fonte">+</button>
          </div>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Largura confortável de leitura</span>
          <span class="setting-desc">Centraliza o texto em até 800px para leitura sem cansaço visual.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-readable" ${cfg.editorReadableLineLength ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Cartão visual de Frontmatter YAML</span>
          <span class="setting-desc">Exibe tags e metadados no topo da nota em um cartão estruturado.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-fm-card" ${cfg.editorShowFrontmatterCard ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Números de linha</span>
          <span class="setting-desc">Exibe numeração discreta na margem esquerda do editor.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-line-nums" ${cfg.editorShowLineNumbers ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Auto-save automático</span>
          <span class="setting-desc">Salva automaticamente após parar de digitar (além de <code>Ctrl+S</code>).</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-autosave" ${cfg.autoSave ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>
    `;

    group.querySelector('.btn-font-dec')?.addEventListener('click', () => {
      void updateConfig({ editorFontSize: Math.max(10, cfg.editorFontSize - 1) });
    });
    group.querySelector('.btn-font-inc')?.addEventListener('click', () => {
      void updateConfig({ editorFontSize: Math.min(36, cfg.editorFontSize + 1) });
    });
    group.querySelector<HTMLInputElement>('.chk-readable')!.addEventListener('change', (ev) => {
      void updateConfig({
        editorReadableLineLength: (ev.target as HTMLInputElement).checked,
      });
    });
    group.querySelector<HTMLInputElement>('.chk-fm-card')!.addEventListener('change', (ev) => {
      void updateConfig({
        editorShowFrontmatterCard: (ev.target as HTMLInputElement).checked,
      });
    });
    group.querySelector<HTMLInputElement>('.chk-line-nums')!.addEventListener('change', (ev) => {
      void updateConfig({
        editorShowLineNumbers: (ev.target as HTMLInputElement).checked,
      });
    });
    group.querySelector<HTMLInputElement>('.chk-autosave')!.addEventListener('change', (ev) => {
      void updateConfig({
        autoSave: (ev.target as HTMLInputElement).checked,
      });
    });

    container.appendChild(group);
  };

  const renderGraphCategory = (container: HTMLElement, cfg: SynapseConfig) => {
    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <h1 class="settings-page-title">Grafo 2D e 3D</h1>
      <p class="settings-page-desc">
        Preferências padrão do Grafo (todas as alterações feitas no HUD do Grafo também ficam salvas automaticamente).
      </p>
    `;
    container.appendChild(header);

    const group = document.createElement('div');
    group.className = 'settings-group';
    group.innerHTML = `
      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-graph-dim">Dimensão padrão ao abrir</label>
          <span class="setting-desc">Alternável a qualquer momento dentro da aba do Grafo.</span>
        </div>
        <div class="setting-control">
          <select id="cfg-graph-dim" class="select-input sel-graph-dim" style="width:150px;">
            <option value="2d" ${cfg.graphDefaultDimension === '2d' ? 'selected' : ''}>Grafo 2D</option>
            <option value="3d" ${cfg.graphDefaultDimension === '3d' ? 'selected' : ''}>Grafo 3D</option>
            <option value="radial" ${cfg.graphDefaultDimension === 'radial' ? 'selected' : ''}>Grafo Radial</option>
          </select>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Setas nas pontas das conexões</span>
          <span class="setting-desc">Mostra a direção de referência entre os documentos conectados.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-graph-arrows" ${cfg.graphShowArrows ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Animação de surgimento dos nós</span>
          <span class="setting-desc">Quando desativada, todos os documentos e conexões aparecem imediatamente ao abrir o Grafo.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-graph-anim" ${cfg.graphAnimationEnabled !== false ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Delay aleatório entre nós (0.1s ~ 0.5s)</span>
          <span class="setting-desc">Alterna aleatoriamente o intervalo de surgimento entre 0.1s e 0.5s para um efeito mais orgânico.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-graph-random" ${cfg.graphRevealRandom ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-reveal-delay">Delay fixo entre cada nó (${((cfg.graphRevealDelayMs ?? 100) / 1000).toFixed(2)}s)</label>
          <span class="setting-desc">Usado quando o delay aleatório está desativado.</span>
        </div>
        <div class="setting-control" style="width:180px;">
          <input id="cfg-reveal-delay" type="range" class="graph-range range-reveal-delay" min="20" max="1500" step="20" value="${cfg.graphRevealDelayMs ?? 100}" ${cfg.graphRevealRandom ? 'disabled' : ''} />
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-speed-3d">Velocidade de voo WASD no 3D (${cfg.graphMoveSpeed3d})</label>
          <span class="setting-desc">Controla a rapidez da câmera ao navegar pelo espaço 3D.</span>
        </div>
        <div class="setting-control" style="width:180px;">
          <input id="cfg-speed-3d" type="range" class="graph-range range-speed-3d" min="80" max="480" step="20" value="${cfg.graphMoveSpeed3d}" />
        </div>
      </div>
    `;

    group.querySelector<HTMLSelectElement>('.sel-graph-dim')!.addEventListener('change', (ev) => {
      void updateConfig({
        graphDefaultDimension: (ev.target as HTMLSelectElement).value as '2d' | '3d' | 'radial',
      });
    });
    group.querySelector<HTMLInputElement>('.chk-graph-arrows')!.addEventListener('change', (ev) => {
      void updateConfig({
        graphShowArrows: (ev.target as HTMLInputElement).checked,
      });
    });
    group.querySelector<HTMLInputElement>('.chk-graph-anim')!.addEventListener('change', (ev) => {
      void updateConfig({
        graphAnimationEnabled: (ev.target as HTMLInputElement).checked,
      });
    });
    group.querySelector<HTMLInputElement>('.chk-graph-random')!.addEventListener('change', (ev) => {
      void updateConfig({
        graphRevealRandom: (ev.target as HTMLInputElement).checked,
      });
    });
    group.querySelector<HTMLInputElement>('.range-reveal-delay')!.addEventListener('change', (ev) => {
      void updateConfig({
        graphRevealDelayMs: Number((ev.target as HTMLInputElement).value),
      });
    });
    group.querySelector<HTMLInputElement>('.range-speed-3d')!.addEventListener('change', (ev) => {
      void updateConfig({
        graphMoveSpeed3d: Number((ev.target as HTMLInputElement).value),
      });
    });

    container.appendChild(group);
  };

  const renderProjectsCategory = (container: HTMLElement, cfg: SynapseConfig) => {
    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <h1 class="settings-page-title">Projetos e Antigravity CLI</h1>
      <p class="settings-page-desc">
        Configure a ponte com o Antigravity CLI usada pelo <strong>Create Smart Project</strong> para gerar <code>VaultProj.md</code> e <code>Plan.md</code>.
      </p>
    `;
    container.appendChild(header);

    const group = document.createElement('div');
    group.className = 'settings-group';
    group.innerHTML = `
      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-agy-bin">Binário do Antigravity CLI</label>
          <span class="setting-desc">Use <code>auto</code> para detecção automática do <code>agy</code> ou informe um caminho absoluto.</span>
        </div>
        <div class="setting-control">
          <input id="cfg-agy-bin" type="text" class="text-input input-agy-bin" value="${cfg.antigravityBinary}" style="width:220px;" />
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-agy-model">Modelo Padrão do Antigravity CLI</label>
          <span class="setting-desc">Modelo usado no chat do Create Smart Project.</span>
        </div>
        <div class="setting-control">
          <select id="cfg-agy-model" class="select-input sel-agy-model" style="width:200px;">
            <option value="gemini-4-hydrogen" ${(cfg.antigravityDefaultModel || 'gemini-4-hydrogen') === 'gemini-4-hydrogen' ? 'selected' : ''}>Gemini 4 Hydrogen</option>
            <option value="flash" ${cfg.antigravityDefaultModel === 'flash' ? 'selected' : ''}>Flash (rápido)</option>
            <option value="pro" ${cfg.antigravityDefaultModel === 'pro' ? 'selected' : ''}>Pro (complexo)</option>
          </select>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-default-ai">IA Alvo Padrão para o Plan.md</label>
          <span class="setting-desc">Agente pré-selecionado ao iniciar um novo Create Smart Project.</span>
        </div>
        <div class="setting-control">
          <select id="cfg-default-ai" class="select-input sel-default-ai" style="width:200px;">
            <option value="Antigravity CLI" ${cfg.defaultTargetAi === 'Antigravity CLI' ? 'selected' : ''}>Antigravity CLI</option>
            <option value="Claude Code" ${cfg.defaultTargetAi === 'Claude Code' ? 'selected' : ''}>Claude Code</option>
            <option value="OpenAI Codex" ${cfg.defaultTargetAi === 'OpenAI Codex' ? 'selected' : ''}>OpenAI Codex</option>
            <option value="Cursor Agent" ${cfg.defaultTargetAi === 'Cursor Agent' ? 'selected' : ''}>Cursor Agent</option>
          </select>
        </div>
      </div>
    `;

    group.querySelector<HTMLInputElement>('.input-agy-bin')!.addEventListener('change', (ev) => {
      void updateConfig({
        antigravityBinary: (ev.target as HTMLInputElement).value.trim() || 'auto',
      });
    });
    group.querySelector<HTMLSelectElement>('.sel-agy-model')!.addEventListener('change', (ev) => {
      void updateConfig({
        antigravityDefaultModel: (ev.target as HTMLSelectElement).value,
      });
    });
    group.querySelector<HTMLSelectElement>('.sel-default-ai')!.addEventListener('change', (ev) => {
      void updateConfig({
        defaultTargetAi: (ev.target as HTMLSelectElement).value,
      });
    });

    container.appendChild(group);
  };

  let stopRecordingShortcut: (() => void) | null = null;

  const renderGitSyncCategory = (container: HTMLElement, cfg: SynapseConfig) => {
    const isMeta = Boolean(store.userSession?.isMetaVault);
    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <h1 class="settings-page-title">Meta Cofre &amp; Sincronização Git</h1>
      <p class="settings-page-desc">
        Transforme este cofre em um <strong>Meta Cofre</strong> conectando-o a um repositório Git/GitHub. Isso cria o banco local <code>Data</code>, ativa contas por cofre, contagem de autoria e sincronização em equipe.
      </p>
    `;
    container.appendChild(header);

    if (!isMeta) {
      const metaCard = document.createElement('div');
      metaCard.className = 'git-sync-status-card';
      metaCard.innerHTML = `
        <div class="git-sync-status-main" style="flex:1;min-width:260px;">
          <strong>Este cofre ainda é um cofre simples</strong>
          <span class="git-sync-status-meta">
            Informe o repositório Git/GitHub abaixo e clique em <strong>Criar Meta Cofre</strong> para ativar login por cofre, banco <code>Data</code> e sincronização Git.
          </span>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
            <input type="text" class="text-input inp-meta-url" style="flex:1;min-width:240px;" placeholder="git@github.com:usuario/meu-cofre.git" value="${cfg.gitSyncRemoteUrl ?? ''}" />
            <input type="text" class="text-input inp-meta-branch" style="width:110px;" placeholder="main" value="${cfg.gitSyncBranch ?? 'main'}" />
            <button type="button" class="btn btn-primary btn-create-meta-vault">Criar Meta Cofre</button>
          </div>
        </div>
      `;
      metaCard.querySelector('.btn-create-meta-vault')?.addEventListener('click', async () => {
        const url = metaCard.querySelector<HTMLInputElement>('.inp-meta-url')!.value.trim();
        const branch = metaCard.querySelector<HTMLInputElement>('.inp-meta-branch')!.value.trim() || 'main';
        const res = await window.synapse.user.createMetaVault(url, branch);
        showToast(res.message, res.ok ? 'success' : 'error');
        if (res.ok) {
          store.config = await window.synapse.config.get();
          store.gitSyncStatus = res.status;
          store.userSession = res.userState;
          bus.emit('user:changed', res.userState);
          await refreshVaultSnapshot();
          render();
        }
      });
      container.appendChild(metaCard);
      return;
    }

    const st = store.gitSyncStatus;
    const author = store.userSession?.user;

    const statusCard = document.createElement('div');
    statusCard.className = `git-sync-status-card is-${st?.state ?? 'disabled'}`;
    statusCard.innerHTML = `
      <div class="git-sync-status-main">
        <strong>Status: ${st?.message ?? 'Sincronização Git desativada.'}</strong>
        <span class="git-sync-status-meta">
          ${st?.lastCommitSummary ? `Último commit: ${st.lastCommitSummary}` : 'Nenhum commit registrado ainda.'}
          ${author ? ` • Autor ativo: ${author.name} &lt;${author.email}&gt;` : ' • Faça login no menu Usuário para assinar commits com seu nome e e-mail.'}
        </span>
      </div>
      <div class="git-sync-status-actions">
        <button type="button" class="btn btn-git-check" ${!cfg.gitSyncEnabled ? 'disabled' : ''}>
          ${iconSvg('refresh')}
          <span>Verificar agora</span>
        </button>
        <button type="button" class="btn btn-git-pull" ${!cfg.gitSyncEnabled ? 'disabled' : ''}>
          ${iconSvg('cloudDownload')}
          <span>Atualizar (Pull)</span>
        </button>
        <button type="button" class="btn btn-git-branches" ${!cfg.gitSyncEnabled ? 'disabled' : ''}>
          ${iconSvg('gitBranch')}
          <span>Branches</span>
        </button>
        <button type="button" class="btn btn-primary btn-git-push" ${!cfg.gitSyncEnabled ? 'disabled' : ''}>
          ${iconSvg('cloudUpload')}
          <span>Salvar no GitHub (Push)</span>
        </button>
      </div>
    `;
    container.appendChild(statusCard);

    const group = document.createElement('div');
    group.className = 'settings-group';
    group.innerHTML = `
      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Ativar Sincronização Git / GitHub</span>
          <span class="setting-desc">Monitora o repositório periodicamente e exibe avisos na barra superior quando houver atualizações.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-git-enabled" ${cfg.gitSyncEnabled ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-git-url">URL do Repositório (SSH ou HTTPS)</label>
          <span class="setting-desc">Ex.: <code>git@github.com:usuario/meu-cofre.git</code> ou <code>https://github.com/usuario/meu-cofre.git</code></span>
        </div>
        <div class="setting-control" style="gap:8px;">
          <input id="cfg-git-url" type="text" class="text-input inp-git-url" style="width:280px;" placeholder="git@github.com:usuario/repo.git" value="${cfg.gitSyncRemoteUrl ?? ''}" />
          <button type="button" class="btn btn-primary btn-git-connect">Conectar</button>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-git-branch">Branch principal</label>
          <span class="setting-desc">Geralmente <code>main</code> ou <code>master</code>.</span>
        </div>
        <div class="setting-control">
          <input id="cfg-git-branch" type="text" class="text-input inp-git-branch" style="width:140px;" value="${cfg.gitSyncBranch ?? 'main'}" />
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <label class="setting-name" for="cfg-git-interval">Intervalo de verificação (${cfg.gitSyncIntervalSec ?? 60}s)</label>
          <span class="setting-desc">Frequência em segundos para checar atualizações no repositório remoto.</span>
        </div>
        <div class="setting-control" style="width:180px;">
          <input id="cfg-git-interval" type="range" class="graph-range rng-git-interval" min="15" max="300" step="15" value="${cfg.gitSyncIntervalSec ?? 60}" />
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Atualizar automaticamente ao abrir (Auto-Pull)</span>
          <span class="setting-desc">Baixa alterações do repositório automaticamente quando o Synapse inicia.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-git-autopull" ${cfg.gitSyncAutoPullOnOpen ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Enviar automaticamente ao salvar (Auto-Push)</span>
          <span class="setting-desc">Faz commit e push automático alguns segundos após salvar ou criar documentos.</span>
        </div>
        <div class="setting-control">
          <label class="toggle-switch">
            <input type="checkbox" class="chk-git-autopush" ${cfg.gitSyncAutoPushOnSave ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </label>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Integridade do banco Data</span>
          <span class="setting-desc">Verifica tabelas, registros órfãos, cores de branch e corrige erros automaticamente.</span>
        </div>
        <div class="setting-control">
          <button type="button" class="btn btn-check-repair-data">Verificar e Corrigir Data</button>
        </div>
      </div>

      <div class="setting-row">
        <div class="setting-info">
          <span class="setting-name">Sair do modo Git</span>
          <span class="setting-desc">Remove o repositório <code>.git</code>, desvincula do GitHub e retorna o cofre ao estado local padrão sem apagar seus documentos.</span>
        </div>
        <div class="setting-control">
          <button type="button" class="btn btn-danger btn-exit-git-mode">Sair do modo Git</button>
        </div>
      </div>
    `;

    container.appendChild(group);

    group.querySelector<HTMLInputElement>('.chk-git-enabled')!.addEventListener('change', (ev) => {
      void updateConfig({
        gitSyncEnabled: (ev.target as HTMLInputElement).checked,
      });
    });

    group.querySelector<HTMLButtonElement>('.btn-git-connect')!.addEventListener('click', async () => {
      const url = group.querySelector<HTMLInputElement>('.inp-git-url')!.value.trim();
      const branch = group.querySelector<HTMLInputElement>('.inp-git-branch')!.value.trim() || 'main';
      const res = await window.synapse.gitSync.connect(url, branch);
      showToast(res.message, res.ok ? 'success' : 'error');
      if (res.ok) {
        store.config = await window.synapse.config.get();
        store.gitSyncStatus = res.status;
        render();
      }
    });

    group.querySelector<HTMLInputElement>('.inp-git-branch')!.addEventListener('change', (ev) => {
      void updateConfig({
        gitSyncBranch: (ev.target as HTMLInputElement).value.trim() || 'main',
      });
    });

    group.querySelector<HTMLInputElement>('.rng-git-interval')!.addEventListener('change', (ev) => {
      void updateConfig({
        gitSyncIntervalSec: Number((ev.target as HTMLInputElement).value) || 60,
      });
    });

    group.querySelector<HTMLInputElement>('.chk-git-autopull')!.addEventListener('change', (ev) => {
      void updateConfig({
        gitSyncAutoPullOnOpen: (ev.target as HTMLInputElement).checked,
      });
    });

    group.querySelector<HTMLInputElement>('.chk-git-autopush')!.addEventListener('change', (ev) => {
      void updateConfig({
        gitSyncAutoPushOnSave: (ev.target as HTMLInputElement).checked,
      });
    });

    group.querySelector('.btn-check-repair-data')?.addEventListener('click', async () => {
      const report = await window.synapse.vault.checkDataIntegrity();
      if (!report.exists) {
        showToast('Nenhum arquivo Data encontrado neste cofre.', 'info');
        return;
      }
      if (report.healthy) {
        showToast('Banco Data íntegro e sem erros!', 'success');
        return;
      }
      const res = await window.synapse.vault.repairData();
      showToast(
        res.ok
          ? `Data corrigido: ${res.actions.join(' ')}`
          : `Erro ao corrigir Data: ${res.error ?? 'falha'}`,
        res.ok ? 'success' : 'error'
      );
    });

    group.querySelector('.btn-exit-git-mode')?.addEventListener('click', () => {
      void openExitGitModeModal(async () => {
        await refreshVaultSnapshot();
        render();
      });
    });

    statusCard.querySelector('.btn-git-check')?.addEventListener('click', async () => {
      const next = await window.synapse.gitSync.checkNow();
      store.gitSyncStatus = next;
      showToast(next.message, next.state === 'error' ? 'error' : 'info');
      render();
    });

    statusCard.querySelector('.btn-git-pull')?.addEventListener('click', async () => {
      const res = await window.synapse.gitSync.pull();
      store.gitSyncStatus = res.status;
      showToast(res.message, res.ok ? 'success' : 'error');
      if (res.ok) await refreshVaultSnapshot();
      render();
    });

    statusCard.querySelector('.btn-git-branches')?.addEventListener('click', () => {
      void openGitBranchesModal(async () => {
        await refreshVaultSnapshot();
        render();
      });
    });

    statusCard.querySelector('.btn-git-push')?.addEventListener('click', () => {
      void openGitPushModal(async () => {
        render();
      });
    });
  };

  const renderPluginsCategory = (container: HTMLElement) => {
    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <h1 class="settings-page-title">Plugins (TypeScript, CSS e HTML)</h1>
      <p class="settings-page-desc">
        Instale plugins do GitHub, URLs <code>.zip</code> ou pastas locais, e ative ou desative em tempo real.
      </p>
    `;
    container.appendChild(header);

    const installGroup = document.createElement('div');
    installGroup.className = 'settings-group';
    installGroup.innerHTML = `
      <div class="setting-row" style="flex-direction:column;align-items:stretch;gap:10px;">
        <div class="setting-info">
          <span class="setting-name">Instalar do GitHub ou Internet</span>
          <span class="setting-desc">Aceita <code>usuario/repositorio</code>, URL Git (<code>https://github.com/...</code>) ou link direto <code>.zip</code>.</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input type="text" class="text-input inp-plugin-url" style="flex:1;min-width:240px;" placeholder="https://github.com/usuario/meu-plugin ou usuario/repo" />
          <button type="button" class="btn btn-primary btn-plugin-install-url">Instalar da Web</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:4px;">
          <button type="button" class="btn btn-plugin-install-local">${iconSvg('folderPlus')} <span>Instalar de Pasta Local...</span></button>
          <button type="button" class="btn btn-plugin-create-sample">${iconSvg('sparkles')} <span>Criar Plugin Exemplo</span></button>
          <button type="button" class="btn btn-plugin-open-folder">${iconSvg('folder')} <span>Abrir Pasta de Plugins</span></button>
          <button type="button" class="btn btn-plugin-refresh">${iconSvg('refresh')} <span>Recarregar Lista</span></button>
        </div>
      </div>
    `;
    container.appendChild(installGroup);

    installGroup.querySelector('.btn-plugin-install-url')?.addEventListener('click', async () => {
      const inp = installGroup.querySelector<HTMLInputElement>('.inp-plugin-url');
      const btn = installGroup.querySelector<HTMLButtonElement>('.btn-plugin-install-url');
      const url = inp?.value.trim() ?? '';
      if (!url) {
        showToast('Informe a URL ou usuario/repo do plugin.', 'error');
        return;
      }
      if (btn) btn.disabled = true;
      try {
        const res = await window.synapse.plugins.installFromUrl(url);
        showToast(res.message, res.ok ? 'success' : 'error');
        if (res.ok && inp) inp.value = '';
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    installGroup.querySelector('.btn-plugin-install-local')?.addEventListener('click', async () => {
      const res = await window.synapse.plugins.installFromLocal();
      if (res.message !== 'Seleção cancelada.') {
        showToast(res.message, res.ok ? 'success' : 'error');
      }
    });

    installGroup.querySelector('.btn-plugin-create-sample')?.addEventListener('click', async () => {
      const res = await window.synapse.plugins.createSample();
      showToast(res.message, res.ok ? 'success' : 'error');
    });

    installGroup.querySelector('.btn-plugin-open-folder')?.addEventListener('click', () => {
      void window.synapse.plugins.openFolder();
    });

    installGroup.querySelector('.btn-plugin-refresh')?.addEventListener('click', async () => {
      const list = await window.synapse.plugins.list();
      pluginRuntime.syncPlugins(list);
      showToast('Plugins recarregados.', 'info');
    });

    const list = pluginRuntime.getPackages();
    const listWrap = document.createElement('div');
    listWrap.className = 'plugins-list-wrap';

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'settings-group';
      empty.innerHTML = `
        <div style="padding:18px;text-align:center;color:var(--color-text-muted);font-size:13px;">
          Nenhum plugin instalado ainda. Use <strong>Criar Plugin Exemplo</strong> ou instale pelo GitHub acima.
        </div>
      `;
      listWrap.appendChild(empty);
    } else {
      for (const pkg of list) {
        const card = document.createElement('div');
        card.className = 'plugin-card';
        const runtimeErr = pluginRuntime.getRuntimeError(pkg.manifest.id);
        const errText = pkg.error || runtimeErr;
        const panel = pluginRuntime.getSettingsPanel(pkg.manifest.id);

        card.innerHTML = `
          <div class="plugin-card-head">
            <div class="plugin-card-info">
              <div class="plugin-card-title-row">
                <strong>${pkg.manifest.name}</strong>
                <span class="plugin-version-badge">v${pkg.manifest.version}</span>
                ${pkg.manifest.author ? `<span class="plugin-author-text">por ${pkg.manifest.author}</span>` : ''}
              </div>
              <p class="plugin-card-desc">${pkg.manifest.description ?? 'Sem descrição.'}</p>
              ${errText ? `<p class="plugin-card-error">Erro: ${errText}</p>` : ''}
            </div>
            <div class="plugin-card-controls">
              <label class="toggle-switch" title="${pkg.enabled ? 'Desativar plugin' : 'Ativar plugin'}">
                <input type="checkbox" class="chk-plugin-enabled" ${pkg.enabled ? 'checked' : ''} />
                <span class="toggle-slider"></span>
              </label>
            </div>
          </div>
          <div class="plugin-card-actions">
            ${panel ? `<button type="button" class="btn btn-plugin-config" style="min-height:27px;font-size:12px;">Configurar</button>` : ''}
            <button type="button" class="btn btn-plugin-reload" style="min-height:27px;font-size:12px;">Recarregar</button>
            <button type="button" class="btn btn-danger btn-plugin-uninstall" style="min-height:27px;font-size:12px;">Desinstalar</button>
          </div>
          <div class="plugin-settings-host" hidden></div>
        `;

        card.querySelector<HTMLInputElement>('.chk-plugin-enabled')?.addEventListener('change', async (ev) => {
          const checked = (ev.target as HTMLInputElement).checked;
          await window.synapse.plugins.setEnabled(pkg.manifest.id, checked);
          showToast(
            checked
              ? `Plugin "${pkg.manifest.name}" ativado.`
              : `Plugin "${pkg.manifest.name}" desativado.`,
            'info'
          );
        });

        card.querySelector('.btn-plugin-reload')?.addEventListener('click', () => {
          pluginRuntime.reloadPlugin(pkg.manifest.id);
          showToast(`Plugin "${pkg.manifest.name}" recarregado.`, 'info');
        });

        card.querySelector('.btn-plugin-uninstall')?.addEventListener('click', async () => {
          const ok = await confirmModal({
            title: `Desinstalar "${pkg.manifest.name}"?`,
            message: 'A pasta do plugin será removida permanentemente.',
            confirmText: 'Desinstalar',
            danger: true,
          });
          if (!ok) return;
          const res = await window.synapse.plugins.uninstall(pkg.manifest.id);
          showToast(res.message, res.ok ? 'success' : 'error');
        });

        if (panel) {
          card.querySelector('.btn-plugin-config')?.addEventListener('click', () => {
            activeCategory = `plugin:${pkg.manifest.id}`;
            render();
          });
        }

        listWrap.appendChild(card);
      }
    }

    container.appendChild(listWrap);
  };

  const renderPluginDedicatedSettings = (
    container: HTMLElement,
    pluginId: string
  ) => {
    const pkg = pluginRuntime.getPackages().find((p) => p.manifest.id === pluginId);
    const panel = pluginRuntime.getSettingsPanel(pluginId);

    if (!pkg || !panel) {
      activeCategory = 'plugins';
      renderPluginsCategory(container);
      return;
    }

    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
        <button type="button" class="btn btn-back-plugins" style="min-height:26px;font-size:12px;">← Voltar para Plugins</button>
        <span class="plugin-version-badge">v${pkg.manifest.version}</span>
        ${pkg.manifest.author ? `<span class="plugin-author-text">por ${pkg.manifest.author}</span>` : ''}
      </div>
      <h1 class="settings-page-title">${panel.title || pkg.manifest.name}</h1>
      <p class="settings-page-desc">${pkg.manifest.description ?? 'Configurações personalizadas do plugin.'}</p>
    `;
    header.querySelector('.btn-back-plugins')?.addEventListener('click', () => {
      activeCategory = 'plugins';
      render();
    });
    container.appendChild(header);

    const group = document.createElement('div');
    group.className = 'settings-group';
    group.style.padding = '16px';
    const body = document.createElement('div');
    group.appendChild(body);
    container.appendChild(group);

    const maybeCleanup = panel.mount(body);
    if (typeof maybeCleanup === 'function') {
      cleanupPluginPanel = maybeCleanup;
    }
  };

  const renderShortcutsCategory = (
    container: HTMLElement,
    cfg: SynapseConfig
  ) => {
    if (stopRecordingShortcut) {
      stopRecordingShortcut();
      stopRecordingShortcut = null;
    }

    const header = document.createElement('header');
    header.className = 'settings-page-header';
    header.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <h1 class="settings-page-title">Atalhos de Teclado</h1>
          <p class="settings-page-desc">
            Clique em <strong>Alterar</strong> e pressione a combinação de teclas desejada (pressione <code>Esc</code> para cancelar).
          </p>
        </div>
        <button type="button" class="btn btn-reset-shortcuts">Restaurar padrões</button>
      </div>
    `;

    header
      .querySelector('.btn-reset-shortcuts')
      ?.addEventListener('click', () => {
        void updateConfig(
          { shortcuts: getDefaultShortcuts() },
          { toast: 'Atalhos restaurados para os valores padrão.' }
        );
      });
    container.appendChild(header);

    const shortcuts = {
      ...getDefaultShortcuts(),
      ...(cfg.shortcuts ?? {}),
    };

    const group = document.createElement('div');
    group.className = 'settings-group';

    for (const def of SHORTCUT_DEFINITIONS) {
      const currentCombo = shortcuts[def.id] || def.defaultCombo;
      const row = document.createElement('div');
      row.className = 'setting-row';

      const keysHtml = currentCombo
        .split('+')
        .map((k) => `<kbd class="shortcut-kbd">${k}</kbd>`)
        .join('<span class="shortcut-plus">+</span>');

      row.innerHTML = `
        <div class="setting-info">
          <span class="setting-name">${def.label}</span>
          <span class="setting-desc">${def.description}</span>
        </div>
        <div class="setting-control">
          <div class="shortcut-keys-display">${keysHtml}</div>
          <button type="button" class="btn btn-record-shortcut" style="min-width:96px;">Alterar</button>
        </div>
      `;

      const recordBtn = row.querySelector<HTMLButtonElement>('.btn-record-shortcut')!;
      const displayEl = row.querySelector<HTMLElement>('.shortcut-keys-display')!;

      recordBtn.addEventListener('click', () => {
        if (stopRecordingShortcut) {
          stopRecordingShortcut();
          stopRecordingShortcut = null;
        }

        store.isRecordingShortcut = true;
        recordBtn.classList.add('btn-primary');
        recordBtn.textContent = 'Ouvindo...';
        displayEl.innerHTML =
          '<span style="font-size:12px;color:var(--color-accent);">Pressione as teclas...</span>';

        const cleanup = () => {
          store.isRecordingShortcut = false;
          window.removeEventListener('keydown', onKeyCapture, true);
        };

        const onKeyCapture = (ev: KeyboardEvent) => {
          ev.preventDefault();
          ev.stopPropagation();

          if (ev.key === 'Escape') {
            cleanup();
            stopRecordingShortcut = null;
            render();
            return;
          }

          const combo = formatKeyboardEvent(ev);
          if (!combo) return;

          cleanup();
          stopRecordingShortcut = null;
          void updateConfig(
            {
              shortcuts: {
                ...shortcuts,
                [def.id]: combo,
              },
            },
            { toast: `Atalho "${def.label}" definido para ${combo}.` }
          );
        };

        stopRecordingShortcut = cleanup;
        window.addEventListener('keydown', onKeyCapture, true);
      });

      group.appendChild(row);
    }

    container.appendChild(group);
  };

  bus.on('theme:updated', render);
  bus.on('git-sync:updated', () => {
    if (store.activeSection === 'settings' && activeCategory === 'gitSync') {
      render();
    }
  });
  bus.on('plugins:updated', () => {
    if (
      store.activeSection === 'settings' &&
      (activeCategory === 'plugins' || activeCategory.startsWith('plugin:'))
    ) {
      render();
    }
  });
  bus.on('section:changed', (sec) => {
    if (sec === 'settings') render();
  });

  render();
}
