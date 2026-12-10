import type {
  ActivitySection,
  ClipboardItemState,
  DropDirection,
  FloatingWindowState,
  GitSyncStatus,
  SynapseConfig,
  TabItem,
  ThemeStatus,
  UserSessionState,
  VaultSnapshot,
  WorkspaceLeafNode,
  WorkspacePaneNode,
} from '../../shared/types';
import { bus } from './event-bus';

let idCounter = 1;
export function nextUid(prefix = 'id'): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function createInitialLeaf(): WorkspaceLeafNode {
  return {
    type: 'leaf',
    id: nextUid('leaf'),
    tabs: [],
    activeTabId: null,
  };
}

/**
 * Funções puras de manipulação da árvore de Split View e Tabs (testáveis isoladamente).
 */
export function collectLeaves(node: WorkspacePaneNode): WorkspaceLeafNode[] {
  if (node.type === 'leaf') return [node];
  return [...collectLeaves(node.first), ...collectLeaves(node.second)];
}

export function findLeaf(
  node: WorkspacePaneNode,
  leafId: string
): WorkspaceLeafNode | null {
  if (node.type === 'leaf') return node.id === leafId ? node : null;
  return findLeaf(node.first, leafId) ?? findLeaf(node.second, leafId);
}

export function clonePaneTree(node: WorkspacePaneNode): WorkspacePaneNode {
  if (node.type === 'leaf') {
    return {
      type: 'leaf',
      id: node.id,
      activeTabId: node.activeTabId,
      tabs: node.tabs.map((t) => ({ ...t })),
    };
  }
  return {
    type: 'split',
    id: node.id,
    axis: node.axis,
    ratio: node.ratio,
    first: clonePaneTree(node.first),
    second: clonePaneTree(node.second),
  };
}

/**
 * Remove folhas vazias extras quando há mais de 1 divisão na tela.
 */
export function pruneEmptyLeaves(node: WorkspacePaneNode): WorkspacePaneNode {
  if (node.type === 'leaf') return node;

  const first = pruneEmptyLeaves(node.first);
  const second = pruneEmptyLeaves(node.second);

  if (first.type === 'leaf' && first.tabs.length === 0) {
    return second;
  }
  if (second.type === 'leaf' && second.tabs.length === 0) {
    return first;
  }
  return {
    ...node,
    first,
    second,
  };
}

export function splitLeafAndInsertTab(
  root: WorkspacePaneNode,
  targetLeafId: string,
  direction: Exclude<DropDirection, 'center'>,
  tab: TabItem
): { tree: WorkspacePaneNode; newLeafId: string } {
  const newLeaf: WorkspaceLeafNode = {
    type: 'leaf',
    id: nextUid('leaf'),
    tabs: [tab],
    activeTabId: tab.id,
  };

  const replaceRec = (curr: WorkspacePaneNode): WorkspacePaneNode => {
    if (curr.type === 'leaf') {
      if (curr.id !== targetLeafId) return curr;
      const axis = direction === 'left' || direction === 'right' ? 'row' : 'column';
      const isNewFirst = direction === 'left' || direction === 'top';
      return {
        type: 'split',
        id: nextUid('split'),
        axis,
        ratio: 0.5,
        first: isNewFirst ? newLeaf : curr,
        second: isNewFirst ? curr : newLeaf,
      };
    }
    return {
      ...curr,
      first: replaceRec(curr.first),
      second: replaceRec(curr.second),
    };
  };

  return {
    tree: pruneEmptyLeaves(replaceRec(clonePaneTree(root))),
    newLeafId: newLeaf.id,
  };
}

export function detachTabFromTree(
  root: WorkspacePaneNode,
  sourceLeafId: string,
  tabId: string
): { tree: WorkspacePaneNode; detached: TabItem | null } {
  const copy = clonePaneTree(root);
  const leaf = findLeaf(copy, sourceLeafId);
  if (!leaf) return { tree: copy, detached: null };

  const idx = leaf.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return { tree: copy, detached: null };

  const [detached] = leaf.tabs.splice(idx, 1);
  if (leaf.activeTabId === tabId) {
    const nextTab = leaf.tabs[idx] ?? leaf.tabs[idx - 1] ?? null;
    leaf.activeTabId = nextTab ? nextTab.id : null;
  }

  return { tree: copy, detached };
}

