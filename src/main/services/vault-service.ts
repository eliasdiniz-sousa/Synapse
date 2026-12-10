import fs from 'node:fs';
import path from 'node:path';
import type {
  DocumentData,
  GraphData,
  GraphEdge,
  GraphNode,
  VaultEntry,
  VaultSnapshot,
} from '../../shared/types';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.obsidian',
  '.trash',
  'dist',
  '.DS_Store',
]);

function normalizeSlashes(p: string): string {
  return p.split(path.sep).join('/');
}

function isImageFileName(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(name);
}

function isSqliteFileName(name: string): boolean {
  return name === 'Data' || /\.(sqlite|sqlite3|db)$/i.test(name);
}

function collectCanvasEntries(entries: VaultEntry[]): VaultEntry[] {
  const result: VaultEntry[] = [];
  for (const e of entries) {
    if (e.kind === 'folder' && e.children) {
      result.push(...collectCanvasEntries(e.children));
    } else if (e.kind === 'file' && e.name.toLowerCase().endsWith('.canvas')) {
      result.push(e);
    }
  }
  return result;
}

/**
 * Extrai conexões entre documentos no mesmo padrão do Obsidian:
 * - [[Wikilinks]] e ![[Embeds]] (com ou sem |alias e #secao)
 * - Links Markdown internos [Texto](<caminho/relativo.md>) e [Texto](caminho%20com%20espaco.md)
 * Ignora URLs externas (http/https/mailto) e links dentro de blocos de código.
 */
