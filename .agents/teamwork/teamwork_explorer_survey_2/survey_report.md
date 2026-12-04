# Survey Report — Backend, Banco de Dados, Autenticação & APIs (OKR Cascade)

**Resumo Executivo:** O sistema utiliza um DAL dual-engine (`SQLite` / `PostgreSQL`), operando em ambiente ativo sobre **PostgreSQL/Supabase** (`schema = bph_consultoria`, `prefixo = bph_`). As tabelas `strategic_objectives`, `goals` e `action_plans` já possuem colunas básicas de vínculo (`objective_id`, `goal_id`, `progress_source`, `progress_percent`), com registros reais sem vínculo em produção (`2/2` metas com `objective_id = NULL`, `2/3` ações com `goal_id = NULL`). Foram identificadas **lacunas críticas de propagação bottom-up** (5 endpoints que criam/atualizam metas/lançamentos/indicadores sem chamar `recomputeOkrCascadeForCompany`), **risco de sobrescrita bidirecional** em `recomputeGoalSummary` vs `progress_source`, **ausência de suporte explícito no backend aos 4 tipos de meta** (especialmente meta de porcentagem específica `X%` e indicador de tarefa específico), e **bugs sutis de atualização parcial** em `PUT /goals/:id` e `PUT /action-plans/:id`.

---

## 1. Tecnologia do Banco de Dados e Schema Atual

### 1.1 Arquitetura DAL e Motor Ativo
- **Seleção de Motor**: `server/env.ts:80-83` e `server/dal/index.ts:29-51`.
  - Em `.env` ativo: `BPH_DB_CLIENT="postgres"`, `BPH_DB_SCHEMA="bph_consultoria"`, `BPH_DB_TABLE_PREFIX="bph_"`.
  - Conexão Postgres via `pg.Pool` (`server/dal/postgresAdapter.ts:71-77`) com tradutor SQLite→Postgres `translateSqliteToPostgres` (`server/dal/sqlDialect.ts:158-322`).
  - **Regra de Isolamento**: Toda tabela deve constar no array `BPH_TABLES` (`server/dal/sqlDialect.ts:9-46`, atualmente 36 tabelas) para ser qualificada como `"bph_consultoria"."bph_<tabela>"`.
- **Estado do SQLite local (`data/bph.sqlite`)**: Contém 0 registros (`users: 0`, `companies: 0`) e schema desatualizado (não possui `bph_company_responsibles` nem colunas recentes `progress_source`, `responsible_id`, `progress_percent`), pois o ambiente ativo utiliza PostgreSQL.

### 1.2 Schema Verificado em Produção (`bph_consultoria`) e `server/db.ts`

#### Tabela `strategic_objectives` (`bph_strategic_objectives`) — `server/db.ts:88-108, 581-583`
| Coluna | Tipo (PG / SQLite) | Nullable / Default | Observação |
|---|---|---|---|
| `id` | `integer` / `INTEGER PRIMARY KEY AUTOINCREMENT` | `NOT NULL` | PK |
| `company_id` | `integer` | `NOT NULL` | FK `companies(id) ON DELETE CASCADE` |
| `name` | `text` | `NOT NULL` | Título do objetivo |
| `description`, `justification`, `owner_name`, `start_date`, `due_date` | `text` | `DEFAULT ''` | Campos descritivos/datas |
| `perspective` | `text` | `NOT NULL DEFAULT 'financeira'` | BSC (`financeira`, `clientes`, `processos`, `aprendizado`, `''`) |
| `department` | `text` | `DEFAULT 'Diretoria'` | Área |
| `priority` | `text` | `NOT NULL DEFAULT 'alta'` | `critica`, `alta`, `media`, `baixa` |
| `status` | `text` | `NOT NULL DEFAULT 'em_andamento'` | `nao_iniciado`, `em_andamento`, `em_risco`, `concluido` |
| `weight` | `double precision` / `REAL` | `NOT NULL DEFAULT 1` | Peso (não usado na média atual de `computeObjectiveProgress`) |
| `progress_percent` | `double precision` / `REAL` | `NOT NULL DEFAULT 0` | Adicionada em `db.ts:582`, atualizada por `okrCascadeService` |
| `responsible_id` | `integer` | `DEFAULT NULL` | FK lógica `company_responsibles(id)` |
| `diagnostic_id`, `parent_objective_id`, `scenario_id` | `integer` | `DEFAULT NULL` | Vínculos opcionais |
| `mind_map_node_id` | `text` | `DEFAULT NULL` | Rastreabilidade Mapa Mental |
| `initiatives_json` | `text` | `NOT NULL DEFAULT '[]'` | JSON array de strings |
| `archived_at` | `text` | `DEFAULT NULL` | Soft-delete |
| `created_at` | `text` | `NOT NULL DEFAULT UTC` | Timestamp |

