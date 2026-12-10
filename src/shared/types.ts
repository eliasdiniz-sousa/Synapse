/**
 * Contratos tipados compartilhados entre Main, Preload e Renderer do Synapse.
 * Mantem desacoplamento total entre modulos de interface e servicos de sistema.
 */

export type ActivitySection =
  | 'panel'
  | 'projects'
  | 'user'
  | 'settings'
  | (string & {});

export interface ThemePalette {
  bgBase: string;
  bgSurface: string;
  bgElevated: string;
  bgOverlay: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  onAccent: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  graphNode: string;
  graphNodeActive: string;
  graphEdge: string;
}

export type ThemeMode = 'system' | 'light' | 'dark' | 'json';

export interface ThemeStatus {
  source: ThemeMode;
  name: string;
  path?: string;
  palette: ThemePalette;
  error?: string;
}

export type ShortcutActionId =
  | 'openGraph'
  | 'openProjects'
  | 'closeApp'
  | 'openTerminal'
  | 'searchDocuments'
  | 'newDocument'
  | 'toggleSidebar'
  | 'openSettings';

export type ShortcutMap = Record<ShortcutActionId, string>;

export interface SynapseConfig {
  vaultPath: string;
  recentVaults: string[];
  projectsPcPath: string;
  vaultProjectsSubfolder: string;
  disconnectedProjects?: string[];
  importedProjects?: string[];
  themeMode: ThemeMode;
  themeJsonPath: string;
  syncOmarchyTheme: boolean;
  /** Sobrescritas individuais de cores escolhidas pelo usuário em Configurações */
  themeColorOverrides: Partial<ThemePalette>;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  projectsSidebarWidth: number;
  editorFontSize: number;
  documentZoom: number;
  uiZoom: number;
  editorReadableLineLength: boolean;
  editorShowLineNumbers: boolean;
  editorShowFrontmatterCard: boolean;
  autoSave: boolean;
  autoSaveDelayMs: number;
  graphDefaultDimension: '2d' | '3d' | 'radial';
  graphLabelMode: 'proximity' | 'always' | 'hidden';
  /** Escala normalizada 0..100 controlando o limiar de proximidade/zoom dos nomes */
  graphLabelThreshold: number;
  graphLabelOpacity: number;
  graphShowArrows: boolean;
  graphNodeScale: number;
  /** Cor customizada em #rrggbb para os nós do grafo (vazio = segue cor do tema) */
  graphNodeColor: string;
  graphEdgeOpacity: number;
  graphEdgeWidth: number;
  graphCenterForce: number;
  graphRepulsion: number;
  graphLinkDistance: number;
  graphLinkStrength: number;
  graphCenterGlow: number;
  graphAnimationEnabled: boolean;
  graphRevealDelayMs: number;
  graphRevealRandom: boolean;
  graphMoveSpeed3d: number;
  graphMouseSensitivity3d: number;
  antigravityBinary: string;
  antigravityDefaultModel: string;
  defaultTargetAi: string;
  shortcuts: ShortcutMap;
  gitSyncEnabled: boolean;
  gitSyncRemoteUrl: string;
  gitSyncBranch: string;
  gitSyncIntervalSec: number;
  gitSyncAutoPullOnOpen: boolean;
  gitSyncAutoPushOnSave: boolean;
}

export interface VaultEntry {
  name: string;
  path: string;
  relativePath: string;
  kind: 'file' | 'folder';
  children?: VaultEntry[];
  updatedAt: number;
}

export interface VaultSnapshot {
  vaultName: string;
  vaultPath: string;
  exists: boolean;
  tree: VaultEntry[];
  markdownFiles: Array<{
    name: string;
    path: string;
    relativePath: string;
    updatedAt: number;
  }>;
}

export interface DocumentData {
  path: string;
  relativePath: string;
  name: string;
  content: string;
  updatedAt: number;
}