export function extractObsidianLinks(markdown: string): string[] {
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, '');
  const withoutInlineCode = withoutFences.replace(/`[^`\n]+`/g, '');

  const results: string[] = [];

  // 1. [[Wikilinks]] e ![[Embeds]]
  const wikiRegex = /!?\[\[([^[\]\n]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = wikiRegex.exec(withoutInlineCode)) !== null) {
    const inner = match[1].trim();
    if (!inner) continue;
    const beforePipe = inner.split('|')[0].trim();
    const beforeHash = beforePipe.split('#')[0].trim();
    if (beforeHash) {
      results.push(beforeHash);
    }
  }

  // 2. Links Markdown internos: [Texto](<caminho com espacos.md>) ou [Texto](caminho.md)
  const mdLinkRegex = /!?\[[^[\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\s\n]+))(?:\s+"[^"]*")?\s*\)/g;
  while ((match = mdLinkRegex.exec(withoutInlineCode)) !== null) {
    const rawHref = (match[1] ?? match[2] ?? '').trim();
    if (!rawHref) continue;
    if (
      rawHref.startsWith('#') ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawHref)
    ) {
      continue;
    }

    let decoded = rawHref;
    try {
      decoded = decodeURIComponent(rawHref);
    } catch {
      decoded = rawHref;
    }
    const beforeHash = decoded.split('#')[0].split('?')[0].trim();
    if (beforeHash) {
      results.push(beforeHash);
    }
  }

  return results;
}

/** Alias mantido para compatibilidade */
export const extractWikilinks = extractObsidianLinks;

export class VaultService {
  private watcher: fs.FSWatcher | null = null;
  private watchedRoot: string | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;

  public watchVault(vaultPath: string, onChange: () => void): void {
    if (this.watchedRoot === vaultPath && this.watcher) return;
    this.disposeWatcher();

    if (!vaultPath || !fs.existsSync(vaultPath)) return;
    try {
      this.watchedRoot = vaultPath;
      this.watcher = fs.watch(vaultPath, { recursive: true }, (_event, filename) => {
        if (filename) {
          const parts = normalizeSlashes(filename).split('/');
          if (parts.some((seg) => IGNORED_DIRS.has(seg))) return;
        }
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => {
          onChange();
        }, 280);
      });
    } catch {
      // Em alguns kernels Linux sem recursive watch, operacoes via IPC ainda atualizam a UI imediatamente
    }
  }

  public disposeWatcher(): void {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // Ignora
      }
      this.watcher = null;
    }
    this.watchedRoot = null;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  public getSnapshot(vaultPath: string): VaultSnapshot {
    const cleanRoot = vaultPath ? path.resolve(vaultPath) : '';
    if (!cleanRoot || !fs.existsSync(cleanRoot)) {
      return {
        vaultName: cleanRoot ? path.basename(cleanRoot) : 'Sem Cofre',
        vaultPath: cleanRoot,
        exists: false,
        tree: [],
        markdownFiles: [],
      };
    }

    const markdownFiles: VaultSnapshot['markdownFiles'] = [];

    const scanDir = (dirPath: string): VaultEntry[] => {
      let dirEntries: fs.Dirent[] = [];
      try {
        dirEntries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return [];
      }

      const folders: VaultEntry[] = [];
      const files: VaultEntry[] = [];

      for (const dirent of dirEntries) {
        if (IGNORED_DIRS.has(dirent.name)) continue;
        if (dirent.name.startsWith('.') && dirent.name !== '.md') continue;

        const fullPath = path.join(dirPath, dirent.name);
        const relPath = normalizeSlashes(path.relative(cleanRoot, fullPath));
        let updatedAt = 0;
        try {
          updatedAt = fs.statSync(fullPath).mtimeMs;
        } catch {
          updatedAt = Date.now();
        }

        if (dirent.isDirectory()) {
          folders.push({
            name: dirent.name,
            path: fullPath,
            relativePath: relPath,
            kind: 'folder',
            children: scanDir(fullPath),
            updatedAt,
          });
        } else if (dirent.isFile()) {
          const lower = dirent.name.toLowerCase();
          if (
            lower.endsWith('.md') ||
            lower.endsWith('.canvas') ||
            isImageFileName(lower) ||
            isSqliteFileName(dirent.name)
          ) {
            files.push({
              name: dirent.name,
              path: fullPath,
              relativePath: relPath,
              kind: 'file',
              updatedAt,
            });
            if (lower.endsWith('.md')) {
              markdownFiles.push({
                name: dirent.name,
                path: fullPath,
                relativePath: relPath,
                updatedAt,
              });
            }
          }
        }
      }

      folders.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      files.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      return [...folders, ...files];
    };

    const tree = scanDir(cleanRoot);
    markdownFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'pt-BR'));

    return {
      vaultName: path.basename(cleanRoot),
      vaultPath: cleanRoot,
      exists: true,
      tree,
      markdownFiles,
    };
  }

  public readDocument(filePath: string, rootForRelative?: string): DocumentData {
    const resolved = path.resolve(filePath);
    const content = fs.readFileSync(resolved, 'utf-8');
    const stat = fs.statSync(resolved);
    const relativePath =
      rootForRelative && resolved.startsWith(path.resolve(rootForRelative))
        ? normalizeSlashes(path.relative(path.resolve(rootForRelative), resolved))
        : path.basename(resolved);

    return {
      path: resolved,
      relativePath,
      name: path.basename(resolved),
      content,
      updatedAt: stat.mtimeMs,
    };
  }

  public writeDocument(filePath: string, content: string): { updatedAt: number } {
    const resolved = path.resolve(filePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, content, 'utf-8');
    const stat = fs.statSync(resolved);
    return { updatedAt: stat.mtimeMs };
  }

  public createDocument(
    targetFolder: string,
    rawName: string,
    initialContent = ''
  ): DocumentData {
    const cleanName = rawName.trim().replace(/[/\\]/g, '-');
    if (!cleanName) {
      throw new Error('Informe um nome valido para o documento.');
    }
    const fileName = cleanName.toLowerCase().endsWith('.md')
      ? cleanName
      : `${cleanName}.md`;
    const folderResolved = path.resolve(targetFolder);
    fs.mkdirSync(folderResolved, { recursive: true });

    let destPath = path.join(folderResolved, fileName);
    if (fs.existsSync(destPath)) {
      const base = fileName.slice(0, -3);
      let idx = 2;
      while (fs.existsSync(path.join(folderResolved, `${base} ${idx}.md`))) {
        idx++;
      }
      destPath = path.join(folderResolved, `${base} ${idx}.md`);
    }

    const defaultBody =
      initialContent || `# ${path.basename(destPath, '.md')}\n\n`;
    fs.writeFileSync(destPath, defaultBody, 'utf-8');
    return this.readDocument(destPath);
  }

  public createCanvas(targetFolder: string, rawName: string): DocumentData {
    const cleanName = rawName.trim().replace(/[/\\]/g, '-');
    if (!cleanName) {
      throw new Error('Informe um nome valido para o canvas.');
    }
    const fileName = cleanName.toLowerCase().endsWith('.canvas')
      ? cleanName
      : `${cleanName}.canvas`;
    const folderResolved = path.resolve(targetFolder);
    fs.mkdirSync(folderResolved, { recursive: true });

    let destPath = path.join(folderResolved, fileName);
    if (fs.existsSync(destPath)) {
      const base = fileName.slice(0, -7);
      let idx = 2;
      while (fs.existsSync(path.join(folderResolved, `${base} ${idx}.canvas`))) {
        idx++;
      }
      destPath = path.join(folderResolved, `${base} ${idx}.canvas`);
    }

    const emptyCanvas = JSON.stringify({ nodes: [], edges: [] }, null, 2);
    fs.writeFileSync(destPath, emptyCanvas, 'utf-8');
    return this.readDocument(destPath);
  }

  public createFolder(parentFolder: string, rawName: string): string {
    const cleanName = rawName.trim().replace(/[/\\]/g, '-');
    if (!cleanName) {
      throw new Error('Informe um nome valido para a pasta.');
    }
    const destPath = path.join(path.resolve(parentFolder), cleanName);
    fs.mkdirSync(destPath, { recursive: true });
    return destPath;
  }

  public deleteEntry(entryPath: string, allowedRoots: string[]): void {
    const resolved = path.resolve(entryPath);
    const isInsideAllowed = allowedRoots.some((root) => {
      if (!root) return false;
      const resolvedRoot = path.resolve(root);
      return (
        resolved !== resolvedRoot &&
        resolved.startsWith(resolvedRoot + path.sep)
      );
    });
    if (!isInsideAllowed) {
      throw new Error('Operacao bloqueada fora dos diretorios permitidos.');
    }
    fs.rmSync(resolved, { recursive: true, force: true });
  }

  public renameEntry(entryPath: string, rawNewName: string): string {
    const resolved = path.resolve(entryPath);
    const stat = fs.statSync(resolved);
    const cleanName = rawNewName.trim().replace(/[/\\]/g, '-');
    if (!cleanName) {
      throw new Error('Informe um novo nome valido.');
    }
    let finalName = cleanName;
    if (stat.isFile()) {
      const ext = path.extname(resolved);
      if (ext && !cleanName.toLowerCase().endsWith(ext.toLowerCase())) {
        finalName = `${cleanName}${ext}`;
      }
    }

    const nextPath = path.join(path.dirname(resolved), finalName);
    if (nextPath === resolved) return resolved;
    if (fs.existsSync(nextPath)) {
      throw new Error('Ja existe um arquivo ou pasta com esse nome neste local.');
    }
    fs.renameSync(resolved, nextPath);
    return nextPath;
  }

  public pasteEntry(sourcePath: string, targetFolder: string): string {
    const srcResolved = path.resolve(sourcePath);
    if (!fs.existsSync(srcResolved)) {
      throw new Error('O item copiado nao existe mais na origem.');
    }
    const destFolderResolved = path.resolve(targetFolder);
    fs.mkdirSync(destFolderResolved, { recursive: true });

    const stat = fs.statSync(srcResolved);
    const origName = path.basename(srcResolved);

    if (
      stat.isDirectory() &&
      (destFolderResolved === srcResolved ||
        destFolderResolved.startsWith(srcResolved + path.sep))
    ) {
      throw new Error('Nao e possivel colar uma pasta dentro dela mesma.');
    }

    let destPath = path.join(destFolderResolved, origName);
    if (fs.existsSync(destPath)) {
      const ext = stat.isFile() ? path.extname(origName) : '';
      const stem = ext ? origName.slice(0, -ext.length) : origName;
      let counter = 1;
      while (fs.existsSync(destPath)) {
        const suffix = counter === 1 ? ' (copia)' : ` (copia ${counter})`;
        destPath = path.join(destFolderResolved, `${stem}${suffix}${ext}`);
        counter++;
      }
    }

    fs.cpSync(srcResolved, destPath, { recursive: true });
    return destPath;
  }

  /**
   * Constroi o grafo de conexoes lendo apenas [[Wikilinks]] entre os arquivos .md.
   */
  public getGraphData(vaultPath: string): GraphData {
    const snapshot = this.getSnapshot(vaultPath);
    if (!snapshot.exists) {
      return { nodes: [], edges: [] };
    }

    const byRelNoExt = new Map<string, string>();
    const byBasenameNoExt = new Map<string, string>();

    const nodesMap = new Map<string, GraphNode>();

    for (const file of snapshot.markdownFiles) {
      const id = file.path;
      const relNoExt = file.relativePath.replace(/\.md$/i, '').toLowerCase();
      const baseNoExt = file.name.replace(/\.md$/i, '');

      byRelNoExt.set(relNoExt, id);
      if (!byBasenameNoExt.has(baseNoExt.toLowerCase())) {
        byBasenameNoExt.set(baseNoExt.toLowerCase(), id);
      }

      nodesMap.set(id, {
        id,
        label: baseNoExt || file.name,
        path: file.path,
        relativePath: file.relativePath,
        degree: 0,
        kind: 'markdown',
      });
    }

    const canvasEntries = collectCanvasEntries(snapshot.tree);
    for (const cFile of canvasEntries) {
      nodesMap.set(cFile.path, {
        id: cFile.path,
        label: cFile.name.replace(/\.canvas$/i, '') || cFile.name,
        path: cFile.path,
        relativePath: cFile.relativePath,
        degree: 0,
        kind: 'canvas',
      });
    }

    const edgeKeys = new Set<string>();
    const edges: GraphEdge[] = [];

    for (const file of snapshot.markdownFiles) {
      let content = '';
      try {
        content = fs.readFileSync(file.path, 'utf-8');
      } catch {
        continue;
      }

      const obsidianLinks = extractObsidianLinks(content);
      for (const rawTarget of obsidianLinks) {
        const normalizedTarget = normalizeSlashes(rawTarget)
          .replace(/\.md$/i, '')
          .replace(/^\/+/, '')
          .toLowerCase();

        // Resolve relativo à pasta do documento atual (incluindo ../ e ./), relativo à raiz ou pelo basename
        const currentDirRel = normalizeSlashes(path.dirname(file.relativePath));
        const relFromCurrent =
          currentDirRel && currentDirRel !== '.'
            ? normalizeSlashes(
                path.posix.normalize(`${currentDirRel}/${normalizedTarget}`)
              )
                .replace(/^\/+/, '')
                .toLowerCase()
            : normalizeSlashes(path.posix.normalize(normalizedTarget))
                .replace(/^\/+/, '')
                .toLowerCase();

        const normalizedFromRoot = normalizeSlashes(
          path.posix.normalize(normalizedTarget)
        )
          .replace(/^\/+/, '')
          .toLowerCase();

        const targetId =
          byRelNoExt.get(relFromCurrent) ??
          byRelNoExt.get(normalizedFromRoot) ??
          byBasenameNoExt.get(path.posix.basename(normalizedFromRoot));

        if (!targetId || targetId === file.path) continue;

        // Mantém a direção real da ligação (source -> target) para setas didáticas no grafo
        const key = `${file.path}:::${targetId}`;
        if (!edgeKeys.has(key)) {
          edgeKeys.add(key);
          edges.push({ source: file.path, target: targetId });
          const sourceNode = nodesMap.get(file.path);
          const destNode = nodesMap.get(targetId);
          if (sourceNode) sourceNode.degree += 1;
          if (destNode) destNode.degree += 1;
        }
      }
    }

    // Conexões de arquivos .canvas para os documentos .md referenciados dentro deles
    for (const cFile of canvasEntries) {
      let raw = '';
      try {
        raw = fs.readFileSync(cFile.path, 'utf-8');
      } catch {
        continue;
      }
      let parsed: { nodes?: Array<{ type?: string; file?: string }> } | null = null;
      try {
        parsed = JSON.parse(raw) as { nodes?: Array<{ type?: string; file?: string }> };
      } catch {
        continue;
      }
      if (!parsed || !Array.isArray(parsed.nodes)) continue;

      for (const cNode of parsed.nodes) {
        if (cNode.type !== 'file' || typeof cNode.file !== 'string') continue;
        const ref = cNode.file.trim();
        if (!ref) continue;

        const absCandidate = path.resolve(ref);
        const relVaultCandidate = path.resolve(snapshot.vaultPath, ref);
        const relCanvasCandidate = path.resolve(path.dirname(cFile.path), ref);
        let targetId: string | undefined = nodesMap.has(absCandidate)
          ? absCandidate
          : nodesMap.has(relVaultCandidate)
            ? relVaultCandidate
            : nodesMap.has(relCanvasCandidate)
              ? relCanvasCandidate
              : undefined;

        if (!targetId) {
          const normalizedRef = normalizeSlashes(ref)
            .replace(/\.md$/i, '')
            .replace(/^\/+/, '')
            .toLowerCase();
          const cDirRel = normalizeSlashes(path.dirname(cFile.relativePath));
          const relFromCanvas =
            cDirRel && cDirRel !== '.'
              ? normalizeSlashes(path.posix.normalize(`${cDirRel}/${normalizedRef}`))
                  .replace(/^\/+/, '')
                  .toLowerCase()
              : normalizedRef;

          targetId =
            byRelNoExt.get(relFromCanvas) ??
            byRelNoExt.get(normalizedRef) ??
            byBasenameNoExt.get(path.posix.basename(normalizedRef));
        }

        if (!targetId || targetId === cFile.path) continue;
        const key = `${cFile.path}:::${targetId}`;
        if (!edgeKeys.has(key)) {
          edgeKeys.add(key);
          edges.push({ source: cFile.path, target: targetId });
          const sourceNode = nodesMap.get(cFile.path);
          const destNode = nodesMap.get(targetId);
          if (sourceNode) sourceNode.degree += 1;
          if (destNode) destNode.degree += 1;
        }
      }
    }

    const nodes = Array.from(nodesMap.values()).sort((a, b) => {
      if (b.degree !== a.degree) return b.degree - a.degree;
      return a.label.localeCompare(b.label, 'pt-BR');
    });

    return { nodes, edges };
  }

  /**
   * Resolve ou cria um documento referenciado por [[Wikilink]].
   */
  public resolveOrCreateWikilink(
    vaultPath: string,
    rawTarget: string,
    fromFilePath?: string
  ): DocumentData {
    const cleanTarget = rawTarget.split('|')[0].split('#')[0].trim();
    const snapshot = this.getSnapshot(vaultPath);
    const normalized = normalizeSlashes(cleanTarget)
      .replace(/\.md$/i, '')
      .toLowerCase();

    for (const f of snapshot.markdownFiles) {
      const relNoExt = f.relativePath.replace(/\.md$/i, '').toLowerCase();
      const baseNoExt = f.name.replace(/\.md$/i, '').toLowerCase();
      if (relNoExt === normalized || baseNoExt === normalized) {
        return this.readDocument(f.path, vaultPath);
      }
    }

    const baseDir = fromFilePath ? path.dirname(fromFilePath) : vaultPath;
    return this.createDocument(baseDir, cleanTarget);
  }
}
