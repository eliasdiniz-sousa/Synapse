import type { GraphData, TabItem } from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { registry, type TabViewController } from '../../core/module-registry';
import { store } from '../../core/store';
import { openColorPickerPopover } from '../../ui/color-picker';
import { iconSvg } from '../../ui/icons';
import { showToast } from '../../ui/toast';
import {
  Graph2DEngine,
  type GraphRuntimeOptions,
  type SavedGraphCamera,
  type SavedGraphPositions,
} from './graph-2d-engine';
import { Graph3DEngine } from './graph-3d-engine';

function loadGraphOptionsFromConfig(): GraphRuntimeOptions {
  const c = store.config;
  return {
    labelMode: c.graphLabelMode ?? 'proximity',
    labelThreshold: c.graphLabelThreshold ?? 50,
    labelOpacity: c.graphLabelOpacity ?? 0.9,
    showArrows: c.graphShowArrows ?? true,
    nodeScale: c.graphNodeScale ?? 1.0,
    nodeColor: c.graphNodeColor ?? '',
    edgeOpacity: c.graphEdgeOpacity ?? 0.36,
    edgeWidth: c.graphEdgeWidth ?? 1.2,
    centerForce: c.graphCenterForce ?? 0.0028,
    repulsion: c.graphRepulsion ?? 3200,
    linkDistance: c.graphLinkDistance ?? 138,
    linkStrength: c.graphLinkStrength ?? 0.022,
    centerGlow: c.graphCenterGlow ?? 0.75,
    revealDelayMs: c.graphRevealDelayMs ?? 100,
    revealRandom: c.graphRevealRandom ?? false,
  };
}

function createFactoryDefaultGraphOptions(): GraphRuntimeOptions {
  return {
    labelMode: 'proximity',
    labelThreshold: 50,
    labelOpacity: 0.9,
    showArrows: true,
    nodeScale: 1.0,
    nodeColor: '',
    edgeOpacity: 0.36,
    edgeWidth: 1.2,
    centerForce: 0.0028,
    repulsion: 3200,
    linkDistance: 138,
    linkStrength: 0.022,
    centerGlow: 0.75,
    revealDelayMs: store.config.graphRevealDelayMs ?? 100,
    revealRandom: store.config.graphRevealRandom ?? false,
  };
}

export class GraphTabView implements TabViewController {
  private dimension: '2d' | '3d' | 'radial';
  private engine2d: Graph2DEngine | null = null;
  private engine3d: Graph3DEngine | null = null;
  private graphData: GraphData = { nodes: [], edges: [] };

  private canvasHost: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private hintsEl: HTMLElement | null = null;
  private unsubTheme: (() => void) | null = null;
  private unsubConfig: (() => void) | null = null;
  private unsubFocus: (() => void) | null = null;
  private unsubGraphData: (() => void) | null = null;

  private runtimeOptions: GraphRuntimeOptions;
  private persistTimer: number | null = null;
  private hasPlayedInitialAnimation = false;
  private savedPositions: SavedGraphPositions | undefined = undefined;
  private savedCamera: SavedGraphCamera | undefined = undefined;

  constructor(private readonly tab: TabItem) {
    this.dimension = tab.graphDimension ?? store.config.graphDefaultDimension;
    this.runtimeOptions = loadGraphOptionsFromConfig();
  }

  private buildPersistPatch() {
    const o = this.runtimeOptions;
    return {
      graphDefaultDimension: this.dimension,
      graphLabelMode: o.labelMode,
      graphLabelThreshold: o.labelThreshold,
      graphLabelOpacity: o.labelOpacity,
      graphShowArrows: o.showArrows,
      graphNodeScale: o.nodeScale,
      graphNodeColor: o.nodeColor,
      graphEdgeOpacity: o.edgeOpacity,
      graphEdgeWidth: o.edgeWidth,
      graphCenterForce: o.centerForce,
      graphRepulsion: o.repulsion,
      graphLinkDistance: o.linkDistance,
      graphLinkStrength: o.linkStrength,
      graphCenterGlow: o.centerGlow,
    };
  }

  private schedulePersistGraphOptions(): void {
    const patch = this.buildPersistPatch();
    store.config = { ...store.config, ...patch };
    if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
    this.persistTimer = window.setTimeout(() => {
      void window.synapse.config.update(patch);
      this.persistTimer = null;
    }, 260);
  }

