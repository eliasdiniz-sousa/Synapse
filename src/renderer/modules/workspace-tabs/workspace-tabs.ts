import type {
  DropDirection,
  TabItem,
  WorkspaceLeafNode,
  WorkspacePaneNode,
  WorkspaceSplitNode,
} from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { registry, type TabViewController } from '../../core/module-registry';
import { collectLeaves, store } from '../../core/store';
import { openContextMenu } from '../../ui/context-menu';
import { iconSvg } from '../../ui/icons';
import { openSearchDocumentsModal } from '../../ui/modal';

interface DragPayload {
  sourceLeafId: string;
  tabId: string;
}

let activeDrag: DragPayload | null = null;

/**
 * Cache de views montadas por tabId para preservar o estado vivo
 * (cursor do editor e física/animação do grafo) ao redimensionar ou dividir painéis.
 */
interface MountedTabInstance {
  hostEl: HTMLElement;
  controller: TabViewController;
}

const mountedTabs = new Map<string, MountedTabInstance>();

function pruneDisposedTabs(root: WorkspacePaneNode): void {
  const aliveTabIds = new Set<string>();
  for (const leaf of collectLeaves(root)) {
    for (const tab of leaf.tabs) {
      aliveTabIds.add(tab.id);
    }
  }
  for (const fw of store.floatingWindows) {
    aliveTabIds.add(fw.tab.id);
  }
  for (const [tabId, instance] of mountedTabs.entries()) {
    if (!aliveTabIds.has(tabId)) {
      instance.controller.dispose();
      instance.hostEl.remove();
      mountedTabs.delete(tabId);
    }
  }
}

function getOrCreateMountedTab(tab: TabItem, leafId: string): HTMLElement {
  const existing = mountedTabs.get(tab.id);
  if (existing) {
    return existing.hostEl;
  }

  const hostEl = document.createElement('div');
  hostEl.className = 'pane-tab-instance';
  hostEl.style.display = 'flex';
  hostEl.style.flex = '1';
  hostEl.style.minWidth = '0';
  hostEl.style.minHeight = '0';

  const controller = registry.createTabView(tab, leafId);
  if (controller) {
    mountedTabs.set(tab.id, { hostEl, controller });
    void controller.mount(hostEl);
  } else {
    hostEl.textContent = `Tipo de aba desconhecido: ${tab.kind}`;
  }
  return hostEl;
}

function computeDropDirection(ev: DragEvent, targetEl: HTMLElement): DropDirection {
  const rect = targetEl.getBoundingClientRect();
  const relX = (ev.clientX - rect.left) / Math.max(1, rect.width);
  const relY = (ev.clientY - rect.top) / Math.max(1, rect.height);

  const edgeThreshold = 0.26;
  if (relX < edgeThreshold) return 'left';
  if (relX > 1 - edgeThreshold) return 'right';
  if (relY < edgeThreshold) return 'top';
  if (relY > 1 - edgeThreshold) return 'bottom';
  return 'center';
}

function createEmptyStateElement(leaf: WorkspaceLeafNode, totalLeaves: number): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'empty-workspace-state';

  const folderLabel =
    !store.selectedFolderPath ||
    store.selectedFolderPath === store.vaultSnapshot.vaultPath
      ? 'Raiz do cofre'
      : store.selectedFolderPath.slice(store.vaultSnapshot.vaultPath.length + 1);

  wrap.innerHTML = `
    <div class="empty-workspace-logo-wrap">
      <div class="empty-workspace-logo" role="img" aria-label="Synapse"></div>
    </div>
    <div class="empty-workspace-heading">
      <h2 class="empty-workspace-title">O que deseja abrir agora?</h2>
      <p class="empty-workspace-subtitle">Pasta selecionada: <code>${folderLabel || '/'}</code></p>
    </div>
    <div class="empty-actions-row">
      <button type="button" class="empty-action-card" data-action="graph">
        <span class="empty-action-icon">${iconSvg('graph')}</span>
        <span class="empty-action-label">Grafo</span>
      </button>
      <button type="button" class="empty-action-card" data-action="new-doc">
        <span class="empty-action-icon">${iconSvg('filePlus')}</span>
        <span class="empty-action-label">Novo documento</span>
      </button>
      <button type="button" class="empty-action-card" data-action="search">
        <span class="empty-action-icon">${iconSvg('search')}</span>
        <span class="empty-action-label">Pesquisar</span>
      </button>
    </div>
  `;

  if (totalLeaves > 1) {
    const closePaneBtn = document.createElement('button');
    closePaneBtn.type = 'button';
    closePaneBtn.className = 'btn';
    closePaneBtn.innerHTML = `${iconSvg('close')} <span>Fechar painel dividido</span>`;
    closePaneBtn.addEventListener('click', () => {
      store.closeEmptyLeaf(leaf.id);
    });
    wrap.appendChild(closePaneBtn);
  }

  wrap.querySelector('[data-action="graph"]')?.addEventListener('click', () => {
    store.activeLeafId = leaf.id;
    store.openGraphTab();
  });

  wrap.querySelector('[data-action="new-doc"]')?.addEventListener('click', () => {
    store.activeLeafId = leaf.id;
    bus.emit('command:new-document', {});
  });

  wrap.querySelector('[data-action="search"]')?.addEventListener('click', () => {
    store.activeLeafId = leaf.id;
    openSearchDocumentsModal((filePath) => {
      store.openMarkdownTab(filePath);
    });
  });

  return wrap;
}

