import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  SmartChatTurnInput,
  SmartChatTurnResult,
  SynapseConfig,
} from '../../shared/types';

function findAgyInDir(dir: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const direct = path.join(dir, 'agy');
  if (fs.existsSync(direct)) return direct;
  const binSub = path.join(dir, 'bin', 'agy');
  if (fs.existsSync(binSub)) return binSub;
  return null;
}

export class AntigravityService {
  public resolveBinary(config: SynapseConfig): string | null {
    const custom = config.antigravityBinary?.trim();
    if (custom && custom !== 'auto') {
      return custom;
    }

    const home = os.homedir();
    const candidates = [
      path.join(home, '.local', 'share', 'mise', 'shims', 'agy'),
      path.join(home, '.local', 'share', 'mise', 'installs', 'antigravity-cli', 'latest', 'agy'),
      path.join(home, '.local', 'share', 'mise', 'installs', 'antigravity-cli', 'latest', 'bin', 'agy'),
      path.join(home, '.gemini', 'antigravity-cli', 'bin', 'agy'),
      '/usr/local/bin/agy',
      '/usr/bin/agy',
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }

    // Varre versoes instaladas via mise caso 'latest' nao seja symlink direto
    const miseInstalls = path.join(
      home,
      '.local',
      'share',
      'mise',
      'installs',
      'antigravity-cli'
    );
    if (fs.existsSync(miseInstalls)) {
      try {
        const entries = fs.readdirSync(miseInstalls, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            const found = findAgyInDir(path.join(miseInstalls, entry.name));
            if (found) return found;
          }
        }
      } catch {
        // Ignora
      }
    }

    // Verifica no PATH atual
    const pathDirs = (process.env.PATH ?? '').split(path.delimiter);
    for (const dir of pathDirs) {
      if (!dir) continue;
      const full = path.join(dir, 'agy');
      if (fs.existsSync(full)) return full;
    }

