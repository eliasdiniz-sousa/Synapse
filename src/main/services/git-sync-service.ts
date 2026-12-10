import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  GitBranchInfo,
  GitBranchesOverview,
  GitChangedFile,
  GitGraphCommit,
  GitGraphData,
  GitPushOptions,
  GitSyncActionResult,
  GitSyncStatus,
  SynapseConfig,
} from '../../shared/types';
import { VaultDbService } from './vault-db-service';

function sanitizeBranchName(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._/-]/g, '')
    .replace(/^[-./]+|[-./]+$/g, '');
}

function generateDefaultBranchName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `branch-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

async function resolveCurrentBranch(vaultPath: string, fallback = 'main'): Promise<string> {
  try {
    const { stdout } = await runGit(vaultPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (stdout && stdout !== 'HEAD') return stdout;
  } catch {
    // Repositório sem commits (unborn HEAD)
  }
  try {
    const { stdout } = await runGit(vaultPath, ['symbolic-ref', '--short', 'HEAD']);
    if (stdout) return stdout;
  } catch {
    // Ignora
  }
  return fallback;
}

async function hasAnyCommit(vaultPath: string): Promise<boolean> {
  try {
    await runGit(vaultPath, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

const GRAPH_LANE_COLORS = [
  '#4da3ff',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#38bdf8',
];

function runGit(
  cwd: string,
  args: string[],
  timeout = 15000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || 'Erro ao executar git').trim();
          reject(new Error(msg));
          return;
        }
        resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
      }
    );
  });
}

export class GitSyncService {
  private readonly db = new VaultDbService();
  private pollTimer: NodeJS.Timeout | null = null;
  private autoPushTimer: NodeJS.Timeout | null = null;
  private lastStatus: GitSyncStatus | null = null;
  private isBusy = false;

  public getCachedStatus(cfg: SynapseConfig): GitSyncStatus {
    if (this.lastStatus && this.lastStatus.enabled === cfg.gitSyncEnabled) {
      return this.lastStatus;
    }
    return {
      enabled: cfg.gitSyncEnabled,
      isGitRepo: Boolean(
        cfg.vaultPath && fs.existsSync(path.join(cfg.vaultPath, '.git'))
      ),
      remoteUrl: cfg.gitSyncRemoteUrl,
      branch: cfg.gitSyncBranch || 'main',
      state: cfg.gitSyncEnabled ? 'not_configured' : 'disabled',
      aheadCount: 0,
      behindCount: 0,
      dirtyCount: 0,
      lastCheckedAt: null,
      message: cfg.gitSyncEnabled
        ? 'Aguardando verificação do repositório.'
        : 'Sincronização Git desativada.',
    };
  }

  public async connectRepository(
    vaultPath: string,
    remoteUrl: string,
    branch = 'main'
  ): Promise<GitSyncActionResult> {
    const cleanUrl = remoteUrl.trim();
    const cleanBranch = branch.trim() || 'main';

    if (!vaultPath || !fs.existsSync(vaultPath)) {
      const status = this.buildErrorStatus(
        true,
        cleanUrl,
        cleanBranch,
        'Diretório do cofre não encontrado.'
      );
      return { ok: false, status, message: status.message, error: status.error };
    }
    if (!cleanUrl) {
      const status = this.buildErrorStatus(
        true,
        '',
        cleanBranch,
        'Informe a URL do repositório Git / GitHub.'
      );
      return { ok: false, status, message: status.message, error: status.error };
    }

    try {
      const gitDir = path.join(vaultPath, '.git');
      if (!fs.existsSync(gitDir)) {
        try {
          await runGit(vaultPath, ['init', '-b', cleanBranch]);
        } catch {
          await runGit(vaultPath, ['init']);
          await runGit(vaultPath, ['symbolic-ref', 'HEAD', `refs/heads/${cleanBranch}`]);
        }
      }

      try {
        await runGit(vaultPath, ['remote', 'get-url', 'origin']);
        await runGit(vaultPath, ['remote', 'set-url', 'origin', cleanUrl]);
      } catch {
        await runGit(vaultPath, ['remote', 'add', 'origin', cleanUrl]);
      }

      try {
        await runGit(vaultPath, ['fetch', 'origin']);
      } catch {
        // Repositório remoto pode estar vazio ou offline no momento
      }

      const status = await this.checkStatus(
        {
          vaultPath,
          gitSyncEnabled: true,
          gitSyncRemoteUrl: cleanUrl,
          gitSyncBranch: cleanBranch,
        } as SynapseConfig,
        false
      );

      return {
        ok: true,
        status,
        message: 'Repositório conectado ao cofre com sucesso.',
      };
    } catch (err) {
      const msg = (err as Error).message;
      const status = this.buildErrorStatus(true, cleanUrl, cleanBranch, msg);
      this.lastStatus = status;
      return { ok: false, status, message: msg, error: msg };
    }
  }

  public async checkStatus(
    cfg: SynapseConfig,
    doFetch = true
  ): Promise<GitSyncStatus> {
    const branch = cfg.gitSyncBranch?.trim() || 'main';
    const remoteUrl = cfg.gitSyncRemoteUrl?.trim() || '';

    if (!cfg.gitSyncEnabled) {
      const disabledStatus: GitSyncStatus = {
        enabled: false,
        isGitRepo: Boolean(
          cfg.vaultPath && fs.existsSync(path.join(cfg.vaultPath, '.git'))
        ),
        remoteUrl,
        branch,
        state: 'disabled',
        aheadCount: 0,
        behindCount: 0,
        dirtyCount: 0,
        lastCheckedAt: Date.now(),
        message: 'Sincronização Git desativada.',
      };
      this.lastStatus = disabledStatus;
      return disabledStatus;
    }

    if (!cfg.vaultPath || !fs.existsSync(cfg.vaultPath)) {
      const st = this.buildErrorStatus(
        true,
        remoteUrl,
        branch,
        'Diretório do cofre não encontrado.'
      );
      this.lastStatus = st;
      return st;
    }

    const isGitRepo = fs.existsSync(path.join(cfg.vaultPath, '.git'));
    if (!isGitRepo) {
      const notCfg: GitSyncStatus = {
        enabled: true,
        isGitRepo: false,
        remoteUrl,
        branch,
        state: 'not_configured',
        aheadCount: 0,
        behindCount: 0,
        dirtyCount: 0,
        lastCheckedAt: Date.now(),
        message: 'Cofre ainda não conectado a um repositório Git.',
      };
      this.lastStatus = notCfg;
      return notCfg;
    }

    try {
      let effectiveRemote = remoteUrl;
      try {
        const { stdout } = await runGit(cfg.vaultPath, [
          'remote',
          'get-url',
          'origin',
        ]);
        effectiveRemote = stdout || effectiveRemote;
      } catch {
        const notCfg: GitSyncStatus = {
          enabled: true,
          isGitRepo: true,
          remoteUrl: '',
          branch,
          state: 'not_configured',
          aheadCount: 0,
          behindCount: 0,
          dirtyCount: 0,
          lastCheckedAt: Date.now(),
          message: 'Remote "origin" não configurado.',
        };
        this.lastStatus = notCfg;
        return notCfg;
      }

      if (doFetch) {
        try {
          await runGit(cfg.vaultPath, ['fetch', 'origin', branch]);
        } catch {
          await runGit(cfg.vaultPath, ['fetch', 'origin']);
        }
      }

      const { stdout: porcelain } = await runGit(cfg.vaultPath, [
        'status',
        '--porcelain',
      ]);
      const dirtyFiles: GitChangedFile[] = [];
      for (const line of porcelain.split('\n')) {
        if (!line.trim()) continue;
        const st = line.slice(0, 2).trim() || 'M';
        const filePath = line.slice(3).trim();
        dirtyFiles.push({ status: st, path: filePath });
      }
      const dirtyCount = dirtyFiles.length;

      let aheadCount = 0;
      let behindCount = 0;
      let hasHead = false;

      try {
        await runGit(cfg.vaultPath, ['rev-parse', '--verify', 'HEAD']);
        hasHead = true;
      } catch {
        hasHead = false;
      }

      let hasRemoteBranch = false;
      try {
        await runGit(cfg.vaultPath, [
          'rev-parse',
          '--verify',
          `origin/${branch}`,
        ]);
        hasRemoteBranch = true;
      } catch {
        hasRemoteBranch = false;
      }

      if (hasHead && hasRemoteBranch) {
        const { stdout: counts } = await runGit(cfg.vaultPath, [
          'rev-list',
          '--left-right',
          '--count',
          `HEAD...origin/${branch}`,
        ]);
        const parts = counts.split(/\s+/);
        aheadCount = Number.parseInt(parts[0] ?? '0', 10) || 0;
        behindCount = Number.parseInt(parts[1] ?? '0', 10) || 0;
      } else if (!hasHead && hasRemoteBranch) {
        const { stdout: remoteCount } = await runGit(cfg.vaultPath, [
          'rev-list',
          '--count',
          `origin/${branch}`,
        ]);
        behindCount = Number.parseInt(remoteCount, 10) || 0;
      } else if (hasHead && !hasRemoteBranch) {
        const { stdout: localCount } = await runGit(cfg.vaultPath, [
          'rev-list',
          '--count',
          'HEAD',
        ]);
        aheadCount = Number.parseInt(localCount, 10) || 0;
      }

      let lastCommitSummary: string | undefined;
      if (hasHead) {
        try {
          const { stdout: logOut } = await runGit(cfg.vaultPath, [
            'log',
            '-1',
            '--pretty=%h %s (%an)',
          ]);
          if (logOut) lastCommitSummary = logOut;
        } catch {
          // Ignora
        }
      }

      let state: GitSyncStatus['state'] = 'synced';
      let message = 'Cofre sincronizado com o repositório.';

      if (behindCount > 0 && (aheadCount > 0 || dirtyCount > 0)) {
        state = 'diverged';
        message = `${behindCount} atualização(ões) no repositório e ${aheadCount + dirtyCount} alteração(ões) locais.`;
      } else if (behindCount > 0) {
        state = 'behind';
        message = `Repositório atualizado: ${behindCount} novo(s) commit(s) disponível(is) para baixar.`;
      } else if (dirtyCount > 0) {
        state = 'dirty';
        message = `${dirtyCount} arquivo(s) modificado(s) localmente pronto(s) para enviar.`;
      } else if (aheadCount > 0) {
        state = 'ahead';
        message = `${aheadCount} commit(s) local(is) aguardando envio (Push).`;
      }

      const status: GitSyncStatus = {
        enabled: true,
        isGitRepo: true,
        remoteUrl: effectiveRemote,
        branch,
        state,
        aheadCount,
        behindCount,
        dirtyCount,
        dirtyFiles,
        lastCheckedAt: Date.now(),
        lastCommitSummary,
        message,
      };
      this.lastStatus = status;
      return status;
    } catch (err) {
      const msg = (err as Error).message;
      const st = this.buildErrorStatus(true, remoteUrl, branch, msg);
      this.lastStatus = st;
      return st;
    }
  }

  public async pull(cfg: SynapseConfig): Promise<GitSyncActionResult> {
    if (this.isBusy) {
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: 'Sincronização já em andamento.',
        error: 'Sincronização já em andamento.',
      };
    }
    this.isBusy = true;
    const branch = cfg.gitSyncBranch?.trim() || 'main';

    try {
      const { stdout: porcelain } = await runGit(cfg.vaultPath, [
        'status',
        '--porcelain',
      ]);
      const hasDirty = Boolean(porcelain.trim());

      try {
        const pullArgs = hasDirty
          ? ['pull', '--rebase', '--autostash', 'origin', branch]
          : ['pull', '--rebase', 'origin', branch];
        await runGit(cfg.vaultPath, pullArgs, 30000);
      } catch {
        await runGit(cfg.vaultPath, ['pull', 'origin', branch], 30000);
      }

      const status = await this.checkStatus(cfg, false);
      return {
        ok: true,
        status,
        message: 'Cofre atualizado a partir do repositório.',
      };
    } catch (err) {
      const msg = (err as Error).message;
      const status = this.buildErrorStatus(
        true,
        cfg.gitSyncRemoteUrl,
        branch,
        msg
      );
      this.lastStatus = status;
      return { ok: false, status, message: msg, error: msg };
    } finally {
      this.isBusy = false;
    }
  }

  public async push(
    cfg: SynapseConfig,
    author: { name: string; email: string } | null,
    options?: string | GitPushOptions,
    onBeforeCommit?: () => void
  ): Promise<GitSyncActionResult> {
    if (this.isBusy) {
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: 'Sincronização já em andamento.',
        error: 'Sincronização já em andamento.',
      };
    }
    this.isBusy = true;

    const opts: GitPushOptions =
      typeof options === 'string'
        ? { title: options }
        : options ?? { title: '' };

    let branch = cfg.gitSyncBranch?.trim() || 'main';

    try {
      if (opts.createNewBranch) {
        const cleanNew =
          sanitizeBranchName(opts.newBranchName ?? '') ||
          generateDefaultBranchName();
        const hasCommits = await hasAnyCommit(cfg.vaultPath);
        if (hasCommits) {
          await runGit(cfg.vaultPath, ['checkout', '-b', cleanNew]);
        } else {
          await runGit(cfg.vaultPath, [
            'symbolic-ref',
            'HEAD',
            `refs/heads/${cleanNew}`,
          ]);
        }
        if (opts.newBranchDescription?.trim()) {
          await runGit(cfg.vaultPath, [
            'config',
            `branch.${cleanNew}.description`,
            opts.newBranchDescription.trim(),
          ]);
        }
        if (opts.newBranchColor?.trim()) {
          this.db.setBranchColor(
            cfg.vaultPath,
            cleanNew,
            opts.newBranchColor.trim(),
            opts.newBranchDescription?.trim() ?? ''
          );
        }
        branch = cleanNew;
      } else if (opts.targetBranch?.trim()) {
        const target = opts.targetBranch.trim();
        const current = await resolveCurrentBranch(cfg.vaultPath, branch);
        if (target !== current) {
          const hasCommits = await hasAnyCommit(cfg.vaultPath);
          if (hasCommits) {
            await runGit(cfg.vaultPath, ['checkout', target]);
          } else {
            await runGit(cfg.vaultPath, [
              'symbolic-ref',
              'HEAD',
              `refs/heads/${target}`,
            ]);
          }
        }
        branch = target;
      } else {
        branch = await resolveCurrentBranch(cfg.vaultPath, branch);
      }

      if (opts.pullBeforePush) {
        try {
          await runGit(
            cfg.vaultPath,
            ['pull', '--rebase', '--autostash', 'origin', branch],
            30000
          );
        } catch {
          // Branch pode ainda não existir no remoto
        }
      }

      const { stdout: porcelain } = await runGit(cfg.vaultPath, [
        'status',
        '--porcelain',
      ]);

      if (porcelain.trim()) {
        onBeforeCommit?.();
        await runGit(cfg.vaultPath, ['add', '-A']);
        const commitTitle =
          opts.title?.trim() ||
          `Synapse sync: ${new Date().toLocaleString('pt-BR')}`;

        const commitArgs: string[] = [];
        if (author?.name && author?.email) {
          commitArgs.push(
            '-c',
            `user.name=${author.name}`,
            '-c',
            `user.email=${author.email}`
          );
        }
        commitArgs.push('commit', '-m', commitTitle);
        if (opts.description?.trim()) {
          commitArgs.push('-m', opts.description.trim());
        }
        await runGit(cfg.vaultPath, commitArgs);
      }

      const cleanTag = opts.tagName?.trim();
      if (cleanTag) {
        await runGit(cfg.vaultPath, [
          'tag',
          '-a',
          cleanTag,
          '-m',
          opts.title?.trim() || cleanTag,
        ]);
      }

      await runGit(cfg.vaultPath, ['push', '-u', 'origin', branch], 30000);
      if (cleanTag) {
        await runGit(cfg.vaultPath, ['push', 'origin', cleanTag], 30000);
      }

      const status = await this.checkStatus(
        { ...cfg, gitSyncBranch: branch },
        false
      );
      return {
        ok: true,
        status,
        message: `Cofre salvo na branch "${branch}" com sucesso.`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      const status = this.buildErrorStatus(
        true,
        cfg.gitSyncRemoteUrl,
        branch,
        msg
      );
      this.lastStatus = status;
      return { ok: false, status, message: msg, error: msg };
    } finally {
      this.isBusy = false;
    }
  }

  public async getBranchesOverview(
    vaultPath: string
  ): Promise<GitBranchesOverview> {
    if (!vaultPath || !fs.existsSync(path.join(vaultPath, '.git'))) {
      return { currentBranch: '', branches: [], changedFiles: [] };
    }

    const currentBranch = await resolveCurrentBranch(vaultPath, 'main');

    let branchNames: string[] = [];
    try {
      const { stdout } = await runGit(vaultPath, [
        'branch',
        '--format=%(refname:short)',
      ]);
      branchNames = stdout
        .split('\n')
        .map((b) => b.trim())
        .filter(Boolean);
    } catch {
      branchNames = [];
    }
    if (currentBranch && !branchNames.includes(currentBranch)) {
      branchNames.unshift(currentBranch);
    }

    const savedMeta = this.db.getBranchMetadataMap(vaultPath);
    const branches: GitBranchInfo[] = [];
    for (const name of branchNames) {
      let description = '';
      try {
        const { stdout } = await runGit(vaultPath, [
          'config',
          `branch.${name}.description`,
        ]);
        description = stdout;
      } catch {
        description = '';
      }
      branches.push({
        name,
        current: name === currentBranch,
        description: description || savedMeta[name]?.description || '',
        color: savedMeta[name]?.color,
      });
    }

    const changedFiles: GitChangedFile[] = [];
    try {
      const { stdout: porcelain } = await runGit(vaultPath, [
        'status',
        '--porcelain',
      ]);
      for (const line of porcelain.split('\n')) {
        if (!line.trim()) continue;
        const st = line.slice(0, 2).trim() || 'M';
        const filePath = line.slice(3).trim();
        changedFiles.push({ status: st, path: filePath });
      }
    } catch {
      // Ignora
    }

    return { currentBranch, branches, changedFiles };
  }

  public async createBranch(
    cfg: SynapseConfig,
    rawName: string,
    description?: string,
    checkout = true,
    color?: string
  ): Promise<GitSyncActionResult> {
    const cleanName = sanitizeBranchName(rawName) || generateDefaultBranchName();

    try {
      const hasCommits = await hasAnyCommit(cfg.vaultPath);
      if (hasCommits) {
        if (checkout) {
          await runGit(cfg.vaultPath, ['checkout', '-b', cleanName]);
        } else {
          await runGit(cfg.vaultPath, ['branch', cleanName]);
        }
      } else {
        await runGit(cfg.vaultPath, [
          'symbolic-ref',
          'HEAD',
          `refs/heads/${cleanName}`,
        ]);
      }
      if (description?.trim()) {
        await runGit(cfg.vaultPath, [
          'config',
          `branch.${cleanName}.description`,
          description.trim(),
        ]);
      }
      if (color?.trim()) {
        this.db.setBranchColor(
          cfg.vaultPath,
          cleanName,
          color.trim(),
          description?.trim() ?? ''
        );
      }
      const nextBranch = checkout ? cleanName : cfg.gitSyncBranch;
      const status = await this.checkStatus(
        { ...cfg, gitSyncBranch: nextBranch },
        false
      );
      return {
        ok: true,
        status,
        message: `Branch "${cleanName}" criada com sucesso.`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: msg,
        error: msg,
      };
    }
  }

  public async checkoutBranch(
    cfg: SynapseConfig,
    name: string
  ): Promise<GitSyncActionResult> {
    try {
      try {
        await runGit(cfg.vaultPath, ['checkout', name]);
      } catch (err) {
        const msg = (err as Error).message;
        if (/overwritten by (checkout|merge)|local changes|untracked working tree files/i.test(msg)) {
          await runGit(cfg.vaultPath, [
            '-c',
            'user.name=Synapse',
            '-c',
            'user.email=synapse@local',
            'stash',
            'push',
            '-u',
            '-m',
            'synapse-auto-checkout',
          ]);
          try {
            await runGit(cfg.vaultPath, ['checkout', name]);
            try {
              await runGit(cfg.vaultPath, ['stash', 'pop']);
            } catch {
              // Se houver conflito no stash pop (ex.: arquivo binário Data), limpa o estado unmerged mantendo o arquivo local
              try {
                await runGit(cfg.vaultPath, ['reset', 'HEAD']);
                await runGit(cfg.vaultPath, ['stash', 'drop']);
              } catch {
                // Ignora
              }
            }
          } catch (innerErr) {
            try {
              await runGit(cfg.vaultPath, ['stash', 'pop']);
            } catch {
              // Ignora
            }
            throw innerErr;
          }
        } else {
          throw err;
        }
      }
      const status = await this.checkStatus(
        { ...cfg, gitSyncBranch: name },
        false
      );
      return {
        ok: true,
        status,
        message: `Alternado para a branch "${name}".`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: msg,
        error: msg,
      };
    }
  }

  public async mergeBranch(
    cfg: SynapseConfig,
    sourceBranch: string
  ): Promise<GitSyncActionResult> {
    try {
      try {
        await runGit(cfg.vaultPath, ['merge', '--no-edit', sourceBranch]);
      } catch (err) {
        const msg = (err as Error).message;
        if (/overwritten by (checkout|merge)|local changes|untracked working tree files/i.test(msg)) {
          await runGit(cfg.vaultPath, [
            '-c',
            'user.name=Synapse',
            '-c',
            'user.email=synapse@local',
            'stash',
            'push',
            '-u',
            '-m',
            'synapse-auto-merge',
          ]);
          try {
            await runGit(cfg.vaultPath, [
              '-c',
              'user.name=Synapse',
              '-c',
              'user.email=synapse@local',
              'merge',
              '--no-edit',
              sourceBranch,
            ]);
            try {
              await runGit(cfg.vaultPath, ['stash', 'pop']);
            } catch {
              // Limpa estado unmerged caso o stash pop conflite em arquivo binário como Data
              try {
                await runGit(cfg.vaultPath, ['reset', 'HEAD']);
                await runGit(cfg.vaultPath, ['stash', 'drop']);
              } catch {
                // Ignora
              }
            }
          } catch (innerErr) {
            try {
              await runGit(cfg.vaultPath, ['stash', 'pop']);
            } catch {
              // Ignora
            }
            throw innerErr;
          }
        } else {
          throw err;
        }
      }
      const status = await this.checkStatus(cfg, false);
      return {
        ok: true,
        status,
        message: `Branch "${sourceBranch}" mesclada com sucesso.`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: msg,
        error: msg,
      };
    }
  }

  public async deleteBranch(
    cfg: SynapseConfig,
    name: string,
    force = false
  ): Promise<GitSyncActionResult> {
    try {
      try {
        await runGit(cfg.vaultPath, ['branch', force ? '-D' : '-d', name]);
      } catch (err) {
        if (!force && /not fully merged/i.test((err as Error).message)) {
          await runGit(cfg.vaultPath, ['branch', '-D', name]);
        } else {
          throw err;
        }
      }
      this.db.deleteBranchMetadata(cfg.vaultPath, name);
      const status = await this.checkStatus(cfg, false);
      return {
        ok: true,
        status,
        message: `Branch "${name}" excluída.`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: msg,
        error: msg,
      };
    }
  }

  public async updateBranchMeta(
    vaultPath: string,
    branchName: string,
    color: string,
    description?: string
  ): Promise<GitBranchesOverview> {
    const cleanColor = color.trim() || '#4da3ff';
    if (description !== undefined) {
      try {
        await runGit(vaultPath, [
          'config',
          `branch.${branchName}.description`,
          description.trim(),
        ]);
      } catch {
        // Ignora se ainda não houver .git
      }
    }
    this.db.setBranchColor(
      vaultPath,
      branchName,
      cleanColor,
      description?.trim() ?? ''
    );
    return this.getBranchesOverview(vaultPath);
  }

  public syncSchedule(
    getConfig: () => SynapseConfig,
    onStatusUpdate: (status: GitSyncStatus) => void
  ): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    const cfg = getConfig();
    if (!cfg.gitSyncEnabled) {
      void this.checkStatus(cfg, false).then(onStatusUpdate);
      return;
    }

    const intervalMs = Math.max(15, cfg.gitSyncIntervalSec || 60) * 1000;
    this.pollTimer = setInterval(() => {
      const latestCfg = getConfig();
      if (!latestCfg.gitSyncEnabled) return;
      void this.checkStatus(latestCfg, true).then(onStatusUpdate);
    }, intervalMs);

    void this.checkStatus(cfg, true).then(onStatusUpdate);
  }

  public scheduleAutoPush(
    getConfig: () => SynapseConfig,
    getAuthor: () => { name: string; email: string } | null,
    onStatusUpdate: (status: GitSyncStatus) => void
  ): void {
    const cfg = getConfig();
    if (!cfg.gitSyncEnabled || !cfg.gitSyncAutoPushOnSave) return;

    if (this.autoPushTimer) {
      clearTimeout(this.autoPushTimer);
    }
    this.autoPushTimer = setTimeout(() => {
      this.autoPushTimer = null;
      const latestCfg = getConfig();
      if (!latestCfg.gitSyncEnabled || !latestCfg.gitSyncAutoPushOnSave) return;
      void this.push(latestCfg, getAuthor()).then((res) => {
        onStatusUpdate(res.status);
      });
    }, 3000);
  }

  public async getGitGraph(
    vaultPath: string,
    limit = 60
  ): Promise<GitGraphData> {
    if (!vaultPath || !fs.existsSync(path.join(vaultPath, '.git'))) {
      return {
        isGitRepo: false,
        currentBranch: '',
        branches: [],
        commits: [],
      };
    }

    let currentBranch = 'main';
    try {
      const { stdout } = await runGit(vaultPath, [
        'rev-parse',
        '--abbrev-ref',
        'HEAD',
      ]);
      if (stdout) currentBranch = stdout;
    } catch {
      // Repositório sem commits ainda
    }

    let branches: string[] = [];
    try {
      const { stdout } = await runGit(vaultPath, [
        'branch',
        '--format=%(refname:short)',
      ]);
      branches = stdout
        .split('\n')
        .map((b) => b.trim())
        .filter(Boolean);
    } catch {
      branches = [];
    }

    let rawLog = '';
    try {
      const { stdout } = await runGit(vaultPath, [
        'log',
        '--all',
        '--topo-order',
        `-n`,
        String(limit),
        '--pretty=format:%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D',
      ]);
      rawLog = stdout;
    } catch {
      return {
        isGitRepo: true,
        currentBranch,
        branches,
        commits: [],
      };
    }

    if (!rawLog.trim()) {
      return {
        isGitRepo: true,
        currentBranch,
        branches,
        commits: [],
      };
    }

    const savedMeta = this.db.getBranchMetadataMap(vaultPath);
    const laneColors = new Map<number, string>();
    const activeLanes: Array<string | null> = [];
    const commits: GitGraphCommit[] = [];

    for (const line of rawLog.split('\n')) {
      const parts = line.split('\x1f');
      if (parts.length < 6) continue;
      const hash = parts[0].trim();
      const parents = parts[1].trim() ? parts[1].trim().split(/\s+/) : [];
      const authorName = parts[2].trim();
      const authorEmail = parts[3].trim();
      const timestamp = (Number.parseInt(parts[4].trim(), 10) || 0) * 1000;
      const subject = parts[5].trim();
      const refsRaw = (parts[6] ?? '').trim();
      const refs = refsRaw
        ? refsRaw
            .split(',')
            .map((r) => r.trim())
            .filter(Boolean)
        : [];

      let lane = activeLanes.indexOf(hash);
      if (lane === -1) {
        lane = activeLanes.indexOf(null);
        if (lane === -1) {
          lane = activeLanes.length;
          activeLanes.push(hash);
        } else {
          activeLanes[lane] = hash;
        }
      }

      if (parents.length > 0) {
        activeLanes[lane] = parents[0];
        for (let pIdx = 1; pIdx < parents.length; pIdx++) {
          const pHash = parents[pIdx];
          if (!activeLanes.includes(pHash)) {
            const emptySlot = activeLanes.indexOf(null);
            if (emptySlot === -1) activeLanes.push(pHash);
            else activeLanes[emptySlot] = pHash;
          }
        }
      } else {
        activeLanes[lane] = null;
      }

      let matchedBranchColor: string | undefined;
      for (const ref of refs) {
        const cleanRef = ref
          .replace(/^HEAD\s*->\s*/, '')
          .replace(/^origin\//, '')
          .trim();
        if (savedMeta[cleanRef]?.color) {
          matchedBranchColor = savedMeta[cleanRef].color;
          break;
        }
      }
      if (matchedBranchColor) {
        laneColors.set(lane, matchedBranchColor);
      }

      const commitColor =
        matchedBranchColor ??
        laneColors.get(lane) ??
        GRAPH_LANE_COLORS[lane % GRAPH_LANE_COLORS.length];

      commits.push({
        hash,
        shortHash: hash.slice(0, 7),
        parents,
        authorName,
        authorEmail,
        timestamp,
        subject,
        refs,
        lane,
        color: commitColor,
      });
    }

    return {
      isGitRepo: true,
      currentBranch,
      branches,
      commits,
    };
  }

  public dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.autoPushTimer) {
      clearTimeout(this.autoPushTimer);
      this.autoPushTimer = null;
    }
  }

  public async restoreToCommit(
    cfg: SynapseConfig,
    commitHash: string,
    mode: 'restore-files' | 'new-branch' = 'restore-files'
  ): Promise<GitSyncActionResult> {
    const cleanHash = commitHash.trim();
    if (!/^[0-9a-fA-F]{6,40}$/.test(cleanHash)) {
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: 'Hash de commit inválido.',
        error: 'Hash de commit inválido.',
      };
    }

    try {
      const dirtyOut = (
        await runGit(cfg.vaultPath, ['status', '--porcelain'])
      ).stdout.trim();
      let stashed = false;
      if (dirtyOut.length > 0) {
        await runGit(cfg.vaultPath, [
          '-c',
          'user.name=Synapse',
          '-c',
          'user.email=synapse@local',
          'stash',
          'push',
          '-u',
          '-m',
          `synapse: auto-stash before restore ${cleanHash.slice(0, 7)}`,
        ]);
        stashed = true;
      }

      if (mode === 'new-branch') {
        const shortHash = cleanHash.slice(0, 7);
        let branchName = `restore-${shortHash}`;
        const existing = (
          await runGit(cfg.vaultPath, ['branch', '--list', branchName])
        ).stdout.trim();
        if (existing) {
          branchName = `restore-${shortHash}-${Date.now().toString(36).slice(-4)}`;
        }
        await runGit(cfg.vaultPath, ['checkout', '-b', branchName, cleanHash]);
        const status = await this.checkStatus(
          { ...cfg, gitSyncBranch: branchName },
          false
        );
        return {
          ok: true,
          status,
          message: `Branch "${branchName}" criada no commit ${shortHash}${stashed ? ' (alterações pendentes salvas em stash)' : ''}.`,
        };
      }

      await runGit(cfg.vaultPath, ['checkout', cleanHash, '--', '.']);
      const status = await this.checkStatus(cfg, false);
      return {
        ok: true,
        status,
        message: `Arquivos restaurados para o commit ${cleanHash.slice(0, 7)}${stashed ? ' (alterações anteriores salvas em stash)' : ''}.`,
      };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        status: this.getCachedStatus(cfg),
        message: msg,
        error: msg,
      };
    }
  }

  public exitGitMode(vaultPath: string): GitSyncStatus {
    this.dispose();
    this.lastStatus = null;
    if (vaultPath) {
      const gitDir = path.join(vaultPath, '.git');
      if (fs.existsSync(gitDir)) {
        fs.rmSync(gitDir, { recursive: true, force: true });
      }
    }
    const disabledStatus: GitSyncStatus = {
      enabled: false,
      isGitRepo: false,
      remoteUrl: '',
      branch: 'main',
      state: 'disabled',
      aheadCount: 0,
      behindCount: 0,
      dirtyCount: 0,
      dirtyFiles: [],
      lastCheckedAt: Date.now(),
      message: 'Modo Git desativado.',
    };
    this.lastStatus = disabledStatus;
    return disabledStatus;
  }

  private buildErrorStatus(
    enabled: boolean,
    remoteUrl: string,
    branch: string,
    errorMsg: string
  ): GitSyncStatus {
    return {
      enabled,
      isGitRepo: false,
      remoteUrl,
      branch,
      state: 'error',
      aheadCount: 0,
      behindCount: 0,
      dirtyCount: 0,
      lastCheckedAt: Date.now(),
      message: errorMsg,
      error: errorMsg,
    };
  }
}
