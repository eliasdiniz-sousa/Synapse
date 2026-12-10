import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConfigService,
  createDefaultConfig,
} from '../src/main/services/config-service';
import { GitSyncService } from '../src/main/services/git-sync-service';
import { PluginService } from '../src/main/services/plugin-service';
import { ProjectService } from '../src/main/services/project-service';
import {
  DEFAULT_THEME_PALETTE,
  LIGHT_THEME_PALETTE,
  parseJsonThemeObject,
  parseOmarchyColorsToml,
  ThemeService,
} from '../src/main/services/theme-service';
import { UserService } from '../src/main/services/user-service';
import { VaultDbService } from '../src/main/services/vault-db-service';
import {
  extractWikilinks,
  VaultService,
} from '../src/main/services/vault-service';
import {
  collectLeaves,
  createInitialLeaf,
  detachTabFromTree,
  pruneEmptyLeaves,
  splitLeafAndInsertTab,
} from '../src/renderer/core/store';
import { EditorState } from '@codemirror/state';
import { createLivePreviewExtension } from '../src/renderer/modules/editor/live-preview-extension';
import { parseFrontmatter } from '../src/renderer/modules/editor/markdown-utils';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('VaultService & Wikilinks Graph', () => {
  it('extrai conexoes estilo Obsidian ([[Wikilinks]] e links Markdown internos) ignorando URLs e codigo', () => {
    const md = [
      '# Nota Principal',
      'Conexao com [[Arquitetura]], ![[EmbedNota]], [[Sub/Notas|Alias Bonito]] e [[Ideia#Secao]].',
      'Link Markdown interno [Outro](<../Pasta/Outro Documento.md>) e [Codificado](Guia%20Basico.md#topo).',
      'Ignorar link externo [Google](https://google.com) e ancora local [Topo](#topo).',
      '```md',
      '[[NaoDeveContarDentroDeCodigo]]',
      '[Ignorar](dentro-codigo.md)',
      '```',
      'Inline `[[TambemNaoConta]]` aqui.',
    ].join('\n');

    expect(extractWikilinks(md)).toEqual([
      'Arquitetura',
      'EmbedNota',
      'Sub/Notas',
      'Ideia',
      '../Pasta/Outro Documento.md',
      'Guia Basico.md',
    ]);
  });

  it('executa CRUD completo, copia/cola recursivo e gera grafo de conexoes', () => {
    const vaultDir = makeTempDir('synapse-vault-');
    const svc = new VaultService();

    const folderA = svc.createFolder(vaultDir, 'Estudos');
    const doc1 = svc.createDocument(
      vaultDir,
      'Indice',
      '# Indice\n\nVeja [[Estudos/Grafo]] para detalhes.'
    );
    const doc2 = svc.createDocument(
      folderA,
      'Grafo',
      '# Grafo\n\nVoltar ao [[Indice]].'
    );

    // Renomear e copiar/colar
    const copiedPath = svc.pasteEntry(doc2.path, folderA);
    expect(path.basename(copiedPath)).toBe('Grafo (copia).md');

    const renamedPath = svc.renameEntry(copiedPath, 'Grafo Copia');
    expect(path.basename(renamedPath)).toBe('Grafo Copia.md');

    // Grafo direcionado: Indice -> Grafo, Grafo -> Indice e Grafo Copia -> Indice
    const graph = svc.getGraphData(vaultDir);
    expect(graph.nodes.length).toBe(3);
    expect(graph.edges.length).toBe(3);

    // Protecao contra exclusao fora do cofre
    expect(() => svc.deleteEntry('/tmp', [vaultDir])).toThrow();
    svc.deleteEntry(renamedPath, [vaultDir]);
    expect(fs.existsSync(renamedPath)).toBe(false);

    const graphAfterDelete = svc.getGraphData(vaultDir);
    expect(graphAfterDelete.nodes.length).toBe(2);
    expect(graphAfterDelete.edges.length).toBe(2);
    expect(graphAfterDelete.edges).toEqual(
      expect.arrayContaining([
        { source: doc1.path, target: doc2.path },
        { source: doc2.path, target: doc1.path },
      ])
    );
  });
});