#### Tabela `goals` (`bph_goals`) — `server/db.ts:228-250, 584-587`
| Coluna | Tipo (PG / SQLite) | Nullable / Default | Observação |
|---|---|---|---|
| `id` | `integer` | `NOT NULL` | PK |
| `company_id` | `integer` | `NOT NULL` | FK `companies(id) ON DELETE CASCADE` |
| `name` | `text` | `NOT NULL` | Título da meta/KR |
| `objective_id` | `integer` | `DEFAULT NULL` | FK `strategic_objectives(id) ON DELETE SET NULL` |
| `indicator_id` | `integer` | `DEFAULT NULL` | FK `indicators(id) ON DELETE SET NULL` |
| `initial_value` | `double precision` | `NOT NULL DEFAULT 0` | Linha de base |
| `current_value` | `double precision` | `DEFAULT NULL` | Valor atual (ou `%` quando `progress_source='activities'`) |
| `target_value` | `double precision` | `NOT NULL DEFAULT 0` | Valor alvo |
| `range_min`, `range_max` | `double precision` | `DEFAULT NULL` | Faixa para `direction='target_range'` |
| `tolerance_percent` | `double precision` | `NOT NULL DEFAULT 10` | Tolerância |
| `start_date`, `due_date` | `text` | `DEFAULT ''` | Vigência |
| `monthly_targets_json` | `text` | `NOT NULL DEFAULT '{}'` | Metas mensais `"YYYY-MM": number` |
| `tracking_mode` | `text` | `NOT NULL DEFAULT 'snapshot'` | `'cumulative' \| 'snapshot' \| 'average'` |
| `progress_source` | `text` | `NOT NULL DEFAULT 'metric'` | `'metric' \| 'activities'` (`db.ts:586`) |
| `direction` | `text` | `NOT NULL DEFAULT 'higher_better'` | `'higher_better' \| 'lower_better' \| 'target_range'` |
| `status` | `text` | `NOT NULL DEFAULT 'no_prazo'` | `'no_prazo' \| 'atencao' \| 'em_atraso' \| 'atingida'` |
| `priority` | `text` | `NOT NULL DEFAULT 'alta'` | Prioridade |
| `owner_name`, `notes` | `text` | `DEFAULT ''` | Responsável textual / notas |
| `responsible_id`, `scenario_id` | `integer` | `DEFAULT NULL` | Vínculos opcionais |
| `archived_at` | `text` | `DEFAULT NULL` | Soft-delete |
| `updated_at` | `text` | `NOT NULL DEFAULT UTC` | Última atualização |

Tabelas auxiliares de metas:
- `bph_goal_history` (`server/db.ts:253-263`): registra alterações de `target_value` e `current_value`.
- `bph_goal_monthly_progress` (`server/db.ts:265-278`): lançamentos mensais manuais por meta (`UNIQUE(goal_id, year, month)`).

