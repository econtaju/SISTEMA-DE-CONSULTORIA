import crypto from 'crypto';
import { Router, type Response } from 'express';
import {
  AiServiceError,
  authenticateAiRequest,
  recordAiAuditLog,
  type AiModuleKey,
  type AiPrincipal,
  type AiRequest,
} from './aiAuthService.ts';
import * as aiService from './aiPlatformService.ts';
import {
  PROPOSAL_ACTION_TYPES,
  createApprovalProposal,
  type ProposalActionType,
} from './aiWebhookAndApprovalService.ts';

export interface McpToolSpec {
  name: string;
  description: string;
  module: AiModuleKey;
  accessType: 'read' | 'write' | 'simulate' | 'report';
  inputSchema: Record<string, unknown>;
  handler: (principal: AiPrincipal, args: Record<string, unknown>) => Promise<unknown>;
}

function reqCompanyId(args: Record<string, unknown>): number {
  const id = Number(args.companyId ?? args.empresa_id ?? args.empresaId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AiServiceError(400, 'INVALID_COMPANY_ID', 'Parâmetro "companyId" (inteiro positivo) é obrigatório.');
  }
  return id;
}

export const MCP_TOOLS_CATALOG: McpToolSpec[] = [
  // ---- CONTEXTO CONSOLIDADO ----
  {
    name: 'consultar_contexto_empresa',
    description:
      'Retorna visão integrada e consolidada de uma empresa (cadastro, indicadores, Raio-X, diagnósticos GUT, OKRs/BSC, acompanhamentos, pendências e simulações), diferenciando claramente dados reais, calculados, subjetivos e projetados.',
    module: 'companies',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer', description: 'ID da empresa' },
        year: { type: 'integer', description: 'Ano de referência (padrão: ano atual)' },
        detailLevel: { type: 'string', enum: ['summary', 'full'], description: 'Nível de detalhamento' },
        modules: {
          type: 'array',
          items: { type: 'string' },
          description: 'Módulos desejados: company, indicators, raiox, diagnostics, okrs, followups, simulations',
        },
      },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.getCompanyContext(p, reqCompanyId(a), {
        year: a.year ? Number(a.year) : undefined,
        detailLevel: a.detailLevel === 'full' ? 'full' : 'summary',
        modules: Array.isArray(a.modules) ? a.modules.map(String) : undefined,
      }),
  },

  // ---- EMPRESAS ----
  {
    name: 'listar_empresas',
    description: 'Lista empresas autorizadas com paginação e filtro de status.',
    module: 'companies',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'ativo, pausado, encerrado ou all' },
        page: { type: 'integer' },
        limit: { type: 'integer' },
      },
    },
    handler: (p, a) =>
      aiService.listCompanies(p, {
        status: typeof a.status === 'string' ? a.status : undefined,
        page: a.page ? Number(a.page) : undefined,
        limit: a.limit ? Number(a.limit) : undefined,
      }),
  },
  {
    name: 'buscar_empresa',
    description: 'Pesquisa empresas por nome fantasia, razão social, segmento ou CNPJ.',
    module: 'companies',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Termo de busca' } },
      required: ['query'],
    },
    handler: (p, a) => aiService.listCompanies(p, { search: String(a.query || '') }),
  },
  {
    name: 'consultar_empresa',
    description: 'Consulta dados cadastrais completos, responsáveis, departamentos e histórico de consultoria de uma empresa.',
    module: 'companies',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { companyId: { type: 'integer' } },
      required: ['companyId'],
    },
    handler: (p, a) => aiService.getCompanyDetails(p, reqCompanyId(a)),
  },
  {
    name: 'cadastrar_empresa',
    description: 'Cadastra uma nova empresa cliente (requer permissão de escrita em Empresas).',
    module: 'companies',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        tradeName: { type: 'string' },
        legalName: { type: 'string' },
        cnpj: { type: 'string' },
        segment: { type: 'string' },
        taxRegime: { type: 'string' },
        contactName: { type: 'string' },
        email: { type: 'string' },
        city: { type: 'string' },
        state: { type: 'string' },
      },
      required: ['tradeName'],
    },
    handler: (p, a) =>
      aiService.createCompany(p, {
        tradeName: String(a.tradeName || ''),
        legalName: String(a.legalName || a.tradeName || ''),
        cnpj: typeof a.cnpj === 'string' ? a.cnpj : undefined,
        segment: typeof a.segment === 'string' ? a.segment : undefined,
        taxRegime: typeof a.taxRegime === 'string' ? a.taxRegime : undefined,
        contactName: typeof a.contactName === 'string' ? a.contactName : undefined,
        email: typeof a.email === 'string' ? a.email : undefined,
        city: typeof a.city === 'string' ? a.city : undefined,
        state: typeof a.state === 'string' ? a.state : undefined,
      }),
  },
  {
    name: 'atualizar_empresa',
    description: 'Atualiza informações cadastrais ou identidade estratégica (missão/visão/valores) de uma empresa.',
    module: 'companies',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        tradeName: { type: 'string' },
        segment: { type: 'string' },
        status: { type: 'string' },
        notes: { type: 'string' },
        mission: { type: 'string' },
        vision: { type: 'string' },
        valuesText: { type: 'string' },
      },
      required: ['companyId'],
    },
    handler: (p, a) => {
      const { companyId: _c, ...patch } = a;
      return aiService.updateCompany(p, reqCompanyId(a), patch as Record<string, string>);
    },
  },

  // ---- LANÇAMENTOS ----
  {
    name: 'listar_lancamentos',
    description: 'Consulta lançamentos mensais realizados por empresa/competência e identifica indicadores manuais pendentes.',
    module: 'entries',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        year: { type: 'integer' },
        month: { type: 'integer', minimum: 1, maximum: 12 },
      },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.listMonthlyEntries(p, reqCompanyId(a), {
        year: a.year ? Number(a.year) : undefined,
        month: a.month ? Number(a.month) : undefined,
      }),
  },
  {
    name: 'criar_lancamento',
    description: 'Cria ou atualiza lançamento mensal de um indicador manual e recalcula automaticamente todos os indicadores dependentes.',
    module: 'entries',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        indicatorCode: { type: 'string', description: 'Código do indicador (ex: FAT_BRUTO)' },
        indicatorId: { type: 'integer' },
        year: { type: 'integer' },
        month: { type: 'integer', minimum: 1, maximum: 12 },
        value: { type: 'number' },
        notes: { type: 'string' },
      },
      required: ['companyId', 'year', 'month', 'value'],
    },
    handler: (p, a) =>
      aiService.upsertMonthlyEntry(p, reqCompanyId(a), {
        indicatorId: a.indicatorId ? Number(a.indicatorId) : undefined,
        indicatorCode: typeof a.indicatorCode === 'string' ? a.indicatorCode : undefined,
        year: Number(a.year),
        month: Number(a.month),
        value: Number(a.value),
        notes: typeof a.notes === 'string' ? a.notes : undefined,
      }),
  },

  // ---- INDICADORES ----
  {
    name: 'listar_indicadores',
    description: 'Lista indicadores da empresa com valores atuais, série mensal, metas, fórmulas e desvios.',
    module: 'indicators',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        year: { type: 'integer' },
        perspective: { type: 'string' },
        category: { type: 'string' },
      },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.listIndicators(p, reqCompanyId(a), {
        year: a.year ? Number(a.year) : undefined,
        perspective: typeof a.perspective === 'string' ? a.perspective : undefined,
        category: typeof a.category === 'string' ? a.category : undefined,
      }),
  },
  {
    name: 'identificar_desvios_indicadores',
    description: 'Identifica indicadores fora da meta e indicadores sem lançamento no período de referência.',
    module: 'indicators',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        year: { type: 'integer' },
      },
      required: ['companyId'],
    },
    handler: async (p, a) => {
      const data = await aiService.listIndicators(p, reqCompanyId(a), {
        year: a.year ? Number(a.year) : undefined,
      });
      return {
        companyId: data.companyId,
        referencePeriod: data.referencePeriod,
        outOfTarget: data.items.filter((i) => i.isOutOfTarget === true),
        missingData: data.items
          .filter((i) => i.latestValue === null)
          .map((i) => ({ id: i.id, code: i.code, name: i.name })),
      };
    },
  },

  // ---- RAIO-X ----
  {
    name: 'consultar_raio_x',
    description: 'Consulta o Raio-X empresarial calculado pelo motor oficial (margem, ponto de equilíbrio, ciclo financeiro e lacunas).',
    module: 'raiox',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { companyId: { type: 'integer' } },
      required: ['companyId'],
    },
    handler: (p, a) => aiService.getRaioX(p, reqCompanyId(a)),
  },
  {
    name: 'atualizar_raio_x',
    description: 'Atualiza campos do Raio-X empresarial e recalcula os indicadores financeiros iniciais.',
    module: 'raiox',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        inputPatch: { type: 'object', description: 'Campos do InitialAnalysisInput a atualizar' },
      },
      required: ['companyId', 'inputPatch'],
    },
    handler: (p, a) =>
      aiService.updateRaioX(p, reqCompanyId(a), (a.inputPatch || {}) as Record<string, unknown>),
  },

  // ---- SIMULAÇÕES ----
  {
    name: 'listar_simuladores',
    description: 'Lista modelos de simulação disponíveis e cenários salvos da empresa.',
    module: 'simulations',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { companyId: { type: 'integer' } },
      required: ['companyId'],
    },
    handler: (p, a) => aiService.listSimulations(p, reqCompanyId(a)),
  },
  {
    name: 'executar_simulacao',
    description: 'Executa uma simulação de cenários (faturamento, custos, margem, etc.) usando o motor oficial SEM alterar dados reais.',
    module: 'simulations',
    accessType: 'simulate',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        baseYear: { type: 'integer' },
        baseMonth: { type: 'integer', minimum: 1, maximum: 12 },
        adjustments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              indicatorCode: { type: 'string' },
              mode: { type: 'string', enum: ['delta_pct', 'delta_abs', 'target_value'] },
              value: { type: 'number' },
            },
            required: ['indicatorCode', 'mode', 'value'],
          },
        },
        saveAsScenario: { type: 'boolean' },
        scenarioName: { type: 'string' },
      },
      required: ['companyId', 'adjustments'],
    },
    handler: (p, a) =>
      aiService.executeSimulationAdHoc(p, reqCompanyId(a), {
        baseYear: a.baseYear ? Number(a.baseYear) : undefined,
        baseMonth: a.baseMonth ? Number(a.baseMonth) : undefined,
        adjustments: (Array.isArray(a.adjustments) ? a.adjustments : []) as {
          indicatorCode: string;
          mode: 'delta_pct' | 'delta_abs' | 'target_value';
          value: number;
        }[],
        saveAsScenario: Boolean(a.saveAsScenario),
        scenarioName: typeof a.scenarioName === 'string' ? a.scenarioName : undefined,
      }),
  },

  // ---- OKRs & BSC ----
  {
    name: 'listar_okrs',
    description: 'Lista objetivos, resultados-chave (metas), progresso e status da cascata OKR da empresa.',
    module: 'okrs',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        onlyAtRisk: { type: 'boolean' },
      },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.listOkrsAndBsc(p, reqCompanyId(a), { onlyAtRisk: Boolean(a.onlyAtRisk) }),
  },
  {
    name: 'identificar_okrs_em_risco',
    description: 'Retorna exclusivamente objetivos e resultados-chave em atraso ou em risco de não serem atingidos.',
    module: 'okrs',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { companyId: { type: 'integer' } },
      required: ['companyId'],
    },
    handler: (p, a) => aiService.listOkrsAndBsc(p, reqCompanyId(a), { onlyAtRisk: true }),
  },
  {
    name: 'criar_objetivo',
    description: 'Cadastra um novo objetivo estratégico (OKR) na empresa.',
    module: 'okrs',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        name: { type: 'string' },
        description: { type: 'string' },
        perspective: { type: 'string' },
        ownerName: { type: 'string' },
        dueDate: { type: 'string' },
        priority: { type: 'string' },
      },
      required: ['companyId', 'name'],
    },
    handler: (p, a) =>
      aiService.createObjective(p, reqCompanyId(a), {
        name: String(a.name || ''),
        description: typeof a.description === 'string' ? a.description : undefined,
        perspective: typeof a.perspective === 'string' ? a.perspective : undefined,
        ownerName: typeof a.ownerName === 'string' ? a.ownerName : undefined,
        dueDate: typeof a.dueDate === 'string' ? a.dueDate : undefined,
        priority: typeof a.priority === 'string' ? a.priority : undefined,
      }),
  },
  {
    name: 'criar_resultado_chave',
    description: 'Cria uma nova meta / resultado-chave (KR) vinculada ou não a um objetivo.',
    module: 'okrs',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        name: { type: 'string' },
        objectiveId: { type: 'integer' },
        targetValue: { type: 'number' },
        initialValue: { type: 'number' },
        currentValue: { type: 'number' },
        dueDate: { type: 'string' },
        ownerName: { type: 'string' },
      },
      required: ['companyId', 'name', 'targetValue'],
    },
    handler: (p, a) =>
      aiService.createKeyResultGoal(p, reqCompanyId(a), {
        name: String(a.name || ''),
        objectiveId: a.objectiveId ? Number(a.objectiveId) : null,
        targetValue: Number(a.targetValue),
        initialValue: a.initialValue !== undefined ? Number(a.initialValue) : 0,
        currentValue: a.currentValue !== undefined ? Number(a.currentValue) : null,
        dueDate: typeof a.dueDate === 'string' ? a.dueDate : undefined,
        ownerName: typeof a.ownerName === 'string' ? a.ownerName : undefined,
      }),
  },
  {
    name: 'registrar_progresso_okr',
    description: 'Atualiza o valor atual, meta ou status de um resultado-chave e recalcula automaticamente a cascata OKR.',
    module: 'okrs',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        goalId: { type: 'integer' },
        currentValue: { type: 'number' },
        targetValue: { type: 'number' },
        status: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['companyId', 'goalId'],
    },
    handler: (p, a) =>
      aiService.updateKeyResultProgress(p, reqCompanyId(a), Number(a.goalId), {
        currentValue: a.currentValue !== undefined ? Number(a.currentValue) : undefined,
        targetValue: a.targetValue !== undefined ? Number(a.targetValue) : undefined,
        status: typeof a.status === 'string' ? a.status : undefined,
        reason: typeof a.reason === 'string' ? a.reason : undefined,
      }),
  },
  {
    name: 'consultar_bsc',
    description: 'Consulta perspectivas estratégicas do Balanced Scorecard (BSC), objetivos e metas associadas.',
    module: 'bsc',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        perspective: { type: 'string', description: 'financeira, clientes, processos, aprendizado' },
      },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.listOkrsAndBsc(p, reqCompanyId(a), {
        perspective: typeof a.perspective === 'string' ? a.perspective : undefined,
      }),
  },
  {
    name: 'cadastrar_objetivo_estrategico',
    description: 'Cadastra um novo objetivo estratégico no Balanced Scorecard (BSC).',
    module: 'bsc',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        name: { type: 'string' },
        perspective: { type: 'string', enum: ['financeira', 'clientes', 'processos', 'aprendizado'] },
        description: { type: 'string' },
        ownerName: { type: 'string' },
        dueDate: { type: 'string' },
      },
      required: ['companyId', 'name', 'perspective'],
    },
    handler: (p, a) =>
      aiService.createObjective(
        p,
        reqCompanyId(a),
        {
          name: String(a.name || ''),
          perspective: String(a.perspective || 'financeira'),
          description: typeof a.description === 'string' ? a.description : undefined,
          ownerName: typeof a.ownerName === 'string' ? a.ownerName : undefined,
          dueDate: typeof a.dueDate === 'string' ? a.dueDate : undefined,
        },
        'bsc'
      ),
  },

  // ---- DIAGNÓSTICOS ----
  {
    name: 'listar_diagnosticos',
    description: 'Lista diagnósticos empresariais (Matriz GUT) por empresa, área e status.',
    module: 'diagnostics',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        area: { type: 'string' },
        status: { type: 'string' },
      },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.listDiagnostics(p, reqCompanyId(a), {
        area: typeof a.area === 'string' ? a.area : undefined,
        status: typeof a.status === 'string' ? a.status : undefined,
      }),
  },
  {
    name: 'identificar_dimensoes_criticas',
    description: 'Lista apenas diagnósticos e gargalos críticos (GUT >= 60 ou prioridade crítica).',
    module: 'diagnostics',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { companyId: { type: 'integer' } },
      required: ['companyId'],
    },
    handler: (p, a) => aiService.listDiagnostics(p, reqCompanyId(a), { onlyCritical: true }),
  },
  {
    name: 'criar_diagnostico',
    description: 'Registra um novo diagnóstico/gargalo com pontuação GUT (1 a 5).',
    module: 'diagnostics',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        title: { type: 'string' },
        area: { type: 'string' },
        cause: { type: 'string' },
        gravity: { type: 'integer', minimum: 1, maximum: 5 },
        urgency: { type: 'integer', minimum: 1, maximum: 5 },
        impact: { type: 'integer', minimum: 1, maximum: 5 },
        evidences: { type: 'string' },
      },
      required: ['companyId', 'title'],
    },
    handler: (p, a) =>
      aiService.createDiagnostic(p, reqCompanyId(a), {
        title: String(a.title || ''),
        area: typeof a.area === 'string' ? a.area : undefined,
        cause: typeof a.cause === 'string' ? a.cause : undefined,
        gravity: a.gravity ? Number(a.gravity) : undefined,
        urgency: a.urgency ? Number(a.urgency) : undefined,
        impact: a.impact ? Number(a.impact) : undefined,
        evidences: typeof a.evidences === 'string' ? a.evidences : undefined,
      }),
  },

  // ---- ACOMPANHAMENTOS & AÇÕES ----
  {
    name: 'listar_acompanhamentos',
    description: 'Consulta histórico de reuniões de consultoria e planos de ação (5W2H) da empresa.',
    module: 'followups',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { companyId: { type: 'integer' } },
      required: ['companyId'],
    },
    handler: (p, a) => aiService.listFollowUpsAndActions(p, reqCompanyId(a)),
  },
  {
    name: 'listar_acoes_atrasadas',
    description: 'Lista apenas ações de plano de ação em atraso de uma empresa.',
    module: 'followups',
    accessType: 'read',
    inputSchema: {
      type: 'object',
      properties: { companyId: { type: 'integer' } },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.listFollowUpsAndActions(p, reqCompanyId(a), { onlyOverdueActions: true }),
  },
  {
    name: 'registrar_acompanhamento',
    description: 'Registra uma ata de reunião / acompanhamento periódico de consultoria.',
    module: 'followups',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        title: { type: 'string' },
        meetingDate: { type: 'string', description: 'YYYY-MM-DD' },
        participants: { type: 'string' },
        decisions: { type: 'string' },
        recommendations: { type: 'string' },
        nextSteps: { type: 'string' },
      },
      required: ['companyId', 'title'],
    },
    handler: (p, a) =>
      aiService.createMeeting(p, reqCompanyId(a), {
        title: String(a.title || ''),
        meetingDate: typeof a.meetingDate === 'string' ? a.meetingDate : undefined,
        participants: typeof a.participants === 'string' ? a.participants : undefined,
        decisions: typeof a.decisions === 'string' ? a.decisions : undefined,
        recommendations: typeof a.recommendations === 'string' ? a.recommendations : undefined,
        nextSteps: typeof a.nextSteps === 'string' ? a.nextSteps : undefined,
      }),
  },
  {
    name: 'criar_acao',
    description: 'Cria uma ação no plano de ação (5W2H) da empresa.',
    module: 'followups',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        title: { type: 'string' },
        who: { type: 'string' },
        dueDate: { type: 'string', description: 'YYYY-MM-DD' },
        why: { type: 'string' },
        how: { type: 'string' },
        objectiveId: { type: 'integer' },
        goalId: { type: 'integer' },
        priority: { type: 'string' },
      },
      required: ['companyId', 'title'],
    },
    handler: (p, a) =>
      aiService.createActionPlan(p, reqCompanyId(a), {
        title: String(a.title || ''),
        who: typeof a.who === 'string' ? a.who : undefined,
        dueDate: typeof a.dueDate === 'string' ? a.dueDate : undefined,
        why: typeof a.why === 'string' ? a.why : undefined,
        how: typeof a.how === 'string' ? a.how : undefined,
        objectiveId: a.objectiveId ? Number(a.objectiveId) : null,
        goalId: a.goalId ? Number(a.goalId) : null,
        priority: typeof a.priority === 'string' ? a.priority : undefined,
      }),
  },
  {
    name: 'atualizar_acao',
    description: 'Atualiza o status, percentual de conclusão ou prazo de uma ação.',
    module: 'followups',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        actionId: { type: 'integer' },
        status: { type: 'string', enum: ['todo', 'doing', 'done', 'blocked'] },
        completionPercent: { type: 'integer', minimum: 0, maximum: 100 },
        notes: { type: 'string' },
      },
      required: ['companyId', 'actionId'],
    },
    handler: (p, a) =>
      aiService.updateActionPlan(p, reqCompanyId(a), Number(a.actionId), {
        status: typeof a.status === 'string' ? a.status : undefined,
        completionPercent: a.completionPercent !== undefined ? Number(a.completionPercent) : undefined,
        notes: typeof a.notes === 'string' ? a.notes : undefined,
      }),
  },

  // ---- RELATÓRIOS ----
  {
    name: 'gerar_relatorio_gerencial',
    description: 'Gera resumo executivo gerencial consolidando indicadores fora da meta, top 5 gargalos, OKRs em risco e ações atrasadas.',
    module: 'reports',
    accessType: 'report',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        year: { type: 'integer' },
        month: { type: 'integer', minimum: 1, maximum: 12 },
      },
      required: ['companyId'],
    },
    handler: (p, a) =>
      aiService.getExecutiveReport(p, reqCompanyId(a), {
        year: a.year ? Number(a.year) : undefined,
        month: a.month ? Number(a.month) : undefined,
      }),
  },

  // ---- APROVAÇÃO HUMANA (HITL) ----
  {
    name: 'propor_operacao_critica',
    description:
      'Envia uma proposta de alteração (criar ação 5W2H, criar objetivo, ajustar meta/KR, lançar indicador, registrar diagnóstico ou atualizar Raio-X) para a fila de aprovação humana na Central de Integrações e IA antes de efetivar no sistema.',
    module: 'companies',
    accessType: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        companyId: { type: 'integer' },
        actionType: { type: 'string', enum: [...PROPOSAL_ACTION_TYPES] },
        title: { type: 'string', description: 'Resumo claro da alteração proposta' },
        rationale: { type: 'string', description: 'Justificativa analítica baseada nos dados da empresa' },
        payload: { type: 'object', description: 'Parâmetros da operação a executar após aprovação' },
      },
      required: ['companyId', 'actionType', 'title', 'payload'],
    },
    handler: (p, a) =>
      createApprovalProposal(p, reqCompanyId(a), {
        actionType: String(a.actionType) as ProposalActionType,
        title: String(a.title || ''),
        rationale: typeof a.rationale === 'string' ? a.rationale : '',
        payload: (a.payload && typeof a.payload === 'object' ? a.payload : {}) as Record<string, unknown>,
      }),
  },
];

