import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  DataIntegrityReport,
  DataRepairResult,
  LocalUserProfile,
  SqliteInspectResult,
  SqliteTablePreview,
  VaultAnalytics,
  VaultMemberStats,
} from '../../shared/types';

export interface StoredVaultUser extends LocalUserProfile {
  passwordHash: string;
  passwordSalt: string;
  pushCount: number;
}

interface SqliteStatement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

type DatabaseSyncCtor = new (filePath: string) => SqliteDatabase;

let cachedDbCtor: DatabaseSyncCtor | null = null;
function getDatabaseSyncCtor(): DatabaseSyncCtor {
  if (cachedDbCtor) return cachedDbCtor;
  const req = createRequire(path.join(process.cwd(), 'package.json'));
  const mod = req('node:sqlite') as { DatabaseSync: DatabaseSyncCtor };
  cachedDbCtor = mod.DatabaseSync;
  return cachedDbCtor;
}

export class VaultDbService {
  public getDbPath(vaultPath: string): string {
    return path.join(path.resolve(vaultPath), 'Data');
  }

  public exists(vaultPath: string): boolean {
    if (!vaultPath) return false;
    return fs.existsSync(this.getDbPath(vaultPath));
  }

  private openDb(vaultPath: string, createIfMissing: boolean): SqliteDatabase | null {
    if (!vaultPath || !fs.existsSync(vaultPath)) return null;
    const dbPath = this.getDbPath(vaultPath);
    if (!createIfMissing && !fs.existsSync(dbPath)) return null;

    const DatabaseSync = getDatabaseSyncCtor();
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE IF NOT EXISTS vault_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        avatar_color TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL,
        push_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS doc_authors (
        file_path TEXT PRIMARY KEY,
        relative_path TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_email TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS analytics_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        computed_at INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        user_email TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS branch_metadata (
        branch_name TEXT PRIMARY KEY,
        color TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
    `);
    return db;
  }

  public isMetaVault(vaultPath: string): boolean {
    const db = this.openDb(vaultPath, false);
    if (!db) return false;
    try {
      const row = db
        .prepare("SELECT value FROM vault_meta WHERE key = 'is_meta_vault'")
        .get();
      return row?.value === '1';
    } catch {
      return false;
    } finally {
      db.close();
    }
  }

  public markAsMetaVault(
    vaultPath: string,
    remoteUrl: string,
    branch: string
  ): void {
    const db = this.openDb(vaultPath, true);
    if (!db) return;
    try {
      const stmt = db.prepare(
        'INSERT INTO vault_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      );
      stmt.run('is_meta_vault', '1');
      stmt.run('remote_url', remoteUrl);
      stmt.run('branch', branch || 'main');
      stmt.run('updated_at', String(Date.now()));
    } finally {
      db.close();
    }
  }

  public disableMetaVault(vaultPath: string): void {
    const db = this.openDb(vaultPath, false);
    if (!db) return;
    try {
      const stmt = db.prepare(
        'INSERT INTO vault_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      );
      stmt.run('is_meta_vault', '0');
      stmt.run('remote_url', '');
      stmt.run('updated_at', String(Date.now()));
    } finally {
      db.close();
    }
  }

  private mapUserRow(row: Record<string, unknown>): StoredVaultUser {
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      passwordHash: String(row.password_hash),
      passwordSalt: String(row.password_salt),
      avatarColor: String(row.avatar_color),
      createdAt: Number(row.created_at),
      lastLoginAt: Number(row.last_login_at),
      pushCount: Number(row.push_count ?? 0),
    };
  }

  public listUsers(vaultPath: string): StoredVaultUser[] {
    const db = this.openDb(vaultPath, false);
    if (!db) return [];
    try {
      const rows = db
        .prepare('SELECT * FROM users ORDER BY created_at ASC')
        .all();
      return rows.map((r) => this.mapUserRow(r));
    } finally {
      db.close();
    }
  }

  public findUserByEmail(vaultPath: string, email: string): StoredVaultUser | null {
    const db = this.openDb(vaultPath, false);
    if (!db) return null;
    try {
      const row = db
        .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
        .get(email.trim());
      return row ? this.mapUserRow(row) : null;
    } finally {
      db.close();
    }
  }

  public findUserById(vaultPath: string, userId: string): StoredVaultUser | null {
    const db = this.openDb(vaultPath, false);
    if (!db) return null;
    try {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      return row ? this.mapUserRow(row) : null;
    } finally {
      db.close();
    }
  }

  public insertUser(vaultPath: string, user: StoredVaultUser): void {
    const db = this.openDb(vaultPath, true);
    if (!db) return;
    try {
      db.prepare(
        `INSERT INTO users (id, name, email, password_hash, password_salt, avatar_color, created_at, last_login_at, push_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        user.id,
        user.name,
        user.email,
        user.passwordHash,
        user.passwordSalt,
        user.avatarColor,
        user.createdAt,
        user.lastLoginAt,
        user.pushCount
      );
    } finally {
      db.close();
    }
  }

  public updateUserLastLogin(vaultPath: string, userId: string, ts: number): void {
    const db = this.openDb(vaultPath, false);
    if (!db) return;
    try {
      db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(ts, userId);
    } finally {
      db.close();
    }
  }

  public updateUserProfile(
    vaultPath: string,
    userId: string,
    name: string,
    email: string,
    avatarColor?: string
  ): void {
    const db = this.openDb(vaultPath, false);
    if (!db) return;
    try {
      if (avatarColor) {
        db.prepare(
          'UPDATE users SET name = ?, email = ?, avatar_color = ? WHERE id = ?'
        ).run(name, email, avatarColor, userId);
      } else {
        db.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?').run(
          name,
          email,
          userId
        );
      }
    } finally {
      db.close();
    }
  }