describe('ThemeService (JSON customizado + Omarchy TOML + Padrao Azul Escuro)', () => {
  it('usa paleta escura azulada por padrao', () => {
    expect(DEFAULT_THEME_PALETTE.bgBase).toBe('#060a13');
    expect(DEFAULT_THEME_PALETTE.accent).toBe('#4da3ff');
  });

  it('interpreta JSON customizado do Synapse e deriva tokens faltantes', () => {
    const parsed = parseJsonThemeObject({
      name: 'Elias Blue',
      colors: {
        bgBase: '#040814',
        accent: '#38bdf8',
      },
    });
    expect(parsed.name).toBe('Elias Blue');
    expect(parsed.palette.bgBase).toBe('#040814');
    expect(parsed.palette.accent).toBe('#38bdf8');
    expect(parsed.palette.bgSurface).not.toBe('#040814');
  });

  it('interpreta colors.toml do Omarchy corretamente', () => {
    const toml = [
      'background = "#1a1b26"',
      'foreground = "#c0caf5"',
      'accent = "#7aa2f7" # azul tokyo',
      'color2 = "#9ece6a"',
    ].join('\n');

    const palette = parseOmarchyColorsToml(toml);
    expect(palette.bgBase).toBe('#1a1b26');
    expect(palette.textPrimary).toBe('#c0caf5');
    expect(palette.accent).toBe('#7aa2f7');
    expect(palette.success).toBe('#9ece6a');
  });

  it('interpreta vscode-theme.json gerado pelo Omarchy e persiste configuracoes do grafo', () => {
    const parsed = parseJsonThemeObject({
      name: 'Omarchy • Tokyo Night',
      type: 'dark',
      colors: {
        'editor.background': '#1a1b26',
        'sideBar.background': '#16161e',
        'editor.foreground': '#c0caf5',
        'button.background': '#7aa2f7',
      },
    });
    expect(parsed.palette.bgBase).toBe('#1a1b26');
    expect(parsed.palette.bgSurface).toBe('#16161e');
    expect(parsed.palette.accent).toBe('#7aa2f7');

    const cfgDir = makeTempDir('synapse-cfg-');
    const cfgSvc1 = new ConfigService(cfgDir);
    cfgSvc1.update({
      graphShowArrows: false,
      graphNodeScale: 1.45,
      graphCenterForce: 0.02,
      graphLinkDistance: 140,
      uiZoom: 1.15,
      syncOmarchyTheme: true,
    });

    const cfgSvc2 = new ConfigService(cfgDir);
    const loaded = cfgSvc2.get();
    expect(loaded.graphShowArrows).toBe(false);
    expect(loaded.graphNodeScale).toBe(1.45);
    expect(loaded.graphCenterForce).toBe(0.02);
    expect(loaded.graphLinkDistance).toBe(140);
    expect(loaded.uiZoom).toBe(1.15);
    expect(loaded.syncOmarchyTheme).toBe(true);

    const themeSvc = new ThemeService();
    const lightStatus = themeSvc.resolveStatus({ ...loaded, themeMode: 'light' });
    expect(lightStatus.source).toBe('light');
    expect(lightStatus.palette.bgBase).toBe(LIGHT_THEME_PALETTE.bgBase);

    const darkStatus = themeSvc.resolveStatus({ ...loaded, themeMode: 'dark' });
    expect(darkStatus.source).toBe('dark');
    expect(darkStatus.palette.bgBase).toBe(DEFAULT_THEME_PALETTE.bgBase);
  });
});