const TOOL_BY_NAME = new Map<string, McpToolSpec>(MCP_TOOLS_CATALOG.map((t) => [t.name, t]));

export const mcpRouter = Router();

function jsonRpcResult(res: Response, id: unknown, result: unknown) {
  res.status(200).json({ jsonrpc: '2.0', id: id ?? null, result });
}

function jsonRpcError(res: Response, id: unknown, code: number, message: string, data?: unknown) {
  res.status(200).json({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  });
}

// Public metadata endpoint for Central de Integrações UI (lists available MCP tools without requiring MCP handshake)
mcpRouter.get('/mcp/tools', (_req, res) => {
  res.json({
    protocolVersion: '2025-03-26',
    transport: 'streamable-http',
    endpoint: '/api/mcp',
    serverInfo: { name: 'bph-consultoria-mcp', version: '1.0.0' },
    tools: MCP_TOOLS_CATALOG.map((t) => ({
      name: t.name,
      description: t.description,
      module: t.module,
      accessType: t.accessType,
      inputSchema: t.inputSchema,
    })),
  });
});

// Streamable HTTP GET (health/info)
mcpRouter.get('/mcp', (_req, res) => {
  res.status(200).json({
    name: 'bph-consultoria-mcp',
    version: '1.0.0',
    protocolVersion: '2025-03-26',
    transport: 'streamable-http',
    status: 'ready',
    toolsCount: MCP_TOOLS_CATALOG.length,
    auth: 'Authorization: Bearer <bph_int_token> ou X-API-Key: <bph_int_token>',
  });
});

