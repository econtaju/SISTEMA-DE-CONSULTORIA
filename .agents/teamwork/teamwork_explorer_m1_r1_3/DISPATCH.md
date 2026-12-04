## 2026-12-03T20:47:21Z

Você é o Explorer 3 da Iteração 1 do Milestone M1 no projeto SISTEMA-DE-CONSULTORIA.

Working directory: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA
State folder (escreva apenas aqui seus arquivos `DISPATCH.md`, `BRIEFING.md`, `progress.md`, `handoff.md` e relatórios): /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m1_r1_3

LEITURA OBRIGATÓRIA ANTES DE INICIAR:
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/ORIGINAL_REQUEST.md`
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/PROJECT.md`
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_m1/SCOPE.md`
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_survey_2/survey_report.md`
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_survey_3/survey_report.md`

MISSÃO (Read-only — NÃO modifique nenhum arquivo de código):
Investigar **F3 (D1, D2, D3)**, **F4 (proteção indicador vs tarefas e `GET /goals` `linkedActionsSummary`)**, **F5 (cobertura de disparo D4)**, **F6 (integridade parcial D8)** e os cenários de **F13 (`server/okrCascadeService.test.ts`)**:
1. Leia integralmente `server/okrCascadeService.ts`, `server/okrRoutes.ts` e todas as seções relevantes de `server/routes.ts` (rotas de `goals`, `action-plans`, `bsc/objectives`, `entries/batch`, `indicators/:indicatorId`, `mindmaps/:id/transform`, `simulations/:id/transform-plan`, `initial-analysis/apply`, `recomputeGoalSummary`, `syncCompanyGoalsFromEntries`, `mapGoalRow` ou serialização de metas).
2. Mapeie exatamente (com números de linha e trechos):
   - F3: `current_value = NULL` preservado (`okrCascadeService.ts`), atualização de `strategic_objectives.status` quando `keyResults.length === 0 && orphanActions.length > 0`, filtro `AND archived_at IS NULL` em `strategic_objectives`.
   - F4: mapeamento e persistência de `goalType`, `targetPercent`, `targetTaskCount`, `targetActionId` em `GET/POST/PUT /goals` e `okrCascadeService.ts`; `recomputeGoalSummary` e `syncCompanyGoalsFromEntries` ignorando `progress_source === 'activities'`; `recomputeOkrCascadeForCompany` nunca alterando `current_value` de `progress_source !== 'activities'`; cálculo e retorno de `linkedActionsSummary: { total, done, avgPercent, progressPercent, status }` em `GET /api/companies/:companyId/goals`.
   - F5: todos os 7 endpoints que precisam disparar `recomputeOkrCascadeForCompany(companyId)` (e `syncCompanyGoalsFromEntries` em `PUT /indicators/:indicatorId`), verificando o formato exato de transação vs pós-commit para não haver deadlock ou dados obsoletos.
   - F6: `PUT /goals/:id` (ressincronização de `recomputeGoalSummary` quando `indicatorId`, `trackingMode`, `targetValue`, `initialValue`, `direction`, `goalType`, `rangeMin`, `rangeMax`, `periodStart`, `periodEnd`, `progressSource` mudarem; sincronização de `action_plans.objective_id` quando `objective_id` da meta mudar), `PUT /action-plans/:id` (saída de `'done'` sem `completionPercent` explícito, e limpeza de `goalId` mantendo `objectiveId` opcional), e `PUT /goals/:id/progress` (transação segura sem misturar `dataAdapter` fora da `tx`).

ENTREGÁVEL:
Escreva `handoff.md` completo em `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m1_r1_3/handoff.md` com diagnóstico e plano de implementação linha-a-linha para o Worker. Envie `send_message` para `2384870c-1b14-4087-bb48-f58dd820b630` ao concluir.