export interface GraphNode {
  id: string;
  label: string;
  path: string;
  relativePath: string;
  degree: number;
  kind?: 'markdown' | 'canvas';
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface ClipboardItemState {
  sourcePath: string;
  name: string;
  kind: 'file' | 'folder';
  copiedAt: number;
}

export interface ProjectSummary {
  name: string;
  pcPath: string;
  vaultFolderPath: string;
  vaultProjPath: string;
  planPath: string;
  hasPlan: boolean;
  summary: string;
  updatedAt: number;
}

export interface CreateProjectInput {
  name: string;
  description: string;
}

export interface SmartChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
}

export interface SmartChatTurnInput {
  projectName: string;
  pcPath: string;
  vaultFolderPath: string;
  targetAi: string;
  model: string;
  history: SmartChatMessage[];
  userMessage: string;
  generateDocsNow?: boolean;
}

export interface SmartChatTurnResult {
  reply: string;
  generatedVaultProj: boolean;
  generatedPlan: boolean;
  vaultProjPath: string;
  planPath: string;
  cliAvailable: boolean;
  error?: string;
}

/**
 * Estrutura recursiva de Tabs e Tela Dividida (Split View) do Painel Central.
 */
export type TabKind =
  | 'markdown'
  | 'graph'
  | 'terminal'
  | 'canvas'
  | 'image'
  | 'sqlite'
  | 'plugin'
  | 'empty';

export interface TabItem {
  id: string;
  kind: TabKind;
  title: string;
  /** Caminho absoluto quando kind === 'markdown' */
  filePath?: string;
  dirty?: boolean;
  saving?: boolean;
  graphDimension?: '2d' | '3d' | 'radial';
  terminalCwd?: string;
  pluginId?: string;
  pluginTabType?: string;
  pluginData?: unknown;
}

export interface FloatingWindowState {
  id: string;
  tab: TabItem;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
}

export type DropDirection = 'left' | 'right' | 'top' | 'bottom' | 'center';

export interface WorkspaceLeafNode {
  type: 'leaf';
  id: string;
  tabs: TabItem[];
  activeTabId: string | null;
}

export interface WorkspaceSplitNode {
  type: 'split';
  id: string;
  /** row = esquerda/direita, column = cima/baixo */
  axis: 'row' | 'column';
  ratio: number;
  first: WorkspacePaneNode;
  second: WorkspacePaneNode;
}

export type WorkspacePaneNode = WorkspaceLeafNode | WorkspaceSplitNode;

export interface LocalUserProfile {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
  createdAt: number;
  lastLoginAt: number;
}

export interface UserSessionState {
  loggedIn: boolean;
  isMetaVault: boolean;
  vaultPath: string;
  user: LocalUserProfile | null;
  rememberSession: boolean;
  accounts: Array<Pick<LocalUserProfile, 'id' | 'name' | 'email' | 'avatarColor'>>;
  suggestedGitName: string;
  suggestedGitEmail: string;
}

export interface VaultMemberStats {
  user: LocalUserProfile;
  documentsWritten: number;
  pushCount: number;
  wordsWritten: number;
  recentDocs: Array<{
    name: string;
    path: string;
    relativePath: string;
    updatedAt: number;
  }>;
  recentPushes: Array<{
    id: string;
    message: string;
    createdAt: number;
  }>;
}

export interface GitGraphCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  timestamp: number;
  subject: string;
  refs: string[];
  lane: number;
  color: string;
}

export interface GitGraphData {
  isGitRepo: boolean;
  currentBranch: string;
  branches: string[];
  commits: GitGraphCommit[];
}

export interface VaultAnalytics {
  vaultPath: string;
  computedAt: number;
  fromCache: boolean;
  totalDocuments: number;
  totalFolders: number;
  totalConnections: number;
  totalWords: number;
  averageWordsPerDoc: number;
  orphanDocuments: number;
  topWords: Array<{ word: string; count: number }>;
  topConnectedDocs: Array<{
    name: string;
    path: string;
    relativePath: string;
    degree: number;
  }>;
  topTags: Array<{ tag: string; count: number }>;
  docsPerFolder: Array<{ folder: string; count: number }>;
}

