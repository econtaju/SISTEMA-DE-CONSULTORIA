#!/usr/bin/env -S npx tsx
import fs from 'fs';
import os from 'os';
import path from 'path';

const CLI_VERSION = '1.0.0';
const CONFIG_DIR = path.join(os.homedir(), '.consultoria-cli');
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');

interface CliConfig {
  baseUrl: string;
  token: string;
  updatedAt: string;
}

function loadConfig(): CliConfig | null {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return null;
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as CliConfig;
  } catch {
    return null;
  }
}

function saveConfig(cfg: CliConfig): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function clearConfig(): void {
  if (fs.existsSync(CONFIG_PATH)) {
    fs.unlinkSync(CONFIG_PATH);
  }
}

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (tok === '-h') {
      flags.help = true;
    } else if (tok === '-v') {
      flags.version = true;
    } else {
      positionals.push(tok);
    }
  }
  return { positionals, flags };
}

function printHelp() {
  console.log(`
BPH Consultoria CLI v${CLI_VERSION}
Interface de linha de comando para consulta, simulação e operação autorizada via API v1.

USO:
  consultoria <comando> [subcomando] [opções]

AUTENTICAÇÃO & STATUS:
  consultoria login --url <URL> --token <TOKEN>        Autenticar com token de integração (bph_int_...)
  consultoria login --url <URL> --email <E> --senha <S> Autenticar com usuário e senha
  consultoria logout                                   Encerrar sessão local
  consultoria status                                   Verificar conexão, identidade e permissões

EMPRESAS & CONTEXTO:
  consultoria empresas listar [--status ativo]
  consultoria empresas buscar --nome "Termo"
  consultoria empresas consultar --empresa <ID>
  consultoria empresas criar --nome "Nome Fantasia" [--segmento "..."] [--dry-run]
  consultoria contexto --empresa <ID> [--detalhe summary|full] [--ano 2026]

INDICADORES & LANÇAMENTOS:
  consultoria indicadores consultar --empresa <ID> [--ano 2026]
  consultoria lancamentos listar --empresa <ID> [--ano 2026] [--mes 11]
  consultoria lancamentos criar --empresa <ID> --codigo <COD> --ano <YYYY> --mes <M> --valor <N> [--dry-run]

RAIO-X, SIMULAÇÕES, OKRs, BSC, DIAGNÓSTICOS, ACOMPANHAMENTOS & RELATÓRIOS:
  consultoria raiox consultar --empresa <ID>
  consultoria simulacoes listar --empresa <ID>
  consultoria simulacoes executar --empresa <ID> --codigo <COD> --modo delta_pct --valor <N> [--salvar] [--dry-run]
  consultoria okrs listar --empresa <ID>
  consultoria okrs riscos --empresa <ID>
  consultoria okrs criar-objetivo --empresa <ID> --nome "Objetivo" [--perspectiva financeira] [--dry-run]
  consultoria okrs atualizar-meta --empresa <ID> --meta <ID> --atual <N> [--dry-run]
  consultoria bsc consultar --empresa <ID>
  consultoria diagnosticos listar --empresa <ID> [--criticos]
  consultoria diagnosticos criar --empresa <ID> --titulo "Gargalo" [--area Financeiro] [--dry-run]
  consultoria acompanhamentos listar --empresa <ID>
  consultoria acompanhamentos registrar --empresa <ID> --titulo "Reunião Mensal" [--dry-run]
  consultoria acoes listar --empresa <ID> [--atrasadas]
  consultoria acoes criar --empresa <ID> --titulo "Ação" [--responsavel "..."] [--prazo YYYY-MM-DD] [--dry-run]
  consultoria acoes atualizar --empresa <ID> --acao <ID> --status done [--progresso 100] [--dry-run]
  consultoria relatorios executivo --empresa <ID> [--ano 2026]

OPÇÕES GLOBAIS:
  --json         Saída estruturada em JSON (ideal para agentes de IA e automações)
  --dry-run      Simula operações de escrita sem enviar alterações ao servidor
  --url <URL>    Sobrescreve URL base da API (ou variável CONSULTORIA_API_URL)
  --token <TOK>  Sobrescreve token (ou variável CONSULTORIA_API_TOKEN)
  --help, -h     Exibe esta ajuda
  --version, -v  Exibe a versão da CLI
`);
}

