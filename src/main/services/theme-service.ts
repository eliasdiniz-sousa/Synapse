import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SynapseConfig, ThemePalette, ThemeStatus } from '../../shared/types';

/**
 * Paleta escura padrão: Preto puxado para o azul bem escuro (Abyssal Observatory).
 */
export const DEFAULT_THEME_PALETTE: ThemePalette = {
  bgBase: '#060a13',
  bgSurface: '#0b111f',
  bgElevated: '#111a2e',
  bgOverlay: '#16223b',
  borderSubtle: '#1a2742',
  borderStrong: '#273a61',
  textPrimary: '#e8eef9',
  textSecondary: '#9ab0d4',
  textMuted: '#64789e',
  accent: '#4da3ff',
  accentHover: '#73b7ff',
  onAccent: '#040914',
  success: '#34d399',
  warning: '#fbbf24',
  danger: '#f87171',
  info: '#38bdf8',
  graphNode: '#58a6ff',
  graphNodeActive: '#93c5fd',
  graphEdge: '#27416e',
};

/**
 * Paleta clara editorial (off-white frio sem ofuscamento, contraste WCAG AA >= 7:1).
 */
export const LIGHT_THEME_PALETTE: ThemePalette = {
  bgBase: '#f6f8fc',
  bgSurface: '#edf1f7',
  bgElevated: '#ffffff',
  bgOverlay: '#ffffff',
  borderSubtle: '#d8e0ec',
  borderStrong: '#b8c5d9',
  textPrimary: '#111827',
  textSecondary: '#3f4f66',
  textMuted: '#64748b',
  accent: '#1d63dc',
  accentHover: '#1550b8',
  onAccent: '#f8fafc',
  success: '#15803d',
  warning: '#b45309',
  danger: '#dc2626',
  info: '#0284c7',
  graphNode: '#1d63dc',
  graphNodeActive: '#0f3d91',
  graphEdge: '#94a3b8',
};