function findTopLeftLeafId(node: WorkspacePaneNode): string {
  if (node.type === 'leaf') return node.id;
  return findTopLeftLeafId(node.first);
}

function renderPaneNode(
  node: WorkspacePaneNode,
  topLeftLeafId: string,
  totalLeaves: number
): HTMLElement {
  if (node.type === 'split') {
    return renderSplitNode(node, topLeftLeafId, totalLeaves);
  }
  return renderLeafNode(node, topLeftLeafId, totalLeaves);
}

function renderSplitNode(
  split: WorkspaceSplitNode,
  topLeftLeafId: string,
  totalLeaves: number
): HTMLElement {
  const container = document.createElement('div');
  container.className = `pane-split ${
    split.axis === 'row' ? 'is-row' : 'is-column'
  }`;

  const firstWrap = document.createElement('div');
  firstWrap.className = 'pane-split-child';
  firstWrap.style.flex = `${split.ratio} 1 0%`;
  firstWrap.appendChild(renderPaneNode(split.first, topLeftLeafId, totalLeaves));

  const sash = document.createElement('div');
  sash.className = 'pane-sash';
  sash.setAttribute('role', 'separator');

  const secondWrap = document.createElement('div');
  secondWrap.className = 'pane-split-child';
  secondWrap.style.flex = `${1 - split.ratio} 1 0%`;
  secondWrap.appendChild(renderPaneNode(split.second, topLeftLeafId, totalLeaves));

  sash.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    sash.classList.add('is-dragging');
    document.body.style.cursor = split.axis === 'row' ? 'col-resize' : 'row-resize';

    const onMove = (moveEv: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const rawRatio =
        split.axis === 'row'
          ? (moveEv.clientX - rect.left) / Math.max(1, rect.width)
          : (moveEv.clientY - rect.top) / Math.max(1, rect.height);
      const clamped = Math.max(0.18, Math.min(0.82, rawRatio));
      split.ratio = clamped;
      firstWrap.style.flex = `${clamped} 1 0%`;
      secondWrap.style.flex = `${1 - clamped} 1 0%`;
    };

    const onUp = () => {
      sash.classList.remove('is-dragging');
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  container.append(firstWrap, sash, secondWrap);
  return container;
}

function renderLeafNode(
  leaf: WorkspaceLeafNode,
  topLeftLeafId: string,
  totalLeaves: number
): HTMLElement {
  const leafEl = document.createElement('div');
  const isFocused = store.activeLeafId === leaf.id;
  const isTopLeft = leaf.id === topLeftLeafId;
  leafEl.className = `pane-leaf ${isFocused ? 'is-focused' : ''} ${
    isTopLeft ? 'is-top-left-leaf' : ''
  }`.trim();

  leafEl.addEventListener('mousedown', () => {
    if (store.activeLeafId !== leaf.id) {
      store.activeLeafId = leaf.id;
      document
        .querySelectorAll('.pane-leaf')
        .forEach((el) => el.classList.remove('is-focused'));
      leafEl.classList.add('is-focused');
    }
  });

  // Barra superior de Tabs
  const tabbar = document.createElement('div');
  tabbar.className = 'pane-tabbar';

  const tabsScroll = document.createElement('div');
  tabsScroll.className = 'pane-tabs-scroll';
  tabsScroll.setAttribute('role', 'tablist');

  for (const tab of leaf.tabs) {
    const isActive = leaf.activeTabId === tab.id;
    const pill = document.createElement('div');
    pill.className = `tab-pill ${isActive ? 'is-active' : ''}`.trim();
    pill.dataset.tabId = tab.id;
    pill.draggable = true;
    pill.setAttribute('role', 'tab');
    pill.setAttribute('aria-selected', isActive ? 'true' : 'false');

    const iconEl = document.createElement('span');
    iconEl.className = 'tab-pill-icon';
    iconEl.innerHTML = iconSvg(
      tab.kind === 'graph'
        ? 'graph'
        : tab.kind === 'terminal'
          ? 'terminal'
          : tab.kind === 'canvas'
            ? 'canvas'
            : tab.kind === 'image'
              ? 'image'
              : tab.kind === 'sqlite'
                ? 'database'
                : tab.kind === 'plugin'
                  ? 'puzzle'
                  : tab.kind === 'empty'
                    ? 'plus'
                    : 'fileText'
    );

    const titleEl = document.createElement('span');
    titleEl.className = 'tab-pill-title';
    titleEl.textContent = tab.title.replace(/\.md$/i, '');

    const dirtyDot = document.createElement('span');
    dirtyDot.className = `tab-dirty-dot ${
      tab.dirty || tab.saving ? '' : 'is-hidden'
    }`.trim();

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tab-close-btn';
    closeBtn.title = 'Fechar aba';
    closeBtn.setAttribute('aria-label', `Fechar aba ${tab.title}`);
    closeBtn.innerHTML = iconSvg('close');
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      store.closeTab(leaf.id, tab.id);
    });

    pill.append(iconEl, titleEl, dirtyDot, closeBtn);

    pill.addEventListener('click', () => {
      store.activateTab(leaf.id, tab.id);
    });

    // Clique direito na tab: Abrir, Posicionar ▸ (Esquerda/Direita/Cima/Baixo), Janela Flutuante e Fechar
    pill.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      openContextMenu({
        x: ev.clientX,
        y: ev.clientY,
        placement: 'below-cursor',
        header: tab.title,
        items: [
          {
            label: 'Abrir',
            icon:
              tab.kind === 'graph'
                ? 'graph'
                : tab.kind === 'terminal'
                  ? 'terminal'
                  : 'fileText',
            onSelect: () => store.activateTab(leaf.id, tab.id),
          },
          {
            label: 'Posicionar',
            icon: 'splitRight',
            submenu: [
              {
                label: 'Esquerda',
                icon: 'splitRight',
                onSelect: () => store.positionTab(leaf.id, tab.id, 'left'),
              },
              {
                label: 'Direita',
                icon: 'splitRight',
                onSelect: () => store.positionTab(leaf.id, tab.id, 'right'),
              },
              {
                label: 'Cima',
                icon: 'splitDown',
                onSelect: () => store.positionTab(leaf.id, tab.id, 'top'),
              },
              {
                label: 'Baixo',
                icon: 'splitDown',
                onSelect: () => store.positionTab(leaf.id, tab.id, 'bottom'),
              },
            ],
          },
          {
            label: 'Janela flutuante',
            icon: 'floatWindow',
            onSelect: () => store.floatTab(leaf.id, tab.id),
          },
          { type: 'separator' },
          {
            label: 'Fechar',
            icon: 'close',
            danger: true,
            onSelect: () => store.closeTab(leaf.id, tab.id),
          },
        ],
      });
    });

    // Drag & Drop da Tab para Tela Dividida
    pill.addEventListener('dragstart', (ev) => {
      activeDrag = { sourceLeafId: leaf.id, tabId: tab.id };
      ev.dataTransfer?.setData('text/plain', tab.id);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
    });

    pill.addEventListener('dragend', () => {
      activeDrag = null;
      document
        .querySelectorAll('.split-drop-preview')
        .forEach((el) => el.remove());
    });

    tabsScroll.appendChild(pill);
  }

  // Botão "+" logo após as abas para abrir uma Nova Aba (menu inicial)
  const btnNewEmptyTab = document.createElement('button');
  btnNewEmptyTab.type = 'button';
  btnNewEmptyTab.className = 'icon-btn';
  btnNewEmptyTab.title = 'Nova aba (menu inicial)';
  btnNewEmptyTab.setAttribute('aria-label', 'Nova aba');
  btnNewEmptyTab.innerHTML = iconSvg('plus');
  btnNewEmptyTab.addEventListener('click', () => {
    store.openEmptyTab(leaf.id);
  });
  tabsScroll.appendChild(btnNewEmptyTab);

  // Botões rápidos à direita da barra de tabs (Novo doc, Grafo, Pesquisar, Dividir)
  const actions = document.createElement('div');
  actions.className = 'pane-tabbar-actions';

  const btnTerminal = document.createElement('button');
  btnTerminal.type = 'button';
  btnTerminal.className = 'icon-btn';
  btnTerminal.title = 'Abrir Terminal neste painel';
  btnTerminal.setAttribute('aria-label', 'Abrir Terminal');
  btnTerminal.innerHTML = iconSvg('terminal');
  btnTerminal.addEventListener('click', () => {
    store.activeLeafId = leaf.id;
    store.openTerminalTab();
  });

  const btnGraph = document.createElement('button');
  btnGraph.type = 'button';
  btnGraph.className = 'icon-btn';
  btnGraph.title = 'Abrir Grafo neste painel';
  btnGraph.setAttribute('aria-label', 'Abrir Grafo');
  btnGraph.innerHTML = iconSvg('graph');
  btnGraph.addEventListener('click', () => {
    store.activeLeafId = leaf.id;
    store.openGraphTab();
  });

  const btnSearch = document.createElement('button');
  btnSearch.type = 'button';
  btnSearch.className = 'icon-btn';
  btnSearch.title = 'Pesquisar documento';
  btnSearch.setAttribute('aria-label', 'Pesquisar documento');
  btnSearch.innerHTML = iconSvg('search');
  btnSearch.addEventListener('click', () => {
    store.activeLeafId = leaf.id;
    openSearchDocumentsModal((fp) => store.openMarkdownTab(fp));
  });

  const btnSplitRight = document.createElement('button');
  btnSplitRight.type = 'button';
  btnSplitRight.className = 'icon-btn';
  btnSplitRight.title = 'Dividir tela à direita';
  btnSplitRight.setAttribute('aria-label', 'Dividir tela à direita');
  btnSplitRight.innerHTML = iconSvg('splitRight');
  btnSplitRight.addEventListener('click', () => {
    const activeTab = leaf.tabs.find((t) => t.id === leaf.activeTabId);
    if (leaf.tabs.length > 1 && activeTab) {
      store.dropTabOnLeaf(leaf.id, activeTab.id, leaf.id, 'right');
    } else {
      store.splitLeafEmpty(leaf.id, 'right');
    }
  });

  actions.append(btnTerminal, btnGraph, btnSearch, btnSplitRight);
  tabbar.append(tabsScroll, actions);
  leafEl.appendChild(tabbar);

  // Corpo da aba ativa ou Empty State
  const body = document.createElement('div');
  body.className = 'pane-body';

  const activeTab = leaf.tabs.find((t) => t.id === leaf.activeTabId) ?? null;
  if (!activeTab || activeTab.kind === 'empty') {
    body.appendChild(createEmptyStateElement(leaf, totalLeaves));
  } else {
    const instanceEl = getOrCreateMountedTab(activeTab, leaf.id);
    body.appendChild(instanceEl);
  }

  // Suporte a soltar Tab em qualquer direção (cima, baixo, esquerda, direita, centro)
  let previewEl: HTMLElement | null = null;

  leafEl.addEventListener('dragover', (ev) => {
    if (!activeDrag) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';

    const dir = computeDropDirection(ev, leafEl);
    if (!previewEl) {
      previewEl = document.createElement('div');
      previewEl.className = `split-drop-preview zone-${dir}`;
      leafEl.appendChild(previewEl);
    } else {
      previewEl.className = `split-drop-preview zone-${dir}`;
    }
  });

  leafEl.addEventListener('dragleave', (ev) => {
    if (previewEl && !leafEl.contains(ev.relatedTarget as Node)) {
      previewEl.remove();
      previewEl = null;
    }
  });

  leafEl.addEventListener('drop', (ev) => {
    ev.preventDefault();
    if (previewEl) {
      previewEl.remove();
      previewEl = null;
    }
    if (!activeDrag) return;
    const payload = activeDrag;
    activeDrag = null;

    const dir = computeDropDirection(ev, leafEl);
    store.dropTabOnLeaf(payload.sourceLeafId, payload.tabId, leaf.id, dir);
  });

  leafEl.appendChild(body);
  return leafEl;
}