// Streamable HTTP DELETE (session teardown)
mcpRouter.delete('/mcp', (_req, res) => {
  res.status(200).json({ closed: true });
});

// Streamable HTTP POST (JSON-RPC 2.0)
mcpRouter.post('/mcp', async (req: AiRequest, res: Response) => {
  const startedAt = Date.now();
  let principal: AiPrincipal;

  try {
    principal = await authenticateAiRequest(req, 'mcp');
  } catch (err) {
    const status = err instanceof AiServiceError ? err.status : 401;
    const message = err instanceof Error ? err.message : 'Não autenticado.';
    res.status(status).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: { code: -32001, message },
    });
    return;
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    jsonRpcError(res, body?.id ?? null, -32600, 'Requisição JSON-RPC 2.0 inválida.');
    return;
  }

  const { id, method, params } = body as {
    id?: unknown;
    method: string;
    params?: Record<string, unknown>;
  };

  if (method === 'notifications/initialized') {
    res.status(202).end();
    return;
  }

  if (method === 'ping') {
    jsonRpcResult(res, id, {});
    return;
  }

  if (method === 'initialize') {
    const sessionId = crypto.randomUUID();
    res.setHeader('Mcp-Session-Id', sessionId);
    jsonRpcResult(res, id, {
      protocolVersion: '2025-03-26',
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: {
        name: 'bph-consultoria-mcp',
        version: '1.0.0',
      },
    });
    return;
  }

  if (method === 'tools/list') {
    const tools = MCP_TOOLS_CATALOG.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: {
        readOnlyHint: t.accessType === 'read' || t.accessType === 'report' || t.accessType === 'simulate',
        destructiveHint: false,
        idempotentHint: t.accessType === 'read',
      },
    }));
    jsonRpcResult(res, id, { tools });
    return;
  }

  if (method === 'tools/call') {
    const toolName = String(params?.name || '');
    const args = (params?.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>;

    const spec = TOOL_BY_NAME.get(toolName);
    if (!spec) {
      jsonRpcError(res, id, -32602, `Ferramenta MCP "${toolName}" não encontrada.`);
      return;
    }

    const companyId =
      args.companyId !== undefined
        ? Number(args.companyId)
        : args.empresa_id !== undefined
        ? Number(args.empresa_id)
        : null;

    try {
      const output = await spec.handler(principal, args);
      await recordAiAuditLog({
        principal,
        channel: 'mcp',
        companyId: Number.isInteger(companyId) ? companyId : null,
        toolName: spec.name,
        module: spec.module,
        operation: spec.accessType,
        changes: args,
        resultSummary: `MCP ${spec.name} executado com sucesso.`,
        status: 'success',
        durationMs: Date.now() - startedAt,
      });

      jsonRpcResult(res, id, {
        content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
        isError: false,
      });
    } catch (err) {
      const isDenied = err instanceof AiServiceError && (err.status === 401 || err.status === 403);
      const message = err instanceof Error ? err.message : 'Erro ao executar ferramenta MCP.';

      await recordAiAuditLog({
        principal,
        channel: 'mcp',
        companyId: Number.isInteger(companyId) ? companyId : null,
        toolName: spec.name,
        module: spec.module,
        operation: spec.accessType,
        changes: args,
        status: isDenied ? 'denied' : 'error',
        errorMessage: message,
        durationMs: Date.now() - startedAt,
      });

      jsonRpcResult(res, id, {
        content: [{ type: 'text', text: JSON.stringify({ error: message }, null, 2) }],
        isError: true,
      });
    }
    return;
  }

  jsonRpcError(res, id, -32601, `Método MCP não suportado: "${method}".`);
});
