# DISPATCH Log

## 2026-12-03T20:46:20Z
Sender: `11c122c4-291f-4530-8056-f3a2c3a42f68`

Você é o Sub-orquestrador do Milestone **M1: Cascade Engine, Schema & Backend APIs** no Projeto SISTEMA-DE-CONSULTORIA.

Working directory: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA
State folder: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_m1
ORIGINAL_REQUEST.md: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/ORIGINAL_REQUEST.md
PROJECT.md: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/PROJECT.md
Parent conversation ID: 11c122c4-291f-4530-8056-f3a2c3a42f68

## Escopo do Milestone M1 (Features F1, F2, F3, F4, F5, F6, F13)
Leia integralmente `ORIGINAL_REQUEST.md` e `PROJECT.md` (além dos relatórios de survey em `.agents/teamwork/teamwork_explorer_survey_2/` e `teamwork_explorer_survey_3/`).

Suas entregas exclusivas (Write Ownership de M1):
- `src/types.ts`
- `src/utils/okrCascadeEngine.ts`, `src/utils/analyticsEngine.ts`
- `src/utils/okrCascadeEngine.test.ts`
- `server/db.ts`, `server/migrations.ts`, `server/okrCascadeService.ts`, `server/routes.ts`, `server/okrRoutes.ts`
- `server/okrCascadeService.test.ts` (novo teste de integração real API + SQLite temporário isolado)
- `package.json` (incluir novos testes no script `"test"`, incluindo `engines.test.ts`, `gamificationEngine.test.ts`, `okrCascadeService.test.ts`, mantendo os 12 existentes)

**NÃO modifique** arquivos de UI (`src/modules/**`, `src/components/**`, `src/App.tsx`, `src/utils/navigation.ts`, `src/utils/clientPortalEngine.ts`), que pertencem a M2/M3. Garanta que `npm run lint` (`tsc --noEmit`), `npm run build` e `npm test` passem 100% após M1 sem quebrar nenhum consumidor atual.

## Requisitos Técnicos Obrigatórios de M1
1. **F1 (Schema aditivo & compatibilidade)**: Adicionar colunas nullable/default em `goals` via `ensureTableColumn` (`goal_type TEXT DEFAULT NULL`, `target_percent DOUBLE PRECISION DEFAULT NULL`, `target_task_count INTEGER DEFAULT NULL`, `target_action_id INTEGER DEFAULT NULL`), compatíveis com Postgres (`bph_consultoria`) e SQLite (`translateSqliteToPostgres`). Registros existentes com `objective_id = NULL` e `goal_id = NULL` devem funcionar perfeitamente.
2. **F2 (4 tipos de meta no motor)**: `computeKeyResultProgress` deve suportar `increase`, `decrease`, `task_indicator`, `target_percent` (objetivo X%), e `target_range` legado, com `resolveEffectiveGoalType(goal)` para registros onde `goalType` seja null/undefined.
3. **F3 (Correções D1, D2, D3)**:
   - Não converter `current_value = NULL` para `0` em `server/okrCascadeService.ts` (preservar `null` para evitar `100%` falso em `lower_better`).
   - Atualizar `strategic_objectives.status` no banco também quando houver apenas `orphanActions` (`keyResults.length === 0 && orphanActions.length > 0`).
   - Filtrar `AND archived_at IS NULL` na query de `strategic_objectives` em `okrCascadeService.ts`.
4. **F4 (Proteção bidirecional indicador numérico vs tarefas)**:
   - `recomputeOkrCascadeForCompany` NUNCA deve sobrescrever `goals.current_value` de metas numéricas/indicador (`progress_source !== 'activities'`).
   - `recomputeGoalSummary` e `syncCompanyGoalsFromEntries` devem ignorar metas baseadas em tarefas (`progress_source === 'activities'`).
   - `GET /api/companies/:companyId/goals` deve retornar resumo somente-leitura da contribuição das tarefas vinculadas (`linkedActionsSummary: { total, done, avgPercent, progressPercent, status }`) junto a cada meta sem alterar `currentValue`.
5. **F5 (Cobertura de disparo D4)**: Garantir `recomputeOkrCascadeForCompany(companyId)` em `POST /bsc/objectives` (quando criar goal/action inline), `DELETE /bsc/objectives/:id`, `POST /entries/batch`, `PUT /indicators/:indicatorId` (junto com `syncCompanyGoalsFromEntries`), `mindmaps/:id/transform`, `simulations/:id/transform-plan`, `initial-analysis/apply`.
6. **F6 (Integridade parcial D8)**: Em `PUT /goals/:id`, ressincronizar `recomputeGoalSummary` quando parâmetros métricos/indicador mudarem e sincronizar `action_plans.objective_id` quando `objective_id` da meta mudar; em `PUT /action-plans/:id`, tratar saída de `'done'` sem `completionPercent` explícito (não deixar preso em 100%) e limpeza de `goalId` mantendo `objectiveId` opcional; usar `tx` ou sequência segura pós-commit em `PUT /goals/:id/progress`.
7. **F13 (Testes)**: Expandir `okrCascadeEngine.test.ts` cobrindo os 4 tipos + casos extremos, e criar `server/okrCascadeService.test.ts` testando HTTP/API real contra SQLite temporário em `/tmp` (NUNCA tocar no Postgres de produção nem em `./data/bph.sqlite`).


## 2026-12-04T00:30:08Z
Sender: `2384870c-1b14-4087-bb48-f58dd820b630` (Predecessor `sub_orch_m1` via succession)

Resume work at `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`. State folder: `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_m1_gen2` (keep copied DISPATCH.md/prior entries; read/update copied state/scope/partition/ledger/registry/skill_* files there; create BRIEFING.md from `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_m1/BRIEFING.md`'s 🔒 sections — updating State folder + Scope document paths to `sub_orch_m1_gen2` — + progress.md, not fresh). Read `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_m1` (read-only: handoff.md/BRIEFING.md/BRIEFING_ARCHIVE.md/progress.md) + `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/ORIGINAL_REQUEST.md`. Your parent is `11c122c4-291f-4530-8056-f3a2c3a42f68` (send_message escalation/reporting).