function renderFloatingWindows(): void {
  let layer = document.getElementById('floating-windows-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'floating-windows-layer';
    layer.className = 'floating-windows-layer';
    document.body.appendChild(layer);
  }
  layer.innerHTML = '';

  for (const fw of store.floatingWindows) {
    const winEl = document.createElement('div');
    winEl.className = 'floating-tab-window';
    winEl.style.left = `${fw.x}px`;
    winEl.style.top = `${fw.y}px`;
    winEl.style.width = `${fw.width}px`;
    winEl.style.height = `${fw.height}px`;
    winEl.style.zIndex = String(fw.zIndex);

    winEl.addEventListener('mousedown', () => {
      winEl.style.zIndex = String(store.bringFloatingToFront(fw.id));
    });

    const header = document.createElement('div');
    header.className = 'floating-win-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'floating-win-title';
    titleWrap.innerHTML = `${iconSvg(
      fw.tab.kind === 'graph'
        ? 'graph'
        : fw.tab.kind === 'terminal'
          ? 'terminal'
          : 'fileText'
    )}<span></span>`;
    titleWrap.querySelector('span')!.textContent = fw.tab.title.replace(/\.md$/i, '');

    const controls = document.createElement('div');
    controls.className = 'floating-win-actions';

    const dockBtn = document.createElement('button');
    dockBtn.type = 'button';
    dockBtn.className = 'icon-btn';
    dockBtn.title = 'Encaixar de volta nas abas';
    dockBtn.setAttribute('aria-label', 'Encaixar aba');
    dockBtn.innerHTML = iconSvg('dockWindow');
    dockBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      store.dockFloatingWindow(fw.id);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.title = 'Fechar janela flutuante';
    closeBtn.setAttribute('aria-label', 'Fechar janela flutuante');
    closeBtn.innerHTML = iconSvg('close');
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      store.closeFloatingWindow(fw.id);
    });

    controls.append(dockBtn, closeBtn);
    header.append(titleWrap, controls);

    // Arrastar a janela flutuante pela barra de título
    header.addEventListener('mousedown', (ev) => {
      if ((ev.target as HTMLElement).closest('button')) return;
      ev.preventDefault();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const origX = fw.x;
      const origY = fw.y;

      const onMove = (mEv: MouseEvent) => {
        fw.x = Math.max(0, Math.min(window.innerWidth - 120, origX + (mEv.clientX - startX)));
        fw.y = Math.max(30, Math.min(window.innerHeight - 60, origY + (mEv.clientY - startY)));
        winEl.style.left = `${fw.x}px`;
        winEl.style.top = `${fw.y}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    const body = document.createElement('div');
    body.className = 'floating-win-body';
    if (fw.tab.kind === 'empty') {
      const dummyLeaf: WorkspaceLeafNode = {
        type: 'leaf',
        id: store.activeLeafId,
        tabs: [],
        activeTabId: null,
      };
      body.appendChild(createEmptyStateElement(dummyLeaf, 1));
    } else {
      body.appendChild(getOrCreateMountedTab(fw.tab, fw.id));
    }

    // Alça de redimensionamento no canto inferior direito
    const resizeGrip = document.createElement('div');
    resizeGrip.className = 'floating-win-resize';
    resizeGrip.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const origW = fw.width;
      const origH = fw.height;

      const onMove = (mEv: MouseEvent) => {
        fw.width = Math.max(340, Math.min(window.innerWidth - fw.x - 8, origW + (mEv.clientX - startX)));
        fw.height = Math.max(240, Math.min(window.innerHeight - fw.y - 8, origH + (mEv.clientY - startY)));
        winEl.style.width = `${fw.width}px`;
        winEl.style.height = `${fw.height}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    winEl.append(header, body, resizeGrip);
    layer.appendChild(winEl);
  }
}

export function initWorkspaceTabs(): void {
  const rootEl = document.getElementById('workspace-root')!;

  const renderWorkspace = () => {
    pruneDisposedTabs(store.workspaceRoot);
    const leaves = collectLeaves(store.workspaceRoot);
    const topLeftId = findTopLeftLeafId(store.workspaceRoot);

    rootEl.innerHTML = '';
    rootEl.appendChild(
      renderPaneNode(store.workspaceRoot, topLeftId, leaves.length)
    );
    renderFloatingWindows();
  };

  bus.on('workspace:changed', renderWorkspace);
  bus.on('vault:folder-selected', () => {
    // Atualiza o subtítulo da pasta ativa caso o Empty State esteja aberto
    const leaves = collectLeaves(store.workspaceRoot);
    if (leaves.some((l) => l.tabs.length === 0)) {
      renderWorkspace();
    }
  });

  bus.on('command:search-documents', () => {
    openSearchDocumentsModal((fp) => {
      store.setSection('panel');
      store.openMarkdownTab(fp);
    });
  });

  renderWorkspace();
}
