import type { VaultEntry } from '../../../shared/types';
import { bus } from '../../core/event-bus';
import {
  extractExternalFilePaths,
  isExternalFileDrag,
} from '../../core/external-drop';
import { store } from '../../core/store';
import { openContextMenu, type ContextMenuItem } from '../../ui/context-menu';
import { iconSvg } from '../../ui/icons';
import { confirmModal, promptModal } from '../../ui/modal';
import { showToast } from '../../ui/toast';

function getParentDir(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx > 0 ? normalized.slice(0, idx) : store.vaultSnapshot.vaultPath;
}

export async function refreshVaultSnapshot(): Promise<void> {
  const snapshot = await window.synapse.vault.getSnapshot();
  store.vaultSnapshot = snapshot;
  if (!store.selectedFolderPath && snapshot.vaultPath) {
    store.selectedFolderPath = snapshot.vaultPath;
  }
  bus.emit('vault:updated', snapshot);
}

export async function handleCreateDocumentFlow(folderPath?: string): Promise<void> {
  if (!store.vaultSnapshot.exists) {
    showToast('Selecione primeiro um diretório de Cofre em Configurações.', 'error');
    store.setSection('settings');
    return;
  }

  const targetDir = folderPath || store.getEffectiveTargetFolder();
  const relLabel =
    targetDir === store.vaultSnapshot.vaultPath
      ? '/ (Raiz do Cofre)'
      : targetDir.slice(store.vaultSnapshot.vaultPath.length);

  const name = await promptModal({
    title: 'Criar Novo Documento',
    label: `Pasta destino: ${relLabel}`,
    placeholder: 'Ex.: Ideias de arquitetura',
    confirmText: 'Criar .md',
  });
  if (!name) return;

  try {
    const created = await window.synapse.vault.createDocument(targetDir, name);
    store.expandedFolders.add(targetDir);
    await refreshVaultSnapshot();
    store.setSection('panel');
    store.openMarkdownTab(created.path);
    showToast(`Documento "${created.name}" criado.`, 'success');
  } catch (err) {
    showToast((err as Error).message, 'error');
  }
}

export async function handleCreateCanvasFlow(folderPath?: string): Promise<void> {
  if (!store.vaultSnapshot.exists) {
    showToast('Selecione primeiro um diretório de Cofre em Configurações.', 'error');
    store.setSection('settings');
    return;
  }

  const targetDir = folderPath || store.getEffectiveTargetFolder();
  const relLabel =
    targetDir === store.vaultSnapshot.vaultPath
      ? '/ (Raiz do Cofre)'
      : targetDir.slice(store.vaultSnapshot.vaultPath.length);

  const name = await promptModal({
    title: 'Criar Novo Canvas',
    label: `Pasta destino: ${relLabel}`,
    placeholder: 'Ex.: Mapa mental do projeto',
    confirmText: 'Criar .canvas',
  });
  if (!name) return;

  try {
    const created = await window.synapse.vault.createCanvas(targetDir, name);
    store.expandedFolders.add(targetDir);
    await refreshVaultSnapshot();
    store.setSection('panel');
    store.openCanvasTab(created.path);
    showToast(`Canvas "${created.name}" criado.`, 'success');
  } catch (err) {
    showToast((err as Error).message, 'error');
  }
}

export async function handleCreateFolderFlow(parentFolder?: string): Promise<void> {
  if (!store.vaultSnapshot.exists) {
    showToast('Selecione primeiro um diretório de Cofre em Configurações.', 'error');
    return;
  }

  const targetDir = parentFolder || store.getEffectiveTargetFolder();
  const name = await promptModal({
    title: 'Criar Nova Pasta',
    label: 'Nome da pasta',
    placeholder: 'Ex.: Estudos',
    confirmText: 'Criar Pasta',
  });
  if (!name) return;

  try {
    const newFolderPath = await window.synapse.vault.createFolder(targetDir, name);
    store.expandedFolders.add(targetDir);
    store.selectFolder(newFolderPath);
    await refreshVaultSnapshot();
    showToast(`Pasta "${name}" criada.`, 'success');
  } catch (err) {
    showToast((err as Error).message, 'error');
  }
}

