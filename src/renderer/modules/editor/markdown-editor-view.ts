import {
  defaultKeymap,
  history,
  historyKeymap,
  redo,
  undo,
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { Compartment, EditorState } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import type { TabItem } from '../../../shared/types';
import { bus } from '../../core/event-bus';
import { registry, type TabViewController } from '../../core/module-registry';
import { store } from '../../core/store';
import { iconSvg } from '../../ui/icons';
import { showToast } from '../../ui/toast';
import { createLivePreviewExtension } from './live-preview-extension';
import {
  hydrateMermaidContainers,
  parseFrontmatter,
  renderRichMarkdownHtml,
} from './markdown-utils';

type EditorMode = 'live' | 'reading' | 'source';

export class MarkdownEditorView implements TabViewController {
  private cmView: EditorView | null = null;
  private liveCompartment = new Compartment();
  private lineNumbersCompartment = new Compartment();

  private mode: EditorMode = 'live';
  private content = '';
  private relativePath = '';
  private saveTimer: number | null = null;
  private dirty = false;
  private unsubConfig: (() => void) | null = null;

  private saveIndicatorEl: HTMLElement | null = null;
  private frontmatterHostEl: HTMLElement | null = null;
  private cmHostEl: HTMLElement | null = null;
  private readingHostEl: HTMLElement | null = null;
  private innerColEl: HTMLElement | null = null;

  constructor(
    private readonly filePath: string,
    private readonly tabId?: string
  ) {}

  public async mount(container: HTMLElement): Promise<void> {
    container.innerHTML = '';

    const shell = document.createElement('div');
    shell.className = 'editor-shell';

    // Barra discreta do documento: caminho + indicador de auto-save + alternador Live/Leitura/Fonte
    const toolbar = document.createElement('div');
    toolbar.className = 'editor-toolbar';

    const breadcrumb = document.createElement('div');
    breadcrumb.className = 'editor-breadcrumb';
    breadcrumb.textContent = 'Carregando...';

    const rightBox = document.createElement('div');
    rightBox.className = 'editor-toolbar-right';

    const saveIndicator = document.createElement('span');
    saveIndicator.className = 'save-indicator';
    saveIndicator.innerHTML =
      '<span class="save-indicator-dot"></span><span class="save-indicator-text">Salvo</span>';
    this.saveIndicatorEl = saveIndicator;

    const modeSwitch = document.createElement('div');
    modeSwitch.className = 'mode-switch-pill';
    modeSwitch.setAttribute('role', 'group');
    modeSwitch.setAttribute('aria-label', 'Modo de visualização do documento');

    const modes: Array<{ id: EditorMode; label: string }> = [
      { id: 'live', label: 'Live Preview' },
      { id: 'reading', label: 'Leitura' },
      { id: 'source', label: 'Fonte' },
    ];

    const modeButtons = new Map<EditorMode, HTMLButtonElement>();
    for (const m of modes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mode-switch-btn ${m.id === this.mode ? 'is-active' : ''}`.trim();
      btn.textContent = m.label;
      btn.addEventListener('click', () => this.setMode(m.id, modeButtons));
      modeButtons.set(m.id, btn);
      modeSwitch.appendChild(btn);
    }

    const btnViewInGraph = document.createElement('button');
    btnViewInGraph.type = 'button';
    btnViewInGraph.className = 'icon-btn';
    btnViewInGraph.title = 'Ver este documento no Grafo';
    btnViewInGraph.setAttribute('aria-label', 'Ver no Grafo');
    btnViewInGraph.innerHTML = iconSvg('graph');
    btnViewInGraph.addEventListener('click', () => {
      store.focusNodeInGraph(this.filePath);
    });

    rightBox.append(saveIndicator, btnViewInGraph, modeSwitch);
    toolbar.append(breadcrumb, rightBox);

    // Área rolável principal
    const scrollArea = document.createElement('div');
    scrollArea.className = 'editor-scroll-area';

    const innerCol = document.createElement('div');
    innerCol.className = `editor-inner-column ${
      store.config.editorReadableLineLength ? 'is-readable-width' : ''
    }`.trim();
    this.innerColEl = innerCol;

    const fmHost = document.createElement('div');
    this.frontmatterHostEl = fmHost;

    const docTitleEl = document.createElement('h1');
    docTitleEl.className = 'editor-doc-title';
    docTitleEl.textContent = (this.filePath.split(/[/\\]/).pop() ?? '').replace(
      /\.md$/i,
      ''
    );

    const cmHost = document.createElement('div');
    cmHost.className = 'editor-cm-host';
    this.cmHostEl = cmHost;

    const readingHost = document.createElement('div');
    readingHost.className = 'markdown-rendered-view is-hidden';
    this.readingHostEl = readingHost;

    innerCol.append(docTitleEl, fmHost, cmHost, readingHost);
    scrollArea.appendChild(innerCol);
    shell.append(toolbar, scrollArea);
    container.appendChild(shell);

    try {
      const doc = await window.synapse.vault.readDocument(this.filePath);
      this.content = doc.content;
      this.relativePath = doc.relativePath;
      breadcrumb.textContent = doc.relativePath;
      breadcrumb.title = doc.path;
    } catch (err) {
      breadcrumb.textContent = this.filePath;
      showToast(`Erro ao abrir documento: ${(err as Error).message}`, 'error');
      return;
    }

    this.initCodeMirror();
    this.renderFrontmatterCard();

    this.unsubConfig = bus.on('config:updated', (cfg) => {
      this.innerColEl?.classList.toggle(
        'is-readable-width',
        cfg.editorReadableLineLength
      );
      this.cmView?.dispatch({
        effects: [
          this.lineNumbersCompartment.reconfigure(
            cfg.editorShowLineNumbers ? lineNumbers() : []
          ),
          this.liveCompartment.reconfigure(this.buildLiveExtension()),
        ],
      });
      this.renderFrontmatterCard();
    });
  }

  private buildLiveExtension() {
    return createLivePreviewExtension({
      enabled: this.mode === 'live',
      hideFrontmatter:
        this.mode === 'live' && store.config.editorShowFrontmatterCard,
      filePath: this.filePath,
      onOpenWikilink: (target) => {
        void this.openWikilink(target);
      },
      onOpenLink: (href) => {
        if (/^https?:\/\//i.test(href)) {
          window.open(href, '_blank', 'noopener');
        } else if (!href.startsWith('#')) {
          let decoded = href;
          try {
            decoded = decodeURIComponent(href);
          } catch {
            decoded = href;
          }
          void this.openWikilink(decoded);
        }
      },
    });
  }

  private async openWikilink(target: string): Promise<void> {
    try {
      const doc = await window.synapse.vault.resolveWikilink(
        target,
        this.filePath
      );
      store.setSection('panel');
      store.openMarkdownTab(doc.path);
    } catch (err) {
      showToast(`Não foi possível abrir [[${target}]]: ${(err as Error).message}`, 'error');
    }
  }

  private initCodeMirror(): void {
    if (!this.cmHostEl) return;

    const saveKeymap = keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          void this.saveNow();
          return true;
        },
      },
      {
        key: 'Mod-z',
        run: (view) => undo(view),
      },
      {
        key: 'Mod-Shift-z',
        run: (view) => redo(view),
      },
      {
        key: 'Mod-y',
        run: (view) => redo(view),
      },
    ]);

    const synapseHighlightStyle = HighlightStyle.define([
      {
        tag: [
          tags.heading,
          tags.heading1,
          tags.heading2,
          tags.heading3,
          tags.heading4,
          tags.heading5,
          tags.heading6,
        ],
        color: 'var(--color-accent)',
        fontWeight: '700',
        textDecoration: 'none',
      },
      { tag: tags.strong, fontWeight: '700', color: 'var(--color-accent)' },
      {
        tag: tags.emphasis,
        fontStyle: 'italic',
        color: 'color-mix(in srgb, var(--color-accent) 82%, var(--color-text-primary))',
      },
      { tag: tags.link, color: 'var(--color-accent)', textDecoration: 'none' },
      { tag: tags.url, color: 'var(--color-text-muted)', textDecoration: 'none' },
      { tag: tags.processingInstruction, color: 'var(--color-text-muted)' },
      { tag: tags.meta, color: 'var(--color-text-muted)' },
      { tag: tags.comment, color: 'var(--color-text-muted)', fontStyle: 'italic' },
      {
        tag: tags.monospace,
        fontFamily: 'var(--font-mono)',
        color: 'color-mix(in srgb, var(--color-info) 68%, var(--color-text-primary))',
      },
    ]);

    const state = EditorState.create({
      doc: this.content,
      extensions: [
        history(),
        drawSelection(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        markdown(),
        syntaxHighlighting(synapseHighlightStyle),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        saveKeymap,
        this.lineNumbersCompartment.of(
          store.config.editorShowLineNumbers ? lineNumbers() : []
        ),
        this.liveCompartment.of(this.buildLiveExtension()),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            this.content = update.state.doc.toString();
            this.renderFrontmatterCard();
            this.markDirtyAndScheduleSave();
          }
        }),
      ],
    });

    this.cmView = new EditorView({
      state,
      parent: this.cmHostEl,
    });
  }

  private setMode(
    nextMode: EditorMode,
    buttons: Map<EditorMode, HTMLButtonElement>
  ): void {
    this.mode = nextMode;
    for (const [id, btn] of buttons.entries()) {
      btn.classList.toggle('is-active', id === nextMode);
    }

    if (nextMode === 'reading') {
      this.cmHostEl?.classList.add('is-hidden');
      this.readingHostEl?.classList.remove('is-hidden');
      if (this.readingHostEl) {
        this.readingHostEl.innerHTML = renderRichMarkdownHtml(this.content);
        void hydrateMermaidContainers(
          this.readingHostEl,
          store.themeStatus?.source === 'light'
        );
        this.readingHostEl
          .querySelectorAll<HTMLAnchorElement>('[data-wikilink]')
          .forEach((a) => {
            a.addEventListener('click', (ev) => {
              ev.preventDefault();
              const target = a.dataset.wikilink;
              if (target) void this.openWikilink(target);
            });
          });
      }
    } else {
      this.readingHostEl?.classList.add('is-hidden');
      this.cmHostEl?.classList.remove('is-hidden');
      this.cmView?.dispatch({
        effects: this.liveCompartment.reconfigure(this.buildLiveExtension()),
      });
    }
    this.renderFrontmatterCard();
  }

  private renderFrontmatterCard(): void {
    if (!this.frontmatterHostEl) return;
    if (!store.config.editorShowFrontmatterCard || this.mode === 'source') {
      this.frontmatterHostEl.innerHTML = '';
      return;
    }

    const fm = parseFrontmatter(this.content);
    if (!fm || fm.entries.length === 0) {
      this.frontmatterHostEl.innerHTML = '';
      return;
    }

    const card = document.createElement('div');
    card.className = 'frontmatter-card';

    const header = document.createElement('div');
    header.className = 'frontmatter-header';
    header.innerHTML = '<span>Propriedades (Frontmatter YAML)</span>';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mode-switch-btn';
    editBtn.textContent = 'Editar YAML';
    editBtn.addEventListener('click', () => {
      if (this.cmView) {
        this.cmView.dispatch({ selection: { anchor: 4 } });
        this.cmView.focus();
      }
    });
    header.appendChild(editBtn);

    const grid = document.createElement('div');
    grid.className = 'frontmatter-grid';

    for (const entry of fm.entries) {
      const kEl = document.createElement('div');
      kEl.className = 'fm-key';
      kEl.textContent = entry.key;

      const vEl = document.createElement('div');
      vEl.className = 'fm-val';
      if (entry.tags && entry.tags.length > 0) {
        for (const tag of entry.tags) {
          const pill = document.createElement('span');
          pill.className = 'fm-tag-pill';
          pill.textContent = `#${tag}`;
          vEl.appendChild(pill);
        }
      } else {
        vEl.textContent = entry.value;
      }

      grid.append(kEl, vEl);
    }

    card.append(header, grid);
    this.frontmatterHostEl.innerHTML = '';
    this.frontmatterHostEl.appendChild(card);
  }

  private setSaveIndicator(state: 'saved' | 'dirty' | 'saving'): void {
    if (!this.saveIndicatorEl) return;
    this.saveIndicatorEl.classList.toggle('is-dirty', state === 'dirty');
    this.saveIndicatorEl.classList.toggle('is-saving', state === 'saving');
    const txt = this.saveIndicatorEl.querySelector('.save-indicator-text');
    if (txt) {
      txt.textContent =
        state === 'saving'
          ? 'Salvando...'
          : state === 'dirty'
            ? 'Não salvo'
            : 'Salvo';
    }
    if (this.tabId) {
      store.updateTabState(this.tabId, {
        dirty: state === 'dirty',
        saving: state === 'saving',
      });
    }
  }

  private markDirtyAndScheduleSave(): void {
    this.dirty = true;
    this.setSaveIndicator('dirty');

    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    if (store.config.autoSave) {
      const delay = Math.max(250, store.config.autoSaveDelayMs || 650);
      this.saveTimer = window.setTimeout(() => {
        void this.saveNow();
      }, delay);
    }
  }

  public async saveNow(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.setSaveIndicator('saving');
    try {
      await window.synapse.vault.writeDocument(this.filePath, this.content);
      this.dirty = false;
      this.setSaveIndicator('saved');
    } catch (err) {
      this.setSaveIndicator('dirty');
      showToast(`Erro ao salvar ${this.relativePath}: ${(err as Error).message}`, 'error');
    }
  }

  public dispose(): void {
    if (this.dirty) {
      void this.saveNow();
    }
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.unsubConfig?.();
    this.cmView?.destroy();
    this.cmView = null;
  }
}

export function registerMarkdownEditorModule(): void {
  registry.registerTabView('markdown', (tab: TabItem) => {
    return new MarkdownEditorView(tab.filePath ?? '', tab.id);
  });
}
