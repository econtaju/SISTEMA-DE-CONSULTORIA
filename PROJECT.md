# Project: Alinhamento Sequencial e Cascata OKR & BSC (SISTEMA-DE-CONSULTORIA)

## Architecture

O sistema é uma aplicação full-stack TypeScript (React + Vite no frontend, Express + DAL dual-engine SQLite/PostgreSQL no backend) organizada em três camadas para o fluxo estratégico **Objetivo (BSC) → Meta/KR → Plano de Ação (5W2H)**:

1. **Camada de Domínio & Cálculo Compartilhado (`src/utils/okrCascadeEngine.ts`, `src/utils/analyticsEngine.ts`, `src/types.ts`)**:
   - Define os tipos canônicos (`StrategicObjective`, `Goal`, `ActionPlan`, `GoalType`, `KeyResultCascadeSummary`, `ObjectiveCascadeSummary`).
   - Implementa cálculo determinístico bottom-up compartilhado por frontend e backend:
     - Tarefa (`ActionPlan`) → `computeActionEffectiveCompletion` (`status === 'done'` → `100`, senão `clamp(completionPercent, 0, 100)`).
     - Meta/KR (`Goal`) → `computeKeyResultProgress` respeitando os 4 tipos de meta (`increase`, `decrease`, `task_indicator`, `target_percent`, além de compatibilidade com `target_range`).
     - Objetivo (`StrategicObjective`) → `computeObjectiveProgress` consolidando os KRs vinculados (ou ações diretas órfãs quando não há KRs).
2. **Camada de Persistência & API (`server/db.ts`, `server/migrations.ts`, `server/okrCascadeService.ts`, `server/routes.ts`, `server/okrRoutes.ts`)**:
   - Banco de produção PostgreSQL (`schema = bph_consultoria`, prefixo `bph_`) e suporte SQLite via DAL (`server/dal/`).
   - Migrations 100% aditivas e idempotentes via `ensureTableColumn`.
   - `recomputeOkrCascadeForCompany(companyId)` atualiza `goals` baseadas em tarefas (`progress_source === 'activities'`) e consolida `strategic_objectives.progress_percent` e `status`, preservando estritamente `goals.current_value` em metas de indicador numérico (`progress_source === 'metric'`).
   - Autenticação HMAC-SHA256 em memória (`server/auth.ts`), RBAC (`ADMIN`/`CONSULTANT`/`CLIENT`) e isolamento por empresa preservados.
3. **Camada de UI & Navegação Sequencial (`src/modules/`, `src/components/`)**:
   - Navegação sequencial coerente no menu lateral (`AppShell.tsx` / `navigation.ts`): `Identidade & Objetivos` → `Metas (KRs)` → `Planos de Ação (5W2H)` (+ `Mapa de Cascata OKR`).
   - Criação vinculada direta a partir do nível superior mantendo `objectiveId` e `goalId` opcionais.
   - Acompanhamento hierárquico contínuo e inspeção do item superior via modal compartilhado (`ParentItemDetailModal.tsx`) na própria tela com botão funcional para navegar à aba do item superior.

---