  public recordDocumentAuthor(
    vaultPath: string,
    filePath: string,
    relativePath: string,
    author: { id: string; name: string; email: string }
  ): void {
    const db = this.openDb(vaultPath, true);
    if (!db) return;
    try {
      const now = Date.now();
      db.prepare(
        `INSERT INTO doc_authors (file_path, relative_path, author_id, author_name, author_email, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_path) DO UPDATE SET
           relative_path = excluded.relative_path,
           author_id = excluded.author_id,
           author_name = excluded.author_name,
           author_email = excluded.author_email,
           updated_at = excluded.updated_at`
      ).run(
        filePath,
        relativePath,
        author.id,
        author.name,
        author.email,
        now,
        now
      );
    } finally {
      db.close();
    }
  }

  public assignUnownedDocumentsToAuthor(
    vaultPath: string,
    files: Array<{ path: string; relativePath: string }>,
    author: { id: string; name: string; email: string }
  ): number {
    if (files.length === 0) return 0;
    const db = this.openDb(vaultPath, true);
    if (!db) return 0;
    try {
      const now = Date.now();
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO doc_authors (file_path, relative_path, author_id, author_name, author_email, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      db.exec('BEGIN');
      try {
        for (const f of files) {
          stmt.run(
            f.path,
            f.relativePath,
            author.id,
            author.name,
            author.email,
            now,
            now
          );
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return files.length;
    } finally {
      db.close();
    }
  }

  public recordPush(
    vaultPath: string,
    author: { id: string; name: string; email: string },
    message: string
  ): void {
    const db = this.openDb(vaultPath, true);
    if (!db) return;
    try {
      const now = Date.now();
      const eventId = `push_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      db.prepare('UPDATE users SET push_count = push_count + 1 WHERE id = ?').run(
        author.id
      );
      db.prepare(
        'INSERT INTO push_events (id, user_id, user_name, user_email, message, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(eventId, author.id, author.name, author.email, message, now);
    } finally {
      db.close();
    }
  }

  public getMemberStats(vaultPath: string, userId: string): VaultMemberStats | null {
    const db = this.openDb(vaultPath, false);
    if (!db) return null;
    try {
      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (!userRow) return null;
      const user = this.mapUserRow(userRow);

      const docRows = db
        .prepare(
          'SELECT file_path, relative_path, updated_at FROM doc_authors WHERE author_id = ? ORDER BY updated_at DESC'
        )
        .all(userId);

      let wordsWritten = 0;
      const recentDocs: VaultMemberStats['recentDocs'] = [];
      for (const row of docRows) {
        const filePath = String(row.file_path);
        const relPath = String(row.relative_path);
        const updatedAt = Number(row.updated_at);
        if (fs.existsSync(filePath)) {
          try {
            const content = fs.readFileSync(filePath, 'utf-8');
            const words = content.match(/[a-zà-ÿ0-9]{2,}/gi);
            wordsWritten += words ? words.length : 0;
          } catch {
            // Ignora arquivo ilegível
          }
        }
        if (recentDocs.length < 12) {
          recentDocs.push({
            name: path.basename(filePath),
            path: filePath,
            relativePath: relPath,
            updatedAt,
          });
        }
      }

      const pushRows = db
        .prepare(
          'SELECT id, message, created_at FROM push_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 10'
        )
        .all(userId);

      const recentPushes = pushRows.map((p) => ({
        id: String(p.id),
        message: String(p.message),
        createdAt: Number(p.created_at),
      }));

      return {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          avatarColor: user.avatarColor,
          createdAt: user.createdAt,
          lastLoginAt: user.lastLoginAt,
        },
        documentsWritten: docRows.length,
        pushCount: user.pushCount,
        wordsWritten,
        recentDocs,
        recentPushes,
      };
    } finally {
      db.close();
    }
  }

  public getCachedAnalytics(vaultPath: string): VaultAnalytics | null {
    const db = this.openDb(vaultPath, false);
    if (!db) return null;
    try {
      const row = db
        .prepare('SELECT payload_json FROM analytics_cache WHERE id = 1')
        .get();
      if (!row?.payload_json) return null;
      const parsed = JSON.parse(String(row.payload_json)) as VaultAnalytics;
      return { ...parsed, fromCache: true };
    } catch {
      return null;
    } finally {
      db.close();
    }
  }

  public saveAnalyticsCache(vaultPath: string, analytics: VaultAnalytics): void {
    const db = this.openDb(vaultPath, true);
    if (!db) return;
    try {
      db.prepare(
        `INSERT INTO analytics_cache (id, computed_at, payload_json)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           computed_at = excluded.computed_at,
           payload_json = excluded.payload_json`
      ).run(analytics.computedAt, JSON.stringify(analytics));
    } finally {
      db.close();
    }
  }

  public inspectSqliteFile(filePath: string): SqliteInspectResult {
    const resolved = path.resolve(filePath);
    const fileName = path.basename(resolved);
    let sizeBytes = 0;

    try {
      const stat = fs.statSync(resolved);
      sizeBytes = stat.size;
    } catch (err) {
      return {
        ok: false,
        encryptedOrCorrupted: true,
        filePath: resolved,
        fileName,
        sizeBytes: 0,
        tables: [],
        error: (err as Error).message,
      };
    }

    // Verifica assinatura oficial "SQLite format 3\0" nos primeiros 16 bytes
    try {
      if (sizeBytes < 16) {
        return {
          ok: false,
          encryptedOrCorrupted: true,
          filePath: resolved,
          fileName,
          sizeBytes,
          tables: [],
          error: 'Base de dados criptografada ou corrompida.',
        };
      }
      const fd = fs.openSync(resolved, 'r');
      const header = Buffer.alloc(16);
      fs.readSync(fd, header, 0, 16, 0);
      fs.closeSync(fd);
      if (header.toString('utf-8') !== 'SQLite format 3\0') {
        return {
          ok: false,
          encryptedOrCorrupted: true,
          filePath: resolved,
          fileName,
          sizeBytes,
          tables: [],
          error: 'Base de dados criptografada ou corrompida.',
        };
      }
    } catch {
      return {
        ok: false,
        encryptedOrCorrupted: true,
        filePath: resolved,
        fileName,
        sizeBytes,
        tables: [],
        error: 'Base de dados criptografada ou corrompida.',
      };
    }

    let db: SqliteDatabase | null = null;
    try {
      const DatabaseSync = getDatabaseSyncCtor();
      db = new DatabaseSync(resolved);

      const tableRows = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
        )
        .all();

      const tables: SqliteTablePreview[] = [];
      for (const tr of tableRows) {
        const tableName = String(tr.name);
        const safeIdent = `"${tableName.replace(/"/g, '""')}"`;

        const countRow = db
          .prepare(`SELECT COUNT(*) as total FROM ${safeIdent}`)
          .get();
        const rowCount = Number(countRow?.total ?? 0);

        const pragmaRows = db.prepare(`PRAGMA table_info(${safeIdent})`).all();
        const columns = pragmaRows.map((c) => String(c.name));

        const rawRows = db
          .prepare(`SELECT * FROM ${safeIdent} LIMIT 200`)
          .all();

        const rows = rawRows.map((raw) => {
          const out: Record<string, string | number | null> = {};
          for (const col of columns) {
            const val = raw[col];
            if (col === 'password_hash' || col === 'password_salt') {
              out[col] = '•••••••• (protegido)';
            } else if (val === null || val === undefined) {
              out[col] = null;
            } else if (typeof val === 'number' || typeof val === 'string') {
              out[col] = val;
            } else if (val instanceof Uint8Array) {
              out[col] = `<BLOB ${val.byteLength} bytes>`;
            } else {
              out[col] = String(val);
            }
          }
          return out;
        });

        tables.push({ name: tableName, rowCount, columns, rows });
      }

      return {
        ok: true,
        encryptedOrCorrupted: false,
        filePath: resolved,
        fileName,
        sizeBytes,
        tables,
      };
    } catch {
      return {
        ok: false,
        encryptedOrCorrupted: true,
        filePath: resolved,
        fileName,
        sizeBytes,
        tables: [],
        error: 'Base de dados criptografada ou corrompida.',
      };
    } finally {
      try {
        db?.close();
      } catch {
        // Ignora
      }
    }
  }

