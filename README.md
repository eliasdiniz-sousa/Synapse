<div align="center">

<img src="Readme_img/synapse-banner.jpg" alt="Synapse — Local-First Knowledge Graph, Live Markdown, Plugins & Git Sync" width="100%" />

<br />

# Synapse

**Ambiente desktop local-first de conhecimento em Markdown Live Preview, Grafo 2D/3D/Radial, JSON Canvas, Meta Cofre SQLite + Git Sync, Hub de Projetos com IA e Sistema Completo de Plugins.**

[![Electron](https://img.shields.io/badge/Electron-35-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![CodeMirror 6](https://img.shields.io/badge/CodeMirror-6-D30707?style=for-the-badge&logo=codemirror&logoColor=white)](https://codemirror.net/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL%203D-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Vitest](https://img.shields.io/badge/Vitest-18%20Tests-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)](https://vitest.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-F7DF1E?style=for-the-badge)](LICENSE)
[![Wayland / Hyprland](https://img.shields.io/badge/Wayland-Hyprland%20%2F%20Omarchy-4DA3FF?style=for-the-badge&logo=linux&logoColor=white)](#)

<p align="center">
  <a href="#-sobre">Sobre</a> •
  <a href="#%EF%B8%8F-demonstração">Demonstração</a> •
  <a href="#-funcionalidades">Funcionalidades</a> •
  <a href="#-sistema-de-plugins">Plugins</a> •
  <a href="#%EF%B8%8F-instalação-e-pré-requisitos">Instalação</a> •
  <a href="#%EF%B8%8F-como-executar">Como Executar</a> •
  <a href="#-arquitetura-e-testes">Arquitetura & Testes</a>
</p>

</div>

---

## 📌 Sobre

O **Synapse** é um aplicativo desktop **local-first** construído em **Electron + TypeScript (strict)** para quem precisa de um Segundo Cérebro rápido, extensível e bonito — combinando edição Markdown estilo Obsidian, visualização espacial de conexões em **Grafo 2D, 3D e Radial**, quadros infinitos **JSON Canvas 1.0**, colaboração via **Git + banco SQLite `Data`**, gestão de projetos integrada ao **Antigravity CLI (`agy`)** e um **ecossistema completo de plugins em TypeScript, CSS e HTML**.

- **Problema que resolve:** centraliza notas técnicas, mapas mentais, bancos SQLite locais, versionamento Git visual e documentação viva de projetos em um único workspace modular e leve, sem depender de nuvem proprietária.
- **Para quem serve:** desenvolvedores, pesquisadores e usuários avançados (especialmente no **Arch Linux / Omarchy / Hyprland**, com suporte nativo a Wayland e hot-reload do tema do sistema).

---

## 🖥️ Demonstração

<div align="center">
  <img src="Readme_img/synapse-ecosystem.jpg" alt="Ecossistema Modular do Synapse" width="100%" />
  <br />
  <sub><em>Arquitetura modular do Synapse: Live Markdown, Grafo 2D/3D/Radial, JSON Canvas, Meta Cofre + Git, Plugins TS/CSS/HTML e Smart Projects AI.</em></sub>
</div>

<br />

<table>
  <tr>
    <td width="50%" align="center">
      <img src="Readme_img/screenshot-2026-12-10_17-20-28-synapse.png" alt="Grafo Interativo do Synapse" />
      <br />
      <strong>Grafo Interativo (2D / 3D / Radial)</strong><br />
      <sub>Física em tempo real, animação sequencial de surgimento, atualização incremental automática ao criar/ligar notas e navegação 3D FPS.</sub>
    </td>
    <td width="50%" align="center">
      <img src="Readme_img/screenshot-2026-12-10_17-20-50-synapse.png" alt="Painel Sobre o Cofre e Analytics" />
      <br />
      <strong>Sobre o Cofre & Analytics em Cache</strong><br />
      <sub>KPIs de documentos, conexões, palavras, tags, distribuição por pasta, contas locais e árvore Git horizontal interativa.</sub>
    </td>
  </tr>
</table>

---

## ✨ Funcionalidades

### 🗂️ Workspace, Cofres e Navegação
- **Janela Inicial de Cofres (estilo Obsidian):** na primeira abertura sem cofre cadastrado, abre um launcher dedicado para **criar um novo cofre** ou **abrir qualquer pasta existente**.
- **Menu Interativo de Cofres:** clique esquerdo em cada cofre na barra lateral para **Abrir cofre**, **Abrir terminal no cofre**, **Abrir direto no Grafo**, **Copiar caminho**, **Sair do cofre** ou **Remover da lista**.
- **Interface Frameless + Split View + Janelas Flutuantes:** arraste abas para dividir a tela em qualquer direção (`esquerda`, `direita`, `cima`, `baixo`), destaque abas em janelas flutuantes e use **zoom independente** (`Ctrl + Scroll`) para o documento e para a interface.

### ✍️ Editor Markdown Live Preview
- Motor **CodeMirror 6** com alternância instantânea entre **Live Preview**, **Leitura** e **Fonte**.
- Suporte a **Frontmatter YAML** (card visual), **Callouts** em 6 tons (`NOTE`, `TIP`, `WARNING`, `CAUTION` etc.), tabelas GFM, checklists clicáveis, blocos de código com **Highlight.js**, equações **KaTeX**, diagramas **Mermaid**, `[[Wikilinks]]` clicáveis e **Auto-save**.

### 🕸️ Grafo 2D, 3D e Radial
- **3 modos na mesma aba:** Física 2D, Layout **Radial** (top 5 hubs no anel interno + anel externo com arcos) e **Grafo 3D WebGL (Three.js)** com controles FPS (`WASD` + botão direito + zoom raycast apontado para o cursor).
- **Atualização incremental ao vivo:** sempre que novos arquivos ou conexões surgem no cofre (inclusive criados por agentes de IA), os novos nós brotam no grafo automaticamente sem reiniciar a simulação.
- Persiste a última dimensão usada e oferece seletor RGB, controle de rótulos, setas e parâmetros de física.

### 🎨 JSON Canvas, Imagens e Inspetor SQLite
- **JSON Canvas 1.0 (`.canvas`):** quadro infinito para cards de texto, notas `.md` embutidas com preview, imagens, grupos, conexões bezier em 7 cores, caneta livre, borracha e histórico de desfazer (`Ctrl+Z`).
- **Visualizador de Imagens:** zoom (`15%–600%`), pan por arraste e localização rápida no Grafo.
- **Inspetor SQLite (`Data`, `.sqlite`, `.sqlite3`, `.db`):** visualize tabelas e filtros direto no app, com mascaramento automático de hashes/salts e detecção de arquivos criptografados ou corrompidos.

### 🌿 Meta Cofre & Sincronização Git
- **Banco `Data` por cofre (`node:sqlite`):** contas locais (`scrypt`), rastreamento de autoria, histórico de pushes e verificação/reparo automático de integridade ao abrir o app.
- **Fluxo Git completo:** badge na barra superior com popover de arquivos pendentes no hover, modais de **Push** e **Branches** com cores personalizadas salvas em `Data`, **Árvore Git horizontal em SVG** com tooltip detalhado, **restauração para qualquer commit** (restaurar arquivos ou criar branch com *auto-stash*) e opção **Sair do modo Git** retornando ao cofre local sem apagar arquivos.

### 🚀 Hub de Projetos & Terminal Integrado
- **Create Project**, **Create Smart Project** (chat nativo integrado ao **Antigravity CLI `agy`** para gerar `VaultProj.md` e `Plan.md`) e **Importar Projeto** (selecione qualquer diretório do PC).
- Troca direta da pasta raiz de projetos, **Desconectar projeto** (mantém arquivos no PC) e **Deletar projeto** (com confirmação).
- **Terminal PTY embutido (`xterm.js`):** bridge PTY via Python 3 (sem dependência nativa `node-pty`), com cores sincronizadas ao tema ativo.

### 🎨 Temas Dinâmicos OKLCH
- 4 modos: **Sistema / Omarchy Live** (`colors.toml` / `vscode-theme.json`), **Escuro**, **Claro** e **JSON customizado** com hot-reload (exemplos em [`themes/midnight-synapse.json`](themes/midnight-synapse.json) e [`themes/nordic-cyan.json`](themes/nordic-cyan.json)) + sobrescrita individual por token RGB.

---

## 🧩 Sistema de Plugins

O Synapse possui um sistema completo de plugins em **TypeScript (`.ts`), CSS (`.css`) e HTML (`.html`)** com compilação automática em runtime, ativação/desativação sem reiniciar o app e instalação via **GitHub (`usuario/repo` ou URL)**, **`.zip`** ou **pasta local**.

- **Pasta de plugins no PC:** `~/.config/synapse/plugins/<id-do-plugin>/`
- **Gerenciamento:** **Configurações → Plugins** (ativar/desativar, recarregar, desinstalar, criar plugin de exemplo e abrir páginas dedicadas de configuração de cada plugin).
- **Liberdade para criadores (`ctx: SynapsePluginContext`):** botões e seções próprias na Activity Bar, botões na Titlebar, widgets na Sidebar, novos tipos de abas e janelas flutuantes, modificadores reativos de DOM (`ctx.dom.enhance`), estilos CSS, configurações persistidas (`ctx.settings`), leitura/escrita no cofre e atalhos globais.

```ts
// Exemplo mínimo de main.ts
export function activate(ctx: any) {
  ctx.ui.addTitlebarButton({
    id: 'hello-btn',
    title: 'Dizer olá',
    label: 'Olá',
    onClick: () => ctx.ui.showToast('Plugin rodando em TypeScript!', 'success'),
  });
}
```

> 📖 Consulte a documentação completa da API de plugins em [`docs/PLUGINS.md`](docs/PLUGINS.md).

---

## 🛠️ Tecnologias

| Camada | Stack |
| :--- | :--- |
| **Desktop & Runtime** | Electron 35 (`contextIsolation: true`, Wayland/Ozone auto), Node.js 20+ |
| **Linguagem & Build** | TypeScript 5.8 (`strict`), esbuild, Vitest 3 |
| **Editor Markdown** | CodeMirror 6, Marked, Highlight.js, KaTeX, Mermaid |
| **Visualização & Canvas** | Three.js (WebGL 3D), HTML5 Canvas 2D, JSON Canvas 1.0 |
| **Dados & Terminal** | `node:sqlite` (`DatabaseSync`), Git CLI, `@xterm/xterm` + `@xterm/addon-fit` (PTY Python 3) |
| **Estilos** | CSS3 modular com Design Tokens OKLCH em 3 camadas (`01-tokens.css` a `08-user-git-canvas.css`) |

---

## ⚙️ Instalação e Pré-Requisitos

### Pré-requisitos
- **Node.js 20+** (testado com Node.js v26)
- **Electron** (instalado via `npm install` ou binário do sistema no Arch Linux, ex.: `/usr/bin/electron43`)
- **Git** (para recursos de sincronização Git / Meta Cofre e instalação de plugins via GitHub)
- **Python 3** (opcional — necessário apenas para o terminal PTY embutido)
- **Antigravity CLI (`agy`)** (opcional — necessário apenas para o chat IA do *Create Smart Project*)

### Instalação
```bash
# Clone o repositório
git clone https://github.com/eliasdiniz-sousa/Synapse.git
cd Synapse

# Instale as dependências
npm install
```

---

## ▶️ Como Executar

```bash
# Compilar e abrir o Synapse em modo desenvolvimento
npm start

# Compilar apenas os bundles de produção (dist/)
npm run build

# Compilar em modo watch (recompila automaticamente ao salvar)
npm run watch

# Verificação estrita de tipos TypeScript
npm run typecheck
```

### Atalhos de Teclado Principais

| Atalho | Ação |
| :--- | :--- |
| `Ctrl+P` | Pesquisar documentos `.md` no cofre |
| `Ctrl+N` | Criar novo documento na pasta selecionada |
| `Ctrl+B` | Recolher / Mostrar navegador lateral de arquivos |
| `Ctrl+Shift+G` | Abrir aba de Visualização em Grafo |
| `Ctrl+Shift+T` | Abrir aba de Terminal integrado |
| `Ctrl+S` | Salvar documento imediatamente (além do Auto-save) |
| `Ctrl+1` / `Ctrl+2` / `Ctrl+3` / `Ctrl+,` | Alternar entre Painel, Projetos, Sobre e Configurações |
| `Ctrl+Wheel` / `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom contextual (documento no editor ou UI fora dele) |
| `Ctrl+Shift+Q` | Fechar aplicativo |

> Todos os atalhos principais podem ser personalizados em **Configurações → Atalhos de Teclado**.

---

## 📁 Arquitetura e Testes

```text
Synapse/
├── assets/                  # Logo oficial do app (logo.png)
├── docs/
│   ├── ARCHITECTURE.md      # Guia de extensibilidade e arquitetura
│   └── PLUGINS.md           # SDK completo para criação de plugins
├── scripts/
│   ├── build.mjs            # Empacotador esbuild (Main, Preload, Renderer JS/CSS)
│   └── dev.mjs              # Build + resolução do binário Electron
├── src/
│   ├── shared/              # Contratos TypeScript e 60+ canais IPC
│   ├── main/                # Processo principal, preload, ipc-router e 10 serviços
│   └── renderer/            # Shell, core (Store, EventBus, PluginRuntime), UI, estilos e 12 módulos
├── tests/
│   └── synapse.test.ts      # Suíte Vitest (18 testes automatizados)
└── themes/                  # Presets de temas .json (midnight-synapse, nordic-cyan)
```

### Executando os Testes

```bash
npm test
```

A suíte em [`tests/synapse.test.ts`](tests/synapse.test.ts) cobre **18 testes automatizados** abrangendo:
- Extração de `[[Wikilinks]]`, CRUD do cofre e geração de grafo
- Motor de temas (`dark`, `light`, `.json` customizado e Omarchy `colors.toml` / `vscode-theme.json`)
- Projetos sincronizados (criar, importar diretório externo, desconectar e deletar) + detecção inicial de cofre (`ConfigService`)
- Árvore de Split View, Frontmatter YAML e CodeMirror 6 Live Preview `StateField`
- Meta Cofre SQLite (`Data`), contas locais, analytics, inspeção SQLite e detecção de arquivos criptografados/corrompidos
- Git Sync (push/pull via repositório bare, restauração por commit e saída do modo Git)
- JSON Canvas (`.canvas`) e Sistema de Plugins (`PluginService`: transpilação TS, estado, settings e proteção contra path traversal)

> 📖 Veja detalhes de arquitetura em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## 🤝 Contribuição

Contribuições, sugestões e plugins da comunidade são bem-vindos!

1. Faça um fork do projeto e crie sua branch (`git checkout -b feat/minha-melhoria`).
2. Valide suas mudanças com `npm run typecheck`, `npm run build` e `npm test`.
3. Abra um Pull Request descrevendo claramente a motivação e o que foi testado.

---

## 📄 Licença

Este projeto está licenciado sob a **Licença MIT** — você pode usar, copiar, modificar, fazer forks e distribuir versões próprias livremente, desde que mantenha o aviso de copyright e os devidos créditos. Consulte o arquivo [`LICENSE`](LICENSE) para mais detalhes.

---

## 👤 Autor

Desenvolvido por **Elias**.