## Feature Inventory

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| F1 | Schema aditivo e retrocompatível para 4 tipos de meta | Colunas nullable/default em `goals` (`goal_type`, `target_percent`, `target_task_count`, `target_action_id`) via `ensureTableColumn` compatível com Postgres (`bph_consultoria`) e SQLite, preservando registros existentes sem vínculo (`objective_id = NULL`, `goal_id = NULL`). | M1 | survey_2 |
| F2 | Suporte aos 4 tipos de meta no motor de cálculo | `computeKeyResultProgress` suporta `increase` (aumentar/adição), `decrease` (diminuir/redução), `task_indicator` (alcançar indicador de tarefa específico) e `target_percent` (alcançar porcentagem específica X%), além de `target_range` legado. | M1 | survey_1, survey_2, survey_3 |
| F3 | Correção de edge cases de cálculo (D1, D2, D3) | Não converter `current_value = NULL` para `0` no backend (D1); atualizar `strategic_objectives.status` quando houver apenas `orphanActions` (D2); filtrar `archived_at IS NULL` em `strategic_objectives` no `okrCascadeService` (D3). | M1 | survey_2, survey_3 |
| F4 | Proteção bidirecional indicador numérico vs tarefas | `recomputeOkrCascadeForCompany` nunca sobrescreve `goals.current_value` de metas `metric`; `recomputeGoalSummary` e `syncCompanyGoalsFromEntries` ignoram metas `activities`; `GET /goals` expõe resumo de contribuição das tarefas (`activitiesTotal`, `activitiesDone`, `activitiesAvgPercent`). | M1 | survey_2, survey_3 |
| F5 | Cobertura completa de disparo bottom-up em endpoints (D4) | Garantir `recomputeOkrCascadeForCompany` em `POST /bsc/objectives` (com `createGoal`/`createActionTitle`), `DELETE /bsc/objectives/:id`, `POST /entries/batch`, `PUT /indicators/:indicatorId`, `mindmaps/:id/transform`, `simulations/:id/transform-plan` e `initial-analysis/apply`. | M1 | survey_2, survey_3 |
| F6 | Integridade em atualizações parciais de Metas e Tarefas (D8) | Em `PUT /goals/:id`, ressincronizar `recomputeGoalSummary` ao mudar parâmetros métricos e propagar mudança de `objective_id` para `action_plans`; em `PUT /action-plans/:id`, tratar saída de `'done'` sem `completionPercent` explícito e limpeza de `goalId`. | M1 | survey_2 |
| F7 | Alinhamento operacional sequencial na navegação (`AppShell`, `navigation`) | Expor fluxo sequencial `Objetivos → Metas (KRs) → Planos de Ação (5W2H)` de forma consistente independente de `usarBsc`, eliminando duplicidade de `Identidade & Objetivos` na sidebar e mantendo `navigation.test.ts` válido. | M2 | survey_1 |
| F8 | Criação vinculada a partir de Objetivos e melhoria do Mapa BSC/OKR | Em `BscModule.tsx` e `OkrCascadeMindMap.tsx`, permitir criar Meta/KR vinculada ao Objetivo com suporte completo aos 4 tipos de meta (usando `BrNumericInput`), exibir objetivos sem perspectiva na visão de Mapa e exibir ações diretas/metas órfãs no Mapa de Cascata. | M2 | survey_1 |
| F9 | Componente compartilhado de detalhes do item superior (`ParentItemDetailModal`) | Modal/painel na própria tela exibindo detalhes completos do Objetivo pai ou Meta/KR pai (status, progresso, responsável, prazo, itens vinculados) com botão funcional para navegar à aba correspondente e focar o item. | M2 | survey_1 |
| F10 | Gestão de Metas (KRs) com 4 opções e visão unificada de progresso (D5, D6) | Em `GoalsModule.tsx`, seletor explícito dos 4 tipos de meta com campos contextuais; unificação de KPIs, gráficos, status, barras e Drawer para `activities`/`target_percent`/`task_indicator`; lista detalhada de contribuição das tarefas no Drawer (inclusive em metas numéricas); filtro por `objectiveId`; vínculo clicável abrindo `ParentItemDetailModal`; botão para criar Tarefa vinculada e fluxo pré-selecionado vindo de Objetivos. | M3 | survey_1, survey_3 |
| F11 | Gestão de Planos de Ação 5W2H vinculada e clicável | Em `ActionPlansModule.tsx`, exibir `Meta/KR pai` (`goalId`) e `Objetivo pai` (`objectiveId`) nas views (Kanban, Lista, Tabela, Cronograma/Calendário), filtro `goalFilter`, sincronização consistente `objectiveId ↔ goalId` (ambos opcionais), vínculo clicável abrindo `ParentItemDetailModal`, correção de regressão de status no toggle de checklist, e wiring de `App.tsx` (`onDataChanged`, foco/criação contextual). | M3 | survey_1 |
| F12 | Consistência em Relatórios, Portal do Cliente e preservação R4 (D7) | Atualizar `ReportsModule.tsx` e `clientPortalEngine.ts` para considerar `progressSource === 'activities'` / `target_percent` / `task_indicator` via `computeKeyResultProgress`; validar preservação de login/auth, `ClientPortalShell`, `CompanyDashboardModule`, `DiagnosticsModule`, `MindMapModule` e `MeetingsModule`. | M3 | survey_1, survey_2, survey_3 |
| F13 | Suíte de testes automatizados unitários e de integração API+DB | Expandir `okrCascadeEngine.test.ts` para todos os 4 tipos de meta e edge cases; criar testes de integração `server/okrCascadeService.test.ts` em SQLite temporário isolado validando endpoints, persistência e preservação de dados legados; incluir todos os testes em `npm test`. | M1 | survey_3 |
| F14 | Suíte E2E opaca (Tiers 1–4) + Hardening adversarial (Tier 5) | Infraestrutura e suíte E2E em instância isolada (SQLite em `/tmp`, `ADMIN_ALLOWED_EMAIL=""`) cobrindo login/auth, preservação de registros sem vínculo, fluxo completo Objetivo → Meta → Tarefa nos 4 tipos, clique no vínculo superior, reload + re-login e verificação sem erros de console; hardening Tier 5 white-box ao final. | E2E / M4 | survey_3 |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|--------------|--------|
| M1 | Cascade Engine, Schema & Backend APIs | Features F1, F2, F3, F4, F5, F6, F13 (`src/types.ts`, `src/utils/okrCascadeEngine.ts`, `src/utils/analyticsEngine.ts`, `server/**`, testes unitários e de integração). | none | DONE (Gate PASS — `sub_orch_m1_gen2`, 2026-12-04T00:49:00Z) |
| M2 | Navegação Sequencial, Modal Superior & Módulo de Objetivos | Features F7, F8, F9 (`src/utils/navigation.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`). | M1 | IN_PROGRESS (conv: 01ceb853-1b14-4467-a48e-af76cb5fdb9c) |
| M3 | Metas (KRs), Planos de Ação 5W2H, App Wiring & Consistência Cross-Module | Features F10, F11, F12 (`src/modules/GoalsModule.tsx`, `src/modules/ActionPlansModule.tsx`, `src/App.tsx`, `src/modules/ReportsModule.tsx`, `src/utils/clientPortalEngine.ts`). | M1, M2 | PLANNED |
| E2E | E2E Testing Track (Opaque-Box Tiers 1–4) | Feature F14 (infraestrutura de teste E2E isolada + casos Tiers 1–4 baseados nos requisitos de `ORIGINAL_REQUEST.md` e `PROJECT.md § Feature Inventory`, publicando `TEST_INFRA.md` e `TEST_READY.md`). | none | IN_PROGRESS (conv: 80dfa6a6-558f-4878-9539-171f804648ed / gen1) |
| M4 | Final Milestone (Phase 1: E2E Tiers 1–4 Pass; Phase 2: Tier 5 Hardening) | Execução e aprovação 100% da suíte E2E (Tiers 1–4) + ciclo adversarial white-box Tier 5 até zero lacunas. | M1, M2, M3, E2E | PLANNED |

