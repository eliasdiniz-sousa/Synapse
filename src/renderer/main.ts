import { bus } from './core/event-bus';
import {
  extractExternalFilePaths,
  isExternalFileDrag,
  openExternalFileForPreview,
} from './core/external-drop';
import { pluginRuntime, registerPluginTabModule } from './core/plugin-runtime';
import { getDefaultShortcuts, matchesShortcut } from './core/shortcuts';
import { store } from './core/store';
import { applyThemePalette, applyTypographyConfig } from './core/theme-applier';
import { initActivityBar } from './modules/activity-bar/activity-bar';
import { registerCanvasModule } from './modules/canvas/canvas-view';
import { registerMarkdownEditorModule } from './modules/editor/markdown-editor-view';
import { registerGraphModule } from './modules/graph/graph-view';
import { registerImageModule } from './modules/image/image-view';
import { registerSqliteModule } from './modules/sqlite/sqlite-view';
import { initProjectsView } from './modules/projects/projects-view';
import { initSettingsView } from './modules/settings/settings-view';
import { initUserView } from './modules/user/user-view';
import {
  initSidebarPanel,
  refreshVaultSnapshot,
} from './modules/sidebar-panel/sidebar-panel';
import { registerTerminalModule } from './modules/terminal/terminal-view';
import { initWorkspaceTabs } from './modules/workspace-tabs/workspace-tabs';
import { openContextMenu } from './ui/context-menu';
import {
  openExitGitModeModal,
  openGitBranchesModal,
  openGitPushModal,
} from './ui/git-modals';
import { iconSvg } from './ui/icons';
import { closeModal } from './ui/modal';
import { showToast } from './ui/toast';

function initTitlebarControls(): void {
  const btnMin = document.getElementById('btn-win-min');
  const btnMax = document.getElementById('btn-win-max');
  const btnClose = document.getElementById('btn-win-close');

  if (btnMin) {
    btnMin.innerHTML = iconSvg('minimize');
    btnMin.addEventListener('click', () => {
      void window.synapse.window.minimize();
    });
  }
  if (btnMax) {
    btnMax.innerHTML = iconSvg('maximize');
    btnMax.addEventListener('click', () => {
      void window.synapse.window.toggleMaximize();
    });
  }
  if (btnClose) {
    btnClose.innerHTML = iconSvg('close');
    btnClose.addEventListener('click', () => {
      void window.synapse.window.close();
    });
  }
}

function updateTitlebarMeta(): void {
  const ctxEl = document.getElementById('titlebar-context');
  const badgeEl = document.getElementById('titlebar-theme-badge');

  if (ctxEl && store.vaultSnapshot) {
    ctxEl.textContent = store.vaultSnapshot.exists
      ? `${store.vaultSnapshot.vaultName} — ${store.vaultSnapshot.markdownFiles.length} notas`
      : 'Nenhum cofre aberto';
  }
  if (badgeEl && store.themeStatus) {
    badgeEl.textContent = store.themeStatus.name;
  }
}

let lastNotifiedBehindCount = 0;

function updateTitlebarGitBadge(status = store.gitSyncStatus): void {
  const gitBtn = document.getElementById('titlebar-git-badge');
  if (!gitBtn) return;

  if (!status || !status.enabled) {
    gitBtn.hidden = true;
    lastNotifiedBehindCount = 0;
    return;
  }

  gitBtn.hidden = false;
  gitBtn.classList.remove('is-behind', 'is-dirty', 'is-synced', 'is-error');

  if (status.state === 'behind' || status.state === 'diverged') {
    gitBtn.classList.add('is-behind');
    gitBtn.textContent = `Git: ${status.behindCount} atualização(ões)`;
    gitBtn.title = status.message;
    if (status.behindCount > 0 && status.behindCount !== lastNotifiedBehindCount) {
      lastNotifiedBehindCount = status.behindCount;
      showToast(
        `Repositório atualizado: ${status.behindCount} novo(s) commit(s) disponível(is).`,
        'info'
      );
    }
  } else if (status.state === 'dirty' || status.state === 'ahead') {
    gitBtn.classList.add('is-dirty');
    const count = status.dirtyCount + status.aheadCount;
    gitBtn.textContent = `Git: ${count} pendente(s)`;
    gitBtn.title = status.message;
    lastNotifiedBehindCount = 0;
  } else if (status.state === 'error') {
    gitBtn.classList.add('is-error');
    gitBtn.textContent = 'Git: Erro';
    gitBtn.title = status.error ?? status.message;
    lastNotifiedBehindCount = 0;
  } else if (status.state === 'synced') {
    gitBtn.classList.add('is-synced');
    gitBtn.textContent = 'Git: Sincronizado';
    gitBtn.title = status.lastCommitSummary || status.message;
    lastNotifiedBehindCount = 0;
  } else {
    gitBtn.textContent = 'Git: Configurar';
    gitBtn.title = status.message;
    lastNotifiedBehindCount = 0;
  }
}