    return null;
  }

  public checkCliStatus(config: SynapseConfig): {
    available: boolean;
    binaryPath: string | null;
  } {
    const bin = this.resolveBinary(config);
    return {
      available: Boolean(bin),
      binaryPath: bin,
    };
  }

  private buildPrompt(input: SmartChatTurnInput): string {
    const transcript = input.history
      .map((m) => {
        const speaker =
          m.role === 'user'
            ? 'Usuario (Elias)'
            : m.role === 'assistant'
              ? 'Arquiteto Antigravity'
              : 'Sistema';
        return `${speaker}: ${m.content}`;
      })
      .join('\n\n');

    if (input.generateDocsNow) {
      return [
        `Voce e o arquiteto de software do Synapse auxiliando Elias na criacao do projeto "${input.projectName}".`,
        `A IA escolhida por Elias para implementar o projeto seguindo o plano sera: "${input.targetAi}".`,
        `Diretorio raiz do codigo no PC: ${input.pcPath}`,
        input.vaultFolderPath
          ? `Diretorio complementar de notas no Cofre: ${input.vaultFolderPath}`
          : '',
        '',
        'Historico completo da conversa ate agora:',
        transcript || '(Sem mensagens anteriores)',
        input.userMessage ? `\nMensagem adicional final de Elias: ${input.userMessage}` : '',
        '',
        'TAREFA OBRIGATORIA AGORA:',
        'Gere os dois documentos finais em Portugues (BR) com altissima qualidade, clareza modular e zero enrolacao, exatamente dentro das tags XML abaixo:',
        '',
        '<VAULT_PROJ_MD>',
        '(Conteudo Markdown completo do arquivo VaultProj.md com frontmatter YAML enxuto, visao geral do projeto, problema resolvido, stack tecnologica, arquitetura de modulos e funcionalidades principais)',
        '</VAULT_PROJ_MD>',
        '',
        '<PLAN_MD>',
        `(Conteudo Markdown completo do arquivo Plan.md estruturado especificamente para que o agente "${input.targetAi}" execute o projeto do zero ao fim: objetivo, regras arquiteturais e de modularidade, estrutura de pastas proposta, especificacao detalhada de cada funcionalidade/menu, etapas ordenadas de implementacao e criterios de verificacao/testes)`,
        '</PLAN_MD>',
        '',
        '<CHAT_SUMMARY>',
        '(Uma resposta curta e direta para Elias no chat avisando que VaultProj.md e Plan.md foram criados e resumindo em 3-4 linhas o que ficou definido)',
        '</CHAT_SUMMARY>',
      ]
        .filter(Boolean)
        .join('\n');
    }

    return [
      `Voce esta conversando com Elias dentro do "Create Smart Project" do aplicativo Synapse para projetar "${input.projectName}".`,
      `Agente de IA alvo que executara o futuro Plan.md: "${input.targetAi}".`,
      '',
      'Historico da conversa:',
      transcript || '(Inicio da conversa)',
      '',
      `Nova mensagem de Elias: ${input.userMessage}`,
      '',
      'Instrucoes:',
      '1. Responda sempre em Portugues (BR), de forma objetiva, amigavel e tecnica.',
      '2. Ajude Elias a refinar a ideia, sugira boas escolhas modulares e faca perguntas pontuais caso falte algum detalhe importante (stack, interface, fluxos).',
      '3. Se Elias pedir explicitamente nesta mensagem para ja criar/gerar os arquivos finais (VaultProj.md e Plan.md), inclua tambem os blocos <VAULT_PROJ_MD>...</VAULT_PROJ_MD> e <PLAN_MD>...</PLAN_MD> alem da sua resposta normal.',
      '4. Nao execute comandos destrutivos; apenas responda o texto.',
    ].join('\n');
  }

  private runCliPrint(
    binaryPath: string,
    prompt: string,
    cwd: string,
    model: string
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const args = ['-p', prompt, '--disable-slash-commands'];
      if (model && model.trim()) {
        args.push('--model', model.trim());
      }

      const child = spawn(binaryPath, args, {
        cwd: fs.existsSync(cwd) ? cwd : os.homedir(),
        env: {
          ...process.env,
          NO_COLOR: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf-8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf-8');
      });

      const timeout = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error('Tempo limite excedido aguardando resposta do Antigravity CLI.'));
      }, 150_000);

      child.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });

      child.on('close', (code) => {
        clearTimeout(timeout);
        if (code === 0 && stdout.trim()) {
          resolve(stdout.trim());
        } else if (stdout.trim()) {
          resolve(stdout.trim());
        } else {
          reject(
            new Error(
              stderr.trim() || `Antigravity CLI encerrou com codigo ${code ?? -1}.`
            )
          );
        }
      });
    });
  }

  private buildFallbackDocuments(input: SmartChatTurnInput): {
    vaultProj: string;
    plan: string;
  } {
    const today = new Date().toISOString().slice(0, 10);
    const userNotes = [
      ...input.history.filter((m) => m.role === 'user').map((m) => m.content),
      input.userMessage,
    ]
      .filter(Boolean)
      .join('\n\n');

    const summaryText =
      userNotes.trim() || `Especificacao inicial do projeto ${input.projectName}.`;

    const vaultProj = [
      '---',
      'tipo: projeto',
      'tags: [projeto, arquitetura, ativo]',
      `resumo: Visao geral e arquitetura do projeto ${input.projectName}`,
      `atualizado_em: ${today}`,
      '---',
      '',
      `# ${input.projectName}`,
      '',
      '## Visao Geral',
      '',
      summaryText,
      '',
      '## Diretorios',
      `- **Raiz do Projeto (PC):** \`${input.pcPath}\``,
      input.vaultFolderPath
        ? `- **Notas no Cofre:** \`${input.vaultFolderPath}\``
        : '',
      '',
    ]
      .filter(Boolean)
      .join('\n');

    const plan = [
      `# Plano de Implementacao — ${input.projectName}`,
      '',
      `> **Agente Executor Alvo:** ${input.targetAi}`,
      `> **Data:** ${today}`,
      '',
      '## 1. Contexto e Requisitos Descritos por Elias',
      '',
      summaryText,
      '',
      '## 2. Diretrizes de Codigo e Arquitetura',
      '- Codigo limpo, modular, tipado e legivel para humanos e agentes de IA.',
      '- Separacao clara de responsabilidades entre dados, regras de negocio e interface.',
      '- Validacao real com build e testes antes de concluir.',
      '',
      '## 3. Etapas Recomendadas para a IA Executar',
      '1. Analisar requisitos acima e confirmar decisoes abertas se houver.',
      '2. Estruturar o esqueleto modular do projeto e configuracoes de build.',
      '3. Implementar os servicos centrais e modelos de dados.',
      '4. Construir a interface e fluxos de interacao.',
      '5. Criar testes automatizados, validar build e documentar no `README.md`.',
      '',
    ].join('\n');

    return { vaultProj, plan };
  }

  public async runSmartChatTurn(
    config: SynapseConfig,
    input: SmartChatTurnInput
  ): Promise<SmartChatTurnResult> {
    const vaultProjPath = path.join(input.pcPath, 'VaultProj.md');
    const planPath = path.join(input.pcPath, 'Plan.md');
    const binary = this.resolveBinary(config);

    if (!binary) {
      if (input.generateDocsNow) {
        const fallback = this.buildFallbackDocuments(input);
        fs.mkdirSync(input.pcPath, { recursive: true });
        fs.writeFileSync(vaultProjPath, fallback.vaultProj, 'utf-8');
        fs.writeFileSync(planPath, fallback.plan, 'utf-8');
        return {
          reply:
            'O binario `agy` nao foi localizado automaticamente, entao gerei `VaultProj.md` e `Plan.md` estruturados diretamente a partir das suas anotacoes do chat. Voce pode configurar o caminho do CLI em Configuracoes se desejar.',
          generatedVaultProj: true,
          generatedPlan: true,
          vaultProjPath,
          planPath,
          cliAvailable: false,
        };
      }

      return {
        reply:
          'Nao encontrei o executavel `agy` no caminho padrao, mas suas ideias estao registradas aqui na conversa! Continue descrevendo o projeto e clique em **Gerar VaultProj.md & Plan.md** quando quiser consolidar os arquivos (ou ajuste o caminho do Antigravity CLI em Configuracoes).',
        generatedVaultProj: false,
        generatedPlan: false,
        vaultProjPath,
        planPath,
        cliAvailable: false,
      };
    }

    try {
      const prompt = this.buildPrompt(input);
      const rawOutput = await this.runCliPrint(
        binary,
        prompt,
        input.pcPath,
        input.model || config.antigravityDefaultModel || 'gemini-4-hydrogen'
      );

      const vaultMatch = /<VAULT_PROJ_MD>([\s\S]*?)<\/VAULT_PROJ_MD>/i.exec(
        rawOutput
      );
      const planMatch = /<PLAN_MD>([\s\S]*?)<\/PLAN_MD>/i.exec(rawOutput);
      const summaryMatch = /<CHAT_SUMMARY>([\s\S]*?)<\/CHAT_SUMMARY>/i.exec(
        rawOutput
      );

      let generatedVaultProj = false;
      let generatedPlan = false;

      fs.mkdirSync(input.pcPath, { recursive: true });

      if (vaultMatch?.[1]?.trim()) {
        fs.writeFileSync(vaultProjPath, vaultMatch[1].trim() + '\n', 'utf-8');
        generatedVaultProj = true;
      }
      if (planMatch?.[1]?.trim()) {
        fs.writeFileSync(planPath, planMatch[1].trim() + '\n', 'utf-8');
        generatedPlan = true;
      }

      if (input.generateDocsNow && (!generatedVaultProj || !generatedPlan)) {
        const fallback = this.buildFallbackDocuments(input);
        if (!generatedVaultProj) {
          fs.writeFileSync(vaultProjPath, fallback.vaultProj, 'utf-8');
          generatedVaultProj = true;
        }
        if (!generatedPlan) {
          fs.writeFileSync(
            planPath,
            rawOutput.trim() ? `${rawOutput.trim()}\n` : fallback.plan,
            'utf-8'
          );
          generatedPlan = true;
        }
      }

      const cleanedReply = summaryMatch?.[1]?.trim()
        ? summaryMatch[1].trim()
        : rawOutput
            .replace(/<VAULT_PROJ_MD>[\s\S]*?<\/VAULT_PROJ_MD>/gi, '')
            .replace(/<PLAN_MD>[\s\S]*?<\/PLAN_MD>/gi, '')
            .replace(/<CHAT_SUMMARY>[\s\S]*?<\/CHAT_SUMMARY>/gi, '')
            .trim() ||
          'Documentos `VaultProj.md` e `Plan.md` gerados na raiz do projeto!';

      return {
        reply: cleanedReply,
        generatedVaultProj,
        generatedPlan,
        vaultProjPath,
        planPath,
        cliAvailable: true,
      };
    } catch (err) {
      if (input.generateDocsNow) {
        const fallback = this.buildFallbackDocuments(input);
        fs.mkdirSync(input.pcPath, { recursive: true });
        fs.writeFileSync(vaultProjPath, fallback.vaultProj, 'utf-8');
        fs.writeFileSync(planPath, fallback.plan, 'utf-8');
        return {
          reply: `Houve um erro ao consultar o Antigravity CLI (${(err as Error).message}), mas salvei \`VaultProj.md\` e \`Plan.md\` estruturados com tudo o que voce descreveu para nao perder nada.`,
          generatedVaultProj: true,
          generatedPlan: true,
          vaultProjPath,
          planPath,
          cliAvailable: true,
          error: (err as Error).message,
        };
      }

      return {
        reply: `Nao consegui resposta imediata do Antigravity CLI (${(err as Error).message}). Voce pode continuar descrevendo o projeto aqui e clicar em **Gerar VaultProj.md & Plan.md** a qualquer momento.`,
        generatedVaultProj: false,
        generatedPlan: false,
        vaultProjPath,
        planPath,
        cliAvailable: true,
        error: (err as Error).message,
      };
    }
  }
}
