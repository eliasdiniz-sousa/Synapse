import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  LoadedPluginPackage,
  PluginActionResult,
  PluginManifest,
} from '../../shared/types';

const execFileAsync = promisify(execFile);

function getNodeRequire(): NodeRequire {
  const base =
    typeof __filename === 'string' && __filename
      ? __filename
      : path.join(process.cwd(), 'package.json');
  return createRequire(base);
}

interface PluginsStateFile {
  enabled: Record<string, boolean>;
}

const PLUGIN_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export class PluginService {
  private readonly pluginsDir: string;
  private readonly stateFilePath: string;

  constructor(customConfigDir?: string) {
    const baseDir =
      customConfigDir ?? path.join(os.homedir(), '.config', 'synapse');
    this.pluginsDir = path.join(baseDir, 'plugins');
    this.stateFilePath = path.join(baseDir, 'plugins-state.json');
  }

  public getPluginsDir(): string {
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    return this.pluginsDir;
  }

  private validatePluginId(id: string): string {
    const clean = id.trim();
    if (!PLUGIN_ID_REGEX.test(clean)) {
      throw new Error(`ID de plugin inválido: "${id}".`);
    }
    return clean;
  }

  private readState(): PluginsStateFile {
    try {
      if (!fs.existsSync(this.stateFilePath)) {
        return { enabled: {} };
      }
      const parsed = JSON.parse(
        fs.readFileSync(this.stateFilePath, 'utf-8')
      ) as Partial<PluginsStateFile>;
      return { enabled: { ...(parsed.enabled ?? {}) } };
    } catch {
      return { enabled: {} };
    }
  }

  private writeState(state: PluginsStateFile): void {
    fs.mkdirSync(path.dirname(this.stateFilePath), { recursive: true });
    fs.writeFileSync(
      this.stateFilePath,
      JSON.stringify(state, null, 2),
      'utf-8'
    );
  }

  private transpileSource(filePath: string, source: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const loader = ext === '.tsx' ? 'tsx' : ext === '.ts' ? 'ts' : 'js';
    const nodeRequire = getNodeRequire();

    try {
      const esbuild = nodeRequire('esbuild') as {
        transformSync: (
          code: string,
          opts: { loader: string; format: string; target: string }
        ) => { code: string };
      };
      return esbuild.transformSync(source, {
        loader,
        format: 'cjs',
        target: 'es2022',
      }).code;
    } catch (esbuildErr) {
      if (loader === 'ts' || loader === 'tsx') {
        try {
          const ts = nodeRequire('typescript') as {
            transpileModule: (
              input: string,
              opts: { compilerOptions: Record<string, unknown> }
            ) => { outputText: string };
            ModuleKind: { CommonJS: number };
            ScriptTarget: { ES2022: number };
          };
          return ts.transpileModule(source, {
            compilerOptions: {
              module: ts.ModuleKind.CommonJS,
              target: ts.ScriptTarget.ES2022,
              esModuleInterop: true,
            },
          }).outputText;
        } catch {
          throw esbuildErr;
        }
      }
      return source;
    }
  }

  private loadPluginFromDir(
    dirPath: string,
    state: PluginsStateFile
  ): LoadedPluginPackage | null {
    const manifestPath = path.join(dirPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return null;

    const folderName = path.basename(dirPath);
    let manifest: PluginManifest = {
      id: folderName,
      name: folderName,
      version: '0.0.0',
      main: 'main.ts',
    };

    try {
      const parsed = JSON.parse(
        fs.readFileSync(manifestPath, 'utf-8')
      ) as Partial<PluginManifest>;
      if (!parsed.id || !parsed.name || !parsed.main) {
        throw new Error('manifest.json precisa de id, name e main.');
      }
      manifest = {
        id: this.validatePluginId(parsed.id),
        name: String(parsed.name),
        version: String(parsed.version || '1.0.0'),
        author: parsed.author ? String(parsed.author) : undefined,
        description: parsed.description ? String(parsed.description) : undefined,
        main: String(parsed.main),
        styles: parsed.styles ? String(parsed.styles) : undefined,
        template: parsed.template ? String(parsed.template) : undefined,
        repoUrl: parsed.repoUrl ? String(parsed.repoUrl) : undefined,
      };
    } catch (err) {
      return {
        manifest,
        dirPath,
        enabled: false,
        compiledCode: '',
        stylesCss: '',
        templateHtml: '',
        settings: {},
        error: `Erro no manifest.json: ${(err as Error).message}`,
      };
    }

    const enabled = state.enabled[manifest.id] ?? true;

    let compiledCode = '';
    let stylesCss = '';
    let templateHtml = '';
    let settings: Record<string, unknown> = {};
    let error: string | undefined;

    try {
      const mainPath = path.resolve(dirPath, manifest.main);
      if (!mainPath.startsWith(path.resolve(dirPath) + path.sep)) {
        throw new Error('Caminho main fora da pasta do plugin.');
      }
      if (!fs.existsSync(mainPath)) {
        throw new Error(`Arquivo principal não encontrado: ${manifest.main}`);
      }
      const rawMain = fs.readFileSync(mainPath, 'utf-8');
      compiledCode = this.transpileSource(mainPath, rawMain);

      if (manifest.styles) {
        const cssPath = path.resolve(dirPath, manifest.styles);
        if (
          cssPath.startsWith(path.resolve(dirPath) + path.sep) &&
          fs.existsSync(cssPath)
        ) {
          stylesCss = fs.readFileSync(cssPath, 'utf-8');
        }
      }

      if (manifest.template) {
        const htmlPath = path.resolve(dirPath, manifest.template);
        if (
          htmlPath.startsWith(path.resolve(dirPath) + path.sep) &&
          fs.existsSync(htmlPath)
        ) {
          templateHtml = fs.readFileSync(htmlPath, 'utf-8');
        }
      }

      const settingsPath = path.join(dirPath, '.settings.json');
      if (fs.existsSync(settingsPath)) {
        settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) as Record<
          string,
          unknown
        >;
      }
    } catch (err) {
      error = (err as Error).message;
    }

    return {
      manifest,
      dirPath,
      enabled,
      compiledCode,
      stylesCss,
      templateHtml,
      settings,
      error,
    };
  }

  public listPlugins(): LoadedPluginPackage[] {
    const dir = this.getPluginsDir();
    const state = this.readState();
    const items: LoadedPluginPackage[] = [];

    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const pkg = this.loadPluginFromDir(path.join(dir, entry.name), state);
      if (pkg) items.push(pkg);
    }

    items.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, 'pt-BR'));
    return items;
  }

  public setPluginEnabled(
    pluginId: string,
    enabled: boolean
  ): LoadedPluginPackage[] {
    const cleanId = this.validatePluginId(pluginId);
    const state = this.readState();
    state.enabled[cleanId] = Boolean(enabled);
    this.writeState(state);
    return this.listPlugins();
  }

  public savePluginSettings(
    pluginId: string,
    settings: Record<string, unknown>
  ): Record<string, unknown> {
    const cleanId = this.validatePluginId(pluginId);
    const pluginDir = path.join(this.getPluginsDir(), cleanId);
    if (!fs.existsSync(pluginDir)) {
      throw new Error(`Plugin "${cleanId}" não encontrado.`);
    }
    const settingsPath = path.join(pluginDir, '.settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf-8');
    return settings;
  }

  public readPluginAsset(pluginId: string, relPath: string): string {
    const cleanId = this.validatePluginId(pluginId);
    const pluginDir = path.resolve(this.getPluginsDir(), cleanId);
    const target = path.resolve(pluginDir, relPath);
    if (!target.startsWith(pluginDir + path.sep)) {
      throw new Error('Acesso negado fora da pasta do plugin.');
    }
    if (!fs.existsSync(target)) {
      throw new Error(`Asset não encontrado: ${relPath}`);
    }
    return fs.readFileSync(target, 'utf-8');
  }

  private findManifestRoot(baseDir: string): string | null {
    if (fs.existsSync(path.join(baseDir, 'manifest.json'))) {
      return baseDir;
    }
    const entries = fs
      .readdirSync(baseDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'));
    if (entries.length === 1) {
      const sub = path.join(baseDir, entries[0].name);
      if (fs.existsSync(path.join(sub, 'manifest.json'))) {
        return sub;
      }
    }
    return null;
  }

  public installFromLocalFolder(
    sourceDir: string,
    repoUrl?: string
  ): PluginActionResult {
    try {
      const root = this.findManifestRoot(path.resolve(sourceDir));
      if (!root) {
        return {
          ok: false,
          plugins: this.listPlugins(),
          message: 'manifest.json não encontrado na pasta selecionada.',
          error: 'manifest.json não encontrado.',
        };
      }

      const manifestRaw = JSON.parse(
        fs.readFileSync(path.join(root, 'manifest.json'), 'utf-8')
      ) as Partial<PluginManifest>;
      if (!manifestRaw.id || !manifestRaw.name || !manifestRaw.main) {
        return {
          ok: false,
          plugins: this.listPlugins(),
          message: 'manifest.json inválido (exige id, name e main).',
          error: 'manifest.json inválido.',
        };
      }

      const cleanId = this.validatePluginId(manifestRaw.id);
      const destDir = path.join(this.getPluginsDir(), cleanId);
      if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
      }
      fs.cpSync(root, destDir, {
        recursive: true,
        filter: (src) => path.basename(src) !== '.git',
      });

      if (repoUrl) {
        const destManifestPath = path.join(destDir, 'manifest.json');
        const m = JSON.parse(
          fs.readFileSync(destManifestPath, 'utf-8')
        ) as PluginManifest;
        m.repoUrl = repoUrl;
        fs.writeFileSync(destManifestPath, JSON.stringify(m, null, 2), 'utf-8');
      }

      const state = this.readState();
      state.enabled[cleanId] = true;
      this.writeState(state);

      const plugins = this.listPlugins();
      const installed = plugins.find((p) => p.manifest.id === cleanId);
      return {
        ok: true,
        plugin: installed,
        plugins,
        message: `Plugin "${manifestRaw.name}" instalado e ativado.`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        plugins: this.listPlugins(),
        message: `Erro ao instalar plugin: ${msg}`,
        error: msg,
      };
    }
  }

  private normalizeRepoUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
      return `https://github.com/${trimmed}.git`;
    }
    return trimmed;
  }

  public async installFromUrl(rawUrl: string): Promise<PluginActionResult> {
    const url = this.normalizeRepoUrl(rawUrl);
    if (!url) {
      return {
        ok: false,
        plugins: this.listPlugins(),
        message: 'Informe uma URL GitHub/Git ou .zip válida.',
        error: 'URL vazia.',
      };
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-plugin-'));
    try {
      if (/\.zip(\?.*)?$/i.test(url)) {
        const zipPath = path.join(tmpDir, 'plugin.zip');
        const extractDir = path.join(tmpDir, 'extracted');
        fs.mkdirSync(extractDir, { recursive: true });
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`Falha ao baixar ZIP (${resp.status}).`);
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        fs.writeFileSync(zipPath, buf);
        try {
          await execFileAsync('unzip', ['-q', zipPath, '-d', extractDir]);
        } catch {
          await execFileAsync('python3', [
            '-m',
            'zipfile',
            '-e',
            zipPath,
            extractDir,
          ]);
        }
        return this.installFromLocalFolder(extractDir, url);
      }

      const cloneDir = path.join(tmpDir, 'repo');
      await execFileAsync('git', ['clone', '--depth', '1', url, cloneDir], {
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      });
      return this.installFromLocalFolder(cloneDir, url);
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        plugins: this.listPlugins(),
        message: `Erro ao baixar/instalar plugin: ${msg}`,
        error: msg,
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  public uninstallPlugin(pluginId: string): PluginActionResult {
    try {
      const cleanId = this.validatePluginId(pluginId);
      const destDir = path.join(this.getPluginsDir(), cleanId);
      if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
      }
      const state = this.readState();
      delete state.enabled[cleanId];
      this.writeState(state);
      return {
        ok: true,
        plugins: this.listPlugins(),
        message: `Plugin "${cleanId}" desinstalado.`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        plugins: this.listPlugins(),
        message: `Erro ao desinstalar: ${msg}`,
        error: msg,
      };
    }
  }

  public createSamplePlugin(): PluginActionResult {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synapse-sample-'));
    try {
      const sampleDir = path.join(tmpDir, 'synapse-starter-kit');
      fs.mkdirSync(sampleDir, { recursive: true });

      const manifest: PluginManifest = {
        id: 'synapse-starter-kit',
        name: 'Synapse Starter Kit',
        version: '1.0.0',
        author: 'Synapse',
        description:
          'Plugin de exemplo em TypeScript + CSS + HTML demonstrando Activity Bar, Titlebar, Sidebar, Aba, Janela Flutuante e Configurações.',
        main: 'main.ts',
        styles: 'styles.css',
        template: 'view.html',
      };

      const mainTs = `export function activate(ctx: any) {
  let audioCtx: AudioContext | null = null;
  let playCount = 0;

  const SOUNDS = [
    { name: 'Sino Cristalino', freqs: [523.25, 659.25, 783.99], type: 'sine' as OscillatorType, dur: 0.28 },
    { name: 'Acorde Synth', freqs: [440, 554.37, 659.25], type: 'triangle' as OscillatorType, dur: 0.34 },
    { name: 'Laser Retro', freqs: [880, 320], type: 'sawtooth' as OscillatorType, dur: 0.22 },
    { name: 'Pop Bolha', freqs: [360, 720], type: 'sine' as OscillatorType, dur: 0.14 },
    { name: 'Chime Espacial', freqs: [587.33, 880, 1174.66], type: 'sine' as OscillatorType, dur: 0.36 },
    { name: 'Nota Marimba', freqs: [392, 523.25], type: 'triangle' as OscillatorType, dur: 0.24 },
    { name: 'Arpejo Suave', freqs: [329.63, 440, 523.25, 659.25], type: 'sine' as OscillatorType, dur: 0.32 },
  ];

  function playRandomSound(): string {
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!audioCtx) {
      audioCtx = new AudioCtor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const vol = Math.max(0.05, Math.min(1, Number(ctx.settings.get('volume', 60)) / 100));
    const chosen = SOUNDS[Math.floor(Math.random() * SOUNDS.length)];
    const now = audioCtx.currentTime;

    chosen.freqs.forEach((freq, idx) => {
      const osc = audioCtx!.createOscillator();
      const gain = audioCtx!.createGain();
      osc.type = chosen.type;
      const start = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, start);
      if (chosen.name === 'Laser Retro' && idx === 0) {
        osc.frequency.exponentialRampToValueAtTime(220, start + chosen.dur);
      }
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(vol * 0.28, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + chosen.dur);
      osc.connect(gain);
      gain.connect(audioCtx!.destination);
      osc.start(start);
      osc.stop(start + chosen.dur + 0.02);
    });

    playCount += 1;
    return chosen.name;
  }

  // 1. Nova aba personalizada (HTML + TypeScript)
  ctx.workspace.registerTabType('starter-home', (container: HTMLElement) => {
    container.innerHTML = ctx.templateHtml;
    const greetingEl = container.querySelector('#starter-greeting');
    const countEl = container.querySelector('#starter-doc-count');
    if (greetingEl) {
      greetingEl.textContent = String(ctx.settings.get('greeting', 'Bem-vindo ao Plugin de Sons do Synapse!'));
    }
    void ctx.vault.getSnapshot().then((snap: any) => {
      if (countEl) {
        countEl.textContent = String(snap?.markdownFiles?.length ?? 0);
      }
    });
    container.querySelector('#starter-open-float')?.addEventListener('click', () => {
      ctx.workspace.openFloatingWindow({
        title: 'Janela Flutuante do Plugin',
        width: 360,
        height: 210,
        mount(winEl: HTMLElement) {
          winEl.innerHTML = '<div style="padding:14px;"><p style="margin:0 0 10px;">Janela flutuante criada pelo plugin!</p><button type="button" class="btn btn-primary btn-float-sound">Tocar Som Aleatório</button></div>';
          winEl.querySelector('.btn-float-sound')?.addEventListener('click', () => {
            const name = playRandomSound();
            ctx.ui.showToast('Som: ' + name, 'info');
          });
        }
      });
    });
  });

  // 2. Ícone próprio na barra lateral (Activity Bar) que abre o menu do plugin
  ctx.ui.addActivityBarItem({
    id: 'plugin-starter-kit',
    label: 'Starter Kit (Sons)',
    position: 'top',
    iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    mountSection(sectionEl: HTMLElement) {
      const renderMenu = () => {
        const msg = String(ctx.settings.get('greeting', 'Bem-vindo ao Plugin de Sons do Synapse!'));
        sectionEl.innerHTML =
          '<div class="starter-card" style="margin-top:48px;">' +
            '<span class="starter-badge-pill">Plugin Exemplo • TypeScript + CSS + HTML</span>' +
            '<h2 id="starter-menu-msg" style="margin:14px 0 8px;">' + msg.replace(/</g, '&lt;') + '</h2>' +
            '<p style="color:var(--color-text-muted);margin:0 0 18px;">Clique no botão abaixo para tocar um som aleatório sintetizado na hora.</p>' +
            '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">' +
              '<button id="btn-play-random-sound" type="button" class="btn btn-primary">Tocar Som Aleatório</button>' +
              '<button id="btn-open-starter-tab" type="button" class="btn">Abrir Aba do Plugin</button>' +
            '</div>' +
            '<p id="starter-sound-status" style="margin:14px 0 0;font-size:12.5px;color:var(--color-text-secondary);">Nenhum som tocado ainda.</p>' +
          '</div>';

        sectionEl.querySelector('#btn-play-random-sound')?.addEventListener('click', () => {
          const soundName = playRandomSound();
          const st = sectionEl.querySelector('#starter-sound-status');
          if (st) {
            st.textContent = 'Último som: ' + soundName + ' (tocados: ' + playCount + ')';
          }
        });

        sectionEl.querySelector('#btn-open-starter-tab')?.addEventListener('click', () => {
          ctx.workspace.openTab({ type: 'starter-home', title: 'Starter Kit' });
        });
      };

      renderMenu();
    }
  });

  // 3. Painel de configurações próprio em Configurações -> Plugins
  ctx.settings.registerPanel({
    title: 'Synapse Starter Kit — Configurações',
    mount(el: HTMLElement) {
      const currentMsg = String(ctx.settings.get('greeting', 'Bem-vindo ao Plugin de Sons do Synapse!'));
      const currentVol = Number(ctx.settings.get('volume', 60));

      el.innerHTML =
        '<div style="display:flex;flex-direction:column;gap:14px;">' +
          '<div>' +
            '<label style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">Mensagem exibida no menu do plugin</label>' +
            '<input type="text" class="text-input inp-starter-msg" style="width:100%;" value="' + currentMsg.replace(/"/g, '&quot;') + '" />' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:12.5px;font-weight:600;margin-bottom:6px;">Volume dos sons (<span class="lbl-starter-vol">' + currentVol + '</span>%)</label>' +
            '<input type="range" class="graph-range inp-starter-vol" min="5" max="100" step="5" value="' + currentVol + '" style="width:220px;" />' +
          '</div>' +
          '<div style="display:flex;gap:8px;">' +
            '<button type="button" class="btn btn-primary btn-starter-save">Salvar Configurações</button>' +
            '<button type="button" class="btn btn-starter-test">Testar Som</button>' +
          '</div>' +
        '</div>';

      const volInput = el.querySelector('.inp-starter-vol') as HTMLInputElement;
      const volLabel = el.querySelector('.lbl-starter-vol') as HTMLElement;
      volInput?.addEventListener('input', () => {
        if (volLabel) volLabel.textContent = volInput.value;
      });

      el.querySelector('.btn-starter-test')?.addEventListener('click', () => {
        const name = playRandomSound();
        ctx.ui.showToast('Som testado: ' + name, 'info');
      });

      el.querySelector('.btn-starter-save')?.addEventListener('click', async () => {
        const msg = (el.querySelector('.inp-starter-msg') as HTMLInputElement).value;
        const vol = Number(volInput.value);
        await ctx.settings.set('greeting', msg);
        await ctx.settings.set('volume', vol);
        ctx.ui.showToast('Configurações salvas! Recarregando...', 'success');
        ctx.app.reload();
      });
    }
  });
}
`;

      const stylesCss = `.starter-card {
  padding: 24px;
  max-width: 640px;
  margin: 28px auto;
  border-radius: 12px;
  background: var(--color-bg-surface);
  border: 1px solid var(--color-border-subtle);
}
`;

      const viewHtml = `<div class="starter-card">
  <span class="starter-badge-pill">Plugin TypeScript + CSS + HTML</span>
  <h2 id="starter-greeting" style="margin:12px 0 6px;">Olá!</h2>
  <p style="color:var(--color-text-muted);margin:0 0 14px;">Notas Markdown no cofre: <strong id="starter-doc-count">0</strong></p>
  <button id="starter-open-float" type="button" class="btn btn-primary">Abrir Janela Flutuante</button>
</div>`;

      fs.writeFileSync(
        path.join(sampleDir, 'manifest.json'),
        JSON.stringify(manifest, null, 2),
        'utf-8'
      );
      fs.writeFileSync(path.join(sampleDir, 'main.ts'), mainTs, 'utf-8');
      fs.writeFileSync(path.join(sampleDir, 'styles.css'), stylesCss, 'utf-8');
      fs.writeFileSync(path.join(sampleDir, 'view.html'), viewHtml, 'utf-8');

      return this.installFromLocalFolder(sampleDir);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}
