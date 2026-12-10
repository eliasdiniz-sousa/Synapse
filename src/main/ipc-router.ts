import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IPC_CHANNELS } from '../shared/ipc-channels';
import type {
  CreateProjectInput,
  GitPushOptions,
  GitSyncStatus,
  LoadedPluginPackage,
  PluginActionResult,
  SmartChatTurnInput,
  SynapseConfig,
  UserLoginInput,
  UserRegisterInput,
  UserUpdateProfileInput,
} from '../shared/types';
import { AntigravityService } from './services/antigravity-service';
import { ConfigService } from './services/config-service';
import { GitSyncService } from './services/git-sync-service';
import { PluginService } from './services/plugin-service';
import { ProjectService } from './services/project-service';
import { TerminalService } from './services/terminal-service';
import { ThemeService } from './services/theme-service';
import { UserService } from './services/user-service';
import { VaultDbService } from './services/vault-db-service';
import { VaultService } from './services/vault-service';

export interface MainServices {
  configService: ConfigService;
  themeService: ThemeService;
  vaultService: VaultService;
  projectService: ProjectService;
  antigravityService: AntigravityService;
  terminalService: TerminalService;
  userService: UserService;
  gitSyncService: GitSyncService;
  pluginService: PluginService;
}

export function registerIpcHandlers(
  getMainWindow: () => BrowserWindow | null,
  services: MainServices,
  hooks?: {
    onVaultSelectedFromLauncher?: () => void;
    onOpenVaultLauncher?: () => void;
  }
): void {
  const {
    configService,
    themeService,
    vaultService,
    projectService,
    antigravityService,
    terminalService,
    userService,
    gitSyncService,
    pluginService,
  } = services;

  const broadcastGitSyncStatus = (status: GitSyncStatus) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.GIT_SYNC_STATUS_EVENT, status);
    }
  };

  const broadcastVaultChanged = () => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.VAULT_CHANGED_EVENT);
    }
  };

  const rebindWatchers = () => {
    const cfg = configService.get();
    const status = themeService.syncWatchers(cfg);
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.THEME_UPDATED_EVENT, status);
    }
    vaultService.watchVault(cfg.vaultPath, broadcastVaultChanged);
  };

  themeService.onThemeChange((status) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.THEME_UPDATED_EVENT, status);
    }
  });

  // Controles de janela frameless
  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, () => {
    getMainWindow()?.minimize();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, () => {
    const win = getMainWindow();
    if (!win) return false;
    if (win.isMaximized()) {
      win.unmaximize();
      return false;
    }
    win.maximize();
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, () => {
    getMainWindow()?.close();
  });

  // Configuracoes
  ipcMain.handle(IPC_CHANNELS.CONFIG_GET, () => {
    const cfg = configService.get();
    vaultService.watchVault(cfg.vaultPath, broadcastVaultChanged);
    gitSyncService.syncSchedule(() => configService.get(), broadcastGitSyncStatus);
    return cfg;
  });

  ipcMain.handle(
    IPC_CHANNELS.CONFIG_UPDATE,
    (_event, patch: Partial<SynapseConfig>) => {
      const prev = configService.get();
      const next = configService.update(patch);
      if (
        prev.themeMode !== next.themeMode ||
        prev.themeJsonPath !== next.themeJsonPath ||
        prev.syncOmarchyTheme !== next.syncOmarchyTheme ||
        JSON.stringify(prev.themeColorOverrides ?? {}) !==
          JSON.stringify(next.themeColorOverrides ?? {}) ||
        prev.vaultPath !== next.vaultPath
      ) {
        rebindWatchers();
      }
      if (
        prev.gitSyncEnabled !== next.gitSyncEnabled ||
        prev.gitSyncRemoteUrl !== next.gitSyncRemoteUrl ||
        prev.gitSyncBranch !== next.gitSyncBranch ||
        prev.gitSyncIntervalSec !== next.gitSyncIntervalSec ||
        prev.vaultPath !== next.vaultPath
      ) {
        gitSyncService.syncSchedule(() => configService.get(), broadcastGitSyncStatus);
      }
      return next;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.CONFIG_PICK_DIRECTORY,
    async (_event, title?: string, defaultPath?: string) => {
      const win = getMainWindow();
      const res = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
        title: title ?? 'Selecionar Diretorio',
        defaultPath,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.CONFIG_PICK_IMAGE_FILE,
    async (_event, defaultPath?: string) => {
      const win = getMainWindow();
      const res = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
        title: 'Selecionar Imagem para o Canvas',
        defaultPath,
        filters: [
          {
            name: 'Imagens',
            extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'],
          },
        ],
        properties: ['openFile'],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.CONFIG_PICK_JSON_FILE,
    async (_event, defaultPath?: string) => {
      const win = getMainWindow();
      const res = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
        title: 'Selecionar Arquivo JSON de Tema',
        defaultPath,
        filters: [{ name: 'Tema JSON', extensions: ['json'] }],
        properties: ['openFile'],
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    }
  );

  // Temas
  ipcMain.handle(IPC_CHANNELS.THEME_GET_STATUS, () => {
    const cfg = configService.get();
    return themeService.syncWatchers(cfg);
  });

  // Cofre & Arquivos .md
  ipcMain.handle(IPC_CHANNELS.VAULT_GET_SNAPSHOT, () => {
    const cfg = configService.get();
    return vaultService.getSnapshot(cfg.vaultPath);
  });

  ipcMain.handle(IPC_CHANNELS.VAULT_READ_DOCUMENT, (_event, filePath: string) => {
    const cfg = configService.get();
    return vaultService.readDocument(filePath, cfg.vaultPath);
  });

  ipcMain.handle(
    IPC_CHANNELS.VAULT_WRITE_DOCUMENT,
    (_event, filePath: string, content: string) => {
      const cfg = configService.get();
      const res = vaultService.writeDocument(filePath, content);
      const rel = filePath.startsWith(cfg.vaultPath)
        ? filePath.slice(cfg.vaultPath.length + 1)
        : filePath;
      userService.recordDocumentEdit(cfg.vaultPath, filePath, rel);
      gitSyncService.scheduleAutoPush(
        () => configService.get(),
        () => userService.getActiveGitAuthor(configService.get().vaultPath),
        broadcastGitSyncStatus
      );
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.VAULT_CREATE_DOCUMENT,
    (_event, targetFolder: string, name: string, initialContent?: string) => {
      const cfg = configService.get();
      const folder = targetFolder || cfg.vaultPath;
      const res = vaultService.createDocument(folder, name, initialContent);
      userService.recordDocumentEdit(cfg.vaultPath, res.path, res.relativePath);
      gitSyncService.scheduleAutoPush(
        () => configService.get(),
        () => userService.getActiveGitAuthor(configService.get().vaultPath),
        broadcastGitSyncStatus
      );
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.VAULT_CREATE_CANVAS,
    (_event, targetFolder: string, name: string) => {
      const cfg = configService.get();
      const folder = targetFolder || cfg.vaultPath;
      const res = vaultService.createCanvas(folder, name);
      userService.recordDocumentEdit(cfg.vaultPath, res.path, res.relativePath);
      gitSyncService.scheduleAutoPush(
        () => configService.get(),
        () => userService.getActiveGitAuthor(configService.get().vaultPath),
        broadcastGitSyncStatus
      );
      return res;
    }
  );

  const vaultDbInspector = new VaultDbService();
  ipcMain.handle(
    IPC_CHANNELS.VAULT_INSPECT_SQLITE,
    (_event, filePath: string) => {
      return vaultDbInspector.inspectSqliteFile(filePath);
    }
  );

  ipcMain.handle(IPC_CHANNELS.DATA_CHECK_INTEGRITY, () => {
    return vaultDbInspector.checkIntegrity(configService.get().vaultPath);
  });

  ipcMain.handle(IPC_CHANNELS.DATA_REPAIR, () => {
    const res = vaultDbInspector.repairDatabase(configService.get().vaultPath);
    broadcastVaultChanged();
    return res;
  });

  ipcMain.handle(
    IPC_CHANNELS.VAULT_CREATE_FOLDER,
    (_event, parentFolder: string, name: string) => {
      const cfg = configService.get();
      const folder = parentFolder || cfg.vaultPath;
      return vaultService.createFolder(folder, name);
    }
  );

  ipcMain.handle(IPC_CHANNELS.VAULT_DELETE_ENTRY, (_event, entryPath: string) => {
    const cfg = configService.get();
    vaultService.deleteEntry(entryPath, [cfg.vaultPath, cfg.projectsPcPath]);
    return true;
  });

  ipcMain.handle(
    IPC_CHANNELS.VAULT_RENAME_ENTRY,
    (_event, entryPath: string, newName: string) => {
      return vaultService.renameEntry(entryPath, newName);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.VAULT_PASTE_ENTRY,
    (_event, sourcePath: string, targetFolder: string) => {
      const cfg = configService.get();
      return vaultService.pasteEntry(sourcePath, targetFolder || cfg.vaultPath);
    }
  );

  ipcMain.handle(IPC_CHANNELS.VAULT_GET_GRAPH, () => {
    const cfg = configService.get();
    return vaultService.getGraphData(cfg.vaultPath);
  });

  ipcMain.handle(
    IPC_CHANNELS.VAULT_RESOLVE_WIKILINK,
    (_event, target: string, fromFilePath?: string) => {
      const cfg = configService.get();
      return vaultService.resolveOrCreateWikilink(
        cfg.vaultPath,
        target,
        fromFilePath
      );
    }
  );

  // Projetos & Smart Project
  ipcMain.handle(IPC_CHANNELS.PROJECTS_LIST, () => {
    const cfg = configService.get();
    return projectService.listProjects(cfg);
  });

  ipcMain.handle(
    IPC_CHANNELS.PROJECTS_CREATE,
    (_event, input: CreateProjectInput) => {
      const cfg = configService.get();
      const created = projectService.createProject(cfg, input);
      const prevDisc = cfg.disconnectedProjects ?? [];
      if (prevDisc.some((p) => path.resolve(p) === path.resolve(created.pcPath))) {
        configService.update({
          disconnectedProjects: prevDisc.filter(
            (p) => path.resolve(p) !== path.resolve(created.pcPath)
          ),
        });
      }
      return created;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PROJECTS_IMPORT,
    async (_event, rawDirPath?: string) => {
      const cfg = configService.get();
      let targetDir = rawDirPath?.trim() || '';
      if (!targetDir) {
        const win = getMainWindow();
        const picked = await dialog.showOpenDialog(win ?? undefined!, {
          properties: ['openDirectory'],
          title: 'Selecionar diretório do projeto para importar',
        });
        if (picked.canceled || picked.filePaths.length === 0) {
          return {
            ok: false,
            canceled: true,
            projects: projectService.listProjects(cfg),
          };
        }
        targetDir = picked.filePaths[0];
      }

      try {
        const project = projectService.importProject(cfg, targetDir);
        const resolved = path.resolve(project.pcPath);
        const nextImported = Array.from(
          new Set([
            ...(cfg.importedProjects ?? []).map((p) => path.resolve(p)),
            resolved,
          ])
        );
        const nextDisconnected = (cfg.disconnectedProjects ?? []).filter(
          (p) => path.resolve(p) !== resolved
        );
        const updatedCfg = configService.update({
          importedProjects: nextImported,
          disconnectedProjects: nextDisconnected,
        });
        broadcastVaultChanged();
        return {
          ok: true,
          project,
          projects: projectService.listProjects(updatedCfg),
        };
      } catch (err) {
        return {
          ok: false,
          projects: projectService.listProjects(cfg),
          error: (err as Error).message,
        };
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PROJECTS_DISCONNECT,
    (_event, pcPath: string) => {
      const cfg = configService.get();
      const resolved = path.resolve(pcPath);
      const next = Array.from(
        new Set([...(cfg.disconnectedProjects ?? []).map((p) => path.resolve(p)), resolved])
      );
      const nextImported = (cfg.importedProjects ?? []).filter(
        (p) => path.resolve(p) !== resolved
      );
      const updatedCfg = configService.update({
        disconnectedProjects: next,
        importedProjects: nextImported,
      });
      return projectService.listProjects(updatedCfg);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PROJECTS_DELETE,
    (_event, pcPath: string, vaultFolderPath?: string) => {
      const cfg = configService.get();
      projectService.deleteProject(cfg, pcPath, vaultFolderPath);
      const resolved = path.resolve(pcPath);
      const prevDisc = cfg.disconnectedProjects ?? [];
      const nextDisc = prevDisc.filter((p) => path.resolve(p) !== resolved);
      const prevImp = cfg.importedProjects ?? [];
      const nextImp = prevImp.filter((p) => path.resolve(p) !== resolved);
      const updatedCfg =
        nextDisc.length !== prevDisc.length || nextImp.length !== prevImp.length
          ? configService.update({
              disconnectedProjects: nextDisc,
              importedProjects: nextImp,
            })
          : cfg;
      broadcastVaultChanged();
      return projectService.listProjects(updatedCfg);
    }
  );

  ipcMain.handle(IPC_CHANNELS.PROJECTS_INIT_SMART, (_event, name: string) => {
    const cfg = configService.get();
    return projectService.initSmartProject(cfg, name);
  });

  ipcMain.handle(
    IPC_CHANNELS.PROJECTS_SMART_CHAT_TURN,
    async (_event, input: SmartChatTurnInput) => {
      const cfg = configService.get();
      return antigravityService.runSmartChatTurn(cfg, input);
    }
  );

  ipcMain.handle(IPC_CHANNELS.PROJECTS_CHECK_CLI, () => {
    const cfg = configService.get();
    return antigravityService.checkCliStatus(cfg);
  });

  // Terminal Integrado (PTY)
  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_CREATE,
    (_event, opts?: { cwd?: string; cols?: number; rows?: number }) => {
      const cfg = configService.get();
      return terminalService.createSession(
        {
          cwd: opts?.cwd || cfg.vaultPath,
          cols: opts?.cols,
          rows: opts?.rows,
        },
        {
          onData: (sessionId, data) => {
            const win = getMainWindow();
            if (win && !win.isDestroyed()) {
              win.webContents.send(IPC_CHANNELS.TERMINAL_DATA_EVENT, {
                sessionId,
                data,
              });
            }
          },
          onExit: (sessionId, code) => {
            const win = getMainWindow();
            if (win && !win.isDestroyed()) {
              win.webContents.send(IPC_CHANNELS.TERMINAL_EXIT_EVENT, {
                sessionId,
                code,
              });
            }
          },
        }
      );
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_WRITE,
    (_event, sessionId: string, data: string) => {
      terminalService.write(sessionId, data);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.TERMINAL_RESIZE,
    (_event, sessionId: string, cols: number, rows: number) => {
      terminalService.resize(sessionId, cols, rows);
    }
  );

  ipcMain.handle(IPC_CHANNELS.TERMINAL_KILL, (_event, sessionId: string) => {
    terminalService.kill(sessionId);
  });

  // Usuário local por cofre (SQLite Data) & Estatísticas em cache
  ipcMain.handle(IPC_CHANNELS.USER_GET_STATE, () => {
    return userService.getState(configService.get().vaultPath);
  });

  ipcMain.handle(
    IPC_CHANNELS.USER_REGISTER,
    (_event, input: UserRegisterInput) => {
      const cfg = configService.get();
      const res = userService.register(cfg.vaultPath, input);
      if (res.ok && res.state.isMetaVault) {
        userService.assignExistingDocumentsToUser(cfg.vaultPath, vaultService);
      }
      return res;
    }
  );

  ipcMain.handle(IPC_CHANNELS.USER_LOGIN, (_event, input: UserLoginInput) => {
    const cfg = configService.get();
    const res = userService.login(cfg.vaultPath, input);
    if (res.ok && res.state.isMetaVault) {
      userService.assignExistingDocumentsToUser(cfg.vaultPath, vaultService);
    }
    return res;
  });

  ipcMain.handle(IPC_CHANNELS.USER_LOGOUT, () => {
    return userService.logout(configService.get().vaultPath);
  });

  ipcMain.handle(
    IPC_CHANNELS.USER_UPDATE_PROFILE,
    (_event, input: UserUpdateProfileInput) => {
      return userService.updateProfile(configService.get().vaultPath, input);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.USER_GET_ANALYTICS,
    (_event, forceRefresh = false) => {
      return userService.getAnalytics(
        configService.get().vaultPath,
        vaultService,
        Boolean(forceRefresh)
      );
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.USER_GET_MEMBER_STATS,
    (_event, userId: string) => {
      return userService.getMemberStats(configService.get().vaultPath, userId);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.META_VAULT_CREATE,
    async (_event, remoteUrl: string, branch?: string) => {
      const cfg = configService.get();
      const targetBranch = (branch ?? cfg.gitSyncBranch).trim() || 'main';
      const res = await gitSyncService.connectRepository(
        cfg.vaultPath,
        remoteUrl,
        targetBranch
      );
      if (!res.ok) {
        return {
          ok: false,
          message: res.message,
          status: res.status,
          userState: userService.getState(cfg.vaultPath),
        };
      }

      const userState = userService.enableMetaVault(
        cfg.vaultPath,
        remoteUrl.trim(),
        targetBranch
      );
      userService.assignExistingDocumentsToUser(cfg.vaultPath, vaultService);
      configService.update({
        gitSyncEnabled: true,
        gitSyncRemoteUrl: remoteUrl.trim(),
        gitSyncBranch: targetBranch,
      });
      gitSyncService.syncSchedule(() => configService.get(), broadcastGitSyncStatus);
      broadcastGitSyncStatus(res.status);
      return {
        ok: true,
        message: 'Meta Cofre criado com sucesso! Login local e Git ativados.',
        status: res.status,
        userState,
      };
    }
  );

  // Sincronização Git / GitHub
  ipcMain.handle(IPC_CHANNELS.GIT_SYNC_GET_STATUS, () => {
    return gitSyncService.getCachedStatus(configService.get());
  });

  ipcMain.handle(IPC_CHANNELS.GIT_SYNC_CHECK_NOW, async () => {
    const status = await gitSyncService.checkStatus(configService.get(), true);
    broadcastGitSyncStatus(status);
    return status;
  });

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_CONNECT,
    async (_event, remoteUrl: string, branch?: string) => {
      const cfg = configService.get();
      const res = await gitSyncService.connectRepository(
        cfg.vaultPath,
        remoteUrl,
        branch ?? cfg.gitSyncBranch
      );
      if (res.ok) {
        configService.update({
          gitSyncEnabled: true,
          gitSyncRemoteUrl: remoteUrl.trim(),
          gitSyncBranch: (branch ?? cfg.gitSyncBranch).trim() || 'main',
        });
        gitSyncService.syncSchedule(() => configService.get(), broadcastGitSyncStatus);
      }
      broadcastGitSyncStatus(res.status);
      return res;
    }
  );

  ipcMain.handle(IPC_CHANNELS.GIT_SYNC_PULL, async () => {
    const res = await gitSyncService.pull(configService.get());
    broadcastGitSyncStatus(res.status);
    if (res.ok) broadcastVaultChanged();
    return res;
  });

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_PUSH,
    async (_event, options?: string | GitPushOptions) => {
      const cfg = configService.get();
      const pushTitle =
        typeof options === 'string'
          ? options
          : options?.title?.trim() || 'Sincronização Synapse';
      const res = await gitSyncService.push(
        cfg,
        userService.getActiveGitAuthor(cfg.vaultPath),
        options,
        () => userService.recordPush(cfg.vaultPath, pushTitle)
      );
      if (res.ok && res.status.branch && res.status.branch !== cfg.gitSyncBranch) {
        configService.update({ gitSyncBranch: res.status.branch });
      }
      broadcastGitSyncStatus(res.status);
      return res;
    }
  );

  ipcMain.handle(IPC_CHANNELS.GIT_SYNC_GET_GRAPH, async () => {
    return gitSyncService.getGitGraph(configService.get().vaultPath);
  });

  ipcMain.handle(IPC_CHANNELS.GIT_SYNC_GET_BRANCHES, async () => {
    return gitSyncService.getBranchesOverview(configService.get().vaultPath);
  });

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_CREATE_BRANCH,
    async (
      _event,
      name: string,
      description?: string,
      checkout = true,
      color?: string
    ) => {
      const cfg = configService.get();
      const res = await gitSyncService.createBranch(
        cfg,
        name,
        description,
        checkout,
        color
      );
      if (res.ok && checkout && res.status.branch) {
        configService.update({ gitSyncBranch: res.status.branch });
      }
      broadcastGitSyncStatus(res.status);
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_CHECKOUT_BRANCH,
    async (_event, name: string) => {
      const res = await gitSyncService.checkoutBranch(configService.get(), name);
      if (res.ok) {
        configService.update({ gitSyncBranch: name });
        broadcastVaultChanged();
      }
      broadcastGitSyncStatus(res.status);
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_MERGE_BRANCH,
    async (_event, sourceBranch: string) => {
      const res = await gitSyncService.mergeBranch(
        configService.get(),
        sourceBranch
      );
      if (res.ok) broadcastVaultChanged();
      broadcastGitSyncStatus(res.status);
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_DELETE_BRANCH,
    async (_event, name: string, force = false) => {
      const res = await gitSyncService.deleteBranch(
        configService.get(),
        name,
        Boolean(force)
      );
      broadcastGitSyncStatus(res.status);
      return res;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_UPDATE_BRANCH_META,
    async (_event, name: string, color: string, description?: string) => {
      const cfg = configService.get();
      const overview = await gitSyncService.updateBranchMeta(
        cfg.vaultPath,
        name,
        color,
        description
      );
      broadcastGitSyncStatus(await gitSyncService.checkStatus(cfg, false));
      return overview;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.GIT_SYNC_RESTORE_COMMIT,
    async (
      _event,
      commitHash: string,
      mode: 'restore-files' | 'new-branch' = 'restore-files'
    ) => {
      const cfg = configService.get();
      const result = await gitSyncService.restoreToCommit(cfg, commitHash, mode);
      broadcastGitSyncStatus(result.status);
      return result;
    }
  );

  ipcMain.handle(IPC_CHANNELS.VAULT_LAUNCHER_GET_STATE, () => {
    const cfg = configService.get();
    const docsDir = path.join(os.homedir(), 'Documents');
    const defaultParentDir = fs.existsSync(docsDir) ? docsDir : os.homedir();
    return {
      recentVaults: (cfg.recentVaults ?? []).filter((p) => fs.existsSync(p)),
      defaultParentDir,
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.VAULT_LAUNCHER_OPEN_EXISTING,
    async (_event, vaultPath?: string) => {
      try {
        let target = vaultPath?.trim() || '';
        if (!target) {
          const win = getMainWindow();
          const res = await dialog.showOpenDialog(win ?? undefined!, {
            properties: ['openDirectory'],
            title: 'Selecionar pasta do Cofre',
          });
          if (res.canceled || res.filePaths.length === 0) {
            return { ok: false, error: 'Seleção cancelada.' };
          }
          target = res.filePaths[0];
        }
        const resolved = path.resolve(target);
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
          return { ok: false, error: 'Pasta selecionada não encontrada.' };
        }
        configService.update({ vaultPath: resolved });
        hooks?.onVaultSelectedFromLauncher?.();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.VAULT_LAUNCHER_CREATE_NEW,
    (_event, input: { name: string; parentDir: string }) => {
      try {
        const cleanName = input.name.trim().replace(/[/\\:*?"<>|]/g, '-');
        if (!cleanName) {
          return { ok: false, error: 'Informe um nome válido para o cofre.' };
        }
        const parent = path.resolve(input.parentDir?.trim() || os.homedir());
        const targetDir = path.join(parent, cleanName);
        fs.mkdirSync(targetDir, { recursive: true });
        const entries = fs.readdirSync(targetDir);
        if (entries.length === 0) {
          fs.writeFileSync(
            path.join(targetDir, 'Boas-vindas.md'),
            `---\ntipo: nota\ntags: [synapse]\n---\n\n# ${cleanName}\n\nBem-vindo ao seu novo cofre no **Synapse**!\n`,
            'utf-8'
          );
        }
        configService.update({ vaultPath: targetDir });
        hooks?.onVaultSelectedFromLauncher?.();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.VAULT_LAUNCHER_OPEN,
    (
      _event,
      opts?: { clearActive?: boolean; removeVaultPath?: string }
    ) => {
      const cfg = configService.get();
      let nextRecent = cfg.recentVaults ?? [];
      if (opts?.removeVaultPath) {
        const target = path.resolve(opts.removeVaultPath);
        nextRecent = nextRecent.filter((p) => path.resolve(p) !== target);
      }
      configService.update({
        vaultPath: opts?.clearActive ? '' : cfg.vaultPath,
        recentVaults: nextRecent,
      });
      hooks?.onOpenVaultLauncher?.();
    }
  );

  ipcMain.handle(IPC_CHANNELS.GIT_SYNC_EXIT_MODE, async () => {
    const cfg = configService.get();
    try {
      const status = gitSyncService.exitGitMode(cfg.vaultPath);
      const userState = userService.disableMetaVault(cfg.vaultPath);
      configService.update({
        gitSyncEnabled: false,
        gitSyncRemoteUrl: '',
        gitSyncBranch: 'main',
        gitSyncAutoPullOnOpen: false,
        gitSyncAutoPushOnSave: false,
      });
      gitSyncService.syncSchedule(
        () => configService.get(),
        broadcastGitSyncStatus
      );
      broadcastGitSyncStatus(status);
      broadcastVaultChanged();
      return {
        ok: true,
        status,
        userState,
        message: 'Modo Git desativado. O cofre voltou ao estado local padrão.',
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        status: gitSyncService.getCachedStatus(cfg),
        userState: userService.getState(cfg.vaultPath),
        message: `Erro ao sair do modo Git: ${msg}`,
        error: msg,
      };
    }
  });

  // Sistema de Plugins (TS / CSS / HTML)
  const broadcastPluginsChanged = (plugins: LoadedPluginPackage[]) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.PLUGINS_CHANGED_EVENT, plugins);
    }
  };

  ipcMain.handle(IPC_CHANNELS.PLUGINS_LIST, () => {
    return pluginService.listPlugins();
  });

  ipcMain.handle(
    IPC_CHANNELS.PLUGINS_SET_ENABLED,
    (_event, pluginId: string, enabled: boolean) => {
      const plugins = pluginService.setPluginEnabled(pluginId, enabled);
      broadcastPluginsChanged(plugins);
      return plugins;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PLUGINS_INSTALL_URL,
    async (_event, url: string): Promise<PluginActionResult> => {
      const res = await pluginService.installFromUrl(url);
      if (res.ok) broadcastPluginsChanged(res.plugins);
      return res;
    }
  );

  ipcMain.handle(IPC_CHANNELS.PLUGINS_INSTALL_LOCAL, async () => {
    const win = getMainWindow();
    const picked = await dialog.showOpenDialog(win ?? undefined!, {
      properties: ['openDirectory'],
      title: 'Selecionar pasta do Plugin (contendo manifest.json)',
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return {
        ok: false,
        plugins: pluginService.listPlugins(),
        message: 'Seleção cancelada.',
      };
    }
    const res = pluginService.installFromLocalFolder(picked.filePaths[0]);
    if (res.ok) broadcastPluginsChanged(res.plugins);
    return res;
  });

  ipcMain.handle(
    IPC_CHANNELS.PLUGINS_UNINSTALL,
    (_event, pluginId: string) => {
      const res = pluginService.uninstallPlugin(pluginId);
      if (res.ok) broadcastPluginsChanged(res.plugins);
      return res;
    }
  );

  ipcMain.handle(IPC_CHANNELS.PLUGINS_CREATE_SAMPLE, () => {
    const res = pluginService.createSamplePlugin();
    if (res.ok) broadcastPluginsChanged(res.plugins);
    return res;
  });

  ipcMain.handle(
    IPC_CHANNELS.PLUGINS_SAVE_SETTINGS,
    (_event, pluginId: string, settings: Record<string, unknown>) => {
      return pluginService.savePluginSettings(pluginId, settings);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PLUGINS_READ_ASSET,
    (_event, pluginId: string, relPath: string) => {
      return pluginService.readPluginAsset(pluginId, relPath);
    }
  );

  ipcMain.handle(IPC_CHANNELS.PLUGINS_OPEN_FOLDER, async () => {
    await shell.openPath(pluginService.getPluginsDir());
    return pluginService.getPluginsDir();
  });
}