describe('ProjectService (Create Project sincronizado)', () => {
  it('cria pasta no Cofre livre e VaultProj.md na raiz do projeto no PC', () => {
    const vaultDir = makeTempDir('synapse-proj-vault-');
    const pcProjectsDir = makeTempDir('synapse-proj-pc-');
    const cfg = {
      ...createDefaultConfig(),
      vaultPath: vaultDir,
      projectsPcPath: pcProjectsDir,
      vaultProjectsSubfolder: 'Projetos',
    };

    const projectSvc = new ProjectService();
    const created = projectSvc.createProject(cfg, {
      name: 'Orion',
      description: 'Motor de notas em Electron.',
    });

    expect(fs.existsSync(created.vaultProjPath)).toBe(true);
    expect(created.vaultProjPath).toBe(path.join(pcProjectsDir, 'Orion', 'VaultProj.md'));
    expect(fs.existsSync(path.join(vaultDir, 'Projetos', 'Orion'))).toBe(true);
    // Pasta no Cofre permanece livre para notas complementares
    expect(fs.existsSync(path.join(vaultDir, 'Projetos', 'Orion', 'VaultProj.md'))).toBe(false);

    const listed = projectSvc.listProjects(cfg);
    expect(listed.length).toBe(1);
    expect(listed[0].name).toBe('Orion');

    // Desconectar mantém arquivos no PC mas remove da lista
    const disconnectedCfg = {
      ...cfg,
      disconnectedProjects: [created.pcPath],
    };
    expect(projectSvc.listProjects(disconnectedCfg).length).toBe(0);
    expect(fs.existsSync(created.pcPath)).toBe(true);

    // Deletar remove arquivos e diretórios no PC e no cofre
    projectSvc.deleteProject(cfg, created.pcPath, created.vaultFolderPath);
    expect(fs.existsSync(created.pcPath)).toBe(false);
    expect(fs.existsSync(created.vaultFolderPath)).toBe(false);

    // Importar diretório externo fora de projectsPcPath
    const externalDir = makeTempDir('synapse-proj-external-');
    const imported = projectSvc.importProject(cfg, externalDir);
    expect(fs.existsSync(imported.vaultProjPath)).toBe(true);
    expect(fs.existsSync(imported.vaultFolderPath)).toBe(true);

    const cfgWithImport = { ...cfg, importedProjects: [externalDir] };
    const listedWithImport = projectSvc.listProjects(cfgWithImport);
    expect(listedWithImport.some((p) => p.pcPath === path.resolve(externalDir))).toBe(true);

    projectSvc.deleteProject(cfgWithImport, imported.pcPath, imported.vaultFolderPath);
    expect(fs.existsSync(externalDir)).toBe(false);
  });

  it('detecta ausência de cofre cadastrado inicialmente em ConfigService (hasRegisteredVault)', () => {
    const cfgDir = makeTempDir('synapse-cfg-empty-');
    const cfgSvc = new ConfigService(cfgDir);
    expect(cfgSvc.hasRegisteredVault()).toBe(false);

    const vaultDir = makeTempDir('synapse-vault-reg-');
    cfgSvc.update({ vaultPath: vaultDir });
    expect(cfgSvc.hasRegisteredVault()).toBe(true);
  });
});

describe('Split View Tree & Frontmatter YAML', () => {
  it('divide painel em cima/baixo/esquerda/direita e limpa folhas vazias', () => {
    const initial = createInitialLeaf();
    initial.tabs.push(
      { id: 't1', kind: 'markdown', title: 'A.md', filePath: '/a.md' },
      { id: 't2', kind: 'graph', title: 'Grafo (2D)', graphDimension: '2d' }
    );
    initial.activeTabId = 't1';

    const { tree: afterDetach, detached } = detachTabFromTree(initial, initial.id, 't2');
    expect(detached?.id).toBe('t2');

    const { tree: splitted, newLeafId } = splitLeafAndInsertTab(
      afterDetach,
      initial.id,
      'bottom',
      detached!
    );
    expect(splitted.type).toBe('split');
    if (splitted.type === 'split') {
      expect(splitted.axis).toBe('column');
    }
    expect(collectLeaves(splitted).length).toBe(2);

    const { tree: afterClose } = detachTabFromTree(splitted, newLeafId, 't2');
    const pruned = pruneEmptyLeaves(afterClose);
    expect(collectLeaves(pruned).length).toBe(1);
  });

  it('extrai Frontmatter YAML com tags em array', () => {
    const md = [
      '---',
      'tipo: projeto',
      'tags: [arquitetura, electron, ativo]',
      'resumo: Nota de teste',
      '---',
      '',
      '# Titulo',
    ].join('\n');

    const fm = parseFrontmatter(md);
    expect(fm).not.toBeNull();
    expect(fm?.entries.find((e) => e.key === 'tags')?.tags).toEqual([
      'arquitetura',
      'electron',
      'ativo',
    ]);
  });

  it('monta Live Preview StateField sem erro em documentos com Frontmatter, Tabela e Blocos de Codigo (ex.: _START_HERE.md)', () => {
    const complexMd = [
      '---',
      'tipo: nucleo',
      'tags: [nucleo, arquitetura, ativo]',
      '---',
      '',
      '# _START_HERE — Bootloader do `Ai Nexus`',
      '',
      '> **Leitura:** [GUIA_DO_COFRE.md](<GUIA_DO_COFRE.md>)',
      '',
      '---',
      '',
      '| Pasta | Funcao | Entrada |',
      '| :--- | :--- | :--- |',
      '| `Nucleo/` | **Regras** | [Nucleo/sobre.md](<Nucleo/sobre.md>) |',
      '',
      '```bash',
      'echo "hello"',
      '```',
    ].join('\n');

    const state = EditorState.create({
      doc: complexMd,
      extensions: [
        createLivePreviewExtension({
          enabled: true,
          hideFrontmatter: true,
          onOpenWikilink: () => {},
          onOpenLink: () => {},
        }),
      ],
    });

    expect(state.doc.lines).toBe(18);
    // Simula mover cursor para dentro da tabela e depois para o bloco de codigo
    const tr = state.update({ selection: { anchor: complexMd.indexOf('| Pasta') } });
    expect(tr.state.selection.main.anchor).toBeGreaterThan(0);
  });
});

