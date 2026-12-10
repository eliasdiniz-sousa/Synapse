import { bus } from '../../core/event-bus';
import { registry } from '../../core/module-registry';
import { store } from '../../core/store';
import { openContextMenu, type ContextMenuItem } from '../../ui/context-menu';
import { iconSvg } from '../../ui/icons';
import { confirmModal } from '../../ui/modal';
import { showToast } from '../../ui/toast';
import { refreshVaultSnapshot } from '../sidebar-panel/sidebar-panel';

export function registerDefaultActivityItems(): void {
  registry.registerActivityItem({
    id: 'panel',
    label: 'Painel (Cofre & Grafo)',
    icon: 'panel',
    position: 'top',
    shortcutHint: 'Ctrl+1',
  });
  registry.registerActivityItem({
    id: 'projects',
    label: 'Projetos',
    icon: 'projects',
    position: 'top',
    shortcutHint: 'Ctrl+2',
  });
  registry.registerActivityItem({
    id: 'user',
    label: 'Sobre',
    icon: 'barChart',
    position: 'top',
    shortcutHint: 'Ctrl+3',
  });
  registry.registerActivityItem({
    id: 'settings',
    label: 'Configurações',
    icon: 'settings',
    position: 'bottom',
    shortcutHint: 'Ctrl+,',
  });
}