  public setBranchColor(
    vaultPath: string,
    branchName: string,
    color: string,
    description = ''
  ): void {
    const db = this.openDb(vaultPath, true);
    if (!db) return;
    try {
      db.prepare(
        `INSERT INTO branch_metadata (branch_name, color, description, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(branch_name) DO UPDATE SET
           color = excluded.color,
           description = CASE WHEN excluded.description != '' THEN excluded.description ELSE branch_metadata.description END,
           updated_at = excluded.updated_at`
      ).run(branchName, color, description, Date.now());
    } finally {
      db.close();
    }
  }

  public getBranchMetadataMap(
    vaultPath: string
  ): Record<string, { color: string; description: string }> {
    const db = this.openDb(vaultPath, false);
    if (!db) return {};
    try {
      const rows = db
        .prepare('SELECT branch_name, color, description FROM branch_metadata')
        .all();
      const map: Record<string, { color: string; description: string }> = {};
      for (const r of rows) {
        map[String(r.branch_name)] = {
          color: String(r.color),
          description: String(r.description ?? ''),
        };
      }
      return map;
    } catch {
      return {};
    } finally {
      db.close();
    }
  }

  public deleteBranchMetadata(vaultPath: string, branchName: string): void {
    const db = this.openDb(vaultPath, false);
    if (!db) return;
    try {
      db.prepare('DELETE FROM branch_metadata WHERE branch_name = ?').run(
        branchName
      );
    } finally {
      db.close();
    }
  }