function initTitlebarGitMenu(): void {
  const gitBtn = document.getElementById('titlebar-git-badge');
  if (!gitBtn) return;

  let popoverEl: HTMLElement | null = null;
  let hideTimer: number | null = null;

  const hidePopover = () => {
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    popoverEl?.remove();
    popoverEl = null;
  };

  const scheduleHidePopover = () => {
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      hidePopover();
    }, 150);
  };

  const escapeText = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const showPendingPopover = async () => {
    if (hideTimer !== null) {
      window.clearTimeout(hideTimer);
      hideTimer = null;
    }
    const status = store.gitSyncStatus;
    if (!status || !status.enabled) return;

    let files = status.dirtyFiles;
    if (files === undefined && status.isGitRepo) {
      try {
        const overview = await window.synapse.gitSync.getBranchesOverview();
        files = overview.changedFiles;
      } catch {
        files = [];
      }
    }
    const list = files ?? [];

    hidePopover();
    const pop = document.createElement('div');
    pop.className = 'git-pending-popover';
    const rect = gitBtn.getBoundingClientRect();
    pop.style.top = `${Math.round(rect.bottom + 6)}px`;
    pop.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;

    pop.innerHTML = `
      <div class="git-pending-pop-head">
        <strong>${list.length > 0 ? `${list.length} arquivo(s) pendente(s)` : 'Estado do Git'}</strong>
        <span>${escapeText(status.branch || 'main')}</span>
      </div>
      ${
        list.length === 0
          ? `<div class="git-pending-pop-empty">${escapeText(status.message)}</div>`
          : `<div class="git-pending-pop-list">
              ${list
                .slice(0, 40)
                .map(
                  (f) => `
                <div class="git-file-row">
                  <span class="git-file-badge">${escapeText(f.status)}</span>
                  <span class="git-file-path" title="${escapeText(f.path)}">${escapeText(f.path)}</span>
                </div>
              `
                )
                .join('')}
            </div>`
      }
    `;

    pop.addEventListener('mouseenter', () => {
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
    });
    pop.addEventListener('mouseleave', scheduleHidePopover);

    document.body.appendChild(pop);
    popoverEl = pop;
  };

  gitBtn.addEventListener('mouseenter', () => {
    void showPendingPopover();
  });
  gitBtn.addEventListener('mouseleave', scheduleHidePopover);

  gitBtn.addEventListener('click', () => {
    hidePopover();
    const rect = gitBtn.getBoundingClientRect();
    openContextMenu({
      x: Math.round(rect.left),
      y: Math.round(rect.bottom + 4),
      header: 'Sincronização Git',
      items: [
        {
          label: 'Atualizar do GitHub (Pull)',
          icon: 'cloudDownload',
          onSelect: async () => {
            const res = await window.synapse.gitSync.pull();
            showToast(res.message, res.ok ? 'success' : 'error');
            if (res.ok) await refreshVaultSnapshot();
          },
        },
        {
          label: 'Salvar no GitHub (Push)...',
          icon: 'cloudUpload',
          onSelect: () => {
            void openGitPushModal();
          },
        },
        {
          label: 'Gerenciar Branches...',
          icon: 'gitBranch',
          onSelect: () => {
            void openGitBranchesModal(() => refreshVaultSnapshot());
          },
        },
        {
          label: 'Verificar atualizações agora',
          icon: 'refresh',
          onSelect: async () => {
            const st = await window.synapse.gitSync.checkNow();
            showToast(st.message, st.state === 'error' ? 'error' : 'info');
          },
        },
        { type: 'separator' },
        {
          label: 'Configurar Sincronização Git',
          icon: 'settings',
          onSelect: () => {
            store.setSection('settings');
          },
        },
        {
          label: 'Sair do modo Git...',
          icon: 'logOut',
          danger: true,
          onSelect: () => {
            void openExitGitModeModal(() => refreshVaultSnapshot());
          },
        },
      ],
    });
  });
}

