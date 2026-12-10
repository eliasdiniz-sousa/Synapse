# Sistema de Plugins do Synapse (TypeScript, CSS e HTML)

O Synapse possui um sistema completo de plugins em **TypeScript (`.ts`), CSS (`.css`) e HTML (`.html`)** com compilação automática em runtime, ativação/desativação instantânea (sem reiniciar o app) e instalação via **GitHub**, **URL `.zip`** ou **pasta local**.

Os plugins ficam salvos em `~/.config/synapse/plugins/<id-do-plugin>/` e podem ser gerenciados em **Configurações → Plugins**.

---

## 1. Estrutura de um Plugin

```text
meu-plugin/
├── manifest.json   # Obrigatório
├── main.ts         # Obrigatório (ou main.js)
├── styles.css      # Opcional (injetado automaticamente)
└── view.html       # Opcional (disponível em ctx.templateHtml)
```

### `manifest.json`
```json
{
  "id": "meu-plugin",
  "name": "Meu Plugin",
  "version": "1.0.0",
  "author": "Seu Nome",
  "description": "Descrição curta do plugin.",
  "main": "main.ts",
  "styles": "styles.css",
  "template": "view.html"
}
```

---

## 2. Ciclo de Vida (`main.ts`)

Exporte `activate(ctx)` (e opcionalmente `deactivate()`):

```ts
export function activate(ctx: any) {
  ctx.ui.showToast('Plugin ativado!', 'success');

  return () => {
    // Cleanup opcional ao desativar
  };
}

export function deactivate() {
  // Limpeza adicional opcional
}
```

---

## 3. API Completa (`ctx: SynapsePluginContext`)

- **UI e Menus:**
  - `ctx.ui.addActivityBarItem({ id, label, iconSvg?, position?, shortcutHint?, onClick?, mountSection? })` — Adiciona botão na barra lateral esquerda (Activity Bar) e cria uma seção própria (`mountSection(sectionEl)`).
  - `ctx.ui.addTitlebarButton({ id, title, label?, iconSvg?, onClick })` — Adiciona botão na barra superior (Titlebar).
  - `ctx.ui.addSidebarWidget({ id, position?, mount })` — Injeta widget no topo ou rodapé do painel lateral do cofre.
  - `ctx.ui.showToast(msg, variant?)`, `ctx.ui.openModal(...)`, `ctx.ui.confirm(...)`, `ctx.ui.prompt(...)`.
- **Abas e Janelas Flutuantes:**
  - `ctx.workspace.registerTabType(tabType, (container, tab) => cleanup?)`
  - `ctx.workspace.openTab({ type, title, data?, inNewTab? })`
  - `ctx.workspace.openFloatingWindow({ title, width?, height?, mount })`
- **Modificação de Janelas/DOM Existentes:**
  - `ctx.dom.enhance(selector, (el) => cleanup?)` — Observa dinamicamente elementos do app via `MutationObserver` para modificar ou adicionar botões em janelas existentes.
  - `ctx.dom.query(selector)` / `ctx.dom.queryAll(selector)`
- **Estilos e Assets:**
  - `ctx.styles.add(css)` — Injeta CSS dinâmico (removido automaticamente ao desativar).
  - `ctx.templateHtml` / `await ctx.readAsset('arquivo.html')`
- **Configurações do Plugin:**
  - `ctx.settings.get(key, fallback)` / `await ctx.settings.set(key, value)` / `ctx.settings.getAll()`
  - `ctx.settings.registerPanel({ title?, mount })` — Adiciona painel de configurações próprio em **Configurações → Plugins**.
- **Cofre, Eventos e Atalhos:**
  - `ctx.vault` (`getSnapshot`, `readDocument`, `writeDocument`, `createDocument`, `getGraph`, `openMarkdown`)
  - `ctx.events.on(event, handler)`
  - `ctx.commands.register({ id, label, shortcut?, run })`
  - `ctx.app` (`getConfig`, `getTheme`, `setSection`)
