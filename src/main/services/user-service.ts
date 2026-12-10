import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  LocalUserProfile,
  UserLoginInput,
  UserRegisterInput,
  UserSessionState,
  UserUpdateProfileInput,
  VaultAnalytics,
  VaultEntry,
  VaultMemberStats,
} from '../../shared/types';
import { VaultDbService, type StoredVaultUser } from './vault-db-service';
import type { VaultService } from './vault-service';

const AVATAR_COLORS = [
  '#4da3ff',
  '#38bdf8',
  '#818cf8',
  '#34d399',
  '#fbbf24',
  '#f472b6',
];

const STOPWORDS = new Set([
  'para', 'como', 'mais', 'muito', 'sobre', 'entre', 'quando', 'onde', 'porque',
  'isso', 'isto', 'aquilo', 'esse', 'essa', 'este', 'esta', 'eles', 'elas',
  'nosso', 'nossa', 'seus', 'suas', 'pelo', 'pela', 'pelos', 'pelas', 'com',
  'sem', 'sob', 'das', 'dos', 'uma', 'uns', 'umas', 'nao', 'sim', 'tambem',
  'ainda', 'depois', 'antes', 'agora', 'aqui', 'tudo', 'cada', 'pode', 'podem',
  'fazer', 'feito', 'ter', 'tem', 'ser', 'sao', 'foi', 'era', 'estar',
  'estao', 'vai', 'vao', 'que', 'por', 'mas', 'meu',
  'that', 'this', 'with', 'from', 'your', 'have', 'has', 'had', 'were', 'was',
  'are', 'for', 'not', 'but', 'what', 'all', 'when', 'can', 'there', 'their',
  'which', 'will', 'about', 'into', 'than', 'them', 'then', 'some', 'only',
  'other', 'new', 'use', 'used', 'using', 'also', 'more', 'most', 'such',
  'http', 'https', 'www', 'true', 'false', 'null', 'undefined', 'const',
  'let', 'var', 'function', 'return', 'import', 'export', 'type', 'interface',
]);

function countFolders(entries: VaultEntry[]): number {
  let total = 0;
  for (const e of entries) {
    if (e.kind === 'folder') {
      total += 1;
      if (e.children) total += countFolders(e.children);
    }
  }
  return total;
}

/**
 * Conta apenas os arquivos .md diretamente na raiz de cada pasta (sem somar subpastas).
 */
function computeDocsPerFolder(
  tree: VaultEntry[]
): Array<{ folder: string; count: number }> {
  const result: Array<{ folder: string; count: number }> = [];

  const rootCount = tree.filter(
    (e) => e.kind === 'file' && e.name.toLowerCase().endsWith('.md')
  ).length;
  if (rootCount > 0) {
    result.push({ folder: '/ (Raiz)', count: rootCount });
  }

  const walk = (entries: VaultEntry[]) => {
    for (const entry of entries) {
      if (entry.kind === 'folder') {
        const directDocs = (entry.children ?? []).filter(
          (c) => c.kind === 'file' && c.name.toLowerCase().endsWith('.md')
        ).length;
        if (directDocs > 0) {
          result.push({ folder: entry.relativePath || entry.name, count: directDocs });
        }
        if (entry.children) {
          walk(entry.children);
        }
      }
    }
  };

  walk(tree);
  return result.sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder));
}

export class UserService {
  private readonly sessionsFilePath: string;
  private readonly db = new VaultDbService();
  private rememberedByVault: Record<string, string> = {};
  private activeByVault = new Map<string, string>();

  constructor(customConfigDir?: string) {
    const baseDir =
      customConfigDir ?? path.join(os.homedir(), '.config', 'synapse');
    this.sessionsFilePath = path.join(baseDir, 'vault-sessions.json');
    this.rememberedByVault = this.loadSessions();
    for (const [vPath, userId] of Object.entries(this.rememberedByVault)) {
      this.activeByVault.set(vPath, userId);
    }
  }

