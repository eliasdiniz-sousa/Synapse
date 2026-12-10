import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ShortcutMap, SynapseConfig } from '../../shared/types';

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  openGraph: 'Ctrl+Shift+G',
  openProjects: 'Ctrl+2',
  closeApp: 'Ctrl+Shift+Q',
  openTerminal: 'Ctrl+Shift+T',
  searchDocuments: 'Ctrl+P',
  newDocument: 'Ctrl+N',
  toggleSidebar: 'Ctrl+B',
  openSettings: 'Ctrl+,',
};

export function normalizeRecentVaults(
  list: string[] | undefined,
  activeVaultPath: string
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list ?? []) {
    const clean = item?.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  const active = activeVaultPath?.trim();
  if (active && !seen.has(active)) {
    result.push(active);
  }
  return result;
}

export function createDefaultConfig(): SynapseConfig {
  const home = os.homedir();
  const aiNexusCandidate = path.join(home, 'Ai Nexus', 'Ai_Nexus');
  const defaultVault = fs.existsSync(aiNexusCandidate)
    ? aiNexusCandidate
    : path.join(home, 'Documents', 'SynapseVault');

  const workspaceCandidate = path.join(home, 'Workspace');
  const workCandidate = path.join(home, 'Work');
  const defaultProjectsPc = fs.existsSync(workspaceCandidate)
    ? workspaceCandidate
    : fs.existsSync(workCandidate)
      ? workCandidate
      : workspaceCandidate;

  const omarchyStateDir = path.join(home, '.local', 'state', 'omarchy', 'current');
  const hasOmarchy = fs.existsSync(omarchyStateDir);

  return {
    vaultPath: defaultVault,
    recentVaults: defaultVault ? [defaultVault] : [],
    projectsPcPath: defaultProjectsPc,
    vaultProjectsSubfolder: 'Projetos',
    disconnectedProjects: [],
    importedProjects: [],
    themeMode: hasOmarchy ? 'system' : 'dark',
    themeJsonPath: '',
    syncOmarchyTheme: hasOmarchy,
    themeColorOverrides: {},
    sidebarWidth: 272,
    sidebarCollapsed: false,
    projectsSidebarWidth: 268,
    editorFontSize: 16,
    documentZoom: 1.0,
    uiZoom: 1.0,
    editorReadableLineLength: true,
    editorShowLineNumbers: false,
    editorShowFrontmatterCard: true,
    autoSave: true,
    autoSaveDelayMs: 650,
    graphDefaultDimension: '2d',
    graphLabelMode: 'proximity',
    graphLabelThreshold: 50,
    graphLabelOpacity: 0.9,
    graphShowArrows: true,
    graphNodeScale: 1.0,
    graphNodeColor: '',
    graphEdgeOpacity: 0.36,
    graphEdgeWidth: 1.2,
    graphCenterForce: 0.0028,
    graphRepulsion: 3200,
    graphLinkDistance: 138,
    graphLinkStrength: 0.022,
    graphCenterGlow: 0.75,
    graphAnimationEnabled: true,
    graphRevealDelayMs: 100,
    graphRevealRandom: false,
    graphMoveSpeed3d: 210,
    graphMouseSensitivity3d: 1.0,
    antigravityBinary: 'auto',
    antigravityDefaultModel: 'gemini-4-hydrogen',
    defaultTargetAi: 'Antigravity CLI',
    shortcuts: { ...DEFAULT_SHORTCUTS },
    gitSyncEnabled: false,
    gitSyncRemoteUrl: '',
    gitSyncBranch: 'main',
    gitSyncIntervalSec: 60,
    gitSyncAutoPullOnOpen: false,
    gitSyncAutoPushOnSave: false,
  };
}

export class ConfigService {
  private readonly configFilePath: string;
  private config: SynapseConfig;

  constructor(customConfigDir?: string) {
    const baseDir =
      customConfigDir ?? path.join(os.homedir(), '.config', 'synapse');
    this.configFilePath = path.join(baseDir, 'config.json');
    this.config = this.load();
  }

  private load(): SynapseConfig {
    const defaults = createDefaultConfig();
    try {
      if (!fs.existsSync(this.configFilePath)) {
        const initial: SynapseConfig = {
          ...defaults,
          vaultPath: '',
          recentVaults: [],
        };
        this.persist(initial);
        return initial;
      }
      const raw = fs.readFileSync(this.configFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SynapseConfig>;
      const merged: SynapseConfig = {
        ...defaults,
        ...parsed,
        shortcuts: {
          ...DEFAULT_SHORTCUTS,
          ...(parsed.shortcuts ?? {}),
        },
      };
      merged.recentVaults = normalizeRecentVaults(
        parsed.recentVaults,
        merged.vaultPath
      );
      // Migração suave de configs antigas sem themeMode explícito
      if (!parsed.themeMode) {
        if (merged.themeJsonPath?.trim()) {
          merged.themeMode = 'json';
        } else if (merged.syncOmarchyTheme) {
          merged.themeMode = 'system';
        } else {
          merged.themeMode = 'dark';
        }
      }
      return merged;
    } catch {
      return defaults;
    }
  }

  private persist(nextConfig: SynapseConfig): void {
    try {
      fs.mkdirSync(path.dirname(this.configFilePath), { recursive: true });
      fs.writeFileSync(
        this.configFilePath,
        JSON.stringify(nextConfig, null, 2),
        'utf-8'
      );
    } catch (err) {
      console.error('[Synapse] Erro ao salvar configuracoes:', err);
    }
  }

  public get(): SynapseConfig {
    return { ...this.config };
  }

  public hasRegisteredVault(): boolean {
    const vp = this.config.vaultPath?.trim();
    return Boolean(vp && fs.existsSync(vp) && this.config.recentVaults.length > 0);
  }

  public update(patch: Partial<SynapseConfig>): SynapseConfig {
    this.config = {
      ...this.config,
      ...patch,
    };
    this.config.recentVaults = normalizeRecentVaults(
      patch.recentVaults ?? this.config.recentVaults,
      this.config.vaultPath
    );
    this.persist(this.config);
    return this.get();
  }
}