describe('UserService (Meta Cofre SQLite Data + Analytics em Cache)', () => {
  it('cria banco Data por cofre, isola contas, registra autoria/pushes e calcula docsPerFolder apenas na raiz', () => {
    const cfgDir = makeTempDir('synapse-user-cfg-');
    const vaultDir = makeTempDir('synapse-user-vault-');
    const secondVault = makeTempDir('synapse-user-vault-2-');

    const userSvc = new UserService(cfgDir);
    expect(userSvc.getState(vaultDir).isMetaVault).toBe(false);

    const metaState = userSvc.enableMetaVault(
      vaultDir,
      'git@github.com:elias/cofre.git',
      'main'
    );
    expect(metaState.isMetaVault).toBe(true);
    expect(fs.existsSync(path.join(vaultDir, 'Data'))).toBe(true);

    const reg = userSvc.register(vaultDir, {
      name: 'Elias Silva',
      email: 'elias@exemplo.com',
      password: 'segredo123',
      rememberSession: true,
    });
    expect(reg.ok).toBe(true);
    expect(reg.state.loggedIn).toBe(true);
    expect(reg.state.user?.name).toBe('Elias Silva');
    expect(userSvc.getActiveGitAuthor(vaultDir)).toMatchObject({
      name: 'Elias Silva',
      email: 'elias@exemplo.com',
    });

    // Segundo cofre tem contas isoladas
    expect(userSvc.getState(secondVault).accounts).toHaveLength(0);

    const out = userSvc.logout(vaultDir);
    expect(out.loggedIn).toBe(false);
    const badLogin = userSvc.login(vaultDir, {
      email: 'elias@exemplo.com',
      password: 'errada',
      rememberSession: false,
    });
    expect(badLogin.ok).toBe(false);
    const goodLogin = userSvc.login(vaultDir, {
      email: 'elias@exemplo.com',
      password: 'segredo123',
      rememberSession: true,
    });
    expect(goodLogin.ok).toBe(true);

    const upd = userSvc.updateProfile(vaultDir, {
      name: 'Elias Dev',
      email: 'elias.dev@exemplo.com',
    });
    expect(upd.ok).toBe(true);
    expect(upd.state.user?.name).toBe('Elias Dev');

    const vaultSvc = new VaultService();
    const pastaPai = vaultSvc.createFolder(vaultDir, 'Projetos');
    const subPasta = vaultSvc.createFolder(pastaPai, 'Subpasta');
    vaultSvc.createDocument(
      pastaPai,
      'Nota A',
      '# Nota A\n\nSynapse conhecimento grafo [[Nota B]] #arquitetura'
    );
    vaultSvc.createDocument(
      subPasta,
      'Nota B',
      '# Nota B\n\nSynapse conhecimento conexoes #arquitetura'
    );

    // Atribui automaticamente documentos existentes no Meta Cofre ao usuário inicial
    const assignedCount = userSvc.assignExistingDocumentsToUser(vaultDir, vaultSvc);
    expect(assignedCount).toBe(2);
    userSvc.recordPush(vaultDir, 'Primeiro push');

    const member = userSvc.getMemberStats(vaultDir, upd.state.user!.id);
    expect(member?.documentsWritten).toBe(2);
    expect(member?.pushCount).toBe(1);

    const firstStats = userSvc.getAnalytics(vaultDir, vaultSvc, false);
    expect(firstStats.fromCache).toBe(false);
    expect(firstStats.totalDocuments).toBe(2);
    expect(firstStats.totalConnections).toBe(1);
    expect(firstStats.topWords.some((w) => w.word === 'synapse')).toBe(true);
    // Pasta Projetos deve contar apenas 1 doc (na raiz dela), não o da Subpasta
    expect(
      firstStats.docsPerFolder.find((f) => f.folder === 'Projetos')?.count
    ).toBe(1);
    expect(
      firstStats.docsPerFolder.find((f) => f.folder === 'Projetos/Subpasta')?.count
    ).toBe(1);

    vaultSvc.createDocument(vaultDir, 'Nota C', '# Nota C\n\nNovo conteudo');
    const cachedStats = userSvc.getAnalytics(vaultDir, vaultSvc, false);
    expect(cachedStats.fromCache).toBe(true);
    expect(cachedStats.totalDocuments).toBe(2);

    const refreshedStats = userSvc.getAnalytics(vaultDir, vaultSvc, true);
    expect(refreshedStats.fromCache).toBe(false);
    expect(refreshedStats.totalDocuments).toBe(3);

    const cfgSvc = new ConfigService(cfgDir);
    vaultSvc.createDocument(secondVault, 'Outro', '# Outro Cofre');
    cfgSvc.update({ vaultPath: vaultDir });
    const updatedCfg = cfgSvc.update({ vaultPath: secondVault });
    expect(updatedCfg.recentVaults).toContain(vaultDir);
    expect(updatedCfg.recentVaults).toContain(secondVault);

    const secondStats = userSvc.getAnalytics(secondVault, vaultSvc, false);
    expect(secondStats.totalDocuments).toBe(1);
    expect(secondStats.vaultPath).toBe(secondVault);
  });
});

