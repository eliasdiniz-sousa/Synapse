import { iconSvg } from './icons';

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface HSV {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 88, g: 166, b: 255 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex({ r, g, b }: RGB): string {
  return (
    '#' +
    [clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(b), 0, 255)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
    else h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

export function hsvToRgb({ h, s, v }: HSV): RGB {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;

  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (h < 60) [rn, gn, bn] = [c, x, 0];
  else if (h < 120) [rn, gn, bn] = [x, c, 0];
  else if (h < 180) [rn, gn, bn] = [0, c, x];
  else if (h < 240) [rn, gn, bn] = [0, x, c];
  else if (h < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];

  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  };
}

let activeClose: (() => void) | null = null;

/**
 * Abre uma janela flutuante de Color Picker RGB (caixa 2D Saturação x Brilho +
 * slider de Matiz embaixo + campos R, G, B e HEX), com atualização em tempo real.
 */
export function openColorPickerPopover(options: {
  title?: string;
  initialHex: string;
  themeFallbackHex: string;
  anchorRect?: DOMRect;
  onChange: (hex: string) => void;
  onResetToTheme: () => void;
}): void {
  if (activeClose) {
    activeClose();
    activeClose = null;
  }

  const layer = document.getElementById('modal-layer');
  if (!layer) return;

  let hsv = rgbToHsv(hexToRgb(options.initialHex || options.themeFallbackHex));

  const backdrop = document.createElement('div');
  backdrop.className = 'color-picker-backdrop';

  const card = document.createElement('div');
  card.className = 'color-picker-window';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', options.title ?? 'Selecionar cor RGB');

  card.innerHTML = `
    <div class="color-picker-header">
      <span class="color-picker-title">${options.title ?? 'Cor dos Nós (RGB)'}</span>
      <button type="button" class="icon-btn cp-close" aria-label="Fechar">${iconSvg('close')}</button>
    </div>
    <div class="color-picker-body">
      <div class="cp-sv-box" tabindex="0" aria-label="Área de saturação e brilho">
        <canvas class="cp-sv-canvas" width="256" height="164"></canvas>
        <span class="cp-sv-thumb"></span>
      </div>

      <div class="cp-hue-row">
        <div class="cp-hue-track" tabindex="0" aria-label="Matiz (Hue)">
          <span class="cp-hue-thumb"></span>
        </div>
      </div>

      <div class="cp-rgb-grid">
        <label class="cp-field">
          <span>R</span>
          <input type="number" class="cp-num-r" min="0" max="255" />
        </label>
        <label class="cp-field">
          <span>G</span>
          <input type="number" class="cp-num-g" min="0" max="255" />
        </label>
        <label class="cp-field">
          <span>B</span>
          <input type="number" class="cp-num-b" min="0" max="255" />
        </label>
        <label class="cp-field cp-field-hex">
          <span>HEX</span>
          <input type="text" class="cp-hex-input" maxlength="7" />
        </label>
      </div>

      <div class="cp-preview-row">
        <span class="cp-preview-swatch"></span>
        <span class="cp-rgb-text"></span>
      </div>
    </div>
    <div class="color-picker-footer">
      <button type="button" class="btn cp-reset-theme">Cor do tema</button>
      <button type="button" class="btn btn-primary cp-done">Aplicar</button>
    </div>
  `;

  const svBox = card.querySelector<HTMLElement>('.cp-sv-box')!;
  const svCanvas = card.querySelector<HTMLCanvasElement>('.cp-sv-canvas')!;
  const svCtx = svCanvas.getContext('2d')!;
  const svThumb = card.querySelector<HTMLElement>('.cp-sv-thumb')!;
  const hueTrack = card.querySelector<HTMLElement>('.cp-hue-track')!;
  const hueThumb = card.querySelector<HTMLElement>('.cp-hue-thumb')!;
  const inputR = card.querySelector<HTMLInputElement>('.cp-num-r')!;
  const inputG = card.querySelector<HTMLInputElement>('.cp-num-g')!;
  const inputB = card.querySelector<HTMLInputElement>('.cp-num-b')!;
  const inputHex = card.querySelector<HTMLInputElement>('.cp-hex-input')!;
  const previewSwatch = card.querySelector<HTMLElement>('.cp-preview-swatch')!;
  const rgbText = card.querySelector<HTMLElement>('.cp-rgb-text')!;

  const drawSvBox = () => {
    const w = svCanvas.width;
    const h = svCanvas.height;
    const hueRgb = hsvToRgb({ h: hsv.h, s: 1, v: 1 });
    svCtx.fillStyle = `rgb(${hueRgb.r}, ${hueRgb.g}, ${hueRgb.b})`;
    svCtx.fillRect(0, 0, w, h);

    const whiteGrad = svCtx.createLinearGradient(0, 0, w, 0);
    whiteGrad.addColorStop(0, '#ffffff');
    whiteGrad.addColorStop(1, 'rgba(255,255,255,0)');
    svCtx.fillStyle = whiteGrad;
    svCtx.fillRect(0, 0, w, h);

    const blackGrad = svCtx.createLinearGradient(0, 0, 0, h);
    blackGrad.addColorStop(0, 'rgba(0,0,0,0)');
    blackGrad.addColorStop(1, '#000000');
    svCtx.fillStyle = blackGrad;
    svCtx.fillRect(0, 0, w, h);
  };

  const syncUi = (notify = true) => {
    drawSvBox();
    const rgb = hsvToRgb(hsv);
    const hex = rgbToHex(rgb);

    svThumb.style.left = `${(hsv.s * 100).toFixed(2)}%`;
    svThumb.style.top = `${((1 - hsv.v) * 100).toFixed(2)}%`;
    svThumb.style.background = hex;

    hueThumb.style.left = `${((hsv.h / 360) * 100).toFixed(2)}%`;
    inputR.value = String(rgb.r);
    inputG.value = String(rgb.g);
    inputB.value = String(rgb.b);
    if (document.activeElement !== inputHex) {
      inputHex.value = hex;
    }

    previewSwatch.style.background = hex;
    rgbText.textContent = `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;

    if (notify) {
      options.onChange(hex);
    }
  };

  let isDraggingControl = false;

  const updateFromSvPointer = (ev: PointerEvent | MouseEvent) => {
    const rect = svBox.getBoundingClientRect();
    const x = clamp((ev.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const y = clamp((ev.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    hsv.s = x;
    hsv.v = 1 - y;
    syncUi(true);
  };

  const updateFromHuePointer = (ev: PointerEvent | MouseEvent) => {
    const rect = hueTrack.getBoundingClientRect();
    const ratio = clamp((ev.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    hsv.h = ratio * 360;
    syncUi(true);
  };

  const startGlobalDrag = (
    initialEvent: PointerEvent,
    onDrag: (ev: PointerEvent) => void
  ) => {
    initialEvent.preventDefault();
    isDraggingControl = true;
    document.body.style.userSelect = 'none';
    onDrag(initialEvent);

    const onMove = (mEv: PointerEvent) => {
      onDrag(mEv);
    };
    const onUp = () => {
      isDraggingControl = false;
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
  };

  svBox.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    startGlobalDrag(ev, updateFromSvPointer);
  });

  hueTrack.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    startGlobalDrag(ev, updateFromHuePointer);
  });

  const onRgbInput = () => {
    const rgb: RGB = {
      r: clamp(Number(inputR.value) || 0, 0, 255),
      g: clamp(Number(inputG.value) || 0, 0, 255),
      b: clamp(Number(inputB.value) || 0, 0, 255),
    };
    hsv = rgbToHsv(rgb);
    syncUi(true);
  };
  inputR.addEventListener('input', onRgbInput);
  inputG.addEventListener('input', onRgbInput);
  inputB.addEventListener('input', onRgbInput);

  inputHex.addEventListener('input', () => {
    const v = inputHex.value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
      hsv = rgbToHsv(hexToRgb(v));
      syncUi(true);
    }
  });

  const close = () => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
    activeClose = null;
  };
  activeClose = close;

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);

  backdrop.addEventListener('mousedown', (ev) => {
    if (!isDraggingControl && ev.target === backdrop) close();
  });
  card.querySelector('.cp-close')!.addEventListener('click', close);
  card.querySelector('.cp-done')!.addEventListener('click', close);
  card.querySelector('.cp-reset-theme')!.addEventListener('click', () => {
    hsv = rgbToHsv(hexToRgb(options.themeFallbackHex));
    syncUi(false);
    options.onResetToTheme();
    close();
  });

  backdrop.appendChild(card);
  layer.appendChild(backdrop);

  // Posiciona próximo ao botão se possível, ou centralizado
  if (options.anchorRect) {
    const cardRect = card.getBoundingClientRect();
    const left = clamp(
      options.anchorRect.left - cardRect.width - 12,
      12,
      window.innerWidth - cardRect.width - 12
    );
    const top = clamp(
      options.anchorRect.top - 24,
      12,
      window.innerHeight - cardRect.height - 12
    );
    card.style.position = 'fixed';
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  syncUi(false);
}
