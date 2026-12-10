import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isWatch = process.argv.includes('--watch');

function copyStaticAssets() {
  const outRenderer = path.join(rootDir, 'dist', 'renderer');
  const outRendererAssets = path.join(outRenderer, 'assets');
  const outMainAssets = path.join(rootDir, 'dist', 'assets');
  fs.mkdirSync(outRendererAssets, { recursive: true });
  fs.mkdirSync(outMainAssets, { recursive: true });
  fs.copyFileSync(
    path.join(rootDir, 'src', 'renderer', 'index.html'),
    path.join(outRenderer, 'index.html')
  );
  const launcherHtml = path.join(rootDir, 'src', 'renderer', 'vault-launcher.html');
  if (fs.existsSync(launcherHtml)) {
    fs.copyFileSync(launcherHtml, path.join(outRenderer, 'vault-launcher.html'));
  }
  const logoSrc = path.join(rootDir, 'assets', 'logo.png');
  if (fs.existsSync(logoSrc)) {
    fs.copyFileSync(logoSrc, path.join(outRendererAssets, 'logo.png'));
    fs.copyFileSync(logoSrc, path.join(outMainAssets, 'logo.png'));
  }
}

async function run() {
  copyStaticAssets();

  const mainOptions = {
    entryPoints: [
      path.join(rootDir, 'src', 'main', 'main.ts'),
      path.join(rootDir, 'src', 'main', 'preload.ts'),
    ],
    outdir: path.join(rootDir, 'dist', 'main'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron', 'node:sqlite', 'esbuild', 'typescript'],
    sourcemap: true,
    logLevel: 'info',
  };

  const rendererJsOptions = {
    entryPoints: {
      bundle: path.join(rootDir, 'src', 'renderer', 'main.ts'),
      'vault-launcher': path.join(rootDir, 'src', 'renderer', 'vault-launcher.ts'),
    },
    outdir: path.join(rootDir, 'dist', 'renderer'),
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    sourcemap: true,
    logLevel: 'info',
  };

  const rendererCssOptions = {
    entryPoints: [path.join(rootDir, 'src', 'renderer', 'styles', 'index.css')],
    outfile: path.join(rootDir, 'dist', 'renderer', 'styles.css'),
    bundle: true,
    sourcemap: true,
    external: ['./assets/*'],
    loader: {
      '.woff2': 'file',
      '.woff': 'file',
      '.ttf': 'file',
    },
    assetNames: 'fonts/[name]',
    logLevel: 'info',
  };

  if (isWatch) {
    const [ctxMain, ctxJs, ctxCss] = await Promise.all([
      esbuild.context(mainOptions),
      esbuild.context(rendererJsOptions),
      esbuild.context(rendererCssOptions),
    ]);
    await Promise.all([ctxMain.watch(), ctxJs.watch(), ctxCss.watch()]);
    fs.watch(path.join(rootDir, 'src', 'renderer', 'index.html'), () => {
      copyStaticAssets();
    });
    console.log('[Synapse] Watching for changes...');
  } else {
    await Promise.all([
      esbuild.build(mainOptions),
      esbuild.build(rendererJsOptions),
      esbuild.build(rendererCssOptions),
    ]);
    console.log('[Synapse] Build completed.');
  }
}

run().catch((err) => {
  console.error('[Synapse] Build failed:', err);
  process.exit(1);
});
