import type { SqliteInspectResult, TabItem } from '../../../shared/types';
import { registry, type TabViewController } from '../../core/module-registry';
import { iconSvg } from '../../ui/icons';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export class SqliteTabView implements TabViewController {
  private containerEl: HTMLElement | null = null;
  private data: SqliteInspectResult | null = null;
  private selectedTableName: string | null = null;
  private searchQuery = '';
  private disposed = false;

  constructor(private readonly tab: TabItem) {}

  public async mount(container: HTMLElement): Promise<void> {
    this.containerEl = container;
    container.innerHTML =
      '<div class="sqlite-loading">Lendo base de dados SQLite...</div>';
    await this.reload();
  }

  private async reload(): Promise<void> {
    if (!this.tab.filePath || this.disposed) return;
    try {
      this.data = await window.synapse.vault.inspectSqlite(this.tab.filePath);
      if (
        this.data.ok &&
        this.data.tables.length > 0 &&
        (!this.selectedTableName ||
          !this.data.tables.some((t) => t.name === this.selectedTableName))
      ) {
        this.selectedTableName = this.data.tables[0].name;
      }
    } catch {
      this.data = {
        ok: false,
        encryptedOrCorrupted: true,
        filePath: this.tab.filePath,
        fileName: this.tab.title,
        sizeBytes: 0,
        tables: [],
        error: 'Base de dados criptografada ou corrompida.',
      };
    }
    if (!this.disposed) this.render();
  }

  private render(): void {
    const container = this.containerEl;
    const data = this.data;
    if (!container || !data) return;

    if (!data.ok || data.encryptedOrCorrupted) {
      container.innerHTML = `
        <div class="sqlite-view-shell">
          <div class="sqlite-error-state">
            <div class="sqlite-error-icon">${iconSvg('lock')}</div>
            <h2 class="sqlite-error-title">Base de dados criptografada ou corrompida</h2>
            <p class="sqlite-error-desc">
              Não foi possível abrir <strong>${escapeHtml(data.fileName)}</strong> (${formatBytes(data.sizeBytes)}).
              O arquivo não possui um cabeçalho SQLite válido, está criptografado ou encontra-se corrompido.
            </p>
            <button type="button" class="btn btn-primary btn-sqlite-retry">
              ${iconSvg('refresh')}
              <span>Tentar novamente</span>
            </button>
          </div>
        </div>
      `;
      container.querySelector('.btn-sqlite-retry')?.addEventListener('click', () => {
        void this.reload();
      });
      return;
    }

    const activeTable =
      data.tables.find((t) => t.name === this.selectedTableName) ??
      data.tables[0] ??
      null;

    const term = this.searchQuery.trim().toLowerCase();
    const filteredRows = activeTable
      ? activeTable.rows.filter((row) => {
          if (!term) return true;
          return activeTable.columns.some((col) => {
            const v = row[col];
            return v !== null && String(v).toLowerCase().includes(term);
          });
        })
      : [];

    container.innerHTML = `
      <div class="sqlite-view-shell">
        <header class="sqlite-toolbar">
          <div class="sqlite-toolbar-left">
            <span class="sqlite-db-badge">${iconSvg('database')} ${escapeHtml(data.fileName)}</span>
            <span class="sqlite-meta-text">${formatBytes(data.sizeBytes)} • ${data.tables.length} tabela(s)</span>
          </div>
          <div class="sqlite-toolbar-right">
            <input type="text" class="text-input inp-sqlite-search" placeholder="Filtrar registros..." value="${escapeHtml(this.searchQuery)}" />
            <button type="button" class="btn btn-sm btn-sqlite-refresh">
              ${iconSvg('refresh')}
              <span>Atualizar</span>
            </button>
          </div>
        </header>

        <div class="sqlite-body">
          <aside class="sqlite-tables-sidebar">
            <div class="sqlite-sidebar-title">Tabelas</div>
            ${
              data.tables.length === 0
                ? '<p class="sqlite-empty-hint">Nenhuma tabela encontrada.</p>'
                : data.tables
                    .map(
                      (t) => `
                  <button type="button" class="sqlite-table-btn ${t.name === activeTable?.name ? 'is-active' : ''}" data-table="${escapeHtml(t.name)}">
                    <span class="sqlite-table-name">${escapeHtml(t.name)}</span>
                    <span class="sqlite-table-count">${t.rowCount}</span>
                  </button>
                `
                    )
                    .join('')
            }
          </aside>

          <main class="sqlite-grid-wrap">
            ${
              !activeTable
                ? '<p class="sqlite-empty-hint" style="padding:20px;">Selecione uma tabela para visualizar os dados.</p>'
                : filteredRows.length === 0
                  ? '<p class="sqlite-empty-hint" style="padding:20px;">Nenhum registro encontrado nesta tabela.</p>'
                  : `
                <table class="sqlite-data-table">
                  <thead>
                    <tr>
                      ${activeTable.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}
                    </tr>
                  </thead>
                  <tbody>
                    ${filteredRows
                      .map(
                        (row) => `
                      <tr>
                        ${activeTable.columns
                          .map((c) => {
                            const val = row[c];
                            return val === null
                              ? '<td class="is-null">NULL</td>'
                              : `<td title="${escapeHtml(String(val))}">${escapeHtml(String(val))}</td>`;
                          })
                          .join('')}
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              `
            }
          </main>
        </div>
      </div>
    `;

    container.querySelector('.btn-sqlite-refresh')?.addEventListener('click', () => {
      void this.reload();
    });

    const searchInput = container.querySelector<HTMLInputElement>('.inp-sqlite-search');
    searchInput?.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      this.render();
      const nextInput = container.querySelector<HTMLInputElement>('.inp-sqlite-search');
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length);
      }
    });

    container.querySelectorAll<HTMLButtonElement>('.sqlite-table-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedTableName = btn.dataset.table ?? null;
        this.render();
      });
    });
  }

  public dispose(): void {
    this.disposed = true;
    if (this.containerEl) this.containerEl.innerHTML = '';
  }
}

export function registerSqliteModule(): void {
  registry.registerTabView('sqlite', (tab: TabItem) => {
    return new SqliteTabView(tab);
  });
}