  public checkIntegrity(vaultPath: string): DataIntegrityReport {
    const checkedAt = Date.now();
    if (!vaultPath || !this.exists(vaultPath)) {
      return {
        exists: false,
        healthy: true,
        corruptedFile: false,
        issues: [],
        canRepair: false,
        checkedAt,
      };
    }

    const dbPath = this.getDbPath(vaultPath);
    const issues: string[] = [];

    try {
      const stat = fs.statSync(dbPath);
      if (stat.size < 16) {
        return {
          exists: true,
          healthy: false,
          corruptedFile: true,
          issues: ['Arquivo Data vazio ou truncado.'],
          canRepair: true,
          checkedAt,
        };
      }
      const fd = fs.openSync(dbPath, 'r');
      const header = Buffer.alloc(16);
      fs.readSync(fd, header, 0, 16, 0);
      fs.closeSync(fd);
      if (header.toString('utf-8') !== 'SQLite format 3\0') {
        return {
          exists: true,
          healthy: false,
          corruptedFile: true,
          issues: ['Cabeçalho SQLite inválido ou arquivo criptografado/corrompido.'],
          canRepair: true,
          checkedAt,
        };
      }
    } catch {
      return {
        exists: true,
        healthy: false,
        corruptedFile: true,
        issues: ['Não foi possível ler o arquivo Data.'],
        canRepair: true,
        checkedAt,
      };
    }

    let db: SqliteDatabase | null = null;
    try {
      const DatabaseSync = getDatabaseSyncCtor();
      db = new DatabaseSync(dbPath);

      const integrity = db.prepare('PRAGMA integrity_check').get();
      if (integrity?.integrity_check !== 'ok') {
        issues.push(
          `Falha na verificação SQLite: ${String(integrity?.integrity_check ?? 'erro')}`
        );
      }

      const requiredTables = [
        'vault_meta',
        'users',
        'doc_authors',
        'analytics_cache',
        'push_events',
        'branch_metadata',
      ];
      const existingRows = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all();
      const existingSet = new Set(existingRows.map((r) => String(r.name)));
      for (const tbl of requiredTables) {
        if (!existingSet.has(tbl)) {
          issues.push(`Tabela ausente no banco Data: ${tbl}`);
        }
      }

      if (existingSet.has('analytics_cache')) {
        const cacheRow = db
          .prepare('SELECT payload_json FROM analytics_cache WHERE id = 1')
          .get();
        if (cacheRow?.payload_json) {
          try {
            JSON.parse(String(cacheRow.payload_json));
          } catch {
            issues.push('Cache de estatísticas (analytics_cache) corrompido.');
          }
        }
      }

      if (existingSet.has('doc_authors')) {
        const authorRows = db
          .prepare('SELECT file_path FROM doc_authors')
          .all();
        let missingCount = 0;
        for (const r of authorRows) {
          if (!fs.existsSync(String(r.file_path))) missingCount += 1;
        }
        if (missingCount > 0) {
          issues.push(
            `${missingCount} registro(s) de autoria apontando para documentos removidos.`
          );
        }
      }

      if (existingSet.has('branch_metadata')) {
        const brRows = db
          .prepare('SELECT branch_name, color FROM branch_metadata')
          .all();
        for (const r of brRows) {
          if (!/^#[0-9a-fA-F]{6}$/.test(String(r.color ?? ''))) {
            issues.push(
              `Cor inválida na branch "${String(r.branch_name)}": ${String(r.color)}`
            );
          }
        }
      }

      return {
        exists: true,
        healthy: issues.length === 0,
        corruptedFile: false,
        issues,
        canRepair: issues.length > 0,
        checkedAt,
      };
    } catch {
      return {
        exists: true,
        healthy: false,
        corruptedFile: true,
        issues: ['Banco SQLite Data corrompido ou ilegível.'],
        canRepair: true,
        checkedAt,
      };
    } finally {
      try {
        db?.close();
      } catch {
        // Ignora
      }
    }
  }

