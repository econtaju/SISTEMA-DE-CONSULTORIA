import { dataAdapter } from './dal/index.ts';
import { recalculateCompanyFormulas, logAudit } from './db.ts';
import {
  DEFAULT_CONSULTING_TYPES,
  INITIAL_INDICATOR_CATEGORIES,
  PREDEFINED_INDICATORS,
  SYSTEM_TEMPLATES,
} from '../src/utils/predefinedLibrary.ts';

/**
 * Seeds clearly labeled demonstration client companies ([Demo]) and system templates
 * for a newly created consultant administrator, keeping demo records clearly flagged (`is_demo = 1`)
 * and completely isolated from real companies created by the consultant.
 */
export async function seedOwnerDefaults(ownerId: number): Promise<void> {
  // Consulting types
  for (const t of DEFAULT_CONSULTING_TYPES) {
    await dataAdapter.execute(
      `INSERT OR IGNORE INTO consulting_types (owner_id, name) VALUES (?, ?)`,
      [ownerId, t]
    );
  }

  // System reusable templates
  const existingTemplates = await dataAdapter.queryOne<{ c: number }>(
    `SELECT COUNT(*) as c FROM templates WHERE owner_id = ?`,
    [ownerId]
  );
  if (Number(existingTemplates?.c ?? 0) === 0) {
    for (const tpl of SYSTEM_TEMPLATES) {
      const inds = PREDEFINED_INDICATORS.filter((p) =>
        tpl.indicatorCodes.includes(p.code)
      );
      await dataAdapter.execute(
        `INSERT INTO templates (owner_id, name, category, description, is_system, payload_json)
         VALUES (?, ?, ?, ?, 1, ?)`,
        [
          ownerId,
          tpl.name,
          tpl.category,
          tpl.description,
          JSON.stringify({ indicators: inds }),
        ]
      );
    }
  }

  // Only seed demo companies if user has zero companies
  const existingCompanies = await dataAdapter.queryOne<{ c: number }>(
    `SELECT COUNT(*) as c FROM companies WHERE owner_id = ?`,
    [ownerId]
  );
  if (Number(existingCompanies?.c ?? 0) > 0) return;

  await dataAdapter.transaction(async () => {
    await seedVerticeDemo(ownerId);
    await seedApiceDemo(ownerId);
  });
}

export async function bootstrapCompanyDefaults(companyId: number): Promise<void> {
  for (const cat of INITIAL_INDICATOR_CATEGORIES) {
    await dataAdapter.execute(
      `INSERT OR IGNORE INTO indicator_categories (company_id, name, color) VALUES (?, ?, ?)`,
      [companyId, cat.name, cat.color]
    );
  }

  for (const d of [
    'Diretoria',
    'Financeiro',
    'Controladoria',
    'Contabilidade',
    'Comercial',
    'Operações / Estoque',
    'Recursos Humanos',
  ]) {
    await dataAdapter.execute(
      `INSERT OR IGNORE INTO departments (company_id, name, manager) VALUES (?, ?, ?)`,
      [companyId, d, '']
    );
  }

  // Ensure a default BSC Mind Map exists for every company
  const existingMap = await dataAdapter.queryOne<{ id: number }>(
    `SELECT id FROM mind_maps WHERE company_id = ?`,
    [companyId]
  );
  if (!existingMap) {
    const defaultNodes = [
      {
        id: 'root',
        label: 'Diagnóstico Estratégico',
        description: 'Visão sistêmica baseada nas 4 perspectivas do Balanced Scorecard.',
        category: 'root',
        color: '#0F172A',
        icon: 'compass',
        x: 420,
        y: 260,
        parentId: null,
      },
      {
        id: 'persp-fin',
        label: 'Financeira',
        description: 'Rentabilidade, margens, fluxo de caixa e custos.',
        category: 'perspective',
        perspective: 'financeira',
        color: '#6366F1',
        icon: 'dollar-sign',
        x: 130,
        y: 90,
        parentId: 'root',
      },
      {
        id: 'persp-cli',
        label: 'Clientes e Mercado',
        description: 'Aquisição, retenção, ticket médio e conversão.',
        category: 'perspective',
        perspective: 'clientes',
        color: '#06B6D4',
        icon: 'users',
        x: 710,
        y: 90,
        parentId: 'root',
      },
      {
        id: 'persp-proc',
        label: 'Processos Internos',
        description: 'Estoque, operação, qualidade e eficiência.',
        category: 'perspective',
        perspective: 'processos',
        color: '#10B981',
        icon: 'layers',
        x: 130,
        y: 430,
        parentId: 'root',
      },
      {
        id: 'persp-apr',
        label: 'Aprendizado e Crescimento',
        description: 'Equipe, capacitação, sistemas e cultura.',
        category: 'perspective',
        perspective: 'aprendizado',
        color: '#F59E0B',
        icon: 'sparkles',
        x: 710,
        y: 430,
        parentId: 'root',
      },
    ];
    const defaultEdges = [
      { id: 'e-root-fin', source: 'root', target: 'persp-fin' },
      { id: 'e-root-cli', source: 'root', target: 'persp-cli' },
      { id: 'e-root-proc', source: 'root', target: 'persp-proc' },
      { id: 'e-root-apr', source: 'root', target: 'persp-apr' },
    ];
    await dataAdapter.execute(
      `INSERT INTO mind_maps (company_id, name, nodes_json, edges_json) VALUES (?, ?, ?, ?)`,
      [
        companyId,
        'Mapa Mental de Diagnóstico BSC',
        JSON.stringify(defaultNodes),
        JSON.stringify(defaultEdges),
      ]
    );
  }
}

