import type { GraphData, ThemePalette } from '../../../shared/types';

export interface GraphRuntimeOptions {
  labelMode: 'proximity' | 'always' | 'hidden';
  /** 0..100 */
  labelThreshold: number;
  /** 0.05..1.0 */
  labelOpacity: number;
  showArrows: boolean;
  /** 0.4..2.6 */
  nodeScale: number;
  /** Cor customizada #rrggbb dos nós (vazio = segue tema) */
  nodeColor: string;
  /** 0.05..1.0 */
  edgeOpacity: number;
  /** 0.6..3.5 */
  edgeWidth: number;
  /** 0..0.04 */
  centerForce: number;
  /** 300..6500 */
  repulsion: number;
  /** 35..320 */
  linkDistance: number;
  /** 0.005..0.09 */
  linkStrength: number;
  /** 0..1.0 */
  centerGlow: number;
  /** Delay fixo em ms entre cada nó na animação */
  revealDelayMs: number;
  /** Quando true, usa delay aleatório entre 0.1s e 0.5s (100..500ms) */
  revealRandom: boolean;
}

export type SavedGraphPositions = Map<string, { x: number; y: number; z?: number }>;

export interface SavedGraphCamera {
  targetX: number;
  targetY: number;
  targetZ: number;
  zoom: number;
  yaw: number;
  pitch: number;
}

interface SimNode2D {
  id: string;
  label: string;
  path: string;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseRadius: number;
  bornAt: number;
  isCenterHub: boolean;
  radialAngle: number;
  radialTargetX: number;
  radialTargetY: number;
  floatPhaseX: number;
  floatPhaseY: number;
  floatSpeedX: number;
  floatSpeedY: number;
  floatAmp: number;
  isCanvas: boolean;
}

interface SimEdge2D {
  source: SimNode2D;
  target: SimNode2D;
  isBidirectional: boolean;
}