let lastPointerTarget: EventTarget | null = null;
let zoomPersistTimer: number | null = null;
let zoomHudTimer: number | null = null;

function showZoomPill(text: string): void {
  let pill = document.getElementById('synapse-zoom-hud');
  if (!pill) {
    pill = document.createElement('div');
    pill.id = 'synapse-zoom-hud';
    pill.className = 'zoom-hud-pill';
    document.body.appendChild(pill);
  }
  pill.textContent = text;
  if (zoomHudTimer !== null) window.clearTimeout(zoomHudTimer);
  zoomHudTimer = window.setTimeout(() => {
    pill?.remove();
    zoomHudTimer = null;
  }, 1100);
}

function isTargetInsideDocument(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('.editor-scroll-area, .editor-shell'));
}

function schedulePersistZoom(): void {
  if (zoomPersistTimer !== null) window.clearTimeout(zoomPersistTimer);
  zoomPersistTimer = window.setTimeout(() => {
    void window.synapse.config.update({
      documentZoom: store.config.documentZoom,
      uiZoom: store.config.uiZoom,
    });
  }, 320);
}

function applyContextualZoom(
  direction: 'in' | 'out' | 'reset',
  target: EventTarget | null
): void {
  const insideDoc = isTargetInsideDocument(target);

  if (insideDoc) {
    const current = store.config.documentZoom ?? 1;
    const rawNext =
      direction === 'reset'
        ? 1
        : current + (direction === 'in' ? 0.08 : -0.08);
    const next = Math.round(Math.max(0.65, Math.min(2.2, rawNext)) * 100) / 100;
    store.config = { ...store.config, documentZoom: next };
    applyTypographyConfig(store.config);
    showZoomPill(`Zoom do Documento: ${Math.round(next * 100)}%`);
    schedulePersistZoom();
  } else {
    const current = store.config.uiZoom ?? 1;
    const rawNext =
      direction === 'reset'
        ? 1
        : current + (direction === 'in' ? 0.05 : -0.05);
    const next = Math.round(Math.max(0.75, Math.min(1.5, rawNext)) * 100) / 100;
    store.config = { ...store.config, uiZoom: next };
    applyTypographyConfig(store.config);
    showZoomPill(`Zoom do App: ${Math.round(next * 100)}%`);
    schedulePersistZoom();
  }
}

function registerSmartZoomControls(): void {
  window.addEventListener(
    'mousemove',
    (ev) => {
      lastPointerTarget = ev.target;
    },
    { passive: true }
  );

  // Ctrl + Scroll do mouse: dentro do documento controla zoom do documento; fora controla zoom do menu/app
  window.addEventListener(
    'wheel',
    (ev) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      if (ev.deltaY === 0) return;
      applyContextualZoom(ev.deltaY < 0 ? 'in' : 'out', ev.target);
    },
    { passive: false, capture: true }
  );
}

