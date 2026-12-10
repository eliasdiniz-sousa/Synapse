import {
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view';
import hljs from 'highlight.js';
import katex from 'katex';
import { marked } from 'marked';
import { iconSvg } from '../../ui/icons';
import {
  getCalloutTone,
  parseFrontmatter,
  renderMermaidSvg,
} from './markdown-utils';

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-lp-hr-widget';
    return el;
  }
}

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-lp-bullet';
    return el;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly pos: number
  ) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'cm-lp-checkbox';
    input.checked = this.checked;
    input.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      const nextChar = this.checked ? ' ' : 'x';
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 1, insert: nextChar },
      });
    });
    return input;
  }
}

class WikilinkWidget extends WidgetType {
  constructor(
    private readonly target: string,
    private readonly label: string,
    private readonly onOpen: (target: string) => void
  ) {
    super();
  }

  eq(other: WikilinkWidget): boolean {
    return other.target === this.target && other.label === this.label;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-wikilink';
    span.textContent = this.label;
    span.title = `Abrir [[${this.target}]]`;
    span.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.onOpen(this.target);
    });
    return span;
  }
}

class MdLinkWidget extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly href: string,
    private readonly onOpenLink: (href: string) => void
  ) {
    super();
  }

  eq(other: MdLinkWidget): boolean {
    return other.label === this.label && other.href === this.href;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-mdlink';
    span.textContent = this.label;
    span.title = this.href;
    span.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.onOpenLink(this.href);
    });
    return span;
  }
}

class MathInlineWidget extends WidgetType {
  constructor(
    private readonly expr: string,
    private readonly editPos: number
  ) {
    super();
  }

  eq(other: MathInlineWidget): boolean {
    return other.expr === this.expr && other.editPos === this.editPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = 'lp-math-inline';
    span.innerHTML = katex.renderToString(this.expr, {
      displayMode: false,
      throwOnError: false,
    });
    span.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });
    return span;
  }
}

class MathBlockWidget extends WidgetType {
  constructor(
    private readonly expr: string,
    private readonly editPos: number
  ) {
    super();
  }

  eq(other: MathBlockWidget): boolean {
    return other.expr === this.expr && other.editPos === this.editPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const div = document.createElement('div');
    div.className = 'lp-math-block';
    div.innerHTML = katex.renderToString(this.expr, {
      displayMode: true,
      throwOnError: false,
    });
    div.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });
    return div;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    private readonly alt: string,
    private readonly src: string,
    private readonly editPos: number
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return other.alt === this.alt && other.src === this.src;
  }

  toDOM(view: EditorView): HTMLElement {
    const fig = document.createElement('figure');
    fig.className = 'lp-image-figure';

    const img = document.createElement('img');
    img.src = this.src;
    img.alt = this.alt;
    img.loading = 'lazy';
    fig.appendChild(img);

    if (this.alt) {
      const cap = document.createElement('figcaption');
      cap.className = 'lp-image-caption';
      cap.textContent = this.alt;
      fig.appendChild(cap);
    }

    fig.addEventListener('dblclick', (ev) => {
      ev.preventDefault();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });
    return fig;
  }
}

class FootnoteWidget extends WidgetType {
  constructor(private readonly id: string) {
    super();
  }

  eq(other: FootnoteWidget): boolean {
    return other.id === this.id;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-lp-footnote';
    span.textContent = this.id;
    return span;
  }
}

class MermaidWidget extends WidgetType {
  constructor(
    private readonly diagram: string,
    private readonly editPos: number
  ) {
    super();
  }

  eq(other: MermaidWidget): boolean {
    return other.diagram === this.diagram && other.editPos === this.editPos;
  }

