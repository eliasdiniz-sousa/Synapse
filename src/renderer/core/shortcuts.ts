import type { ShortcutActionId, ShortcutMap } from '../../shared/types';

export interface ShortcutDefinition {
  id: ShortcutActionId;
  label: string;
  description: string;
  defaultCombo: string;
}

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  {
    id: 'openGraph',
    label: 'Abrir Grafo',
    description: 'Abre uma nova aba com a Visualização em Grafo 2D/3D.',
    defaultCombo: 'Ctrl+Shift+G',
  },
  {
    id: 'openProjects',
    label: 'Abrir Projetos',
    description: 'Alterna diretamente para o menu Projetos.',
    defaultCombo: 'Ctrl+2',
  },
  {
    id: 'closeApp',
    label: 'Fechar App',
    description: 'Encerra a janela do Synapse com segurança.',
    defaultCombo: 'Ctrl+Shift+Q',
  },
  {
    id: 'openTerminal',
    label: 'Abrir Terminal',
    description: 'Abre uma nova aba de Terminal integrado dentro do Synapse.',
    defaultCombo: 'Ctrl+Shift+T',
  },
  {
    id: 'searchDocuments',
    label: 'Pesquisar Documentos',
    description: 'Abre a janela de busca rápida de arquivos .md do cofre.',
    defaultCombo: 'Ctrl+P',
  },
  {
    id: 'newDocument',
    label: 'Novo Documento',
    description: 'Cria um novo arquivo .md na pasta selecionada.',
    defaultCombo: 'Ctrl+N',
  },
  {
    id: 'toggleSidebar',
    label: 'Recolher / Mostrar Painel Lateral',
    description: 'Alterna a visibilidade da árvore de pastas do cofre.',
    defaultCombo: 'Ctrl+B',
  },
  {
    id: 'openSettings',
    label: 'Abrir Configurações',
    description: 'Vai direto para o menu Configurações do Synapse.',
    defaultCombo: 'Ctrl+,',
  },
];

export function getDefaultShortcuts(): ShortcutMap {
  const map = {} as ShortcutMap;
  for (const def of SHORTCUT_DEFINITIONS) {
    map[def.id] = def.defaultCombo;
  }
  return map;
}

function normalizeKeyName(key: string): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return null;
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function formatKeyboardEvent(ev: KeyboardEvent): string | null {
  const keyName = normalizeKeyName(ev.key);
  if (!keyName) return null;

  const parts: string[] = [];
  if (ev.ctrlKey || ev.metaKey) parts.push('Ctrl');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey) parts.push('Shift');
  parts.push(keyName);
  return parts.join('+');
}

export function matchesShortcut(ev: KeyboardEvent, combo: string): boolean {
  if (!combo || !combo.trim()) return false;
  const formatted = formatKeyboardEvent(ev);
  if (!formatted) return false;
  return formatted.toLowerCase() === combo.trim().toLowerCase();
}