class SynapseStore {
  public activeSection: ActivitySection = 'panel';
  public userSession: UserSessionState | null = null;
  public gitSyncStatus: GitSyncStatus | null = null;
  public pendingGraphFocusPath: string | null = null;
  public config!: SynapseConfig;
  public themeStatus!: ThemeStatus;
  public vaultSnapshot: VaultSnapshot = {
    vaultName: 'Carregando...',
    vaultPath: '',
    exists: false,
    tree: [],
    markdownFiles: [],
  };

  /** Última pasta clicada/selecionada no navegador de arquivos */
  public selectedFolderPath = '';
  public expandedFolders = new Set<string>();
  public clipboard: ClipboardItemState | null = null;

  public workspaceRoot: WorkspacePaneNode = createInitialLeaf();
  public activeLeafId: string = (this.workspaceRoot as WorkspaceLeafNode).id;
  public floatingWindows: FloatingWindowState[] = [];
  public isRecordingShortcut = false;
  private floatingZCounter = 500;
  private terminalCounter = 0;

  public setSection(section: ActivitySection): void {
    if (this.activeSection === section) return;
    this.activeSection = section;
    bus.emit('section:changed', section);
  }

  public selectFolder(folderPath: string): void {
    this.selectedFolderPath = folderPath;
    bus.emit('vault:folder-selected', folderPath);
  }

  public getEffectiveTargetFolder(): string {
    return this.selectedFolderPath || this.vaultSnapshot.vaultPath;
  }

  public getActiveLeaf(): WorkspaceLeafNode {
    const found = findLeaf(this.workspaceRoot, this.activeLeafId);
    if (found) return found;
    const leaves = collectLeaves(this.workspaceRoot);
    if (leaves.length > 0) {
      this.activeLeafId = leaves[0].id;
      return leaves[0];
    }
    const fresh = createInitialLeaf();
    this.workspaceRoot = fresh;
    this.activeLeafId = fresh.id;
    return fresh;
  }

  public getActiveMarkdownPath(): string | null {
    const leaf = this.getActiveLeaf();
    const active = leaf.tabs.find((t) => t.id === leaf.activeTabId);
    return active?.kind === 'markdown' ? active.filePath ?? null : null;
  }

  private insertOrReplaceEmptyTab(targetLeaf: WorkspaceLeafNode, newTab: TabItem): void {
    const activeIdx = targetLeaf.tabs.findIndex(
      (t) => t.id === targetLeaf.activeTabId
    );
    if (activeIdx >= 0 && targetLeaf.tabs[activeIdx].kind === 'empty') {
      targetLeaf.tabs[activeIdx] = newTab;
    } else {
      targetLeaf.tabs.push(newTab);
    }
    targetLeaf.activeTabId = newTab.id;
  }