async function handleRenameFlow(entry: VaultEntry): Promise<void> {
  const defaultVal =
    entry.kind === 'file'
      ? entry.name.replace(/\.(md|canvas|png|jpe?g|webp|gif|svg|bmp)$/i, '')
      : entry.name;
  const nextName = await promptModal({
    title: entry.kind === 'folder' ? 'Renomear Pasta' : 'Renomear Documento',
    label: 'Novo nome',
    defaultValue: defaultVal,
    confirmText: 'Renomear',
  });
  if (!nextName) return;

  try {
    const newPath = await window.synapse.vault.renameEntry(entry.path, nextName);
    store.handlePathRenamed(entry.path, newPath);
    await refreshVaultSnapshot();
    showToast('Renomeado com sucesso.', 'success');
  } catch (err) {
    showToast((err as Error).message, 'error');
  }
}

async function handleDeleteFlow(entry: VaultEntry): Promise<void> {
  const confirmed = await confirmModal({
    title: entry.kind === 'folder' ? 'Excluir Pasta' : 'Deletar Documento',
    message:
      entry.kind === 'folder'
        ? `Tem certeza que deseja excluir a pasta "${entry.name}" e todo o seu conteúdo?`
        : `Tem certeza que deseja deletar o documento "${entry.name}"?`,
    confirmText: entry.kind === 'folder' ? 'Excluir Pasta' : 'Deletar',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await window.synapse.vault.deleteEntry(entry.path);
    store.handlePathDeleted(entry.path);
    await refreshVaultSnapshot();
    showToast(`"${entry.name}" removido.`, 'info');
  } catch (err) {
    showToast((err as Error).message, 'error');
  }
}

async function handlePasteFlow(targetFolder: string): Promise<void> {
  if (!store.clipboard) return;
  try {
    const pastedPath = await window.synapse.vault.pasteEntry(
      store.clipboard.sourcePath,
      targetFolder
    );
    store.expandedFolders.add(targetFolder);
    await refreshVaultSnapshot();
    if (store.clipboard.kind === 'file') {
      store.openMarkdownTab(pastedPath);
    }
    showToast(`"${store.clipboard.name}" colado com sucesso.`, 'success');
  } catch (err) {
    showToast((err as Error).message, 'error');
  }
}

function buildPasteItem(targetFolder: string): ContextMenuItem {
  const clip = store.clipboard;
  return {
    label: clip ? `Colar "${clip.name}"` : 'Colar',
    icon: 'paste',
    disabled: !clip,
    onSelect: () => handlePasteFlow(targetFolder),
  };
}

function openFolderContextMenu(ev: MouseEvent, folder: VaultEntry): void {
  ev.preventDefault();
  ev.stopPropagation();
  store.selectFolder(folder.path);

  openContextMenu({
    x: ev.clientX,
    y: ev.clientY,
    header: folder.name,
    items: [
      {
        label: 'Criar documento',
        icon: 'filePlus',
        onSelect: () => handleCreateDocumentFlow(folder.path),
      },
      {
        label: 'Criar canvas',
        icon: 'canvas',
        onSelect: () => handleCreateCanvasFlow(folder.path),
      },
      {
        label: 'Criar pasta',
        icon: 'folderPlus',
        onSelect: () => handleCreateFolderFlow(folder.path),
      },
      {
        label: 'Renomear',
        icon: 'edit',
        onSelect: () => handleRenameFlow(folder),
      },
      {
        label: 'Copiar pasta',
        icon: 'copy',
        onSelect: () => {
          store.clipboard = {
            sourcePath: folder.path,
            name: folder.name,
            kind: 'folder',
            copiedAt: Date.now(),
          };
          showToast(`Pasta "${folder.name}" copiada.`);
        },
      },
      {
        label: 'Excluir pasta',
        icon: 'trash',
        danger: true,
        onSelect: () => handleDeleteFlow(folder),
      },
      { type: 'separator' },
      buildPasteItem(folder.path),
    ],
  });
}

function openDocumentContextMenu(ev: MouseEvent, doc: VaultEntry): void {
  ev.preventDefault();
  ev.stopPropagation();
  const parentFolder = getParentDir(doc.path);

  openContextMenu({
    x: ev.clientX,
    y: ev.clientY,
    header: doc.name,
    items: [
      {
        label: 'Renomear',
        icon: 'edit',
        onSelect: () => handleRenameFlow(doc),
      },
      {
        label: 'Copiar',
        icon: 'copy',
        onSelect: () => {
          store.clipboard = {
            sourcePath: doc.path,
            name: doc.name,
            kind: 'file',
            copiedAt: Date.now(),
          };
          showToast(`Documento "${doc.name}" copiado.`);
        },
      },
      {
        label: 'Deletar',
        icon: 'trash',
        danger: true,
        onSelect: () => handleDeleteFlow(doc),
      },
      { type: 'separator' },
      buildPasteItem(parentFolder),
    ],
  });
}

function openBackgroundContextMenu(ev: MouseEvent): void {
  ev.preventDefault();
  const targetFolder = store.getEffectiveTargetFolder();

  openContextMenu({
    x: ev.clientX,
    y: ev.clientY,
    header: store.vaultSnapshot.vaultName,
    items: [
      {
        label: 'Criar documento',
        icon: 'filePlus',
        onSelect: () => handleCreateDocumentFlow(targetFolder),
      },
      {
        label: 'Criar canvas',
        icon: 'canvas',
        onSelect: () => handleCreateCanvasFlow(targetFolder),
      },
      {
        label: 'Criar pasta',
        icon: 'folderPlus',
        onSelect: () => handleCreateFolderFlow(targetFolder),
      },
      { type: 'separator' },
      buildPasteItem(targetFolder),
    ],
  });
}

export function initSidebarPanel(): void {
  const sidebarEl = document.getElementById('vault-sidebar')!;
  const resizerEl = document.getElementById('vault-sidebar-resizer')!;
  const reopenBtn = document.getElementById('btn-reopen-sidebar')!;
  const workspaceMain = document.getElementById('workspace-main')!;

  reopenBtn.innerHTML = iconSvg('panelOpen');

  const applyCollapseState = (collapsed: boolean) => {
    sidebarEl.classList.toggle('is-collapsed', collapsed);
    resizerEl.classList.toggle('is-collapsed', collapsed);
    reopenBtn.classList.toggle('is-hidden', !collapsed);
    workspaceMain.classList.toggle('sidebar-is-collapsed', collapsed);
  };

  const toggleSidebar = async (forceValue?: boolean) => {
    const next = forceValue ?? !store.config.sidebarCollapsed;
    store.config = await window.synapse.config.update({ sidebarCollapsed: next });
    applyCollapseState(next);
  };

  reopenBtn.addEventListener('click', () => {
    void toggleSidebar(false);
  });

  // Redimensionamento com o mouse segurando a lateral direita
  sidebarEl.style.width = `${store.config.sidebarWidth}px`;
  applyCollapseState(store.config.sidebarCollapsed);

  let isDragging = false;
  resizerEl.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    isDragging = true;
    resizerEl.classList.add('is-dragging');
    document.body.style.cursor = 'col-resize';

    const onMove = (moveEv: MouseEvent) => {
      if (!isDragging) return;
      const activityWidth = 48;
      const nextWidth = Math.max(
        180,
        Math.min(540, moveEv.clientX - activityWidth)
      );
      sidebarEl.style.width = `${nextWidth}px`;
    };

    const onUp = async () => {
      isDragging = false;
      resizerEl.classList.remove('is-dragging');
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const finalWidth = Math.round(sidebarEl.getBoundingClientRect().width);
      if (finalWidth >= 180) {
        store.config = await window.synapse.config.update({
          sidebarWidth: finalWidth,
        });
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  const renderTree = () => {
    const snap = store.vaultSnapshot;
    const activeDocPath = store.getActiveMarkdownPath();

    sidebarEl.innerHTML = '';

    // Topo: Nome do Vault + acoes rapidas + botao no canto superior direito para fechar
    const header = document.createElement('div');
    header.className = 'sidebar-header';

    const title = document.createElement('div');
    title.className = 'sidebar-vault-title';
    title.title = snap.vaultPath || 'Nenhum cofre selecionado';
    title.textContent = snap.vaultName || 'Cofre';
    title.style.cursor = 'pointer';
    title.addEventListener('click', () => {
      if (snap.vaultPath) store.selectFolder(snap.vaultPath);
    });

    const actions = document.createElement('div');
    actions.className = 'sidebar-header-actions';

    const btnNewDoc = document.createElement('button');
    btnNewDoc.type = 'button';
    btnNewDoc.className = 'icon-btn';
    btnNewDoc.title = 'Novo documento na pasta selecionada';
    btnNewDoc.setAttribute('aria-label', 'Novo documento');
    btnNewDoc.innerHTML = iconSvg('filePlus');
    btnNewDoc.addEventListener('click', () => {
      void handleCreateDocumentFlow();
    });

    const btnNewFolder = document.createElement('button');
    btnNewFolder.type = 'button';
    btnNewFolder.className = 'icon-btn';
    btnNewFolder.title = 'Nova pasta';
    btnNewFolder.setAttribute('aria-label', 'Nova pasta');
    btnNewFolder.innerHTML = iconSvg('folderPlus');
    btnNewFolder.addEventListener('click', () => {
      void handleCreateFolderFlow();
    });

    const btnCloseSidebar = document.createElement('button');
    btnCloseSidebar.type = 'button';
    btnCloseSidebar.className = 'icon-btn';
    btnCloseSidebar.title = 'Fechar navegador de arquivos (Ctrl+B)';
    btnCloseSidebar.setAttribute('aria-label', 'Fechar navegador de arquivos');
    btnCloseSidebar.innerHTML = iconSvg('panelClose');
    btnCloseSidebar.addEventListener('click', () => {
      void toggleSidebar(true);
    });

    actions.append(btnNewDoc, btnNewFolder, btnCloseSidebar);
    header.append(title, actions);
    sidebarEl.appendChild(header);

    // Indicador discreto da pasta selecionada atualmente
    if (snap.exists) {
      const selBar = document.createElement('div');
      selBar.className = 'sidebar-selected-hint';
      const relSelected =
        !store.selectedFolderPath || store.selectedFolderPath === snap.vaultPath
          ? '/'
          : store.selectedFolderPath.slice(snap.vaultPath.length);
      selBar.innerHTML = `
        <span>Pasta ativa:</span>
        <span class="sidebar-selected-path" title="${store.selectedFolderPath || snap.vaultPath}">${relSelected}</span>
      `;
      sidebarEl.appendChild(selBar);
    }

    const treeContainer = document.createElement('div');
    treeContainer.className = 'vault-tree';
    treeContainer.addEventListener('contextmenu', (ev) => {
      if (ev.target === treeContainer) {
        openBackgroundContextMenu(ev);
      }
    });

    if (!snap.exists) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.innerHTML = `
        <p style="margin:0;">Diretório do cofre não encontrado.</p>
        <button type="button" class="btn btn-primary btn-pick-vault">Escolher Diretório do Cofre</button>
      `;
      empty.querySelector('.btn-pick-vault')?.addEventListener('click', async () => {
        const picked = await window.synapse.config.pickDirectory(
          'Selecionar Diretório do Cofre',
          store.config.vaultPath
        );
        if (picked) {
          store.config = await window.synapse.config.update({ vaultPath: picked });
          store.selectFolder(picked);
          await refreshVaultSnapshot();
          bus.emit('config:updated', store.config);
        }
      });
      treeContainer.appendChild(empty);
    } else if (snap.tree.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.innerHTML = `
        <p style="margin:0;">Cofre vazio. Crie sua primeira nota ou pasta.</p>
      `;
      treeContainer.appendChild(empty);
    } else {
      const renderEntries = (entries: VaultEntry[], host: HTMLElement) => {
        for (const entry of entries) {
          if (entry.kind === 'folder') {
            const isExpanded = store.expandedFolders.has(entry.path);
            const isSelected = store.selectedFolderPath === entry.path;

            const row = document.createElement('div');
            row.className = `tree-node-row ${
              isSelected ? 'is-selected-folder' : ''
            }`.trim();
            row.dataset.folderPath = entry.path;
            row.innerHTML = `
              <span class="tree-chevron ${isExpanded ? 'is-open' : ''}">${iconSvg('chevronRight')}</span>
              <span class="tree-icon">${iconSvg('folder')}</span>
              <span class="tree-label"></span>
            `;
            row.querySelector('.tree-label')!.textContent = entry.name;

            row.addEventListener('click', (ev) => {
              ev.stopPropagation();
              store.selectFolder(entry.path);
              if (store.expandedFolders.has(entry.path)) {
                store.expandedFolders.delete(entry.path);
              } else {
                store.expandedFolders.add(entry.path);
              }
              renderTree();
            });

            row.addEventListener('contextmenu', (ev) =>
              openFolderContextMenu(ev, entry)
            );

            host.appendChild(row);

            if (isExpanded && entry.children && entry.children.length > 0) {
              const childrenBox = document.createElement('div');
              childrenBox.className = 'tree-children';
              renderEntries(entry.children, childrenBox);
              host.appendChild(childrenBox);
            }
          } else {
            const isCanvas = /\.canvas$/i.test(entry.name);
            const isImage = /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(entry.name);
            const isSqlite =
              entry.name === 'Data' || /\.(sqlite|sqlite3|db)$/i.test(entry.name);
            const isActive = activeDocPath === entry.path;
            const row = document.createElement('div');
            row.className = `tree-node-row ${
              isActive ? 'is-active-file' : ''
            }`.trim();
            row.draggable = true;
            row.innerHTML = `
              <span class="tree-chevron" style="visibility:hidden;"></span>
              <span class="tree-icon">${iconSvg(isCanvas ? 'canvas' : isImage ? 'image' : isSqlite ? 'database' : 'fileText')}</span>
              <span class="tree-label"></span>
            `;
            row.querySelector('.tree-label')!.textContent =
              isCanvas || isImage || isSqlite
                ? entry.name
                : entry.name.replace(/\.md$/i, '');

            row.addEventListener('dragstart', (ev) => {
              ev.dataTransfer?.setData(
                'application/x-synapse-file',
                JSON.stringify({ path: entry.path, name: entry.name })
              );
              ev.dataTransfer?.setData('text/plain', entry.path);
            });

            row.addEventListener('click', (ev) => {
              ev.stopPropagation();
              if (isCanvas) {
                store.openCanvasTab(entry.path);
              } else if (isImage) {
                store.openImageTab(entry.path);
              } else if (isSqlite) {
                store.openSqliteTab(entry.path);
              } else {
                store.openMarkdownTab(entry.path);
              }
            });

            row.addEventListener('contextmenu', (ev) =>
              openDocumentContextMenu(ev, entry)
            );

            host.appendChild(row);
          }
        }
      };

      renderEntries(snap.tree, treeContainer);
    }

    sidebarEl.appendChild(treeContainer);
  };

  bus.on('vault:updated', renderTree);
  bus.on('vault:folder-selected', renderTree);
  bus.on('workspace:changed', renderTree);
  bus.on('command:new-document', ({ folderPath }) => {
    void handleCreateDocumentFlow(folderPath);
  });
  bus.on('command:new-folder', ({ folderPath }) => {
    void handleCreateFolderFlow(folderPath);
  });

  bus.on('command:toggle-sidebar', () => {
    if (store.activeSection === 'panel') {
      void toggleSidebar();
    }
  });

  // Arrastar arquivos/pastas externos do PC para a barra lateral -> copia para o Cofre
  let hoveredDropFolder: HTMLElement | null = null;
  const clearExternalDropUi = () => {
    sidebarEl.classList.remove('is-external-drop-target');
    if (hoveredDropFolder) {
      hoveredDropFolder.classList.remove('is-external-drop-folder');
      hoveredDropFolder = null;
    }
  };

  sidebarEl.addEventListener('dragover', (ev) => {
    if (!isExternalFileDrag(ev.dataTransfer) || !store.vaultSnapshot.exists) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
    sidebarEl.classList.add('is-external-drop-target');

    const folderRow = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-folder-path]'
    );
    if (hoveredDropFolder && hoveredDropFolder !== folderRow) {
      hoveredDropFolder.classList.remove('is-external-drop-folder');
    }
    hoveredDropFolder = folderRow ?? null;
    hoveredDropFolder?.classList.add('is-external-drop-folder');
  });

  sidebarEl.addEventListener('dragleave', (ev) => {
    const related = ev.relatedTarget as Node | null;
    if (!related || !sidebarEl.contains(related)) {
      clearExternalDropUi();
    }
  });

  sidebarEl.addEventListener('drop', async (ev) => {
    if (!isExternalFileDrag(ev.dataTransfer)) return;
    ev.preventDefault();
    ev.stopPropagation();

    const folderRow = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-folder-path]'
    );
    const targetFolder =
      folderRow?.dataset.folderPath || store.getEffectiveTargetFolder();
    clearExternalDropUi();

    if (!targetFolder) {
      showToast('Abra um cofre antes de importar arquivos.', 'error');
      return;
    }

    const paths = extractExternalFilePaths(ev.dataTransfer);
    if (paths.length === 0) return;

    let copiedCount = 0;
    for (const srcPath of paths) {
      try {
        await window.synapse.vault.pasteEntry(srcPath, targetFolder);
        copiedCount += 1;
      } catch (err) {
        showToast(`Falha ao copiar "${srcPath}": ${(err as Error).message}`, 'error');
      }
    }

    if (copiedCount > 0) {
      store.expandedFolders.add(targetFolder);
      await refreshVaultSnapshot();
      bus.emit('graph:data-changed', undefined);
      showToast(
        copiedCount === 1
          ? 'Arquivo copiado para o cofre!'
          : `${copiedCount} itens copiados para o cofre!`,
        'success'
      );
    }
  });

  renderTree();
}