#### Tabela `action_plans` (`bph_action_plans`) — `server/db.ts:280-307, 588-589`, `server/migrations.ts:380-381`
| Coluna | Tipo | Nullable / Default | Observação |
|---|---|---|---|
| `id`, `company_id` | `integer` | `NOT NULL` | PK / Tenant |
| `title` | `text` | `NOT NULL` | Título da tarefa/ação |
| `what`, `why`, `where_text`, `when_date`, `who`, `how`, `notes` | `text` | `DEFAULT ''` | Campos 5W2H |
| `how_much` | `double precision` | `NOT NULL DEFAULT 0` | Custo |
| `objective_id` | `integer` | `DEFAULT NULL` | FK `strategic_objectives(id) ON DELETE SET NULL` |
| `indicator_id` | `integer` | `DEFAULT NULL` | FK `indicators(id) ON DELETE SET NULL` |
| `goal_id` | `integer` | `DEFAULT NULL` | FK `goals(id) ON DELETE SET NULL` |
| `diagnostic_id`, `meeting_id`, `scenario_id`, `responsible_id` | `integer` | `DEFAULT NULL` | Vínculos opcionais |
| `baseline_indicator_value` | `double precision` | `DEFAULT NULL` | Snapshot inicial do indicador (`migrations.ts:380`) |
| `baseline_period_label` | `text` | `NOT NULL DEFAULT ''` | Período do snapshot (`migrations.ts:381`) |
| `completion_percent` | `integer` | `NOT NULL DEFAULT 0` | Progresso 0..100 da tarefa |
| `checklist_json`, `attachments_json` | `text` | `NOT NULL DEFAULT '[]'` | Checklist / anexos |
| `status` | `text` | `NOT NULL DEFAULT 'todo'` | `'backlog' \| 'todo' \| 'in_progress' \| 'waiting' \| 'done'` |
| `archived_at` | `text` | `DEFAULT NULL` | Soft-delete |

#### Tabelas de Usuários, Empresas & Responsáveis
- `bph_users` (`server/db.ts:24-34`, `migrations.ts:321-324`): `id, name, email (UNIQUE), password_hash, recovery_hash, role ('ADMIN'|'CONSULTANT'|'CLIENT'|'VIEWER'), title, phone, client_company_id, is_active, invited_by, last_login_at, created_at`.
- `bph_companies` (`server/db.ts:36-62`, `migrations.ts:160-165`): `id, owner_id (FK users), legal_name, trade_name, status, is_demo, usar_bsc, mission, vision, values_text, archived_at, created_at`.
- `bph_company_responsibles` (`server/db.ts:556-569`): `id, company_id, name, role_title, department, email, phone, avatar_color, is_active, created_at`.

---

## 2. Dados Existentes em Produção e Cuidados Obrigatórios de Migração

### 2.1 Snapshot Read-Only do Banco Ativo (`bph_consultoria`)
- `bph_users`: **1** usuário
- `bph_companies`: **1** empresa
- `bph_indicators`: **23** indicadores
- `bph_strategic_objectives`: **1** objetivo
- `bph_goals`: **2** metas ativas:
  - 1 com `direction='higher_better'`, `progress_source='metric'`, `tracking_mode='snapshot'`, `indicator_id != NULL`, **`objective_id = NULL`**
  - 1 com `direction='lower_better'`, `progress_source='metric'`, `tracking_mode='snapshot'`, `indicator_id != NULL`, **`objective_id = NULL`**
- `bph_action_plans`: **3** planos de ação ativos:
  - **2 com `objective_id = NULL` e `goal_id = NULL`**
  - 1 vinculado
  - Todos com `indicator_id != NULL`
- `bph_schema_migrations`: 4 migrations registradas (`2026_11_phase1_company_usar_bsc`, `2026_11_phase1_meta_consolidation`, `2026_11_phase2_client_portal_rbac`, `2026_11_phase3_workflow_connections`).

### 2.2 Regras Obrigatórias para Preservação de Dados
1. **Migrations 100% aditivas e idempotentes**:
   - Usar `ensureTableColumn(table, col, def)` (`server/migrations.ts:59-85`), que consulta `information_schema.columns` (Postgres) ou `PRAGMA table_info` (SQLite) antes de executar `ALTER TABLE`.
   - Toda nova coluna em `bph_goals` (ou `bph_action_plans`/`bph_strategic_objectives`) deve ser **nullable (`DEFAULT NULL`)** ou possuir **`DEFAULT` seguro** e sintaxe compatível com `translateSqliteToPostgres`.
   - Registrar em `schema_migrations` via `recordMigration` (`INSERT OR IGNORE`, traduzido para `ON CONFLICT DO NOTHING`).
   - Se criar tabela nova, incluí-la em `BPH_TABLES` (`server/dal/sqlDialect.ts:9-46`).