---

## Interface Contracts

### 1. Goal Types & Backward Compatibility (`src/types.ts` ↔ `server/routes.ts` ↔ `src/utils/okrCascadeEngine.ts`)
```ts
export type GoalType =
  | 'increase'        // Aumentar (adição) — metric / higher_better
  | 'decrease'        // Diminuir (redução) — metric / lower_better
  | 'task_indicator'  // Alcançar indicador de tarefa específico — activities
  | 'target_percent'  // Alcançar porcentagem específica (objetivo X%) — activities
  | 'target_range';   // Faixa ideal (legado/compatibilidade) — metric / target_range
```
- **Novos campos opcionais em `Goal`** (todos nullable/default no banco e opcionais nos payloads de API):
  - `goalType?: GoalType | null` (DB: `goal_type TEXT DEFAULT NULL`)
  - `targetPercent?: number | null` (DB: `target_percent DOUBLE PRECISION DEFAULT NULL`)
  - `targetTaskCount?: number | null` (DB: `target_task_count INTEGER DEFAULT NULL`)
  - `targetActionId?: number | null` (DB: `target_action_id INTEGER DEFAULT NULL`)
  - Campo somente-leitura retornado em `GET /api/companies/:companyId/goals` (ou computado junto ao objeto `Goal`):
    ```ts
    linkedActionsSummary?: {
      total: number;
      done: number;
      avgPercent: number;
      progressPercent: number;
      status: Goal['status'];
    }
    ```
- **Regra de resolução retrocompatível (`resolveEffectiveGoalType(goal)`)**:
  - Se `goal.goalType` estiver preenchido, usa-o.
  - Senão, se `goal.progressSource === 'activities'` → `'target_percent'` (ou `'task_indicator'` equivalente com alvo `100%` quando `targetValue <= 0 || targetValue === 100`).
  - Senão, se `goal.direction === 'lower_better'` → `'decrease'`.
  - Senão, se `goal.direction === 'target_range'` → `'target_range'`.
  - Senão → `'increase'`.

