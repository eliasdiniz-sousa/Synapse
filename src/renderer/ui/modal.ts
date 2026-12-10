import { store } from '../core/store';
import { iconSvg } from './icons';

export function closeModal(): void {
  const layer = document.getElementById('modal-layer');
  if (layer) layer.innerHTML = '';
}

export function promptModal(options: {
  title: string;
  label: string;
  placeholder?: string;
  defaultValue?: string;
  confirmText?: string;
}): Promise<string | null> {
  return new Promise((resolve) => {
    const layer = document.getElementById('modal-layer');
    if (!layer) {
      resolve(null);
      return;
    }
    layer.innerHTML = '';

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');

    const inputId = 'synapse-modal-input';
    card.innerHTML = `
      <div class="modal-header">
        <h2 class="modal-title"></h2>
        <button type="button" class="icon-btn modal-close-x" aria-label="Fechar">${iconSvg('close')}</button>
      </div>
      <form class="modal-form">
        <div class="modal-body">
          <div>
            <label class="field-label" for="${inputId}"></label>
            <input id="${inputId}" class="text-input" type="text" autocomplete="off" />
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn modal-cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary modal-ok"></button>
        </div>
      </form>
    `;

    card.querySelector('.modal-title')!.textContent = options.title;
    card.querySelector('.field-label')!.textContent = options.label;
    card.querySelector('.modal-ok')!.textContent = options.confirmText ?? 'Confirmar';

    const input = card.querySelector<HTMLInputElement>(`#${inputId}`)!;
    input.placeholder = options.placeholder ?? '';
    input.value = options.defaultValue ?? '';

    const finish = (val: string | null) => {
      window.removeEventListener('keydown', onKey);
      closeModal();
      resolve(val);
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') finish(null);
    };
    window.addEventListener('keydown', onKey);

    backdrop.addEventListener('mousedown', (ev) => {
      if (ev.target === backdrop) finish(null);
    });
    card.querySelector('.modal-close-x')!.addEventListener('click', () => finish(null));
    card.querySelector('.modal-cancel')!.addEventListener('click', () => finish(null));

    card.querySelector('.modal-form')!.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const val = input.value.trim();
      if (!val) return;
      finish(val);
    });

    backdrop.appendChild(card);
    layer.appendChild(backdrop);

    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

export function confirmModal(options: {
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const layer = document.getElementById('modal-layer');
    if (!layer) {
      resolve(false);
      return;
    }
    layer.innerHTML = '';

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.setAttribute('role', 'alertdialog');
    card.setAttribute('aria-modal', 'true');

    card.innerHTML = `
      <div class="modal-header">
        <h2 class="modal-title"></h2>
        <button type="button" class="icon-btn modal-close-x" aria-label="Fechar">${iconSvg('close')}</button>
      </div>
      <div class="modal-body">
        <p class="modal-msg" style="margin:0;color:var(--color-text-secondary);line-height:1.5;"></p>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn modal-cancel">Cancelar</button>
        <button type="button" class="btn ${options.danger ? 'btn-danger' : 'btn-primary'} modal-ok"></button>
      </div>
    `;

    card.querySelector('.modal-title')!.textContent = options.title;
    card.querySelector('.modal-msg')!.textContent = options.message;
    card.querySelector('.modal-ok')!.textContent = options.confirmText ?? 'Confirmar';

    const finish = (ok: boolean) => {
      window.removeEventListener('keydown', onKey);
      closeModal();
      resolve(ok);
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') finish(false);
      if (ev.key === 'Enter') finish(true);
    };
    window.addEventListener('keydown', onKey);

    backdrop.addEventListener('mousedown', (ev) => {
      if (ev.target === backdrop) finish(false);
    });
    card.querySelector('.modal-close-x')!.addEventListener('click', () => finish(false));
    card.querySelector('.modal-cancel')!.addEventListener('click', () => finish(false));
    card.querySelector('.modal-ok')!.addEventListener('click', () => finish(true));

    backdrop.appendChild(card);
    layer.appendChild(backdrop);

    requestAnimationFrame(() => {
      card.querySelector<HTMLButtonElement>('.modal-ok')?.focus();
    });
  });
}

/**
 * Janela de pesquisa rápida de documentos .md no diretório do Cofre.
 */
export function openSearchDocumentsModal(
  onOpenFile: (filePath: string) => void
): void {
  const layer = document.getElementById('modal-layer');
  if (!layer) return;
  layer.innerHTML = '';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const card = document.createElement('div');
  card.className = 'modal-card';
  card.style.width = 'min(620px, 94vw)';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Pesquisar documentos no cofre');

  card.innerHTML = `
    <div class="modal-header" style="gap:10px;">
      <span style="display:inline-flex;color:var(--color-accent);">${iconSvg('search')}</span>
      <input
        id="vault-search-input"
        class="text-input"
        type="text"
        placeholder="Digite o nome ou caminho do documento .md..."
        autocomplete="off"
        style="border:none;background:transparent;padding:4px 2px;font-size:14.5px;"
      />
      <button type="button" class="icon-btn modal-close-x" aria-label="Fechar pesquisa">${iconSvg('close')}</button>
    </div>
    <div id="vault-search-results" class="search-results"></div>
  `;

  const input = card.querySelector<HTMLInputElement>('#vault-search-input')!;
  const resultsEl = card.querySelector<HTMLElement>('#vault-search-results')!;

  const allFiles = store.vaultSnapshot.markdownFiles;
  let filtered = allFiles.slice(0, 50);
  let selectedIdx = 0;

  const close = () => {
    window.removeEventListener('keydown', onKey);
    closeModal();
  };

  const renderList = () => {
    resultsEl.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.style.padding = '22px';
      empty.style.textAlign = 'center';
      empty.style.color = 'var(--color-text-muted)';
      empty.textContent = 'Nenhum documento .md encontrado no cofre.';
      resultsEl.appendChild(empty);
      return;
    }

    filtered.forEach((f, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `search-result-item ${idx === selectedIdx ? 'is-selected' : ''}`.trim();

      const nameEl = document.createElement('span');
      nameEl.className = 'search-result-name';
      nameEl.textContent = f.name.replace(/\.md$/i, '');

      const pathEl = document.createElement('span');
      pathEl.className = 'search-result-path';
      pathEl.textContent = f.relativePath;

      btn.appendChild(nameEl);
      btn.appendChild(pathEl);

      btn.addEventListener('mouseenter', () => {
        selectedIdx = idx;
      });
      btn.addEventListener('click', () => {
        close();
        onOpenFile(f.path);
      });

      resultsEl.appendChild(btn);
    });
  };

  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      filtered = allFiles.slice(0, 50);
    } else {
      filtered = allFiles
        .filter(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            f.relativePath.toLowerCase().includes(q)
        )
        .slice(0, 60);
    }
    selectedIdx = 0;
    renderList();
  });

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      close();
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (filtered.length > 0) {
        selectedIdx = (selectedIdx + 1) % filtered.length;
        renderList();
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (filtered.length > 0) {
        selectedIdx = (selectedIdx - 1 + filtered.length) % filtered.length;
        renderList();
      }
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      const target = filtered[selectedIdx];
      if (target) {
        close();
        onOpenFile(target.path);
      }
    }
  };

  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('mousedown', (ev) => {
    if (ev.target === backdrop) close();
  });
  card.querySelector('.modal-close-x')!.addEventListener('click', close);

  backdrop.appendChild(card);
  layer.appendChild(backdrop);
  renderList();

  requestAnimationFrame(() => {
    input.focus();
  });
}
