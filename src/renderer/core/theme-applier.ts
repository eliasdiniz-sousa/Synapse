import type { SynapseConfig, ThemeStatus } from '../../shared/types';

export function applyThemePalette(status: ThemeStatus): void {
  const root = document.documentElement;
  const p = status.palette;

  root.style.setProperty('--prim-bg-base', p.bgBase);
  root.style.setProperty('--prim-bg-surface', p.bgSurface);
  root.style.setProperty('--prim-bg-elevated', p.bgElevated);
  root.style.setProperty('--prim-bg-overlay', p.bgOverlay);

  root.style.setProperty('--prim-border-subtle', p.borderSubtle);
  root.style.setProperty('--prim-border-strong', p.borderStrong);

  root.style.setProperty('--prim-text-primary', p.textPrimary);
  root.style.setProperty('--prim-text-secondary', p.textSecondary);
  root.style.setProperty('--prim-text-muted', p.textMuted);

  root.style.setProperty('--prim-accent', p.accent);
  root.style.setProperty('--prim-accent-hover', p.accentHover);
  root.style.setProperty('--prim-on-accent', p.onAccent);

  root.style.setProperty('--prim-success', p.success);
  root.style.setProperty('--prim-warning', p.warning);
  root.style.setProperty('--prim-danger', p.danger);
  root.style.setProperty('--prim-info', p.info);

  root.style.setProperty('--prim-graph-node', p.graphNode);
  root.style.setProperty('--prim-graph-node-active', p.graphNodeActive);
  root.style.setProperty('--prim-graph-edge', p.graphEdge);

  const isLight = status.source === 'light';
  root.dataset.themeSource = status.source;
  root.style.setProperty(
    '--color-bg-sidebar',
    isLight
      ? 'color-mix(in srgb, var(--prim-bg-base) 91%, #0f172a)'
      : 'color-mix(in srgb, var(--prim-bg-base) 64%, #000000)'
  );
}

export function applyTypographyConfig(config: SynapseConfig): void {
  const root = document.documentElement;
  root.style.setProperty('--editor-font-size', `${config.editorFontSize}px`);
  root.style.setProperty('--doc-zoom', String(config.documentZoom ?? 1));
  root.style.setProperty('--ui-zoom', String(config.uiZoom ?? 1));
}