export interface UserRegisterInput {
  name: string;
  email: string;
  password: string;
  rememberSession: boolean;
}

export interface UserLoginInput {
  email: string;
  password: string;
  rememberSession: boolean;
}

export interface UserUpdateProfileInput {
  name: string;
  email: string;
  avatarColor?: string;
}

export type GitSyncHealthState =
  | 'disabled'
  | 'not_configured'
  | 'synced'
  | 'behind'
  | 'ahead'
  | 'dirty'
  | 'diverged'
  | 'error';

export interface GitChangedFile {
  status: string;
  path: string;
}

export interface GitSyncStatus {
  enabled: boolean;
  isGitRepo: boolean;
  remoteUrl: string;
  branch: string;
  state: GitSyncHealthState;
  aheadCount: number;
  behindCount: number;
  dirtyCount: number;
  dirtyFiles?: GitChangedFile[];
  lastCheckedAt: number | null;
  lastCommitSummary?: string;
  message: string;
  error?: string;
}

export interface GitSyncActionResult {
  ok: boolean;
  status: GitSyncStatus;
  message: string;
  error?: string;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
  description: string;
  color?: string;
}

export interface GitBranchesOverview {
  currentBranch: string;
  branches: GitBranchInfo[];
  changedFiles: GitChangedFile[];
}

export interface GitPushOptions {
  title: string;
  description?: string;
  targetBranch?: string;
  createNewBranch?: boolean;
  newBranchName?: string;
  newBranchDescription?: string;
  newBranchColor?: string;
  pullBeforePush?: boolean;
  tagName?: string;
}

/**
 * Formato oficial JSON Canvas 1.0 (compatível com Obsidian .canvas)
 * + extensão opcional `synapseStrokes` para desenho à mão livre.
 */
export type JsonCanvasSide = 'top' | 'right' | 'bottom' | 'left';

export interface JsonCanvasNode {
  id: string;
  type: 'text' | 'file' | 'link' | 'group';
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
}

export interface JsonCanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: JsonCanvasSide;
  fromEnd?: 'none' | 'arrow';
  toNode: string;
  toSide?: JsonCanvasSide;
  toEnd?: 'none' | 'arrow';
  color?: string;
  label?: string;
}

export interface CanvasStroke {
  id: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

export interface JsonCanvasDocument {
  nodes: JsonCanvasNode[];
  edges: JsonCanvasEdge[];
  synapseStrokes?: CanvasStroke[];
}

export interface SqliteTablePreview {
  name: string;
  rowCount: number;
  columns: string[];
  rows: Array<Record<string, string | number | null>>;
}

export interface SqliteInspectResult {
  ok: boolean;
  encryptedOrCorrupted: boolean;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  tables: SqliteTablePreview[];
  error?: string;
}

export interface DataIntegrityReport {
  exists: boolean;
  healthy: boolean;
  corruptedFile: boolean;
  issues: string[];
  canRepair: boolean;
  checkedAt: number;
}

export interface DataRepairResult {
  ok: boolean;
  actions: string[];
  report: DataIntegrityReport;
  error?: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  main: string;
  styles?: string;
  template?: string;
  repoUrl?: string;
}

export interface LoadedPluginPackage {
  manifest: PluginManifest;
  dirPath: string;
  enabled: boolean;
  compiledCode: string;
  stylesCss: string;
  templateHtml: string;
  settings: Record<string, unknown>;
  error?: string;
}

export interface PluginActionResult {
  ok: boolean;
  plugin?: LoadedPluginPackage;
  plugins: LoadedPluginPackage[];
  message: string;
  error?: string;
}