describe('GitSyncService (Sincronização em Equipe via Git)', () => {
  it('conecta dois cofres via repositório bare, faz push com autor e detecta behind/pull', async () => {
    const { execFileSync } = await import('node:child_process');
    const bareRepo = makeTempDir('synapse-bare-repo-');
    const vaultA = makeTempDir('synapse-git-a-');
    const vaultB = makeTempDir('synapse-git-b-');

    execFileSync('git', ['init', '--bare', '-b', 'main', bareRepo]);

    const gitSvc = new GitSyncService();
    const connA = await gitSvc.connectRepository(vaultA, bareRepo, 'main');
    expect(connA.ok).toBe(true);

    fs.writeFileSync(path.join(vaultA, 'Equipe.md'), '# Nota da Equipe\n', 'utf-8');
    const cfgA = {
      ...createDefaultConfig(),
      vaultPath: vaultA,
      gitSyncEnabled: true,
      gitSyncRemoteUrl: bareRepo,
      gitSyncBranch: 'main',
    };
    const pushRes = await gitSvc.push(cfgA, {
      name: 'Elias',
      email: 'elias@exemplo.com',
    });
    expect(pushRes.ok).toBe(true);
    expect(pushRes.status.state).toBe('synced');

    const logAuthor = execFileSync('git', ['log', '-1', '--pretty=%an <%ae>'], {
      cwd: vaultA,
      encoding: 'utf-8',
    }).trim();
    expect(logAuthor).toBe('Elias <elias@exemplo.com>');

    const connB = await gitSvc.connectRepository(vaultB, bareRepo, 'main');
    expect(connB.ok).toBe(true);

    const cfgB = {
      ...createDefaultConfig(),
      vaultPath: vaultB,
      gitSyncEnabled: true,
      gitSyncRemoteUrl: bareRepo,
      gitSyncBranch: 'main',
    };
    const stB = await gitSvc.checkStatus(cfgB, true);
    expect(stB.state).toBe('behind');
    expect(stB.behindCount).toBe(1);

    const pullRes = await gitSvc.pull(cfgB);
    expect(pullRes.ok).toBe(true);
    expect(fs.existsSync(path.join(vaultB, 'Equipe.md'))).toBe(true);
    expect(pullRes.status.state).toBe('synced');

    const gitGraph = await gitSvc.getGitGraph(vaultB);
    expect(gitGraph.isGitRepo).toBe(true);
    expect(gitGraph.commits.length).toBeGreaterThanOrEqual(1);
    expect(gitGraph.commits[0].authorName).toBe('Elias');

    // Push criando nova branch com título, descrição e descrição da branch
    fs.writeFileSync(path.join(vaultA, 'BranchNote.md'), '# Branch\n', 'utf-8');
    const branchPush = await gitSvc.push(
      cfgA,
      { name: 'Elias', email: 'elias@exemplo.com' },
      {
        title: 'feat: nota na branch',
        description: 'Descricao detalhada do push',
        createNewBranch: true,
        newBranchName: 'feature/notas-equipe',
        newBranchDescription: 'Branch para notas da equipe',
        newBranchColor: '#f97316',
      }
    );
    expect(branchPush.ok).toBe(true);
    expect(branchPush.status.branch).toBe('feature/notas-equipe');
    expect(branchPush.status.dirtyCount).toBe(0);
    expect(branchPush.status.state).toBe('synced');

    const overview = await gitSvc.getBranchesOverview(vaultA);
    const featBranch = overview.branches.find(
      (b) => b.name === 'feature/notas-equipe'
    );
    expect(featBranch?.current).toBe(true);
    expect(featBranch?.description).toBe('Branch para notas da equipe');
    expect(featBranch?.color).toBe('#f97316');

    const graphWithColor = await gitSvc.getGitGraph(vaultA);
    expect(graphWithColor.commits[0].color).toBe('#f97316');

    // Modificar cor de branch já existente e criar branch sem nome personalizado
    const updatedMeta = await gitSvc.updateBranchMeta(
      vaultA,
      'feature/notas-equipe',
      '#22c55e'
    );
    expect(
      updatedMeta.branches.find((b) => b.name === 'feature/notas-equipe')?.color
    ).toBe('#22c55e');

    const autoNamed = await gitSvc.createBranch(cfgA, '', undefined, false);
    expect(autoNamed.ok).toBe(true);

    const fullMsg = execFileSync('git', ['log', '-1', '--pretty=%B'], {
      cwd: vaultA,
      encoding: 'utf-8',
    });
    expect(fullMsg).toContain('feat: nota na branch');
    expect(fullMsg).toContain('Descricao detalhada do push');

    // Checkout, merge e delete branch
    const chkMain = await gitSvc.checkoutBranch(cfgA, 'main');
    expect(chkMain.ok).toBe(true);
    const merged = await gitSvc.mergeBranch(cfgA, 'feature/notas-equipe');
    expect(merged.ok).toBe(true);
    expect(fs.existsSync(path.join(vaultA, 'BranchNote.md'))).toBe(true);
    const deleted = await gitSvc.deleteBranch(cfgA, 'feature/notas-equipe');
    expect(deleted.ok).toBe(true);
  });

  it('restaura arquivos ou cria branch a partir de um commit especifico (restoreToCommit)', async () => {
    const { execFileSync } = await import('node:child_process');
    const dir = makeTempDir('synapse-git-restore-');
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@local'], { cwd: dir });

    fs.writeFileSync(path.join(dir, 'Nota.md'), 'versao 1', 'utf-8');
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'commit v1'], { cwd: dir });
    const hashV1 = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: dir,
      encoding: 'utf-8',
    }).trim();

    fs.writeFileSync(path.join(dir, 'Nota.md'), 'versao 2', 'utf-8');
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'commit v2'], { cwd: dir });

    const gitSvc = new GitSyncService();
    const cfg = {
      vaultPath: dir,
      gitSyncEnabled: true,
      gitSyncRemoteUrl: '',
      gitSyncBranch: 'main',
      gitSyncAutoPull: false,
      gitSyncAutoPush: false,
      gitSyncIntervalSec: 300,
    } as any;

    const resFiles = await gitSvc.restoreToCommit(cfg, hashV1, 'restore-files');
    expect(resFiles.ok).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'Nota.md'), 'utf-8')).toBe('versao 1');

    const resBranch = await gitSvc.restoreToCommit(cfg, hashV1, 'new-branch');
    expect(resBranch.ok).toBe(true);
    const currentBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: dir,
      encoding: 'utf-8',
    }).trim();
    expect(currentBranch.startsWith('restore-')).toBe(true);
  });

  it('sai do modo Git removendo .git, desativando Meta Cofre e preservando os documentos', async () => {
    const { execFileSync } = await import('node:child_process');
    const dir = makeTempDir('synapse-git-exit-');
    const cfgDir = makeTempDir('synapse-cfg-exit-');
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'NotaPreservada.md'), '# Conteudo', 'utf-8');

    const userSvc = new UserService(cfgDir);
    userSvc.enableMetaVault(dir, 'git@github.com:teste/repo.git', 'main');
    const reg = userSvc.register(dir, {
      name: 'Elias',
      email: 'elias@local.dev',
      password: 'senha1234',
      rememberSession: false,
    });
    expect(reg.ok).toBe(true);
    expect(reg.state.isMetaVault).toBe(true);
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(true);

    const gitSvc = new GitSyncService();
    const disabledStatus = gitSvc.exitGitMode(dir);
    const nextUserState = userSvc.disableMetaVault(dir);

    expect(disabledStatus.enabled).toBe(false);
    expect(disabledStatus.isGitRepo).toBe(false);
    expect(disabledStatus.state).toBe('disabled');
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(false);
    expect(nextUserState.isMetaVault).toBe(false);
    expect(nextUserState.loggedIn).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'NotaPreservada.md'), 'utf-8')).toBe('# Conteudo');
  });
});

