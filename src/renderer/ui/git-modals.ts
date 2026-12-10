import type { GitBranchesOverview } from '../../shared/types';
import { bus } from '../core/event-bus';
import { store } from '../core/store';
import { iconSvg } from './icons';
import { closeModal, confirmModal } from './modal';
import { showToast } from './toast';

const BRANCH_PRESET_COLORS = [
  '#4da3ff',
  '#34d399',
  '#fbbf24',
  '#f97316',
  '#f472b6',
  '#a78bfa',
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function openGitPushModal(
  onSuccess?: () => Promise<void> | void
): Promise<void> {
  const layer = document.getElementById('modal-layer');
  if (!layer) return;

  const overview: GitBranchesOverview =
    await window.synapse.gitSync.getBranchesOverview();

  const author = store.userSession?.user;
  let branchMode: 'existing' | 'new' = 'existing';
  let newBranchColor = '#4da3ff';

  layer.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const card = document.createElement('div');
  card.className = 'modal-card git-modal-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');

  const renderModal = () => {
    const selectedBranch =
      overview.branches.find((b) => b.name === overview.currentBranch) ??
      overview.branches[0];

    card.innerHTML = `
      <div class="modal-header">
        <h3 class="modal-title">${iconSvg('cloudUpload')} Salvar no GitHub (Push)</h3>
      </div>
      <div class="modal-body git-modal-body">
        <div class="git-modal-author-row">
          <span>Branch atual: <strong>${escapeHtml(overview.currentBranch || 'main')}</strong></span>
          <span>${author ? `Autor: <strong>${escapeHtml(author.name)}</strong> &lt;${escapeHtml(author.email)}&gt;` : 'Autor: Git global do sistema'}</span>
        </div>

        <div class="git-files-box">
          <div class="git-files-title">Alterações detectadas (${overview.changedFiles.length})</div>
          ${
            overview.changedFiles.length === 0
              ? '<div class="git-files-empty">Nenhuma modificação local pendente (você ainda pode enviar commits/tags pendentes).</div>'
              : `<div class="git-files-list">
                  ${overview.changedFiles
                    .slice(0, 25)
                    .map(
                      (f) => `
                    <div class="git-file-row">
                      <span class="git-file-badge">${escapeHtml(f.status)}</span>
                      <span class="git-file-path">${escapeHtml(f.path)}</span>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
          }
        </div>

        <div class="git-branch-mode-tabs" role="tablist">
          <button type="button" class="git-mode-tab ${branchMode === 'existing' ? 'is-active' : ''}" data-mode="existing">Usar branch existente</button>
          <button type="button" class="git-mode-tab ${branchMode === 'new' ? 'is-active' : ''}" data-mode="new">Criar nova branch</button>
        </div>

        ${
          branchMode === 'existing'
            ? `
          <label class="user-field">
            <span>Branch de destino</span>
            <div style="display:flex;align-items:center;gap:8px;">
              <select class="select-input sel-target-branch" style="flex:1;">
                ${
                  overview.branches.length === 0
                    ? `<option value="main">main</option>`
                    : overview.branches
                        .map(
                          (b) =>
                            `<option value="${escapeHtml(b.name)}" ${b.name === overview.currentBranch ? 'selected' : ''}>${escapeHtml(b.name)}${b.current ? ' (atual)' : ''}</option>`
                        )
                        .join('')
                }
              </select>
              <input type="color" class="inp-existing-branch-color" value="${escapeHtml(selectedBranch?.color || '#4da3ff')}" title="Alterar cor desta branch (salva em Data)" />
            </div>
            ${
              selectedBranch?.description
                ? `<span class="git-branch-desc-hint">${escapeHtml(selectedBranch.description)}</span>`
                : ''
            }
          </label>
        `
            : `
          <div class="git-new-branch-grid">
            <label class="user-field">
              <span>Nome da nova branch (opcional)</span>
              <input type="text" class="text-input inp-new-branch-name" placeholder="Opcional (ex.: feature/notas)" />
            </label>
            <label class="user-field">
              <span>Descrição da branch (opcional)</span>
              <input type="text" class="text-input inp-new-branch-desc" placeholder="Opcional" />
            </label>
          </div>
          <div class="git-branch-color-picker">
            <span class="git-branch-color-label">Cor da branch (salva em Data):</span>
            <div class="git-branch-color-row">
              ${BRANCH_PRESET_COLORS.map(
                (hex) => `
                <button type="button" class="git-color-chip ${newBranchColor === hex ? 'is-active' : ''}" data-branch-color="${hex}" style="background:${hex};" title="${hex}"></button>
              `
              ).join('')}
              <input type="color" class="inp-new-branch-color" value="${newBranchColor}" title="Escolher outra cor" />
            </div>
          </div>
        `
        }

        <label class="user-field">
          <span>Título do Push / Commit (opcional)</span>
          <input type="text" class="text-input inp-push-title" placeholder="Opcional (padrão: data/hora automática)" />
        </label>

        <label class="user-field">
          <span>Descrição detalhada do Push (opcional)</span>
          <textarea class="text-input inp-push-desc" rows="3" placeholder="Detalhes adicionais sobre o que foi alterado..."></textarea>
        </label>

        <div class="git-extra-options-row">
          <label class="user-remember-row">
            <input type="checkbox" class="chk-pull-before" />
            <span>Atualizar (Pull) antes de enviar</span>
          </label>
          <input type="text" class="text-input inp-push-tag" style="width:160px;" placeholder="Tag opcional (ex.: v1.0)" />
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-cancel-push">Cancelar</button>
        <button type="button" class="btn btn-primary btn-confirm-push">${iconSvg('cloudUpload')} Enviar para o GitHub</button>
      </div>
    `;

    card.querySelectorAll<HTMLButtonElement>('.git-mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        branchMode = btn.dataset.mode as 'existing' | 'new';
        renderModal();
      });
    });

    const existingSel = card.querySelector<HTMLSelectElement>('.sel-target-branch');
    const existingColorInp = card.querySelector<HTMLInputElement>('.inp-existing-branch-color');
    existingSel?.addEventListener('change', () => {
      const b = overview.branches.find((br) => br.name === existingSel.value);
      if (existingColorInp) {
        existingColorInp.value = b?.color || '#4da3ff';
      }
    });
    existingColorInp?.addEventListener('change', async () => {
      const targetName = existingSel?.value || overview.currentBranch || 'main';
      const nextOverview = await window.synapse.gitSync.updateBranchMeta(
        targetName,
        existingColorInp.value
      );
      overview.branches = nextOverview.branches;
      showToast(`Cor da branch "${targetName}" atualizada.`, 'success');
    });

    card.querySelectorAll<HTMLButtonElement>('[data-branch-color]').forEach((chip) => {
      chip.addEventListener('click', () => {
        newBranchColor = chip.dataset.branchColor ?? '#4da3ff';
        const colorInp = card.querySelector<HTMLInputElement>('.inp-new-branch-color');
        if (colorInp) colorInp.value = newBranchColor;
        card.querySelectorAll('[data-branch-color]').forEach((c) =>
          c.classList.toggle('is-active', c === chip)
        );
      });
    });
    card.querySelector<HTMLInputElement>('.inp-new-branch-color')?.addEventListener('input', (ev) => {
      newBranchColor = (ev.target as HTMLInputElement).value;
      card.querySelectorAll('[data-branch-color]').forEach((c) =>
        c.classList.toggle('is-active', (c as HTMLElement).dataset.branchColor === newBranchColor)
      );
    });

    card.querySelector('.btn-cancel-push')?.addEventListener('click', () => {
      closeModal();
    });

    const confirmBtn = card.querySelector<HTMLButtonElement>('.btn-confirm-push')!;
    confirmBtn.addEventListener('click', async () => {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Enviando...';

      const title =
        card.querySelector<HTMLInputElement>('.inp-push-title')?.value ?? '';
      const description =
        card.querySelector<HTMLTextAreaElement>('.inp-push-desc')?.value ?? '';
      const pullBeforePush =
        card.querySelector<HTMLInputElement>('.chk-pull-before')?.checked ??
        false;
      const tagName =
        card.querySelector<HTMLInputElement>('.inp-push-tag')?.value ?? '';

      const res = await window.synapse.gitSync.push({
        title,
        description,
        createNewBranch: branchMode === 'new',
        newBranchName:
          card.querySelector<HTMLInputElement>('.inp-new-branch-name')?.value,
        newBranchDescription:
          card.querySelector<HTMLInputElement>('.inp-new-branch-desc')?.value,
        newBranchColor:
          branchMode === 'new' ? newBranchColor : undefined,
        targetBranch:
          card.querySelector<HTMLSelectElement>('.sel-target-branch')?.value,
        pullBeforePush,
        tagName,
      });

      store.gitSyncStatus = res.status;
      if (res.ok) {
        store.config = await window.synapse.config.get();
        closeModal();
        showToast(res.message, 'success');
        if (onSuccess) await onSuccess();
      } else {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = `${iconSvg('cloudUpload')} Enviar para o GitHub`;
        showToast(res.message, 'error');
      }
    });
  };

  backdrop.appendChild(card);
  layer.appendChild(backdrop);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeModal();
  });

  renderModal();
}