2. **Compatibilidade com registros órfãos (`objective_id = NULL`, `goal_id = NULL`)**:
   - Os 2 objetivos/metas e 2/3 ações em produção não possuem `objective_id`/`goal_id`.
   - Todas as queries, mappers, schemas Zod e engines devem aceitar `null`/`undefined` sem erro e sem forçar vínculo obrigatório.
3. **Preservação do SQLite e Postgres**:
   - Se rodar testes ou dev em SQLite, `initializeDatabase()` (`server/db.ts:17-596`) garante criação idempotente de tabelas/colunas sem apagar dados.
4. **Filtro `archived_at IS NULL` ausente em `okrCascadeService.ts`**:
   - Em `server/okrCascadeService.ts:30-35`, a query de `strategic_objectives` não possui `AND archived_at IS NULL`, diferentemente de `goals` (`linha 39`) e `action_plans` (`linha 45`). Deve ser adicionado para evitar mutações em objetivos arquivados.

---

## 3. Mapeamento Completo de Endpoints e Propagação Bottom-Up

### 3.1 Autenticação e Acesso
| Método & Rota | Arquivo:Linha | Auth / RBAC | Observações |
|---|---|---|---|
| `GET /api/auth/status` | `routes.ts:134` | Público | Retorna `initialized`, `singleUserMode`, `envPasscodeActive` |
| `POST /api/auth/setup` | `routes.ts:155` | Público (1º admin) | Bloqueia se `COUNT(users) > 0` ou fora de `ADMIN_ALLOWED_EMAIL` |
| `POST /api/auth/login` | `routes.ts:230` | Público | Valida `is_active`, `singleUserMode`, `ADMIN_PASSCODE` ou `scrypt`; atualiza `last_login_at` |
| `POST /api/auth/recover` | `routes.ts:349` | Público | Bloqueado se `ADMIN_PASSCODE` ativo ou `role === 'CLIENT'` |
| `GET /api/auth/me` | `routes.ts:396` | `requireAuth` | Retorna `req.user` |
| `POST /api/auth/logout` | `routes.ts:400` | `requireAuth` | Revoga token em memória |
| `PUT /api/auth/profile` | `routes.ts:405` | `requireAuth + requireConsultant` | Atualiza perfil/senha |
| `POST /api/auth/request-access`, `GET /api/auth/access-decision` | `accessControlRoutes.ts:112,147` | Público / Token assinado | Fluxo de aprovação de acesso |
| `GET /api/portal/dashboard` | `clientPortalRoutes.ts:420` | `requireAuth + requireClientPortal` | Somente leitura para `CLIENT` (lê `goals` e `action_plans`) |

### 3.2 Objetivos Estratégicos, Metas/KRs, Planos de Ação e Cascata OKR
*(Todos montados após `apiRouter.use(requireAuth, requireConsultant)` em `server/routes.ts:465`, com checagem `parseCompanyId` / `parseOwnedCompanyId`)*

