import { store } from './store';

function decodeFileUri(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      let pathname = decodeURIComponent(url.pathname);
      if (/^\/[a-zA-Z]:\//.test(pathname)) {
        pathname = pathname.slice(1);
      }
      return pathname;
    } catch {
      return decodeURIComponent(trimmed.replace(/^file:\/\//i, ''));
    }
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function isInternalSynapseDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types ?? []);
  return (
    types.includes('application/x-synapse-tab') ||
    types.includes('application/x-synapse-file')
  );
}

export function isExternalFileDrag(dt: DataTransfer | null): boolean {
  if (!dt || isInternalSynapseDrag(dt)) return false;
  const types = Array.from(dt.types ?? []);
  return (
    types.includes('Files') ||
    types.includes('text/uri-list') ||
    types.includes('codefiles') ||
    types.includes('text/plain')
  );
}

export function extractExternalFilePaths(dt: DataTransfer | null): string[] {
  if (!dt || isInternalSynapseDrag(dt)) return [];
  const paths: string[] = [];
  const seen = new Set<string>();

  const pushPath = (p: string | null | undefined) => {
    const clean = p?.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      paths.push(clean);
    }
  };

  if (dt.files && dt.files.length > 0) {
    for (const file of Array.from(dt.files)) {
      const resolved =
        window.synapse.vault.getPathForFile(file) ||
        (file as File & { path?: string }).path ||
        '';
      pushPath(resolved);
    }
  }

  if (paths.length === 0) {
    const uriList = dt.getData('text/uri-list');
    if (uriList) {
      for (const line of uriList.split(/\r?\n/)) {
        pushPath(decodeFileUri(line));
      }
    }
  }

  if (paths.length === 0) {
    const codeFiles = dt.getData('codefiles');
    if (codeFiles) {
      try {
        const parsed = JSON.parse(codeFiles) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string') pushPath(decodeFileUri(item));
          }
        }
      } catch {
        // Ignora formato inesperado
      }
    }
  }

  if (paths.length === 0) {
    const plain = dt.getData('text/plain');
    if (plain) {
      for (const line of plain.split(/\r?\n/)) {
        pushPath(decodeFileUri(line));
      }
    }
  }

  return paths;
}

export function openExternalFileForPreview(filePath: string): void {
  const lower = filePath.toLowerCase();
  const baseName = filePath.split(/[/\\]/).pop() ?? filePath;

  store.setSection('panel');
  if (lower.endsWith('.canvas')) {
    store.openCanvasTab(filePath, true);
  } else if (/\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(lower)) {
    store.openImageTab(filePath, true);
  } else if (
    baseName === 'Data' ||
    /\.(sqlite|sqlite3|db)$/i.test(lower)
  ) {
    store.openSqliteTab(filePath, true);
  } else {
    store.openMarkdownTab(filePath, true);
  }
}
