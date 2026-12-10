# Arquitetura Modular do Synapse

Este documento foi escrito para que **Elias** e **outros agentes de IA** consigam entender, modificar e expandir o Synapse sem acoplamento ou efeitos colaterais.

## 1. Visão de Processos (Electron)

```text
src/
├── shared/                  # Contratos puros (sem dependência de Electron ou DOM)
│   ├── types.ts             # Todas as interfaces (Config, Vault, Grafo, Splits, Projetos, Temas)
│   └── ipc-channels.ts      # Constantes dos canais IPC
├── main/                    # Processo Principal (Node.js + acesso ao sistema de arquivos)
│   ├── main.ts              # Criação da janela frameless (Wayland/Hyprland ready)
│   ├── preload.ts           # Ponte segura contextBridge expondo window.synapse
│   ├── ipc-router.ts        # Roteamento IPC -> serviços
│   └── services/            # 1 arquivo por domínio (config, theme, vault, project, antigravity)
└── renderer/                # Interface HTML + CSS OKLCH + TypeScript modular
    ├── core/                # EventBus tipado, Store reativo, ThemeApplier e ModuleRegistry
    ├── styles/              # 7 folhas CSS separadas (tokens -> base -> shell -> features)
    ├── ui/                  # Primitivos reutilizáveis (icons, context-menu, modal, toast)
    └── modules/             # Módulos independentes por funcionalidade
        ├── activity-bar/
        ├── sidebar-panel/
        ├── workspace-tabs/
        ├── editor/
        ├── graph/
        ├── projects/
        └── settings/
```

## 2. Como Adicionar um Novo Tipo de Aba (ex.: Canvas, PDF, Kanban)

1. Adicione o novo identificador em `TabKind` no arquivo `src/shared/types.ts`.
2. Crie uma nova pasta em `src/renderer/modules/<seu-modulo>/` implementando a interface `TabViewController` (`mount(container)` e `dispose()`).
3. Registre a fábrica no `ModuleRegistry` (`src/renderer/core/module-registry.ts`):
   ```ts
   registry.registerTabView('seu-tipo', (tab, leafId) => new SeuController(tab, leafId));
   ```
4. Chame o registro dentro de `bootstrap()` em `src/renderer/main.ts`. O motor de Tabs e Tela Dividida (`workspace-tabs.ts`) passará a suportar arrastar, dividir e fechar a nova aba automaticamente.

## 3. Como Adicionar uma Nova Seção na Activity Bar

1. Inclua o ID da seção em `ActivitySection` (`src/shared/types.ts`).
2. Adicione um `<section id="section-<id>" class="app-section" hidden></section>` em `src/renderer/index.html`.
3. Registre o item via `registry.registerActivityItem(...)` em `src/renderer/modules/activity-bar/activity-bar.ts`.
4. Inicialize seu módulo em `src/renderer/main.ts`.

## 4. Como Adicionar um Novo Canal IPC

1. Declare a constante em `src/shared/ipc-channels.ts`.
2. Implemente a lógica pura em `src/main/services/`.
3. Registre `ipcMain.handle(...)` em `src/main/ipc-router.ts`.
4. Exponha o método tipado em `src/main/preload.ts` (`SynapseApi`).

## 5. Formato de Arquivo `.json` de Tema

Qualquer arquivo `.json` selecionado em **Configurações → Tema e Cores do Sistema** é monitorado ao vivo (`fs.watch`). Veja os exemplos prontos em `themes/midnight-synapse.json` e `themes/nordic-cyan.json`:

```json
{
  "name": "Meu Tema",
  "colors": {
    "bgBase": "#050912",
    "bgSurface": "#0a1020",
    "bgElevated": "#101930",
    "textPrimary": "#e8eef9",
    "accent": "#4da3ff",
    "graphNode": "#58a6ff",
    "graphEdge": "#28416e"
  }
}
```

Tokens omitidos são calculados automaticamente a partir de `bgBase`, `textPrimary` e `accent`. Formatos estilo Pywal/Base16 e VS Code também são mapeados automaticamente.