| Método & Rota | Arquivo:Linha | Validação / Payload | Dispara `recomputeOkrCascadeForCompany`? | Falhas / Gaps Encontrados |
|---|---|---|---|---|
| `GET /api/companies/:companyId/bsc` | `routes.ts:3565` | `companyId` | N/A | Retorna `{ objectives, relations }` |
| `POST /api/companies/:companyId/bsc/objectives` | `routes.ts:3618` | `objectiveSchema` (`routes.ts:3586-3616`), inclui opcional `createGoal` e `createActionTitle` | **NÃO** | **FALHA**: Ao usar `createGoal` ou `createActionTitle` na criação do objetivo, não chama `recomputeGoalSummary` nem `recomputeOkrCascadeForCompany(companyId)`; `createGoal` também não aceita `progressSource`/`trackingMode`. |
| `PUT /api/companies/:companyId/bsc/objectives/:id` | `routes.ts:3759` | `objectiveSchema.partial()` | **SIM** (`linha 3805`) | Ok — recalcula `progress_percent` e `status`. |
| `DELETE /api/companies/:companyId/bsc/objectives/:id` | `routes.ts:3828` | Soft-delete `archived_at` | **NÃO** | Deixa `goals.objective_id` e `action_plans.objective_id` apontando para objetivo arquivado (UI filtra objetivos ativos, mas `recomputeOkrCascadeForCompany` ainda lê objetivo arquivado por falta de `archived_at IS NULL`). |
| `GET /api/companies/:companyId/goals` | `routes.ts:3929` | `companyId` | N/A | Retorna `{ goals, history, progress }`. **Gap**: não retorna resumo de contribuição das tarefas vinculadas junto à meta. |
| `POST /api/companies/:companyId/goals` | `routes.ts:3987` | `goalSchema` (`routes.ts:3957-3978`) | **SIM** (`linha 4045`) | **Conflito**: Se `indicatorId` e `progressSource='activities'` forem enviados juntos, `recomputeGoalSummary` (4043) grava valor do indicador e `recomputeOkrCascadeForCompany` (4045) sobrescreve com `%` de atividades. |
| `PUT /api/companies/:companyId/goals/:id` | `routes.ts:4055` | `goalSchema.partial()` | **SIM** (`linha 4157`) | **FALHA 1**: `recomputeGoalSummary` só roda se `d.trackingMode !== current.tracking_mode` (`linha 4154`). Se `indicatorId` ou `initialValue`/`targetValue` mudar, não ressincroniza com `monthly_entries`. **FALHA 2**: Se `objective_id` da meta muda, `action_plans.objective_id` das tarefas já vinculadas a ela não é atualizado em cascata. |
| `PUT /api/companies/:companyId/goals/:id/progress` | `routes.ts:4167` | `goalProgressSchema` (`year, month, value, notes`) | **SIM** (`linha 4247`) | **FALHA**: Chama `recomputeGoalSummary` (`linha 4237`) sem checar `progress_source`. |
| `DELETE /api/companies/:companyId/goals/:id` | `routes.ts:4276` | Soft-delete `archived_at` | **SIM** (`linha 4286`) | Ok. |
| `GET /api/companies/:companyId/action-plans` | `routes.ts:4337` | `year?`, `month?` | N/A | Enriquece `currentIndicatorValue` via `resolveIndicatorCurrentValues`. |
| `POST /api/companies/:companyId/action-plans` | `routes.ts:4417` | `actionSchema` (`routes.ts:4387-4415`) | **SIM** (`linha 4479`) | Herda `objectiveId` de `goalId` via `resolveGoalObjectiveId` (`linha 4441`). Força `completion_percent = 100` se `status === 'done'`. |
| `PUT /api/companies/:companyId/action-plans/:id` | `routes.ts:4492` | `actionSchema.partial()` | **SIM** (`linha 4600`) | **BUG 1**: Ao sair de `status = 'done'` (`completion_percent=100`) para `'in_progress'`/`'todo'` sem enviar `completionPercent`, `completion_percent` permanece `100` no banco, mantendo a contribuição da tarefa como `100%`! **BUG 2**: Herda `objectiveId` ao setar `goalId`, mas se limpar `goalId: null` sem enviar `objectiveId: null`, mantém `objective_id` anterior. |
| `DELETE /api/companies/:companyId/action-plans/:id` | `routes.ts:4622` | Soft-delete `archived_at` | **SIM** (`linha 4632`) | Ok. |
| `POST /api/companies/:companyId/okr-cascade/recompute` | `okrRoutes.ts:193` | `companyId` | **SIM** (`linha 198`) | Recalcula cascata sob demanda e retorna `{ ok: true }`. |
| `POST /api/companies/:companyId/entries/batch` | `routes.ts:1564` | `batchEntriesSchema` | **NÃO** | **FALHA CRÍTICA**: Chama `recalculateCompanyFormulas` e `syncCompanyGoalsFromEntries` (`linhas 1638-1640`), mas **não chama `recomputeOkrCascadeForCompany`**, deixando objetivos pai desatualizados! |
| `PUT /api/companies/:companyId/indicators/:indicatorId` | `routes.ts:1347` | `indicatorSchema.partial()` | **NÃO** | **FALHA**: Atualiza `goals.target_value` e `goals.status` (`linha 1463`) e chama `recalculateCompanyFormulas` (`linha 1470`), mas **não chama `syncCompanyGoalsFromEntries` nem `recomputeOkrCascadeForCompany`**. |
| `POST /api/companies/:companyId/mindmaps/:mapId/transform` | `routes.ts:2934` | `transformTopicsSchema` | **NÃO** | **FALHA**: Insere `strategic_objectives`, `goals`, `action_plans` sem chamar `recomputeOkrCascadeForCompany`. |
| `POST /api/companies/:companyId/simulations/:id/transform-plan` | `routes.ts:3427` | `transformScenarioPlanSchema` | **NÃO** | **FALHA**: Insere `strategic_objectives`, `goals`, `action_plans` sem chamar `recomputeOkrCascadeForCompany`. |
| `POST /api/companies/:companyId/initial-analysis/apply` | `routes.ts:5391` | `applyInitialAnalysisSchema` | **NÃO** | **FALHA**: Insere `goals` e `action_plans` (`linhas 5758-5897`) sem chamar `recomputeOkrCascadeForCompany`. |