describe('JSON Canvas (.canvas)', () => {
  it('cria arquivo .canvas no padrão JSON Canvas, aparece na árvore sem poluir markdownFiles e persiste nós/arestas', () => {
    const vaultDir = makeTempDir('synapse-canvas-');
    const vaultSvc = new VaultService();

    const created = vaultSvc.createCanvas(vaultDir, 'Mapa Mental');
    expect(created.name).toBe('Mapa Mental.canvas');
    expect(JSON.parse(created.content)).toEqual({ nodes: [], edges: [] });

    const sampleCanvas = {
      nodes: [
        { id: 'n1', type: 'text', x: 0, y: 0, width: 240, height: 120, text: '# Ideia' },
        { id: 'n2', type: 'group', x: -20, y: -40, width: 320, height: 220, label: 'Grupo' },
      ],
      edges: [
        { id: 'e1', fromNode: 'n1', fromSide: 'right', toNode: 'n2', toSide: 'left', toEnd: 'arrow' },
      ],
      synapseStrokes: [
        { id: 's1', color: '#4da3ff', width: 3, points: [{ x: 10, y: 10 }, { x: 40, y: 40 }] },
      ],
    };
    vaultSvc.writeDocument(created.path, JSON.stringify(sampleCanvas, null, 2));

    const readBack = vaultSvc.readDocument(created.path);
    const parsed = JSON.parse(readBack.content);
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.edges).toHaveLength(1);
    expect(parsed.synapseStrokes).toHaveLength(1);

    const snap = vaultSvc.getSnapshot(vaultDir);
    expect(snap.tree.some((e) => e.name === 'Mapa Mental.canvas')).toBe(true);
    expect(snap.markdownFiles).toHaveLength(0);

    // Verifica imagens no explorador e conexões do .canvas no grafo
    fs.writeFileSync(path.join(vaultDir, 'diagrama.png'), 'fake-png');
    const docTarget = vaultSvc.createDocument(vaultDir, 'Arquitetura', '# Arquitetura');
    const canvasWithDoc = {
      nodes: [
        { id: 'n1', type: 'file', x: 0, y: 0, width: 280, height: 190, file: docTarget.path },
      ],
      edges: [],
    };
    vaultSvc.writeDocument(created.path, JSON.stringify(canvasWithDoc, null, 2));

    const snap2 = vaultSvc.getSnapshot(vaultDir);
    expect(snap2.tree.some((e) => e.name === 'diagrama.png')).toBe(true);
    expect(snap2.markdownFiles).toHaveLength(1);

    const graph = vaultSvc.getGraphData(vaultDir);
    const canvasNode = graph.nodes.find((n) => n.path === created.path);
    expect(canvasNode?.kind).toBe('canvas');
    expect(canvasNode?.degree).toBe(1);
    expect(
      graph.edges.some(
        (e) => e.source === created.path && e.target === docTarget.path
      )
    ).toBe(true);
  });
});