  public repairDatabase(vaultPath: string): DataRepairResult {
    const initial = this.checkIntegrity(vaultPath);
    const actions: string[] = [];

    if (!initial.exists) {
      return { ok: true, actions: ['Nenhum arquivo Data encontrado.'], report: initial };
    }

    const dbPath = this.getDbPath(vaultPath);
    try {
      if (initial.corruptedFile) {
        const backupPath = `${dbPath}.bak.${Date.now()}`;
        fs.copyFileSync(dbPath, backupPath);
        fs.unlinkSync(dbPath);
        const recreated = this.openDb(vaultPath, true);
        recreated?.close();
        actions.push(`Backup salvo em ${path.basename(backupPath)} e banco Data recriado.`);
      } else {
        const db = this.openDb(vaultPath, true);
        if (db) {
          try {
            actions.push('Estrutura de tabelas verificada.');

            const cacheRow = db
              .prepare('SELECT payload_json FROM analytics_cache WHERE id = 1')
              .get();
            if (cacheRow?.payload_json) {
              try {
                JSON.parse(String(cacheRow.payload_json));
              } catch {
                db.prepare('DELETE FROM analytics_cache').run();
                actions.push('Cache de estatísticas corrompido removido.');
              }
            }

            const authorRows = db
              .prepare('SELECT file_path FROM doc_authors')
              .all();
            let removedAuthors = 0;
            const delStmt = db.prepare('DELETE FROM doc_authors WHERE file_path = ?');
            for (const r of authorRows) {
              const fp = String(r.file_path);
              if (!fs.existsSync(fp)) {
                delStmt.run(fp);
                removedAuthors += 1;
              }
            }
            if (removedAuthors > 0) {
              actions.push(`${removedAuthors} registro(s) órfão(s) de autoria removidos.`);
            }

            const brRows = db
              .prepare('SELECT branch_name, color FROM branch_metadata')
              .all();
            const fixColorStmt = db.prepare(
              'UPDATE branch_metadata SET color = ? WHERE branch_name = ?'
            );
            for (const r of brRows) {
              if (!/^#[0-9a-fA-F]{6}$/.test(String(r.color ?? ''))) {
                fixColorStmt.run('#4da3ff', String(r.branch_name));
                actions.push(`Cor da branch "${String(r.branch_name)}" corrigida.`);
              }
            }

            db.exec('REINDEX; VACUUM;');
            actions.push('Índices reconstruídos (REINDEX + VACUUM).');
          } finally {
            db.close();
          }
        }
      }

      const finalReport = this.checkIntegrity(vaultPath);
      return { ok: finalReport.healthy, actions, report: finalReport };
    } catch (err) {
      const msg = (err as Error).message;
      return {
        ok: false,
        actions,
        report: this.checkIntegrity(vaultPath),
        error: msg,
      };
    }
  }
}