function registerGlobalShortcuts(): void {
  window.addEventListener('keydown', (ev) => {
    if (store.isRecordingShortcut) return;

    const key = ev.key.toLowerCase();
    if (ev.ctrlKey || ev.metaKey) {
      if (key === '=' || key === '+') {
        ev.preventDefault();
        applyContextualZoom('in', lastPointerTarget ?? document.activeElement);
        return;
      }
      if (key === '-') {
        ev.preventDefault();
        applyContextualZoom('out', lastPointerTarget ?? document.activeElement);
        return;
      }
      if (key === '0') {
        ev.preventDefault();
        applyContextualZoom('reset', lastPointerTarget ?? document.activeElement);
        return;
      }
      if (key === '1' && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        store.setSection('panel');
        return;
      }
      if (key === '3' && !ev.shiftKey && !ev.altKey) {
        ev.preventDefault();
        store.setSection('user');
        return;
      }
    }

    const shortcuts = {
      ...getDefaultShortcuts(),
      ...(store.config?.shortcuts ?? {}),
    };

    if (matchesShortcut(ev, shortcuts.openGraph)) {
      ev.preventDefault();
      store.setSection('panel');
      store.openGraphTab();
    } else if (matchesShortcut(ev, shortcuts.openProjects)) {
      ev.preventDefault();
      store.setSection('projects');
    } else if (matchesShortcut(ev, shortcuts.closeApp)) {
      ev.preventDefault();
      void window.synapse.window.close();
    } else if (matchesShortcut(ev, shortcuts.openTerminal)) {
      ev.preventDefault();
      store.setSection('panel');
      store.openTerminalTab();
    } else if (matchesShortcut(ev, shortcuts.searchDocuments)) {
      ev.preventDefault();
      bus.emit('command:search-documents', undefined);
    } else if (matchesShortcut(ev, shortcuts.newDocument)) {
      ev.preventDefault();
      store.setSection('panel');
      bus.emit('command:new-document', {});
    } else if (matchesShortcut(ev, shortcuts.toggleSidebar)) {
      ev.preventDefault();
      bus.emit('command:toggle-sidebar', undefined);
    } else if (matchesShortcut(ev, shortcuts.openSettings)) {
      ev.preventDefault();
      store.setSection('settings');
    }
  });
}

async function bootstrap(): Promise<void> {
  initTitlebarControls();

  // 1. Carrega configuração, tema ativo, sessão do usuário e status Git
  const [config, themeStatus, userSession, gitSyncStatus] = await Promise.all([
    window.synapse.config.get(),
    window.synapse.theme.getStatus(),
    window.synapse.user.getState(),
    window.synapse.gitSync.getStatus(),
  ]);

  store.config = config;
  store.themeStatus = themeStatus;
  store.userSession = userSession;
  store.gitSyncStatus = gitSyncStatus;

  applyThemePalette(themeStatus);
  applyTypographyConfig(config);

  // 2. Registra os módulos de visualização de abas (arquitetura extensível)
  registerMarkdownEditorModule();
  registerGraphModule();
  registerTerminalModule();
  registerCanvasModule();
  registerImageModule();
  registerSqliteModule();

  // 3. Inicializa os módulos principais da interface
  initActivityBar();
  initSidebarPanel();
  initWorkspaceTabs();
  initProjectsView();
  initUserView();
  initSettingsView();
  registerSmartZoomControls();
  registerGlobalShortcuts();
  initExternalFileDrop();

  await refreshVaultSnapshot();
  updateTitlebarMeta();
  initTitlebarGitMenu();
  updateTitlebarGitBadge(gitSyncStatus);
  registerPluginTabModule();
  await pluginRuntime.init();

  if (config.gitSyncEnabled && config.gitSyncAutoPullOnOpen) {
    void window.synapse.gitSync.pull().then(async (res) => {
      if (res.ok) {
        await refreshVaultSnapshot();
        showToast('Cofre atualizado automaticamente do repositório.', 'success');
      }
    });
  }

  // Verifica integridade do banco SQLite Data ao abrir o app
  void window.synapse.vault.checkDataIntegrity().then((report) => {
    if (!report.exists || report.healthy) return;
    const layer = document.getElementById('modal-layer');
    if (!layer) return;
    layer.innerHTML = '';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const card = document.createElement('div');
    card.className = 'modal-card';
    card.innerHTML = `
      <div class="modal-header">
        <h3 class="modal-title">Erros detectados no banco Data</h3>
      </div>
      <div class="modal-body">
        <p style="margin:0 0 8px;font-size:13px;color:var(--color-text-secondary);">
          Foram encontrados os seguintes problemas no arquivo <code>Data</code> deste cofre:
        </p>
        <ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--color-text-primary);">
          ${report.issues.map((i) => `<li>${i.replace(/</g, '&lt;')}</li>`).join('')}
        </ul>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-later-data">Depois</button>
        <button type="button" class="btn btn-primary btn-repair-data">Corrigir Data agora</button>
      </div>
    `;
    backdrop.appendChild(card);
    layer.appendChild(backdrop);

    card.querySelector('.btn-later-data')?.addEventListener('click', () => closeModal());
    card.querySelector('.btn-repair-data')?.addEventListener('click', async () => {
      const res = await window.synapse.vault.repairData();
      closeModal();
      store.userSession = await window.synapse.user.getState();
      bus.emit('user:changed', store.userSession);
      await refreshVaultSnapshot();
      showToast(
        res.ok
          ? `Data corrigido: ${res.actions.join(' ')}`
          : `Falha ao corrigir Data: ${res.error ?? 'erro'}`,
        res.ok ? 'success' : 'error'
      );
    });
  });

  // 4. Escuta atualizações em tempo real do Main Process (tema, cofre e Git Sync)
  window.synapse.gitSync.onStatusUpdated((status) => {
    store.gitSyncStatus = status;
    updateTitlebarGitBadge(status);
    bus.emit('git-sync:updated', status);
  });
  window.synapse.theme.onUpdated((nextTheme) => {
    store.themeStatus = nextTheme;
    applyThemePalette(nextTheme);
    updateTitlebarMeta();
    bus.emit('theme:updated', nextTheme);
    if (nextTheme.error) {
      showToast(nextTheme.error, 'error');
    }
  });

  window.synapse.vault.onChanged(() => {
    void refreshVaultSnapshot().then(() => {
      updateTitlebarMeta();
      bus.emit('graph:data-changed', undefined);
    });
  });

  bus.on('vault:updated', updateTitlebarMeta);
}