export async function openGitBranchesModal(
  onChanged?: () => Promise<void> | void
): Promise<void> {
  const layer = document.getElementById('modal-layer');
  if (!layer) return;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const card = document.createElement('div');
  card.className = 'modal-card git-modal-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');

  const renderBranches = async () => {
    const overview = await window.synapse.gitSync.getBranchesOverview();

    card.innerHTML = `
      <div class="modal-header">
        <h3 class="modal-title">${iconSvg('gitBranch')} Gerenciar Branches</h3>
      </div>
      <div class="modal-body git-modal-body">
        <div class="git-branches-list">
          ${
            overview.branches.length === 0
              ? '<p class="user-empty-hint">Nenhuma branch encontrada ainda.</p>'
              : overview.branches
                  .map(
                    (b) => `
                <div class="git-branch-row ${b.current ? 'is-current' : ''}">
                  <div class="git-branch-info">
                    <div class="git-branch-name">
                      <input type="color" class="inp-edit-branch-color" data-branch="${escapeHtml(b.name)}" value="${escapeHtml(b.color || '#4da3ff')}" title="Alterar cor desta branch (salva em Data)" />
                      <strong>${escapeHtml(b.name)}</strong>
                      ${b.current ? '<span class="user-git-badge">Atual</span>' : ''}
                    </div>
                    ${
                      b.description
                        ? `<span class="git-branch-desc">${escapeHtml(b.description)}</span>`
                        : ''
                    }
                  </div>
                  <div class="git-branch-actions">
                    ${
                      !b.current
                        ? `
                      <button type="button" class="btn btn-sm btn-checkout-branch" data-branch="${escapeHtml(b.name)}">Trocar</button>
                      <button type="button" class="btn btn-sm btn-merge-branch" data-branch="${escapeHtml(b.name)}">Mesclar na atual</button>
                      <button type="button" class="icon-btn btn-delete-branch" data-branch="${escapeHtml(b.name)}" title="Excluir branch">${iconSvg('trash')}</button>
                    `
                        : ''
                    }
                  </div>
                </div>
              `
                  )
                  .join('')
          }
        </div>

        <div class="git-create-branch-box">
          <div class="git-files-title">Criar nova branch</div>
          <div class="git-new-branch-grid">
            <input type="text" class="text-input inp-br-name" placeholder="Nome (opcional)" />
            <input type="text" class="text-input inp-br-desc" placeholder="Descrição (opcional)" />
          </div>
          <div class="git-branch-color-picker">
            <span class="git-branch-color-label">Cor da branch (salva em Data):</span>
            <div class="git-branch-color-row">
              ${BRANCH_PRESET_COLORS.map(
                (hex, idx) => `
                <button type="button" class="git-color-chip ${idx === 0 ? 'is-active' : ''}" data-create-br-color="${hex}" style="background:${hex};" title="${hex}"></button>
              `
              ).join('')}
              <input type="color" class="inp-br-color" value="#4da3ff" title="Escolher outra cor" />
            </div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <label class="user-remember-row">
              <input type="checkbox" class="chk-br-checkout" checked />
              <span>Trocar para a nova branch imediatamente</span>
            </label>
            <button type="button" class="btn btn-primary btn-create-branch">Criar Branch</button>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-close-branches">Fechar</button>
      </div>
    `;

    card.querySelector('.btn-close-branches')?.addEventListener('click', () => {
      closeModal();
    });

    card.querySelectorAll<HTMLInputElement>('.inp-edit-branch-color').forEach((inp) => {
      inp.addEventListener('change', async () => {
        const branchName = inp.dataset.branch!;
        await window.synapse.gitSync.updateBranchMeta(branchName, inp.value);
        showToast(`Cor da branch "${branchName}" salva em Data.`, 'success');
        if (onChanged) await onChanged();
      });
    });

    card.querySelectorAll<HTMLButtonElement>('.btn-checkout-branch').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await window.synapse.gitSync.checkoutBranch(btn.dataset.branch!);
        store.gitSyncStatus = res.status;
        showToast(res.message, res.ok ? 'success' : 'error');
        if (res.ok && onChanged) await onChanged();
        await renderBranches();
      });
    });

    card.querySelectorAll<HTMLButtonElement>('.btn-merge-branch').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await window.synapse.gitSync.mergeBranch(btn.dataset.branch!);
        store.gitSyncStatus = res.status;
        showToast(res.message, res.ok ? 'success' : 'error');
        if (res.ok && onChanged) await onChanged();
        await renderBranches();
      });
    });

    card.querySelectorAll<HTMLButtonElement>('.btn-delete-branch').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await window.synapse.gitSync.deleteBranch(btn.dataset.branch!);
        store.gitSyncStatus = res.status;
        showToast(res.message, res.ok ? 'success' : 'error');
        await renderBranches();
      });
    });

    let selectedCreateColor = '#4da3ff';
    card.querySelectorAll<HTMLButtonElement>('[data-create-br-color]').forEach((chip) => {
      chip.addEventListener('click', () => {
        selectedCreateColor = chip.dataset.createBrColor ?? '#4da3ff';
        const colorInp = card.querySelector<HTMLInputElement>('.inp-br-color');
        if (colorInp) colorInp.value = selectedCreateColor;
        card.querySelectorAll('[data-create-br-color]').forEach((c) =>
          c.classList.toggle('is-active', c === chip)
        );
      });
    });
    card.querySelector<HTMLInputElement>('.inp-br-color')?.addEventListener('input', (ev) => {
      selectedCreateColor = (ev.target as HTMLInputElement).value;
      card.querySelectorAll('[data-create-br-color]').forEach((c) =>
        c.classList.toggle('is-active', (c as HTMLElement).dataset.createBrColor === selectedCreateColor)
      );
    });

    card.querySelector('.btn-create-branch')?.addEventListener('click', async () => {
      const name = card.querySelector<HTMLInputElement>('.inp-br-name')!.value;
      const desc = card.querySelector<HTMLInputElement>('.inp-br-desc')!.value;
      const checkout =
        card.querySelector<HTMLInputElement>('.chk-br-checkout')!.checked;
      const res = await window.synapse.gitSync.createBranch(
        name,
        desc,
        checkout,
        selectedCreateColor
      );
      store.gitSyncStatus = res.status;
      showToast(res.message, res.ok ? 'success' : 'error');
      if (res.ok) {
        if (checkout && onChanged) await onChanged();
        await renderBranches();
      }
    });
  };

  layer.innerHTML = '';
  backdrop.appendChild(card);
  layer.appendChild(backdrop);
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeModal();
  });

  await renderBranches();
}

export async function openExitGitModeModal(
  onExited?: () => Promise<void> | void
): Promise<void> {
  const confirmed = await confirmModal({
    title: 'Sair do modo Git',
    message:
      'Isso removerá a pasta .git do cofre, desativará a sincronização GitHub e sairá do modo Meta Cofre. Todas as suas notas, pastas, imagens e arquivos .canvas serão preservados intactos.',
    confirmText: 'Sair do modo Git',
    danger: true,
  });
  if (!confirmed) return;

  const res = await window.synapse.gitSync.exitGitMode();
  showToast(res.message, res.ok ? 'success' : 'error');
  if (res.ok) {
    store.config = await window.synapse.config.get();
    store.gitSyncStatus = res.status;
    store.userSession = res.userState;
    bus.emit('config:updated', store.config);
    bus.emit('git-sync:updated', res.status);
    bus.emit('user:changed', res.userState);
    if (onExited) await onExited();
  }
}