function normalizeHex(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    if (trimmed.length === 4) {
      const r = trimmed[1];
      const g = trimmed[2];
      const b = trimmed[3];
      return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return trimmed.slice(0, 7).toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  return undefined;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean.slice(0, 6), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixColors(hexA: string, hexB: string, weightB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const wA = 1 - weightB;
  return rgbToHex(
    a.r * wA + b.r * weightB,
    a.g * wA + b.g * weightB,
    a.b * wA + b.b * weightB
  );
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Constroi uma paleta completa a partir de um objeto JSON flexivel:
 * aceita schema nativo do Synapse, Pywal/Base16 ou temas estilo VS Code.
 */
export function parseJsonThemeObject(rawObj: Record<string, unknown>): {
  name: string;
  palette: ThemePalette;
} {
  const name =
    typeof rawObj.name === 'string' && rawObj.name.trim()
      ? rawObj.name.trim()
      : 'Tema JSON Personalizado';

  const colorsNode =
    rawObj.colors && typeof rawObj.colors === 'object'
      ? (rawObj.colors as Record<string, unknown>)
      : rawObj;

  const specialNode =
    rawObj.special && typeof rawObj.special === 'object'
      ? (rawObj.special as Record<string, unknown>)
      : {};

  const pick = (...candidates: unknown[]): string | undefined => {
    for (const c of candidates) {
      const hex = normalizeHex(c);
      if (hex) return hex;
    }
    return undefined;
  };

  const bgBase =
    pick(
      colorsNode.bgBase,
      colorsNode.background,
      colorsNode['editor.background'],
      specialNode.background,
      colorsNode.color0
    ) ?? DEFAULT_THEME_PALETTE.bgBase;

  const textPrimary =
    pick(
      colorsNode.textPrimary,
      colorsNode.foreground,
      colorsNode.text,
      colorsNode['editor.foreground'],
      specialNode.foreground,
      colorsNode.color7,
      colorsNode.color15
    ) ?? DEFAULT_THEME_PALETTE.textPrimary;

  const accent =
    pick(
      colorsNode.accent,
      colorsNode.primary,
      colorsNode['button.background'],
      colorsNode['focusBorder'],
      colorsNode.color4,
      colorsNode.color6
    ) ?? DEFAULT_THEME_PALETTE.accent;

  const isLight = relativeLuminance(bgBase) > 0.45;
  const stepTarget = isLight ? '#000000' : '#ffffff';

  const bgSurface =
    pick(
      colorsNode.bgSurface,
      colorsNode.surface,
      colorsNode['sideBar.background'],
      colorsNode.color8
    ) ?? mixColors(bgBase, stepTarget, 0.045);

  const bgElevated =
    pick(
      colorsNode.bgElevated,
      colorsNode.surfaceElevated,
      colorsNode['editorWidget.background']
    ) ?? mixColors(bgBase, stepTarget, 0.085);

  const bgOverlay =
    pick(colorsNode.bgOverlay, colorsNode['menu.background']) ??
    mixColors(bgBase, stepTarget, 0.125);

  const borderSubtle =
    pick(
      colorsNode.borderSubtle,
      colorsNode.border,
      colorsNode['sideBar.border'],
      colorsNode['panel.border']
    ) ?? mixColors(bgBase, textPrimary, 0.13);

  const borderStrong =
    pick(colorsNode.borderStrong, colorsNode['input.border']) ??
    mixColors(bgBase, textPrimary, 0.24);

  const textSecondary =
    pick(
      colorsNode.textSecondary,
      colorsNode['descriptionForeground'],
      colorsNode.color7
    ) ?? mixColors(textPrimary, bgBase, 0.3);

  const textMuted =
    pick(
      colorsNode.textMuted,
      colorsNode.muted,
      colorsNode['editorLineNumber.foreground']
    ) ?? mixColors(textPrimary, bgBase, 0.52);

  const accentHover =
    pick(colorsNode.accentHover, colorsNode['button.hoverBackground']) ??
    mixColors(accent, '#ffffff', 0.18);

  const onAccent =
    pick(colorsNode.onAccent, colorsNode['button.foreground']) ??
    (relativeLuminance(accent) > 0.38 ? '#050914' : '#f8fafc');

  const graphNode = pick(colorsNode.graphNode) ?? accent;
  const graphNodeActive =
    pick(colorsNode.graphNodeActive) ?? mixColors(accent, '#ffffff', 0.35);
  const graphEdge =
    pick(colorsNode.graphEdge) ?? mixColors(bgBase, accent, 0.34);

  return {
    name,
    palette: {
      bgBase,
      bgSurface,
      bgElevated,
      bgOverlay,
      borderSubtle,
      borderStrong,
      textPrimary,
      textSecondary,
      textMuted,
      accent,
      accentHover,
      onAccent,
      success: pick(colorsNode.success, colorsNode.color2) ?? DEFAULT_THEME_PALETTE.success,
      warning: pick(colorsNode.warning, colorsNode.color3) ?? DEFAULT_THEME_PALETTE.warning,
      danger: pick(colorsNode.danger, colorsNode.color1) ?? DEFAULT_THEME_PALETTE.danger,
      info: pick(colorsNode.info, colorsNode.color6) ?? DEFAULT_THEME_PALETTE.info,
      graphNode,
      graphNodeActive,
      graphEdge,
    },
  };
}

/**
 * Parser leve para o colors.toml do Omarchy (~/.local/state/omarchy/current/theme/colors.toml).
 */
export function parseOmarchyColorsToml(tomlContent: string): ThemePalette {
  const rawMap: Record<string, string> = {};
  for (const line of tomlContent.split(/\r?\n/)) {
    const match = /^([a-zA-Z0-9_]+)\s*=\s*["']([^"']+)["']/.exec(line.trim());
    if (match) {
      rawMap[match[1]] = match[2].trim();
    }
  }
  return parseJsonThemeObject({
    name: 'Omarchy Live Theme',
    colors: rawMap,
  }).palette;
}

export class ThemeService {
  private watchers: fs.FSWatcher[] = [];
  private debounceTimer: NodeJS.Timeout | null = null;
  private omarchyPollTimer: NodeJS.Timeout | null = null;
  private lastOmarchySignature = '';
  private onChangeCallback: ((status: ThemeStatus) => void) | null = null;

  public onThemeChange(cb: (status: ThemeStatus) => void): void {
    this.onChangeCallback = cb;
  }

  public dispose(): void {
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        // Ignora erro ao fechar watcher
      }
    }
    this.watchers = [];
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.omarchyPollTimer) {
      clearInterval(this.omarchyPollTimer);
      this.omarchyPollTimer = null;
    }
  }

  private getOmarchyCurrentDir(): string {
    return path.join(os.homedir(), '.local', 'state', 'omarchy', 'current');
  }

  private readOmarchyThemeName(): string {
    const namePath = path.join(this.getOmarchyCurrentDir(), 'theme.name');
    try {
      if (fs.existsSync(namePath)) {
        const raw = fs.readFileSync(namePath, 'utf-8').trim();
        if (raw) return `Omarchy • ${raw}`;
      }
    } catch {
      // Ignora
    }
    return 'Tema do Sistema (Omarchy)';
  }

  private getOmarchySignature(): string {
    const currentDir = this.getOmarchyCurrentDir();
    const genPath = path.join(currentDir, 'theme.generation');
    const namePath = path.join(currentDir, 'theme.name');
    const vscodePath = path.join(currentDir, 'theme', 'vscode-theme.json');
    const tomlPath = path.join(currentDir, 'theme', 'colors.toml');

    const parts: string[] = [];
    try {
      if (fs.existsSync(genPath)) {
        parts.push(`g:${fs.readFileSync(genPath, 'utf-8').trim()}`);
      }
    } catch {
      // Ignora
    }
    try {
      if (fs.existsSync(namePath)) {
        parts.push(`n:${fs.readFileSync(namePath, 'utf-8').trim()}`);
      }
    } catch {
      // Ignora
    }
    try {
      if (fs.existsSync(vscodePath)) {
        parts.push(`v:${fs.statSync(vscodePath).mtimeMs}`);
      } else if (fs.existsSync(tomlPath)) {
        parts.push(`t:${fs.statSync(tomlPath).mtimeMs}`);
      }
    } catch {
      // Ignora
    }
    return parts.join('|');
  }

  private resolveOmarchySources(): {
    vscodeJsonPath: string | null;
    tomlPath: string | null;
  } {
    const home = os.homedir();
    const vscodeCandidates = [
      path.join(home, '.local', 'state', 'omarchy', 'current', 'theme', 'vscode-theme.json'),
      path.join(home, '.vscode', 'extensions', 'omarchy-theme', 'themes', 'omarchy-color-theme.json'),
    ];
    const tomlCandidates = [
      path.join(home, '.local', 'state', 'omarchy', 'current', 'theme', 'colors.toml'),
      path.join(home, '.config', 'omarchy', 'current', 'theme', 'colors.toml'),
    ];

    const vscodeJsonPath = vscodeCandidates.find((p) => fs.existsSync(p)) ?? null;
    const tomlPath = tomlCandidates.find((p) => fs.existsSync(p)) ?? null;
    return { vscodeJsonPath, tomlPath };
  }

  private getEffectiveMode(config: SynapseConfig): 'system' | 'light' | 'dark' | 'json' {
    if (config.themeMode) return config.themeMode;
    if (config.themeJsonPath?.trim()) return 'json';
    if (config.syncOmarchyTheme) return 'system';
    return 'dark';
  }

  private applyUserOverrides(
    status: ThemeStatus,
    config: SynapseConfig
  ): ThemeStatus {
    const overrides = config.themeColorOverrides;
    if (!overrides || Object.keys(overrides).length === 0) return status;

    const merged: ThemePalette = { ...status.palette };
    for (const [k, rawVal] of Object.entries(overrides)) {
      const hex = normalizeHex(rawVal);
      if (hex && k in merged) {
        (merged as unknown as Record<string, string>)[k] = hex;
      }
    }
    // Se mudou apenas o accent e não sobrescreveu onAccent/accentHover, deriva automaticamente
    if (overrides.accent && !overrides.onAccent) {
      merged.onAccent =
        relativeLuminance(merged.accent) > 0.38 ? '#050914' : '#f8fafc';
    }
    if (overrides.accent && !overrides.accentHover) {
      merged.accentHover = mixColors(merged.accent, '#ffffff', 0.16);
    }
    return {
      ...status,
      palette: merged,
    };
  }

  public resolveStatus(config: SynapseConfig): ThemeStatus {
    return this.applyUserOverrides(this.resolveBaseStatus(config), config);
  }

  private resolveBaseStatus(config: SynapseConfig): ThemeStatus {
    const mode = this.getEffectiveMode(config);

    if (mode === 'light') {
      return {
        source: 'light',
        name: 'Tema Claro',
        palette: { ...LIGHT_THEME_PALETTE },
      };
    }

    if (mode === 'dark') {
      return {
        source: 'dark',
        name: 'Tema Escuro (Azul Abissal)',
        palette: { ...DEFAULT_THEME_PALETTE },
      };
    }

    if (mode === 'json') {
      const jsonPath = config.themeJsonPath?.trim();
      if (!jsonPath) {
        return {
          source: 'json',
          name: 'Personalizado .json (nenhum selecionado)',
          palette: { ...DEFAULT_THEME_PALETTE },
        };
      }
      try {
        const raw = fs.readFileSync(jsonPath, 'utf-8');
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const { name, palette } = parseJsonThemeObject(parsed);
        return {
          source: 'json',
          name,
          path: jsonPath,
          palette,
        };
      } catch (err) {
        return {
          source: 'json',
          name: 'Tema .json (Fallback Escuro)',
          path: jsonPath,
          palette: { ...DEFAULT_THEME_PALETTE },
          error: `Não foi possível ler o tema JSON: ${(err as Error).message}`,
        };
      }
    }

    // mode === 'system' (Omarchy Live)
    const { vscodeJsonPath, tomlPath } = this.resolveOmarchySources();
    const displayName = this.readOmarchyThemeName();

    if (vscodeJsonPath) {
      try {
        const raw = fs.readFileSync(vscodeJsonPath, 'utf-8');
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const { palette } = parseJsonThemeObject({
          ...parsed,
          name: displayName,
        });
        return {
          source: 'system',
          name: displayName,
          path: vscodeJsonPath,
          palette,
        };
      } catch {
        // Fallback para colors.toml se estiver no meio da troca atômica
      }
    }

    if (tomlPath) {
      try {
        const content = fs.readFileSync(tomlPath, 'utf-8');
        const palette = parseOmarchyColorsToml(content);
        return {
          source: 'system',
          name: displayName,
          path: tomlPath,
          palette,
        };
      } catch (err) {
        return {
          source: 'system',
          name: 'Cor do Sistema (Fallback Escuro)',
          palette: { ...DEFAULT_THEME_PALETTE },
          error: `Erro ao ler tema do sistema: ${(err as Error).message}`,
        };
      }
    }

    return {
      source: 'system',
      name: 'Cor do Sistema (Omarchy não detectado)',
      palette: { ...DEFAULT_THEME_PALETTE },
    };
  }

  public syncWatchers(config: SynapseConfig): ThemeStatus {
    this.dispose();

    const triggerReload = () => {
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        const nextStatus = this.resolveStatus(config);
        this.onChangeCallback?.(nextStatus);
      }, 140);
    };

    const mode = this.getEffectiveMode(config);
    const jsonPath = config.themeJsonPath?.trim();

    if (mode === 'json' && jsonPath) {
      const parentDir = path.dirname(jsonPath);
      const targetBase = path.basename(jsonPath);
      if (fs.existsSync(parentDir)) {
        try {
          const w = fs.watch(parentDir, (_event, filename) => {
            if (!filename || filename === targetBase) {
              triggerReload();
            }
          });
          this.watchers.push(w);
        } catch {
          // Ignora falha de watch
        }
      }
    } else if (mode === 'system') {
      const home = os.homedir();
      this.lastOmarchySignature = this.getOmarchySignature();

      const watchDirs = [
        path.join(home, '.local', 'state', 'omarchy', 'current'),
        path.join(home, '.config', 'omarchy', 'current'),
      ];
      for (const dir of watchDirs) {
        if (fs.existsSync(dir)) {
          try {
            const w = fs.watch(dir, { recursive: false }, () => {
              const nextSig = this.getOmarchySignature();
              if (nextSig && nextSig !== this.lastOmarchySignature) {
                this.lastOmarchySignature = nextSig;
              }
              triggerReload();
            });
            this.watchers.push(w);
          } catch {
            // Ignora falha de watch
          }
        }
      }

      this.omarchyPollTimer = setInterval(() => {
        const nextSig = this.getOmarchySignature();
        if (nextSig && nextSig !== this.lastOmarchySignature) {
          this.lastOmarchySignature = nextSig;
          const nextStatus = this.resolveStatus(config);
          this.onChangeCallback?.(nextStatus);
        }
      }, 1000);
    }

    return this.resolveStatus(config);
  }
}
