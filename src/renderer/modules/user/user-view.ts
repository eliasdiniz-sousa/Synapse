import type {
  GitGraphData,
  UserSessionState,
  VaultAnalytics,
  VaultMemberStats,
} from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { store } from '../../core/store';
import { iconSvg } from '../../ui/icons';
import { closeModal } from '../../ui/modal';
import { showToast } from '../../ui/toast';
import { refreshVaultSnapshot } from '../sidebar-panel/sidebar-panel';

type MetricTab = 'docs' | 'connections' | 'words' | 'tags';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatDateTime(ts: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function initUserView(): void {
  const root = document.getElementById('section-user');
  if (!root) return;

  let analytics: VaultAnalytics | null = null;
  let analyticsLoading = false;
  let activeMetric: MetricTab = 'docs';

  let selectedMemberId: string | null = null;
  let memberStats: VaultMemberStats | null = null;
  let memberLoading = false;

  let gitGraph: GitGraphData | null = null;
  let gitZoom = 1;
  let gitPanX = 18;
  let gitPanY = 16;
  let gitPanMoveHandler: ((ev: MouseEvent) => void) | null = null;
  let gitPanUpHandler: (() => void) | null = null;

  let authMode: 'login' | 'register' =
    (store.userSession?.accounts.length ?? 0) === 0 ? 'register' : 'login';

  const loadAnalyticsIfNeeded = async (forceRefresh: boolean) => {
    if (!forceRefresh && analytics && analytics.vaultPath === store.config.vaultPath) {
      return;
    }
    analyticsLoading = true;
    render();
    try {
      analytics = await window.synapse.user.getAnalytics(forceRefresh);
      if (forceRefresh) {
        showToast('Contagem do cofre atualizada.', 'success');
      }
    } catch {
      showToast('Erro ao calcular estatísticas do cofre.', 'error');
    } finally {
      analyticsLoading = false;
      render();
    }
  };

  const loadMemberStats = async (userId: string) => {
    selectedMemberId = userId;
    memberLoading = true;
    render();
    try {
      memberStats = await window.synapse.user.getMemberStats(userId);
    } catch {
      memberStats = null;
    } finally {
      memberLoading = false;
      render();
    }
  };

  const loadGitGraph = async () => {
    try {
      gitGraph = await window.synapse.gitSync.getGraph();
    } catch {
      gitGraph = null;
    }
    render();
  };

  const openEditProfileModal = () => {
    const user = store.userSession?.user;
    const layer = document.getElementById('modal-layer');
    if (!user || !layer) return;

    layer.innerHTML = '';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.innerHTML = `
      <div class="modal-header">
        <h3 class="modal-title">Editar Perfil neste Cofre</h3>
      </div>
      <div class="modal-body">
        <div class="user-edit-form">
          <label class="user-field">
            <span>Nome (Autor Git)</span>
            <input type="text" class="text-input edit-user-name" value="${escapeHtml(user.name)}" />
          </label>
          <label class="user-field">
            <span>E-mail (Autor Git)</span>
            <input type="email" class="text-input edit-user-email" value="${escapeHtml(user.email)}" />
          </label>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-cancel-edit">Cancelar</button>
        <button type="button" class="btn btn-primary btn-save-edit">Salvar alterações</button>
      </div>
    `;

    backdrop.appendChild(card);
    layer.appendChild(backdrop);

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    card.querySelector('.btn-cancel-edit')?.addEventListener('click', () => {
      closeModal();
    });
    card.querySelector('.btn-save-edit')?.addEventListener('click', async () => {
      const name = card.querySelector<HTMLInputElement>('.edit-user-name')!.value;
      const email = card.querySelector<HTMLInputElement>('.edit-user-email')!.value;
      const res = await window.synapse.user.updateProfile({ name, email });
      if (!res.ok) {
        showToast(res.error ?? 'Erro ao atualizar perfil.', 'error');
        return;
      }
      store.userSession = res.state;
      bus.emit('user:changed', res.state);
      closeModal();
      showToast('Perfil atualizado.', 'success');
      if (selectedMemberId === user.id) {
        void loadMemberStats(user.id);
      } else {
        render();
      }
    });
  };

  const renderAuthScreen = (session: UserSessionState) => {
    const hasAccounts = session.accounts.length > 0;
    if (!hasAccounts) authMode = 'register';

    const defaultName =
      authMode === 'register' ? session.suggestedGitName || '' : '';
    const defaultEmail =
      authMode === 'register'
        ? session.suggestedGitEmail || ''
        : session.accounts[0]?.email ?? '';

    const vaultName =
      session.vaultPath.split(/[/\\]/).pop() || store.vaultSnapshot.vaultName;

    root.innerHTML = `
      <div class="user-auth-shell">
        <div class="user-auth-card">
          <div class="user-auth-header">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
              <div class="user-auth-badge">${iconSvg('lock')} <span>Meta Cofre: ${escapeHtml(vaultName)}</span></div>
              <img class="user-auth-logo synapse-brand-logo" src="./assets/logo.png" alt="Synapse" />
            </div>
            <h1 class="user-auth-title">${authMode === 'register' ? 'Criar conta neste cofre' : 'Entrar neste cofre'}</h1>
            <p class="user-auth-desc">
              As contas pertencem a este cofre (salvas no banco SQLite <code>Data</code>) e são usadas para autoria de documentos e commits Git.
            </p>
          </div>

          ${
            hasAccounts
              ? `
            <div class="user-auth-tabs" role="tablist">
              <button type="button" class="user-auth-tab ${authMode === 'login' ? 'is-active' : ''}" data-mode="login">Entrar</button>
              <button type="button" class="user-auth-tab ${authMode === 'register' ? 'is-active' : ''}" data-mode="register">Criar conta</button>
            </div>
          `
              : ''
          }

          ${
            authMode === 'login' && hasAccounts
              ? `
            <div class="user-quick-accounts">
              <span class="user-quick-label">Contas neste cofre:</span>
              <div class="user-quick-list">
                ${session.accounts
                  .map(
                    (acc) => `
                  <button type="button" class="user-quick-chip" data-email="${escapeHtml(acc.email)}">
                    <span class="user-chip-dot" style="background:${escapeHtml(acc.avatarColor)};"></span>
                    <span>${escapeHtml(acc.name)}</span>
                  </button>
                `
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <form class="user-auth-form">
            ${
              authMode === 'register'
                ? `
              <label class="user-field">
                <span>Nome completo</span>
                <input type="text" class="text-input inp-user-name" placeholder="Ex.: Elias" value="${escapeHtml(defaultName)}" required />
              </label>
            `
                : ''
            }
            <label class="user-field">
              <span>E-mail</span>
              <input type="email" class="text-input inp-user-email" placeholder="seu@email.com" value="${escapeHtml(defaultEmail)}" required />
            </label>
            <label class="user-field">
              <span>Senha local</span>
              <input type="password" class="text-input inp-user-pass" placeholder="Mínimo 4 caracteres" required />
            </label>

            <label class="user-remember-row">
              <input type="checkbox" class="chk-remember" checked />
              <span>Manter conectado neste cofre</span>
            </label>

            <div class="user-auth-error" hidden></div>

            <button type="submit" class="btn btn-primary user-auth-submit">
              ${authMode === 'register' ? 'Criar conta e entrar' : 'Entrar'}
            </button>
          </form>
        </div>
      </div>
    `;

    root.querySelectorAll<HTMLButtonElement>('.user-auth-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        authMode = btn.dataset.mode as 'login' | 'register';
        render();
      });
    });

    root.querySelectorAll<HTMLButtonElement>('.user-quick-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const emailInput = root.querySelector<HTMLInputElement>('.inp-user-email');
        const passInput = root.querySelector<HTMLInputElement>('.inp-user-pass');
        if (emailInput && chip.dataset.email) {
          emailInput.value = chip.dataset.email;
          passInput?.focus();
        }
      });
    });

    const form = root.querySelector<HTMLFormElement>('.user-auth-form')!;
    const errEl = root.querySelector<HTMLElement>('.user-auth-error')!;

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errEl.hidden = true;
      const email =
        root.querySelector<HTMLInputElement>('.inp-user-email')?.value ?? '';
      const password =
        root.querySelector<HTMLInputElement>('.inp-user-pass')?.value ?? '';
      const rememberSession =
        root.querySelector<HTMLInputElement>('.chk-remember')?.checked ?? true;

      const res =
        authMode === 'register'
          ? await window.synapse.user.register({
              name:
                root.querySelector<HTMLInputElement>('.inp-user-name')?.value ??
                '',
              email,
              password,
              rememberSession,
            })
          : await window.synapse.user.login({
              email,
              password,
              rememberSession,
            });

      if (!res.ok) {
        errEl.textContent = res.error ?? 'Falha na autenticação.';
        errEl.hidden = false;
        return;
      }

      store.userSession = res.state;
      bus.emit('user:changed', res.state);
      analytics = null;
      selectedMemberId = res.state.user?.id ?? null;
      await Promise.all([
        loadAnalyticsIfNeeded(false),
        selectedMemberId ? loadMemberStats(selectedMemberId) : Promise.resolve(),
        loadGitGraph(),
      ]);
      render();
    });
  };

  const renderMetricChartHtml = (a: VaultAnalytics): string => {
    if (activeMetric === 'docs') {
      const list = a.docsPerFolder ?? [];
      const max = list[0]?.count ?? 1;
      return `
        <div class="user-panel-header">
          <h2>Documentos por pasta (apenas raiz de cada pasta)</h2>
          <span class="user-panel-hint">${list.length} pastas</span>
        </div>
        ${
          list.length === 0
            ? '<p class="user-empty-hint">Nenhum documento encontrado.</p>'
            : `<div class="user-word-list">
                ${list
                  .slice(0, 14)
                  .map((item) => {
                    const pct = Math.max(8, Math.round((item.count / max) * 100));
                    return `
                      <div class="user-word-row">
                        <span class="user-word-label" title="${escapeHtml(item.folder)}">${escapeHtml(item.folder)}</span>
                        <div class="user-word-bar-track"><div class="user-word-bar-fill" style="width:${pct}%;"></div></div>
                        <span class="user-word-count">${item.count}</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      `;
    }

    if (activeMetric === 'connections') {
      const list = a.topConnectedDocs ?? [];
      const max = list[0]?.degree ?? 1;
      return `
        <div class="user-panel-header">
          <h2>Documentos com mais ligações</h2>
          <span class="user-panel-hint">Clique para abrir</span>
        </div>
        ${
          list.length === 0
            ? '<p class="user-empty-hint">Nenhuma conexão encontrada.</p>'
            : `<div class="user-word-list">
                ${list
                  .map((doc) => {
                    const pct = Math.max(8, Math.round((doc.degree / Math.max(1, max)) * 100));
                    return `
                      <button type="button" class="user-word-row user-word-row-btn" data-open-doc="${escapeHtml(doc.path)}">
                        <span class="user-word-label">${escapeHtml(doc.name)}</span>
                        <div class="user-word-bar-track"><div class="user-word-bar-fill" style="width:${pct}%;"></div></div>
                        <span class="user-word-count">${doc.degree}</span>
                      </button>
                    `;
                  })
                  .join('')}
              </div>`
        }
      `;
    }

    if (activeMetric === 'words') {
      const list = a.topWords ?? [];
      const max = list[0]?.count ?? 1;
      return `
        <div class="user-panel-header">
          <h2>Palavras mais repetidas no cofre</h2>
          <span class="user-panel-hint">Top 15</span>
        </div>
        ${
          list.length === 0
            ? '<p class="user-empty-hint">Nenhuma palavra relevante encontrada.</p>'
            : `<div class="user-word-list">
                ${list
                  .map((w) => {
                    const pct = Math.max(8, Math.round((w.count / max) * 100));
                    return `
                      <div class="user-word-row">
                        <span class="user-word-label">${escapeHtml(w.word)}</span>
                        <div class="user-word-bar-track"><div class="user-word-bar-fill" style="width:${pct}%;"></div></div>
                        <span class="user-word-count">${w.count}</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      `;
    }

    // tags
    const list = a.topTags ?? [];
    const max = list[0]?.count ?? 1;
    return `
      <div class="user-panel-header">
        <h2>Tags mais frequentes</h2>
        <span class="user-panel-hint">${list.length} tags</span>
      </div>
      ${
        list.length === 0
          ? '<p class="user-empty-hint">Nenhuma #tag encontrada nas notas.</p>'
          : `<div class="user-word-list">
              ${list
                .map((t) => {
                  const pct = Math.max(8, Math.round((t.count / max) * 100));
                  return `
                    <div class="user-word-row">
                      <span class="user-word-label">#${escapeHtml(t.tag)}</span>
                      <div class="user-word-bar-track"><div class="user-word-bar-fill" style="width:${pct}%;"></div></div>
                      <span class="user-word-count">${t.count}</span>
                    </div>
                  `;
                })
                .join('')}
            </div>`
      }
    `;
  };

  const renderGitTreeSvg = (graph: GitGraphData): string => {
    if (!graph.isGitRepo || graph.commits.length === 0) {
      return '<div class="user-empty-hint" style="padding:18px;">Nenhum commit encontrado neste repositório Git.</div>';
    }

    const ordered = [...graph.commits].reverse();
    const colW = 92;
    const laneH = 58;
    const padLeft = 48;
    const padTop = 44;
    const maxLane = Math.max(0, ...ordered.map((c) => c.lane));
    const totalW = Math.max(680, padLeft + ordered.length * colW + 40);
    const totalH = Math.max(220, padTop + (maxLane + 1) * laneH + 46);

    const commitIndex = new Map(ordered.map((c, idx) => [c.hash, idx]));
    const lines: string[] = [];
    const nodes: string[] = [];

    const formatShortDate = (ts: number): string => {
      if (!ts) return '';
      try {
        return new Date(ts).toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
        });
      } catch {
        return '';
      }
    };

    ordered.forEach((c, idx) => {
      const cx = padLeft + idx * colW;
      const cy = padTop + c.lane * laneH;

      for (const pHash of c.parents) {
        const pIdx = commitIndex.get(pHash);
        if (pIdx === undefined) continue;
        const parent = ordered[pIdx];
        const px = padLeft + pIdx * colW;
        const py = padTop + parent.lane * laneH;
        const midX = (px + cx) / 2;
        lines.push(
          `<path d="M ${px} ${py} C ${midX} ${py}, ${midX} ${cy}, ${cx} ${cy}" stroke="${c.color}" stroke-width="2.6" fill="none" opacity="0.9" />`
        );
      }

      const branchLabel = c.refs
        .map((r) => r.replace(/^HEAD\s*->\s*/, '').trim())
        .filter((r) => r && !r.startsWith('origin/'))
        .slice(0, 1)[0];

      nodes.push(`
        <g class="git-commit-node" data-commit-hash="${escapeHtml(c.hash)}">
          <circle cx="${cx}" cy="${cy}" r="16" fill="transparent" />
          <circle cx="${cx}" cy="${cy}" r="6.5" fill="${c.color}" stroke="var(--color-bg-base)" stroke-width="2.2" />
          ${
            branchLabel
              ? `<text x="${cx}" y="${cy - 14}" text-anchor="middle" class="git-svg-branch-pill" fill="${c.color}">${escapeHtml(branchLabel)}</text>`
              : ''
          }
          <text x="${cx}" y="${cy + 22}" text-anchor="middle" class="git-svg-date">${escapeHtml(formatShortDate(c.timestamp))}</text>
        </g>
      `);
    });

    return `
      <svg class="git-tree-svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">
        ${lines.join('')}
        ${nodes.join('')}
      </svg>
    `;
  };

  const renderDashboard = (session: UserSessionState) => {
    const user = session.user;
    const isMeta = session.isMetaVault;

    root.innerHTML = `
      <div class="user-dashboard">
        <!-- PARTE 1: Cabeçalho + 4 Caixas KPI Clicáveis + Gráfico Dinâmico -->
        <header class="user-profile-header">
          <div class="user-profile-identity">
            ${
              user
                ? `<div class="user-avatar" style="background:${escapeHtml(user.avatarColor)};">${escapeHtml(getInitials(user.name))}</div>`
                : `<div class="user-avatar" style="background:var(--color-accent);">${iconSvg('barChart')}</div>`
            }
            <div>
              <div class="user-name-row">
                <h1 class="user-profile-name">${user ? escapeHtml(user.name) : 'Sobre o Cofre'}</h1>
                <span class="user-git-badge">${isMeta ? 'Meta Cofre Ativo' : 'Cofre Simples'}</span>
              </div>
              <p class="user-profile-email">${user ? escapeHtml(user.email) : escapeHtml(store.vaultSnapshot.vaultName || 'Cofre local')}</p>
              <span class="user-profile-meta">
                ${
                  analytics
                    ? `Contagem ${analytics.fromCache ? 'em cache' : 'atualizada'} em ${formatDateTime(analytics.computedAt)}`
                    : 'Clique em Atualizar cofre para calcular'
                }
              </span>
            </div>
          </div>

          <div class="user-profile-actions">
            <button type="button" class="btn btn-primary btn-refresh-analytics" ${analyticsLoading ? 'disabled' : ''}>
              ${iconSvg('refresh')}
              <span>${analyticsLoading ? 'Contando...' : 'Atualizar cofre'}</span>
            </button>
            ${
              user
                ? `
              <button type="button" class="btn btn-edit-profile">
                ${iconSvg('edit')}
                <span>Editar perfil</span>
              </button>
              <button type="button" class="btn btn-logout-user">
                ${iconSvg('logOut')}
                <span>Sair</span>
              </button>
            `
                : ''
            }
          </div>
        </header>

        ${
          analyticsLoading && !analytics
            ? '<div class="user-loading-box">Analisando documentos e conexões do cofre...</div>'
            : analytics
              ? `
          <div class="user-kpi-grid">
            <button type="button" class="user-kpi-card ${activeMetric === 'docs' ? 'is-selected' : ''}" data-metric="docs">
              <div class="user-kpi-label">${iconSvg('fileText')} Documentos</div>
              <div class="user-kpi-value">${analytics.totalDocuments}</div>
              <div class="user-kpi-sub">${analytics.totalFolders} pastas no cofre</div>
            </button>
            <button type="button" class="user-kpi-card ${activeMetric === 'connections' ? 'is-selected' : ''}" data-metric="connections">
              <div class="user-kpi-label">${iconSvg('link')} Conexões</div>
              <div class="user-kpi-value">${analytics.totalConnections}</div>
              <div class="user-kpi-sub">${analytics.orphanDocuments} notas sem ligação</div>
            </button>
            <button type="button" class="user-kpi-card ${activeMetric === 'words' ? 'is-selected' : ''}" data-metric="words">
              <div class="user-kpi-label">${iconSvg('barChart')} Total de Palavras</div>
              <div class="user-kpi-value">${analytics.totalWords.toLocaleString('pt-BR')}</div>
              <div class="user-kpi-sub">~${analytics.averageWordsPerDoc} palavras por nota</div>
            </button>
            <button type="button" class="user-kpi-card ${activeMetric === 'tags' ? 'is-selected' : ''}" data-metric="tags">
              <div class="user-kpi-label">${iconSvg('hash')} Tags Únicas</div>
              <div class="user-kpi-value">${analytics.topTags.length}</div>
              <div class="user-kpi-sub">Clique para ver o gráfico</div>
            </button>
          </div>

          <section class="user-panel-card">
            ${renderMetricChartHtml(analytics)}
          </section>
        `
              : ''
        }

        ${
          !isMeta
            ? `
          <section class="user-panel-card">
            <div class="user-panel-header">
              <h2>Meta Cofre desativado</h2>
            </div>
            <p class="user-empty-hint">
              Para ativar contas de usuários neste cofre, contagem de autoria, banco SQLite <code>Data</code> e a Árvore do Git em equipe, vá em <strong>Configurações → Meta Cofre &amp; Git</strong> e clique em <strong>Criar Meta Cofre</strong>.
            </p>
          </section>
        `
            : `
          <!-- PARTE 2: Contas do Cofre & Detalhes do Membro -->
          <div class="sobre-members-grid">
            <section class="user-panel-card">
              <div class="user-panel-header">
                <h2>Contas neste Cofre</h2>
                <span class="user-panel-hint">${session.accounts.length} membro(s)</span>
              </div>
              <div class="sobre-members-list">
                ${session.accounts
                  .map(
                    (acc) => `
                  <button type="button" class="sobre-member-row ${selectedMemberId === acc.id ? 'is-selected' : ''}" data-member-id="${escapeHtml(acc.id)}">
                    <span class="user-chip-dot" style="background:${escapeHtml(acc.avatarColor)};"></span>
                    <div class="sobre-member-meta">
                      <strong>${escapeHtml(acc.name)}</strong>
                      <span>${escapeHtml(acc.email)}</span>
                    </div>
                  </button>
                `
                  )
                  .join('')}
              </div>
            </section>

            <section class="user-panel-card sobre-member-detail">
              ${
                memberLoading
                  ? '<p class="user-empty-hint">Carregando estatísticas do membro...</p>'
                  : memberStats
                    ? `
                  <div class="user-panel-header">
                    <h2>${escapeHtml(memberStats.user.name)}</h2>
                    <span class="user-panel-hint">${escapeHtml(memberStats.user.email)}</span>
                  </div>
                  <div class="sobre-member-kpis">
                    <div class="sobre-mini-kpi"><strong>${memberStats.documentsWritten}</strong><span>Documentos escritos</span></div>
                    <div class="sobre-mini-kpi"><strong>${memberStats.pushCount}</strong><span>Pushes no Git</span></div>
                    <div class="sobre-mini-kpi"><strong>${memberStats.wordsWritten.toLocaleString('pt-BR')}</strong><span>Palavras escritas</span></div>
                  </div>
                  ${
                    memberStats.recentDocs.length > 0
                      ? `
                    <div class="user-doc-list">
                      ${memberStats.recentDocs
                        .slice(0, 6)
                        .map(
                          (d) => `
                        <button type="button" class="user-doc-item" data-open-doc="${escapeHtml(d.path)}">
                          <span class="user-doc-name">${escapeHtml(d.relativePath)}</span>
                          <span class="user-doc-degree">${formatDateTime(d.updatedAt)}</span>
                        </button>
                      `
                        )
                        .join('')}
                    </div>
                  `
                      : '<p class="user-empty-hint">Nenhum documento registrado para este membro ainda.</p>'
                  }
                `
                    : '<p class="user-empty-hint">Selecione uma conta ao lado para ver detalhes de autoria e pushes.</p>'
              }
            </section>
          </div>

          <!-- PARTE 3: Árvore do Git Interativa com Zoom e Pan -->
          <section class="user-panel-card git-tree-card">
            <div class="user-panel-header">
              <h2>Árvore do Git ${gitGraph?.currentBranch ? `(${escapeHtml(gitGraph.currentBranch)})` : ''}</h2>
              <div class="git-tree-controls">
                <button type="button" class="icon-btn btn-git-zoom-out" title="Diminuir zoom">−</button>
                <span class="git-tree-zoom-val">${Math.round(gitZoom * 100)}%</span>
                <button type="button" class="icon-btn btn-git-zoom-in" title="Aumentar zoom">+</button>
                <button type="button" class="icon-btn btn-git-zoom-reset" title="Resetar visão">${iconSvg('crosshair')}</button>
                <button type="button" class="btn btn-sm btn-git-tree-refresh">${iconSvg('refresh')} Atualizar</button>
              </div>
            </div>
            <div class="git-tree-viewport">
              <div class="git-tree-stage" style="transform:translate(${gitPanX}px, ${gitPanY}px) scale(${gitZoom});">
                ${gitGraph ? renderGitTreeSvg(gitGraph) : '<p class="user-empty-hint" style="padding:18px;">Carregando árvore do Git...</p>'}
              </div>
            </div>
          </section>
        `
        }
      </div>
    `;

    root.querySelector('.btn-refresh-analytics')?.addEventListener('click', () => {
      void loadAnalyticsIfNeeded(true);
    });
    root.querySelector('.btn-edit-profile')?.addEventListener('click', () => {
      openEditProfileModal();
    });
    root.querySelector('.btn-logout-user')?.addEventListener('click', async () => {
      const nextState = await window.synapse.user.logout();
      store.userSession = nextState;
      bus.emit('user:changed', nextState);
      analytics = null;
      memberStats = null;
      authMode = 'login';
      render();
    });

    root.querySelectorAll<HTMLButtonElement>('.user-kpi-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeMetric = btn.dataset.metric as MetricTab;
        render();
      });
    });

    root.querySelectorAll<HTMLElement>('[data-open-doc]').forEach((el) => {
      el.addEventListener('click', () => {
        const p = el.dataset.openDoc;
        if (p) {
          store.setSection('panel');
          store.openMarkdownTab(p);
        }
      });
    });

    root.querySelectorAll<HTMLButtonElement>('.sobre-member-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.memberId;
        if (id) void loadMemberStats(id);
      });
    });

    // Controles de Zoom & Pan da Árvore do Git
    const viewport = root.querySelector<HTMLElement>('.git-tree-viewport');
    const stage = root.querySelector<HTMLElement>('.git-tree-stage');
    const zoomVal = root.querySelector<HTMLElement>('.git-tree-zoom-val');
    const applyGitTransform = () => {
      if (stage) {
        stage.style.transform = `translate(${gitPanX}px, ${gitPanY}px) scale(${gitZoom})`;
      }
      if (zoomVal) zoomVal.textContent = `${Math.round(gitZoom * 100)}%`;
    };

    root.querySelector('.btn-git-zoom-out')?.addEventListener('click', () => {
      gitZoom = Math.max(0.4, gitZoom / 1.15);
      applyGitTransform();
    });
    root.querySelector('.btn-git-zoom-in')?.addEventListener('click', () => {
      gitZoom = Math.min(2.5, gitZoom * 1.15);
      applyGitTransform();
    });
    root.querySelector('.btn-git-zoom-reset')?.addEventListener('click', () => {
      gitZoom = 1;
      gitPanX = 18;
      gitPanY = 16;
      applyGitTransform();
    });
    root.querySelector('.btn-git-tree-refresh')?.addEventListener('click', () => {
      void loadGitGraph();
    });

    if (viewport) {
      viewport.addEventListener(
        'wheel',
        (ev) => {
          ev.preventDefault();
          const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
          gitZoom = Math.max(0.4, Math.min(2.5, gitZoom * factor));
          applyGitTransform();
        },
        { passive: false }
      );

      if (gitPanMoveHandler) {
        window.removeEventListener('mousemove', gitPanMoveHandler);
        gitPanMoveHandler = null;
      }
      if (gitPanUpHandler) {
        window.removeEventListener('mouseup', gitPanUpHandler);
        gitPanUpHandler = null;
      }

      let panning = false;
      let sx = 0;
      let sy = 0;
      let ox = 0;
      let oy = 0;
      viewport.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0) return;
        panning = true;
        sx = ev.clientX;
        sy = ev.clientY;
        ox = gitPanX;
        oy = gitPanY;
        viewport.style.cursor = 'grabbing';
      });
      gitPanMoveHandler = (ev: MouseEvent) => {
        if (!panning) return;
        gitPanX = ox + (ev.clientX - sx);
        gitPanY = oy + (ev.clientY - sy);
        applyGitTransform();
      };
      gitPanUpHandler = () => {
        if (!panning) return;
        panning = false;
        viewport.style.cursor = 'grab';
      };
      window.addEventListener('mousemove', gitPanMoveHandler);
      window.addEventListener('mouseup', gitPanUpHandler);

      // Tooltip flutuante abaixo do cursor ao passar o mouse sobre um ponto de commit
      let tooltipEl: HTMLElement | null = null;
      const removeTooltip = () => {
        tooltipEl?.remove();
        tooltipEl = null;
      };
      const commitMap = new Map(
        (gitGraph?.commits ?? []).map((c) => [c.hash, c])
      );

      viewport.querySelectorAll<SVGGElement>('.git-commit-node').forEach((g) => {
        const hash = g.dataset.commitHash;
        const commit = hash ? commitMap.get(hash) : undefined;
        if (!commit) return;

        const positionTooltip = (ev: MouseEvent) => {
          if (!tooltipEl) return;
          tooltipEl.style.top = `${Math.min(window.innerHeight - 130, ev.clientY + 14)}px`;
          tooltipEl.style.left = `${Math.min(window.innerWidth - 320, Math.max(12, ev.clientX - 20))}px`;
        };

        g.addEventListener('mouseenter', (ev) => {
          removeTooltip();
          const tip = document.createElement('div');
          tip.className = 'git-commit-tooltip';
          tip.innerHTML = `
            <div class="git-commit-tip-head">
              <span class="git-branch-dot" style="background:${escapeHtml(commit.color)};"></span>
              <strong>${escapeHtml(commit.shortHash)}</strong>
              ${commit.refs.length > 0 ? `<span class="git-tip-refs">${escapeHtml(commit.refs.join(' • '))}</span>` : ''}
            </div>
            <div class="git-commit-tip-subject">${escapeHtml(commit.subject)}</div>
            <div class="git-commit-tip-meta">
              <span>${escapeHtml(commit.authorName)} &lt;${escapeHtml(commit.authorEmail)}&gt;</span>
              <span>${formatDateTime(commit.timestamp)}</span>
            </div>
          `;
          document.body.appendChild(tip);
          tooltipEl = tip;
          positionTooltip(ev);
        });
        g.addEventListener('mousemove', positionTooltip);
        g.addEventListener('mouseleave', removeTooltip);
        g.addEventListener('click', () => {
          removeTooltip();
          const modalLayer = document.getElementById('modal-layer');
          if (!modalLayer) return;
          const shortHash = commit.shortHash || commit.hash.slice(0, 7);
          modalLayer.innerHTML = `
            <div class="modal-card" style="max-width:440px;">
              <div class="modal-header">
                <h3>Restaurar versão do cofre</h3>
                <button class="icon-btn" id="git-restore-close" title="Fechar">${iconSvg('close')}</button>
              </div>
              <div class="modal-body" style="display:flex;flex-direction:column;gap:10px;">
                <p style="margin:0;font-size:13px;color:var(--text-muted);">
                  Commit <code style="font-family:var(--font-mono);color:var(--text-primary);">${escapeHtml(shortHash)}</code>
                  — ${escapeHtml(commit.subject || '(sem mensagem)')}
                </p>
                <p style="margin:0;font-size:12px;color:var(--text-muted);">
                  Alterações não salvas serão guardadas automaticamente em stash antes de restaurar.
                </p>
              </div>
              <div class="modal-footer" style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
                <button class="btn-secondary" id="git-restore-cancel">Cancelar</button>
                <button class="btn-secondary" id="git-restore-branch">Criar branch a partir daqui</button>
                <button class="btn-primary" id="git-restore-files">Restaurar arquivos aqui</button>
              </div>
            </div>
          `;
          modalLayer.classList.remove('hidden');

          const runRestore = async (mode: 'restore-files' | 'new-branch') => {
            const branchBtn = document.getElementById('git-restore-branch') as HTMLButtonElement | null;
            const filesBtn = document.getElementById('git-restore-files') as HTMLButtonElement | null;
            if (branchBtn) branchBtn.disabled = true;
            if (filesBtn) filesBtn.disabled = true;
            try {
              const res = await window.synapse.gitSync.restoreCommit(commit.hash, mode);
              closeModal();
              if (res.ok) {
                showToast(res.message || 'Cofre restaurado com sucesso.', 'success');
                await refreshVaultSnapshot();
                bus.emit('graph:data-changed', undefined);
              } else {
                showToast(res.error || res.message || 'Falha ao restaurar commit.', 'error');
              }
            } catch (err) {
              closeModal();
              showToast(`Erro ao restaurar: ${(err as Error).message}`, 'error');
            }
          };

          document.getElementById('git-restore-close')?.addEventListener('click', closeModal);
          document.getElementById('git-restore-cancel')?.addEventListener('click', closeModal);
          document.getElementById('git-restore-branch')?.addEventListener('click', () => void runRestore('new-branch'));
          document.getElementById('git-restore-files')?.addEventListener('click', () => void runRestore('restore-files'));
        });
      });
    }
  };

  const render = () => {
    const session = store.userSession;
    if (session?.isMetaVault && (!session.loggedIn || !session.user)) {
      renderAuthScreen(session);
      return;
    }
    renderDashboard(
      session ?? {
        loggedIn: false,
        isMetaVault: false,
        vaultPath: store.config.vaultPath,
        user: null,
        rememberSession: false,
        accounts: [],
        suggestedGitName: '',
        suggestedGitEmail: '',
      }
    );
  };

  bus.on('section:changed', (section) => {
    if (section === 'user') {
      void loadAnalyticsIfNeeded(false);
      if (store.userSession?.isMetaVault && store.userSession.loggedIn) {
        if (!selectedMemberId && store.userSession.user) {
          void loadMemberStats(store.userSession.user.id);
        }
        if (!gitGraph) {
          void loadGitGraph();
        }
      }
      render();
    }
  });

  bus.on('config:updated', (cfg) => {
    if (analytics && analytics.vaultPath !== cfg.vaultPath) {
      analytics = null;
      selectedMemberId = null;
      memberStats = null;
      gitGraph = null;
      void loadAnalyticsIfNeeded(false);
      if (store.activeSection === 'user') {
        render();
      }
    }
  });

  bus.on('user:changed', (session) => {
    if (session.isMetaVault && session.loggedIn && session.user) {
      selectedMemberId = session.user.id;
      void loadMemberStats(session.user.id);
      void loadGitGraph();
    }
    if (store.activeSection === 'user') {
      render();
    }
  });

  bus.on('git-sync:updated', () => {
    if (store.activeSection === 'user' && store.userSession?.isMetaVault) {
      void loadGitGraph();
    }
  });

  render();
}
