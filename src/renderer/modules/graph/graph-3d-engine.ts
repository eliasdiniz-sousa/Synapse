import * as THREE from 'three';
import type { GraphData, ThemePalette } from '../../../shared/types';
import type {
  GraphRuntimeOptions,
  SavedGraphCamera,
  SavedGraphPositions,
} from './graph-2d-engine';

interface SimNode3D {
  id: string;
  label: string;
  path: string;
  degree: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  baseRadius: number;
  bornAt: number;
  mesh: THREE.Mesh;
  labelEl: HTMLDivElement;
}

interface SimEdge3D {
  source: SimNode3D;
  target: SimNode3D;
}

function createCenterGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  grad.addColorStop(0.26, 'rgba(255, 255, 255, 0.45)');
  grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.12)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Motor de Grafo 3D em Three.js:
 * - Pontos surgem 1 por 1 com 0.1s entre eles
 * - Tamanho dos nós cresce conforme a quantidade de conexões
 * - Luz azul atmosférica no centro da visualização
 * - Setas 3D opcionais (InstancedMesh) na ponta de cada ligação
 * - Botão direito gira câmera FPS, WASD voa, botão esquerdo arrasta/abre nó
 * - Scroll dá zoom olhando e avançando na direção exata do cursor do mouse
 */
export class Graph3DEngine {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private labelsLayer: HTMLDivElement;

  private allNodes: SimNode3D[] = [];
  private edges: SimEdge3D[] = [];
  private neighbors = new Map<SimNode3D, Set<SimNode3D>>();
  private visibleCount = 0;

  private lineGeometry: THREE.BufferGeometry;
  private lineMaterial: THREE.LineBasicMaterial;
  private lineSegments: THREE.LineSegments;

  // Setas 3D via InstancedMesh (alta performance)
  private arrowGeom: THREE.ConeGeometry;
  private arrowMat: THREE.MeshBasicMaterial;
  private arrowInstanced: THREE.InstancedMesh | null = null;

  // Luz azul central
  private centerPointLight: THREE.PointLight;
  private centerGlowSprite: THREE.Sprite;
  private centerGlowMat: THREE.SpriteMaterial;
  private centerGlowTex: THREE.CanvasTexture;

  // Estado de câmera FPS livre
  private yaw = 0;
  private pitch = -0.18;
  private keysPressed = new Set<string>();
  private isRotating = false;
  private draggedNode: SimNode3D | null = null;
  private dragPlane = new THREE.Plane();
  private hoveredNode: SimNode3D | null = null;

  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();

  private rafId = 0;
  private revealTimer: number | null = null;
  private lastFrameTime = performance.now();
  private disposed = false;

  private palette: ThemePalette;
  private options: GraphRuntimeOptions;
  private moveSpeed: number;
  private mouseSensitivity: number;
  private resizeObserver: ResizeObserver;

  private nodeGeom = new THREE.SphereGeometry(1, 20, 16);
  private canvasNodeGeom = new THREE.TorusGeometry(0.92, 0.24, 14, 28);
  private defaultMat: THREE.MeshStandardMaterial;
  private activeMat: THREE.MeshStandardMaterial;

  // Objetos reutilizáveis para atualização de matrizes das setas 3D sem alocação por frame
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