function getConnection(flags: Record<string, string | boolean>): { baseUrl: string; token: string } {
  const cfg = loadConfig();
  const baseUrl = String(
    (typeof flags.url === 'string' && flags.url) ||
      process.env.CONSULTORIA_API_URL ||
      cfg?.baseUrl ||
      'http://localhost:3000'
  ).replace(/\/+$/, '');
  const token = String(
    (typeof flags.token === 'string' && flags.token) ||
      process.env.CONSULTORIA_API_TOKEN ||
      cfg?.token ||
      ''
  ).trim();
  return { baseUrl, token };
}

async function apiRequest(
  baseUrl: string,
  token: string,
  method: string,
  apiPath: string,
  body?: unknown
): Promise<unknown> {
  if (!token) {
    throw new Error('Não autenticado. Execute "consultoria login --url <URL> --token <TOKEN>" primeiro.');
  }
  const url = `${baseUrl}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Client-Channel': 'cli',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // plain text
  }

  if (!res.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `HTTP ${res.status}: ${text.slice(0, 200)}`;
    throw new Error(errMsg);
  }
  return parsed;
}

function printOutput(data: unknown, asJson: boolean, humanTitle?: string) {
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (humanTitle) {
    console.log(`\n=== ${humanTitle} ===`);
  }
  console.log(JSON.stringify(data, null, 2));
}

function requireEmpresaId(flags: Record<string, string | boolean>): number {
  const raw = flags.empresa ?? flags.companyId;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error('Informe o ID da empresa com --empresa <ID>.');
  }
  return n;
}

export async function runCli(argv: string[]): Promise<number> {
  const { positionals, flags } = parseCliArgs(argv);
  const asJson = Boolean(flags.json);
  const dryRun = Boolean(flags['dry-run']);

  if (flags.version) {
    console.log(`consultoria v${CLI_VERSION}`);
    return 0;
  }
  if (flags.help || positionals.length === 0) {
    printHelp();
    return 0;
  }

  const [cmd, sub] = positionals;

  try {
    if (cmd === 'login') {
      const baseUrl = String(
        (typeof flags.url === 'string' && flags.url) ||
          process.env.CONSULTORIA_API_URL ||
          'http://localhost:3000'
      ).replace(/\/+$/, '');

      let token = typeof flags.token === 'string' ? flags.token.trim() : '';
      if (!token && typeof flags.email === 'string' && typeof flags.senha === 'string') {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: flags.email, password: flags.senha }),
        });
        const data = (await res.json()) as { token?: string; error?: string };
        if (!res.ok || !data.token) {
          throw new Error(data.error || 'Falha ao autenticar com email e senha.');
        }
        token = data.token;
      }

      if (!token) {
        throw new Error('Informe --token <bph_int_...> ou --email <email> --senha <senha>.');
      }

      const me = await apiRequest(baseUrl, token, 'GET', '/api/v1/me');
      saveConfig({ baseUrl, token, updatedAt: new Date().toISOString() });
      printOutput({ authenticated: true, baseUrl, principal: me }, asJson, 'Login realizado com sucesso');
      return 0;
    }

    if (cmd === 'logout') {
      clearConfig();
      printOutput({ loggedOut: true }, asJson, 'Sessão encerrada');
      return 0;
    }

    const { baseUrl, token } = getConnection(flags);

    if (cmd === 'status') {
      const [health, me] = await Promise.all([
        fetch(`${baseUrl}/api/v1/health`).then((r) => r.json()),
        token ? apiRequest(baseUrl, token, 'GET', '/api/v1/me').catch((e) => ({ error: e.message })) : null,
      ]);
      printOutput({ cliVersion: CLI_VERSION, baseUrl, authenticated: Boolean(token), health, me }, asJson, 'Status da CLI');
      return 0;
    }

    if (cmd === 'empresas') {
      if (sub === 'listar' || !sub) {
        const q = flags.status ? `?status=${encodeURIComponent(String(flags.status))}` : '';
        const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies${q}`);
        printOutput(data, asJson, 'Empresas');
        return 0;
      }
      if (sub === 'buscar') {
        const nome = String(flags.nome || flags.q || '');
        const data = await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/v1/companies?search=${encodeURIComponent(nome)}`
        );
        printOutput(data, asJson, `Busca de empresas: "${nome}"`);
        return 0;
      }
      if (sub === 'consultar') {
        const id = requireEmpresaId(flags);
        const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}`);
        printOutput(data, asJson, `Empresa #${id}`);
        return 0;
      }
      if (sub === 'criar') {
        const payload = {
          tradeName: String(flags.nome || ''),
          legalName: String(flags.razao || flags.nome || ''),
          segment: typeof flags.segmento === 'string' ? flags.segmento : undefined,
          cnpj: typeof flags.cnpj === 'string' ? flags.cnpj : undefined,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'POST', path: '/api/v1/companies', payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'POST', '/api/v1/companies', payload);
        printOutput(data, asJson, 'Empresa criada');
        return 0;
      }
    }

    if (cmd === 'contexto') {
      const id = requireEmpresaId(flags);
      const params = new URLSearchParams();
      if (flags.ano) params.set('year', String(flags.ano));
      if (flags.detalhe) params.set('detail', String(flags.detalhe));
      if (flags.modulos) params.set('modules', String(flags.modulos));
      const qs = params.toString() ? `?${params.toString()}` : '';
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/context${qs}`);
      printOutput(data, asJson, `Contexto Consolidado — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'indicadores') {
      const id = requireEmpresaId(flags);
      const qs = flags.ano ? `?year=${encodeURIComponent(String(flags.ano))}` : '';
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/indicators${qs}`);
      printOutput(data, asJson, `Indicadores — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'lancamentos') {
      const id = requireEmpresaId(flags);
      if (sub === 'criar') {
        const payload = {
          indicatorCode: String(flags.codigo || ''),
          year: Number(flags.ano || new Date().getFullYear()),
          month: Number(flags.mes),
          value: Number(flags.valor),
          notes: typeof flags.obs === 'string' ? flags.obs : undefined,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'POST', path: `/api/v1/companies/${id}/entries`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'POST', `/api/v1/companies/${id}/entries`, payload);
        printOutput(data, asJson, 'Lançamento salvo');
        return 0;
      }
      const params = new URLSearchParams();
      if (flags.ano) params.set('year', String(flags.ano));
      if (flags.mes) params.set('month', String(flags.mes));
      const qs = params.toString() ? `?${params.toString()}` : '';
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/entries${qs}`);
      printOutput(data, asJson, `Lançamentos — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'raiox') {
      const id = requireEmpresaId(flags);
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/raiox`);
      printOutput(data, asJson, `Raio-X — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'simulacoes') {
      const id = requireEmpresaId(flags);
      if (sub === 'executar') {
        const payload = {
          baseYear: flags.ano ? Number(flags.ano) : undefined,
          baseMonth: flags.mes ? Number(flags.mes) : undefined,
          adjustments: [
            {
              indicatorCode: String(flags.codigo || ''),
              mode: String(flags.modo || 'delta_pct'),
              value: Number(flags.valor || 0),
            },
          ],
          saveAsScenario: Boolean(flags.salvar),
          scenarioName: typeof flags.nome === 'string' ? flags.nome : undefined,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'POST', path: `/api/v1/companies/${id}/simulations/run`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'POST', `/api/v1/companies/${id}/simulations/run`, payload);
        printOutput(data, asJson, `Resultado da Simulação — Empresa #${id}`);
        return 0;
      }
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/simulations`);
      printOutput(data, asJson, `Simulações — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'okrs') {
      const id = requireEmpresaId(flags);
      if (sub === 'riscos') {
        const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/okrs?onlyAtRisk=true`);
        printOutput(data, asJson, `OKRs em Risco — Empresa #${id}`);
        return 0;
      }
      if (sub === 'criar-objetivo') {
        const payload = {
          name: String(flags.nome || ''),
          perspective: String(flags.perspectiva || 'financeira'),
          ownerName: typeof flags.responsavel === 'string' ? flags.responsavel : undefined,
          dueDate: typeof flags.prazo === 'string' ? flags.prazo : undefined,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'POST', path: `/api/v1/companies/${id}/objectives`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'POST', `/api/v1/companies/${id}/objectives`, payload);
        printOutput(data, asJson, 'Objetivo criado');
        return 0;
      }
      if (sub === 'atualizar-meta') {
        const goalId = Number(flags.meta);
        const payload = {
          currentValue: flags.atual !== undefined ? Number(flags.atual) : undefined,
          targetValue: flags.alvo !== undefined ? Number(flags.alvo) : undefined,
          status: typeof flags.status === 'string' ? flags.status : undefined,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'PATCH', path: `/api/v1/companies/${id}/goals/${goalId}`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'PATCH', `/api/v1/companies/${id}/goals/${goalId}`, payload);
        printOutput(data, asJson, 'Meta atualizada');
        return 0;
      }
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/okrs`);
      printOutput(data, asJson, `OKRs — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'bsc') {
      const id = requireEmpresaId(flags);
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/bsc`);
      printOutput(data, asJson, `BSC — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'diagnosticos') {
      const id = requireEmpresaId(flags);
      if (sub === 'criar') {
        const payload = {
          title: String(flags.titulo || ''),
          area: typeof flags.area === 'string' ? flags.area : 'Financeiro',
          gravity: flags.g ? Number(flags.g) : 3,
          urgency: flags.u ? Number(flags.u) : 3,
          impact: flags.t ? Number(flags.t) : 3,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'POST', path: `/api/v1/companies/${id}/diagnostics`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'POST', `/api/v1/companies/${id}/diagnostics`, payload);
        printOutput(data, asJson, 'Diagnóstico criado');
        return 0;
      }
      const qs = flags.criticos ? '?onlyCritical=true' : '';
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/diagnostics${qs}`);
      printOutput(data, asJson, `Diagnósticos — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'acompanhamentos') {
      const id = requireEmpresaId(flags);
      if (sub === 'registrar') {
        const payload = {
          title: String(flags.titulo || ''),
          meetingDate: typeof flags.data === 'string' ? flags.data : undefined,
          decisions: typeof flags.decisoes === 'string' ? flags.decisoes : undefined,
          recommendations: typeof flags.recomendacoes === 'string' ? flags.recomendacoes : undefined,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'POST', path: `/api/v1/companies/${id}/meetings`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'POST', `/api/v1/companies/${id}/meetings`, payload);
        printOutput(data, asJson, 'Acompanhamento registrado');
        return 0;
      }
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/followups`);
      printOutput(data, asJson, `Acompanhamentos — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'acoes') {
      const id = requireEmpresaId(flags);
      if (sub === 'criar') {
        const payload = {
          title: String(flags.titulo || ''),
          who: typeof flags.responsavel === 'string' ? flags.responsavel : undefined,
          dueDate: typeof flags.prazo === 'string' ? flags.prazo : undefined,
          priority: typeof flags.prioridade === 'string' ? flags.prioridade : 'alta',
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'POST', path: `/api/v1/companies/${id}/actions`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'POST', `/api/v1/companies/${id}/actions`, payload);
        printOutput(data, asJson, 'Ação criada');
        return 0;
      }
      if (sub === 'atualizar') {
        const actionId = Number(flags.acao);
        const payload = {
          status: typeof flags.status === 'string' ? flags.status : undefined,
          completionPercent: flags.progresso !== undefined ? Number(flags.progresso) : undefined,
        };
        if (dryRun) {
          printOutput({ dryRun: true, method: 'PATCH', path: `/api/v1/companies/${id}/actions/${actionId}`, payload }, asJson, 'Simulação (--dry-run)');
          return 0;
        }
        const data = await apiRequest(baseUrl, token, 'PATCH', `/api/v1/companies/${id}/actions/${actionId}`, payload);
        printOutput(data, asJson, 'Ação atualizada');
        return 0;
      }
      const qs = flags.atrasadas ? '?onlyOverdue=true' : '';
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/followups${qs}`);
      printOutput(data, asJson, `Ações — Empresa #${id}`);
      return 0;
    }

    if (cmd === 'relatorios') {
      const id = requireEmpresaId(flags);
      const qs = flags.ano ? `?year=${encodeURIComponent(String(flags.ano))}` : '';
      const data = await apiRequest(baseUrl, token, 'GET', `/api/v1/companies/${id}/reports/executive${qs}`);
      printOutput(data, asJson, `Relatório Executivo — Empresa #${id}`);
      return 0;
    }

    console.error(`Comando desconhecido: "${cmd}". Use "consultoria --help" para ver os comandos disponíveis.`);
    return 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (asJson) {
      console.error(JSON.stringify({ error: message }));
    } else {
      console.error(`Erro: ${message}`);
    }
    return 1;
  }
}

const isDirectExecution =
  process.argv[1] &&
  (process.argv[1].endsWith('consultoria.ts') ||
    process.argv[1].endsWith('consultoria.mjs') ||
    process.argv[1].endsWith('consultoria'));

if (isDirectExecution) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exit(code);
  });
}
