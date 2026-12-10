import type {
  CanvasStroke,
  JsonCanvasDocument,
  JsonCanvasEdge,
  JsonCanvasNode,
  JsonCanvasSide,
  TabItem,
} from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { registry, type TabViewController } from '../../core/module-registry';
import { store } from '../../core/store';
import { openContextMenu, type ContextMenuItem } from '../../ui/context-menu';
import { iconSvg } from '../../ui/icons';
import { promptModal } from '../../ui/modal';
import {
  hydrateMermaidContainers,
  renderRichMarkdownHtml,
} from '../editor/markdown-utils';

type CanvasTool = 'select' | 'pen' | 'eraser';

const CANVAS_COLORS: Array<{ id: string; label: string; hex: string }> = [
  { id: '', label: 'Padrão', hex: 'transparent' },
  { id: '1', label: 'Vermelho', hex: '#ef4444' },
  { id: '2', label: 'Laranja', hex: '#f97316' },
  { id: '3', label: 'Amarelo', hex: '#eab308' },
  { id: '4', label: 'Verde', hex: '#22c55e' },
  { id: '5', label: 'Ciano', hex: '#06b6d4' },
  { id: '6', label: 'Roxo', hex: '#a855f7' },
];

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSimpleMarkdown(md: string): string {
  const lines = md.split('\n');
  return lines
    .map((line) => {
      const escaped = escapeHtml(line);
      if (escaped.startsWith('### ')) {
        return `<h3>${escaped.slice(4)}</h3>`;
      }
      if (escaped.startsWith('## ')) {
        return `<h2>${escaped.slice(3)}</h2>`;
      }
      if (escaped.startsWith('# ')) {
        return `<h1>${escaped.slice(2)}</h1>`;
      }
      const formatted = escaped
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
      if (formatted.startsWith('- ')) {
        return `<div class="cv-li">• ${formatted.slice(2)}</div>`;
      }
      return formatted ? `<p>${formatted}</p>` : '<div class="cv-br"></div>';
    })
    .join('');
}

function isImagePath(filePath: string): boolean {
  return /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(filePath);
}

function toFileUrl(filePath: string, vaultPath: string): string {
  let resolved = filePath;
  if (!filePath.startsWith('/') && !/^[a-zA-Z]:/.test(filePath) && vaultPath) {
    resolved = `${vaultPath.replace(/\/$/, '')}/${filePath}`;
  }
  return `file://${encodeURI(resolved).replace(/#/g, '%23')}`;
}

function getSidePoint(
  node: JsonCanvasNode,
  side: JsonCanvasSide
): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y };
    case 'right':
      return { x: node.x + node.width, y: node.y + node.height / 2 };
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case 'left':
      return { x: node.x, y: node.y + node.height / 2 };
  }
}

function getSideNormal(side: JsonCanvasSide): { dx: number; dy: number } {
  switch (side) {
    case 'top':
      return { dx: 0, dy: -1 };
    case 'right':
      return { dx: 1, dy: 0 };
    case 'bottom':
      return { dx: 0, dy: 1 };
    case 'left':
      return { dx: -1, dy: 0 };
  }
}

function closestSideToPoint(
  node: JsonCanvasNode,
  wx: number,
  wy: number
): JsonCanvasSide {
  const sides: JsonCanvasSide[] = ['top', 'right', 'bottom', 'left'];
  let best: JsonCanvasSide = 'left';
  let bestDist = Infinity;
  for (const s of sides) {
    const pt = getSidePoint(node, s);
    const d = Math.hypot(wx - pt.x, wy - pt.y);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

function pointsToSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)} l 0.1 0.1`;
  }
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)}`;
  }
  return d;
}

export class CanvasTabView implements TabViewController {
  private doc: JsonCanvasDocument = { nodes: [], edges: [], synapseStrokes: [] };
  private camX = 120;
  private camY = 90;
  private zoom = 1.0;

  private activeTool: CanvasTool = 'select';
  private penColor = '#4da3ff';
  private penWidth = 3;

  private selectedNodeId: string | null = null;
  private selectedEdgeId: string | null = null;
  private editingNodeId: string | null = null;

  private containerEl: HTMLElement | null = null;
  private viewportEl: HTMLElement | null = null;
  private stageEl: HTMLElement | null = null;
  private groupsLayer: HTMLElement | null = null;
  private edgesSvg: SVGSVGElement | null = null;
  private strokesSvg: SVGSVGElement | null = null;
  private nodesLayer: HTMLElement | null = null;
  private floatingToolbarEl: HTMLElement | null = null;
  private zoomBadgeEl: HTMLElement | null = null;
  private docPickerEl: HTMLElement | null = null;
  private undoBtnEl: HTMLButtonElement | null = null;
  private dockEl: HTMLElement | null = null;

  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private readonly MAX_UNDO = 60;
  private pendingInsertPoint: { x: number; y: number } | null = null;

  private saveTimer: number | null = null;
  private disposed = false;
  private mdPreviewCache = new Map<string, string>();
  private lastClientX = 0;
  private lastClientY = 0;
  private autoPanRafId = 0;

  // Estado de interação de ponteiro
  private interaction:
    | { kind: 'pan'; startX: number; startY: number; origCamX: number; origCamY: number }
    | { kind: 'drag-node'; nodeId: string; startWx: number; startWy: number; origX: number; origY: number }
    | { kind: 'resize-node'; nodeId: string; startWx: number; startWy: number; origW: number; origH: number }
    | {
        kind: 'connect';
        fromNodeId: string;
        fromSide: JsonCanvasSide;
        currWx: number;
        currWy: number;
        snapNodeId?: string;
        snapSide?: JsonCanvasSide;
      }
    | { kind: 'draw'; stroke: CanvasStroke }
    | { kind: 'erase' }
    | null = null;

  constructor(private readonly tab: TabItem) {}

  public async mount(container: HTMLElement): Promise<void> {
    this.containerEl = container;
    container.innerHTML = '';

    await this.loadFromDisk();
    if (this.disposed) return;

    this.buildShell(container);
    this.bindEvents();
    this.renderAll();
  }

  private async loadFromDisk(): Promise<void> {
    if (!this.tab.filePath) return;
    try {
      const file = await window.synapse.vault.readDocument(this.tab.filePath);
      const parsed = JSON.parse(file.content || '{}') as Partial<JsonCanvasDocument>;
      this.doc = {
        nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
        edges: Array.isArray(parsed.edges) ? parsed.edges : [],
        synapseStrokes: Array.isArray(parsed.synapseStrokes)
          ? parsed.synapseStrokes
          : [],
      };
    } catch {
      this.doc = { nodes: [], edges: [], synapseStrokes: [] };
    }
  }