  constructor(
    private readonly host: HTMLElement,
    data: GraphData,
    palette: ThemePalette,
    options: GraphRuntimeOptions,
    controlsCfg: { moveSpeed: number; mouseSensitivity: number },
    private readonly callbacks: {
      onOpenNode: (filePath: string) => void;
      onProgress: (revealed: number, total: number, edgesCount: number) => void;
    },
    initState?: {
      animate: boolean;
      savedPositions?: SavedGraphPositions;
      savedCamera?: SavedGraphCamera;
    }
  ) {
    this.palette = palette;
    this.options = { ...options };
    this.moveSpeed = controlsCfg.moveSpeed;
    this.mouseSensitivity = controlsCfg.mouseSensitivity;

    this.host.innerHTML = '';

    this.scene = new THREE.Scene();

    const rect = this.host.getBoundingClientRect();
    this.camera = new THREE.PerspectiveCamera(
      58,
      Math.max(1, rect.width) / Math.max(1, rect.height),
      1,
      4800
    );
    if (initState?.savedCamera) {
      this.yaw = initState.savedCamera.yaw;
      this.pitch = initState.savedCamera.pitch;
      this.applyCameraRotation();

      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      const viewH = Math.max(200, rect.height || 700);
      const focusDist = Math.max(
        60,
        Math.min(
          2600,
          viewH / (2 * Math.max(0.08, initState.savedCamera.zoom) * tanHalfFov)
        )
      );
      const forward = new THREE.Vector3();
      this.camera.getWorldDirection(forward);
      const target = new THREE.Vector3(
        initState.savedCamera.targetX,
        -initState.savedCamera.targetY,
        initState.savedCamera.targetZ
      );
      this.camera.position.copy(target).addScaledVector(forward, -focusDist);
    } else {
      this.camera.position.set(0, 75, 360);
      this.applyCameraRotation();
    }

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height));
    this.host.appendChild(this.renderer.domElement);

    this.labelsLayer = document.createElement('div');
    this.labelsLayer.className = 'graph-labels-overlay';
    this.host.appendChild(this.labelsLayer);

    // Iluminação + luz azul atmosférica no centro (0, 0, 0)
    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.92);
    keyLight.position.set(160, 240, 220);
    const rimLight = new THREE.DirectionalLight(palette.accent, 0.55);
    rimLight.position.set(-200, -140, -180);

    this.centerPointLight = new THREE.PointLight(
      new THREE.Color(palette.accent),
      3.4 * this.options.centerGlow,
      780,
      1.35
    );
    this.centerPointLight.position.set(0, 0, 0);

    this.centerGlowTex = createCenterGlowTexture();
    this.centerGlowMat = new THREE.SpriteMaterial({
      map: this.centerGlowTex,
      color: new THREE.Color(palette.accent),
      transparent: true,
      opacity: 0.65 * this.options.centerGlow,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.centerGlowSprite = new THREE.Sprite(this.centerGlowMat);
    this.centerGlowSprite.position.set(0, 0, 0);
    this.centerGlowSprite.scale.set(270, 270, 1);

    this.scene.add(
      ambient,
      keyLight,
      rimLight,
      this.centerPointLight,
      this.centerGlowSprite
    );

    const effectiveNodeColor = this.options.nodeColor || palette.graphNode;
    this.defaultMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(effectiveNodeColor),
      roughness: 0.32,
      metalness: 0.15,
      emissive: new THREE.Color(effectiveNodeColor),
      emissiveIntensity: 0.28,
    });
    this.activeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(palette.graphNodeActive),
      roughness: 0.2,
      metalness: 0.1,
      emissive: new THREE.Color(palette.accent),
      emissiveIntensity: 0.65,
    });

    this.lineGeometry = new THREE.BufferGeometry();
    this.lineMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(palette.graphEdge),
      transparent: true,
      opacity: this.options.edgeOpacity,
    });
    this.lineSegments = new THREE.LineSegments(
      this.lineGeometry,
      this.lineMaterial
    );
    this.lineSegments.frustumCulled = false;
    this.scene.add(this.lineSegments);

    this.arrowGeom = new THREE.ConeGeometry(1, 2.7, 8);
    this.arrowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(palette.accent),
      transparent: true,
      opacity: Math.min(1, this.options.edgeOpacity + 0.18),
    });

    this.buildSimulationData(data, initState?.savedPositions);
    this.bindEvents();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);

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
      map.set(n.id, { x: n.pos.x, y: -n.pos.y, z: n.pos.z });
    }
    return map;
  }

  public focusNode(filePath: string): boolean {
    const node = this.allNodes.find((n) => n.path === filePath);
    if (!node) return false;
    if (this.visibleCount < this.allNodes.length) {
      this.revealAllImmediately();
    }

    const dir = new THREE.Vector3()
      .subVectors(this.camera.position, node.pos);
    if (dir.lengthSq() < 1) {
      dir.set(0, 0.3, 1);
    }
    dir.normalize();

    const dist = 105;
    this.camera.position.copy(node.pos).addScaledVector(dir, dist);
    this.camera.lookAt(node.pos);

    const lookDir = new THREE.Vector3()
      .subVectors(node.pos, this.camera.position)
      .normalize();
    this.pitch = Math.asin(Math.max(-0.98, Math.min(0.98, lookDir.y)));
    this.yaw = Math.atan2(-lookDir.x, -lookDir.z);
    this.hoveredNode = node;
    return true;
  }

  public exportCamera(): SavedGraphCamera {
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const distAlongRay = -this.camera.position.dot(forward);
    const focusDist = Math.max(
      70,
      Math.min(
        2200,
        distAlongRay > 40 ? distAlongRay : this.camera.position.length() || 360
      )
    );
    const target = this.camera.position.clone().addScaledVector(forward, focusDist);
    const rect = this.renderer.domElement.getBoundingClientRect();
    const viewH = Math.max(200, rect.height || 700);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const zoom = Math.max(
      0.12,
      Math.min(8.5, viewH / (2 * focusDist * tanHalfFov))
    );

    return {
      targetX: target.x,
      targetY: -target.y,
      targetZ: target.z,
      zoom,
      yaw: this.yaw,
      pitch: this.pitch,
    };
  }

  private buildSimulationData(
    data: GraphData,
    savedPositions?: SavedGraphPositions
  ): void {
    const byId = new Map<string, SimNode3D>();
    const total = Math.max(1, data.nodes.length);

    this.allNodes = data.nodes.map((n, idx) => {
      const saved = savedPositions?.get(n.id);
      const phi = Math.acos(1 - (2 * (idx + 0.5)) / total);
      const theta = Math.PI * (1 + Math.sqrt(5)) * idx;
      const spread = 85 + Math.cbrt(total) * 28;
      const x = saved ? saved.x : spread * Math.sin(phi) * Math.cos(theta);
      const y = saved ? -saved.y : spread * Math.cos(phi);
      const z =
        saved && saved.z !== undefined
          ? saved.z
          : saved
            ? ((idx % 7) - 3) * 18
            : spread * Math.sin(phi) * Math.sin(theta);

      // Quanto mais conexões um nó tiver, maior o raio base dele
      const baseRadius = 3.8 + Math.min(16, Math.pow(n.degree, 0.72) * 2.8);
      const mesh = new THREE.Mesh(
        n.kind === 'canvas' ? this.canvasNodeGeom : this.nodeGeom,
        this.defaultMat
      );
      mesh.position.set(x, y, z);
      mesh.scale.setScalar(0.001);
      mesh.visible = false;
      this.scene.add(mesh);

      const labelEl = document.createElement('div');
      labelEl.className = 'graph-3d-label';
      labelEl.textContent = n.label;
      labelEl.style.display = 'none';
      this.labelsLayer.appendChild(labelEl);

      const simNode: SimNode3D = {
        id: n.id,
        label: n.label,
        path: n.path,
        degree: n.degree,
        pos: new THREE.Vector3(x, y, z),
        vel: new THREE.Vector3(),
        baseRadius,
        bornAt: 0,
        mesh,
        labelEl,
      };
      mesh.userData.simNode = simNode;
      byId.set(n.id, simNode);
      this.neighbors.set(simNode, new Set());
      return simNode;
    });

    this.edges = [];
    for (const e of data.edges) {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      if (s && t) {
        this.edges.push({ source: s, target: t });
        this.neighbors.get(s)?.add(t);
        this.neighbors.get(t)?.add(s);
      }
    }

    const posArray = new Float32Array(Math.max(1, this.edges.length) * 6);
    this.lineGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(posArray, 3)
    );

    if (this.edges.length > 0) {
      this.arrowInstanced = new THREE.InstancedMesh(
        this.arrowGeom,
        this.arrowMat,
        this.edges.length
      );
      this.arrowInstanced.frustumCulled = false;
      this.arrowInstanced.count = 0;
      this.scene.add(this.arrowInstanced);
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
      n.mesh.visible = true;
      n.mesh.scale.setScalar(Math.max(0.01, n.baseRadius * this.options.nodeScale));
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

    const oldVisibleById = new Map<string, { vel: THREE.Vector3; bornAt: number }>();
    for (let i = 0; i < Math.min(this.visibleCount, this.allNodes.length); i++) {
      const n = this.allNodes[i];
      oldVisibleById.set(n.id, { vel: n.vel.clone(), bornAt: n.bornAt });
    }

    const savedPositions = this.exportPositions();

    for (const n of this.allNodes) {
      this.scene.remove(n.mesh);
      n.labelEl.remove();
    }
    if (this.arrowInstanced) {
      this.scene.remove(this.arrowInstanced);
      this.arrowInstanced.dispose();
      this.arrowInstanced = null;
    }
    this.neighbors.clear();
    this.hoveredNode = null;
    this.draggedNode = null;

    this.buildSimulationData(data, savedPositions);

    const existingNodes: SimNode3D[] = [];
    const newNodes: SimNode3D[] = [];
    for (const n of this.allNodes) {
      const prev = oldVisibleById.get(n.id);
      if (prev) {
        n.vel.copy(prev.vel);
        n.bornAt = prev.bornAt;
        n.mesh.visible = true;
        n.mesh.scale.setScalar(Math.max(0.01, n.baseRadius * this.options.nodeScale));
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
      if (this.visibleCount > 0) {
        const visibleSet = new Set(this.allNodes.slice(0, this.visibleCount));
        const visNeighbors = Array.from(this.neighbors.get(node) ?? []).filter((nb) =>
          visibleSet.has(nb)
        );
        if (visNeighbors.length > 0) {
          const avg = new THREE.Vector3();
          for (const nb of visNeighbors) avg.add(nb.pos);
          avg.divideScalar(visNeighbors.length);
          const phi = Math.acos(1 - (2 * ((this.visibleCount % 12) + 0.5)) / 12);
          const theta = this.visibleCount * 2.3999632;
          const r = Math.max(60, this.options.linkDistance * 0.72);
          node.pos.set(
            avg.x + r * Math.sin(phi) * Math.cos(theta),
            avg.y + r * Math.cos(phi),
            avg.z + r * Math.sin(phi) * Math.sin(theta)
          );
          node.vel.set(0, 0, 0);
        }
      }
      node.bornAt = performance.now();
      node.mesh.visible = true;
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

    for (const n of this.allNodes) {
      n.mesh.visible = false;
      n.mesh.scale.setScalar(0.001);
      n.labelEl.style.display = 'none';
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
      if (this.visibleCount > 0) {
        const visibleSet = new Set(this.allNodes.slice(0, this.visibleCount));
        const visNeighbors = Array.from(this.neighbors.get(node) ?? []).filter((nb) =>
          visibleSet.has(nb)
        );
        if (visNeighbors.length > 0) {
          const avg = new THREE.Vector3();
          for (const nb of visNeighbors) avg.add(nb.pos);
          avg.divideScalar(visNeighbors.length);
          const phi = Math.acos(1 - (2 * ((this.visibleCount % 12) + 0.5)) / 12);
          const theta = this.visibleCount * 2.3999632;
          const r = Math.max(60, this.options.linkDistance * 0.72);
          node.pos.set(
            avg.x + r * Math.sin(phi) * Math.cos(theta),
            avg.y + r * Math.cos(phi),
            avg.z + r * Math.sin(phi) * Math.sin(theta)
          );
          node.vel.set(0, 0, 0);
        }
      }
      node.bornAt = performance.now();
      node.mesh.visible = true;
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
    const effectiveNodeColor = this.options.nodeColor || this.palette.graphNode;
    this.defaultMat.color.set(effectiveNodeColor);
    this.defaultMat.emissive.set(effectiveNodeColor);
    this.lineMaterial.opacity = this.options.edgeOpacity;
    this.arrowMat.opacity = Math.min(1, this.options.edgeOpacity + 0.2);
    this.centerPointLight.intensity = 3.4 * this.options.centerGlow;
    this.centerGlowMat.opacity = 0.72 * this.options.centerGlow;
    this.centerGlowSprite.visible = this.options.centerGlow > 0.01;
  }

  public updatePalette(palette: ThemePalette): void {
    this.palette = palette;
    const effectiveNodeColor = this.options.nodeColor || palette.graphNode;
    this.defaultMat.color.set(effectiveNodeColor);
    this.defaultMat.emissive.set(effectiveNodeColor);
    this.activeMat.color.set(palette.graphNodeActive);
    this.activeMat.emissive.set(palette.accent);
    this.lineMaterial.color.set(palette.graphEdge);
    this.arrowMat.color.set(palette.accent);
    this.centerPointLight.color.set(palette.accent);
    this.centerGlowMat.color.set(palette.accent);
  }

  private applyCameraRotation(): void {
    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
  }

  private updatePointerNdc(ev: MouseEvent | WheelEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNdc.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  }

  private pickNodeFromPointer(): SimNode3D | null {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const meshes: THREE.Object3D[] = [];
    for (let i = 0; i < this.visibleCount; i++) {
      meshes.push(this.allNodes[i].mesh);
    }
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length === 0) return null;
    return (hits[0].object.userData.simNode as SimNode3D) ?? null;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('contextmenu', (ev) => ev.preventDefault());

    dom.addEventListener('mousedown', (ev) => {
      this.updatePointerNdc(ev);
      this.pointerDownX = ev.clientX;
      this.pointerDownY = ev.clientY;
      this.lastPointerX = ev.clientX;
      this.lastPointerY = ev.clientY;

      if (ev.button === 2) {
        this.isRotating = true;
        dom.style.cursor = 'move';
        return;
      }

      if (ev.button === 0) {
        const hit = this.pickNodeFromPointer();
        if (hit) {
          this.draggedNode = hit;
          const camDir = new THREE.Vector3();
          this.camera.getWorldDirection(camDir);
          this.dragPlane.setFromNormalAndCoplanarPoint(camDir, hit.pos);
          dom.style.cursor = 'grabbing';
        }
      }
    });

    dom.addEventListener(
      'wheel',
      (ev) => {
        if (ev.ctrlKey) return; // Deixa Ctrl+Scroll livre para o zoom do app
        ev.preventDefault();
        this.updatePointerNdc(ev);
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);

        const rayDir = this.raycaster.ray.direction.clone().normalize();
        const zoomingIn = ev.deltaY < 0;

        const hitNode = this.pickNodeFromPointer();
        const refDist = hitNode
          ? this.camera.position.distanceTo(hitNode.pos)
          : Math.max(80, this.camera.position.length() * 0.65);

        const step = Math.max(14, Math.min(95, refDist * 0.17));
        const delta = zoomingIn ? step : -step;

        this.camera.position.addScaledVector(rayDir, delta);

        if (zoomingIn) {
          const targetYaw = Math.atan2(-rayDir.x, -rayDir.z);
          const targetPitch = Math.asin(Math.max(-0.98, Math.min(0.98, rayDir.y)));

          let yawDiff = targetYaw - this.yaw;
          while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
          while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

          const steerFactor = 0.16;
          this.yaw += yawDiff * steerFactor;
          this.pitch = Math.max(
            -1.45,
            Math.min(1.45, this.pitch + (targetPitch - this.pitch) * steerFactor)
          );
          this.applyCameraRotation();
        }
      },
      { passive: false }
    );

    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private onMouseMove = (ev: MouseEvent): void => {
    const dom = this.renderer.domElement;

    if (this.isRotating) {
      const dx = ev.clientX - this.lastPointerX;
      const dy = ev.clientY - this.lastPointerY;
      this.lastPointerX = ev.clientX;
      this.lastPointerY = ev.clientY;

      const sens = 0.0042 * this.mouseSensitivity;
      this.yaw -= dx * sens;
      this.pitch = Math.max(-1.46, Math.min(1.46, this.pitch - dy * sens));
      this.applyCameraRotation();
      return;
    }

    this.updatePointerNdc(ev);

    if (this.draggedNode) {
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const intersectPoint = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.dragPlane, intersectPoint)) {
        this.draggedNode.pos.copy(intersectPoint);
        this.draggedNode.vel.set(0, 0, 0);
      }
      return;
    }

    const rect = dom.getBoundingClientRect();
    const inside =
      ev.clientX >= rect.left &&
      ev.clientX <= rect.right &&
      ev.clientY >= rect.top &&
      ev.clientY <= rect.bottom;
    if (inside) {
      const hit = this.pickNodeFromPointer();
      if (this.hoveredNode && this.hoveredNode !== hit) {
        this.hoveredNode.mesh.material = this.defaultMat;
      }
      this.hoveredNode = hit;
      if (hit) {
        hit.mesh.material = this.activeMat;
        dom.style.cursor = 'pointer';
      } else {
        dom.style.cursor = 'default';
      }
    }
  };

  private onMouseUp = (ev: MouseEvent): void => {
    if (this.draggedNode) {
      const dist = Math.hypot(
        ev.clientX - this.pointerDownX,
        ev.clientY - this.pointerDownY
      );
      if (dist < 5) {
        this.callbacks.onOpenNode(this.draggedNode.path);
      }
      this.draggedNode = null;
    }
    this.isRotating = false;
    this.renderer.domElement.style.cursor = this.hoveredNode ? 'pointer' : 'default';
  };

  private onKeyDown = (ev: KeyboardEvent): void => {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = ev.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'q', 'e', ' ', 'shift'].includes(key)) {
      this.keysPressed.add(key);
    }
  };

  private onKeyUp = (ev: KeyboardEvent): void => {
    this.keysPressed.delete(ev.key.toLowerCase());
  };

  private updateCameraWasd(dtSec: number): void {
    if (this.keysPressed.size === 0) return;

    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward).normalize();
    const right = new THREE.Vector3()
      .crossVectors(forward, new THREE.Vector3(0, 1, 0))
      .normalize();
    const up = new THREE.Vector3(0, 1, 0);

    const speed = this.moveSpeed * dtSec;
    if (this.keysPressed.has('w')) this.camera.position.addScaledVector(forward, speed);
    if (this.keysPressed.has('s')) this.camera.position.addScaledVector(forward, -speed);
    if (this.keysPressed.has('d')) this.camera.position.addScaledVector(right, speed);
    if (this.keysPressed.has('a')) this.camera.position.addScaledVector(right, -speed);
    if (this.keysPressed.has(' ') || this.keysPressed.has('e')) {
      this.camera.position.addScaledVector(up, speed);
    }
    if (this.keysPressed.has('shift') || this.keysPressed.has('q')) {
      this.camera.position.addScaledVector(up, -speed);
    }
  }

  private stepPhysics(): void {
    const count = this.visibleCount;
    if (count === 0) return;

    const visibleSet = new Set<SimNode3D>();
    const repulsion = this.options.repulsion * 1.25;
    const centerPull = this.options.centerForce;
    const baseLinkDist = this.options.linkDistance;
    const linkStrength = this.options.linkStrength;

    for (let i = 0; i < count; i++) {
      const a = this.allNodes[i];
      visibleSet.add(a);

      const pull = a.degree === 0 ? centerPull * 0.55 : centerPull;
      a.vel.x += -a.pos.x * pull;
      a.vel.y += -a.pos.y * pull;
      a.vel.z += -a.pos.z * pull;

      const radA = a.baseRadius * this.options.nodeScale;

      for (let j = i + 1; j < count; j++) {
        const b = this.allNodes[j];
        let dx = a.pos.x - b.pos.x;
        let dy = a.pos.y - b.pos.y;
        let dz = a.pos.z - b.pos.z;
        let distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < 1) {
          dx = (Math.random() - 0.5) * 2;
          dy = (Math.random() - 0.5) * 2;
          dz = (Math.random() - 0.5) * 2;
          distSq = dx * dx + dy * dy + dz * dz;
        }
        const dist = Math.sqrt(distSq);
        const hubWeight = 1 + Math.min(2.2, (a.degree + b.degree) * 0.11);
        let force = (repulsion * hubWeight) / (distSq + 360);

        const minSep = radA + b.baseRadius * this.options.nodeScale + 18;
        if (dist < minSep) {
          force += (minSep - dist) * 0.15;
        }

        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        const fz = (dz / dist) * force;

        a.vel.x += fx;
        a.vel.y += fy;
        a.vel.z += fz;
        b.vel.x -= fx;
        b.vel.y -= fy;
        b.vel.z -= fz;
      }
    }

    for (const edge of this.edges) {
      if (!visibleSet.has(edge.source) || !visibleSet.has(edge.target)) continue;
      const dx = edge.target.pos.x - edge.source.pos.x;
      const dy = edge.target.pos.y - edge.source.pos.y;
      const dz = edge.target.pos.z - edge.source.pos.z;
      const dist = Math.max(1, Math.hypot(dx, dy, dz));
      const idealDist =
        baseLinkDist +
        Math.min(85, (edge.source.degree + edge.target.degree) * 2.4);
      const force = (dist - idealDist) * linkStrength;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = (dz / dist) * force;

      edge.source.vel.x += fx;
      edge.source.vel.y += fy;
      edge.source.vel.z += fz;
      edge.target.vel.x -= fx;
      edge.target.vel.y -= fy;
      edge.target.vel.z -= fz;
    }

    const damping = 0.84;
    const now = performance.now();

    for (let i = 0; i < count; i++) {
      const n = this.allNodes[i];
      if (n !== this.draggedNode) {
        n.vel.multiplyScalar(damping);
        n.pos.add(n.vel);
      }
      n.mesh.position.copy(n.pos);

      const birthT = Math.min(1, Math.max(0, (now - n.bornAt) / 360));
      const eased = 1 - Math.pow(1 - birthT, 3);
      n.mesh.scale.setScalar(
        Math.max(0.01, n.baseRadius * this.options.nodeScale * eased)
      );
    }

    // Atualiza linhas e setas 3D
    const attr = this.lineGeometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    let drawCount = 0;
    let arrowIdx = 0;
    const arrowScale = Math.max(1.5, 2.2 * Math.sqrt(this.options.nodeScale));

    for (const edge of this.edges) {
      if (!visibleSet.has(edge.source) || !visibleSet.has(edge.target)) continue;
      arr[drawCount * 3] = edge.source.pos.x;
      arr[drawCount * 3 + 1] = edge.source.pos.y;
      arr[drawCount * 3 + 2] = edge.source.pos.z;
      arr[(drawCount + 1) * 3] = edge.target.pos.x;
      arr[(drawCount + 1) * 3 + 1] = edge.target.pos.y;
      arr[(drawCount + 1) * 3 + 2] = edge.target.pos.z;
      drawCount += 2;

      if (this.options.showArrows && this.arrowInstanced) {
        this.tmpDir.subVectors(edge.target.pos, edge.source.pos);
        const len = this.tmpDir.length();
        const targetR = edge.target.baseRadius * this.options.nodeScale;
        if (len > targetR + arrowScale * 2) {
          this.tmpDir.divideScalar(len);
          this.tmpPos
            .copy(edge.target.pos)
            .addScaledVector(this.tmpDir, -(targetR + arrowScale * 1.45));
          this.tmpQuat.setFromUnitVectors(this.upAxis, this.tmpDir);
          this.tmpScale.set(arrowScale, arrowScale, arrowScale);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          this.arrowInstanced.setMatrixAt(arrowIdx, this.tmpMat);
          arrowIdx += 1;
        }
      }
    }

    this.lineGeometry.setDrawRange(0, drawCount);
    attr.needsUpdate = true;

    if (this.arrowInstanced) {
      this.arrowInstanced.visible = this.options.showArrows && arrowIdx > 0;
      this.arrowInstanced.count = arrowIdx;
      if (arrowIdx > 0) {
        this.arrowInstanced.instanceMatrix.needsUpdate = true;
      }
    }
  }

  private updateLabels3D(): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;

    const maxDist = 110 + this.options.labelThreshold * 5.7;
    const projVec = new THREE.Vector3();

    for (let i = 0; i < this.visibleCount; i++) {
      const n = this.allNodes[i];
      if (this.options.labelMode === 'hidden') {
        n.labelEl.style.display = 'none';
        continue;
      }

      const dist = this.camera.position.distanceTo(n.pos);
      const isActive = n === this.hoveredNode || n === this.draggedNode;
      if (
        this.options.labelMode === 'proximity' &&
        !isActive &&
        dist > maxDist
      ) {
        n.labelEl.style.display = 'none';
        continue;
      }

      projVec.copy(n.pos).project(this.camera);
      if (projVec.z > 1) {
        n.labelEl.style.display = 'none';
        continue;
      }

      const sx = (projVec.x * 0.5 + 0.5) * width;
      const sy = (-projVec.y * 0.5 + 0.5) * height;
      if (sx < -60 || sx > width + 60 || sy < -40 || sy > height + 40) {
        n.labelEl.style.display = 'none';
        continue;
      }

      n.labelEl.style.display = 'block';
      n.labelEl.style.left = `${sx.toFixed(1)}px`;
      n.labelEl.style.top = `${sy.toFixed(1)}px`;
      const proxAlpha =
        this.options.labelMode === 'always' || isActive
          ? 1
          : Math.max(0.2, 1 - dist / maxDist);
      const finalAlpha =
        proxAlpha * (isActive ? 1 : this.options.labelOpacity);
      n.labelEl.style.opacity = finalAlpha.toFixed(2);
    }
  }

  private resize(): void {
    const rect = this.host.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private loop = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const dtSec = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    this.updateCameraWasd(dtSec);
    this.stepPhysics();
    this.renderer.render(this.scene, this.camera);
    this.updateLabels3D();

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
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);

    this.nodeGeom.dispose();
    this.canvasNodeGeom.dispose();
    this.defaultMat.dispose();
    this.activeMat.dispose();
    this.lineGeometry.dispose();
    this.lineMaterial.dispose();
    this.arrowGeom.dispose();
    this.arrowMat.dispose();
    this.centerGlowTex.dispose();
    this.centerGlowMat.dispose();
    this.renderer.dispose();
    this.host.innerHTML = '';
  }
}