async function seedVerticeDemo(ownerId: number): Promise<void> {
  const res = await dataAdapter.execute(
    `INSERT INTO companies (
      owner_id, legal_name, trade_name, cnpj, logo_url, segment, tax_regime,
      contact_name, phone, email, city, state, consulting_start_date,
      consulting_types_json, monitoring_frequency, description, notes,
      status, is_demo, mission, vision, values_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    [
      ownerId,
      'Vértice Comércio e Distribuição de Materiais Ltda',
      'Vértice Distribuição [Demo]',
      '27.418.902/0001-45',
      '',
      'Comércio Atacadista e Varejista',
      'Lucro Real',
      'Carlos Eduardo Mendes',
      '(11) 98420-3100',
      'carlos@verticedistribuicao.demo.br',
      'Campinas',
      'SP',
      '2025-01-15',
      JSON.stringify(['Financeira', 'Comercial', 'Operacional', 'Estratégica']),
      'Mensal',
      'Empresa demonstrativa do setor de distribuição regional com foco em reestruturação de margens, giro de estoque e expansão comercial.',
      'Ambiente demonstrativo para validação de relatórios, fórmulas e BSC.',
      'ativo',
      'Fornecer insumos industriais e comerciais com agilidade logística e rentabilidade sustentável.',
      'Ser referência regional em eficiência logística e margem operacional até 2028.',
      'Disciplina financeira, transparência com clientes, melhoria contínua e meritocracia.',
    ]
  );
  const companyId = Number(res.lastInsertRowid);
  await bootstrapCompanyDefaults(companyId);

  // Strategic Objectives (BSC)
  const insObjSql = `
    INSERT INTO strategic_objectives (
      company_id, name, description, perspective, department, justification,
      owner_name, start_date, due_date, priority, status, weight, initiatives_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const objFin1 = Number(
    (
      await dataAdapter.execute(insObjSql, [
        companyId,
        'Elevar a Margem de Contribuição para 35%',
        'Revisar política de precificação, descontos comerciais e custos de aquisição com fornecedores.',
        'financeira',
        'Controladoria',
        'Margem pressionada por descontos sem alçada e aumento do CMV.',
        'Carlos Eduardo',
        '2026-01-01',
        '2026-12-31',
        'critica',
        'em_andamento',
        30,
        JSON.stringify([
          'Revisar tabela de preços por curva ABC',
          'Renegociar contratos com os 10 maiores fornecedores',
        ]),
      ])
    ).lastInsertRowid
  );
  const objFin2 = Number(
    (
      await dataAdapter.execute(insObjSql, [
        companyId,
        'Aumentar Geração de EBITDA e Caixa Operacional',
        'Sustentar EBITDA acima de 16% sobre a receita líquida mantendo despesas fixas controladas.',
        'financeira',
        'Financeiro',
        'Fortalecer capital de giro para financiar expansão sem endividamento caro.',
        'Fernanda Lima',
        '2026-01-01',
        '2026-12-31',
        'alta',
        'em_andamento',
        25,
        JSON.stringify(['Orçamento base zero para despesas administrativas']),
      ])
    ).lastInsertRowid
  );
  const objCli1 = Number(
    (
      await dataAdapter.execute(insObjSql, [
        companyId,
        'Aumentar Ticket Médio e Retenção da Carteira B2B',
        'Implantar vendas consultivas com mix de maior margem e régua de recompra.',
        'clientes',
        'Comercial',
        'Base de clientes ativa possui potencial de cross-sell inexplorado.',
        'Ricardo Nogueira',
        '2026-02-01',
        '2026-12-31',
        'alta',
        'em_andamento',
        20,
        JSON.stringify(['Programa de acompanhamento trimestral de contas-chave']),
      ])
    ).lastInsertRowid
  );
  const objProc1 = Number(
    (
      await dataAdapter.execute(insObjSql, [
        companyId,
        'Otimizar Cobertura e Reduzir Estoque Parado',
        'Manter cobertura de estoque entre 30 e 45 dias reduzindo capital empatado em itens sem giro.',
        'processos',
        'Operações / Estoque',
        'Estoque parado acima de R$ 95 mil reduz liquidez e aumenta perdas.',
        'Juliana Prado',
        '2026-01-15',
        '2026-10-30',
        'alta',
        'em_risco',
        15,
        JSON.stringify(['Implantar reposição automática por ponto de pedido']),
      ])
    ).lastInsertRowid
  );
  const objApr1 = Number(
    (
      await dataAdapter.execute(insObjSql, [
        companyId,
        'Capacitar Lideranças em Gestão por Indicadores',
        'Treinar gestores comerciais e operacionais na leitura mensal do DRE e metas BSC.',
        'aprendizado',
        'Recursos Humanos',
        'Decisões ainda centralizadas nos sócios por falta de rituais gerenciais.',
        'Carlos Eduardo',
        '2026-03-01',
        '2026-11-30',
        'media',
        'em_andamento',
        10,
        JSON.stringify(['Rituais mensais de revisão de metas por área']),
      ])
    ).lastInsertRowid
  );

  // Cause-and-Effect Relations
  const insRelSql = `
    INSERT INTO objective_relations (company_id, source_objective_id, target_objective_id, description)
    VALUES (?, ?, ?, ?)
  `;
  await dataAdapter.execute(insRelSql, [companyId, objApr1, objProc1, 'Gestores capacitados operam melhor a reposição de estoque']);
  await dataAdapter.execute(insRelSql, [companyId, objProc1, objCli1, 'Menor ruptura eleva a satisfação e o ticket médio']);
  await dataAdapter.execute(insRelSql, [companyId, objCli1, objFin1, 'Mix comercial rentável amplia a margem de contribuição']);
  await dataAdapter.execute(insRelSql, [companyId, objFin1, objFin2, 'Maior margem de contribuição gera EBITDA sustentável']);

  // Seed selected indicators from predefined library
  const selectedCodes = [
    'FAT_BRUTO',
    'DEDUCOES_VENDAS',
    'RECEITA_LIQUIDA',
    'CMV',
    'CMV_PCT',
    'LUCRO_BRUTO',
    'MARGEM_BRUTA',
    'DESPESAS_VARIAVEIS',
    'MARGEM_CONTRIB',
    'MARGEM_CONTRIB_PCT',
    'DESPESAS_FIXAS',
    'EBITDA',
    'MARGEM_EBITDA',
    'LUCRO_LIQUIDO',
    'MARGEM_LIQUIDA',
    'PONTO_EQUILIBRIO',
    'FLUXO_CAIXA',
    'INADIMPLENCIA',
    'VOL_VENDAS',
    'TICKET_MEDIO',
    'TAXA_CONVERSAO',
    'VALOR_ESTOQUE',
    'GIRO_ESTOQUE',
    'COBERTURA_ESTOQUE',
    'ESTOQUE_PARADO',
  ];

  const targetsByCode: Record<string, { target: number; min?: number; max?: number; obj?: number }> = {
    FAT_BRUTO: { target: 420000, obj: objCli1 },
    RECEITA_LIQUIDA: { target: 375000, obj: objFin1 },
    CMV_PCT: { target: 52, obj: objFin1 },
    MARGEM_BRUTA: { target: 48, obj: objFin1 },
    MARGEM_CONTRIB_PCT: { target: 35, obj: objFin1 },
    EBITDA: { target: 62000, obj: objFin2 },
    MARGEM_EBITDA: { target: 16.5, obj: objFin2 },
    MARGEM_LIQUIDA: { target: 12.0, obj: objFin2 },
    INADIMPLENCIA: { target: 2.0, obj: objFin2 },
    TICKET_MEDIO: { target: 1850, obj: objCli1 },
    TAXA_CONVERSAO: { target: 28, obj: objCli1 },
    COBERTURA_ESTOQUE: { target: 38, min: 30, max: 45, obj: objProc1 },
    ESTOQUE_PARADO: { target: 45000, obj: objProc1 },
  };

  const insIndSql = `
    INSERT INTO indicators (
      company_id, code, name, description, category, department, perspective,
      objective_id, unit, custom_unit, type, formula, aggregation, frequency,
      source, owner_name, reference_value, target_value, target_range_min,
      target_range_max, direction, decimals, notes, status, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, 'mensal', ?, ?, NULL, ?, ?, ?, ?, ?, '', 'ativo', ?)
  `;

  const indIdByCode: Record<string, number> = {};
  for (let idx = 0; idx < selectedCodes.length; idx++) {
    const code = selectedCodes[idx];
    const spec = PREDEFINED_INDICATORS.find((p) => p.code === code);
    if (!spec) continue;
    const t = targetsByCode[code];
    const r = await dataAdapter.execute(insIndSql, [
      companyId,
      spec.code,
      spec.name,
      spec.description,
      spec.category,
      spec.department,
      spec.perspective,
      t?.obj ?? null,
      spec.unit,
      spec.type,
      spec.formula,
      spec.aggregation,
      spec.source,
      spec.department === 'Comercial' ? 'Ricardo Nogueira' : 'Fernanda Lima',
      t?.target ?? null,
      t?.min ?? null,
      t?.max ?? null,
      spec.direction,
      spec.decimals,
      idx + 1,
    ]);
    indIdByCode[code] = Number(r.lastInsertRowid);
  }

  // Populate 2025 (12 months) and 2026 (Jan..Nov, leaving Dec pending for realistic workflow!)
  const insEntrySql = `
    INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated)
    VALUES (?, ?, ?, ?, ?, 'ERP Contábil / Financeiro', '', 0)
  `;

  const base2025Fat = [
    310000, 322000, 338000, 331000, 349000, 355000,
    342000, 360000, 368000, 374000, 389000, 412000,
  ];
  const base2026Fat = [
    358000, 366000, 382000, 379000, 395000, 404000,
    398000, 412000, 421000, 429000, 438000,
  ];

  const writeYearData = async (year: number, fats: number[]) => {
    for (let i = 0; i < fats.length; i++) {
      const fat = fats[i];
      const m = i + 1;
      const ded = Math.round(fat * 0.108 * 100) / 100;
      const recLiq = fat - ded;
      const cmvFactor = year === 2025 ? 0.555 - i * 0.0015 : 0.538 - i * 0.0022;
      const cmv = Math.round(recLiq * cmvFactor * 100) / 100;
      const despVar = Math.round(recLiq * (year === 2025 ? 0.132 : 0.121) * 100) / 100;
      const despFix = Math.round((year === 2025 ? 64500 : 66800) + (m % 3) * 1150);
      const ebitdaApprox = recLiq - cmv - despVar - despFix;
      const lucroLiq = Math.round((ebitdaApprox - 12400) * 100) / 100;
      const fluxo = Math.round((lucroLiq + 6800 + (m % 2 === 0 ? 4200 : -2900)) * 100) / 100;
      const inad = Math.round((year === 2025 ? 3.4 - i * 0.05 : 2.65 - i * 0.06) * 100) / 100;
      const vol = Math.round(fat / (year === 2025 ? 1640 + i * 12 : 1760 + i * 16));
      const conv = Math.round((year === 2025 ? 23.2 + i * 0.2 : 25.8 + i * 0.28) * 100) / 100;
      const estoque = Math.round(cmv * (year === 2025 ? 1.58 : 1.38 - i * 0.015));
      const parado = Math.round(year === 2025 ? 98000 - i * 1200 : 81000 - i * 2800);

      const pairs: [string, number][] = [
        ['FAT_BRUTO', fat],
        ['DEDUCOES_VENDAS', ded],
        ['CMV', cmv],
        ['DESPESAS_VARIAVEIS', despVar],
        ['DESPESAS_FIXAS', despFix],
        ['LUCRO_LIQUIDO', lucroLiq],
        ['FLUXO_CAIXA', fluxo],
        ['INADIMPLENCIA', Math.max(1.2, inad)],
        ['VOL_VENDAS', vol],
        ['TAXA_CONVERSAO', conv],
        ['VALOR_ESTOQUE', estoque],
        ['ESTOQUE_PARADO', Math.max(38000, parado)],
      ];
      for (const [code, val] of pairs) {
        if (indIdByCode[code]) {
          await dataAdapter.execute(insEntrySql, [companyId, indIdByCode[code], year, m, val]);
        }
      }
    }
  };

  await writeYearData(2025, base2025Fat);
  await writeYearData(2026, base2026Fat);
  await recalculateCompanyFormulas(companyId, [2025, 2026]);

  // Custom Dashboards
  const execWidgets = [
    {
      id: 'w-kpi-rec',
      type: 'kpi_card',
      title: 'Receita Líquida',
      color: '#6366F1',
      colSpan: 3,
      rowHeight: 'sm',
      indicatorIds: [indIdByCode['RECEITA_LIQUIDA']],
      periodMode: 'selected_month',
      showTarget: true,
      order: 0,
    },
    {
      id: 'w-kpi-mc',
      type: 'kpi_card',
      title: 'Margem de Contribuição',
      color: '#10B981',
      colSpan: 3,
      rowHeight: 'sm',
      indicatorIds: [indIdByCode['MARGEM_CONTRIB_PCT']],
      periodMode: 'selected_month',
      showTarget: true,
      order: 1,
    },
    {
      id: 'w-kpi-ebitda',
      type: 'kpi_card',
      title: 'EBITDA Mensal',
      color: '#06B6D4',
      colSpan: 3,
      rowHeight: 'sm',
      indicatorIds: [indIdByCode['EBITDA']],
      periodMode: 'selected_month',
      showTarget: true,
      order: 2,
    },
    {
      id: 'w-kpi-cob',
      type: 'kpi_card',
      title: 'Cobertura de Estoque',
      color: '#F59E0B',
      colSpan: 3,
      rowHeight: 'sm',
      indicatorIds: [indIdByCode['COBERTURA_ESTOQUE']],
      periodMode: 'selected_month',
      showTarget: true,
      order: 3,
    },
    {
      id: 'w-evol-dre',
      type: 'area_chart',
      title: 'Evolução Receita Líquida vs EBITDA',
      color: '#6366F1',
      colSpan: 8,
      rowHeight: 'md',
      indicatorIds: [indIdByCode['RECEITA_LIQUIDA'], indIdByCode['EBITDA']],
      periodMode: 'full_year',
      showTarget: true,
      order: 4,
    },
    {
      id: 'w-comp-fin',
      type: 'financial_composition',
      title: 'Composição do DRE no Mês',
      color: '#06B6D4',
      colSpan: 4,
      rowHeight: 'md',
      indicatorIds: [
        indIdByCode['CMV'],
        indIdByCode['DESPESAS_VARIAVEIS'],
        indIdByCode['DESPESAS_FIXAS'],
        indIdByCode['EBITDA'],
      ],
      periodMode: 'selected_month',
      order: 5,
    },
    {
      id: 'w-rvt-margem',
      type: 'realized_vs_target',
      title: 'Margem de Contribuição (%) — Realizado vs Meta',
      color: '#10B981',
      colSpan: 6,
      rowHeight: 'md',
      indicatorIds: [indIdByCode['MARGEM_CONTRIB_PCT']],
      periodMode: 'full_year',
      showTarget: true,
      order: 6,
    },
    {
      id: 'w-table-resumo',
      type: 'dynamic_table',
      title: 'Painel Comparativo de Indicadores-Chave',
      color: '#0F172A',
      colSpan: 6,
      rowHeight: 'md',
      indicatorIds: [
        indIdByCode['FAT_BRUTO'],
        indIdByCode['RECEITA_LIQUIDA'],
        indIdByCode['CMV_PCT'],
        indIdByCode['MARGEM_CONTRIB_PCT'],
        indIdByCode['EBITDA'],
        indIdByCode['TICKET_MEDIO'],
      ],
      periodMode: 'selected_month',
      order: 7,
    },
  ];

  await dataAdapter.execute(
    `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, ?, 1)`,
    [
      companyId,
      'Dashboard Executivo & Controladoria',
      'Diretoria',
      'Visão gerencial completa de receita, margens, EBITDA e estoque.',
      JSON.stringify(execWidgets),
    ]
  );

  // Diagnostics
  const insDiagSql = `
    INSERT INTO diagnostics (
      company_id, title, description, kind, area, perspective, cause,
      impact, gravity, urgency, priority, evidences, notes, identified_date, status, mind_map_node_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const diag1 = Number(
    (
      await dataAdapter.execute(insDiagSql, [
        companyId,
        'Baixa margem de contribuição na linha de atacado',
        'Descontos concedidos sem política formal reduzem a margem de contribuição abaixo da meta de 35%.',
        'problema',
        'Financeiro / Comercial',
        'financeira',
        'Precificação desatualizada e ausência de alçadas de desconto no ERP.',
        5,
        5,
        4,
        'critica',
        'DRE gerencial Q1–Q3 e relatório de descontos por vendedor.',
        'Prioridade máxima para revisão na próxima reunião de diretoria.',
        '2026-09-12',
        'em_tratamento',
        'node-prob-margem',
      ])
    ).lastInsertRowid
  );
  const diag2 = Number(
    (
      await dataAdapter.execute(insDiagSql, [
        companyId,
        'Capital imobilizado em estoque sem giro (>90 dias)',
        'Itens da curva C acumulam mais de R$ 53 mil parados no depósito central.',
        'atencao',
        'Operações / Estoque',
        'processos',
        'Compras feitas sem análise de cobertura e histórico de giro.',
        4,
        4,
        4,
        'alta',
        'Relatório de aging de estoque do ERP (out/2026).',
        'Planejar campanha de liquidação controlada para recuperar caixa.',
        '2026-10-03',
        'em_analise',
        'node-prob-estoque',
      ])
    ).lastInsertRowid
  );
  await dataAdapter.execute(insDiagSql, [
    companyId,
    'Expansão do canal B2B recorrente com maior ticket médio',
    'Contratos mensais recorrentes apresentam margem 6 p.p. superior às vendas avulsas.',
    'oportunidade',
    'Comercial',
    'clientes',
    'Demanda reprimida por entregas programadas em clientes industriais.',
    5,
    3,
    4,
    'alta',
    'Análise de rentabilidade por segmento de cliente.',
    'Estruturar oferta de abastecimento programado com SLA garantido.',
    '2026-10-18',
    'aberto',
    'node-opor-b2b',
  ]);

  // Rich Mind Map linked to diagnostics and objectives
  const richNodes = [
    {
      id: 'root',
      label: 'Vértice Distribuição',
      description: 'Diagnóstico empresarial integrado ao Balanced Scorecard.',
      category: 'root',
      color: '#0F172A',
      icon: 'compass',
      x: 460,
      y: 260,
      parentId: null,
    },
    {
      id: 'persp-fin',
      label: 'Financeira',
      description: 'Rentabilidade, margens, fluxo de caixa e estrutura de custos.',
      category: 'perspective',
      perspective: 'financeira',
      color: '#6366F1',
      icon: 'dollar-sign',
      x: 200,
      y: 100,
      parentId: 'root',
    },
    {
      id: 'node-prob-margem',
      label: 'Margem de Contribuição < 35%',
      description: 'Descontos sem alçada e CMV elevado comprimem a geração de caixa.',
      category: 'problema',
      perspective: 'financeira',
      color: '#EF4444',
      icon: 'alert-triangle',
      x: 20,
      y: 20,
      parentId: 'persp-fin',
      diagnosticId: diag1,
      objectiveIds: [objFin1],
    },
    {
      id: 'node-causa-prec',
      label: 'Precificação desatualizada',
      description: 'Tabela de preços não acompanha reajustes de fornecedores.',
      category: 'causa',
      perspective: 'financeira',
      color: '#F97316',
      icon: 'search',
      x: -180,
      y: 120,
      parentId: 'node-prob-margem',
    },
    {
      id: 'persp-cli',
      label: 'Clientes e Mercado',
      description: 'Retenção, mix rentável e ticket médio B2B.',
      category: 'perspective',
      perspective: 'clientes',
      color: '#06B6D4',
      icon: 'users',
      x: 740,
      y: 100,
      parentId: 'root',
    },
    {
      id: 'node-opor-b2b',
      label: 'Contratos B2B Recorrentes',
      description: 'Oportunidade de elevar ticket médio e previsibilidade de receita.',
      category: 'oportunidade',
      perspective: 'clientes',
      color: '#10B981',
      icon: 'trending-up',
      x: 960,
      y: 40,
      parentId: 'persp-cli',
      objectiveIds: [objCli1],
    },
    {
      id: 'persp-proc',
      label: 'Processos Internos',
      description: 'Eficiência logística e giro de estoque.',
      category: 'perspective',
      perspective: 'processos',
      color: '#10B981',
      icon: 'layers',
      x: 200,
      y: 420,
      parentId: 'root',
    },
    {
      id: 'node-prob-estoque',
      label: 'Estoque Parado > 90 dias',
      description: 'Capital de giro travado em itens sem saída na curva C.',
      category: 'problema',
      perspective: 'processos',
      color: '#EF4444',
      icon: 'package',
      x: -30,
      y: 490,
      parentId: 'persp-proc',
      diagnosticId: diag2,
      objectiveIds: [objProc1],
    },
    {
      id: 'persp-apr',
      label: 'Aprendizado e Crescimento',
      description: 'Rituais de gestão e capacitação de lideranças.',
      category: 'perspective',
      perspective: 'aprendizado',
      color: '#F59E0B',
      icon: 'sparkles',
      x: 740,
      y: 420,
      parentId: 'root',
    },
    {
      id: 'node-sol-rituais',
      label: 'Rituais Mensais de DRE',
      description: 'Treinamento das lideranças para gestão orientada a indicadores.',
      category: 'solucao',
      perspective: 'aprendizado',
      color: '#6366F1',
      icon: 'check-circle',
      x: 960,
      y: 480,
      parentId: 'persp-apr',
      objectiveIds: [objApr1],
    },
  ];
  const richEdges = [
    { id: 'e1', source: 'root', target: 'persp-fin' },
    { id: 'e2', source: 'root', target: 'persp-cli' },
    { id: 'e3', source: 'root', target: 'persp-proc' },
    { id: 'e4', source: 'root', target: 'persp-apr' },
    { id: 'e5', source: 'persp-fin', target: 'node-prob-margem' },
    { id: 'e6', source: 'node-prob-margem', target: 'node-causa-prec', label: 'Causa raiz' },
    { id: 'e7', source: 'persp-cli', target: 'node-opor-b2b' },
    { id: 'e8', source: 'persp-proc', target: 'node-prob-estoque' },
    { id: 'e9', source: 'persp-apr', target: 'node-sol-rituais' },
  ];
  await dataAdapter.execute(
    `UPDATE mind_maps SET nodes_json = ?, edges_json = ?, updated_at = datetime('now') WHERE company_id = ?`,
    [JSON.stringify(richNodes), JSON.stringify(richEdges), companyId]
  );

  // Goals with history
  const insGoalSql = `
    INSERT INTO goals (
      company_id, name, objective_id, indicator_id, initial_value, current_value,
      target_value, range_min, range_max, tolerance_percent, start_date, due_date,
      monthly_targets_json, owner_name, priority, direction, status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const g1 = Number(
    (
      await dataAdapter.execute(insGoalSql, [
        companyId,
        'Atingir Margem de Contribuição de 35%',
        objFin1,
        indIdByCode['MARGEM_CONTRIB_PCT'],
        31.3,
        36.3,
        35.0,
        null,
        null,
        8,
        '2026-01-01',
        '2026-12-31',
        JSON.stringify({
          '2026-01': 32.0,
          '2026-03': 33.0,
          '2026-06': 34.0,
          '2026-09': 34.5,
          '2026-12': 35.0,
        }),
        'Carlos Eduardo',
        'critica',
        'higher_better',
        'atingida',
        'Meta superada no último trimestre após revisão de descontos.',
      ])
    ).lastInsertRowid
  );
  const g2 = Number(
    (
      await dataAdapter.execute(insGoalSql, [
        companyId,
        'Reduzir CMV Percentual para 50,5%',
        objFin1,
        indIdByCode['CMV_PCT'],
        55.5,
        51.6,
        50.5,
        null,
        null,
        5,
        '2026-01-01',
        '2026-12-31',
        JSON.stringify({ '2026-06': 53.0, '2026-12': 50.5 }),
        'Fernanda Lima',
        'alta',
        'lower_better',
        'no_prazo',
        'Negociação com 3 fornecedores ainda em andamento.',
      ])
    ).lastInsertRowid
  );
  const g3 = Number(
    (
      await dataAdapter.execute(insGoalSql, [
        companyId,
        'Manter Cobertura de Estoque entre 30 e 45 dias',
        objProc1,
        indIdByCode['COBERTURA_ESTOQUE'],
        52.0,
        36.9,
        38.0,
        30.0,
        45.0,
        10,
        '2026-01-15',
        '2026-11-30',
        JSON.stringify({ '2026-06': 42, '2026-11': 38 }),
        'Juliana Prado',
        'alta',
        'target_range',
        'atingida',
        'Dentro da faixa ideal operacional.',
      ])
    ).lastInsertRowid
  );
  await dataAdapter.execute(insGoalSql, [
    companyId,
    'Reduzir Estoque Parado para abaixo de R$ 45.000,00',
    objProc1,
    indIdByCode['ESTOQUE_PARADO'],
    98000,
    53000,
    45000,
    null,
    null,
    10,
    '2026-01-15',
    '2026-11-15',
    JSON.stringify({ '2026-06': 68000, '2026-11': 45000 }),
    'Juliana Prado',
    'alta',
    'lower_better',
    'em_atraso',
    'Aguardando campanha de saldão de fim de ano.',
  ]);

  await dataAdapter.execute(
    `INSERT INTO goal_history (goal_id, company_id, previous_target, new_target, previous_current, new_current, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      g1,
      companyId,
      34.0,
      35.0,
      32.1,
      36.3,
      'Revisão de meta semestral após ganho de eficiência na precificação.',
    ]
  );

  // Action Plans (5W2H) across Kanban statuses
  const insActionSql = `
    INSERT INTO action_plans (
      company_id, title, what, why, where_text, when_date, who, how, how_much,
      objective_id, indicator_id, goal_id, diagnostic_id, priority, start_date, due_date,
      completion_percent, checklist_json, notes, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  await dataAdapter.execute(insActionSql, [
    companyId,
    'Implantar alçadas de desconto e nova tabela de preços',
    'Configurar travas de margem mínima por categoria no ERP e publicar tabela revisada.',
    'Estancar erosão da margem de contribuição no canal atacado.',
    'ERP Comercial / Matriz Campinas',
    '2026-12-05',
    'Ricardo Nogueira',
    'Definir faixas de margem com controladoria, parametrizar ERP e treinar equipe de vendas.',
    4500,
    objFin1,
    indIdByCode['MARGEM_CONTRIB_PCT'],
    g1,
    diag1,
    'critica',
    '2026-10-01',
    '2026-12-05',
    75,
    JSON.stringify([
      { id: 'c1', text: 'Levantar margem por família de produto', done: true },
      { id: 'c2', text: 'Aprovar alçadas com diretoria', done: true },
      { id: 'c3', text: 'Configurar bloqueio automático no ERP', done: true },
      { id: 'c4', text: 'Treinar supervisores comerciais', done: false },
    ]),
    'Aderência inicial de 88% nos pedidos de novembro.',
    'in_progress',
  ]);
  await dataAdapter.execute(insActionSql, [
    companyId,
    'Renegociar contratos com os 10 principais fornecedores',
    'Rever tabelas de compra e prazos médios de pagamento.',
    'Reduzir o CMV percentual em 2,5 p.p. até o encerramento do exercício.',
    'Departamento de Compras',
    '2026-12-15',
    'Fernanda Lima',
    'Apresentar projeção anual de volume em troca de rebate e prazo 45/60 dias.',
    1200,
    objFin1,
    indIdByCode['CMV_PCT'],
    g2,
    diag1,
    'alta',
    '2026-11-01',
    '2026-12-15',
    40,
    JSON.stringify([
      { id: 'c1', text: 'Mapear volume comprado nos últimos 12 meses', done: true },
      { id: 'c2', text: 'Enviar pauta de renegociação aos fornecedores A', done: true },
      { id: 'c3', text: 'Fechar aditivos contratuais', done: false },
    ]),
    '4 fornecedores já sinalizaram redução média de 3,2%.',
    'waiting',
  ]);
  await dataAdapter.execute(insActionSql, [
    companyId,
    'Campanha de liquidação do estoque parado (>90 dias)',
    'Criar combos promocionais para girar itens parados da curva C.',
    'Liberar R$ 35 mil em caixa e reduzir custos de armazenagem.',
    'CD Campinas e Televendas',
    '2026-12-10',
    'Juliana Prado',
    'Separar lote de itens parados, definir preço mínimo acima do custo de reposição e disparar oferta.',
    2800,
    objProc1,
    indIdByCode['ESTOQUE_PARADO'],
    g3,
    diag2,
    'alta',
    '2026-11-20',
    '2026-12-10',
    20,
    JSON.stringify([
      { id: 'c1', text: 'Gerar lista auditada de SKUs >90 dias', done: true },
      { id: 'c2', text: 'Aprovar desconto de liquidação', done: false },
      { id: 'c3', text: 'Disparar campanha para carteira ativa', done: false },
    ]),
    'Iniciar primeira semana de dezembro.',
    'todo',
  ]);
  await dataAdapter.execute(insActionSql, [
    companyId,
    'Estruturar pacote comercial de abastecimento B2B recorrente',
    'Desenhar proposta de contrato mensal com entrega programada.',
    'Aumentar previsibilidade de faturamento e ticket médio.',
    'Área Comercial',
    '2027-01-20',
    'Ricardo Nogueira',
    'Selecionar 25 clientes industriais recorrentes e ofertar plano trimestral.',
    3500,
    objCli1,
    indIdByCode['TICKET_MEDIO'],
    null,
    null,
    'media',
    '2026-12-01',
    '2027-01-20',
    0,
    JSON.stringify([
      { id: 'c1', text: 'Desenhar minuta contratual', done: false },
      { id: 'c2', text: 'Definir SLA logístico', done: false },
    ]),
    '',
    'backlog',
  ]);
  await dataAdapter.execute(insActionSql, [
    companyId,
    'Implantar fechamento gerencial do DRE até o 5º dia útil',
    'Padronizar conciliação bancária e plano de contas gerencial no ERP.',
    'Garantir dados tempestivos para a reunião mensal de performance.',
    'Financeiro / Contabilidade',
    '2026-10-15',
    'Fernanda Lima',
    'Criar checklist de fechamento diário e integração automática de extratos.',
    0,
    objFin2,
    indIdByCode['EBITDA'],
    null,
    null,
    'alta',
    '2026-08-01',
    '2026-10-15',
    100,
    JSON.stringify([
      { id: 'c1', text: 'Revisar plano de contas gerencial', done: true },
      { id: 'c2', text: 'Automatizar conciliação bancária', done: true },
    ]),
    'Entregue dentro do prazo. Fechamento de novembro concluído no 4º dia útil.',
    'done',
  ]);

  // Consulting Meetings
  const insMeetSql = `
    INSERT INTO meetings (
      company_id, meeting_date, title, participants, agenda, results_analyzed,
      positives, problems_identified, decisions, pending_items, recommendations,
      next_steps, next_meeting_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  await dataAdapter.execute(insMeetSql, [
    companyId,
    '2026-11-12',
    'Comitê Mensal de Controladoria e BSC — Outubro/2026',
    'Carlos Eduardo (Diretor), Fernanda Lima (Financeiro), Ricardo Nogueira (Comercial), Consultor',
    '1. Análise do DRE de outubro\n2. Evolução da Margem de Contribuição\n3. Status da cobertura de estoque e ações 5W2H',
    'Receita líquida atingiu R$ 382,6 mil (+14,7% YoY). Margem de contribuição alcançou 36,1%, superando a meta de 35%.',
    'Fechamento gerencial entregue no 4º dia útil; redução consistente da inadimplência para 2,11%.',
    'Estoque parado acima de 90 dias ainda em R$ 55,8 mil, pressionando capital de giro.',
    'Aprovada campanha de liquidação de itens sem giro e trava de alçadas de desconto no ERP.',
    'Finalizar renegociação com 3 fornecedores estratégicos da curva A.',
    'Manter disciplina na política comercial e acompanhar semanalmente o giro de estoque.',
    'Publicar campanha de liquidação até 01/12 e revisar projeção orçamentária 2027.',
    '2026-12-10',
  ]);
  await dataAdapter.execute(insMeetSql, [
    companyId,
    '2026-10-10',
    'Revisão Trimestral de Estratégia e Precificação',
    'Carlos Eduardo, Fernanda Lima, Juliana Prado, Consultor',
    '1. Revisão do Mapa Estratégico BSC\n2. Auditoria de descontos comerciais\n3. Diagnóstico de estoque',
    'CMV percentual caiu de 54,1% para 52,0% no trimestre; ticket médio subiu para R$ 1.888,00.',
    'Adesão da equipe comercial ao novo mix de produtos de maior valor agregado.',
    'Descontos manuais ainda representaram 2,4% da receita bruta.',
    'Parametrizar bloqueio de descontos acima de 5% no ERP sem aprovação da diretoria.',
    'Validar relatório de aging de estoque por família.',
    'Alinhar bonificação comercial à margem de contribuição e não apenas ao volume bruto.',
    'Apresentar proposta de alçadas na reunião de novembro.',
    '2026-11-12',
  ]);

  // Second Mind Map for multi-map workflow demo
  await dataAdapter.execute(
    `INSERT INTO mind_maps (
      company_id, name, description, purpose, layout_mode, layout_type, nodes_json, edges_json, created_at
    ) VALUES (?, ?, ?, ?, 'auto', 'right', ?, ?, datetime('now'))`,
    [
      companyId,
      'Brainstorming — Expansão Comercial 2027',
      'Mapa livre para exploração de novos canais, precificação e metas comerciais.',
      'Crescimento de receita B2B',
      JSON.stringify([
        {
          id: 'exp-root',
          label: 'Expansão Comercial 2027',
          description: 'Frentes prioritárias para elevar faturamento e margem em 2027.',
          category: 'root',
          classification: 'objetivo_estrategico',
          color: '#0F172A',
          icon: 'compass',
          emoji: '🚀',
          x: 100,
          y: 260,
          parentId: null,
        },
        {
          id: 'exp-1',
          label: 'Canal B2B Recorrente',
          description: 'Contratos trimestrais com entrega programada para indústrias.',
          category: 'oportunidade',
          classification: 'oportunidade',
          perspective: 'clientes',
          color: '#06B6D4',
          icon: 'trending-up',
          x: 420,
          y: 140,
          parentId: 'exp-root',
        },
        {
          id: 'exp-2',
          label: 'Política de Alçadas e Mix',
          description: 'Trava de descontos e incentivo a itens de maior margem.',
          category: 'solucao',
          classification: 'iniciativa',
          perspective: 'financeira',
          color: '#6366F1',
          icon: 'dollar-sign',
          x: 420,
          y: 360,
          parentId: 'exp-root',
        },
      ]),
      JSON.stringify([
        { id: 'ee1', source: 'exp-root', target: 'exp-1', edgeStyle: 'bezier' },
        { id: 'ee2', source: 'exp-root', target: 'exp-2', edgeStyle: 'bezier' },
      ]),
    ]
  );

  // Seed a realistic saved Scenario in simulation_scenarios (strictly separated from monthly_entries!)
  await dataAdapter.execute(
    `INSERT INTO simulation_scenarios (
      company_id, name, model_type, description, objective, base_period_mode,
      base_year, base_month, variables_json, behavior_rules_json, dre_config_json,
      projection_config_json, notes, status
    ) VALUES (?, ?, ?, ?, ?, 'month', 2026, 11, ?, ?, ?, ?, ?, 'ativo')`,
    [
      companyId,
      'Otimização de Margem & Expansão B2B 2026',
      'melhoria_rentabilidade',
      'Simula crescimento comercial de 8% no faturamento com redução de 3% no CMV via renegociação de fornecedores, mantendo despesas fixas controladas.',
      'Elevar EBITDA mensal acima de R$ 95 mil e sustentar Margem de Contribuição > 37%.',
      JSON.stringify([
        {
          id: 'sim-v1',
          indicatorId: indIdByCode['FAT_BRUTO'],
          indicatorCode: 'FAT_BRUTO',
          adjustmentType: 'pct_increase',
          value: 8,
          active: true,
          note: 'Expansão da carteira de contratos B2B recorrentes',
          projectionBehavior: 'progressive_ramp',
        },
        {
          id: 'sim-v2',
          indicatorId: indIdByCode['CMV'],
          indicatorCode: 'CMV',
          adjustmentType: 'pct_decrease',
          value: 3,
          active: true,
          note: 'Renegociação de tabela com os 10 principais fornecedores',
          projectionBehavior: 'constant',
        },
      ]),
      JSON.stringify([
        { indicatorCode: 'DESPESAS_FIXAS', behavior: 'fixed' },
        { indicatorCode: 'DEDUCOES_VENDAS', behavior: 'prop_revenue', factor: 1 },
        { indicatorCode: 'DESPESAS_VARIAVEIS', behavior: 'prop_revenue', factor: 1 },
      ]),
      JSON.stringify([
        { id: 'dre-1', indicatorCode: 'FAT_BRUTO', label: 'Faturamento Bruto', kind: 'revenue', sign: 1, isBold: true },
        { id: 'dre-2', indicatorCode: 'DEDUCOES_VENDAS', label: '(-) Deduções e Impostos s/ Vendas', kind: 'deduction', sign: -1 },
        { id: 'dre-3', indicatorCode: 'RECEITA_LIQUIDA', label: '(=) Receita Líquida', kind: 'subtotal', sign: 1, isBold: true },
        { id: 'dre-4', indicatorCode: 'CMV', label: '(-) Custo das Mercadorias Vendidas (CMV)', kind: 'cost', sign: -1 },
        { id: 'dre-5', indicatorCode: 'LUCRO_BRUTO', label: '(=) Lucro Bruto', kind: 'subtotal', sign: 1, isBold: true },
        { id: 'dre-6', indicatorCode: 'DESPESAS_VARIAVEIS', label: '(-) Despesas Variáveis Comerciais', kind: 'expense', sign: -1 },
        { id: 'dre-7', indicatorCode: 'MARGEM_CONTRIB', label: '(=) Margem de Contribuição', kind: 'subtotal', sign: 1, isBold: true },
        { id: 'dre-8', indicatorCode: 'DESPESAS_FIXAS', label: '(-) Despesas Fixas Operacionais', kind: 'expense', sign: -1 },
        { id: 'dre-9', indicatorCode: 'EBITDA', label: '(=) Resultado Operacional / EBITDA', kind: 'subtotal', sign: 1, isBold: true },
      ]),
      JSON.stringify({
        horizonMonths: 12,
        startYear: 2026,
        startMonth: 12,
        defaultBehavior: 'constant',
      }),
      'Premissa base: despesas fixas permanecem estáveis com a capacidade operacional atual; deduções e despesas variáveis acompanham o faturamento.',
    ]
  );

  await logAudit(ownerId, companyId, 'SEED', 'company', 'Ambiente demonstrativo Vértice Distribuição [Demo] inicializado.');
}

async function seedApiceDemo(ownerId: number): Promise<void> {
  const res = await dataAdapter.execute(
    `INSERT INTO companies (
      owner_id, legal_name, trade_name, cnpj, logo_url, segment, tax_regime,
      contact_name, phone, email, city, state, consulting_start_date,
      consulting_types_json, monitoring_frequency, description, notes,
      status, is_demo, mission, vision, values_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    [
      ownerId,
      'Ápice Engenharia e Serviços Industriais S/A',
      'Ápice Serviços [Demo]',
      '41.883.120/0001-92',
      '',
      'Prestação de Serviços / Engenharia',
      'Lucro Presumido',
      'Mariana Vasconcelos',
      '(31) 99145-7720',
      'mariana@apiceservicos.demo.br',
      'Belo Horizonte',
      'MG',
      '2025-06-01',
      JSON.stringify(['Financeira', 'Contábil', 'Gestão empresarial']),
      'Quinzenal',
      'Empresa demonstrativa prestadora de serviços de engenharia com foco em previsibilidade de caixa, retenção de contratos e margem líquida.',
      'Requer atenção nos lançamentos de novembro e controle de inadimplência.',
      'atencao',
      'Entregar projetos de manutenção e engenharia industrial com máxima confiabilidade técnica.',
      'Dobrar a base de contratos recorrentes até 2027 com margem líquida superior a 18%.',
      'Segurança, rigor técnico, pontualidade e sustentabilidade financeira.',
    ]
  );
  const companyId = Number(res.lastInsertRowid);
  await bootstrapCompanyDefaults(companyId);

  const insIndSql = `
    INSERT INTO indicators (
      company_id, code, name, description, category, department, perspective,
      unit, type, formula, aggregation, frequency, source, owner_name,
      target_value, direction, decimals, status, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'mensal', ?, 'Mariana Vasconcelos', ?, ?, ?, 'ativo', ?)
  `;

  const codes = [
    'FAT_BRUTO',
    'DEDUCOES_VENDAS',
    'RECEITA_LIQUIDA',
    'DESPESAS_VARIAVEIS',
    'DESPESAS_FIXAS',
    'LUCRO_LIQUIDO',
    'MARGEM_LIQUIDA',
    'FLUXO_CAIXA',
    'INADIMPLENCIA',
    'QTD_CLIENTES',
    'RETENCAO_CLIENTES',
  ];
  const targets: Record<string, number> = {
    FAT_BRUTO: 260000,
    RECEITA_LIQUIDA: 225000,
    MARGEM_LIQUIDA: 18,
    INADIMPLENCIA: 2.5,
    RETENCAO_CLIENTES: 95,
  };
  const idMap: Record<string, number> = {};
  for (let idx = 0; idx < codes.length; idx++) {
    const code = codes[idx];
    const spec = PREDEFINED_INDICATORS.find((p) => p.code === code);
    if (!spec) continue;
    const r = await dataAdapter.execute(insIndSql, [
      companyId,
      spec.code,
      spec.name,
      spec.description,
      spec.category,
      spec.department,
      spec.perspective,
      spec.unit,
      spec.type,
      spec.formula,
      spec.aggregation,
      spec.source,
      targets[code] ?? null,
      spec.direction,
      spec.decimals,
      idx + 1,
    ]);
    idMap[code] = Number(r.lastInsertRowid);
  }

  // 2026 Jan..Oct (leaving Nov & Dec pending so portfolio highlights pending entries!)
  const insEntrySql = `
    INSERT INTO monthly_entries (company_id, indicator_id, year, month, value, source, notes, is_calculated)
    VALUES (?, ?, ?, ?, ?, 'ERP Serviços', '', 0)
  `;
  const fats2026 = [218000, 224000, 229000, 235000, 241000, 238000, 244000, 249000, 251000, 246000];
  for (let i = 0; i < fats2026.length; i++) {
    const fat = fats2026[i];
    const m = i + 1;
    const ded = Math.round(fat * 0.135);
    const rec = fat - ded;
    const dv = Math.round(rec * 0.24);
    const df = 114000 + (m % 2) * 2500;
    const ll = Math.round(rec - dv - df);
    const pairs: [string, number][] = [
      ['FAT_BRUTO', fat],
      ['DEDUCOES_VENDAS', ded],
      ['DESPESAS_VARIAVEIS', dv],
      ['DESPESAS_FIXAS', df],
      ['LUCRO_LIQUIDO', ll],
      ['FLUXO_CAIXA', ll + 4500],
      ['INADIMPLENCIA', Number((3.8 + (m % 3) * 0.35).toFixed(2))],
      ['QTD_CLIENTES', 34 + Math.floor(i / 2)],
      ['RETENCAO_CLIENTES', Number((93.5 + (i % 3) * 0.4).toFixed(2))],
    ];
    for (const [code, val] of pairs) {
      if (idMap[code]) {
        await dataAdapter.execute(insEntrySql, [companyId, idMap[code], 2026, m, val]);
      }
    }
  }
  await recalculateCompanyFormulas(companyId, [2026]);

  // Dashboard
  await dataAdapter.execute(
    `INSERT INTO dashboards (company_id, name, department, description, widgets_json, is_default) VALUES (?, ?, ?, ?, ?, 1)`,
    [
      companyId,
      'Painel Financeiro & Contratos',
      'Diretoria',
      'Acompanhamento de receita líquida, margem líquida, caixa e retenção.',
      JSON.stringify([
        {
          id: 'ap-1',
          type: 'kpi_card',
          title: 'Receita Líquida',
          color: '#6366F1',
          colSpan: 4,
          rowHeight: 'sm',
          indicatorIds: [idMap['RECEITA_LIQUIDA']],
          periodMode: 'selected_month',
          showTarget: true,
          order: 0,
        },
        {
          id: 'ap-2',
          type: 'kpi_card',
          title: 'Margem Líquida',
          color: '#10B981',
          colSpan: 4,
          rowHeight: 'sm',
          indicatorIds: [idMap['MARGEM_LIQUIDA']],
          periodMode: 'selected_month',
          showTarget: true,
          order: 1,
        },
        {
          id: 'ap-3',
          type: 'kpi_card',
          title: 'Inadimplência',
          color: '#EF4444',
          colSpan: 4,
          rowHeight: 'sm',
          indicatorIds: [idMap['INADIMPLENCIA']],
          periodMode: 'selected_month',
          showTarget: true,
          order: 2,
        },
        {
          id: 'ap-4',
          type: 'line_chart',
          title: 'Evolução Faturamento vs Lucro Líquido',
          color: '#06B6D4',
          colSpan: 12,
          rowHeight: 'md',
          indicatorIds: [idMap['FAT_BRUTO'], idMap['LUCRO_LIQUIDO']],
          periodMode: 'full_year',
          order: 3,
        },
      ]),
    ]
  );

  // One objective, goal, meeting & action plan
  const objId = Number(
    (
      await dataAdapter.execute(
        `INSERT INTO strategic_objectives (
          company_id, name, description, perspective, department, justification,
          owner_name, start_date, due_date, priority, status, weight, initiatives_json
        ) VALUES (?, ?, ?, 'financeira', 'Financeiro', ?, 'Mariana Vasconcelos', '2026-01-01', '2026-12-31', 'critica', 'em_risco', 40, ?)`,
        [
          companyId,
          'Reduzir Inadimplência para abaixo de 2,5%',
          'Implantar régua de cobrança preventiva e análise de crédito pré-contrato.',
          'Inadimplência atual de 4,15% compromete previsibilidade do fluxo de caixa.',
          JSON.stringify(['Régua automática de cobrança D-3, D+1 e D+7']),
        ]
      )
    ).lastInsertRowid
  );

  await dataAdapter.execute(
    `INSERT INTO goals (
      company_id, name, objective_id, indicator_id, initial_value, current_value,
      target_value, tolerance_percent, start_date, due_date, owner_name, priority, direction, status, notes
    ) VALUES (?, ?, ?, ?, 4.8, 4.15, 2.5, 10, '2026-01-01', '2026-11-20', 'Mariana Vasconcelos', 'critica', 'lower_better', 'em_atraso', 'Cobrança preventiva em fase de ativação.')`,
    [companyId, 'Reduzir Inadimplência para 2,5%', objId, idMap['INADIMPLENCIA']]
  );

  await dataAdapter.execute(
    `INSERT INTO action_plans (
      company_id, title, what, why, where_text, when_date, who, how, how_much,
      objective_id, indicator_id, priority, start_date, due_date, completion_percent, checklist_json, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'critica', '2026-11-01', '2026-12-02', 30, ?, 'in_progress')`,
    [
      companyId,
      'Implantar régua automatizada de cobrança',
      'Configurar alertas de vencimento por e-mail e WhatsApp integrados ao ERP.',
      'Reduzir atrasos superiores a 15 dias na carteira de contratos.',
      'Financeiro BH',
      '2026-12-02',
      'Mariana Vasconcelos',
      'Integrar módulo de cobrança bancária e definir script de renegociação.',
      1800,
      objId,
      idMap['INADIMPLENCIA'],
      JSON.stringify([
        { id: 'a1', text: 'Mapear clientes recorrentes em atraso', done: true },
        { id: 'a2', text: 'Configurar régua automática D-3 e D+2', done: false },
      ]),
    ]
  );

  await dataAdapter.execute(
    `INSERT INTO meetings (
      company_id, meeting_date, title, participants, agenda, results_analyzed,
      positives, problems_identified, decisions, pending_items, recommendations,
      next_steps, next_meeting_date
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      companyId,
      '2026-11-05',
      'Reunião Quinzenal de Caixa e Cobrança',
      'Mariana Vasconcelos, Consultor',
      'Revisão de fluxo de caixa e títulos em aberto.',
      'Margem líquida em 17,6% próximo da meta de 18%.',
      'Retenção de contratos acima de 94%.',
      'Lançamentos de novembro pendentes e inadimplência acima da faixa.',
      'Ativar régua de cobrança até fim de novembro.',
      'Enviar balancete de novembro até 03/12.',
      'Revisar cláusula de multa e reajuste nos novos contratos.',
      'Reunião de fechamento de novembro.',
      '2026-12-04',
    ]
  );
}
