# Scope: M1 — Cascade Engine, Schema & Backend APIs

## Architecture
M1 implementa a base de dados aditiva, os contratos de tipos compartilhados, o motor determinístico de cálculo em cascata (4 tipos de meta + compatibilidade retroativa), o serviço de recálculo no backend e todos os endpoints/disparos de propagação + testes unitários e de integração HTTP/SQLite isolado.

## Feature Inventory (M1)

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| F1 | Schema aditivo e retrocompatível | Adicionar colunas nullable/default em `goals` (`goal_type TEXT DEFAULT NULL`, `target_percent DOUBLE PRECISION DEFAULT NULL`, `target_task_count INTEGER DEFAULT NULL`, `target_action_id INTEGER DEFAULT NULL`) via `ensureTableColumn` compatível com Postgres (`bph_consultoria`) e SQLite (`translateSqliteToPostgres`), preservando registros com `objective_id = NULL` e `goal_id = NULL`. | M1 | survey_2 |
| F2 | Suporte aos 4 tipos de meta no motor | `computeKeyResultProgress` suporta `increase`, `decrease`, `task_indicator`, `target_percent` e `target_range` legado, com `resolveEffectiveGoalType(goal)` para registros com `goalType` null/undefined. | M1 | survey_1, survey_2, survey_3 |
| F3 | Correções D1, D2, D3 | Preservar `current_value = NULL` (não converter para `0`) em `server/okrCascadeService.ts`; atualizar `strategic_objectives.status` quando houver apenas `orphanActions`; filtrar `AND archived_at IS NULL` na query de `strategic_objectives` em `okrCascadeService.ts`. | M1 | survey_2, survey_3 |
| F4 | Proteção bidirecional indicador vs tarefas | `recomputeOkrCascadeForCompany` nunca sobrescreve `goals.current_value` de metas `metric` (`progress_source !== 'activities'`); `recomputeGoalSummary` e `syncCompanyGoalsFromEntries` ignoram metas `activities`; `GET /api/companies/:companyId/goals` retorna `linkedActionsSummary: { total, done, avgPercent, progressPercent, status }` somente-leitura junto a cada meta sem alterar `currentValue`. | M1 | survey_2, survey_3 |
| F5 | Cobertura de disparo D4 | Garantir `recomputeOkrCascadeForCompany(companyId)` em `POST /bsc/objectives` (com goal/action inline), `DELETE /bsc/objectives/:id`, `POST /entries/batch`, `PUT /indicators/:indicatorId` (junto com `syncCompanyGoalsFromEntries`), `mindmaps/:id/transform`, `simulations/:id/transform-plan` e `initial-analysis/apply`. | M1 | survey_2, survey_3 |
| F6 | Integridade parcial D8 | Em `PUT /goals/:id`, ressincronizar `recomputeGoalSummary` ao mudar parâmetros métricos/indicador e sincronizar `action_plans.objective_id` quando `objective_id` da meta mudar; em `PUT /action-plans/:id`, tratar saída de `'done'` sem `completionPercent` explícito e limpeza de `goalId` mantendo `objectiveId` opcional; usar `tx` ou sequência segura pós-commit em `PUT /goals/:id/progress`. | M1 | survey_2 |
| F13 | Suíte de testes unitários e integração | Expandir `src/utils/okrCascadeEngine.test.ts` (4 tipos + casos extremos); criar `server/okrCascadeService.test.ts` testando HTTP/API real contra SQLite temporário em `/tmp`; atualizar `package.json` `"test"` incluindo `engines.test.ts`, `gamificationEngine.test.ts`, `okrCascadeService.test.ts` e mantendo os 12 existentes. | M1 | survey_3 |

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|--------------|--------|
| M1 | Cascade Engine, Schema & Backend APIs | F1, F2, F3, F4, F5, F6, F13 | none | DONE (Gate PASS — Iteração 2; `npm run lint` 0, `npm run build` 0, `npm test` 98/98, `okrCascadeService.test.ts` 6/6, Audit CLEAN) |

## Interface Contracts & Write Ownership

### Write Ownership (Exclusivo M1)
- `src/types.ts`
- `src/utils/okrCascadeEngine.ts`
- `src/utils/analyticsEngine.ts`
- `src/utils/okrCascadeEngine.test.ts`
- `server/db.ts`
- `server/migrations.ts`
- `server/okrCascadeService.ts`
- `server/routes.ts`
- `server/okrRoutes.ts`
- `server/okrCascadeService.test.ts` (novo)
- `package.json`

### Proibido Modificar (M2/M3)
- `src/modules/**`, `src/components/**`, `src/App.tsx`, `src/utils/navigation.ts`, `src/utils/clientPortalEngine.ts`

### Contratos Técnicos (conforme `PROJECT.md`)
- `GoalType = 'increase' | 'decrease' | 'task_indicator' | 'target_percent' | 'target_range'`
- Campos opcionais em `Goal`: `goalType?`, `targetPercent?`, `targetTaskCount?`, `targetActionId?`, `linkedActionsSummary?`
- `resolveEffectiveGoalType(goal)` e regras de `computeKeyResultProgress` em `PROJECT.md § Interface Contracts`.
- `npm run lint` (`tsc --noEmit`), `npm run build` e `npm test` devem passar 100% sem quebrar consumidores atuais.