---

## 4. Representação dos 4 Tipos de Meta (KRs) e Ajustes Necessários

### 4.1 Estado Atual
O schema e API atuais possuem apenas dois eixos:
1. `direction`: `'higher_better' | 'lower_better' | 'target_range'` (`src/types.ts:45-48`, `server/routes.ts:3974`).
2. `progress_source`: `'metric' | 'activities'` (`src/types.ts:783`, `server/routes.ts:3975`).

Como os 4 tipos solicitados em R2 se mapeiam hoje vs lacunas:
| Tipo Solicitado (R2) | Suporte Atual | Lacuna no Schema / Motor (`okrCascadeEngine` & `routes.ts`) |
|---|---|---|
| **1. Aumentar (adição)** | `direction='higher_better'`, `progress_source='metric'` | Suportado via `calculateGoalProgress` (`analyticsEngine.ts:137-147`). Falta identificador explícito de tipo de meta se quiser diferenciar de outros modos na UI/API. |
| **2. Diminuir (redução)** | `direction='lower_better'`, `progress_source='metric'` | Suportado via `calculateGoalProgress` (`analyticsEngine.ts:149-158`). Idem acima. |
| **3. Alcançar indicador de tarefa específico** | Parcial: `progress_source='activities'` ou `indicator_id != NULL` | **GAP**: Não existe distinção explícita entre: (a) meta de indicador numérico com tarefas vinculadas como contribuição, e (b) meta de atingir um indicador/alvo de tarefa específico (ex.: concluir N tarefas ou atingir marco/critério específico de entrega de tarefas). |
| **4. Alcançar porcentagem específica (objetivo X%)** | **INCOMPLETO** | **GAP CRÍTICO**: Em `computeKeyResultProgress` (`src/utils/okrCascadeEngine.ts:73-83`), quando `progressSource === 'activities'`, o cálculo faz `progressPercent = activitiesAvgPercent` assumindo **sempre alvo = 100%** e ignora `goal.targetValue` (e `goal.initialValue`/`direction`). Não há como definir "alcançar 80% das tarefas vinculadas" (`targetValue = 80`) onde `80%` de avanço nas tarefas signifique `100%` da meta atingida! |

### 4.2 Ajuste Recomendado (Retrocompatível)
- Manter `direction` (`higher_better | lower_better | target_range`) e `progress_source` (`metric | activities`) sem quebrar registros antigos.
- Adicionar coluna aditiva nullable/default em `bph_goals` via `ensureTableColumn`, por exemplo:
  - `goal_type TEXT DEFAULT NULL` (valores possíveis: `'increase' | 'decrease' | 'task_indicator' | 'target_percent' | 'target_range'`, ou nomenclatura canônica definida na arquitetura).
  - Para registros legados (`goal_type IS NULL`): resolver dinamicamente em runtime (`progress_source === 'activities'` -> `'target_percent'` com `targetValue` efetivo `100` se `target_value` for `0` ou `100`; `direction === 'lower_better'` -> `'decrease'`; `direction === 'target_range'` -> `'target_range'`; padrão -> `'increase'`).
