import type { TabItem } from '../../../shared/types';
import { registry, type TabViewController } from '../../core/module-registry';
import { store } from '../../core/store';
import { iconSvg } from '../../ui/icons';

function toFileUrl(filePath: string): string {
  return `file://${encodeURI(filePath).replace(/#/g, '%23')}`;
}

export class ImageTabView implements TabViewController {
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private isPanning = false;
  private startX = 0;
  private startY = 0;
  private origPanX = 0;
  private origPanY = 0;
  private containerEl: HTMLElement | null = null;

  constructor(private readonly tab: TabItem) {}

  public async mount(container: HTMLElement): Promise<void> {
    this.containerEl = container;
    container.innerHTML = '';

    const shell = document.createElement('div');
    shell.className = 'image-view-shell';

    const toolbar = document.createElement('div');
    toolbar.className = 'image-view-toolbar';
    toolbar.innerHTML = `
      <span class="image-view-caption">${this.tab.title}</span>
      <div class="image-view-controls">
        <button type="button" class="icon-btn btn-img-out" title="Diminuir zoom">−</button>
        <span class="image-view-zoom">100%</span>
        <button type="button" class="icon-btn btn-img-in" title="Aumentar zoom">+</button>
        <button type="button" class="icon-btn btn-img-reset" title="Ajustar">${iconSvg('crosshair')}</button>
        <button type="button" class="icon-btn btn-img-graph" title="Ver no Grafo">${iconSvg('graph')}</button>
      </div>
    `;

    const stage = document.createElement('div');
    stage.className = 'image-view-stage';

    const img = document.createElement('img');
    img.className = 'image-view-img';
    img.src = this.tab.filePath ? toFileUrl(this.tab.filePath) : '';
    img.alt = this.tab.title;
    img.draggable = false;

    const zoomLabel = toolbar.querySelector<HTMLElement>('.image-view-zoom')!;

    const applyTransform = () => {
      img.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
      zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    };

    toolbar.querySelector('.btn-img-out')?.addEventListener('click', () => {
      this.zoom = Math.max(0.15, this.zoom / 1.15);
      applyTransform();
    });
    toolbar.querySelector('.btn-img-in')?.addEventListener('click', () => {
      this.zoom = Math.min(6, this.zoom * 1.15);
      applyTransform();
    });
    toolbar.querySelector('.btn-img-reset')?.addEventListener('click', () => {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      applyTransform();
    });
    toolbar.querySelector('.btn-img-graph')?.addEventListener('click', () => {
      if (this.tab.filePath) {
        store.focusNodeInGraph(this.tab.filePath);
      }
    });

    stage.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoom = Math.max(0.15, Math.min(6, this.zoom * factor));
        applyTransform();
      },
      { passive: false }
    );

    stage.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      this.isPanning = true;
      this.startX = ev.clientX;
      this.startY = ev.clientY;
      this.origPanX = this.panX;
      this.origPanY = this.panY;
      stage.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', this.onMove);
    window.addEventListener('mouseup', this.onUp);

    this.applyTransformFn = applyTransform;
    this.stageEl = stage;

    stage.appendChild(img);
    shell.append(toolbar, stage);
    container.appendChild(shell);
  }

  private applyTransformFn: (() => void) | null = null;
  private stageEl: HTMLElement | null = null;

  private onMove = (ev: MouseEvent): void => {
    if (!this.isPanning) return;
    this.panX = this.origPanX + (ev.clientX - this.startX);
    this.panY = this.origPanY + (ev.clientY - this.startY);
    this.applyTransformFn?.();
  };

  private onUp = (): void => {
    if (!this.isPanning) return;
    this.isPanning = false;
    if (this.stageEl) this.stageEl.style.cursor = 'grab';
  };

  public dispose(): void {
    window.removeEventListener('mousemove', this.onMove);
    window.removeEventListener('mouseup', this.onUp);
    if (this.containerEl) this.containerEl.innerHTML = '';
  }
}

export function registerImageModule(): void {
  registry.registerTabView('image', (tab: TabItem) => {
    return new ImageTabView(tab);
  });
}