  public openEmptyTab(leafId?: string): void {
    const tree = clonePaneTree(this.workspaceRoot);
    const targetLeaf =
      (leafId ? findLeaf(tree, leafId) : null) ??
      findLeaf(tree, this.activeLeafId) ??
      collectLeaves(tree)[0];

    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'empty',
      title: 'Nova aba',
    };
    targetLeaf.tabs.push(newTab);
    targetLeaf.activeTabId = newTab.id;
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public openMarkdownTab(filePath: string, forceNewTab = false): void {
    const title = filePath.split(/[/\\]/).pop() ?? 'Documento.md';
    const tree = clonePaneTree(this.workspaceRoot);

    if (!forceNewTab) {
      // Se já estiver aberto no painel focado, ativa a tab existente
      const focused = findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];
      const existingInFocused = focused.tabs.find(
        (t) => t.kind === 'markdown' && t.filePath === filePath
      );
      if (existingInFocused) {
        focused.activeTabId = existingInFocused.id;
        this.workspaceRoot = tree;
        this.activeLeafId = focused.id;
        bus.emit('workspace:changed', undefined);
        return;
      }

      // Ou se estiver aberto em outro painel dividido, foca lá
      for (const leaf of collectLeaves(tree)) {
        const match = leaf.tabs.find(
          (t) => t.kind === 'markdown' && t.filePath === filePath
        );
        if (match) {
          leaf.activeTabId = match.id;
          this.workspaceRoot = tree;
          this.activeLeafId = leaf.id;
          bus.emit('workspace:changed', undefined);
          return;
        }
      }
    }

    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];
    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'markdown',
      title,
      filePath,
      dirty: false,
      saving: false,
    };
    this.insertOrReplaceEmptyTab(targetLeaf, newTab);
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public openCanvasTab(filePath: string, inNewTab = false): void {
    const title = filePath.split(/[/\\]/).pop() ?? 'Canvas.canvas';
    const tree = clonePaneTree(this.workspaceRoot);

    if (!inNewTab) {
      for (const leaf of collectLeaves(tree)) {
        const match = leaf.tabs.find(
          (t) => t.kind === 'canvas' && t.filePath === filePath
        );
        if (match) {
          leaf.activeTabId = match.id;
          this.workspaceRoot = tree;
          this.activeLeafId = leaf.id;
          bus.emit('workspace:changed', undefined);
          return;
        }
      }
    }

    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];
    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'canvas',
      title,
      filePath,
      dirty: false,
      saving: false,
    };
    this.insertOrReplaceEmptyTab(targetLeaf, newTab);
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public openImageTab(filePath: string, inNewTab = false): void {
    const title = filePath.split(/[/\\]/).pop() ?? 'Imagem';
    const tree = clonePaneTree(this.workspaceRoot);

    if (!inNewTab) {
      for (const leaf of collectLeaves(tree)) {
        const match = leaf.tabs.find(
          (t) => t.kind === 'image' && t.filePath === filePath
        );
        if (match) {
          leaf.activeTabId = match.id;
          this.workspaceRoot = tree;
          this.activeLeafId = leaf.id;
          bus.emit('workspace:changed', undefined);
          return;
        }
      }
    }

    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];
    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'image',
      title,
      filePath,
    };
    this.insertOrReplaceEmptyTab(targetLeaf, newTab);
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public focusNodeInGraph(filePath: string): void {
    this.setSection('panel');
    const tree = clonePaneTree(this.workspaceRoot);

    for (const leaf of collectLeaves(tree)) {
      const match = leaf.tabs.find((t) => t.kind === 'graph');
      if (match) {
        leaf.activeTabId = match.id;
        this.workspaceRoot = tree;
        this.activeLeafId = leaf.id;
        bus.emit('workspace:changed', undefined);
        bus.emit('graph:focus-node', { filePath });
        return;
      }
    }

    const floatingGraph = this.floatingWindows.find(
      (fw) => fw.tab.kind === 'graph'
    );
    if (floatingGraph) {
      this.bringFloatingToFront(floatingGraph.id);
      bus.emit('workspace:changed', undefined);
      bus.emit('graph:focus-node', { filePath });
      return;
    }

    this.pendingGraphFocusPath = filePath;
    this.openGraphTab();
  }

  public openSqliteTab(filePath: string, inNewTab = false): void {
    const title = filePath.split(/[/\\]/).pop() ?? 'Data';
    const tree = clonePaneTree(this.workspaceRoot);

    if (!inNewTab) {
      for (const leaf of collectLeaves(tree)) {
        const match = leaf.tabs.find(
          (t) => t.kind === 'sqlite' && t.filePath === filePath
        );
        if (match) {
          leaf.activeTabId = match.id;
          this.workspaceRoot = tree;
          this.activeLeafId = leaf.id;
          bus.emit('workspace:changed', undefined);
          return;
        }
      }
    }

    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];
    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'sqlite',
      title,
      filePath,
    };
    this.insertOrReplaceEmptyTab(targetLeaf, newTab);
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public openGraphTab(dimension?: '2d' | '3d' | 'radial'): void {
    const tree = clonePaneTree(this.workspaceRoot);
    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];

    const dim = dimension ?? this.config.graphDefaultDimension;
    const title = dim === 'radial' ? 'Grafo (Radial)' : `Grafo (${dim.toUpperCase()})`;
    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'graph',
      title,
      graphDimension: dim,
    };
    this.insertOrReplaceEmptyTab(targetLeaf, newTab);
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public openTerminalTab(cwd?: string): void {
    const tree = clonePaneTree(this.workspaceRoot);
    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];

    this.terminalCounter += 1;
    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'terminal',
      title: this.terminalCounter === 1 ? 'Terminal' : `Terminal ${this.terminalCounter}`,
      terminalCwd: cwd || this.getEffectiveTargetFolder(),
    };
    this.insertOrReplaceEmptyTab(targetLeaf, newTab);
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public floatTab(leafId: string, tabId: string): void {
    const { tree, detached } = detachTabFromTree(this.workspaceRoot, leafId, tabId);
    if (!detached) return;

    this.workspaceRoot = pruneEmptyLeaves(tree);
    const leaves = collectLeaves(this.workspaceRoot);
    if (!leaves.some((l) => l.id === this.activeLeafId)) {
      this.activeLeafId = leaves[0]?.id ?? '';
    }

    const offset = (this.floatingWindows.length % 6) * 28;
    const width = Math.min(780, Math.max(460, window.innerWidth - 160));
    const height = Math.min(540, Math.max(320, window.innerHeight - 140));
    const x = Math.max(60, Math.round((window.innerWidth - width) / 2 + offset));
    const y = Math.max(46, Math.round((window.innerHeight - height) / 2 + offset));

    this.floatingZCounter += 1;
    this.floatingWindows.push({
      id: nextUid('float'),
      tab: detached,
      x,
      y,
      width,
      height,
      zIndex: this.floatingZCounter,
    });
    bus.emit('workspace:changed', undefined);
  }

  public bringFloatingToFront(floatingId: string): number {
    const fw = this.floatingWindows.find((w) => w.id === floatingId);
    if (!fw) return this.floatingZCounter;
    this.floatingZCounter += 1;
    fw.zIndex = this.floatingZCounter;
    return fw.zIndex;
  }

  public dockFloatingWindow(floatingId: string): void {
    const idx = this.floatingWindows.findIndex((w) => w.id === floatingId);
    if (idx === -1) return;
    const [fw] = this.floatingWindows.splice(idx, 1);

    const tree = clonePaneTree(this.workspaceRoot);
    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];
    targetLeaf.tabs.push(fw.tab);
    targetLeaf.activeTabId = fw.tab.id;
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public closeFloatingWindow(floatingId: string): void {
    const idx = this.floatingWindows.findIndex((w) => w.id === floatingId);
    if (idx === -1) return;
    this.floatingWindows.splice(idx, 1);
    bus.emit('workspace:changed', undefined);
  }

  public positionTab(
    leafId: string,
    tabId: string,
    direction: Exclude<DropDirection, 'center'>
  ): void {
    const leaf = findLeaf(this.workspaceRoot, leafId);
    if (!leaf) return;

    if (leaf.tabs.length > 1) {
      this.dropTabOnLeaf(leafId, tabId, leafId, direction);
      return;
    }

    // Se só há 1 aba na folha, posiciona essa aba no lado escolhido e cria espaço livre do outro lado
    const opposite: Exclude<DropDirection, 'center'> =
      direction === 'left'
        ? 'right'
        : direction === 'right'
          ? 'left'
          : direction === 'top'
            ? 'bottom'
            : 'top';
    this.splitLeafEmpty(leafId, opposite);
  }

  public activateTab(leafId: string, tabId: string): void {
    const tree = clonePaneTree(this.workspaceRoot);
    const leaf = findLeaf(tree, leafId);
    if (!leaf) return;
    leaf.activeTabId = tabId;
    this.workspaceRoot = tree;
    this.activeLeafId = leafId;
    bus.emit('workspace:changed', undefined);
  }

  public closeTab(leafId: string, tabId: string): void {
    const { tree } = detachTabFromTree(this.workspaceRoot, leafId, tabId);
    this.workspaceRoot = pruneEmptyLeaves(tree);
    const leaves = collectLeaves(this.workspaceRoot);
    if (!leaves.some((l) => l.id === this.activeLeafId)) {
      this.activeLeafId = leaves[0]?.id ?? '';
    }
    bus.emit('workspace:changed', undefined);
  }

  public splitLeafEmpty(
    leafId: string,
    direction: Exclude<DropDirection, 'center'>
  ): void {
    const newLeaf: WorkspaceLeafNode = {
      type: 'leaf',
      id: nextUid('leaf'),
      tabs: [],
      activeTabId: null,
    };

    const replaceRec = (curr: WorkspacePaneNode): WorkspacePaneNode => {
      if (curr.type === 'leaf') {
        if (curr.id !== leafId) return curr;
        const axis = direction === 'left' || direction === 'right' ? 'row' : 'column';
        const isNewFirst = direction === 'left' || direction === 'top';
        return {
          type: 'split',
          id: nextUid('split'),
          axis,
          ratio: 0.5,
          first: isNewFirst ? newLeaf : curr,
          second: isNewFirst ? curr : newLeaf,
        };
      }
      return {
        ...curr,
        first: replaceRec(curr.first),
        second: replaceRec(curr.second),
      };
    };

    this.workspaceRoot = replaceRec(clonePaneTree(this.workspaceRoot));
    this.activeLeafId = newLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public closeEmptyLeaf(leafId: string): void {
    const leaves = collectLeaves(this.workspaceRoot);
    if (leaves.length <= 1) return;
    this.workspaceRoot = pruneEmptyLeaves(clonePaneTree(this.workspaceRoot));
    const remaining = collectLeaves(this.workspaceRoot);
    if (!remaining.some((l) => l.id === this.activeLeafId)) {
      this.activeLeafId = remaining[0]?.id ?? '';
    }
    if (remaining.some((l) => l.id === leafId)) {
      // Se outras folhas também estavam vazias, mantém ao menos uma
    }
    bus.emit('workspace:changed', undefined);
  }

  public dropTabOnLeaf(
    sourceLeafId: string,
    tabId: string,
    targetLeafId: string,
    direction: DropDirection
  ): void {
    if (sourceLeafId === targetLeafId && direction === 'center') return;

    const sourceLeafOrig = findLeaf(this.workspaceRoot, sourceLeafId);
    // Se arrastou a única tab de uma folha para dividir ela mesma, duplica/divide em segurança?
    // Na prática, se uma folha só tem 1 tab e solta em bottom dela mesma, não faz sentido dividir vazia com 1 tab.
    if (
      sourceLeafId === targetLeafId &&
      sourceLeafOrig &&
      sourceLeafOrig.tabs.length <= 1
    ) {
      return;
    }

    const { tree: withoutTab, detached } = detachTabFromTree(
      this.workspaceRoot,
      sourceLeafId,
      tabId
    );
    if (!detached) return;

    if (direction === 'center') {
      const target = findLeaf(withoutTab, targetLeafId);
      if (!target) return;
      const existingSameFile =
        detached.kind === 'markdown'
          ? target.tabs.find(
              (t) => t.kind === 'markdown' && t.filePath === detached.filePath
            )
          : undefined;
      if (existingSameFile) {
        target.activeTabId = existingSameFile.id;
      } else {
        target.tabs.push(detached);
        target.activeTabId = detached.id;
      }
      this.workspaceRoot = pruneEmptyLeaves(withoutTab);
      this.activeLeafId = target.id;
      bus.emit('workspace:changed', undefined);
      return;
    }

    const { tree: splitted, newLeafId } = splitLeafAndInsertTab(
      withoutTab,
      targetLeafId,
      direction,
      detached
    );
    this.workspaceRoot = splitted;
    this.activeLeafId = newLeafId;
    bus.emit('workspace:changed', undefined);
  }

  public updateTabState(
    tabId: string,
    patch: Partial<Pick<TabItem, 'title' | 'dirty' | 'saving' | 'filePath' | 'graphDimension'>>
  ): void {
    let changed = false;
    for (const leaf of collectLeaves(this.workspaceRoot)) {
      for (const tab of leaf.tabs) {
        if (tab.id === tabId) {
          Object.assign(tab, patch);
          changed = true;
        }
      }
    }
    if (changed) {
      // Atualiza indicadores discretos na barra de abas sem destruir instancias DOM ativas
      document.querySelectorAll<HTMLElement>(`[data-tab-id="${tabId}"]`).forEach((el) => {
        const titleEl = el.querySelector('.tab-pill-title');
        if (titleEl && patch.title) titleEl.textContent = patch.title;
        const dot = el.querySelector<HTMLElement>('.tab-dirty-dot');
        if (dot && (patch.dirty !== undefined || patch.saving !== undefined)) {
          dot.classList.toggle('is-hidden', !patch.dirty && !patch.saving);
        }
      });
    }
  }

  public handlePathRenamed(oldPath: string, newPath: string): void {
    const newName = newPath.split(/[/\\]/).pop() ?? 'Documento.md';
    const tree = clonePaneTree(this.workspaceRoot);
    let touched = false;
    for (const leaf of collectLeaves(tree)) {
      for (const tab of leaf.tabs) {
        if (tab.filePath === oldPath) {
          tab.filePath = newPath;
          tab.title = newName;
          touched = true;
        } else if (tab.filePath && tab.filePath.startsWith(oldPath + '/')) {
          tab.filePath = newPath + tab.filePath.slice(oldPath.length);
          touched = true;
        }
      }
    }
    if (this.selectedFolderPath === oldPath) {
      this.selectedFolderPath = newPath;
    }
    if (touched) {
      this.workspaceRoot = tree;
      bus.emit('workspace:changed', undefined);
    }
  }

  public handlePathDeleted(deletedPath: string): void {
    let tree = clonePaneTree(this.workspaceRoot);
    let touched = false;
    for (const leaf of collectLeaves(tree)) {
      const before = leaf.tabs.length;
      leaf.tabs = leaf.tabs.filter(
        (t) =>
          !t.filePath ||
          (t.filePath !== deletedPath && !t.filePath.startsWith(deletedPath + '/'))
      );
      if (leaf.tabs.length !== before) {
        touched = true;
        if (!leaf.tabs.some((t) => t.id === leaf.activeTabId)) {
          leaf.activeTabId = leaf.tabs[0]?.id ?? null;
        }
      }
    }
    if (
      this.selectedFolderPath === deletedPath ||
      this.selectedFolderPath.startsWith(deletedPath + '/')
    ) {
      this.selectedFolderPath = this.vaultSnapshot.vaultPath;
    }
    if (touched) {
      tree = pruneEmptyLeaves(tree);
      this.workspaceRoot = tree;
      bus.emit('workspace:changed', undefined);
    }
  }

  public openPluginTab(opts: {
    pluginId: string;
    pluginTabType: string;
    title: string;
    data?: unknown;
    inNewTab?: boolean;
  }): void {
    const tree = clonePaneTree(this.workspaceRoot);
    const targetLeaf =
      findLeaf(tree, this.activeLeafId) ?? collectLeaves(tree)[0];

    if (!opts.inNewTab) {
      const existing = targetLeaf.tabs.find(
        (t) =>
          t.kind === 'plugin' &&
          t.pluginId === opts.pluginId &&
          t.pluginTabType === opts.pluginTabType
      );
      if (existing) {
        targetLeaf.activeTabId = existing.id;
        this.workspaceRoot = tree;
        this.activeLeafId = targetLeaf.id;
        bus.emit('workspace:changed', undefined);
        return;
      }
    }

    const newTab: TabItem = {
      id: nextUid('tab'),
      kind: 'plugin',
      title: opts.title,
      pluginId: opts.pluginId,
      pluginTabType: opts.pluginTabType,
      pluginData: opts.data,
    };
    this.insertOrReplaceEmptyTab(targetLeaf, newTab);
    this.workspaceRoot = tree;
    this.activeLeafId = targetLeaf.id;
    bus.emit('workspace:changed', undefined);
  }

  public closeTabsByPlugin(pluginId: string): void {
    let tree = clonePaneTree(this.workspaceRoot);
    let touched = false;
    for (const leaf of collectLeaves(tree)) {
      const before = leaf.tabs.length;
      leaf.tabs = leaf.tabs.filter(
        (t) => !(t.kind === 'plugin' && t.pluginId === pluginId)
      );
      if (leaf.tabs.length !== before) {
        touched = true;
        if (!leaf.tabs.some((t) => t.id === leaf.activeTabId)) {
          leaf.activeTabId = leaf.tabs[0]?.id ?? null;
        }
      }
    }
    const prevFloats = this.floatingWindows.length;
    this.floatingWindows = this.floatingWindows.filter(
      (f) => !(f.tab.kind === 'plugin' && f.tab.pluginId === pluginId)
    );
    if (touched || this.floatingWindows.length !== prevFloats) {
      tree = pruneEmptyLeaves(tree);
      this.workspaceRoot = tree;
      bus.emit('workspace:changed', undefined);
    }
  }
}

export const store = new SynapseStore();
