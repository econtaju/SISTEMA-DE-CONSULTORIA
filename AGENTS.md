# AGENTS.md — Guia Arquitetural e Operacional para Agentes de IA

Este documento descreve a arquitetura, os módulos, as regras de negócio, a API Operacional v1, o Servidor MCP, a CLI `consultoria` e os mecanismos de segurança do **BPH Consultoria — Sistema de Gestão de Consultoria Empresarial**.

---

## 1. Arquitetura Compartilhada

```text
Interface Web (React 19 + Vite) ─────┐
                                     │
CLI (`consultoria`) ─────────────────┼── server/aiPlatformService.ts + Motores Oficiais (src/utils/*)
                                     │                 │
API REST (`/api/v1/*`) ──────────────┤                 ▼
Servidor MCP (`/api/mcp`) ───────────┘      server/dal (SQLite local | PostgreSQL/Supabase isolado)
```

- **Backend:** Node.js + Express (`server/app.ts`, `server/routes.ts`) com suporte dual a **SQLite** (`node:sqlite` em modo WAL) e **PostgreSQL / Supabase** (`server/dal/postgresAdapter.ts` + `server/dal/sqlDialect.ts` com isolamento por schema e prefixo de tabela via `BPH_TABLES`).
- **Frontend:** React 19 + TypeScript + Tailwind CSS 4 + React Flow (`@xyflow/react`) + Recharts.
- **Fonte Única de Verdade (sem duplicação de cálculos):**
  - Fórmulas de indicadores: `src/utils/formulaEngine.ts` (`evaluateFormula`, `sortIndicatorsTopologically`).
  - Motor de Raio-X Empresarial: `src/utils/initialAnalysisEngine.ts` (`calculateInitialAnalysis`).
  - Motor de Simulações (sem alterar dados reais): `src/utils/simulationEngine.ts` (`runSimulation`, `computeMultiMonthProjection`).
  - Cascata OKR: `server/okrCascadeService.ts` (`recomputeOkrCascadeForCompany`).
  - Cálculos do Mapa Mental (planilhas e calculadora científica): `src/utils/calcEngine.ts`.

---

## 2. Módulos e Tabelas Principais

| Módulo | Tabelas Principais | Serviço Compartilhado |
|---|---|---|
| Empresas & Responsáveis | `companies`, `company_responsibles`, `departments` | `listCompanies`, `getCompanyDetails`, `createCompany`, `updateCompany` |
| Indicadores & Lançamentos | `indicators`, `monthly_entries`, `entry_history` | `listIndicators`, `listMonthlyEntries`, `upsertMonthlyEntry` |
| Raio-X Empresarial | `company_initial_analyses` | `getRaioX`, `updateRaioX` |
| Simulações | `simulation_scenarios` | `listSimulations`, `executeSimulationAdHoc` |
| OKRs & BSC | `strategic_objectives`, `objective_relations`, `goals`, `goal_history`, `goal_monthly_progress` | `listOkrsAndBsc`, `createObjective`, `createKeyResultGoal`, `updateKeyResultProgress` |
| Diagnósticos (Matriz GUT) | `diagnostics` | `listDiagnostics`, `createDiagnostic` |
| Acompanhamentos & 5W2H | `meetings`, `action_plans` | `listFollowUpsAndActions`, `createMeeting`, `createActionPlan`, `updateActionPlan` |
| Relatórios & Contexto | `saved_reports` + agregação multi-módulo | `getExecutiveReport`, `getCompanyContext` |
| Mapas Mentais | `mind_maps`, `mind_map_versions` | `MindMapModule.tsx` |
| Plataforma IA & Auditoria | `ai_integrations`, `ai_audit_logs`, `ai_idempotency_keys` | `server/aiAuthService.ts`, `server/aiApiV1Routes.ts`, `server/mcpServerRoutes.ts` |

> **Regra de isolamento PostgreSQL/Supabase:** Toda nova tabela deve ser registrada em `BPH_TABLES` em `server/dal/sqlDialect.ts`.

---

## 3. Segurança, Autenticação e Permissões Granulares

1. **Tokens de Integração (`bph_int_...`):**
   - Gerados na aba **Integrações e IA** (`/integracoes-ia`).
   - Apenas o hash **SHA-256** é armazenado em `ai_integrations.token_hash`; o segredo completo é exibido somente no momento da criação ou rotação.
   - Autenticação aceita `Authorization: Bearer bph_int_...` ou `X-API-Key: bph_int_...`.
2. **Princípio do Menor Privilégio:**
   - Novas integrações iniciam em modo **somente leitura**.
   - Permissões são configuráveis por módulo (`read`, `create`, `update`, `simulate`, `report`, `critical`) e por **escopo de empresas autorizadas** (`allowAllCompanies` ou lista explícita `allowedCompanyIds`).
   - Exclusões em massa, alterações de fórmulas de indicadores e execução arbitrária de SQL **não são expostas** para agentes externos.
3. **Integridade e Auditoria:**
   - Idempotência via header `Idempotency-Key` em rotas de escrita da API v1.
   - Rate limit por integração (`rate_limit_per_min`).
   - Todas as chamadas MCP, API e CLI são gravadas em `ai_audit_logs` com mascaramento automático de campos sensíveis (`[REDACTED]`).
   - Dados reais, calculados, subjetivos (diagnósticos) e projetados (simulações) são explicitamente diferenciados nos payloads. Valores ausentes retornam `null` e nunca são inventados.

---

## 4. API Operacional REST v1 (`/api/v1`)

- `GET /api/v1/health` — Status e versões.
- `GET /api/v1/openapi.json` — Especificação OpenAPI 3.1.
- `GET /api/v1/me` — Identidade, empresas autorizadas e matriz de permissões.
- `GET/POST /api/v1/companies` | `GET/PATCH /api/v1/companies/:companyId`
- `GET /api/v1/companies/:companyId/context` — Contexto consolidado (`consultar_contexto_empresa`).
- `GET /api/v1/companies/:companyId/indicators`
- `GET/POST /api/v1/companies/:companyId/entries`
- `GET/PUT /api/v1/companies/:companyId/raiox`
- `GET /api/v1/companies/:companyId/simulations` | `POST /api/v1/companies/:companyId/simulations/run`
- `GET /api/v1/companies/:companyId/okrs` | `GET /api/v1/companies/:companyId/bsc`
- `POST /api/v1/companies/:companyId/objectives` | `POST /api/v1/companies/:companyId/goals` | `PATCH /api/v1/companies/:companyId/goals/:goalId`
- `GET/POST /api/v1/companies/:companyId/diagnostics`
- `GET /api/v1/companies/:companyId/followups` | `POST /api/v1/companies/:companyId/meetings` | `POST /api/v1/companies/:companyId/actions` | `PATCH /api/v1/companies/:companyId/actions/:actionId`
- `GET /api/v1/companies/:companyId/reports/executive`

---

## 5. Servidor MCP (`/api/mcp`)

- Transporte: **Streamable HTTP** (`POST /api/mcp`, `GET /api/mcp`, `DELETE /api/mcp`, protocolo `2025-03-26`).
- Catálogo público de metadados: `GET /api/mcp/tools`.
- Principais ferramentas: `consultar_contexto_empresa`, `listar_empresas`, `buscar_empresa`, `consultar_empresa`, `cadastrar_empresa`, `atualizar_empresa`, `listar_lancamentos`, `criar_lancamento`, `listar_indicadores`, `identificar_desvios_indicadores`, `consultar_raio_x`, `atualizar_raio_x`, `listar_simuladores`, `executar_simulacao`, `listar_okrs`, `identificar_okrs_em_risco`, `criar_objetivo`, `criar_resultado_chave`, `registrar_progresso_okr`, `consultar_bsc`, `cadastrar_objetivo_estrategico`, `listar_diagnosticos`, `identificar_dimensoes_criticas`, `criar_diagnostico`, `listar_acompanhamentos`, `listar_acoes_atrasadas`, `registrar_acompanhamento`, `criar_acao`, `atualizar_acao`, `gerar_relatorio_gerencial`.

### Conexão com Claude Code
```bash
claude mcp add --transport http bph-consultoria https://SEU-DOMINIO/api/mcp \
  --header "Authorization: Bearer SEU_TOKEN_BPH_INT"
```

### Conexão com ChatGPT / Clientes MCP Compatíveis
- URL do servidor MCP: `https://SEU-DOMINIO/api/mcp`
- Autenticação: Bearer Token (`SEU_TOKEN_BPH_INT`) gerado na aba **Integrações e IA**.

---

## 6. Ferramenta CLI (`consultoria`)

- Código-fonte: `cli/consultoria.ts` (`npm run cli -- <comando>` ou `npm link` para uso global como `consultoria`).
- Sessão salva em `~/.consultoria-cli/config.json` (permissão `0600`).
- Suporte a `--json`, `--dry-run`, `--empresa <ID>`, `--ano`, `--mes`, `--help` e `--version`.

---

## 7. Variáveis de Ambiente & Implantação

- `BPH_DB_CLIENT`: `sqlite` (padrão local) ou `postgres` (produção/Supabase).
- `DATABASE_URL`: string de conexão PostgreSQL (quando `BPH_DB_CLIENT=postgres`).
- `BPH_DB_SCHEMA` / `BPH_DB_TABLE_PREFIX`: isolamento de schema/prefixo no PostgreSQL.
- `SESSION_SECRET`: segredo HMAC para sessões web.
- `ALLOWED_ORIGINS`: lista de origens CORS autorizadas (separadas por vírgula).
- Comandos de validação: `npm run lint`, `npm test`, `npm run build`.