function initExternalFileDrop(): void {
  // Evita que o Electron navegue para o arquivo arrastado
  window.addEventListener('dragover', (ev) => {
    if (isExternalFileDrag(ev.dataTransfer)) {
      ev.preventDefault();
    }
  });
  window.addEventListener('drop', (ev) => {
    if (isExternalFileDrag(ev.dataTransfer)) {
      ev.preventDefault();
    }
  });

  const workspaceMain = document.getElementById('workspace-main');
  if (!workspaceMain) return;

  let overlayEl: HTMLElement | null = null;
  const showOverlay = () => {
    if (overlayEl) return;
    overlayEl = document.createElement('div');
    overlayEl.className = 'workspace-external-drop-overlay';
    overlayEl.innerHTML = `
      <div class="workspace-external-drop-card">
        <strong>Solte para visualizar no Synapse</strong>
        <span>O arquivo será aberto diretamente sem ser copiado para o cofre.</span>
      </div>
    `;
    workspaceMain.appendChild(overlayEl);
  };
  const hideOverlay = () => {
    overlayEl?.remove();
    overlayEl = null;
  };

  workspaceMain.addEventListener('dragover', (ev) => {
    if (!isExternalFileDrag(ev.dataTransfer)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    showOverlay();
  });

  workspaceMain.addEventListener('dragleave', (ev) => {
    const related = ev.relatedTarget as Node | null;
    if (!related || !workspaceMain.contains(related)) {
      hideOverlay();
    }
  });

  workspaceMain.addEventListener('drop', (ev) => {
    if (!isExternalFileDrag(ev.dataTransfer)) return;
    ev.preventDefault();
    ev.stopPropagation();
    hideOverlay();

    const paths = extractExternalFilePaths(ev.dataTransfer);
    if (paths.length === 0) return;

    for (const filePath of paths) {
      openExternalFileForPreview(filePath);
    }

    const firstName = paths[0].split(/[/\\]/).pop() ?? paths[0];
    showToast(
      paths.length === 1
        ? `"${firstName}" aberto para visualização (fora do cofre).`
        : `${paths.length} arquivos abertos para visualização (fora do cofre).`,
      'info'
    );
  });
}

void bootstrap();