  public async mount(container: HTMLElement): Promise<void> {
    container.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'graph-view-container';

    const canvasHost = document.createElement('div');
    canvasHost.className = 'graph-canvas-host';
    this.canvasHost = canvasHost;

    const id = this.tab.id;
    const opt = this.runtimeOptions;

    const hud = document.createElement('div');
    hud.className = 'graph-hud is-minimized';
    hud.innerHTML = `
      <div class="graph-hud-header">
        <span class="graph-hud-title">${iconSvg('sliders')} Controles</span>
        <button type="button" class="icon-btn btn-hud-toggle" title="Abrir / recolher controles do grafo" aria-label="Alternar controles do grafo">${iconSvg('sliders')}</button>
      </div>
      <div class="graph-hud-body">
        <div class="graph-dim-toggle" role="group" aria-label="Dimensão do grafo">
          <button type="button" class="graph-dim-btn ${this.dimension === '2d' ? 'is-active' : ''}" data-dim="2d">2D</button>
          <button type="button" class="graph-dim-btn ${this.dimension === '3d' ? 'is-active' : ''}" data-dim="3d">3D</button>
          <button type="button" class="graph-dim-btn ${this.dimension === 'radial' ? 'is-active' : ''}" data-dim="radial">Radial</button>
        </div>

        <div class="graph-hud-section-title">Exibição</div>

        <label class="graph-toggle-row">
          <span>Setas nas conexões</span>
          <span class="toggle-switch">
            <input type="checkbox" class="chk-arrows" ${opt.showArrows ? 'checked' : ''} />
            <span class="toggle-slider"></span>
          </span>
        </label>

        <div class="graph-toggle-row">
          <span>Cor dos nós (RGB)</span>
          <button type="button" class="graph-color-trigger btn-node-color" title="Abrir seletor de cor RGB dos nós">
            <span class="graph-color-dot node-color-dot" style="background:${opt.nodeColor || store.themeStatus.palette.graphNode};"></span>
            <span class="node-color-label">${opt.nodeColor || 'Tema'}</span>
          </button>
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-lmode-${id}">
            <span>Nomes dos documentos</span>
          </label>
          <select id="g-lmode-${id}" class="select-input sel-label-mode" style="min-height:28px;padding:3px 8px;font-size:12px;">
            <option value="proximity" ${opt.labelMode === 'proximity' ? 'selected' : ''}>Por proximidade / zoom</option>
            <option value="always" ${opt.labelMode === 'always' ? 'selected' : ''}>Sempre visíveis</option>
            <option value="hidden" ${opt.labelMode === 'hidden' ? 'selected' : ''}>Ocultar nomes</option>
          </select>
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-thresh-${id}">
            <span>Proximidade / Zoom nomes</span>
            <span class="val-thresh">${opt.labelThreshold}%</span>
          </label>
          <input id="g-thresh-${id}" class="graph-range rng-thresh" type="range" min="0" max="100" value="${opt.labelThreshold}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-lopac-${id}">
            <span>Opacidade dos nomes</span>
            <span class="val-lopac">${Math.round(opt.labelOpacity * 100)}%</span>
          </label>
          <input id="g-lopac-${id}" class="graph-range rng-lopac" type="range" min="5" max="100" value="${Math.round(opt.labelOpacity * 100)}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-nscale-${id}">
            <span>Tamanho dos nós</span>
            <span class="val-nscale">${opt.nodeScale.toFixed(2)}x</span>
          </label>
          <input id="g-nscale-${id}" class="graph-range rng-nscale" type="range" min="0.4" max="2.6" step="0.05" value="${opt.nodeScale}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-eopac-${id}">
            <span>Opacidade das linhas</span>
            <span class="val-eopac">${Math.round(opt.edgeOpacity * 100)}%</span>
          </label>
          <input id="g-eopac-${id}" class="graph-range rng-eopac" type="range" min="5" max="100" value="${Math.round(opt.edgeOpacity * 100)}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-ewidth-${id}">
            <span>Espessura das linhas (2D)</span>
            <span class="val-ewidth">${opt.edgeWidth.toFixed(1)}px</span>
          </label>
          <input id="g-ewidth-${id}" class="graph-range rng-ewidth" type="range" min="0.6" max="3.5" step="0.1" value="${opt.edgeWidth}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-glow-${id}">
            <span>Luz azul central</span>
            <span class="val-glow">${Math.round(opt.centerGlow * 100)}%</span>
          </label>
          <input id="g-glow-${id}" class="graph-range rng-glow" type="range" min="0" max="100" value="${Math.round(opt.centerGlow * 100)}" />
        </div>

        <div class="graph-hud-section-title">Física</div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-center-${id}">
            <span>Força central</span>
            <span class="val-center">${Math.round(opt.centerForce * 1000)}</span>
          </label>
          <input id="g-center-${id}" class="graph-range rng-center" type="range" min="0" max="40" step="1" value="${Math.round(opt.centerForce * 1000)}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-rep-${id}">
            <span>Força de repulsão</span>
            <span class="val-rep">${opt.repulsion}</span>
          </label>
          <input id="g-rep-${id}" class="graph-range rng-rep" type="range" min="300" max="6500" step="100" value="${opt.repulsion}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-ldist-${id}">
            <span>Distância das conexões</span>
            <span class="val-ldist">${opt.linkDistance}px</span>
          </label>
          <input id="g-ldist-${id}" class="graph-range rng-ldist" type="range" min="35" max="320" step="5" value="${opt.linkDistance}" />
        </div>

        <div class="graph-control-group">
          <label class="graph-control-label" for="g-lstr-${id}">
            <span>Força das conexões</span>
            <span class="val-lstr">${Math.round(opt.linkStrength * 1000)}</span>
          </label>
          <input id="g-lstr-${id}" class="graph-range rng-lstr" type="range" min="5" max="90" step="2" value="${Math.round(opt.linkStrength * 1000)}" />
        </div>

        <div style="display:flex;gap:6px;padding-top:4px;">
          <button type="button" class="btn btn-primary btn-replay-anim" style="flex:1;min-height:29px;font-size:11.5px;padding:4px 8px;" title="Iniciar animação de surgimento dos nós novamente">
            ${iconSvg('sparkles')}
            <span>Animar</span>
          </button>
          <button type="button" class="btn btn-reload-graph" style="min-height:29px;font-size:11.5px;padding:4px 8px;" title="Recarregar arquivos do cofre">
            ${iconSvg('refresh')}
          </button>
          <button type="button" class="btn btn-reset-graph" style="min-height:29px;font-size:11.5px;padding:4px 8px;" title="Restaurar valores padrão">
            Reset
          </button>
        </div>
      </div>
    `;

    const statusBar = document.createElement('div');
    statusBar.className = 'graph-status-bar';

    const statusBadge = document.createElement('div');
    statusBadge.className = 'graph-badge';
    statusBadge.textContent = 'Carregando conexões...';
    this.statusEl = statusBadge;

    const hintsBadge = document.createElement('div');
    hintsBadge.className = 'graph-badge';
    this.hintsEl = hintsBadge;

    statusBar.append(statusBadge, hintsBadge);
    wrap.append(canvasHost, hud, statusBar);
    container.appendChild(wrap);

    // Binding dos controles do HUD
    const toggleBtn = hud.querySelector<HTMLButtonElement>('.btn-hud-toggle')!;
    toggleBtn.addEventListener('click', () => {
      const minimized = hud.classList.toggle('is-minimized');
      toggleBtn.innerHTML = iconSvg(minimized ? 'sliders' : 'close');
    });

    hud.querySelectorAll<HTMLButtonElement>('.graph-dim-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextDim = btn.dataset.dim as '2d' | '3d' | 'radial';
        if (nextDim === this.dimension) return;
        this.dimension = nextDim;
        hud
          .querySelectorAll('.graph-dim-btn')
          .forEach((b) =>
            b.classList.toggle('is-active', (b as HTMLElement).dataset.dim === nextDim)
          );
        const title =
          nextDim === 'radial'
            ? 'Grafo (Radial)'
            : `Grafo (${nextDim.toUpperCase()})`;
        store.updateTabState(this.tab.id, {
          title,
          graphDimension: nextDim,
        });
        store.config = { ...store.config, graphDefaultDimension: nextDim };
        void window.synapse.config.update({ graphDefaultDimension: nextDim });
        // Ao alternar 2D <-> 3D <-> Radial, preserva a câmera e os nós sem reiniciar a animação!
        this.mountActiveEngine(false);
      });
    });

    const chkArrows = hud.querySelector<HTMLInputElement>('.chk-arrows')!;
    chkArrows.addEventListener('change', () => {
      this.runtimeOptions.showArrows = chkArrows.checked;
      this.syncEngineOptions();
    });

    const nodeColorBtn = hud.querySelector<HTMLButtonElement>('.btn-node-color')!;
    const nodeColorDot = hud.querySelector<HTMLElement>('.node-color-dot')!;
    const nodeColorLabel = hud.querySelector<HTMLElement>('.node-color-label')!;

    const refreshNodeColorChip = () => {
      const hex = this.runtimeOptions.nodeColor || store.themeStatus.palette.graphNode;
      nodeColorDot.style.background = hex;
      nodeColorLabel.textContent = this.runtimeOptions.nodeColor || 'Tema';
    };

    nodeColorBtn.addEventListener('click', () => {
      openColorPickerPopover({
        title: 'Cor dos Nós do Grafo (RGB)',
        initialHex: this.runtimeOptions.nodeColor || store.themeStatus.palette.graphNode,
        themeFallbackHex: store.themeStatus.palette.graphNode,
        anchorRect: nodeColorBtn.getBoundingClientRect(),
        onChange: (hex) => {
          this.runtimeOptions.nodeColor = hex;
          refreshNodeColorChip();
          this.syncEngineOptions();
        },
        onResetToTheme: () => {
          this.runtimeOptions.nodeColor = '';
          refreshNodeColorChip();
          this.syncEngineOptions();
        },
      });
    });

    const selMode = hud.querySelector<HTMLSelectElement>('.sel-label-mode')!;
    selMode.addEventListener('change', () => {
      this.runtimeOptions.labelMode =
        selMode.value as GraphRuntimeOptions['labelMode'];
      this.syncEngineOptions();
    });

    const bindRange = (
      rangeSel: string,
      valSel: string,
      onChange: (num: number) => string
    ) => {
      const input = hud.querySelector<HTMLInputElement>(rangeSel)!;
      const valEl = hud.querySelector<HTMLElement>(valSel)!;
      input.addEventListener('input', () => {
        valEl.textContent = onChange(Number(input.value));
        this.syncEngineOptions();
      });
      return { input, valEl };
    };

    const rThresh = bindRange('.rng-thresh', '.val-thresh', (v) => {
      this.runtimeOptions.labelThreshold = v;
      return `${v}%`;
    });
    const rLopac = bindRange('.rng-lopac', '.val-lopac', (v) => {
      this.runtimeOptions.labelOpacity = v / 100;
      return `${v}%`;
    });
    const rNscale = bindRange('.rng-nscale', '.val-nscale', (v) => {
      this.runtimeOptions.nodeScale = v;
      return `${v.toFixed(2)}x`;
    });
    const rEopac = bindRange('.rng-eopac', '.val-eopac', (v) => {
      this.runtimeOptions.edgeOpacity = v / 100;
      return `${v}%`;
    });
    const rEwidth = bindRange('.rng-ewidth', '.val-ewidth', (v) => {
      this.runtimeOptions.edgeWidth = v;
      return `${v.toFixed(1)}px`;
    });
    const rGlow = bindRange('.rng-glow', '.val-glow', (v) => {
      this.runtimeOptions.centerGlow = v / 100;
      return `${v}%`;
    });
    const rCenter = bindRange('.rng-center', '.val-center', (v) => {
      this.runtimeOptions.centerForce = v / 1000;
      return String(v);
    });
    const rRep = bindRange('.rng-rep', '.val-rep', (v) => {
      this.runtimeOptions.repulsion = v;
      return String(v);
    });
    const rLdist = bindRange('.rng-ldist', '.val-ldist', (v) => {
      this.runtimeOptions.linkDistance = v;
      return `${v}px`;
    });
    const rLstr = bindRange('.rng-lstr', '.val-lstr', (v) => {
      this.runtimeOptions.linkStrength = v / 1000;
      return String(v);
    });

    hud.querySelector('.btn-replay-anim')?.addEventListener('click', () => {
      this.runtimeOptions.revealDelayMs = store.config.graphRevealDelayMs ?? 100;
      this.runtimeOptions.revealRandom = store.config.graphRevealRandom ?? false;
      this.engine2d?.updateOptions(this.runtimeOptions);
      this.engine3d?.updateOptions(this.runtimeOptions);
      this.engine2d?.startSequentialReveal();
      this.engine3d?.startSequentialReveal();
    });

    hud.querySelector('.btn-reload-graph')?.addEventListener('click', async () => {
      this.captureCurrentPositions();
      this.graphData = await window.synapse.vault.getGraph();
      this.mountActiveEngine(false);
    });

    hud.querySelector('.btn-reset-graph')?.addEventListener('click', () => {
      const def = createFactoryDefaultGraphOptions();
      this.runtimeOptions = def;
      chkArrows.checked = def.showArrows;
      selMode.value = def.labelMode;
      rThresh.input.value = String(def.labelThreshold);
      rThresh.valEl.textContent = `${def.labelThreshold}%`;
      rLopac.input.value = String(Math.round(def.labelOpacity * 100));
      rLopac.valEl.textContent = `${Math.round(def.labelOpacity * 100)}%`;
      rNscale.input.value = String(def.nodeScale);
      rNscale.valEl.textContent = `${def.nodeScale.toFixed(2)}x`;
      rEopac.input.value = String(Math.round(def.edgeOpacity * 100));
      rEopac.valEl.textContent = `${Math.round(def.edgeOpacity * 100)}%`;
      rEwidth.input.value = String(def.edgeWidth);
      rEwidth.valEl.textContent = `${def.edgeWidth.toFixed(1)}px`;
      rGlow.input.value = String(Math.round(def.centerGlow * 100));
      rGlow.valEl.textContent = `${Math.round(def.centerGlow * 100)}%`;
      rCenter.input.value = String(Math.round(def.centerForce * 1000));
      rCenter.valEl.textContent = String(Math.round(def.centerForce * 1000));
      rRep.input.value = String(def.repulsion);
      rRep.valEl.textContent = String(def.repulsion);
      rLdist.input.value = String(def.linkDistance);
      rLdist.valEl.textContent = `${def.linkDistance}px`;
      rLstr.input.value = String(Math.round(def.linkStrength * 1000));
      rLstr.valEl.textContent = String(Math.round(def.linkStrength * 1000));
      refreshNodeColorChip();
      this.syncEngineOptions();
    });

    this.unsubTheme = bus.on('theme:updated', (status) => {
      this.engine2d?.updatePalette(status.palette);
      this.engine3d?.updatePalette(status.palette);
      refreshNodeColorChip();
    });

    this.unsubConfig = bus.on('config:updated', (cfg) => {
      this.runtimeOptions.revealDelayMs = cfg.graphRevealDelayMs ?? 100;
      this.runtimeOptions.revealRandom = cfg.graphRevealRandom ?? false;
      this.engine2d?.updateOptions(this.runtimeOptions);
      this.engine3d?.updateOptions(this.runtimeOptions);
    });

    this.unsubFocus = bus.on('graph:focus-node', ({ filePath }) => {
      this.focusNodeByPath(filePath);
    });

    this.unsubGraphData = bus.on('graph:data-changed', () => {
      void this.reloadGraphPreservingState();
    });

    this.graphData = await window.synapse.vault.getGraph();
    const shouldAnimateNow =
      !this.hasPlayedInitialAnimation &&
      (store.config.graphAnimationEnabled ?? true);
    this.hasPlayedInitialAnimation = true;
    this.mountActiveEngine(shouldAnimateNow);
  }

  private captureCurrentPositions(): void {
    if (this.engine2d) {
      this.savedPositions = this.engine2d.exportPositions();
      this.savedCamera = this.engine2d.exportCamera(this.savedCamera);
    } else if (this.engine3d) {
      this.savedPositions = this.engine3d.exportPositions();
      this.savedCamera = this.engine3d.exportCamera();
    }
  }

  private syncEngineOptions(): void {
    this.engine2d?.updateOptions(this.runtimeOptions);
    this.engine3d?.updateOptions(this.runtimeOptions);
    this.schedulePersistGraphOptions();
  }

  private updateStatus(revealed: number, total: number, edgesCount: number): void {
    if (!this.statusEl) return;
    if (total === 0) {
      this.statusEl.textContent = 'Nenhum documento .md encontrado no cofre.';
      return;
    }
    if (revealed < total) {
      this.statusEl.innerHTML = `<span class="graph-pulse-dot"></span><span>Surgindo: ${revealed} / ${total} documentos (${edgesCount} conexões)</span>`;
    } else {
      this.statusEl.textContent = `${total} documentos • ${edgesCount} conexões`;
    }
  }

  private mountActiveEngine(animate = false): void {
    this.captureCurrentPositions();
    this.disposeEngines();
    if (!this.canvasHost) return;

    const palette = store.themeStatus.palette;
    const onOpenNode = (filePath: string) => {
      if (filePath.toLowerCase().endsWith('.canvas')) {
        store.openCanvasTab(filePath);
      } else {
        store.openMarkdownTab(filePath);
      }
    };
    const onProgress = (revealed: number, total: number, edgesCount: number) => {
      this.updateStatus(revealed, total, edgesCount);
    };

    const initState = {
      animate,
      savedPositions: animate ? undefined : this.savedPositions,
      savedCamera: this.savedCamera,
    };

    if (this.dimension === '2d' || this.dimension === 'radial') {
      const isRadial = this.dimension === 'radial';
      if (this.hintsEl) {
        this.hintsEl.textContent = isRadial
          ? 'Radial: Top 5 hubs no centro • Círculo externo com arcos (≤ 60°) e retas (> 60° / centro) • Scroll = zoom • Clique = abrir'
          : '2D: Arrastar fundo = mover câmera • Arrastar ponto = física • Scroll = zoom no cursor • Clique = abrir';
      }
      this.engine2d = new Graph2DEngine(
        this.canvasHost,
        this.graphData,
        palette,
        this.runtimeOptions,
        { onOpenNode, onProgress },
        {
          ...initState,
          layoutMode: isRadial ? 'radial' : 'force',
        }
      );
    } else {
      if (this.hintsEl) {
        this.hintsEl.textContent =
          '3D: WASD = voar • Botão direito = girar câmera • Scroll = zoom apontando pro mouse • Botão esquerdo = arrastar/abrir ponto';
      }
      this.engine3d = new Graph3DEngine(
        this.canvasHost,
        this.graphData,
        palette,
        this.runtimeOptions,
        {
          moveSpeed: store.config.graphMoveSpeed3d,
          mouseSensitivity: store.config.graphMouseSensitivity3d,
        },
        { onOpenNode, onProgress },
        initState
      );
    }

    if (store.pendingGraphFocusPath) {
      const target = store.pendingGraphFocusPath;
      store.pendingGraphFocusPath = null;
      this.focusNodeByPath(target);
    }
  }

  private focusNodeByPath(filePath: string): void {
    const found = this.engine2d
      ? this.engine2d.focusNode(filePath)
      : this.engine3d
        ? this.engine3d.focusNode(filePath)
        : false;
    if (!found) {
      showToast('Este arquivo não possui nó no grafo atual.', 'info');
    }
  }

  private isSameGraphTopology(a: GraphData, b: GraphData): boolean {
    if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) {
      return false;
    }
    const aNodes = new Set(a.nodes.map((n) => `${n.id}\0${n.label}\0${n.degree}`));
    for (const n of b.nodes) {
      if (!aNodes.has(`${n.id}\0${n.label}\0${n.degree}`)) return false;
    }
    const aEdges = new Set(a.edges.map((e) => `${e.source}\0${e.target}`));
    for (const e of b.edges) {
      if (!aEdges.has(`${e.source}\0${e.target}`)) return false;
    }
    return true;
  }

  private async reloadGraphPreservingState(): Promise<void> {
    const nextData = await window.synapse.vault.getGraph();
    if (this.isSameGraphTopology(this.graphData, nextData)) {
      return;
    }
    this.graphData = nextData;
    if (this.engine2d) {
      this.engine2d.updateData(nextData);
    } else if (this.engine3d) {
      this.engine3d.updateData(nextData);
    } else {
      this.mountActiveEngine(false);
    }
  }

  private disposeEngines(): void {
    this.engine2d?.dispose();
    this.engine2d = null;
    this.engine3d?.dispose();
    this.engine3d = null;
  }

  public dispose(): void {
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer);
      this.persistTimer = null;
      void window.synapse.config.update(this.buildPersistPatch());
    }
    this.unsubTheme?.();
    this.unsubConfig?.();
    this.unsubFocus?.();
    this.unsubGraphData?.();
    this.disposeEngines();
  }
}

export function registerGraphModule(): void {
  registry.registerTabView('graph', (tab: TabItem) => {
    return new GraphTabView(tab);
  });
}