export function initActivityBar(): void {
  registerDefaultActivityItems();

  const nav = document.getElementById('activity-bar');
  if (!nav) return;

  const switchToVault = async (targetPath: string) => {
    if (!targetPath || targetPath === store.config.vaultPath) return;
    store.config = await window.synapse.config.update({ vaultPath: targetPath });
    store.expandedFolders.clear();
    store.selectFolder(targetPath);
    await refreshVaultSnapshot();
    store.userSession = await window.synapse.user.getState();
    bus.emit('user:changed', store.userSession);
    bus.emit('config:updated', store.config);
    bus.emit('graph:data-changed', undefined);
    const name = targetPath.split(/[/\\]/).pop() || targetPath;
    showToast(`Cofre alterado para "${name}".`, 'success');
  };

  const render = () => {
    nav.innerHTML = '';

    const topGroup = document.createElement('div');
    topGroup.className = 'activity-group';

    const bottomGroup = document.createElement('div');
    bottomGroup.className = 'activity-group';

    for (const item of registry.getActivityItems('top')) {
      topGroup.appendChild(createActivityButton(item));
    }

    // Botão para trocar de cofre logo acima de Configurações
    const vaultBtn = document.createElement('button');
    vaultBtn.type = 'button';
    vaultBtn.className = 'activity-item';
    vaultBtn.title = 'Trocar de Cofre';
    vaultBtn.setAttribute('aria-label', 'Trocar de Cofre');
    vaultBtn.innerHTML = iconSvg('folder');
    vaultBtn.addEventListener('click', () => {
      const rect = vaultBtn.getBoundingClientRect();
      const vaults = store.config.recentVaults ?? [];
      const items: ContextMenuItem[] = vaults.map((vPath) => {
        const isCurrent = vPath === store.config.vaultPath;
        const labelName = vPath.split(/[/\\]/).pop() || vPath;
        const submenu: ContextMenuItem[] = [
          {
            label: isCurrent ? 'Abrir cofre (já aberto)' : 'Abrir cofre',
            icon: 'folder',
            disabled: isCurrent,
            onSelect: () => {
              void switchToVault(vPath);
            },
          },
          {
            label: 'Abrir terminal neste cofre',
            icon: 'terminal',
            onSelect: () => {
              store.setSection('panel');
              store.openTerminalTab(vPath);
            },
          },
          {
            label: isCurrent ? 'Abrir grafo do cofre' : 'Abrir cofre no Grafo',
            icon: 'graph',
            onSelect: async () => {
              if (!isCurrent) {
                await switchToVault(vPath);
              }
              store.setSection('panel');
              store.openGraphTab();
            },
          },
          {
            label: 'Copiar caminho no PC',
            icon: 'copy',
            onSelect: async () => {
              try {
                await navigator.clipboard.writeText(vPath);
                showToast('Caminho do cofre copiado.', 'success');
              } catch {
                showToast(vPath, 'info');
              }
            },
          },
          { type: 'separator' },
          ...(isCurrent
            ? [
                {
                  label: 'Sair do cofre',
                  icon: 'logOut' as const,
                  onSelect: () => {
                    void window.synapse.vaultLauncher.openWindow({
                      clearActive: true,
                    });
                  },
                },
              ]
            : []),
          {
            label: 'Remover da lista',
            icon: 'trash',
            danger: true,
            onSelect: async () => {
              const confirmed = await confirmModal({
                title: `Remover "${labelName}" da lista?`,
                message:
                  'O cofre sairá da lista de cofres recentes do Synapse, mas seus arquivos no PC permanecerão intactos.',
                confirmText: 'Remover da lista',
                danger: true,
              });
              if (!confirmed) return;

              const nextRecent = (store.config.recentVaults ?? []).filter(
                (p) => p !== vPath
              );
              if (isCurrent) {
                if (nextRecent.length > 0) {
                  store.config = await window.synapse.config.update({
                    recentVaults: nextRecent,
                    vaultPath: nextRecent[0],
                  });
                  await switchToVault(nextRecent[0]);
                } else {
                  await window.synapse.vaultLauncher.openWindow({
                    clearActive: true,
                    removeVaultPath: vPath,
                  });
                }
              } else {
                store.config = await window.synapse.config.update({
                  recentVaults: nextRecent,
                });
                bus.emit('config:updated', store.config);
                showToast(`"${labelName}" removido da lista.`, 'info');
              }
            },
          },
        ];

        return {
          label: isCurrent ? `${labelName} (ativo)` : labelName,
          icon: isCurrent ? 'check' : 'folder',
          submenu,
        };
      });
      if (items.length > 0) {
        items.push({ type: 'separator' });
      }
      items.push({
        label: 'Abrir outra pasta como cofre...',
        icon: 'folderPlus',
        onSelect: async () => {
          const picked = await window.synapse.config.pickDirectory(
            'Selecionar Diretório do Cofre',
            store.config.vaultPath
          );
          if (picked) {
            await switchToVault(picked);
          }
        },
      });
      items.push({
        label: 'Criar novo cofre / Tela inicial...',
        icon: 'sparkles',
        onSelect: () => {
          void window.synapse.vaultLauncher.openWindow({ clearActive: false });
        },
      });
      openContextMenu({
        x: Math.round(rect.right + 8),
        y: Math.round(rect.top),
        placement: 'below-cursor',
        header: 'Cofres',
        items,
      });
    });
    bottomGroup.appendChild(vaultBtn);

    for (const item of registry.getActivityItems('bottom')) {
      bottomGroup.appendChild(createActivityButton(item));
    }

    nav.appendChild(topGroup);
    nav.appendChild(bottomGroup);
  };

  const createActivityButton = (item: ReturnType<typeof registry.getActivityItems>[number]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const active = store.activeSection === item.id;
    btn.className = `activity-item ${active ? 'is-active' : ''}`.trim();
    btn.title = item.shortcutHint
      ? `${item.label} (${item.shortcutHint})`
      : item.label;
    btn.setAttribute('aria-label', item.label);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
    btn.innerHTML = item.iconSvg || iconSvg(item.icon ?? 'panel');
    btn.addEventListener('click', () => {
      if (item.onClick) {
        item.onClick();
      } else {
        store.setSection(item.id);
      }
    });
    return btn;
  };

  bus.on('activity-bar:updated', render);

  bus.on('section:changed', (section) => {
    render();
    const sections = document.querySelectorAll<HTMLElement>('.shell-body > .app-section');
    sections.forEach((sec) => {
      sec.hidden = sec.id !== `section-${section}`;
    });
  });

  render();
}