export class Graph2DEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private rafId = 0;
  private revealTimer: number | null = null;
  private disposed = false;

  private allNodes: SimNode2D[] = [];
  private visibleCount = 0;
  private edges: SimEdge2D[] = [];
  private neighbors = new Map<SimNode2D, Set<SimNode2D>>();

  // Câmera 2D
  private camX = 0;
  private camY = 0;
  private zoom = 0.82;
  private focusTargetCam: { x: number; y: number; zoom: number } | null = null;
  private highlightedNode: SimNode2D | null = null;
  private highlightUntil = 0;

  // Interação
  private hoveredNode: SimNode2D | null = null;
  private draggedNode: SimNode2D | null = null;
  private isPanning = false;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private mouseWorldX = 0;
  private mouseWorldY = 0;
  private hasMouse = false;

  private palette: ThemePalette;
  private options: GraphRuntimeOptions;
  private layoutMode: 'force' | 'radial' = 'force';
  private resizeObserver: ResizeObserver;

  constructor(
    private readonly host: HTMLElement,
    data: GraphData,
    palette: ThemePalette,
    options: GraphRuntimeOptions,
    private readonly callbacks: {
      onOpenNode: (filePath: string) => void;
      onProgress: (revealed: number, total: number, edgesCount: number) => void;
    },
    initState?: {
      animate: boolean;
      layoutMode?: 'force' | 'radial';
      savedPositions?: SavedGraphPositions;
      savedCamera?: SavedGraphCamera;
    }
  ) {
    this.palette = palette;
    this.options = { ...options };
    this.layoutMode = initState?.layoutMode ?? 'force';

    if (initState?.savedCamera) {
      this.camX = initState.savedCamera.targetX;
      this.camY = initState.savedCamera.targetY;
      this.zoom = initState.savedCamera.zoom;
    }

    this.canvas = document.createElement('canvas');
    this.canvas.style.cursor = 'grab';
    this.host.innerHTML = '';
    this.host.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;

    this.buildSimulationData(data, initState?.savedPositions);
    this.bindEvents();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);
    this.resize();

    if (initState?.animate === false) {
      this.revealAllImmediately();
    } else {
      this.startSequentialReveal();
    }
    this.loop();
  }

  public exportPositions(): SavedGraphPositions {
    const map: SavedGraphPositions = new Map();
    for (const n of this.allNodes) {
      map.set(n.id, { x: n.x, y: n.y });
    }
    return map;
  }

  public exportCamera(prev?: SavedGraphCamera): SavedGraphCamera {
    return {
      targetX: this.camX,
      targetY: this.camY,
      targetZ: prev?.targetZ ?? 0,
      zoom: this.zoom,
      yaw: prev?.yaw ?? 0,
      pitch: prev?.pitch ?? 0,
    };
  }

  private getRadialScale(): number {
    return Math.max(0.75, Math.min(2.0, this.options.linkDistance / 138));
  }

  private hashUnit(str: string, salt: number): number {
    let h = 2166136261 ^ salt;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 10000) / 10000;
  }

  private buildSimulationData(
    data: GraphData,
    savedPositions?: SavedGraphPositions
  ): void {
    const byId = new Map<string, SimNode2D>();
    const total = Math.max(1, data.nodes.length);

    // Ranking dos nós por número de conexões (top 5 vão para o centro no modo Radial)
    const rankedIds = [...data.nodes]
      .sort((a, b) => b.degree - a.degree || a.label.localeCompare(b.label))
      .map((n) => n.id);
    const centerCount = Math.min(5, rankedIds.length);
    const centerIndexById = new Map<string, number>();
    const ringIndexById = new Map<string, number>();
    rankedIds.forEach((id, rank) => {
      if (rank < centerCount) {
        centerIndexById.set(id, rank);
      } else {
        ringIndexById.set(id, rank - centerCount);
      }
    });

    const ringCount = Math.max(0, data.nodes.length - centerCount);
    const MIN_RING_RADIUS = 220;
    const outerRadius = Math.max(
      MIN_RING_RADIUS,
      (ringCount * 36) / (Math.PI * 2)
    );
    const innerHubRadius =
      centerCount <= 1
        ? 0
        : Math.max(60, Math.min(95, outerRadius * 0.28));
    const radialScale = this.getRadialScale();

    this.allNodes = data.nodes.map((n, idx) => {
      const saved = savedPositions?.get(n.id);
      const angle = idx * 2.3999632;
      const dist = 48 * Math.sqrt(idx + 1) + Math.min(total * 0.9, 90);
      const baseRadius = 4.2 + Math.min(18, Math.pow(n.degree, 0.72) * 3.1);

      const centerRank = centerIndexById.get(n.id);
      const isCenterHub = centerRank !== undefined;
      let radialAngle = 0;
      let radialTargetX = 0;
      let radialTargetY = 0;

      const rP1 = this.hashUnit(n.id, 3);
      const rP2 = this.hashUnit(n.id, 4);
      const rS1 = this.hashUnit(n.id, 5);
      const rS2 = this.hashUnit(n.id, 6);
      const rAmp = this.hashUnit(n.id, 7);

      let floatAmp = 6.5 + rAmp * 5.0;

      if (isCenterHub) {
        floatAmp = 4.5 + rAmp * 3.5;
        if (centerCount > 1) {
          radialAngle =
            -Math.PI / 2 + (centerRank / centerCount) * Math.PI * 2;
          radialTargetX = Math.cos(radialAngle) * innerHubRadius;
          radialTargetY = Math.sin(radialAngle) * innerHubRadius;
        }
      } else {
        const ringIdx = ringIndexById.get(n.id) ?? 0;
        radialAngle =
          -Math.PI / 2 + (ringIdx / Math.max(1, ringCount)) * Math.PI * 2;
        radialTargetX = Math.cos(radialAngle) * outerRadius;
        radialTargetY = Math.sin(radialAngle) * outerRadius;
      }

      const initX =
        this.layoutMode === 'radial'
          ? radialTargetX * radialScale
          : saved
            ? saved.x
            : Math.cos(angle) * dist;
      const initY =
        this.layoutMode === 'radial'
          ? radialTargetY * radialScale
          : saved
            ? saved.y
            : Math.sin(angle) * dist;

      const node: SimNode2D = {
        id: n.id,
        label: n.label,
        path: n.path,
        degree: n.degree,
        x: initX,
        y: initY,
        vx: 0,
        vy: 0,
        baseRadius,
        bornAt: 0,
        isCenterHub,
        radialAngle,
        radialTargetX,
        radialTargetY,
        floatPhaseX: rP1 * Math.PI * 2,
        floatPhaseY: rP2 * Math.PI * 2,
        floatSpeedX: 0.55 + rS1 * 0.5,
        floatSpeedY: 0.48 + rS2 * 0.47,
        floatAmp,
        isCanvas: n.kind === 'canvas',
      };
      byId.set(n.id, node);
      this.neighbors.set(node, new Set());
      return node;
    });

    const directedKeys = new Set(data.edges.map((e) => `${e.source}:::${e.target}`));
    this.edges = [];
    for (const e of data.edges) {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (s && t) {
        const isBidirectional = directedKeys.has(`${e.target}:::${e.source}`);
        this.edges.push({ source: s, target: t, isBidirectional });
        this.neighbors.get(s)?.add(t);
        this.neighbors.get(t)?.add(s);
      }
    }
  }

  public revealAllImmediately(): void {
    if (this.revealTimer !== null) {
      window.clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    const past = performance.now() - 1000;
    for (const n of this.allNodes) {
      n.bornAt = past;
    }
    this.visibleCount = this.allNodes.length;
    this.callbacks.onProgress(this.visibleCount, this.allNodes.length, this.edges.length);
  }

  public updateData(data: GraphData): void {
    if (this.disposed) return;
    if (this.revealTimer !== null) {
      window.clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }

    const oldVisibleById = new Map<string, SimNode2D>();
    for (let i = 0; i < Math.min(this.visibleCount, this.allNodes.length); i++) {
      const n = this.allNodes[i];
      oldVisibleById.set(n.id, n);
    }

    const savedPositions = this.exportPositions();
    this.buildSimulationData(data, savedPositions);

    // Coloca nós já visíveis primeiro (preservando bornAt e velocidades) e nós novos no final
    const existingNodes: SimNode2D[] = [];
    const newNodes: SimNode2D[] = [];
    for (const n of this.allNodes) {
      const prev = oldVisibleById.get(n.id);
      if (prev) {
        n.vx = prev.vx;
        n.vy = prev.vy;
        n.bornAt = prev.bornAt;
        existingNodes.push(n);
      } else {
        newNodes.push(n);
      }
    }

    this.allNodes = [...existingNodes, ...newNodes];
    this.visibleCount = existingNodes.length;
    const total = this.allNodes.length;
    this.callbacks.onProgress(this.visibleCount, total, this.edges.length);

    if (newNodes.length === 0) return;

    const revealNextNew = () => {
      if (this.disposed || this.visibleCount >= total) {
        this.revealTimer = null;
        return;
      }
      const node = this.allNodes[this.visibleCount];
      if (this.layoutMode === 'radial') {
        const scale = this.getRadialScale();
        node.x = node.radialTargetX * scale;
        node.y = node.radialTargetY * scale;
        node.vx = 0;
        node.vy = 0;
      } else if (this.visibleCount > 0) {
        const visibleSet = new Set(this.allNodes.slice(0, this.visibleCount));
        const visNeighbors = Array.from(this.neighbors.get(node) ?? []).filter((nb) =>
          visibleSet.has(nb)
        );
        if (visNeighbors.length > 0) {
          let avgX = 0;
          let avgY = 0;
          for (const nb of visNeighbors) {
            avgX += nb.x;
            avgY += nb.y;
          }
          avgX /= visNeighbors.length;
          avgY /= visNeighbors.length;
          const jitterAngle = this.visibleCount * 2.3999632;
          const spawnR = Math.max(55, this.options.linkDistance * 0.72);
          node.x = avgX + Math.cos(jitterAngle) * spawnR;
          node.y = avgY + Math.sin(jitterAngle) * spawnR;
          node.vx = 0;
          node.vy = 0;
        }
      }
      node.bornAt = performance.now();
      this.visibleCount += 1;
      this.callbacks.onProgress(this.visibleCount, total, this.edges.length);

      if (this.visibleCount < total) {
        this.revealTimer = window.setTimeout(revealNextNew, this.getNextRevealDelayMs());
      } else {
        this.revealTimer = null;
      }
    };

    revealNextNew();
  }

  private getNextRevealDelayMs(): number {
    if (this.options.revealRandom) {
      return Math.round(100 + Math.random() * 400);
    }
    return Math.max(15, this.options.revealDelayMs || 100);
  }

  public startSequentialReveal(): void {
    if (this.revealTimer !== null) {
      window.clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }

    this.visibleCount = 0;
    const total = this.allNodes.length;
    if (total === 0) {
      this.callbacks.onProgress(0, 0, 0);
      return;
    }

    const revealNext = () => {
      if (this.disposed || this.visibleCount >= total) {
        this.revealTimer = null;
        return;
      }

      const node = this.allNodes[this.visibleCount];
      if (this.layoutMode === 'radial') {
        const scale = this.getRadialScale();
        node.x = node.radialTargetX * scale;
        node.y = node.radialTargetY * scale;
        node.vx = 0;
        node.vy = 0;
      } else if (this.visibleCount > 0) {
        const visibleSet = new Set(this.allNodes.slice(0, this.visibleCount));
        const visNeighbors = Array.from(this.neighbors.get(node) ?? []).filter((nb) =>
          visibleSet.has(nb)
        );
        if (visNeighbors.length > 0) {
          let avgX = 0;
          let avgY = 0;
          for (const nb of visNeighbors) {
            avgX += nb.x;
            avgY += nb.y;
          }
          avgX /= visNeighbors.length;
          avgY /= visNeighbors.length;
          const jitterAngle = this.visibleCount * 2.3999632;
          const spawnR = Math.max(55, this.options.linkDistance * 0.72);
          node.x = avgX + Math.cos(jitterAngle) * spawnR;
          node.y = avgY + Math.sin(jitterAngle) * spawnR;
          node.vx = 0;
          node.vy = 0;
        }
      }

      node.bornAt = performance.now();
      this.visibleCount += 1;
      this.callbacks.onProgress(this.visibleCount, total, this.edges.length);

      if (this.visibleCount < total) {
        this.revealTimer = window.setTimeout(revealNext, this.getNextRevealDelayMs());
      } else {
        this.revealTimer = null;
      }
    };

    revealNext();
  }

  public updateOptions(next: Partial<GraphRuntimeOptions>): void {
    this.options = { ...this.options, ...next };
  }

  public updatePalette(palette: ThemePalette): void {
    this.palette = palette;
  }

  public focusNode(filePath: string): boolean {
    const node = this.allNodes.find((n) => n.path === filePath);
    if (!node) return false;
    if (this.visibleCount < this.allNodes.length) {
      this.revealAllImmediately();
    }
    this.focusTargetCam = {
      x: node.x,
      y: node.y,
      zoom: Math.max(this.zoom, 1.85),
    };
    this.highlightedNode = node;
    this.highlightUntil = performance.now() + 2600;
    return true;
  }

  private resize(): void {
    const rect = this.host.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    return {
      x: (sx - cx) / this.zoom + this.camX,
      y: (sy - cy) / this.zoom + this.camY,
    };
  }

  private worldToScreen(wx: number, wy: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    return {
      x: (wx - this.camX) * this.zoom + cx,
      y: (wy - this.camY) * this.zoom + cy,
    };
  }

  private getNodeVisualRadius(n: SimNode2D, eased = 1): number {
    return Math.max(
      2.5,
      n.baseRadius * this.options.nodeScale * Math.pow(this.zoom, 0.55) * eased
    );
  }

  private pickNodeAt(wx: number, wy: number): SimNode2D | null {
    const hitPad = 7 / this.zoom;
    for (let i = this.visibleCount - 1; i >= 0; i--) {
      const n = this.allNodes[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      const r = n.baseRadius * this.options.nodeScale + hitPad;
      if (dx * dx + dy * dy <= r * r) {
        return n;
      }
    }
    return null;
  }

  private bindEvents(): void {
    this.canvas.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      this.pointerDownX = sx;
      this.pointerDownY = sy;
      this.lastPointerX = sx;
      this.lastPointerY = sy;

      const world = this.screenToWorld(sx, sy);
      const hit = this.pickNodeAt(world.x, world.y);
      if (hit) {
        this.draggedNode = hit;
        this.canvas.style.cursor = 'grabbing';
      } else {
        this.isPanning = true;
        this.focusTargetCam = null;
        this.canvas.style.cursor = 'grabbing';
      }
    });

    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);

    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        if (ev.ctrlKey) return;
        ev.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = ev.clientX - rect.left;
        const sy = ev.clientY - rect.top;

        const before = this.screenToWorld(sx, sy);
        const factor = ev.deltaY < 0 ? 1.13 : 1 / 1.13;
        this.focusTargetCam = null;
        this.zoom = Math.max(0.12, Math.min(8.5, this.zoom * factor));
        const after = this.screenToWorld(sx, sy);

        this.camX += before.x - after.x;
        this.camY += before.y - after.y;
      },
      { passive: false }
    );
  }

  private onMouseMove = (ev: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const inside =
      sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height;

    const world = this.screenToWorld(sx, sy);
    this.mouseWorldX = world.x;
    this.mouseWorldY = world.y;
    this.hasMouse = inside;

    if (this.draggedNode) {
      this.draggedNode.x = world.x;
      this.draggedNode.y = world.y;
      this.draggedNode.vx = 0;
      this.draggedNode.vy = 0;
      return;
    }

    if (this.isPanning) {
      const dx = sx - this.lastPointerX;
      const dy = sy - this.lastPointerY;
      this.camX -= dx / this.zoom;
      this.camY -= dy / this.zoom;
      this.lastPointerX = sx;
      this.lastPointerY = sy;
      return;
    }

    if (inside) {
      const hit = this.pickNodeAt(world.x, world.y);
      this.hoveredNode = hit;
      this.canvas.style.cursor = hit ? 'pointer' : 'grab';
    } else {
      this.hoveredNode = null;
    }
  };

  private onMouseUp = (ev: MouseEvent): void => {
    if (this.draggedNode) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const distMoved = Math.hypot(
        sx - this.pointerDownX,
        sy - this.pointerDownY
      );
      if (distMoved < 5) {
        this.callbacks.onOpenNode(this.draggedNode.path);
      }
      this.draggedNode = null;
    }
    this.isPanning = false;
    this.canvas.style.cursor = this.hoveredNode ? 'pointer' : 'grab';
  };

  private stepPhysics(): void {
    const count = this.visibleCount;
    if (count === 0) return;

    if (this.layoutMode === 'radial') {
      const scale = this.getRadialScale();
      const t = performance.now() * 0.001;
      const dragged = this.draggedNode;
      const dragDx = dragged ? dragged.x - dragged.radialTargetX * scale : 0;
      const dragDy = dragged ? dragged.y - dragged.radialTargetY * scale : 0;

      for (let i = 0; i < count; i++) {
        const n = this.allNodes[i];
        if (n === dragged) continue;

        const floatX = Math.sin(t * n.floatSpeedX + n.floatPhaseX) * n.floatAmp;
        const floatY = Math.cos(t * n.floatSpeedY + n.floatPhaseY) * n.floatAmp;

        let deformX = 0;
        let deformY = 0;
        if (dragged) {
          let angDiff = Math.abs(n.radialAngle - dragged.radialAngle);
          if (angDiff > Math.PI) angDiff = Math.PI * 2 - angDiff;

          if (!dragged.isCenterHub && !n.isCenterHub) {
            const influence = 0.08 + 0.74 * Math.exp(-(angDiff * angDiff) / 1.15);
            deformX = dragDx * influence;
            deformY = dragDy * influence;
          } else if (!dragged.isCenterHub && n.isCenterHub) {
            deformX = dragDx * 0.22;
            deformY = dragDy * 0.22;
          } else if (dragged.isCenterHub && n.isCenterHub) {
            deformX = dragDx * 0.42;
            deformY = dragDy * 0.42;
          } else {
            const influence = 0.1 + 0.3 * Math.exp(-(angDiff * angDiff) / 1.8);
            deformX = dragDx * influence;
            deformY = dragDy * influence;
          }
        }

        const tx = n.radialTargetX * scale + floatX + deformX;
        const ty = n.radialTargetY * scale + floatY + deformY;
        const stiffness = dragged ? 0.13 : 0.095;
        const damping = dragged ? 0.8 : 0.84;

        n.vx = (n.vx + (tx - n.x) * stiffness) * damping;
        n.vy = (n.vy + (ty - n.y) * stiffness) * damping;
        n.x += n.vx;
        n.y += n.vy;
      }
      return;
    }

    const visibleSet = new Set<SimNode2D>();
    const baseRepulsion = this.options.repulsion;
    const centerPull = this.options.centerForce;
    const baseLinkDist = this.options.linkDistance;
    const linkStrength = this.options.linkStrength;

    for (let i = 0; i < count; i++) {
      const a = this.allNodes[i];
      visibleSet.add(a);

      // Força central suave (nós isolados ficam levemente mais livres na periferia)
      const pullFactor = a.degree === 0 ? centerPull * 0.55 : centerPull;
      a.vx += -a.x * pullFactor;
      a.vy += -a.y * pullFactor;

      const radA = a.baseRadius * this.options.nodeScale;

      for (let j = i + 1; j < count; j++) {
        const b = this.allNodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (Math.random() - 0.5) * 2;
          dy = (Math.random() - 0.5) * 2;
          distSq = dx * dx + dy * dy;
        }
        const dist = Math.sqrt(distSq);

        // Hubs com muitas conexões criam espaço extra ao redor para não emaranhar
        const hubWeight =
          1 + Math.min(2.2, (a.degree + b.degree) * 0.11);
        let force = (baseRepulsion * hubWeight) / (distSq + 260);

        // Separação anticolisão para impedir nós sobrepostos
        const minSep = radA + b.baseRadius * this.options.nodeScale + 18;
        if (dist < minSep) {
          force += (minSep - dist) * 0.18;
        }

        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;

        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }
    }

    // Molas adaptativas: conexões com hubs ganham folga extra para reduzir cruzamentos
    for (const edge of this.edges) {
      if (!visibleSet.has(edge.source) || !visibleSet.has(edge.target)) continue;
      const dx = edge.target.x - edge.source.x;
      const dy = edge.target.y - edge.source.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const idealDist =
        baseLinkDist +
        Math.min(85, (edge.source.degree + edge.target.degree) * 2.4);
      const displacement = dist - idealDist;
      const force = displacement * linkStrength;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      edge.source.vx += fx;
      edge.source.vy += fy;
      edge.target.vx -= fx;
      edge.target.vy -= fy;
    }

    const damping = 0.8;
    const maxSpeed = 14;
    for (let i = 0; i < count; i++) {
      const n = this.allNodes[i];
      if (n === this.draggedNode) continue;
      n.vx *= damping;
      n.vy *= damping;
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > maxSpeed) {
        n.vx = (n.vx / speed) * maxSpeed;
        n.vy = (n.vy / speed) * maxSpeed;
      }
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  private hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '').trim();
    const num = Number.parseInt(clean.slice(0, 6), 16);
    if (Number.isNaN(num)) return `rgba(77, 163, 255, ${alpha.toFixed(3)})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
  }

  private drawCenterBlueLight(ctx: CanvasRenderingContext2D): void {
    if (this.options.centerGlow <= 0.01) return;
    const origin = this.worldToScreen(0, 0);
    const glowRadius = Math.max(110, 320 * Math.pow(this.zoom, 0.6));
    const intensity = this.options.centerGlow;
    const accentHex = this.palette.accent;

    const grad = ctx.createRadialGradient(
      origin.x,
      origin.y,
      0,
      origin.x,
      origin.y,
      glowRadius
    );
    grad.addColorStop(0, this.hexToRgba(accentHex, 0.28 * intensity));
    grad.addColorStop(0.35, this.hexToRgba(accentHex, 0.12 * intensity));
    grad.addColorStop(0.7, this.hexToRgba(accentHex, 0.035 * intensity));
    grad.addColorStop(1, this.hexToRgba(accentHex, 0));

    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, glowRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private draw(): void {
    const rect = this.canvas.getBoundingClientRect();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, rect.width, rect.height);

    this.drawCenterBlueLight(ctx);

    const now = performance.now();
    const visibleSet = new Set<SimNode2D>();
    for (let i = 0; i < this.visibleCount; i++) {
      visibleSet.add(this.allNodes[i]);
    }

    const focusNode = this.draggedNode ?? this.hoveredNode;
    const focusNeighbors = focusNode ? this.neighbors.get(focusNode) : null;

    // 1. Desenha conexões com curvas suaves (reduz poluição visual e separa setas bidirecionais)
    const baseLineW = Math.max(
      0.6,
      this.options.edgeWidth * Math.pow(this.zoom, 0.35)
    );

    for (const edge of this.edges) {
      if (!visibleSet.has(edge.source) || !visibleSet.has(edge.target)) continue;
      const a = this.worldToScreen(edge.source.x, edge.source.y);
      const b = this.worldToScreen(edge.target.x, edge.target.y);
      const isHighlighted =
        focusNode !== null &&
        (focusNode === edge.source || focusNode === edge.target);

      const age = Math.min(
        (now - edge.source.bornAt) / 240,
        (now - edge.target.bornAt) / 240,
        1
      );

      let alpha = Math.max(0.06, age) * this.options.edgeOpacity;
      if (focusNode) {
        alpha = isHighlighted
          ? Math.max(0.78, Math.min(1, this.options.edgeOpacity + 0.45))
          : Math.max(0.04, this.options.edgeOpacity * 0.16);
      }

      const strokeCol = isHighlighted
        ? this.palette.accent
        : this.palette.graphEdge;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 2) continue;

      let useStraightLine = false;
      let cpx = 0;
      let cpy = 0;

      if (this.layoutMode === 'radial') {
        const isCenterEdge =
          edge.source.isCenterHub || edge.target.isCenterHub;
        let angleDiff = Math.abs(
          edge.source.radialAngle - edge.target.radialAngle
        );
        if (angleDiff > Math.PI) angleDiff = Math.PI * 2 - angleDiff;
        const angleDeg = (angleDiff * 180) / Math.PI;

        if (isCenterEdge || angleDeg > 60) {
          useStraightLine = true;
        } else {
          // Arco curvado para fora do círculo entre nós próximos (<= 60°)
          const midX = (a.x + b.x) * 0.5;
          const midY = (a.y + b.y) * 0.5;
          const origin = this.worldToScreen(0, 0);
          const ox = midX - origin.x;
          const oy = midY - origin.y;
          const oLen = Math.hypot(ox, oy);
          const rx = oLen > 1 ? ox / oLen : -dy / len;
          const ry = oLen > 1 ? oy / oLen : dx / len;
          const arcLift = Math.max(20, len * 0.44);
          cpx = midX + rx * arcLift;
          cpy = midY + ry * arcLift;
        }
      } else {
        // Curvatura orgânica suave (maior se for bidirecional para não sobrepor as 2 linhas)
        const curveOffset = edge.isBidirectional
          ? Math.min(26, len * 0.12)
          : Math.min(12, len * 0.045);
        const nx = -dy / len;
        const ny = dx / len;
        cpx = (a.x + b.x) * 0.5 + nx * curveOffset;
        cpy = (a.y + b.y) * 0.5 + ny * curveOffset;
      }

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isHighlighted ? baseLineW * 1.45 : baseLineW;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      if (useStraightLine) {
        ctx.lineTo(b.x, b.y);
      } else {
        ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
      }
      ctx.stroke();

      // Seta didática acompanhando a tangente final da linha ou curva
      if (this.options.showArrows) {
        const targetBirth = Math.min(
          1,
          Math.max(0, (now - edge.target.bornAt) / 360)
        );
        const targetEased = 1 - Math.pow(1 - targetBirth, 3);
        const targetR = this.getNodeVisualRadius(edge.target, targetEased);

        const tdx = useStraightLine ? b.x - a.x : b.x - cpx;
        const tdy = useStraightLine ? b.y - a.y : b.y - cpy;
        const tLen = Math.hypot(tdx, tdy);

        if (len > targetR + 8 && tLen > 1) {
          const ux = tdx / tLen;
          const uy = tdy / tLen;
          const tipX = b.x - ux * (targetR + 2.5);
          const tipY = b.y - uy * (targetR + 2.5);
          const arrowLen = Math.max(
            5.5,
            Math.min(
              12,
              (5.8 + this.options.edgeWidth * 1.35) * Math.pow(this.zoom, 0.35)
            )
          );
          const arrowHalfW = arrowLen * 0.42;
          const baseX = tipX - ux * arrowLen;
          const baseY = tipY - uy * arrowLen;
          const perpX = -uy * arrowHalfW;
          const perpY = ux * arrowHalfW;

          ctx.fillStyle = strokeCol;
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(baseX + perpX, baseY + perpY);
          ctx.lineTo(baseX - perpX, baseY - perpY);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // 2. Desenha nós (com halo sutil nos hubs e foco spotlight ao passar o mouse)
    const zoomMinToShow = 1.9 - (this.options.labelThreshold / 100) * 1.55;
    const cursorProximityRadius = 60 + this.options.labelThreshold * 2.2;
    const effectiveNodeColor =
      this.options.nodeColor || this.palette.graphNode;

    ctx.font = '500 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let i = 0; i < this.visibleCount; i++) {
      const n = this.allNodes[i];
      const pos = this.worldToScreen(n.x, n.y);
      const birthT = Math.min(1, Math.max(0, (now - n.bornAt) / 360));
      const eased = 1 - Math.pow(1 - birthT, 3);
      const r = this.getNodeVisualRadius(n, eased);

      const isActive = n === focusNode;
      const isSpotlighted =
        this.highlightedNode === n && now < this.highlightUntil;
      const isNeighbor = Boolean(focusNeighbors?.has(n));
      const isDimmed = Boolean(focusNode && !isActive && !isNeighbor);
      const nodeAlpha = eased * (isDimmed ? 0.18 : 1);

      if (isSpotlighted) {
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.01);
        ctx.globalAlpha = 0.65;
        ctx.strokeStyle = this.palette.accent;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + 6 + pulse * 8, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (birthT < 1) {
        ctx.globalAlpha = (1 - birthT) * 0.52;
        ctx.strokeStyle = this.palette.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + birthT * 16, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Halo suave em hubs e nós em foco
      if ((isActive || n.degree >= 4) && !isDimmed) {
        ctx.globalAlpha = isActive ? 0.28 : 0.12;
        ctx.fillStyle = isActive ? this.palette.accent : effectiveNodeColor;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r * (isActive ? 2.0 : 1.65), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = nodeAlpha;
      const strokeOrFillCol =
        isActive || isNeighbor
          ? this.palette.graphNodeActive
          : effectiveNodeColor;

      if (n.isCanvas) {
        // Nó de Canvas: círculo oco (anel) do mesmo tamanho dos outros nós
        ctx.fillStyle = this.palette.bgBase;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = isActive
          ? this.palette.textPrimary
          : strokeOrFillCol;
        ctx.lineWidth = Math.max(2, r * 0.32);
        ctx.stroke();
      } else {
        ctx.fillStyle = strokeOrFillCol;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
        ctx.fill();

        if (isActive) {
          ctx.strokeStyle = this.palette.textPrimary;
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }

      let showLabel = false;
      let proximityFactor = 1;
      if (this.options.labelMode === 'always') {
        showLabel = true;
      } else if (this.options.labelMode === 'proximity') {
        if (isActive || isNeighbor || isSpotlighted || this.zoom >= zoomMinToShow) {
          showLabel = true;
        } else if (this.hasMouse) {
          const distCursor = Math.hypot(
            n.x - this.mouseWorldX,
            n.y - this.mouseWorldY
          );
          if (distCursor * this.zoom <= cursorProximityRadius) {
            showLabel = true;
            proximityFactor = Math.max(
              0.25,
              1 - (distCursor * this.zoom) / cursorProximityRadius
            );
          }
        }
      }

      if (showLabel && birthT > 0.35) {
        const finalLabelAlpha =
          eased *
          proximityFactor *
          (isActive || isNeighbor
            ? 1
            : isDimmed
              ? 0.14
              : this.options.labelOpacity);

        ctx.globalAlpha = finalLabelAlpha;
        // Sombra suave sob o nome para leitura nítida sobre qualquer linha
        ctx.lineWidth = 3;
        ctx.strokeStyle = this.palette.bgBase;
        ctx.strokeText(n.label, pos.x, pos.y + r + 5);
        ctx.fillStyle =
          isActive || isNeighbor
            ? this.palette.textPrimary
            : this.palette.textSecondary;
        ctx.fillText(n.label, pos.x, pos.y + r + 5);
      }
    }

    ctx.globalAlpha = 1;
  }

  private loop = (): void => {
    if (this.disposed) return;
    if (this.focusTargetCam) {
      const t = this.focusTargetCam;
      this.camX += (t.x - this.camX) * 0.14;
      this.camY += (t.y - this.camY) * 0.14;
      this.zoom += (t.zoom - this.zoom) * 0.14;
      if (
        Math.hypot(t.x - this.camX, t.y - this.camY) < 0.8 &&
        Math.abs(t.zoom - this.zoom) < 0.01
      ) {
        this.camX = t.x;
        this.camY = t.y;
        this.zoom = t.zoom;
        this.focusTargetCam = null;
      }
    }
    this.stepPhysics();
    this.draw();
    this.rafId = requestAnimationFrame(this.loop);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    if (this.revealTimer !== null) {
      window.clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    this.resizeObserver.disconnect();
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.canvas.remove();
  }
}
