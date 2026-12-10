import type { ProjectSummary, SmartChatMessage } from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { nextUid, store } from '../../core/store';
import { openContextMenu } from '../../ui/context-menu';
import { iconSvg } from '../../ui/icons';
import { confirmModal } from '../../ui/modal';
import { showToast } from '../../ui/toast';
import { MarkdownEditorView } from '../editor/markdown-editor-view';
import { renderRichMarkdownHtml } from '../editor/markdown-utils';
import { refreshVaultSnapshot } from '../sidebar-panel/sidebar-panel';

type CentralMode =
  | { kind: 'hub' }
  | { kind: 'create-basic' }
  | { kind: 'create-smart-setup' }
  | {
      kind: 'smart-chat';
      project: ProjectSummary;
      targetAi: string;
      model: string;
      messages: SmartChatMessage[];
      busy: boolean;
      cliAvailable: boolean;
    }
  | {
      kind: 'view-doc';
      project: ProjectSummary;
      activeFile: 'vaultProj' | 'plan';
    };

export function initProjectsView(): void {
  const sectionEl = document.getElementById('section-projects');
  if (!sectionEl) return;

  let projects: ProjectSummary[] = [];
  let selectedProjectName: string | null = null;
  let centralMode: CentralMode = { kind: 'hub' };
  let activeEditor: MarkdownEditorView | null = null;

  const disposeEditor = () => {
    if (activeEditor) {
      activeEditor.dispose();
      activeEditor = null;
    }
  };

  const loadProjects = async () => {
    projects = await window.synapse.projects.list();
    render();
  };

  const handleImportProject = async () => {
    const res = await window.synapse.projects.import();
    if (res.canceled) return;
    if (!res.ok || !res.project) {
      showToast(res.error || 'Falha ao importar projeto.', 'error');
      return;
    }
    projects = res.projects;
    selectedProjectName = res.project.name;
    centralMode = {
      kind: 'view-doc',
      project: res.project,
      activeFile: 'vaultProj',
    };
    await refreshVaultSnapshot();
    showToast(`Projeto "${res.project.name}" importado com sucesso.`, 'success');
    render();
  };

  const handleChangeProjectsFolder = async () => {
    const picked = await window.synapse.config.pickDirectory(
      'Selecionar Pasta de Projetos no PC',
      store.config.projectsPcPath
    );
    if (!picked) return;
    store.config = await window.synapse.config.update({ projectsPcPath: picked });
    bus.emit('config:updated', store.config);
    showToast(`Pasta de projetos alterada para "${picked}".`, 'success');
    await loadProjects();
  };

  const handleDisconnectProject = async (proj: ProjectSummary) => {
    const ok = await confirmModal({
      title: `Desconectar "${proj.name}"?`,
      message: `O projeto sairá da lista do Synapse, mas todos os arquivos e diretórios em "${proj.pcPath}" continuarão intactos no seu PC.`,
      confirmText: 'Desconectar projeto',
    });
    if (!ok) return;
    projects = await window.synapse.projects.disconnect(proj.pcPath);
    if (selectedProjectName === proj.name) {
      selectedProjectName = null;
      centralMode = { kind: 'hub' };
    }
    showToast(`Projeto "${proj.name}" desconectado da lista.`, 'info');
    render();
  };

  const handleDeleteProject = async (proj: ProjectSummary) => {
    const ok = await confirmModal({
      title: `Deletar "${proj.name}" permanentemente?`,
      message: `ATENÇÃO: Isso apagará permanentemente a pasta "${proj.pcPath}" e todos os arquivos dentro dela (além da pasta correspondente no cofre). Esta ação não pode ser desfeita.`,
      confirmText: 'Deletar arquivos e pasta',
      danger: true,
    });
    if (!ok) return;
    try {
      projects = await window.synapse.projects.delete(
        proj.pcPath,
        proj.vaultFolderPath
      );
      if (selectedProjectName === proj.name) {
        selectedProjectName = null;
        centralMode = { kind: 'hub' };
      }
      await refreshVaultSnapshot();
      showToast(`Projeto "${proj.name}" excluído do PC e do cofre.`, 'success');
      render();
    } catch (err) {
      showToast(`Erro ao deletar projeto: ${(err as Error).message}`, 'error');
    }
  };

  const render = () => {
    disposeEditor();
    sectionEl.innerHTML = '';

    const layout = document.createElement('div');
    layout.className = 'projects-layout';

    // Submenu 1: PROJETOS (lateral esquerda)
    const sidebar = document.createElement('aside');
    sidebar.className = 'projects-sidebar';
    sidebar.setAttribute('aria-label', 'Lista de Projetos');

    const sbHeader = document.createElement('div');
    sbHeader.className = 'sidebar-header';
    sbHeader.innerHTML = `
      <span class="sidebar-vault-title">Projetos</span>
      <div class="sidebar-header-actions">
        <button type="button" class="icon-btn btn-proj-import" title="Importar projeto existente..." aria-label="Importar projeto">${iconSvg('folderPlus')}</button>
        <button type="button" class="icon-btn btn-proj-refresh" title="Atualizar lista de projetos" aria-label="Atualizar projetos">${iconSvg('refresh')}</button>
        <button type="button" class="icon-btn btn-proj-new" title="Novo projeto" aria-label="Novo projeto">${iconSvg('plus')}</button>
      </div>
    `;

    sbHeader.querySelector('.btn-proj-import')?.addEventListener('click', () => {
      void handleImportProject();
    });
    sbHeader.querySelector('.btn-proj-refresh')?.addEventListener('click', () => {
      void loadProjects();
    });
    sbHeader.querySelector('.btn-proj-new')?.addEventListener('click', () => {
      selectedProjectName = null;
      centralMode = { kind: 'hub' };
      render();
    });

    const folderBar = document.createElement('div');
    folderBar.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 10px;border-bottom:1px solid var(--color-border-subtle);background:var(--color-bg-base);font-size:11px;';
    const folderPathText = store.config.projectsPcPath || 'Pasta não definida';
    folderBar.innerHTML = `
      <span title="${folderPathText}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--color-text-muted);flex:1;">${folderPathText}</span>
      <button type="button" class="btn btn-proj-change-dir" style="min-height:22px;padding:2px 8px;font-size:11px;">Alterar pasta</button>
    `;
    folderBar.querySelector('.btn-proj-change-dir')?.addEventListener('click', () => {
      void handleChangeProjectsFolder();
    });

    const listEl = document.createElement('div');
    listEl.className = 'projects-list';

    if (projects.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sidebar-empty';
      empty.innerHTML =
        '<p style="margin:0;">Nenhum projeto listado ainda.<br/>Use o menu Central para criar um.</p>';
      listEl.appendChild(empty);
    } else {
      for (const proj of projects) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `project-list-card ${
          selectedProjectName === proj.name ? 'is-active' : ''
        }`.trim();

        const nameRow = document.createElement('div');
        nameRow.className = 'project-list-name';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = proj.name;
        nameRow.appendChild(nameSpan);

        if (proj.hasPlan) {
          const badge = document.createElement('span');
          badge.className = 'project-plan-tag';
          badge.textContent = 'Plan.md';
          nameRow.appendChild(badge);
        }

        const summaryEl = document.createElement('div');
        summaryEl.className = 'project-list-summary';
        summaryEl.textContent = proj.summary;

        card.append(nameRow, summaryEl);
        card.addEventListener('click', () => {
          selectedProjectName = proj.name;
          centralMode = {
            kind: 'view-doc',
            project: proj,
            activeFile: 'vaultProj',
          };
          render();
        });
        card.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          openContextMenu({
            x: ev.clientX,
            y: ev.clientY,
            header: proj.name,
            items: [
              {
                label: 'Desconectar projeto (manter no PC)',
                icon: 'logOut',
                onSelect: () => {
                  void handleDisconnectProject(proj);
                },
              },
              {
                label: 'Deletar projeto (apagar arquivos)',
                icon: 'trash',
                danger: true,
                onSelect: () => {
                  void handleDeleteProject(proj);
                },
              },
            ],
          });
        });
        listEl.appendChild(card);
      }
    }

    sidebar.append(sbHeader, folderBar, listEl);

    // Submenu 2: CENTRAL
    const central = document.createElement('main');
    central.className = 'projects-central';

    if (centralMode.kind === 'hub') {
      renderCentralHub(central);
    } else if (centralMode.kind === 'create-basic') {
      renderCreateBasicForm(central);
    } else if (centralMode.kind === 'create-smart-setup') {
      renderCreateSmartSetup(central);
    } else if (centralMode.kind === 'smart-chat') {
      renderSmartChat(central, centralMode);
    } else if (centralMode.kind === 'view-doc') {
      renderProjectDocument(central, centralMode.project, centralMode.activeFile);
    }

    layout.append(sidebar, central);
    sectionEl.appendChild(layout);
  };

  const renderCentralHub = (central: HTMLElement) => {
    const hub = document.createElement('div');
    hub.className = 'project-create-hub';
    hub.innerHTML = `
      <div class="empty-workspace-heading">
        <h2 class="empty-workspace-title">Central de Projetos</h2>
        <p class="empty-workspace-subtitle">
          Selecione um projeto na lista à esquerda ou crie um novo projeto sincronizado entre seu Cofre e <code>${store.config.projectsPcPath || 'Não definida'}</code>.
        </p>
        <div style="margin-top:8px;">
          <button type="button" class="btn btn-hub-change-dir" style="min-height:26px;font-size:12px;">Alterar pasta de projetos</button>
        </div>
      </div>
      <div class="project-choice-grid">
        <button type="button" class="project-choice-card" data-choice="create">
          <span class="empty-action-icon">${iconSvg('folderPlus')}</span>
          <h3 class="project-choice-title">Create Project</h3>
          <p class="project-choice-desc">
            Cria a pasta do projeto no Cofre e na sua pasta de projetos do PC, gravando o resumo inicial em <code>VaultProj.md</code> na raiz do projeto.
          </p>
        </button>

        <button type="button" class="project-choice-card" data-choice="smart">
          <span class="empty-action-icon">${iconSvg('sparkles')}</span>
          <h3 class="project-choice-title">Create Smart Project</h3>
          <p class="project-choice-desc">
            Cria as pastas do projeto e abre um chat integrado ao seu <strong>Antigravity CLI</strong> para estruturar e gerar automaticamente <code>VaultProj.md</code> e <code>Plan.md</code>.
          </p>
        </button>

        <button type="button" class="project-choice-card" data-choice="import">
          <span class="empty-action-icon">${iconSvg('folder')}</span>
          <h3 class="project-choice-title">Importar Projeto</h3>
          <p class="project-choice-desc">
            Selecione um diretório já existente no seu computador para listá-lo no Synapse e gerenciar seu <code>VaultProj.md</code>.
          </p>
        </button>
      </div>
    `;

    hub.querySelector('.btn-hub-change-dir')?.addEventListener('click', () => {
      void handleChangeProjectsFolder();
    });
    hub.querySelector('[data-choice="create"]')?.addEventListener('click', () => {
      centralMode = { kind: 'create-basic' };
      render();
    });
    hub.querySelector('[data-choice="smart"]')?.addEventListener('click', () => {
      centralMode = { kind: 'create-smart-setup' };
      render();
    });
    hub.querySelector('[data-choice="import"]')?.addEventListener('click', () => {
      void handleImportProject();
    });

    central.appendChild(hub);
  };

  const renderCreateBasicForm = (central: HTMLElement) => {
    const wrap = document.createElement('div');
    wrap.className = 'project-create-hub';
    wrap.innerHTML = `
      <div class="modal-card" style="width:min(560px, 95%);">
        <div class="modal-header">
          <h2 class="modal-title">Create Project</h2>
          <button type="button" class="icon-btn btn-back" aria-label="Voltar">${iconSvg('close')}</button>
        </div>
        <form class="create-proj-form">
          <div class="modal-body">
            <div>
              <label class="field-label" for="proj-basic-name">Nome do Projeto</label>
              <input id="proj-basic-name" class="text-input" type="text" placeholder="Ex.: AuroraEngine" required autocomplete="off" />
            </div>
            <div>
              <label class="field-label" for="proj-basic-desc">Descrição breve (será salva em VaultProj.md)</label>
              <textarea id="proj-basic-desc" class="text-area" placeholder="Descreva o objetivo, stack e ideias principais do projeto..."></textarea>
            </div>
            <p class="setting-desc" style="margin:0;">
              Pastas criadas: <code>${store.config.projectsPcPath}/&lt;Nome&gt;</code> (com <code>VaultProj.md</code>) e <code>&lt;Cofre&gt;/${store.config.vaultProjectsSubfolder}/&lt;Nome&gt;</code>.
            </p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-back">Voltar</button>
            <button type="submit" class="btn btn-primary">Criar Projeto</button>
          </div>
        </form>
      </div>
    `;

    wrap.querySelectorAll('.btn-back').forEach((b) =>
      b.addEventListener('click', () => {
        centralMode = { kind: 'hub' };
        render();
      })
    );

    const form = wrap.querySelector<HTMLFormElement>('.create-proj-form')!;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = wrap.querySelector<HTMLInputElement>('#proj-basic-name')!.value.trim();
      const description = wrap.querySelector<HTMLTextAreaElement>('#proj-basic-desc')!.value.trim();
      if (!name) return;

      try {
        const created = await window.synapse.projects.create({ name, description });
        await refreshVaultSnapshot();
        projects = await window.synapse.projects.list();
        selectedProjectName = created.name;
        centralMode = {
          kind: 'view-doc',
          project: created,
          activeFile: 'vaultProj',
        };
        render();
        showToast(`Projeto "${created.name}" criado com sucesso!`, 'success');
      } catch (err) {
        showToast((err as Error).message, 'error');
      }
    });

    central.appendChild(wrap);
    requestAnimationFrame(() => {
      wrap.querySelector<HTMLInputElement>('#proj-basic-name')?.focus();
    });
  };

  const renderCreateSmartSetup = (central: HTMLElement) => {
    const wrap = document.createElement('div');
    wrap.className = 'project-create-hub';
    wrap.innerHTML = `
      <div class="modal-card" style="width:min(580px, 95%);">
        <div class="modal-header">
          <h2 class="modal-title">Create Smart Project (Antigravity CLI)</h2>
          <button type="button" class="icon-btn btn-back" aria-label="Voltar">${iconSvg('close')}</button>
        </div>
        <form class="smart-setup-form">
          <div class="modal-body">
            <div>
              <label class="field-label" for="smart-proj-name">Nome do Projeto</label>
              <input id="smart-proj-name" class="text-input" type="text" placeholder="Ex.: NebulaNotes" required autocomplete="off" />
            </div>
            <div>
              <label class="field-label" for="smart-target-ai">IA que executará o Plan.md</label>
              <select id="smart-target-ai" class="select-input">
                <option value="Antigravity CLI">Antigravity CLI</option>
                <option value="Claude Code">Claude Code</option>
                <option value="OpenAI Codex">OpenAI Codex</option>
                <option value="Cursor Agent">Cursor Agent</option>
                <option value="Agente IA Genérico">Qualquer Agente de IA</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="smart-model">Modelo do Antigravity CLI para este chat</label>
              <select id="smart-model" class="select-input">
                <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Recomendado)</option>
                <option value="flash">Flash (rápido)</option>
                <option value="pro">Pro (arquitetura complexa)</option>
                <option value="">Padrão do CLI</option>
              </select>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-back">Voltar</button>
            <button type="submit" class="btn btn-primary">
              ${iconSvg('sparkles')}
              <span>Iniciar Chat com Antigravity CLI</span>
            </button>
          </div>
        </form>
      </div>
    `;

    const targetSelect = wrap.querySelector<HTMLSelectElement>('#smart-target-ai')!;
    targetSelect.value = store.config.defaultTargetAi || 'Antigravity CLI';

    const modelSelect = wrap.querySelector<HTMLSelectElement>('#smart-model')!;
    modelSelect.value = store.config.antigravityDefaultModel || 'gemini-4-hydrogen';

    wrap.querySelectorAll('.btn-back').forEach((b) =>
      b.addEventListener('click', () => {
        centralMode = { kind: 'hub' };
        render();
      })
    );

    wrap.querySelector('.smart-setup-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = wrap.querySelector<HTMLInputElement>('#smart-proj-name')!.value.trim();
      if (!name) return;

      try {
        const [project, cliStatus] = await Promise.all([
          window.synapse.projects.initSmart(name),
          window.synapse.projects.checkCli(),
        ]);
        await refreshVaultSnapshot();
        projects = await window.synapse.projects.list();
        selectedProjectName = project.name;

        centralMode = {
          kind: 'smart-chat',
          project,
          targetAi: targetSelect.value,
          model: modelSelect.value,
          busy: false,
          cliAvailable: cliStatus.available,
          messages: [
            {
              id: nextUid('msg'),
              role: 'system',
              content: cliStatus.available
                ? `Pastas criadas em \`${project.pcPath}\` e no Cofre. Conectado ao Antigravity CLI (\`${cliStatus.binaryPath}\`). Descreva como será o projeto **${project.name}**!`
                : `Pastas criadas em \`${project.pcPath}\` e no Cofre. O executável \`agy\` não foi detectado automaticamente — você ainda pode descrever o projeto aqui e clicar em **Gerar VaultProj.md & Plan.md**, ou apontar o caminho do CLI em Configurações.`,
              timestamp: Date.now(),
            },
          ],
        };
        render();
      } catch (err) {
        showToast((err as Error).message, 'error');
      }
    });

    central.appendChild(wrap);
    requestAnimationFrame(() => {
      wrap.querySelector<HTMLInputElement>('#smart-proj-name')?.focus();
    });
  };

  const formatModelLabel = (modelId: string): string => {
    if (!modelId || modelId === 'gemini-4-hydrogen') return 'Gemini 4 Hydrogen';
    if (modelId === 'flash') return 'Flash';
    if (modelId === 'pro') return 'Pro';
    return modelId;
  };

  const formatTime = (ts: number): string => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const renderSmartChat = (
    central: HTMLElement,
    state: Extract<CentralMode, { kind: 'smart-chat' }>
  ) => {
    const view = document.createElement('div');
    view.className = 'smart-project-view';

    const modelLabel = formatModelLabel(state.model);

    const topbar = document.createElement('div');
    topbar.className = 'smart-project-topbar';
    topbar.innerHTML = `
      <div class="smart-project-identity">
        <span class="smart-project-badge-icon">${iconSvg('sparkles')}</span>
        <div class="smart-project-meta">
          <div class="smart-project-title-row">
            <span class="smart-project-name">${state.project.name}</span>
            <span class="smart-chip is-model">${modelLabel}</span>
            <span class="smart-chip">
              <span class="smart-chip-dot ${state.cliAvailable ? '' : 'is-offline'}"></span>
              ${state.cliAvailable ? 'Antigravity CLI' : 'Modo Estruturado'}
            </span>
            <span class="smart-chip">Alvo: ${state.targetAi}</span>
          </div>
          <span class="setting-desc" title="${state.project.pcPath}">Raiz: <code>${state.project.pcPath}</code></span>
        </div>
      </div>
      <div class="smart-project-controls">
        <button type="button" class="btn btn-open-docs" ${state.busy ? 'disabled' : ''}>Ver VaultProj.md</button>
        <button type="button" class="btn btn-primary btn-generate-docs" ${state.busy ? 'disabled' : ''}>
          ${iconSvg('sparkles')}
          <span>${state.busy ? 'Gerando...' : 'Gerar VaultProj.md & Plan.md'}</span>
        </button>
      </div>
    `;

    topbar.querySelector('.btn-open-docs')?.addEventListener('click', async () => {
      projects = await window.synapse.projects.list();
      const fresh =
        projects.find((p) => p.name === state.project.name) ?? state.project;
      centralMode = {
        kind: 'view-doc',
        project: fresh,
        activeFile: 'vaultProj',
      };
      render();
    });

    const messagesBox = document.createElement('div');
    messagesBox.className = 'smart-chat-messages';

    for (const msg of state.messages) {
      const row = document.createElement('div');
      row.className = `chat-row role-${msg.role}`;

      if (msg.role === 'user') {
        const avatar = document.createElement('div');
        avatar.className = 'chat-avatar is-user';
        avatar.textContent = 'E';
        row.appendChild(avatar);
      } else if (msg.role === 'assistant') {
        const avatar = document.createElement('div');
        avatar.className = 'chat-avatar is-assistant';
        avatar.innerHTML = iconSvg('sparkles');
        row.appendChild(avatar);
      }

      const bubble = document.createElement('div');
      bubble.className = `chat-bubble role-${msg.role}`;

      if (msg.role !== 'system') {
        const header = document.createElement('div');
        header.className = 'chat-bubble-header';

        const author = document.createElement('span');
        author.className = 'chat-bubble-author';
        author.textContent =
          msg.role === 'user' ? 'Elias' : `Antigravity • ${modelLabel}`;

        const timeEl = document.createElement('span');
        timeEl.className = 'chat-bubble-time';
        timeEl.textContent = formatTime(msg.timestamp);

        header.append(author, timeEl);
        bubble.appendChild(header);
      }

      const body = document.createElement('div');
      body.className = 'markdown-rendered-view';
      body.style.fontSize = '13.5px';
      body.innerHTML = renderRichMarkdownHtml(msg.content);

      bubble.appendChild(body);
      row.appendChild(bubble);
      messagesBox.appendChild(row);
    }

    // Indicador animado de digitacao enquanto o modelo responde
    if (state.busy) {
      const typingRow = document.createElement('div');
      typingRow.className = 'chat-row role-assistant';
      typingRow.innerHTML = `
        <div class="chat-avatar is-assistant">${iconSvg('sparkles')}</div>
        <div class="chat-bubble role-assistant">
          <div class="chat-bubble-header">
            <span class="chat-bubble-author">Antigravity • ${modelLabel}</span>
          </div>
          <div class="chat-typing-dots" aria-label="Gerando resposta">
            <span></span><span></span><span></span>
          </div>
        </div>
      `;
      messagesBox.appendChild(typingRow);
    }

    const composer = document.createElement('div');
    composer.className = 'smart-chat-composer';

    const textarea = document.createElement('textarea');
    textarea.placeholder =
      'Descreva as ideias, funcionalidades, telas e stack do projeto...';
    textarea.disabled = state.busy;

    const footer = document.createElement('div');
    footer.className = 'smart-chat-composer-footer';

    const hint = document.createElement('span');
    hint.className = 'smart-chat-hint';
    hint.textContent = 'Enter envia • Shift+Enter quebra linha';

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'btn btn-primary';
    sendBtn.disabled = state.busy;
    sendBtn.innerHTML = `${iconSvg('send')} <span>Enviar</span>`;

    footer.append(hint, sendBtn);
    composer.append(textarea, footer);

    const dispatchTurn = async (generateDocsNow: boolean) => {
      const text = textarea.value.trim();
      if (!generateDocsNow && !text) return;
      if (state.busy) return;

      if (text) {
        state.messages.push({
          id: nextUid('msg'),
          role: 'user',
          content: text,
          timestamp: Date.now(),
        });
      } else if (generateDocsNow) {
        state.messages.push({
          id: nextUid('msg'),
          role: 'user',
          content: 'Pode gerar agora os arquivos finais VaultProj.md e Plan.md.',
          timestamp: Date.now(),
        });
      }

      state.busy = true;
      render();

      const res = await window.synapse.projects.smartChatTurn({
        projectName: state.project.name,
        pcPath: state.project.pcPath,
        vaultFolderPath: state.project.vaultFolderPath,
        targetAi: state.targetAi,
        model: state.model,
        history: state.messages.slice(0, -1),
        userMessage: text,
        generateDocsNow,
      });

      state.busy = false;
      state.cliAvailable = res.cliAvailable;
      state.messages.push({
        id: nextUid('msg'),
        role: 'assistant',
        content: res.reply,
        timestamp: Date.now(),
      });

      if (res.generatedVaultProj || res.generatedPlan) {
        projects = await window.synapse.projects.list();
        const updatedProj = projects.find((p) => p.name === state.project.name);
        if (updatedProj) state.project = updatedProj;
        showToast(
          'VaultProj.md e Plan.md gerados na raiz do projeto!',
          'success'
        );
      }

      render();
    };

    sendBtn.addEventListener('click', () => {
      void dispatchTurn(false);
    });

    topbar.querySelector('.btn-generate-docs')?.addEventListener('click', () => {
      void dispatchTurn(true);
    });

    textarea.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        void dispatchTurn(false);
      }
    });

    view.append(topbar, messagesBox);

    // Sugestoes rapidas quando a conversa acabou de comecar
    if (state.messages.length <= 1 && !state.busy) {
      const suggestions = document.createElement('div');
      suggestions.className = 'smart-chat-suggestions';
      const prompts = [
        'Definir stack tecnológica e arquitetura modular',
        'Listar principais telas, menus e fluxos do usuário',
        'Estruturar etapas do MVP para implementação',
      ];
      for (const p of prompts) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'smart-suggestion-chip';
        chip.textContent = p;
        chip.addEventListener('click', () => {
          textarea.value = p;
          textarea.focus();
        });
        suggestions.appendChild(chip);
      }
      view.appendChild(suggestions);
    }

    view.appendChild(composer);
    central.appendChild(view);

    requestAnimationFrame(() => {
      messagesBox.scrollTop = messagesBox.scrollHeight;
      if (!state.busy) textarea.focus();
    });
  };

  const renderProjectDocument = (
    central: HTMLElement,
    project: ProjectSummary,
    activeFile: 'vaultProj' | 'plan'
  ) => {
    const header = document.createElement('div');
    header.className = 'projects-central-header';

    const tabs = document.createElement('div');
    tabs.className = 'project-doc-tabs';

    const btnVaultProj = document.createElement('button');
    btnVaultProj.type = 'button';
    btnVaultProj.className = `btn ${activeFile === 'vaultProj' ? 'btn-primary' : ''}`.trim();
    btnVaultProj.style.minHeight = '27px';
    btnVaultProj.textContent = 'VaultProj.md';
    btnVaultProj.addEventListener('click', () => {
      centralMode = { kind: 'view-doc', project, activeFile: 'vaultProj' };
      render();
    });
    tabs.appendChild(btnVaultProj);

    if (project.hasPlan) {
      const btnPlan = document.createElement('button');
      btnPlan.type = 'button';
      btnPlan.className = `btn ${activeFile === 'plan' ? 'btn-primary' : ''}`.trim();
      btnPlan.style.minHeight = '27px';
      btnPlan.textContent = 'Plan.md';
      btnPlan.addEventListener('click', () => {
        centralMode = { kind: 'view-doc', project, activeFile: 'plan' };
        render();
      });
      tabs.appendChild(btnPlan);
    }

    const rightActions = document.createElement('div');
    rightActions.className = 'project-doc-tabs';

    const btnSmartChat = document.createElement('button');
    btnSmartChat.type = 'button';
    btnSmartChat.className = 'btn';
    btnSmartChat.style.minHeight = '27px';
    btnSmartChat.innerHTML = `${iconSvg('sparkles')} <span>Smart Chat (Antigravity)</span>`;
    btnSmartChat.addEventListener('click', async () => {
      const cli = await window.synapse.projects.checkCli();
      centralMode = {
        kind: 'smart-chat',
        project,
        targetAi: store.config.defaultTargetAi || 'Antigravity CLI',
        model: store.config.antigravityDefaultModel || 'gemini-4-hydrogen',
        busy: false,
        cliAvailable: cli.available,
        messages: [
          {
            id: nextUid('msg'),
            role: 'system',
            content: `Sessão Smart Project aberta para **${project.name}**. Converse para refinar ou regenerar \`VaultProj.md\` e \`Plan.md\`.`,
            timestamp: Date.now(),
          },
        ],
      };
      render();
    });

    const btnBackHub = document.createElement('button');
    btnBackHub.type = 'button';
    btnBackHub.className = 'btn';
    btnBackHub.style.minHeight = '27px';
    btnBackHub.textContent = 'Novo Projeto';
    btnBackHub.addEventListener('click', () => {
      selectedProjectName = null;
      centralMode = { kind: 'hub' };
      render();
    });

    const btnDisconnect = document.createElement('button');
    btnDisconnect.type = 'button';
    btnDisconnect.className = 'btn';
    btnDisconnect.style.minHeight = '27px';
    btnDisconnect.title = 'Remover da lista sem apagar arquivos do PC';
    btnDisconnect.innerHTML = `${iconSvg('logOut')} <span>Desconectar</span>`;
    btnDisconnect.addEventListener('click', () => {
      void handleDisconnectProject(project);
    });

    const btnDelete = document.createElement('button');
    btnDelete.type = 'button';
    btnDelete.className = 'btn btn-danger';
    btnDelete.style.minHeight = '27px';
    btnDelete.title = 'Apagar permanentemente arquivos e diretório do projeto';
    btnDelete.innerHTML = `${iconSvg('trash')} <span>Deletar</span>`;
    btnDelete.addEventListener('click', () => {
      void handleDeleteProject(project);
    });

    rightActions.append(btnSmartChat, btnDisconnect, btnDelete, btnBackHub);
    header.append(tabs, rightActions);

    const editorHost = document.createElement('div');
    editorHost.style.flex = '1';
    editorHost.style.minHeight = '0';
    editorHost.style.display = 'flex';

    central.append(header, editorHost);

    const targetPath =
      activeFile === 'plan' && project.hasPlan
        ? project.planPath
        : project.vaultProjPath;

    activeEditor = new MarkdownEditorView(targetPath);
    void activeEditor.mount(editorHost);
  };

  bus.on('section:changed', (sec) => {
    if (sec === 'projects') {
      void loadProjects();
    }
  });

  bus.on('config:updated', () => {
    if (store.activeSection === 'projects') {
      void loadProjects();
    }
  });

  void loadProjects();
}
