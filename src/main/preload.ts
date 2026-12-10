import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC_CHANNELS } from '../shared/ipc-channels';
import type {
  CreateProjectInput,
  DataIntegrityReport,
  DataRepairResult,
  DocumentData,
  GitBranchesOverview,
  GitGraphData,
  GitPushOptions,
  GitSyncActionResult,
  GitSyncStatus,
  GraphData,
  LoadedPluginPackage,
  PluginActionResult,
  ProjectSummary,
  SmartChatTurnInput,
  SmartChatTurnResult,
  SqliteInspectResult,
  SynapseConfig,
  ThemeStatus,
  UserLoginInput,
  UserRegisterInput,
  UserSessionState,
  UserUpdateProfileInput,
  VaultAnalytics,
  VaultMemberStats,
  VaultSnapshot,
} from '../shared/types';

export interface SynapseApi {
  window: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<boolean>;
    close: () => Promise<void>;
  };
  config: {
    get: () => Promise<SynapseConfig>;
    update: (patch: Partial<SynapseConfig>) => Promise<SynapseConfig>;
    pickDirectory: (title?: string, defaultPath?: string) => Promise<string | null>;
    pickJsonFile: (defaultPath?: string) => Promise<string | null>;
    pickImageFile: (defaultPath?: string) => Promise<string | null>;
  };
  theme: {
    getStatus: () => Promise<ThemeStatus>;
    onUpdated: (cb: (status: ThemeStatus) => void) => () => void;
  };
  vault: {
    getSnapshot: () => Promise<VaultSnapshot>;
    readDocument: (filePath: string) => Promise<DocumentData>;
    writeDocument: (filePath: string, content: string) => Promise<{ updatedAt: number }>;
    createDocument: (
      targetFolder: string,
      name: string,
      initialContent?: string
    ) => Promise<DocumentData>;
    createCanvas: (targetFolder: string, name: string) => Promise<DocumentData>;
    inspectSqlite: (filePath: string) => Promise<SqliteInspectResult>;
    checkDataIntegrity: () => Promise<DataIntegrityReport>;
    repairData: () => Promise<DataRepairResult>;
    createFolder: (parentFolder: string, name: string) => Promise<string>;
    deleteEntry: (entryPath: string) => Promise<boolean>;
    renameEntry: (entryPath: string, newName: string) => Promise<string>;
    pasteEntry: (sourcePath: string, targetFolder: string) => Promise<string>;
    getGraph: () => Promise<GraphData>;
    resolveWikilink: (target: string, fromFilePath?: string) => Promise<DocumentData>;
    getPathForFile: (file: File) => string;
    onChanged: (cb: () => void) => () => void;
  };
  vaultLauncher: {
    getState: () => Promise<{ recentVaults: string[]; defaultParentDir: string }>;
    openExisting: (vaultPath?: string) => Promise<{ ok: boolean; error?: string }>;
    createNew: (input: { name: string; parentDir: string }) => Promise<{ ok: boolean; error?: string }>;
    openWindow: (opts?: { clearActive?: boolean; removeVaultPath?: string }) => Promise<void>;
  };
  projects: {
    list: () => Promise<ProjectSummary[]>;
    create: (input: CreateProjectInput) => Promise<ProjectSummary>;
    import: (dirPath?: string) => Promise<{
      ok: boolean;
      canceled?: boolean;
      project?: ProjectSummary;
      projects: ProjectSummary[];
      error?: string;
    }>;
    disconnect: (pcPath: string) => Promise<ProjectSummary[]>;
    delete: (pcPath: string, vaultFolderPath?: string) => Promise<ProjectSummary[]>;
    initSmart: (name: string) => Promise<ProjectSummary>;
    smartChatTurn: (input: SmartChatTurnInput) => Promise<SmartChatTurnResult>;
    checkCli: () => Promise<{ available: boolean; binaryPath: string | null }>;
  };
  terminal: {
    create: (opts?: { cwd?: string; cols?: number; rows?: number }) => Promise<string>;
    write: (sessionId: string, data: string) => Promise<void>;
    resize: (sessionId: string, cols: number, rows: number) => Promise<void>;
    kill: (sessionId: string) => Promise<void>;
    onData: (cb: (payload: { sessionId: string; data: string }) => void) => () => void;
    onExit: (cb: (payload: { sessionId: string; code: number }) => void) => () => void;
  };
  user: {
    getState: () => Promise<UserSessionState>;
    register: (
      input: UserRegisterInput
    ) => Promise<{ ok: boolean; state: UserSessionState; error?: string }>;
    login: (
      input: UserLoginInput
    ) => Promise<{ ok: boolean; state: UserSessionState; error?: string }>;
    logout: () => Promise<UserSessionState>;
    updateProfile: (
      input: UserUpdateProfileInput
    ) => Promise<{ ok: boolean; state: UserSessionState; error?: string }>;
    getAnalytics: (forceRefresh?: boolean) => Promise<VaultAnalytics>;
    getMemberStats: (userId: string) => Promise<VaultMemberStats | null>;
    createMetaVault: (
      remoteUrl: string,
      branch?: string
    ) => Promise<{
      ok: boolean;
      message: string;
      status: GitSyncStatus;
      userState: UserSessionState;
    }>;
  };
  gitSync: {
    getStatus: () => Promise<GitSyncStatus>;
    checkNow: () => Promise<GitSyncStatus>;
    connect: (remoteUrl: string, branch?: string) => Promise<GitSyncActionResult>;
    pull: () => Promise<GitSyncActionResult>;
    push: (options?: string | GitPushOptions) => Promise<GitSyncActionResult>;
    getGraph: () => Promise<GitGraphData>;
    getBranchesOverview: () => Promise<GitBranchesOverview>;
    createBranch: (
      name: string,
      description?: string,
      checkout?: boolean,
      color?: string
    ) => Promise<GitSyncActionResult>;
    checkoutBranch: (name: string) => Promise<GitSyncActionResult>;
    mergeBranch: (sourceBranch: string) => Promise<GitSyncActionResult>;
    deleteBranch: (name: string, force?: boolean) => Promise<GitSyncActionResult>;
    updateBranchMeta: (
      name: string,
      color: string,
      description?: string
    ) => Promise<GitBranchesOverview>;
    restoreCommit: (
      commitHash: string,
      mode?: 'restore-files' | 'new-branch'
    ) => Promise<GitSyncActionResult>;
    exitGitMode: () => Promise<GitSyncActionResult & { userState: UserSessionState }>;
    onStatusUpdated: (cb: (status: GitSyncStatus) => void) => () => void;
  };
  plugins: {
    list: () => Promise<LoadedPluginPackage[]>;
    setEnabled: (pluginId: string, enabled: boolean) => Promise<LoadedPluginPackage[]>;
    installFromUrl: (url: string) => Promise<PluginActionResult>;
    installFromLocal: () => Promise<PluginActionResult>;
    uninstall: (pluginId: string) => Promise<PluginActionResult>;
    createSample: () => Promise<PluginActionResult>;
    saveSettings: (
      pluginId: string,
      settings: Record<string, unknown>
    ) => Promise<Record<string, unknown>>;
    readAsset: (pluginId: string, relPath: string) => Promise<string>;
    openFolder: () => Promise<string>;
    onChanged: (cb: (plugins: LoadedPluginPackage[]) => void) => () => void;
  };
}