  toDOM(view: EditorView): HTMLElement {
    const card = document.createElement('div');
    card.className = 'lp-mermaid-card';

    const header = document.createElement('div');
    header.className = 'lp-codeblock-header';

    const langLabel = document.createElement('span');
    langLabel.className = 'lp-codeblock-lang';
    langLabel.textContent = 'MERMAID';

    const actions = document.createElement('div');
    actions.className = 'lp-codeblock-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'lp-codeblock-btn';
    copyBtn.textContent = 'Copiar';
    copyBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void navigator.clipboard?.writeText(this.diagram);
      copyBtn.textContent = 'Copiado!';
      window.setTimeout(() => {
        copyBtn.textContent = 'Copiar';
      }, 1200);
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'lp-codeblock-btn';
    editBtn.textContent = 'Editar';
    editBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });

    actions.append(copyBtn, editBtn);
    header.append(langLabel, actions);

    const stage = document.createElement('div');
    stage.className = 'lp-mermaid-stage';
    stage.textContent = 'Renderizando diagrama Mermaid...';

    void renderMermaidSvg(this.diagram)
      .then((svg) => {
        stage.innerHTML = svg;
      })
      .catch((err) => {
        stage.textContent = `Erro no diagrama Mermaid: ${(err as Error).message}`;
      });

    card.append(header, stage);
    return card;
  }
}

class CodeBlockWidget extends WidgetType {
  constructor(
    private readonly lang: string,
    private readonly code: string,
    private readonly editPos: number
  ) {
    super();
  }

  eq(other: CodeBlockWidget): boolean {
    return (
      other.lang === this.lang &&
      other.code === this.code &&
      other.editPos === this.editPos
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const card = document.createElement('div');
    card.className = 'lp-codeblock-card';

    const header = document.createElement('div');
    header.className = 'lp-codeblock-header';

    const langLabel = document.createElement('span');
    langLabel.className = 'lp-codeblock-lang';
    langLabel.textContent = this.lang ? this.lang.toUpperCase() : 'CÓDIGO';

    const actions = document.createElement('div');
    actions.className = 'lp-codeblock-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'lp-codeblock-btn';
    copyBtn.textContent = 'Copiar';
    copyBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void navigator.clipboard?.writeText(this.code);
      copyBtn.textContent = 'Copiado!';
      window.setTimeout(() => {
        copyBtn.textContent = 'Copiar';
      }, 1200);
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'lp-codeblock-btn';
    editBtn.textContent = 'Editar';
    editBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });

    actions.append(copyBtn, editBtn);
    header.append(langLabel, actions);

    const pre = document.createElement('pre');
    pre.className = 'lp-codeblock-pre';
    const codeEl = document.createElement('code');
    codeEl.className = 'hljs';

    if (this.lang && hljs.getLanguage(this.lang)) {
      codeEl.innerHTML = hljs.highlight(this.code, {
        language: this.lang,
      }).value;
    } else if (this.code.trim()) {
      codeEl.innerHTML = hljs.highlightAuto(this.code).value;
    } else {
      codeEl.textContent = '';
    }

    pre.appendChild(codeEl);
    pre.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });

    card.append(header, pre);
    return card;
  }
}

class CalloutWidget extends WidgetType {
  constructor(
    private readonly typeRaw: string,
    private readonly title: string,
    private readonly foldFlag: '+' | '-' | '',
    private readonly bodyMarkdown: string,
    private readonly editPos: number,
    private readonly onOpenLink?: (href: string) => void
  ) {
    super();
  }

  eq(other: CalloutWidget): boolean {
    return (
      other.typeRaw === this.typeRaw &&
      other.title === this.title &&
      other.foldFlag === this.foldFlag &&
      other.bodyMarkdown === this.bodyMarkdown &&
      other.editPos === this.editPos
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const { tone, label } = getCalloutTone(this.typeRaw);
    const card = document.createElement('div');
    const isCollapsible = this.foldFlag === '+' || this.foldFlag === '-';
    card.className = `lp-callout-card tone-${tone} ${
      this.foldFlag === '-' ? 'is-collapsed' : ''
    }`.trim();

    const head = document.createElement('div');
    head.className = `lp-callout-head ${isCollapsible ? 'is-collapsible' : ''}`.trim();

    const left = document.createElement('span');
    left.className = 'lp-callout-head-left';
    if (isCollapsible) {
      const chev = document.createElement('span');
      chev.className = 'lp-callout-chevron';
      chev.innerHTML = iconSvg('chevronRight');
      left.appendChild(chev);
    }
    const titleSpan = document.createElement('span');
    titleSpan.textContent = this.title || label;
    left.appendChild(titleSpan);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'lp-codeblock-btn';
    editBtn.textContent = 'Editar';
    editBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });

    head.append(left, editBtn);

    if (isCollapsible) {
      head.addEventListener('mousedown', (ev) => {
        if ((ev.target as HTMLElement).closest('button')) return;
        ev.preventDefault();
        card.classList.toggle('is-collapsed');
      });
    }