describe('Visualizador SQLite (Data e .sqlite)', () => {
  it('lista arquivos SQLite no snapshot, lê tabelas de Data mascarando senhas e detecta arquivo criptografado/corrompido', () => {
    const cfgDir = makeTempDir('synapse-sqlite-cfg-');
    const vaultDir = makeTempDir('synapse-sqlite-vault-');

    const userSvc = new UserService(cfgDir);
    userSvc.enableMetaVault(vaultDir, 'git@github.com:elias/teste.git', 'main');
    userSvc.register(vaultDir, {
      name: 'Elias',
      email: 'elias@exemplo.com',
      password: 'segredo123',
      rememberSession: false,
    });

    const vaultSvc = new VaultService();
    const snap = vaultSvc.getSnapshot(vaultDir);
    expect(snap.tree.some((e) => e.name === 'Data')).toBe(true);
    expect(snap.markdownFiles).toHaveLength(0);

    const dbSvc = new VaultDbService();
    const inspected = dbSvc.inspectSqliteFile(path.join(vaultDir, 'Data'));
    expect(inspected.ok).toBe(true);
    expect(inspected.encryptedOrCorrupted).toBe(false);
    const usersTable = inspected.tables.find((t) => t.name === 'users');
    expect(usersTable?.rowCount).toBe(1);
    expect(usersTable?.rows[0].password_hash).toBe('•••••••• (protegido)');

    const corruptPath = path.join(vaultDir, 'segredo.sqlite');
    fs.writeFileSync(corruptPath, 'dados-criptografados-aleatorios', 'utf-8');
    const corruptSnap = vaultSvc.getSnapshot(vaultDir);
    expect(corruptSnap.tree.some((e) => e.name === 'segredo.sqlite')).toBe(true);

    const corruptRes = dbSvc.inspectSqliteFile(corruptPath);
    expect(corruptRes.ok).toBe(false);
    expect(corruptRes.encryptedOrCorrupted).toBe(true);

    // Integridade e reparo do banco Data
    const healthyReport = dbSvc.checkIntegrity(vaultDir);
    expect(healthyReport.exists).toBe(true);
    expect(healthyReport.healthy).toBe(true);

    // Simula registro órfão e cor inválida em branch_metadata
    dbSvc.recordDocumentAuthor(
      vaultDir,
      path.join(vaultDir, 'NaoExiste.md'),
      'NaoExiste.md',
      { id: 'u1', name: 'Elias', email: 'elias@exemplo.com' }
    );
    dbSvc.setBranchColor(vaultDir, 'main', 'cor-invalida');

    const badReport = dbSvc.checkIntegrity(vaultDir);
    expect(badReport.healthy).toBe(false);
    expect(badReport.issues.length).toBeGreaterThanOrEqual(2);

    const repairRes = dbSvc.repairDatabase(vaultDir);
    expect(repairRes.ok).toBe(true);
    expect(repairRes.report.healthy).toBe(true);
  });
});