const api: SynapseApi = {
  window: {
    minimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
    toggleMaximize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE),
    close: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),
  },
  config: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.CONFIG_GET),
    update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.CONFIG_UPDATE, patch),
    pickDirectory: (title, defaultPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.CONFIG_PICK_DIRECTORY, title, defaultPath),
    pickJsonFile: (defaultPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.CONFIG_PICK_JSON_FILE, defaultPath),
    pickImageFile: (defaultPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.CONFIG_PICK_IMAGE_FILE, defaultPath),
  },
  theme: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.THEME_GET_STATUS),
    onUpdated: (cb) => {
      const listener = (_event: unknown, status: ThemeStatus) => cb(status);
      ipcRenderer.on(IPC_CHANNELS.THEME_UPDATED_EVENT, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.THEME_UPDATED_EVENT, listener);
    },
  },
  vault: {
    getSnapshot: () => ipcRenderer.invoke(IPC_CHANNELS.VAULT_GET_SNAPSHOT),
    readDocument: (filePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_READ_DOCUMENT, filePath),
    writeDocument: (filePath, content) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_WRITE_DOCUMENT, filePath, content),
    createDocument: (targetFolder, name, initialContent) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.VAULT_CREATE_DOCUMENT,
        targetFolder,
        name,
        initialContent
      ),
    createCanvas: (targetFolder, name) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_CREATE_CANVAS, targetFolder, name),
    inspectSqlite: (filePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_INSPECT_SQLITE, filePath),
    checkDataIntegrity: () =>
      ipcRenderer.invoke(IPC_CHANNELS.DATA_CHECK_INTEGRITY),
    repairData: () => ipcRenderer.invoke(IPC_CHANNELS.DATA_REPAIR),
    createFolder: (parentFolder, name) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_CREATE_FOLDER, parentFolder, name),
    deleteEntry: (entryPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_DELETE_ENTRY, entryPath),
    renameEntry: (entryPath, newName) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_RENAME_ENTRY, entryPath, newName),
    pasteEntry: (sourcePath, targetFolder) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_PASTE_ENTRY, sourcePath, targetFolder),
    getGraph: () => ipcRenderer.invoke(IPC_CHANNELS.VAULT_GET_GRAPH),
    resolveWikilink: (target, fromFilePath) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_RESOLVE_WIKILINK, target, fromFilePath),
    getPathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file) || '';
      } catch {
        return '';
      }
    },
    onChanged: (cb) => {
      const listener = () => cb();
      ipcRenderer.on(IPC_CHANNELS.VAULT_CHANGED_EVENT, listener);
      return () => ipcRenderer.removeListener(IPC_CHANNELS.VAULT_CHANGED_EVENT, listener);
    },
  },
  vaultLauncher: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.VAULT_LAUNCHER_GET_STATE),
    openExisting: (vaultPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_LAUNCHER_OPEN_EXISTING, vaultPath),
    createNew: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_LAUNCHER_CREATE_NEW, input),
    openWindow: (opts) =>
      ipcRenderer.invoke(IPC_CHANNELS.VAULT_LAUNCHER_OPEN, opts),
  },
  projects: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_LIST),
    create: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_CREATE, input),
    import: (dirPath) => ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_IMPORT, dirPath),
    disconnect: (pcPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_DISCONNECT, pcPath),
    delete: (pcPath, vaultFolderPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_DELETE, pcPath, vaultFolderPath),
    initSmart: (name) => ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_INIT_SMART, name),
    smartChatTurn: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_SMART_CHAT_TURN, input),
    checkCli: () => ipcRenderer.invoke(IPC_CHANNELS.PROJECTS_CHECK_CLI),
  },
  terminal: {
    create: (opts) => ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_CREATE, opts),
    write: (sessionId, data) =>
      ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_WRITE, sessionId, data),
    resize: (sessionId, cols, rows) =>
      ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_RESIZE, sessionId, cols, rows),
    kill: (sessionId) => ipcRenderer.invoke(IPC_CHANNELS.TERMINAL_KILL, sessionId),
    onData: (cb) => {
      const listener = (
        _event: unknown,
        payload: { sessionId: string; data: string }
      ) => cb(payload);
      ipcRenderer.on(IPC_CHANNELS.TERMINAL_DATA_EVENT, listener);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.TERMINAL_DATA_EVENT, listener);
    },
    onExit: (cb) => {
      const listener = (
        _event: unknown,
        payload: { sessionId: string; code: number }
      ) => cb(payload);
      ipcRenderer.on(IPC_CHANNELS.TERMINAL_EXIT_EVENT, listener);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.TERMINAL_EXIT_EVENT, listener);
    },
  },
  user: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.USER_GET_STATE),
    register: (input) => ipcRenderer.invoke(IPC_CHANNELS.USER_REGISTER, input),
    login: (input) => ipcRenderer.invoke(IPC_CHANNELS.USER_LOGIN, input),
    logout: () => ipcRenderer.invoke(IPC_CHANNELS.USER_LOGOUT),
    updateProfile: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.USER_UPDATE_PROFILE, input),
    getAnalytics: (forceRefresh = false) =>
      ipcRenderer.invoke(IPC_CHANNELS.USER_GET_ANALYTICS, forceRefresh),
    getMemberStats: (userId) =>
      ipcRenderer.invoke(IPC_CHANNELS.USER_GET_MEMBER_STATS, userId),
    createMetaVault: (remoteUrl, branch) =>
      ipcRenderer.invoke(IPC_CHANNELS.META_VAULT_CREATE, remoteUrl, branch),
  },
  gitSync: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_GET_STATUS),
    checkNow: () => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_CHECK_NOW),
    connect: (remoteUrl, branch) =>
      ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_CONNECT, remoteUrl, branch),
    pull: () => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_PULL),
    push: (options) => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_PUSH, options),
    getGraph: () => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_GET_GRAPH),
    getBranchesOverview: () =>
      ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_GET_BRANCHES),
    createBranch: (name, description, checkout = true, color) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.GIT_SYNC_CREATE_BRANCH,
        name,
        description,
        checkout,
        color
      ),
    checkoutBranch: (name) =>
      ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_CHECKOUT_BRANCH, name),
    mergeBranch: (sourceBranch) =>
      ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_MERGE_BRANCH, sourceBranch),
    deleteBranch: (name, force = false) =>
      ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_DELETE_BRANCH, name, force),
    updateBranchMeta: (name, color, description) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.GIT_SYNC_UPDATE_BRANCH_META,
        name,
        color,
        description
      ),
    restoreCommit: (commitHash, mode) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.GIT_SYNC_RESTORE_COMMIT,
        commitHash,
        mode
      ),
    exitGitMode: () => ipcRenderer.invoke(IPC_CHANNELS.GIT_SYNC_EXIT_MODE),
    onStatusUpdated: (cb) => {
      const listener = (_event: unknown, status: GitSyncStatus) => cb(status);
      ipcRenderer.on(IPC_CHANNELS.GIT_SYNC_STATUS_EVENT, listener);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.GIT_SYNC_STATUS_EVENT, listener);
    },
  },
  plugins: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_LIST),
    setEnabled: (pluginId, enabled) =>
      ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_SET_ENABLED, pluginId, enabled),
    installFromUrl: (url) =>
      ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_INSTALL_URL, url),
    installFromLocal: () => ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_INSTALL_LOCAL),
    uninstall: (pluginId) =>
      ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_UNINSTALL, pluginId),
    createSample: () => ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_CREATE_SAMPLE),
    saveSettings: (pluginId, settings) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.PLUGINS_SAVE_SETTINGS,
        pluginId,
        settings
      ),
    readAsset: (pluginId, relPath) =>
      ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_READ_ASSET, pluginId, relPath),
    openFolder: () => ipcRenderer.invoke(IPC_CHANNELS.PLUGINS_OPEN_FOLDER),
    onChanged: (cb) => {
      const listener = (_event: unknown, plugins: LoadedPluginPackage[]) =>
        cb(plugins);
      ipcRenderer.on(IPC_CHANNELS.PLUGINS_CHANGED_EVENT, listener);
      return () =>
        ipcRenderer.removeListener(IPC_CHANNELS.PLUGINS_CHANGED_EVENT, listener);
    },
  },
};

contextBridge.exposeInMainWorld('synapse', api);