### 2. Regras de Cálculo (`computeKeyResultProgress`)
- **`'increase'`**: usa `calculateGoalProgress` (`higher_better`) sobre `currentValue` (`null` → `0%`, `'atencao'`). `activitiesTotal/Done/AvgPercent` são calculados e retornados para acompanhamento sem alterar `currentValue` nem `progressPercent`.
- **`'decrease'`**: usa `calculateGoalProgress` (`lower_better`) sobre `currentValue` (`null` → `0%`, `'atencao'`). `activitiesTotal/Done/AvgPercent` são retornados para acompanhamento sem alterar `currentValue` nem `progressPercent`.
- **`'target_range'`**: usa `calculateGoalProgress` (`target_range`) mantendo comportamento legado + resumo das tarefas vinculadas.
- **`'target_percent'`**:
  - `targetX = goal.targetPercent ?? (goal.targetValue > 0 ? goal.targetValue : 100)` (clamp `1..100` se > 0).
  - Se `progressSource === 'metric'` e `activitiesTotal === 0` e há `indicatorId`: usa `calculateGoalProgress` (`higher_better` até `targetX`).
  - Caso padrão (`progressSource === 'activities'`): `activitiesAvgPercent` (0..100) das tarefas vinculadas (`goalId === goal.id`), `progressPercent = clamp(round((activitiesAvgPercent / targetX) * 100), 0, 100)`. No banco, `goals.current_value` recebe `activitiesAvgPercent` (assim `currentValue / targetValue = activitiesAvgPercent / targetX` permanece 100% coerente em toda a aplicação).
- **`'task_indicator'`**:
  - `progressSource = 'activities'`.
  - Se `goal.targetActionId` estiver definido e a tarefa existir em `goalActions`: `progressPercent = computeActionEffectiveCompletion(targetAction)`.
  - Else if `goal.targetTaskCount != null && goal.targetTaskCount > 0`: `totalEffective = sum(computeActionEffectiveCompletion(a))`; `progressPercent = clamp(round(totalEffective / goal.targetTaskCount), 0, 100)` (e `100` se `activitiesDone >= goal.targetTaskCount`).
  - Else: `progressPercent = activitiesAvgPercent`.
  - No banco, `goals.current_value` recebe `progressPercent` (0..100) e `status` derivado dos limiares (`>=100` e com tarefas → `'atingida'`, `>=65` → `'no_prazo'`, `>=35` → `'atencao'`, `<35` com tarefas → `'em_atraso'`, 0 tarefas → `'no_prazo'`).

### 3. Navegação & Contexto Entre Abas (`App.tsx` ↔ `BscModule` ↔ `GoalsModule` ↔ `ActionPlansModule`)
- `NavigationIntent` (ou props de intenção em `App.tsx`):
  - Ir para Objetivos (`bsc` se `company.usarBsc`, senão `strategy`) com `focusObjectiveId?: number`.
  - Ir para Metas (`goals`) com `focusGoalId?: number` ou `createForObjectiveId?: number`.
  - Ir para Planos de Ação (`actions`) com `focusActionId?: number` ou `createForGoalId?: number` / `createForObjectiveId?: number`.
- `ParentItemDetailModal` (`src/components/ParentItemDetailModal.tsx`):
  - Aceita item superior (`type: 'objective' | 'goal'`), exibe detalhes completos + itens filhos vinculados, e recebe callback `onNavigateToParentTab(targetModule, itemId)` que fecha o modal e navega para a aba do item superior focando-o.

---

## Code Layout (Write Ownership por Milestone)

- **M1**:
  - `src/types.ts`
  - `src/utils/okrCascadeEngine.ts`, `src/utils/analyticsEngine.ts`
  - `src/utils/okrCascadeEngine.test.ts`
  - `server/db.ts`, `server/migrations.ts`, `server/okrCascadeService.ts`, `server/routes.ts`, `server/okrRoutes.ts`
  - `server/okrCascadeService.test.ts` (novo), `package.json` (se incluir novos testes no `"test"`)
- **M2**:
  - `src/utils/navigation.ts`, `src/utils/navigation.test.ts`
  - `src/modules/AppShell.tsx`
  - `src/components/ParentItemDetailModal.tsx` (novo)
  - `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`
- **M3**:
  - `src/modules/GoalsModule.tsx`
  - `src/modules/ActionPlansModule.tsx`
  - `src/App.tsx`
  - `src/modules/ReportsModule.tsx`, `src/utils/clientPortalEngine.ts`
- **E2E / M4**:
  - `TEST_INFRA.md`, `TEST_READY.md` (raiz)
  - `tests/e2e/**` (exclusivo da trilha E2E, nunca altera `src/` nem `server/` durante criação da suíte; M4 pode corrigir bugs encontrados durante execução de testes).
