import { app, BrowserWindow, nativeImage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { registerIpcHandlers } from './ipc-router';
import { AntigravityService } from './services/antigravity-service';
import { ConfigService } from './services/config-service';
import { GitSyncService } from './services/git-sync-service';
import { PluginService } from './services/plugin-service';
import { ProjectService } from './services/project-service';
import { TerminalService } from './services/terminal-service';
import { ThemeService } from './services/theme-service';
import { UserService } from './services/user-service';
import { VaultService } from './services/vault-service';

let mainWindow: BrowserWindow | null = null;
let launcherWindow: BrowserWindow | null = null;

const services = {
  configService: new ConfigService(),
  themeService: new ThemeService(),
  vaultService: new VaultService(),
  projectService: new ProjectService(),
  antigravityService: new AntigravityService(),
  terminalService: new TerminalService(),
  userService: new UserService(),
  gitSyncService: new GitSyncService(),
  pluginService: new PluginService(),
};

// Suporte nativo fluido para Wayland / Hyprland no Arch Linux (Omarchy)
app.commandLine.appendSwitch('ozone-platform-hint', 'auto');

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '..', 'assets', 'logo.png'),
    path.join(process.cwd(), 'assets', 'logo.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function createMainWindow(): void {
  const iconPath = resolveAppIconPath();
  const appIcon = iconPath ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 680,
    minHeight: 480,
    frame: false, // Frameless limpa para Hyprland / Omarchy
    backgroundColor: '#060a13',
    title: 'Synapse',
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  const indexHtml = path.join(__dirname, '..', 'renderer', 'index.html');
  void mainWindow.loadFile(indexHtml);

  // Mantém o zoom nativo do Chromium fixo em 1:1 para o zoom inteligente (Documento vs Menus) do Synapse
  mainWindow.webContents.on('did-finish-load', () => {
    void mainWindow?.webContents.setVisualZoomLevelLimits(1, 1);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createLauncherWindow(): void {
  if (launcherWindow && !launcherWindow.isDestroyed()) {
    launcherWindow.focus();
    return;
  }
  const iconPath = resolveAppIconPath();
  const appIcon = iconPath ? nativeImage.createFromPath(iconPath) : undefined;

  launcherWindow = new BrowserWindow({
    width: 760,
    height: 510,
    minWidth: 620,
    minHeight: 440,
    frame: false,
    backgroundColor: '#060a13',
    title: 'Synapse — Selecionar Cofre',
    icon: appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  const launcherHtml = path.join(__dirname, '..', 'renderer', 'vault-launcher.html');
  void launcherWindow.loadFile(launcherHtml);

  launcherWindow.webContents.on('did-finish-load', () => {
    void launcherWindow?.webContents.setVisualZoomLevelLimits(1, 1);
  });

  launcherWindow.on('closed', () => {
    launcherWindow = null;
  });
}

app.whenReady().then(() => {
  registerIpcHandlers(() => mainWindow ?? launcherWindow, services, {
    onVaultSelectedFromLauncher: () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        createMainWindow();
      } else {
        mainWindow.focus();
      }
      if (launcherWindow && !launcherWindow.isDestroyed()) {
        launcherWindow.close();
      }
    },
    onOpenVaultLauncher: () => {
      createLauncherWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close();
      }
    },
  });

  if (services.configService.hasRegisteredVault()) {
    createMainWindow();
  } else {
    createLauncherWindow();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (services.configService.hasRegisteredVault()) {
        createMainWindow();
      } else {
        createLauncherWindow();
      }
    }
  });
});

app.on('window-all-closed', () => {
  services.themeService.dispose();
  services.vaultService.disposeWatcher();
  services.terminalService.disposeAll();
  services.gitSyncService.dispose();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
