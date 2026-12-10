import hljs from 'highlight.js';
import katex from 'katex';
import { marked } from 'marked';
import mermaid from 'mermaid';

export interface FrontmatterEntry {
  key: string;
  value: string;
  tags?: string[];
}

export interface ParsedFrontmatter {
  entries: FrontmatterEntry[];
  endLine: number;
  endOffset: number;
}

let mermaidInitialized = false;
let mermaidCounter = 0;

export function ensureMermaidConfigured(isLightTheme = false): void {
  if (!mermaidInitialized) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      theme: isLightTheme ? 'default' : 'dark',
    });
    mermaidInitialized = true;
  }
}

export async function renderMermaidSvg(
  diagramSource: string,
  isLightTheme = false
): Promise<string> {
  ensureMermaidConfigured(isLightTheme);
  mermaidCounter += 1;
  const id = `synapse-mmd-${Date.now().toString(36)}-${mermaidCounter}`;
  const { svg } = await mermaid.render(id, diagramSource);
  return svg;
}

export async function hydrateMermaidContainers(
  rootEl: HTMLElement,
  isLightTheme = false
): Promise<void> {
  const blocks = rootEl.querySelectorAll<HTMLElement>('[data-mermaid-src]');
  for (const el of blocks) {
    const src = el.dataset.mermaidSrc;
    if (!src) continue;
    try {
      el.innerHTML = await renderMermaidSvg(src, isLightTheme);
    } catch (err) {
      el.textContent = `Erro ao renderizar diagrama Mermaid: ${(err as Error).message}`;
    }
  }
}

export function getCalloutTone(typeRaw: string): {
  tone: 'info' | 'accent' | 'success' | 'warning' | 'danger' | 'neutral';
  label: string;
} {
  const t = typeRaw.toUpperCase();
  if (['NOTE', 'INFO', 'TODO'].includes(t)) return { tone: 'info', label: t };
  if (['TIP', 'HINT', 'IMPORTANT'].includes(t)) return { tone: 'accent', label: t };
  if (['SUCCESS', 'CHECK', 'DONE'].includes(t)) return { tone: 'success', label: t };
  if (['WARNING', 'ATTENTION', 'QUESTION', 'FAQ'].includes(t)) {
    return { tone: 'warning', label: t };
  }
  if (['CAUTION', 'DANGER', 'FAILURE', 'BUG', 'ERROR'].includes(t)) {
    return { tone: 'danger', label: t };
  }
  return { tone: 'neutral', label: t };
}

/**
 * Faz parse enxuto de Frontmatter YAML no topo de notas Markdown (ex.: Ai Nexus).
 */