- Ajustar `computeKeyResultProgress` (`src/utils/okrCascadeEngine.ts:53-106`) para:
  - Em `target_percent` (alcançar porcentagem `X%`): usar `activitiesAvgPercent` como valor atual percentual (`0..100`) comparado contra `targetValue` (ex.: `X = 80`, com `initialValue` padrão `0`, atingindo `100%` de cumprimento da meta quando `activitiesAvgPercent >= X`).
  - Em `task_indicator`: calcular com base na quantidade/indicador das tarefas vinculadas (ex.: `activitiesDone` vs `targetValue` ou `activitiesAvgPercent` conforme regra acordada, ou vinculação a indicador + tarefas).

---

## 5. Proteção de Valor Numérico em Metas de Indicador + Exposição de Contribuição das Tarefas

### 5.1 Riscos Identificados Hoje
1. **`syncCompanyGoalsFromEntries` (`routes.ts:1817-1826`) e `recomputeGoalSummary` (`routes.ts:1715-1815`)**:
   - Não verificam `progress_source`. Se uma meta possuir `indicator_id != NULL` e `progress_source = 'activities'`, `recomputeGoalSummary` grava o valor do indicador em `goals.current_value` e depois `recomputeOkrCascadeForCompany` sobrescreve com `progressPercent`.
2. **`recomputeOkrCascadeForCompany` (`okrCascadeService.ts:110-125`)**:
   - Atualmente filtra `if (g.progressSource !== 'activities') continue;` — logo, **não sobrescreve** `goals.current_value` de metas `metric`. Isso deve ser preservado estritamente para metas de indicador numérico (`increase`, `decrease`, `target_range`, `metric`).
3. **`GET /api/companies/:companyId/goals` (`routes.ts:3929-3955`)**:
   - Retorna os registros de `goals`, mas **não** inclui métricas de contribuição das tarefas vinculadas (`activitiesTotal`, `activitiesDone`, `activitiesAvgPercent`).
4. **Solução Segura**:
   - `recomputeOkrCascadeForCompany` **nunca** deve escrever em `goals.current_value` quando a meta for baseada em indicador/métrica numérica (`progress_source === 'metric'`), atualizando apenas `strategic_objectives.progress_percent` e `status`.
   - `recomputeGoalSummary` e `syncCompanyGoalsFromEntries` só devem atualizar `goals.current_value` quando a meta for de fonte métrica/indicador (`progress_source !== 'activities'`).
   - Expor na resposta de `GET /goals` (e nos objetos de cascata) os campos somente-leitura computados das tarefas vinculadas (ex.: `linkedActionsTotal`, `linkedActionsDone`, `linkedActionsAvgPercent` / `taskContributionPercent`), sem tocar em `goals.current_value` nem em `monthly_entries`.

---

## 6. Autenticação, Permissões/Roles e Isolamento

- **Autenticação (`server/auth.ts`)**:
  - Tokens Bearer HMAC-SHA256 em memória (`src/services/api.ts:6` nunca usa `localStorage`); hash de senha com `scrypt` (`server/auth.ts:30-44`).
  - `SINGLE_USER_MODE="true"` ativo no `.env`: `evaluateSingleUserAccess` (`server/accessPolicy.ts:60-102`) restringe login ao `ADMIN` principal e a usuários `CLIENT` aprovados em `access_requests`.
- **RBAC (`server/routes.ts:462-480`)**:
  - `CLIENT` só acessa `/api/portal/dashboard` (`clientPortalRoutes.ts:420-442`), que **lê `bph_goals` e `bph_action_plans`**. Qualquer alteração no schema/semântica de `goals` deve ser compatível com `loadCompanyPortalSourceData` (`clientPortalRoutes.ts:201-330`) e `resolveClientPortalBlocks` (`src/utils/clientPortalEngine.ts`).
  - Todas as rotas de OKR/BSC/Metas/Ações ficam atrás de `requireAuth + requireConsultant` (`ADMIN` ou `CONSULTANT`) + `assertCompanyOwnership(companyId, req.user.id)` (`server/dal/repositories/companyRepository.ts:5-11`).
- **Isolamento de Projeto**:
  - Todos os scripts e alterações de banco devem ficar exclusivamente na pasta `SISTEMA-DE-CONSULTORIA` e no schema PostgreSQL `bph_consultoria` (prefixo `bph_`).