describe('PluginService (Sistema de Plugins TS/CSS/HTML)', () => {
  it('cria plugin exemplo TS/CSS/HTML, transpila main.ts, persiste estado, settings e bloqueia path traversal', () => {
    const cfgDir = makeTempDir('synapse-plugins-');
    const pluginSvc = new PluginService(cfgDir);

    const sampleRes = pluginSvc.createSamplePlugin();
    expect(sampleRes.ok).toBe(true);
    expect(sampleRes.plugin?.manifest.id).toBe('synapse-starter-kit');
    expect(sampleRes.plugin?.compiledCode).toContain('activate');
    expect(sampleRes.plugin?.stylesCss).toContain('.starter-card');
    expect(sampleRes.plugin?.templateHtml).toContain('starter-open-float');

    // Desativar e persistir entre instâncias
    pluginSvc.setPluginEnabled('synapse-starter-kit', false);
    const pluginSvc2 = new PluginService(cfgDir);
    const listed = pluginSvc2.listPlugins();
    expect(listed.length).toBe(1);
    expect(listed[0].enabled).toBe(false);

    // Salvar settings e ler asset seguro
    pluginSvc2.savePluginSettings('synapse-starter-kit', { greeting: 'Oi!' });
    const reloaded = pluginSvc2.listPlugins();
    expect(reloaded[0].settings.greeting).toBe('Oi!');
    expect(pluginSvc2.readPluginAsset('synapse-starter-kit', 'view.html')).toContain('starter-card');
    expect(() => pluginSvc2.readPluginAsset('synapse-starter-kit', '../plugins-state.json')).toThrow();

    // Desinstalar
    const uninst = pluginSvc2.uninstallPlugin('synapse-starter-kit');
    expect(uninst.ok).toBe(true);
    expect(uninst.plugins.length).toBe(0);
  });
});