export function parseFrontmatter(markdown: string): ParsedFrontmatter | null {
  if (!markdown.startsWith('---\n') && !markdown.startsWith('---\r\n')) {
    return null;
  }
  const lines = markdown.split(/\r?\n/);
  let closingLine = -1;
  for (let i = 1; i < Math.min(lines.length, 60); i++) {
    if (lines[i].trim() === '---') {
      closingLine = i;
      break;
    }
  }
  if (closingLine === -1) return null;

  const entries: FrontmatterEntry[] = [];
  for (let i = 1; i < closingLine; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const rawVal = line.slice(colonIdx + 1).trim();

    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const tags = rawVal
        .slice(1, -1)
        .split(',')
        .map((t) => t.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
      entries.push({ key, value: rawVal, tags });
    } else {
      entries.push({
        key,
        value: rawVal.replace(/^["']|["']$/g, ''),
      });
    }
  }

  let offset = 0;
  for (let i = 0; i <= closingLine; i++) {
    offset += lines[i].length + 1;
  }

  return {
    entries,
    endLine: closingLine + 1,
    endOffset: Math.min(offset, markdown.length),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Converte Markdown em HTML rico estilo Obsidian:
 * KaTeX ($$ e $), Mermaid, Callouts (12 tipos), Tabelas GFM,
 * [[Wikilinks]], Highlight ==texto==, Tags #tag, Footnotes [^1] e Comentários %%...%%.
 */
export function renderRichMarkdownHtml(markdown: string): string {
  const fm = parseFrontmatter(markdown);
  let body = fm ? markdown.slice(fm.endOffset) : markdown;

  // Protege blocos de código antes de transformar sintaxes Obsidian
  const codeFences: string[] = [];
  body = body.replace(/```[\s\S]*?```/g, (match) => {
    const idx = codeFences.length;
    codeFences.push(match);
    return `@@CODEFENCE_${idx}@@`;
  });

  // Remove comentários Obsidian %%...%%
  body = body.replace(/%%[\s\S]*?%%/g, '');

  // Matemática em bloco $$...$$
  body = body.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    const html = katex.renderToString(expr.trim(), {
      displayMode: true,
      throwOnError: false,
    });
    return `<div class="lp-math-block">${html}</div>`;
  });

  // Matemática inline $...$
  body = body.replace(/(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g, (_m, expr: string) => {
    const html = katex.renderToString(expr.trim(), {
      displayMode: false,
      throwOnError: false,
    });
    return `<span class="lp-math-inline">${html}</span>`;
  });

  // [[Wikilinks]]
  body = body.replace(/\[\[([^[\]\n]+)\]\]/g, (_m, inner: string) => {
    const [target, alias] = inner.split('|').map((s) => s.trim());
    const label = alias || target;
    return `<a href="#" class="cm-lp-wikilink" data-wikilink="${escapeHtml(target)}">${escapeHtml(label)}</a>`;
  });

  // Highlight ==texto==
  body = body.replace(/==([^=\n]+)==/g, '<mark class="cm-lp-highlight">$1</mark>');

  // Footnotes [^1]
  body = body.replace(/\[\^([^\]\s]+)\]/g, '<span class="cm-lp-footnote">$1</span>');

  // Restaura blocos de código
  body = body.replace(/@@CODEFENCE_(\d+)@@/g, (_m, idxStr: string) => {
    return codeFences[Number(idxStr)] ?? '';
  });

  const renderer = new marked.Renderer();
  renderer.code = ({ text, lang }) => {
    if (lang?.toLowerCase() === 'mermaid') {
      return `<div class="lp-mermaid-card"><div class="lp-codeblock-header"><span class="lp-codeblock-lang">MERMAID</span></div><div class="lp-mermaid-stage" data-mermaid-src="${escapeHtml(text)}">Renderizando diagrama...</div></div>`;
    }
    const validLang = lang && hljs.getLanguage(lang) ? lang : undefined;
    const highlighted = validLang
      ? hljs.highlight(text, { language: validLang }).value
      : hljs.highlightAuto(text).value;
    const langBadge = lang
      ? `<div style="font-size:11px;color:var(--color-text-muted);margin-bottom:6px;text-transform:uppercase;">${escapeHtml(lang)}</div>`
      : '';
    return `<pre>${langBadge}<code class="hljs">${highlighted}</code></pre>`;
  };

  let html = marked.parse(body, {
    gfm: true,
    breaks: false,
    renderer,
  }) as string;

  // Estiliza Callouts (12 tipos Obsidian)
  html = html.replace(
    /<blockquote>\s*<p>\[!([a-zA-Z]+)\]([+-])?\s*([\s\S]*?)<\/p>([\s\S]*?)<\/blockquote>/gi,
    (_m, typeRaw: string, _fold: string, firstLine: string, rest: string) => {
      const { tone, label } = getCalloutTone(typeRaw);
      return `<div class="lp-callout-card tone-${tone}"><div class="lp-callout-head"><span class="lp-callout-head-left">${label}</span></div><div class="lp-callout-content"><p>${firstLine}</p>${rest}</div></div>`;
    }
  );

  return html;
}