  private scheduleSave(): void {
    if (!this.tab.filePath) return;
    store.updateTabState(this.tab.id, { dirty: true });

    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveNow();
    }, 450);
  }

  private async saveNow(): Promise<void> {
    if (!this.tab.filePath || this.disposed) return;
    store.updateTabState(this.tab.id, { saving: true });
    try {
      const payload: JsonCanvasDocument = {
        nodes: this.doc.nodes,
        edges: this.doc.edges,
      };
      if (this.doc.synapseStrokes && this.doc.synapseStrokes.length > 0) {
        payload.synapseStrokes = this.doc.synapseStrokes;
      }
      await window.synapse.vault.writeDocument(
        this.tab.filePath,
        JSON.stringify(payload, null, 2)
      );
      store.updateTabState(this.tab.id, { dirty: false, saving: false });
      bus.emit('graph:data-changed', undefined);
    } catch {
      store.updateTabState(this.tab.id, { saving: false });
    }
  }

  private buildShell(container: HTMLElement): void {
    const shell = document.createElement('div');
    shell.className = 'canvas-shell';
    shell.tabIndex = 0;

    const viewport = document.createElement('div');
    viewport.className = 'canvas-viewport';
    this.viewportEl = viewport;

    const stage = document.createElement('div');
    stage.className = 'canvas-stage';
    this.stageEl = stage;

    const groupsLayer = document.createElement('div');
    groupsLayer.className = 'canvas-groups-layer';
    this.groupsLayer = groupsLayer;

    const edgesSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    edgesSvg.setAttribute('class', 'canvas-edges-svg');
    this.edgesSvg = edgesSvg;

    const strokesSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    strokesSvg.setAttribute('class', 'canvas-strokes-svg');
    this.strokesSvg = strokesSvg;

    const nodesLayer = document.createElement('div');
    nodesLayer.className = 'canvas-nodes-layer';
    this.nodesLayer = nodesLayer;

    stage.append(groupsLayer, edgesSvg, strokesSvg, nodesLayer);
    viewport.appendChild(stage);

    // Mini-toolbar flutuante do item selecionado
    const floatingToolbar = document.createElement('div');
    floatingToolbar.className = 'canvas-floating-toolbar';
    floatingToolbar.hidden = true;
    this.floatingToolbarEl = floatingToolbar;

    // HUD de Zoom no canto superior direito
    const zoomHud = document.createElement('div');
    zoomHud.className = 'canvas-zoom-hud';
    zoomHud.innerHTML = `
      <button type="button" class="icon-btn btn-zoom-out" title="Diminuir zoom">−</button>
      <span class="canvas-zoom-val">100%</span>
      <button type="button" class="icon-btn btn-zoom-in" title="Aumentar zoom">+</button>
      <button type="button" class="icon-btn btn-zoom-fit" title="Centralizar visão">${iconSvg('crosshair')}</button>
      <button type="button" class="icon-btn btn-canvas-graph" title="Ver este Canvas no Grafo">${iconSvg('graph')}</button>
    `;
    this.zoomBadgeEl = zoomHud.querySelector('.canvas-zoom-val');

    zoomHud.querySelector('.btn-zoom-out')?.addEventListener('click', () => {
      this.zoomAtCenter(1 / 1.15);
    });
    zoomHud.querySelector('.btn-zoom-in')?.addEventListener('click', () => {
      this.zoomAtCenter(1.15);
    });
    zoomHud.querySelector('.btn-zoom-fit')?.addEventListener('click', () => {
      this.fitToContent();
    });
    zoomHud.querySelector('.btn-canvas-graph')?.addEventListener('click', () => {
      if (this.tab.filePath) {
        store.focusNodeInGraph(this.tab.filePath);
      }
    });

    // Seletor de documentos do cofre (oculto por padrão)
    const docPicker = document.createElement('div');
    docPicker.className = 'canvas-doc-picker';
    docPicker.hidden = true;
    this.docPickerEl = docPicker;

    // Barra de ferramentas inferior (Dock estilo Obsidian Canvas)
    const dock = document.createElement('div');
    dock.className = 'canvas-dock';
    this.dockEl = dock;
    dock.innerHTML = `
      <button type="button" class="canvas-dock-btn is-active" data-tool="select" title="Selecionar / Mover">${iconSvg('mousePointer')}<span>Mover</span></button>
      <div class="canvas-dock-sep"></div>
      <button type="button" class="canvas-dock-btn" data-add="text" title="Adicionar cartão de texto/título">${iconSvg('fileText')}<span>Texto</span></button>
      <button type="button" class="canvas-dock-btn" data-add="doc" title="Inserir documento do cofre">${iconSvg('link')}<span>Documento</span></button>
      <button type="button" class="canvas-dock-btn" data-add="image" title="Inserir imagem">${iconSvg('image')}<span>Imagem</span></button>
      <button type="button" class="canvas-dock-btn" data-add="group" title="Criar grupo">${iconSvg('square')}<span>Grupo</span></button>
      <div class="canvas-dock-sep"></div>
      <button type="button" class="canvas-dock-btn" data-tool="pen" title="Desenhar à mão livre">${iconSvg('pen')}<span>Desenhar</span></button>
      <button type="button" class="canvas-dock-btn" data-tool="eraser" title="Apagar traços">${iconSvg('eraser')}<span>Borracha</span></button>
      <div class="canvas-dock-sep"></div>
      <button type="button" class="canvas-dock-btn btn-canvas-undo" title="Desfazer (Ctrl+Z)" disabled>${iconSvg('undo')}<span>Desfazer</span></button>
      <div class="canvas-pen-options" hidden>
        <input type="color" class="canvas-pen-color" value="${this.penColor}" title="Cor do traço" />
        <input type="range" class="canvas-pen-width" min="1" max="12" value="${this.penWidth}" title="Espessura do traço" />
      </div>
    `;
    this.undoBtnEl = dock.querySelector<HTMLButtonElement>('.btn-canvas-undo');
    this.undoBtnEl?.addEventListener('click', () => {
      this.undo();
    });

    const penOpts = dock.querySelector<HTMLElement>('.canvas-pen-options')!;
    dock.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTool = btn.dataset.tool as CanvasTool;
        dock.querySelectorAll('[data-tool]').forEach((b) =>
          b.classList.toggle('is-active', b === btn)
        );
        penOpts.hidden = this.activeTool !== 'pen';
        this.updateCursor();
      });
    });

    dock.querySelector<HTMLInputElement>('.canvas-pen-color')?.addEventListener('input', (ev) => {
      this.penColor = (ev.target as HTMLInputElement).value;
    });
    dock.querySelector<HTMLInputElement>('.canvas-pen-width')?.addEventListener('input', (ev) => {
      this.penWidth = Number((ev.target as HTMLInputElement).value) || 3;
    });

    dock.querySelector('[data-add="text"]')?.addEventListener('click', () => {
      this.addTextNodeAtCenter();
    });
    dock.querySelector('[data-add="group"]')?.addEventListener('click', () => {
      this.addGroupNodeAtCenter();
    });
    dock.querySelector('[data-add="doc"]')?.addEventListener('click', () => {
      this.toggleDocPicker();
    });
    dock.querySelector('[data-add="image"]')?.addEventListener('click', () => {
      void this.addImageNodeAtCenter();
    });

    shell.append(viewport, floatingToolbar, zoomHud, docPicker, dock);
    container.appendChild(shell);
  }

  private updateCursor(): void {
    if (!this.viewportEl) return;
    if (this.activeTool === 'pen') {
      this.viewportEl.style.cursor = 'crosshair';
    } else if (this.activeTool === 'eraser') {
      this.viewportEl.style.cursor = 'cell';
    } else {
      this.viewportEl.style.cursor = 'grab';
    }
  }

  private screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.viewportEl!.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.camX) / this.zoom,
      y: (clientY - rect.top - this.camY) / this.zoom,
    };
  }

  private getViewportCenterWorld(): { x: number; y: number } {
    const rect = this.viewportEl!.getBoundingClientRect();
    return {
      x: (rect.width / 2 - this.camX) / this.zoom,
      y: (rect.height / 2 - this.camY) / this.zoom,
    };
  }

  private zoomAtCenter(factor: number): void {
    if (!this.viewportEl) return;
    const rect = this.viewportEl.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const wx = (cx - this.camX) / this.zoom;
    const wy = (cy - this.camY) / this.zoom;
    this.zoom = Math.max(0.2, Math.min(3.0, this.zoom * factor));
    this.camX = cx - wx * this.zoom;
    this.camY = cy - wy * this.zoom;
    this.applyCameraTransform();
  }

  private fitToContent(): void {
    if (!this.viewportEl) return;
    if (this.doc.nodes.length === 0) {
      this.camX = 120;
      this.camY = 90;
      this.zoom = 1.0;
      this.applyCameraTransform();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of this.doc.nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    const rect = this.viewportEl.getBoundingClientRect();
    const contentW = Math.max(100, maxX - minX);
    const contentH = Math.max(100, maxY - minY);
    this.zoom = Math.max(
      0.25,
      Math.min(1.5, Math.min((rect.width - 120) / contentW, (rect.height - 140) / contentH))
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    this.camX = rect.width / 2 - cx * this.zoom;
    this.camY = rect.height / 2 - cy * this.zoom;
    this.applyCameraTransform();
  }

  private applyCameraTransform(): void {
    if (this.stageEl) {
      this.stageEl.style.transform = `translate(${this.camX}px, ${this.camY}px) scale(${this.zoom})`;
    }
    if (this.viewportEl) {
      const gap = 24 * this.zoom;
      this.viewportEl.style.backgroundSize = `${gap}px ${gap}px`;
      this.viewportEl.style.backgroundPosition = `${this.camX}px ${this.camY}px`;
    }
    if (this.zoomBadgeEl) {
      this.zoomBadgeEl.textContent = `${Math.round(this.zoom * 100)}%`;
    }
  }

  private bindEvents(): void {
    const viewport = this.viewportEl;
    if (!viewport) return;

    viewport.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const rect = viewport.getBoundingClientRect();
        const sx = ev.clientX - rect.left;
        const sy = ev.clientY - rect.top;
        const wx = (sx - this.camX) / this.zoom;
        const wy = (sy - this.camY) / this.zoom;
        const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
        this.zoom = Math.max(0.2, Math.min(3.0, this.zoom * factor));
        this.camX = sx - wx * this.zoom;
        this.camY = sy - wy * this.zoom;
        this.applyCameraTransform();
      },
      { passive: false }
    );

    viewport.addEventListener('mousedown', (ev) => {
      if (this.docPickerEl && !this.docPickerEl.hidden) {
        this.docPickerEl.hidden = true;
      }

      if (ev.button === 1 || (ev.button === 0 && this.activeTool === 'select' && ev.target === viewport)) {
        ev.preventDefault();
        this.selectedNodeId = null;
        this.selectedEdgeId = null;
        this.editingNodeId = null;
        this.interaction = {
          kind: 'pan',
          startX: ev.clientX,
          startY: ev.clientY,
          origCamX: this.camX,
          origCamY: this.camY,
        };
        viewport.style.cursor = 'grabbing';
        this.renderFloatingToolbar();
        this.renderNodes();
        this.renderEdges();
        return;
      }

      if (ev.button === 0 && this.activeTool === 'pen') {
        ev.preventDefault();
        this.pushUndoSnapshot();
        const pt = this.screenToWorld(ev.clientX, ev.clientY);
        const stroke: CanvasStroke = {
          id: uid('str'),
          color: this.penColor,
          width: this.penWidth,
          points: [pt],
        };
        if (!this.doc.synapseStrokes) this.doc.synapseStrokes = [];
        this.doc.synapseStrokes.push(stroke);
        this.interaction = { kind: 'draw', stroke };
        this.renderStrokes();
        return;
      }

      if (ev.button === 0 && this.activeTool === 'eraser') {
        ev.preventDefault();
        this.pushUndoSnapshot();
        this.interaction = { kind: 'erase' };
        this.eraseAtClientPoint(ev.clientX, ev.clientY);
      }
    });

    // Menu rápido com botão direito em área vazia do Canvas
    viewport.addEventListener('contextmenu', (ev) => {
      if ((ev.target as HTMLElement | null)?.closest('.canvas-node')) return;
      ev.preventDefault();
      ev.stopPropagation();
      const worldPt = this.screenToWorld(ev.clientX, ev.clientY);

      openContextMenu({
        x: ev.clientX,
        y: ev.clientY,
        placement: 'below-cursor',
        header: 'Adicionar ao Canvas',
        items: [
          {
            label: 'Adicionar Texto / Título',
            icon: 'fileText',
            onSelect: () => this.addTextNodeAtCenter(worldPt),
          },
          {
            label: 'Adicionar Documento',
            icon: 'link',
            onSelect: () => {
              this.pendingInsertPoint = worldPt;
              this.toggleDocPicker(true);
            },
          },
          {
            label: 'Adicionar Imagem',
            icon: 'image',
            onSelect: () => void this.addImageNodeAtCenter(worldPt),
          },
          {
            label: 'Criar Grupo',
            icon: 'square',
            onSelect: () => this.addGroupNodeAtCenter(worldPt),
          },
          { type: 'separator' },
          {
            label: 'Desenhar (Caneta)',
            icon: 'pen',
            onSelect: () => {
              this.dockEl
                ?.querySelector<HTMLButtonElement>('[data-tool="pen"]')
                ?.click();
            },
          },
          {
            label: 'Centralizar visão',
            icon: 'crosshair',
            onSelect: () => this.fitToContent(),
          },
        ],
      });
    });

    // Drag & Drop de arquivos (documentos e imagens) do explorador para dentro do Canvas
    viewport.addEventListener('dragover', (ev) => {
      if (ev.dataTransfer?.types.includes('application/x-synapse-file')) {
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'copy';
        viewport.classList.add('is-drop-target');
      }
    });

    viewport.addEventListener('dragleave', (ev) => {
      if (ev.target === viewport) {
        viewport.classList.remove('is-drop-target');
      }
    });

    viewport.addEventListener('drop', (ev) => {
      viewport.classList.remove('is-drop-target');
      const raw = ev.dataTransfer?.getData('application/x-synapse-file');
      if (!raw) return;
      ev.preventDefault();
      try {
        const payload = JSON.parse(raw) as { path: string; name: string };
        if (!payload.path) return;
        const w = this.screenToWorld(ev.clientX, ev.clientY);
        const isImg = isImagePath(payload.path);
        const width = isImg ? 300 : 280;
        const height = isImg ? 220 : 190;

        this.pushUndoSnapshot();
        const node: JsonCanvasNode = {
          id: uid(isImg ? 'img' : 'doc'),
          type: 'file',
          x: Math.round(w.x - width / 2),
          y: Math.round(w.y - height / 2),
          width,
          height,
          file: payload.path,
        };
        this.doc.nodes.push(node);
        this.selectedNodeId = node.id;
        this.selectedEdgeId = null;
        this.scheduleSave();
        this.renderAll();
      } catch {
        // Ignora payload inválido
      }
    });

    window.addEventListener('mousemove', this.onWindowMouseMove);
    window.addEventListener('mouseup', this.onWindowMouseUp);
    window.addEventListener('keydown', this.onWindowKeyDown);
  }

  private onWindowMouseMove = (ev: MouseEvent): void => {
    this.lastClientX = ev.clientX;
    this.lastClientY = ev.clientY;
    if (!this.interaction) return;

    if (this.interaction.kind === 'pan') {
      this.camX = this.interaction.origCamX + (ev.clientX - this.interaction.startX);
      this.camY = this.interaction.origCamY + (ev.clientY - this.interaction.startY);
      this.applyCameraTransform();
      return;
    }

    const w = this.screenToWorld(ev.clientX, ev.clientY);

    if (this.interaction.kind === 'drag-node') {
      const node = this.doc.nodes.find((n) => n.id === this.interaction!.kind && false) ??
        this.doc.nodes.find((n) => n.id === (this.interaction as { nodeId: string }).nodeId);
      if (node) {
        node.x = Math.round(this.interaction.origX + (w.x - this.interaction.startWx));
        node.y = Math.round(this.interaction.origY + (w.y - this.interaction.startWy));
        this.renderNodes();
        this.renderEdges();
      }
      return;
    }

    if (this.interaction.kind === 'resize-node') {
      const node = this.doc.nodes.find((n) => n.id === (this.interaction as { nodeId: string }).nodeId);
      if (node) {
        node.width = Math.max(
          140,
          Math.round(this.interaction.origW + (w.x - this.interaction.startWx))
        );
        node.height = Math.max(
          80,
          Math.round(this.interaction.origH + (w.y - this.interaction.startWy))
        );
        this.renderNodes();
        this.renderEdges();
      }
      return;
    }

    if (this.interaction.kind === 'connect') {
      this.interaction.currWx = w.x;
      this.interaction.currWy = w.y;
      const snap = this.findConnectTarget(w.x, w.y, this.interaction.fromNodeId);
      this.interaction.snapNodeId = snap?.nodeId;
      this.interaction.snapSide = snap?.side;
      this.updateConnectTargetHighlight(snap?.nodeId);
      this.renderEdges();
      return;
    }

    if (this.interaction.kind === 'draw') {
      const pts = this.interaction.stroke.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(w.x - last.x, w.y - last.y) >= 2.5) {
        pts.push(w);
        this.renderStrokes();
      }
      return;
    }

    if (this.interaction.kind === 'erase') {
      this.eraseAtClientPoint(ev.clientX, ev.clientY);
    }
  };

  private onWindowMouseUp = (ev: MouseEvent): void => {
    this.stopAutoPanLoop();
    this.updateConnectTargetHighlight(undefined);
    if (!this.interaction) return;
    const curr = this.interaction;
    this.interaction = null;
    this.updateCursor();

    if (curr.kind === 'drag-node' || curr.kind === 'resize-node' || curr.kind === 'draw') {
      this.scheduleSave();
      return;
    }

    if (curr.kind === 'connect') {
      const targetEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-node-id]');
      const toNodeId = curr.snapNodeId ?? targetEl?.dataset.nodeId;
      if (toNodeId && toNodeId !== curr.fromNodeId) {
        const toNode = this.doc.nodes.find((n) => n.id === toNodeId);
        if (toNode) {
          const handleEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-side]');
          const w = this.screenToWorld(ev.clientX, ev.clientY);
          const toSide =
            curr.snapSide ??
            (handleEl?.dataset.side as JsonCanvasSide | undefined) ??
            closestSideToPoint(toNode, w.x, w.y);

          const edge: JsonCanvasEdge = {
            id: uid('edge'),
            fromNode: curr.fromNodeId,
            fromSide: curr.fromSide,
            toNode: toNodeId,
            toSide,
            toEnd: 'arrow',
          };
          this.pushUndoSnapshot();
          this.doc.edges.push(edge);
          this.selectedEdgeId = edge.id;
          this.selectedNodeId = null;
          this.scheduleSave();
        }
      }
      this.renderEdges();
      this.renderFloatingToolbar();
    }
  };

  private onWindowKeyDown = (ev: KeyboardEvent): void => {
    if (
      this.disposed ||
      !this.containerEl ||
      !this.containerEl.isConnected ||
      this.containerEl.getClientRects().length === 0
    ) {
      return;
    }
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === 'TEXTAREA' ||
        active.tagName === 'INPUT' ||
        (active as HTMLElement).isContentEditable)
    ) {
      return;
    }

    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      if (ev.shiftKey) {
        this.redo();
      } else {
        this.undo();
      }
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
      ev.preventDefault();
      this.redo();
      return;
    }

    if (ev.key === 'Delete' || ev.key === 'Backspace') {
      if (this.selectedNodeId) {
        ev.preventDefault();
        this.deleteNode(this.selectedNodeId);
      } else if (this.selectedEdgeId) {
        ev.preventDefault();
        this.deleteEdge(this.selectedEdgeId);
      }
    }
  };

  private serializeDoc(): string {
    return JSON.stringify(this.doc);
  }

  private pushUndoSnapshot(): void {
    const snap = this.serializeDoc();
    if (this.undoStack[this.undoStack.length - 1] === snap) return;
    this.undoStack.push(snap);
    if (this.undoStack.length > this.MAX_UNDO) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.updateUndoButtonState();
  }

  private updateUndoButtonState(): void {
    if (this.undoBtnEl) {
      this.undoBtnEl.disabled = this.undoStack.length === 0;
    }
  }

  private undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(this.serializeDoc());
    this.doc = JSON.parse(prev) as JsonCanvasDocument;
    if (this.selectedNodeId && !this.doc.nodes.some((n) => n.id === this.selectedNodeId)) {
      this.selectedNodeId = null;
    }
    if (this.selectedEdgeId && !this.doc.edges.some((e) => e.id === this.selectedEdgeId)) {
      this.selectedEdgeId = null;
    }
    this.updateUndoButtonState();
    this.scheduleSave();
    this.renderAll();
  }

  private redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(this.serializeDoc());
    this.doc = JSON.parse(next) as JsonCanvasDocument;
    this.updateUndoButtonState();
    this.scheduleSave();
    this.renderAll();
  }

  private eraseAtClientPoint(clientX: number, clientY: number): void {
    const strokes = this.doc.synapseStrokes;
    if (!strokes || strokes.length === 0) return;
    const w = this.screenToWorld(clientX, clientY);
    const threshold = 14 / this.zoom;
    const before = strokes.length;
    this.doc.synapseStrokes = strokes.filter((s) =>
      !s.points.some((p) => Math.hypot(p.x - w.x, p.y - w.y) <= threshold)
    );
    if (this.doc.synapseStrokes.length !== before) {
      this.renderStrokes();
      this.scheduleSave();
    }
  }

  private addTextNodeAtCenter(point?: { x: number; y: number }): void {
    const c = point ?? this.getViewportCenterWorld();
    this.pushUndoSnapshot();
    const node: JsonCanvasNode = {
      id: uid('node'),
      type: 'text',
      x: Math.round(c.x - 130),
      y: Math.round(c.y - 70),
      width: 260,
      height: 140,
      text: '# Novo cartão\nEscreva sua ideia aqui...',
    };
    this.doc.nodes.push(node);
    this.selectedNodeId = node.id;
    this.selectedEdgeId = null;
    this.editingNodeId = node.id;
    this.scheduleSave();
    this.renderAll();
  }

  private addGroupNodeAtCenter(point?: { x: number; y: number }): void {
    const c = point ?? this.getViewportCenterWorld();
    this.pushUndoSnapshot();
    const node: JsonCanvasNode = {
      id: uid('grp'),
      type: 'group',
      x: Math.round(c.x - 200),
      y: Math.round(c.y - 140),
      width: 400,
      height: 280,
      label: 'Novo Grupo',
    };
    this.doc.nodes.push(node);
    this.selectedNodeId = node.id;
    this.selectedEdgeId = null;
    this.scheduleSave();
    this.renderAll();
  }

  private async addImageNodeAtCenter(point?: { x: number; y: number }): Promise<void> {
    const picked = await window.synapse.config.pickImageFile(
      store.vaultSnapshot.vaultPath || undefined
    );
    if (!picked) return;
    const c = point ?? this.getViewportCenterWorld();
    this.pushUndoSnapshot();
    const node: JsonCanvasNode = {
      id: uid('img'),
      type: 'file',
      x: Math.round(c.x - 150),
      y: Math.round(c.y - 110),
      width: 300,
      height: 220,
      file: picked,
    };
    this.doc.nodes.push(node);
    this.selectedNodeId = node.id;
    this.selectedEdgeId = null;
    this.scheduleSave();
    this.renderAll();
  }

  private toggleDocPicker(forceOpen = false): void {
    const picker = this.docPickerEl;
    if (!picker) return;
    if (!forceOpen && !picker.hidden) {
      picker.hidden = true;
      this.pendingInsertPoint = null;
      return;
    }

    const files = store.vaultSnapshot.markdownFiles;
    picker.hidden = false;
    picker.innerHTML = `
      <div class="canvas-doc-picker-head">
        <input type="text" class="text-input inp-doc-filter" placeholder="Filtrar documentos do cofre..." />
      </div>
      <div class="canvas-doc-picker-list"></div>
    `;

    const listEl = picker.querySelector<HTMLElement>('.canvas-doc-picker-list')!;
    const inputEl = picker.querySelector<HTMLInputElement>('.inp-doc-filter')!;

    const renderList = (q: string) => {
      const term = q.trim().toLowerCase();
      const filtered = files
        .filter((f) => !term || f.relativePath.toLowerCase().includes(term))
        .slice(0, 30);

      listEl.innerHTML = '';
      if (filtered.length === 0) {
        listEl.innerHTML = '<div class="canvas-doc-empty">Nenhum documento encontrado.</div>';
        return;
      }
      for (const f of filtered) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'canvas-doc-item';
        btn.textContent = f.relativePath;
        btn.addEventListener('click', () => {
          const c = this.pendingInsertPoint ?? this.getViewportCenterWorld();
          this.pendingInsertPoint = null;
          this.pushUndoSnapshot();
          const node: JsonCanvasNode = {
            id: uid('doc'),
            type: 'file',
            x: Math.round(c.x - 140),
            y: Math.round(c.y - 95),
            width: 280,
            height: 190,
            file: f.path,
          };
          this.doc.nodes.push(node);
          this.selectedNodeId = node.id;
          this.selectedEdgeId = null;
          picker.hidden = true;
          this.scheduleSave();
          this.renderAll();
        });
        listEl.appendChild(btn);
      }
    };

    inputEl.addEventListener('input', () => renderList(inputEl.value));
    renderList('');
    inputEl.focus();
  }

  private deleteNode(nodeId: string): void {
    this.pushUndoSnapshot();
    this.doc.nodes = this.doc.nodes.filter((n) => n.id !== nodeId);
    this.doc.edges = this.doc.edges.filter(
      (e) => e.fromNode !== nodeId && e.toNode !== nodeId
    );
    if (this.selectedNodeId === nodeId) this.selectedNodeId = null;
    if (this.editingNodeId === nodeId) this.editingNodeId = null;
    this.scheduleSave();
    this.renderAll();
  }

  private deleteEdge(edgeId: string): void {
    this.pushUndoSnapshot();
    this.doc.edges = this.doc.edges.filter((e) => e.id !== edgeId);
    if (this.selectedEdgeId === edgeId) this.selectedEdgeId = null;
    this.scheduleSave();
    this.renderEdges();
    this.renderFloatingToolbar();
  }

  private renderAll(): void {
    this.applyCameraTransform();
    this.renderNodes();
    this.renderEdges();
    this.renderStrokes();
    this.renderFloatingToolbar();
  }

  private renderNodes(): void {
    if (!this.nodesLayer || !this.groupsLayer) return;
    this.nodesLayer.innerHTML = '';
    this.groupsLayer.innerHTML = '';

    for (const node of this.doc.nodes) {
      const isSelected = this.selectedNodeId === node.id;
      const isGroup = node.type === 'group';
      const el = document.createElement('div');
      el.className = `canvas-node ${isGroup ? 'canvas-group-node' : ''} ${isSelected ? 'is-selected' : ''}`.trim();
      el.dataset.nodeId = node.id;
      if (node.color) el.dataset.color = node.color;
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      el.style.width = `${node.width}px`;
      el.style.height = `${node.height}px`;

      el.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.selectedNodeId = node.id;
        this.selectedEdgeId = null;
        this.renderNodes();
        this.renderEdges();
        this.renderFloatingToolbar();

        const menuItems: ContextMenuItem[] = [];
        if (node.type === 'text') {
          menuItems.push({
            label: 'Editar texto',
            icon: 'edit',
            onSelect: () => {
              this.editingNodeId = node.id;
              this.renderNodes();
            },
          });
        } else if (node.type === 'file' && node.file && !isImagePath(node.file)) {
          menuItems.push({
            label: 'Abrir documento',
            icon: 'fileText',
            onSelect: () => store.openMarkdownTab(node.file!),
          });
          menuItems.push({
            label: 'Ver no Grafo',
            icon: 'graph',
            onSelect: () => store.focusNodeInGraph(node.file!),
          });
        }
        if (menuItems.length > 0) {
          menuItems.push({ type: 'separator' });
        }
        menuItems.push({
          label: 'Apagar',
          icon: 'trash',
          danger: true,
          onSelect: () => this.deleteNode(node.id),
        });

        openContextMenu({
          x: ev.clientX,
          y: ev.clientY,
          placement: 'below-cursor',
          items: menuItems,
        });
      });

      if (isGroup) {
        const label = document.createElement('div');
        label.className = 'canvas-group-label';
        label.textContent = node.label || 'Grupo';
        label.addEventListener('dblclick', async (ev) => {
          ev.stopPropagation();
          const next = await promptModal({
            title: 'Renomear Grupo',
            label: 'Título do grupo',
            defaultValue: node.label || 'Grupo',
            confirmText: 'Salvar',
          });
          if (next !== null) {
            node.label = next;
            this.scheduleSave();
            this.renderNodes();
          }
        });
        el.appendChild(label);
      } else if (node.type === 'text') {
        if (this.editingNodeId === node.id) {
          const ta = document.createElement('textarea');
          ta.className = 'canvas-node-textarea';
          ta.value = node.text ?? '';
          ta.addEventListener('mousedown', (ev) => ev.stopPropagation());
          ta.addEventListener('input', () => {
            node.text = ta.value;
            this.scheduleSave();
          });
          ta.addEventListener('blur', () => {
            this.editingNodeId = null;
            this.renderNodes();
          });
          el.appendChild(ta);
          queueMicrotask(() => ta.focus());
        } else {
          const body = document.createElement('div');
          body.className = 'canvas-node-markdown';
          body.innerHTML = renderSimpleMarkdown(node.text || '');
          body.addEventListener('dblclick', (ev) => {
            ev.stopPropagation();
            this.editingNodeId = node.id;
            this.renderNodes();
          });
          el.appendChild(body);
        }
      } else if (node.type === 'file' && node.file) {
        if (isImagePath(node.file)) {
          const img = document.createElement('img');
          img.className = 'canvas-node-image';
          img.src = toFileUrl(node.file, store.vaultSnapshot.vaultPath);
          img.alt = node.file.split(/[/\\]/).pop() ?? 'Imagem';
          img.draggable = false;
          el.appendChild(img);
        } else {
          const fileName = node.file.split(/[/\\]/).pop() ?? node.file;
          const head = document.createElement('div');
          head.className = 'canvas-doc-card-head';
          head.innerHTML = `<span>${escapeHtml(fileName.replace(/\.md$/i, ''))}</span>`;
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'canvas-doc-open-btn';
          openBtn.textContent = 'Abrir';
          openBtn.addEventListener('mousedown', (ev) => ev.stopPropagation());
          openBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            store.openMarkdownTab(node.file!);
          });
          head.appendChild(openBtn);

          const preview = document.createElement('div');
          preview.className = 'markdown-rendered-view canvas-doc-preview';
          const cached = this.mdPreviewCache.get(node.file);
          if (cached !== undefined) {
            preview.innerHTML = renderRichMarkdownHtml(cached);
            const isDark = store.themeStatus.palette.bgBase !== '#f6f8fc';
            void hydrateMermaidContainers(preview, isDark);
          } else {
            preview.textContent = 'Carregando documento...';
            void window.synapse.vault.readDocument(node.file).then((doc) => {
              this.mdPreviewCache.set(node.file!, doc.content);
              if (!this.disposed) this.renderNodes();
            }).catch(() => {
              this.mdPreviewCache.set(node.file!, '_Arquivo não encontrado._');
            });
          }
          preview.addEventListener('wheel', (ev) => {
            if (preview.scrollHeight > preview.clientHeight) {
              ev.stopPropagation();
            }
          });
          preview.addEventListener('click', (ev) => {
            const linkEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-wikilink]');
            if (linkEl?.dataset.wikilink) {
              ev.stopPropagation();
              void window.synapse.vault
                .resolveWikilink(linkEl.dataset.wikilink, node.file!)
                .then((resolved) => store.openMarkdownTab(resolved.path))
                .catch(() => {});
            }
          });
          el.append(head, preview);
        }
      }

      // 4 alças de conexão nas bordas
      for (const side of ['top', 'right', 'bottom', 'left'] as JsonCanvasSide[]) {
        const handle = document.createElement('div');
        handle.className = `canvas-handle is-${side}`;
        handle.dataset.side = side;
        handle.title = 'Arrastar para conectar';
        handle.addEventListener('mousedown', (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          this.lastClientX = ev.clientX;
          this.lastClientY = ev.clientY;
          const w = this.screenToWorld(ev.clientX, ev.clientY);
          this.interaction = {
            kind: 'connect',
            fromNodeId: node.id,
            fromSide: side,
            currWx: w.x,
            currWy: w.y,
          };
          this.startAutoPanLoop();
        });
        el.appendChild(handle);
      }

      // Alça de redimensionamento no canto inferior direito
      const resizer = document.createElement('div');
      resizer.className = 'canvas-resize-handle';
      resizer.addEventListener('mousedown', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        const w = this.screenToWorld(ev.clientX, ev.clientY);
        this.pushUndoSnapshot();
        this.selectedNodeId = node.id;
        this.selectedEdgeId = null;
        this.interaction = {
          kind: 'resize-node',
          nodeId: node.id,
          startWx: w.x,
          startWy: w.y,
          origW: node.width,
          origH: node.height,
        };
      });
      el.appendChild(resizer);

      el.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0 || this.activeTool !== 'select') return;
        ev.stopPropagation();
        this.selectedNodeId = node.id;
        this.selectedEdgeId = null;
        this.lastClientX = ev.clientX;
        this.lastClientY = ev.clientY;
        const w = this.screenToWorld(ev.clientX, ev.clientY);
        this.pushUndoSnapshot();
        this.interaction = {
          kind: 'drag-node',
          nodeId: node.id,
          startWx: w.x,
          startWy: w.y,
          origX: node.x,
          origY: node.y,
        };
        this.startAutoPanLoop();
        this.renderFloatingToolbar();
        this.renderNodes();
        this.renderEdges();
      });

      el.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.selectedNodeId = node.id;
        this.selectedEdgeId = null;
        this.renderNodes();
        this.renderEdges();
        this.renderFloatingToolbar();

        const menuItems: ContextMenuItem[] = [];
        if (node.type === 'text') {
          menuItems.push({
            label: 'Editar texto',
            icon: 'edit',
            onSelect: () => {
              this.editingNodeId = node.id;
              this.renderNodes();
            },
          });
        } else if (node.type === 'file' && node.file && !isImagePath(node.file)) {
          menuItems.push({
            label: 'Abrir documento',
            icon: 'fileText',
            onSelect: () => store.openMarkdownTab(node.file!),
          });
          menuItems.push({
            label: 'Ver no Grafo',
            icon: 'graph',
            onSelect: () => store.focusNodeInGraph(node.file!),
          });
        }
        if (menuItems.length > 0) {
          menuItems.push({ type: 'separator' });
        }
        menuItems.push({
          label: 'Apagar',
          icon: 'trash',
          danger: true,
          onSelect: () => this.deleteNode(node.id),
        });

        openContextMenu({
          x: ev.clientX,
          y: ev.clientY,
          placement: 'below-cursor',
          items: menuItems,
        });
      });

      if (isGroup) {
        this.groupsLayer.appendChild(el);
      } else {
        this.nodesLayer.appendChild(el);
      }
    }
  }

  private renderEdges(): void {
    const svg = this.edgesSvg;
    if (!svg) return;
    svg.innerHTML = `
      <defs>
        <marker id="cv-arrow-${this.tab.id}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="currentColor" />
        </marker>
      </defs>
    `;

    const nodeMap = new Map(this.doc.nodes.map((n) => [n.id, n]));

    for (const edge of this.doc.edges) {
      const from = nodeMap.get(edge.fromNode);
      const to = nodeMap.get(edge.toNode);
      if (!from || !to) continue;

      const fSide = edge.fromSide ?? 'right';
      const tSide = edge.toSide ?? 'left';
      const p1 = getSidePoint(from, fSide);
      const p2 = getSidePoint(to, tSide);
      const n1 = getSideNormal(fSide);
      const n2 = getSideNormal(tSide);
      const dist = Math.max(40, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.42);

      const d = `M ${p1.x} ${p1.y} C ${p1.x + n1.dx * dist} ${p1.y + n1.dy * dist}, ${p2.x + n2.dx * dist} ${p2.y + n2.dy * dist}, ${p2.x} ${p2.y}`;

      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      const isSelected = this.selectedEdgeId === edge.id;
      g.setAttribute('class', `canvas-edge-group ${isSelected ? 'is-selected' : ''}`);
      const colorObj = CANVAS_COLORS.find((c) => c.id === (edge.color ?? ''));
      if (colorObj && colorObj.hex !== 'transparent') {
        g.style.color = colorObj.hex;
      }

      const hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      hitPath.setAttribute('d', d);
      hitPath.setAttribute('class', 'canvas-edge-hit');

      const visPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      visPath.setAttribute('d', d);
      visPath.setAttribute('class', 'canvas-edge-path');
      if (edge.toEnd !== 'none') {
        visPath.setAttribute('marker-end', `url(#cv-arrow-${this.tab.id})`);
      }

      g.addEventListener('mousedown', (ev) => {
        ev.stopPropagation();
        this.selectedEdgeId = edge.id;
        this.selectedNodeId = null;
        this.renderEdges();
        this.renderNodes();
        this.renderFloatingToolbar();
      });

      g.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.selectedEdgeId = edge.id;
        this.selectedNodeId = null;
        this.renderEdges();
        this.renderNodes();
        this.renderFloatingToolbar();

        openContextMenu({
          x: ev.clientX,
          y: ev.clientY,
          placement: 'below-cursor',
          items: [
            {
              label: 'Editar rótulo',
              icon: 'edit',
              onSelect: async () => {
                const next = await promptModal({
                  title: 'Rótulo da Conexão',
                  label: 'Texto exibido na seta',
                  defaultValue: edge.label ?? '',
                  confirmText: 'Salvar',
                });
                if (next !== null) {
                  this.pushUndoSnapshot();
                  edge.label = next.trim() || undefined;
                  this.scheduleSave();
                  this.renderEdges();
                }
              },
            },
            { type: 'separator' },
            {
              label: 'Apagar conexão',
              icon: 'trash',
              danger: true,
              onSelect: () => this.deleteEdge(edge.id),
            },
          ],
        });
      });

      g.append(hitPath, visPath);

      if (edge.label) {
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        txt.setAttribute('x', String(mx));
        txt.setAttribute('y', String(my - 6));
        txt.setAttribute('class', 'canvas-edge-label');
        txt.textContent = edge.label;
        g.appendChild(txt);
      }

      svg.appendChild(g);
    }

    if (this.interaction?.kind === 'connect') {
      const from = nodeMap.get(this.interaction.fromNodeId);
      if (from) {
        const p1 = getSidePoint(from, this.interaction.fromSide);
        const snapNode = this.interaction.snapNodeId
          ? nodeMap.get(this.interaction.snapNodeId)
          : undefined;
        const p2 =
          snapNode && this.interaction.snapSide
            ? getSidePoint(snapNode, this.interaction.snapSide)
            : { x: this.interaction.currWx, y: this.interaction.currWy };

        const n1 = getSideNormal(this.interaction.fromSide);
        const n2 = this.interaction.snapSide
          ? getSideNormal(this.interaction.snapSide)
          : { dx: -n1.dx, dy: -n1.dy };
        const dist = Math.max(40, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.42);

        const preview = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        preview.setAttribute(
          'd',
          `M ${p1.x} ${p1.y} C ${p1.x + n1.dx * dist} ${p1.y + n1.dy * dist}, ${p2.x + n2.dx * dist} ${p2.y + n2.dy * dist}, ${p2.x} ${p2.y}`
        );
        preview.setAttribute('class', 'canvas-edge-preview');
        preview.setAttribute('marker-end', `url(#cv-arrow-${this.tab.id})`);
        svg.appendChild(preview);

        if (snapNode && this.interaction.snapSide) {
          const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.setAttribute('cx', String(p2.x));
          dot.setAttribute('cy', String(p2.y));
          dot.setAttribute('r', '6');
          dot.setAttribute('class', 'canvas-edge-snap-dot');
          svg.appendChild(dot);
        }
      }
    }
  }

  private renderStrokes(): void {
    const svg = this.strokesSvg;
    if (!svg) return;
    svg.innerHTML = '';
    for (const s of this.doc.synapseStrokes ?? []) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', pointsToSvgPath(s.points));
      path.setAttribute('stroke', s.color);
      path.setAttribute('stroke-width', String(s.width));
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(path);
    }
  }

  private renderFloatingToolbar(): void {
    const bar = this.floatingToolbarEl;
    if (!bar) return;

    const node = this.selectedNodeId
      ? this.doc.nodes.find((n) => n.id === this.selectedNodeId) ?? null
      : null;
    const edge = this.selectedEdgeId
      ? this.doc.edges.find((e) => e.id === this.selectedEdgeId) ?? null
      : null;

    if (!node && !edge) {
      bar.hidden = true;
      return;
    }

    bar.hidden = false;
    const currentColor = node?.color ?? edge?.color ?? '';

    bar.innerHTML = `
      <div class="canvas-color-swatches">
        ${CANVAS_COLORS.map(
          (c) => `
          <button type="button" class="canvas-swatch ${currentColor === c.id ? 'is-active' : ''}" data-color="${c.id}" title="${c.label}" style="background:${c.hex === 'transparent' ? 'var(--color-bg-elevated)' : c.hex};"></button>
        `
        ).join('')}
      </div>
      ${
        edge
          ? `<button type="button" class="btn btn-sm btn-edge-label">Rótulo</button>`
          : ''
      }
      <button type="button" class="icon-btn btn-delete-item" title="Excluir selecionado">${iconSvg('trash')}</button>
    `;

    bar.querySelectorAll<HTMLButtonElement>('.canvas-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = btn.dataset.color || undefined;
        this.pushUndoSnapshot();
        if (node) node.color = col;
        if (edge) edge.color = col;
        this.scheduleSave();
        this.renderNodes();
        this.renderEdges();
        this.renderFloatingToolbar();
      });
    });

    bar.querySelector('.btn-edge-label')?.addEventListener('click', async () => {
      if (!edge) return;
      const next = await promptModal({
        title: 'Rótulo da Conexão',
        label: 'Texto exibido na seta',
        defaultValue: edge.label ?? '',
        confirmText: 'Salvar',
      });
      if (next !== null) {
        edge.label = next.trim() || undefined;
        this.scheduleSave();
        this.renderEdges();
      }
    });

    bar.querySelector('.btn-delete-item')?.addEventListener('click', () => {
      if (node) this.deleteNode(node.id);
      else if (edge) this.deleteEdge(edge.id);
    });
  }

  private findConnectTarget(
    wx: number,
    wy: number,
    excludeNodeId: string
  ): { nodeId: string; side: JsonCanvasSide } | null {
    const pad = Math.max(24, 38 / this.zoom);
    // Prioriza nós normais sobre grupos
    const ordered = [...this.doc.nodes].sort((a, b) =>
      a.type === 'group' && b.type !== 'group' ? 1 : -1
    );
    for (const node of ordered) {
      if (node.id === excludeNodeId) continue;
      if (
        wx >= node.x - pad &&
        wx <= node.x + node.width + pad &&
        wy >= node.y - pad &&
        wy <= node.y + node.height + pad
      ) {
        return {
          nodeId: node.id,
          side: closestSideToPoint(node, wx, wy),
        };
      }
    }
    return null;
  }

  private updateConnectTargetHighlight(targetNodeId: string | undefined): void {
    this.containerEl
      ?.querySelectorAll<HTMLElement>('.canvas-node.is-connect-target')
      .forEach((el) => {
        if (el.dataset.nodeId !== targetNodeId) {
          el.classList.remove('is-connect-target');
        }
      });
    if (targetNodeId) {
      this.containerEl
        ?.querySelector<HTMLElement>(`.canvas-node[data-node-id="${targetNodeId}"]`)
        ?.classList.add('is-connect-target');
    }
  }

  private startAutoPanLoop(): void {
    if (this.autoPanRafId) return;
    const EDGE_ZONE = 68;
    const MAX_SPEED = 14;

    const tick = () => {
      if (
        this.disposed ||
        !this.viewportEl ||
        !this.interaction ||
        (this.interaction.kind !== 'connect' && this.interaction.kind !== 'drag-node')
      ) {
        this.autoPanRafId = 0;
        return;
      }

      const rect = this.viewportEl.getBoundingClientRect();
      let dx = 0;
      let dy = 0;
      const distLeft = this.lastClientX - rect.left;
      const distRight = rect.right - this.lastClientX;
      const distTop = this.lastClientY - rect.top;
      const distBottom = rect.bottom - this.lastClientY;

      if (distLeft < EDGE_ZONE) {
        dx = ((EDGE_ZONE - Math.max(0, distLeft)) / EDGE_ZONE) * MAX_SPEED;
      } else if (distRight < EDGE_ZONE) {
        dx = -((EDGE_ZONE - Math.max(0, distRight)) / EDGE_ZONE) * MAX_SPEED;
      }

      if (distTop < EDGE_ZONE) {
        dy = ((EDGE_ZONE - Math.max(0, distTop)) / EDGE_ZONE) * MAX_SPEED;
      } else if (distBottom < EDGE_ZONE) {
        dy = -((EDGE_ZONE - Math.max(0, distBottom)) / EDGE_ZONE) * MAX_SPEED;
      }

      if (dx !== 0 || dy !== 0) {
        this.camX += dx;
        this.camY += dy;
        this.applyCameraTransform();

        const w = this.screenToWorld(this.lastClientX, this.lastClientY);
        if (this.interaction.kind === 'connect') {
          this.interaction.currWx = w.x;
          this.interaction.currWy = w.y;
          const snap = this.findConnectTarget(w.x, w.y, this.interaction.fromNodeId);
          this.interaction.snapNodeId = snap?.nodeId;
          this.interaction.snapSide = snap?.side;
          this.updateConnectTargetHighlight(snap?.nodeId);
          this.renderEdges();
        } else if (this.interaction.kind === 'drag-node') {
          const node = this.doc.nodes.find(
            (n) => n.id === (this.interaction as { nodeId: string }).nodeId
          );
          if (node) {
            node.x = Math.round(
              this.interaction.origX + (w.x - this.interaction.startWx)
            );
            node.y = Math.round(
              this.interaction.origY + (w.y - this.interaction.startWy)
            );
            this.renderNodes();
            this.renderEdges();
          }
        }
      }

      this.autoPanRafId = requestAnimationFrame(tick);
    };

    this.autoPanRafId = requestAnimationFrame(tick);
  }

  private stopAutoPanLoop(): void {
    if (this.autoPanRafId) {
      cancelAnimationFrame(this.autoPanRafId);
      this.autoPanRafId = 0;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopAutoPanLoop();
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      void this.saveNow();
    }
    window.removeEventListener('mousemove', this.onWindowMouseMove);
    window.removeEventListener('mouseup', this.onWindowMouseUp);
    window.removeEventListener('keydown', this.onWindowKeyDown);
    if (this.containerEl) this.containerEl.innerHTML = '';
  }
}

export function registerCanvasModule(): void {
  registry.registerTabView('canvas', (tab: TabItem) => {
    return new CanvasTabView(tab);
  });
}
