import { applyThemePalette } from './core/theme-applier';
import { iconSvg } from './ui/icons';

async function initVaultLauncher(): Promise<void> {
  const closeBtn = document.getElementById('btn-launcher-close');
  if (closeBtn) {
    closeBtn.innerHTML = iconSvg('close');
    closeBtn.addEventListener('click', () => {
      void window.synapse.window.close();
    });
  }

  try {
    const themeStatus = await window.synapse.theme.getStatus();
    applyThemePalette(themeStatus);
  } catch {
    // Usa tokens padrão
  }

  const state = await window.synapse.vaultLauncher.getState();
  const recentPanel = document.getElementById('launcher-recent-panel');
  const recentList = document.getElementById('launcher-recent-list');
  const nameInput = document.getElementById('inp-vault-name') as HTMLInputElement | null;
  const parentInput = document.getElementById('inp-vault-parent') as HTMLInputElement | null;
  const pickParentBtn = document.getElementById('btn-pick-parent');
  const createBtn = document.getElementById('btn-create-vault');
  const openBtn = document.getElementById('btn-open-existing');
  const errEl = document.getElementById('launcher-error');

  const showError = (msg?: string) => {
    if (!errEl) return;
    if (!msg) {
      errEl.hidden = true;
      errEl.textContent = '';
    } else {
      errEl.textContent = msg;
      errEl.hidden = false;
    }
  };

  if (parentInput) {
    parentInput.value = state.defaultParentDir;
  }

  if (recentPanel && recentList && state.recentVaults.length > 0) {
    recentPanel.hidden = false;
    for (const vp of state.recentVaults) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'launcher-recent-item';
      const label = vp.split(/[/\\]/).pop() || vp;
      btn.innerHTML = `
        <strong>${label}</strong>
        <span class="launcher-recent-path">${vp}</span>
      `;
      btn.addEventListener('click', async () => {
        showError();
        const res = await window.synapse.vaultLauncher.openExisting(vp);
        if (!res.ok) showError(res.error);
      });
      recentList.appendChild(btn);
    }
  }

  pickParentBtn?.addEventListener('click', async () => {
    const picked = await window.synapse.config.pickDirectory(
      parentInput?.value || state.defaultParentDir
    );
    if (picked && parentInput) {
      parentInput.value = picked;
    }
  });

  createBtn?.addEventListener('click', async () => {
    showError();
    const name = nameInput?.value.trim() || '';
    const parentDir = parentInput?.value.trim() || state.defaultParentDir;
    const res = await window.synapse.vaultLauncher.createNew({ name, parentDir });
    if (!res.ok) showError(res.error);
  });

  nameInput?.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      createBtn?.click();
    }
  });

  openBtn?.addEventListener('click', async () => {
    showError();
    const res = await window.synapse.vaultLauncher.openExisting();
    if (!res.ok && res.error && res.error !== 'Seleção cancelada.') {
      showError(res.error);
    }
  });
}

void initVaultLauncher();
