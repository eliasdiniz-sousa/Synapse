import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function resolveElectronBinary() {
  const electronPathTxt = path.join(rootDir, 'node_modules', 'electron', 'path.txt');
  const localElectron = path.join(rootDir, 'node_modules', '.bin', 'electron');
  if (fs.existsSync(electronPathTxt) && fs.existsSync(localElectron)) {
    return localElectron;
  }
  const systemCandidates = ['/usr/bin/electron', '/usr/bin/electron43', '/usr/bin/electron35', '/usr/bin/electron34'];
  for (const bin of systemCandidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return 'electron43';
}

const buildProc = spawn(process.execPath, [path.join(__dirname, 'build.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});

buildProc.on('exit', (code) => {
  if (code !== 0) process.exit(code ?? 1);
  const electronBin = resolveElectronBinary();
  const appProc = spawn(electronBin, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, SYNAPSE_DEV: '1' },
  });
  appProc.on('exit', (appCode) => process.exit(appCode ?? 0));
});