    const content = document.createElement('div');
    content.className = 'lp-callout-content';
    content.innerHTML = marked.parse(this.bodyMarkdown, { gfm: true }) as string;
    content.querySelectorAll<HTMLAnchorElement>('a').forEach((a) => {
      a.className = 'cm-lp-mdlink';
      const href = a.getAttribute('href') ?? '';
      a.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (href) this.onOpenLink?.(href);
      });
    });

    card.append(head, content);
    return card;
  }
}

class TableWidget extends WidgetType {
  constructor(
    private readonly rawLines: string[],
    private readonly editPos: number,
    private readonly onOpenLink?: (href: string) => void
  ) {
    super();
  }

  eq(other: TableWidget): boolean {
    return (
      other.editPos === this.editPos &&
      other.rawLines.join('\n') === this.rawLines.join('\n')
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'lp-table-wrap';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'lp-table-edit-btn';
    editBtn.textContent = 'Editar tabela';
    editBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });
    wrap.appendChild(editBtn);

    const table = document.createElement('table');
    table.className = 'lp-table-widget';

    const splitCells = (line: string) =>
      line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());

    // Lê alinhamento das colunas na linha separadora (:---, :---:, ---:)
    const alignCells = splitCells(this.rawLines[1] ?? '').map((sep) => {
      const s = sep.trim();
      if (s.startsWith(':') && s.endsWith(':')) return 'center';
      if (s.endsWith(':')) return 'right';
      return 'left';
    });

    const fillCell = (el: HTMLElement, raw: string, colIdx: number) => {
      const align = alignCells[colIdx] ?? 'left';
      if (align !== 'left') el.style.textAlign = align;
      el.innerHTML = marked.parseInline(raw) as string;
      el.querySelectorAll<HTMLAnchorElement>('a').forEach((a) => {
        a.className = 'cm-lp-mdlink';
        const href = a.getAttribute('href') ?? '';
        a.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (href) this.onOpenLink?.(href);
        });
      });
    };

    const headers = splitCells(this.rawLines[0] ?? '');
    const thead = document.createElement('thead');
    const trHead = document.createElement('tr');
    headers.forEach((h, idx) => {
      const th = document.createElement('th');
      fillCell(th, h, idx);
      trHead.appendChild(th);
    });
    thead.appendChild(trHead);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (let i = 2; i < this.rawLines.length; i++) {
      const cells = splitCells(this.rawLines[i]);
      const tr = document.createElement('tr');
      cells.forEach((c, idx) => {
        const td = document.createElement('td');
        fillCell(td, c, idx);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);

    // Duplo-clique numa célula entra no modo de edição da tabela (clique simples preserva links!)
    table.addEventListener('dblclick', (ev) => {
      if ((ev.target as HTMLElement).closest('a')) return;
      ev.preventDefault();
      view.dispatch({ selection: { anchor: this.editPos } });
      view.focus();
    });

    wrap.appendChild(table);
    return wrap;
  }
}

function isRangeActive(
  state: EditorState,
  from: number,
  to: number
): boolean {
  for (const sel of state.selection.ranges) {
    if (sel.from <= to && sel.to >= from) return true;
  }
  return false;
}

function resolveImageSrc(rawSrc: string, currentFilePath?: string): string {
  const clean = rawSrc.trim().replace(/^<|>$/g, '');
  if (/^(https?:|data:|file:)/i.test(clean)) return clean;
  if (!currentFilePath) return clean;
  const normalized = currentFilePath.replace(/\\/g, '/');
  const dir = normalized.slice(0, normalized.lastIndexOf('/'));
  return `file://${dir}/${clean}`;
}

