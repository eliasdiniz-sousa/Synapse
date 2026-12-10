import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CreateProjectInput,
  ProjectSummary,
  SynapseConfig,
} from '../../shared/types';

function sanitizeProjectName(raw: string): string {
  return raw.trim().replace(/[/\\:*?"<>|]/g, '-');
}

function extractSummaryFromMarkdown(md: string): string {
  const withoutFrontmatter = md.replace(/^---[\s\S]*?---\s*/, '');
  const lines = withoutFrontmatter
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('```'));
  if (lines.length === 0) return 'Projeto gerenciado no Synapse';
  const first = lines[0].replace(/^[-*>]\s*/, '');
  return first.length > 110 ? `${first.slice(0, 107)}...` : first;
}

export class ProjectService {
  private getVaultProjectsRoot(config: SynapseConfig): string {
    const sub = config.vaultProjectsSubfolder?.trim() || 'Projetos';
    return path.join(path.resolve(config.vaultPath), sub);
  }

  public listProjects(config: SynapseConfig): ProjectSummary[] {
    const pcRoot = config.projectsPcPath ? path.resolve(config.projectsPcPath) : '';
    const vaultProjectsRoot = config.vaultPath
      ? this.getVaultProjectsRoot(config)
      : '';

    const vaultProjectNames = new Set<string>();
    if (vaultProjectsRoot && fs.existsSync(vaultProjectsRoot)) {
      try {
        for (const d of fs.readdirSync(vaultProjectsRoot, { withFileTypes: true })) {
          if (d.isDirectory() && !d.name.startsWith('.')) {
            vaultProjectNames.add(d.name);
          }
        }
      } catch {
        // Ignora erro de leitura
      }
    }

    const disconnectedSet = new Set(
      (config.disconnectedProjects ?? []).map((p) => path.resolve(p))
    );

    const summaries: ProjectSummary[] = [];
    const seenPaths = new Set<string>();

    if (pcRoot && fs.existsSync(pcRoot)) {
      let pcEntries: fs.Dirent[] = [];
      try {
        pcEntries = fs.readdirSync(pcRoot, { withFileTypes: true });
      } catch {
        pcEntries = [];
      }

      for (const dirent of pcEntries) {
        if (!dirent.isDirectory() || dirent.name.startsWith('.')) continue;

        const projPcDir = path.join(pcRoot, dirent.name);
        const resolvedProj = path.resolve(projPcDir);
        if (disconnectedSet.has(resolvedProj)) continue;
        const vaultProjPath = path.join(projPcDir, 'VaultProj.md');
        const planPath = path.join(projPcDir, 'Plan.md');
        const hasVaultProj = fs.existsSync(vaultProjPath);
        const hasVaultFolder = vaultProjectNames.has(dirent.name);

        if (!hasVaultProj && !hasVaultFolder) continue;

        let summary = 'Sem descricao em VaultProj.md';
        let updatedAt = 0;

        try {
          if (hasVaultProj) {
            const content = fs.readFileSync(vaultProjPath, 'utf-8');
            summary = extractSummaryFromMarkdown(content);
            updatedAt = fs.statSync(vaultProjPath).mtimeMs;
          } else {
            updatedAt = fs.statSync(projPcDir).mtimeMs;
          }
        } catch {
          updatedAt = Date.now();
        }

        seenPaths.add(resolvedProj);
        summaries.push({
          name: dirent.name,
          pcPath: projPcDir,
          vaultFolderPath: vaultProjectsRoot
            ? path.join(vaultProjectsRoot, dirent.name)
            : '',
          vaultProjPath,
          planPath,
          hasPlan: fs.existsSync(planPath),
          summary,
          updatedAt,
        });
      }
    }

    for (const rawImported of config.importedProjects ?? []) {
      const resolvedProj = path.resolve(rawImported);
      if (seenPaths.has(resolvedProj) || disconnectedSet.has(resolvedProj)) continue;
      try {
        if (!fs.existsSync(resolvedProj) || !fs.statSync(resolvedProj).isDirectory()) {
          continue;
        }
      } catch {
        continue;
      }

      const name = path.basename(resolvedProj);
      const vaultProjPath = path.join(resolvedProj, 'VaultProj.md');
      const planPath = path.join(resolvedProj, 'Plan.md');
      const hasVaultProj = fs.existsSync(vaultProjPath);

      let summary = 'Projeto importado no Synapse';
      let updatedAt = 0;
      try {
        if (hasVaultProj) {
          const content = fs.readFileSync(vaultProjPath, 'utf-8');
          summary = extractSummaryFromMarkdown(content);
          updatedAt = fs.statSync(vaultProjPath).mtimeMs;
        } else {
          updatedAt = fs.statSync(resolvedProj).mtimeMs;
        }
      } catch {
        updatedAt = Date.now();
      }

      seenPaths.add(resolvedProj);
      summaries.push({
        name,
        pcPath: resolvedProj,
        vaultFolderPath: vaultProjectsRoot
          ? path.join(vaultProjectsRoot, name)
          : '',
        vaultProjPath,
        planPath,
        hasPlan: fs.existsSync(planPath),
        summary,
        updatedAt,
      });
    }

    summaries.sort((a, b) => b.updatedAt - a.updatedAt);
    return summaries;
  }

  public createProject(
    config: SynapseConfig,
    input: CreateProjectInput
  ): ProjectSummary {
    const cleanName = sanitizeProjectName(input.name);
    if (!cleanName) {
      throw new Error('Informe um nome valido para o projeto.');
    }
    if (!config.projectsPcPath?.trim()) {
      throw new Error(
        'Configure primeiro o Diretorio de Projetos no PC em Configuracoes.'
      );
    }

    const pcDir = path.join(path.resolve(config.projectsPcPath), cleanName);
    const vaultFolderPath = config.vaultPath?.trim()
      ? path.join(this.getVaultProjectsRoot(config), cleanName)
      : '';

    fs.mkdirSync(pcDir, { recursive: true });
    if (vaultFolderPath) {
      fs.mkdirSync(vaultFolderPath, { recursive: true });
    }

    const vaultProjPath = path.join(pcDir, 'VaultProj.md');
    const planPath = path.join(pcDir, 'Plan.md');
    const today = new Date().toISOString().slice(0, 10);
    const desc = input.description.trim() || 'Projeto criado no Synapse.';

    if (!fs.existsSync(vaultProjPath)) {
      const md = [
        '---',
        'tipo: projeto',
        'tags: [projeto, ativo]',
        `resumo: ${desc.replace(/\r?\n/g, ' ').slice(0, 140)}`,
        `atualizado_em: ${today}`,
        '---',
        '',
        `# ${cleanName}`,
        '',
        '## Visao Geral',
        '',
        desc,
        '',
        '## Diretorios Sincronizados',
        '',
        `- **Codigo no PC:** \`${pcDir}\``,
        vaultFolderPath ? `- **Notas no Cofre:** \`${vaultFolderPath}\`` : '',
        '',
      ]
        .filter((line) => line !== undefined)
        .join('\n');

      fs.writeFileSync(vaultProjPath, md, 'utf-8');
    }

    const stat = fs.statSync(vaultProjPath);
    return {
      name: cleanName,
      pcPath: pcDir,
      vaultFolderPath,
      vaultProjPath,
      planPath,
      hasPlan: fs.existsSync(planPath),
      summary: extractSummaryFromMarkdown(fs.readFileSync(vaultProjPath, 'utf-8')),
      updatedAt: stat.mtimeMs,
    };
  }

  public initSmartProject(config: SynapseConfig, rawName: string): ProjectSummary {
    return this.createProject(config, {
      name: rawName,
      description:
        'Projeto iniciado via Create Smart Project. Em estruturacao com o Antigravity CLI.',
    });
  }

  public importProject(config: SynapseConfig, dirPath: string): ProjectSummary {
    const resolved = path.resolve(dirPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error('Diretório selecionado não existe ou não é uma pasta.');
    }

    const name = path.basename(resolved);
    const vaultFolderPath = config.vaultPath?.trim()
      ? path.join(this.getVaultProjectsRoot(config), name)
      : '';

    if (vaultFolderPath) {
      fs.mkdirSync(vaultFolderPath, { recursive: true });
    }

    const vaultProjPath = path.join(resolved, 'VaultProj.md');
    const planPath = path.join(resolved, 'Plan.md');

    if (!fs.existsSync(vaultProjPath)) {
      const today = new Date().toISOString().slice(0, 10);
      const starter = [
        '---',
        'tipo: projeto',
        'tags: [projeto, ativo]',
        `resumo: Projeto ${name} importado para o Synapse.`,
        `atualizado_em: ${today}`,
        '---',
        '',
        `# ${name}`,
        '',
        `Projeto importado de \`${resolved}\`.`,
        '',
        '## Objetivo',
        '- Descreva aqui o objetivo principal deste projeto.',
        '',
      ].join('\n');
      fs.writeFileSync(vaultProjPath, starter, 'utf-8');
    }

    const stat = fs.statSync(vaultProjPath);
    return {
      name,
      pcPath: resolved,
      vaultFolderPath,
      vaultProjPath,
      planPath,
      hasPlan: fs.existsSync(planPath),
      summary: extractSummaryFromMarkdown(fs.readFileSync(vaultProjPath, 'utf-8')),
      updatedAt: stat.mtimeMs,
    };
  }

  public deleteProject(
    config: SynapseConfig,
    pcPath: string,
    vaultFolderPath?: string
  ): void {
    const resolvedPc = path.resolve(pcPath);
    const pcRoot = config.projectsPcPath ? path.resolve(config.projectsPcPath) : '';
    const isInsidePcRoot =
      Boolean(pcRoot) &&
      resolvedPc !== pcRoot &&
      resolvedPc.startsWith(pcRoot + path.sep);
    const isImported = (config.importedProjects ?? []).some(
      (p) => path.resolve(p) === resolvedPc
    );
    const homeDir = path.resolve(os.homedir());
    if (
      resolvedPc === '/' ||
      resolvedPc === homeDir ||
      (!isInsidePcRoot && !isImported)
    ) {
      throw new Error('Caminho do projeto no PC inválido para exclusão.');
    }

    if (fs.existsSync(resolvedPc)) {
      fs.rmSync(resolvedPc, { recursive: true, force: true });
    }

    if (vaultFolderPath && config.vaultPath?.trim()) {
      const resolvedVaultFolder = path.resolve(vaultFolderPath);
      const vaultRoot = path.resolve(config.vaultPath);
      if (
        resolvedVaultFolder !== vaultRoot &&
        resolvedVaultFolder.startsWith(vaultRoot + path.sep) &&
        fs.existsSync(resolvedVaultFolder)
      ) {
        fs.rmSync(resolvedVaultFolder, { recursive: true, force: true });
      }
    }
  }
}