  private loadSessions(): Record<string, string> {
    try {
      if (!fs.existsSync(this.sessionsFilePath)) return {};
      const raw = fs.readFileSync(this.sessionsFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, string>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private persistSessions(): void {
    try {
      fs.mkdirSync(path.dirname(this.sessionsFilePath), { recursive: true });
      fs.writeFileSync(
        this.sessionsFilePath,
        JSON.stringify(this.rememberedByVault, null, 2),
        'utf-8'
      );
    } catch (err) {
      console.error('[Synapse] Erro ao salvar sessões locais:', err);
    }
  }

  private hashPassword(password: string, salt: string): string {
    return crypto.scryptSync(password, salt, 64).toString('hex');
  }

  private verifyPassword(
    password: string,
    salt: string,
    expectedHex: string
  ): boolean {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  private readGitGlobalConfig(key: string): string {
    try {
      return execFileSync('git', ['config', '--global', key], {
        encoding: 'utf-8',
        timeout: 1200,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return '';
    }
  }

  private toPublicProfile(record: StoredVaultUser): LocalUserProfile {
    return {
      id: record.id,
      name: record.name,
      email: record.email,
      avatarColor: record.avatarColor,
      createdAt: record.createdAt,
      lastLoginAt: record.lastLoginAt,
    };
  }

  public enableMetaVault(
    vaultPath: string,
    remoteUrl: string,
    branch = 'main'
  ): UserSessionState {
    this.db.markAsMetaVault(vaultPath, remoteUrl, branch);
    return this.getState(vaultPath);
  }

  public disableMetaVault(vaultPath: string): UserSessionState {
    this.logout(vaultPath);
    this.db.disableMetaVault(vaultPath);
    return this.getState(vaultPath);
  }

  public getState(vaultPath: string): UserSessionState {
    const cleanVault = vaultPath ? path.resolve(vaultPath) : '';
    const isMetaVault = cleanVault ? this.db.isMetaVault(cleanVault) : false;
    const users = cleanVault && isMetaVault ? this.db.listUsers(cleanVault) : [];

    const activeId = cleanVault ? this.activeByVault.get(cleanVault) : undefined;
    const active = activeId ? users.find((u) => u.id === activeId) ?? null : null;

    return {
      loggedIn: Boolean(active),
      isMetaVault,
      vaultPath: cleanVault,
      user: active ? this.toPublicProfile(active) : null,
      rememberSession: Boolean(cleanVault && this.rememberedByVault[cleanVault]),
      accounts: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        avatarColor: u.avatarColor,
      })),
      suggestedGitName: this.readGitGlobalConfig('user.name'),
      suggestedGitEmail: this.readGitGlobalConfig('user.email'),
    };
  }

  public getActiveGitAuthor(
    vaultPath: string
  ): { id: string; name: string; email: string } | null {
    const cleanVault = vaultPath ? path.resolve(vaultPath) : '';
    if (!cleanVault) return null;
    const activeId = this.activeByVault.get(cleanVault);
    if (!activeId) return null;
    const active = this.db.findUserById(cleanVault, activeId);
    if (!active) return null;
    return { id: active.id, name: active.name, email: active.email };
  }

  public register(
    vaultPath: string,
    input: UserRegisterInput
  ): { ok: boolean; state: UserSessionState; error?: string } {
    const cleanVault = path.resolve(vaultPath);
    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    const password = input.password;

    if (name.length < 2) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Informe um nome com pelo menos 2 caracteres.',
      };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Informe um e-mail válido (ex.: nome@dominio.com).',
      };
    }
    if (password.length < 4) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'A senha local deve ter pelo menos 4 caracteres.',
      };
    }
    if (this.db.findUserByEmail(cleanVault, email)) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Já existe uma conta neste cofre com este e-mail.',
      };
    }

    const existingUsers = this.db.listUsers(cleanVault);
    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = this.hashPassword(password, salt);
    const color = AVATAR_COLORS[existingUsers.length % AVATAR_COLORS.length];

    const record: StoredVaultUser = {
      id: `usr_${crypto.randomUUID()}`,
      name,
      email,
      avatarColor: color,
      createdAt: now,
      lastLoginAt: now,
      passwordSalt: salt,
      passwordHash: hash,
      pushCount: 0,
    };

    this.db.insertUser(cleanVault, record);
    this.activeByVault.set(cleanVault, record.id);
    if (input.rememberSession) {
      this.rememberedByVault[cleanVault] = record.id;
    } else {
      delete this.rememberedByVault[cleanVault];
    }
    this.persistSessions();

    return { ok: true, state: this.getState(cleanVault) };
  }

  public login(
    vaultPath: string,
    input: UserLoginInput
  ): { ok: boolean; state: UserSessionState; error?: string } {
    const cleanVault = path.resolve(vaultPath);
    const email = input.email.trim().toLowerCase();
    const record = this.db.findUserByEmail(cleanVault, email);
    if (!record) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Conta não encontrada neste cofre para este e-mail.',
      };
    }
    if (
      !this.verifyPassword(input.password, record.passwordSalt, record.passwordHash)
    ) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Senha incorreta.',
      };
    }

    this.db.updateUserLastLogin(cleanVault, record.id, Date.now());
    this.activeByVault.set(cleanVault, record.id);
    if (input.rememberSession) {
      this.rememberedByVault[cleanVault] = record.id;
    } else {
      delete this.rememberedByVault[cleanVault];
    }
    this.persistSessions();

    return { ok: true, state: this.getState(cleanVault) };
  }

  public logout(vaultPath: string): UserSessionState {
    const cleanVault = path.resolve(vaultPath);
    this.activeByVault.delete(cleanVault);
    delete this.rememberedByVault[cleanVault];
    this.persistSessions();
    return this.getState(cleanVault);
  }

  public updateProfile(
    vaultPath: string,
    input: UserUpdateProfileInput
  ): { ok: boolean; state: UserSessionState; error?: string } {
    const cleanVault = path.resolve(vaultPath);
    const activeId = this.activeByVault.get(cleanVault);
    if (!activeId) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Nenhum usuário conectado neste cofre.',
      };
    }
    const record = this.db.findUserById(cleanVault, activeId);
    if (!record) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Usuário não encontrado.',
      };
    }

    const name = input.name.trim();
    const email = input.email.trim().toLowerCase();
    if (name.length < 2) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'O nome deve ter pelo menos 2 caracteres.',
      };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Informe um e-mail válido.',
      };
    }
    const other = this.db.findUserByEmail(cleanVault, email);
    if (other && other.id !== record.id) {
      return {
        ok: false,
        state: this.getState(cleanVault),
        error: 'Este e-mail já está em uso por outra conta neste cofre.',
      };
    }

    this.db.updateUserProfile(
      cleanVault,
      record.id,
      name,
      email,
      input.avatarColor
    );
    return { ok: true, state: this.getState(cleanVault) };
  }

  public recordDocumentEdit(
    vaultPath: string,
    filePath: string,
    relativePath: string
  ): void {
    const author = this.getActiveGitAuthor(vaultPath);
    if (!author) return;
    this.db.recordDocumentAuthor(vaultPath, filePath, relativePath, author);
  }

  public assignExistingDocumentsToUser(
    vaultPath: string,
    vaultService: VaultService
  ): number {
    const cleanVault = vaultPath ? path.resolve(vaultPath) : '';
    if (!cleanVault) return 0;
    const author = this.getActiveGitAuthor(cleanVault);
    if (!author) return 0;

    const snapshot = vaultService.getSnapshot(cleanVault);
    if (!snapshot.exists) return 0;

    const docs: Array<{ path: string; relativePath: string }> = snapshot.markdownFiles.map(
      (f) => ({ path: f.path, relativePath: f.relativePath })
    );

    const collectCanvas = (entries: VaultEntry[]) => {
      for (const e of entries) {
        if (e.kind === 'folder' && e.children) {
          collectCanvas(e.children);
        } else if (e.kind === 'file' && e.name.toLowerCase().endsWith('.canvas')) {
          docs.push({ path: e.path, relativePath: e.relativePath });
        }
      }
    };
    collectCanvas(snapshot.tree);

    return this.db.assignUnownedDocumentsToAuthor(cleanVault, docs, author);
  }

  public recordPush(vaultPath: string, message: string): void {
    const author = this.getActiveGitAuthor(vaultPath);
    if (!author) return;
    this.db.recordPush(vaultPath, author, message);
  }

  public getMemberStats(
    vaultPath: string,
    userId: string
  ): VaultMemberStats | null {
    const cleanVault = vaultPath ? path.resolve(vaultPath) : '';
    if (!cleanVault) return null;
    return this.db.getMemberStats(cleanVault, userId);
  }

  public getAnalytics(
    vaultPath: string,
    vaultService: VaultService,
    forceRefresh = false
  ): VaultAnalytics {
    const cleanVault = path.resolve(vaultPath);
    if (!forceRefresh) {
      const cached = this.db.getCachedAnalytics(cleanVault);
      if (cached) {
        return { ...cached, fromCache: true };
      }
    }

    const snapshot = vaultService.getSnapshot(cleanVault);
    const graph = vaultService.getGraphData(cleanVault);

    const wordCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    let totalWords = 0;

    for (const file of snapshot.markdownFiles) {
      let content = '';
      try {
        content = fs.readFileSync(file.path, 'utf-8');
      } catch {
        continue;
      }

      const withoutCode = content.replace(/```[\s\S]*?```/g, ' ');
      const tagMatches = withoutCode.matchAll(/(?:^|\s)#([a-zA-Z0-9_\-/À-ÿ]+)/g);
      for (const m of tagMatches) {
        const tag = m[1].toLowerCase();
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }

      const plain = withoutCode
        .replace(/^---[\s\S]*?---/, ' ')
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/[`*_~>#\[\]()|{}!]/g, ' ')
        .toLowerCase();

      const tokens = plain.match(/[a-zà-ÿ0-9]{3,}/g) ?? [];
      totalWords += tokens.length;

      for (const token of tokens) {
        if (STOPWORDS.has(token) || /^\d+$/.test(token)) continue;
        wordCounts.set(token, (wordCounts.get(token) ?? 0) + 1);
      }
    }

    const topWords = Array.from(wordCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 15)
      .map(([word, count]) => ({ word, count }));

    const topTags = Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 15)
      .map(([tag, count]) => ({ tag, count }));

    const topConnectedDocs = [...graph.nodes]
      .sort((a, b) => b.degree - a.degree || a.label.localeCompare(b.label))
      .slice(0, 10)
      .map((n) => ({
        name: n.label,
        path: n.path,
        relativePath: n.relativePath,
        degree: n.degree,
      }));

    const orphanDocuments = graph.nodes.filter((n) => n.degree === 0).length;
    const totalDocuments = snapshot.markdownFiles.length;

    const result: VaultAnalytics = {
      vaultPath: cleanVault,
      computedAt: Date.now(),
      fromCache: false,
      totalDocuments,
      totalFolders: countFolders(snapshot.tree),
      totalConnections: graph.edges.length,
      totalWords,
      averageWordsPerDoc:
        totalDocuments > 0 ? Math.round(totalWords / totalDocuments) : 0,
      orphanDocuments,
      topWords,
      topConnectedDocs,
      topTags,
      docsPerFolder: computeDocsPerFolder(snapshot.tree),
    };

    this.db.saveAnalyticsCache(cleanVault, result);
    return result;
  }
}