function buildLiveDecorations(
  state: EditorState,
  options: {
    hideFrontmatter: boolean;
    filePath?: string;
    onOpenWikilink: (target: string) => void;
    onOpenLink?: (href: string) => void;
  }
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = state.doc;
  const fullText = doc.toString();
  const fm = options.hideFrontmatter ? parseFrontmatter(fullText) : null;
  const fmEndLine = fm ? fm.endLine : 0;

  interface DecoOp {
    from: number;
    to: number;
    deco: Decoration;
    priority: number;
    kind: 'line' | 'replace' | 'mark';
  }
  const ops: DecoOp[] = [];

  let inCodeFence = false;
  let lineNo = 1;

  if (fm && fmEndLine > 0 && fmEndLine <= doc.lines) {
    const fmTo = doc.line(fmEndLine).to;
    if (!isRangeActive(state, 0, fmTo)) {
      ops.push({
        from: 0,
        to: fmTo,
        deco: Decoration.replace({ block: true }),
        priority: 1,
        kind: 'replace',
      });
      lineNo = fmEndLine + 1;
    }
  }

  while (lineNo <= doc.lines) {
    const line = doc.line(lineNo);
    const text = line.text;

    // 1. Blocos de Código e Diagramas Mermaid (```lang ... ```)
    const fenceOpenMatch = /^\s*```([\w+-]*)\s*$/.exec(text);
    if (!inCodeFence && fenceOpenMatch) {
      let closeLineNo = -1;
      for (let k = lineNo + 1; k <= doc.lines; k++) {
        if (/^\s*```\s*$/.test(doc.line(k).text)) {
          closeLineNo = k;
          break;
        }
      }
      if (closeLineNo !== -1) {
        const blockFrom = line.from;
        const blockTo = doc.line(closeLineNo).to;
        if (!isRangeActive(state, blockFrom, blockTo)) {
          const lang = (fenceOpenMatch[1] ?? '').trim();
          const codeLines: string[] = [];
          for (let k = lineNo + 1; k < closeLineNo; k++) {
            codeLines.push(doc.line(k).text);
          }
          const editAnchor =
            lineNo + 1 < closeLineNo ? doc.line(lineNo + 1).from : line.to;
          const codeBody = codeLines.join('\n');
          const widget =
            lang.toLowerCase() === 'mermaid'
              ? new MermaidWidget(codeBody, editAnchor)
              : new CodeBlockWidget(lang, codeBody, editAnchor);

          ops.push({
            from: blockFrom,
            to: blockTo,
            deco: Decoration.replace({ widget, block: true }),
            priority: 1,
            kind: 'replace',
          });
          lineNo = closeLineNo + 1;
          continue;
        }
      }
      inCodeFence = true;
      ops.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: 'cm-lp-codeblock-line' }),
        priority: 0,
        kind: 'line',
      });
      lineNo += 1;
      continue;
    }

    if (inCodeFence) {
      if (/^\s*```\s*$/.test(text)) inCodeFence = false;
      ops.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: 'cm-lp-codeblock-line' }),
        priority: 0,
        kind: 'line',
      });
      lineNo += 1;
      continue;
    }

    // 2. Blocos de Matemática LaTeX ($$ ... $$)
    if (/^\s*\$\$\s*$/.test(text)) {
      let closeMath = -1;
      for (let k = lineNo + 1; k <= doc.lines; k++) {
        if (/^\s*\$\$\s*$/.test(doc.line(k).text)) {
          closeMath = k;
          break;
        }
      }
      if (closeMath !== -1) {
        const blockFrom = line.from;
        const blockTo = doc.line(closeMath).to;
        if (!isRangeActive(state, blockFrom, blockTo)) {
          const exprLines: string[] = [];
          for (let k = lineNo + 1; k < closeMath; k++) {
            exprLines.push(doc.line(k).text);
          }
          ops.push({
            from: blockFrom,
            to: blockTo,
            deco: Decoration.replace({
              widget: new MathBlockWidget(exprLines.join('\n'), blockFrom),
              block: true,
            }),
            priority: 1,
            kind: 'replace',
          });
          lineNo = closeMath + 1;
          continue;
        }
      }
    }

    // 3. Tabelas Markdown GFM (com alinhamento de colunas e moldura premium)
    if (
      text.trim().startsWith('|') &&
      lineNo + 1 <= doc.lines &&
      /^\s*\|?[\s:-]+\|[\s|:-]+$/.test(doc.line(lineNo + 1).text)
    ) {
      let endTableLine = lineNo + 1;
      while (
        endTableLine + 1 <= doc.lines &&
        doc.line(endTableLine + 1).text.trim().startsWith('|')
      ) {
        endTableLine += 1;
      }
      const blockFrom = line.from;
      const blockTo = doc.line(endTableLine).to;
      if (!isRangeActive(state, blockFrom, blockTo)) {
        const rawLines: string[] = [];
        for (let k = lineNo; k <= endTableLine; k++) {
          rawLines.push(doc.line(k).text);
        }
        ops.push({
          from: blockFrom,
          to: blockTo,
          deco: Decoration.replace({
            widget: new TableWidget(rawLines, blockFrom, options.onOpenLink),
            block: true,
          }),
          priority: 1,
          kind: 'replace',
        });
        lineNo = endTableLine + 1;
        continue;
      }
    }

    // 4. Callouts Multilinha e Colapsáveis (> [!NOTE]+ Título ...)
    const calloutMatch =
      /^>\s*\[!([a-zA-Z]+)\]([+-])?\s*(.*)$/.exec(text);
    if (calloutMatch) {
      let endCallout = lineNo;
      while (
        endCallout + 1 <= doc.lines &&
        doc.line(endCallout + 1).text.trim().startsWith('>')
      ) {
        endCallout += 1;
      }
      const blockFrom = line.from;
      const blockTo = doc.line(endCallout).to;
      if (!isRangeActive(state, blockFrom, blockTo)) {
        const bodyLines: string[] = [];
        for (let k = lineNo + 1; k <= endCallout; k++) {
          bodyLines.push(doc.line(k).text.replace(/^>\s?/, ''));
        }
        ops.push({
          from: blockFrom,
          to: blockTo,
          deco: Decoration.replace({
            widget: new CalloutWidget(
              calloutMatch[1],
              calloutMatch[3].trim(),
              (calloutMatch[2] as '+' | '-' | undefined) ?? '',
              bodyLines.join('\n'),
              blockFrom,
              options.onOpenLink
            ),
            block: true,
          }),
          priority: 1,
          kind: 'replace',
        });
        lineNo = endCallout + 1;
        continue;
      }
    }

    const lineActive = isRangeActive(state, line.from, line.to);

    // 5. Imagens em linha própria (![alt](src))
    const imgMatch = /^\s*!\[([^\]]*)\]\(([^)\n]+)\)\s*$/.exec(text);
    if (imgMatch && !lineActive) {
      ops.push({
        from: line.from,
        to: line.to,
        deco: Decoration.replace({
          widget: new ImageWidget(
            imgMatch[1],
            resolveImageSrc(imgMatch[2], options.filePath),
            line.from
          ),
          block: true,
        }),
        priority: 1,
        kind: 'replace',
      });
      lineNo += 1;
      continue;
    }

    // 6. Linha horizontal ---
    if (!lineActive && /^\s*(---|\*\*\*|___)\s*$/.test(text)) {
      ops.push({
        from: line.from,
        to: line.to,
        deco: Decoration.replace({ widget: new HrWidget() }),
        priority: 2,
        kind: 'replace',
      });
      lineNo += 1;
      continue;
    }

    // 7. Títulos (# a ######)
    const headingMatch = /^(#{1,6})\s+/.exec(text);
    if (headingMatch) {
      const level = headingMatch[1].length;
      ops.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: `cm-lp-h${level}` }),
        priority: 0,
        kind: 'line',
      });
      if (!lineActive) {
        ops.push({
          from: line.from,
          to: line.from + headingMatch[0].length,
          deco: Decoration.replace({}),
          priority: 2,
          kind: 'replace',
        });
      }
    }

    // 8. Blockquote normal
    if (/^>\s?/.test(text)) {
      ops.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: 'cm-lp-quote-line' }),
        priority: 0,
        kind: 'line',
      });
      if (!lineActive) {
        const qm = /^>\s?/.exec(text)!;
        ops.push({
          from: line.from,
          to: line.from + qm[0].length,
          deco: Decoration.replace({}),
          priority: 2,
          kind: 'replace',
        });
      }
    }

    // 9. Checklists (- [ ] / - [x]) e Bullets (- / *)
    const taskMatch = /^(\s*)([-*])\s+\[([ xX])\]\s+/.exec(text);
    if (taskMatch && !lineActive) {
      const checkCharOffset = line.from + taskMatch[0].indexOf('[') + 1;
      const checked = taskMatch[3].toLowerCase() === 'x';
      ops.push({
        from: line.from + taskMatch[1].length,
        to: line.from + taskMatch[0].length,
        deco: Decoration.replace({
          widget: new CheckboxWidget(checked, checkCharOffset),
        }),
        priority: 2,
        kind: 'replace',
      });
    } else {
      const bulletMatch = /^(\s*)([-*])\s+/.exec(text);
      if (bulletMatch && !lineActive) {
        ops.push({
          from: line.from + bulletMatch[1].length,
          to: line.from + bulletMatch[0].length,
          deco: Decoration.replace({ widget: new BulletWidget() }),
          priority: 2,
          kind: 'replace',
        });
      }
    }

    // 10. Formatações inline fora da linha ativa
    if (!lineActive) {
      // Comentários Obsidian %%...%% ocultos fora do cursor
      const commentRegex = /%%[^%\n]+%%/g;
      let com: RegExpExecArray | null;
      while ((com = commentRegex.exec(text)) !== null) {
        ops.push({
          from: line.from + com.index,
          to: line.from + com.index + com[0].length,
          deco: Decoration.replace({}),
          priority: 3,
          kind: 'replace',
        });
      }

      // Matemática inline $...$
      const mathInlineRegex = /(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g;
      let mm: RegExpExecArray | null;
      while ((mm = mathInlineRegex.exec(text)) !== null) {
        ops.push({
          from: line.from + mm.index,
          to: line.from + mm.index + mm[0].length,
          deco: Decoration.replace({
            widget: new MathInlineWidget(mm[1].trim(), line.from + mm.index),
          }),
          priority: 3,
          kind: 'replace',
        });
      }

      // [[Wikilinks]]
      const wikiRegex = /\[\[([^[\]\n]+)\]\]/g;
      let wm: RegExpExecArray | null;
      while ((wm = wikiRegex.exec(text)) !== null) {
        const inner = wm[1];
        const [target, alias] = inner.split('|').map((s) => s.trim());
        ops.push({
          from: line.from + wm.index,
          to: line.from + wm.index + wm[0].length,
          deco: Decoration.replace({
            widget: new WikilinkWidget(
              target,
              alias || target,
              options.onOpenWikilink
            ),
          }),
          priority: 3,
          kind: 'replace',
        });
      }

      // Links Markdown [Texto](<caminho.md>) ou [Texto](url)
      const mdLinkRegex =
        /(?<!!)\[([^[\]\n]+)\]\(\s*(?:<([^>\n]+)>|([^)\s\n]+))\s*\)/g;
      let lm: RegExpExecArray | null;
      while ((lm = mdLinkRegex.exec(text)) !== null) {
        const label = lm[1];
        const href = (lm[2] ?? lm[3] ?? '').trim();
        ops.push({
          from: line.from + lm.index,
          to: line.from + lm.index + lm[0].length,
          deco: Decoration.replace({
            widget: new MdLinkWidget(label, href, (targetHref) =>
              options.onOpenLink?.(targetHref)
            ),
          }),
          priority: 3,
          kind: 'replace',
        });
      }

      // Footnotes [^1]
      const fnRegex = /\[\^([^\]\s]+)\]/g;
      let fnm: RegExpExecArray | null;
      while ((fnm = fnRegex.exec(text)) !== null) {
        ops.push({
          from: line.from + fnm.index,
          to: line.from + fnm.index + fnm[0].length,
          deco: Decoration.replace({ widget: new FootnoteWidget(fnm[1]) }),
          priority: 3,
          kind: 'replace',
        });
      }

      // Código inline `code`
      const codeRegex = /`([^`\n]+)`/g;
      let cm: RegExpExecArray | null;
      while ((cm = codeRegex.exec(text)) !== null) {
        const start = line.from + cm.index;
        const end = start + cm[0].length;
        ops.push({ from: start, to: start + 1, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
        ops.push({
          from: start + 1,
          to: end - 1,
          deco: Decoration.mark({ class: 'cm-lp-inline-code' }),
          priority: 5,
          kind: 'mark',
        });
        ops.push({ from: end - 1, to: end, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
      }

      // Tags Obsidian (#tag ou #sub/tag) fora de títulos e cores hex
      if (!headingMatch) {
        const tagRegex = /(?:^|\s)(#[a-zA-ZÀ-ÿ][a-zA-Z0-9À-ÿ_/-]*)/g;
        let tm: RegExpExecArray | null;
        while ((tm = tagRegex.exec(text)) !== null) {
          const full = tm[0];
          const tag = tm[1];
          const offset = full.indexOf(tag);
          const start = line.from + tm.index + offset;
          ops.push({
            from: start,
            to: start + tag.length,
            deco: Decoration.mark({ class: 'cm-lp-tag' }),
            priority: 5,
            kind: 'mark',
          });
        }
      }

      // Negrito **texto**
      const boldRegex = /\*\*([^*\n]+)\*\*/g;
      let bm: RegExpExecArray | null;
      while ((bm = boldRegex.exec(text)) !== null) {
        const start = line.from + bm.index;
        const end = start + bm[0].length;
        ops.push({ from: start, to: start + 2, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
        ops.push({
          from: start + 2,
          to: end - 2,
          deco: Decoration.mark({ class: 'cm-lp-bold' }),
          priority: 4,
          kind: 'mark',
        });
        ops.push({ from: end - 2, to: end, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
      }

      // Itálico *texto*
      const italicRegex = /(?<!\*)\*([^*\n]+)\*(?!\*)/g;
      let im: RegExpExecArray | null;
      while ((im = italicRegex.exec(text)) !== null) {
        const start = line.from + im.index;
        const end = start + im[0].length;
        ops.push({ from: start, to: start + 1, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
        ops.push({
          from: start + 1,
          to: end - 1,
          deco: Decoration.mark({ class: 'cm-lp-italic' }),
          priority: 4,
          kind: 'mark',
        });
        ops.push({ from: end - 1, to: end, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
      }

      // Tachado ~~texto~~
      const strikeRegex = /~~([^~\n]+)~~/g;
      let sm: RegExpExecArray | null;
      while ((sm = strikeRegex.exec(text)) !== null) {
        const start = line.from + sm.index;
        const end = start + sm[0].length;
        ops.push({ from: start, to: start + 2, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
        ops.push({
          from: start + 2,
          to: end - 2,
          deco: Decoration.mark({ class: 'cm-lp-strike' }),
          priority: 4,
          kind: 'mark',
        });
        ops.push({ from: end - 2, to: end, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
      }

      // Destaque ==texto==
      const hiRegex = /==([^=\n]+)==/g;
      let hm: RegExpExecArray | null;
      while ((hm = hiRegex.exec(text)) !== null) {
        const start = line.from + hm.index;
        const end = start + hm[0].length;
        ops.push({ from: start, to: start + 2, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
        ops.push({
          from: start + 2,
          to: end - 2,
          deco: Decoration.mark({ class: 'cm-lp-highlight' }),
          priority: 4,
          kind: 'mark',
        });
        ops.push({ from: end - 2, to: end, deco: Decoration.replace({}), priority: 3, kind: 'replace' });
      }
    }

    lineNo += 1;
  }

  const kindOrder = (k: DecoOp['kind']) =>
    k === 'line' ? 0 : k === 'replace' ? 1 : 2;

  ops.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from;
    if (a.kind !== b.kind) return kindOrder(a.kind) - kindOrder(b.kind);
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.to - b.to;
  });

  let lastReplaceEnd = -1;
  for (const op of ops) {
    if (op.kind === 'replace' && op.from < lastReplaceEnd) {
      continue;
    }
    if (op.kind === 'mark' && op.to <= lastReplaceEnd && op.from < lastReplaceEnd) {
      continue;
    }
    try {
      builder.add(op.from, op.to, op.deco);
      if (op.kind === 'replace' && op.to > op.from) {
        lastReplaceEnd = Math.max(lastReplaceEnd, op.to);
      }
    } catch {
      // Ignora qualquer colisão rara em sintaxes aninhadas inválidas
    }
  }

  return builder.finish();
}

/**
 * Extensão CodeMirror 6 de Live Preview estilo Obsidian baseada em StateField:
 * Tabelas premium, Callouts colapsáveis (12 tipos), KaTeX ($$ e $), Mermaid,
 * Imagens inline, Tags #tag, Footnotes [^1], Comentários %%...%%, Checklists e Wikilinks.
 */
export function createLivePreviewExtension(options: {
  enabled: boolean;
  hideFrontmatter: boolean;
  filePath?: string;
  onOpenWikilink: (target: string) => void;
  onOpenLink?: (href: string) => void;
}): Extension {
  if (!options.enabled) return [];

  return StateField.define<DecorationSet>({
    create(state) {
      return buildLiveDecorations(state, options);
    },
    update(value, tr) {
      if (tr.docChanged || tr.selection) {
        return buildLiveDecorations(tr.state, options);
      }
      return value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
