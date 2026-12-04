# Handoff Report — Survey Backend, Banco de Dados, Auth & APIs (SISTEMA-DE-CONSULTORIA)

**Resumo em 2 frases:** O backend opera sobre PostgreSQL (`schema = bph_consultoria`, prefixo `bph_`) com dados reais em produção que incluem metas sem `objective_id` (`2/2`) e planos de ação sem `goal_id` (`2/3`). Foram identificados 5 endpoints que falham em disparar `recomputeOkrCascadeForCompany`, ausência de suporte no motor/schema aos 4 tipos explícitos de meta (especialmente porcentagem específica `X%` e indicador de tarefa específico), risco de sobrescrita em `recomputeGoalSummary` e bugs de atualização parcial em `PUT /goals/:id` e `PUT /action-plans/:id`.

---

## 1. Observation

1. **Banco de Dados e DAL ativo**:
   - `.env`: `BPH_DB_CLIENT="postgres"`, `BPH_DB_SCHEMA="bph_consultoria"`, `BPH_DB_TABLE_PREFIX="bph_"`, `SINGLE_USER_MODE="true"`.
   - `server/dal/index.ts:29-51` e `server/dal/sqlDialect.ts:9-46, 158-322`: o adaptador Postgres traduz queries SQLite para `"bph_consultoria"."bph_<tabela>"` apenas para as 36 tabelas listadas em `BPH_TABLES`.
   - Inspeção read-only em `bph_consultoria` (via `npx tsx`) retornou:
     - `bph_users`: `1`
     - `bph_companies`: `1`
     - `bph_strategic_objectives`: `1`
     - `bph_goals`: `2` (1 `direction='higher_better'`, 1 `direction='lower_better'`; ambas `progress_source='metric'`, `tracking_mode='snapshot'`, `indicator_id != NULL`, **`objective_id = NULL`**)
     - `bph_action_plans`: `3` (**`no_obj: 2`**, **`no_goal: 2`**, `no_ind: 0`, `archived: 0`)
     - `bph_indicators`: `23`
     - `bph_schema_migrations`: `4` migrations aplicadas em `2026-12-03 02:33:02-03`.
   - `data/bph.sqlite` está vazio (`0` registros) e sem colunas/tabelas recentes (`company_responsibles`, `progress_source`, `responsible_id`, `progress_percent`).

2. **Schema atual relevante (`server/db.ts` e `information_schema` Postgres)**:
   - `strategic_objectives` (`server/db.ts:88-108, 581-583`): possui `progress_percent` (`double precision NOT NULL DEFAULT 0`), `responsible_id`, `parent_objective_id`, `archived_at`.
   - `goals` (`server/db.ts:228-250, 584-587`): possui `objective_id` (`nullable`), `indicator_id` (`nullable`), `initial_value`, `current_value`, `target_value`, `range_min`, `range_max`, `tracking_mode` (`DEFAULT 'snapshot'`), `progress_source` (`DEFAULT 'metric'`), `direction` (`DEFAULT 'higher_better'`), `status` (`DEFAULT 'no_prazo'`), `responsible_id`, `archived_at`.
   - `action_plans` (`server/db.ts:280-307, 588-589`, `server/migrations.ts:380-381`): possui `objective_id` (`nullable`), `indicator_id` (`nullable`), `goal_id` (`nullable`), `completion_percent` (`DEFAULT 0`), `status` (`DEFAULT 'todo'`), `baseline_indicator_value`, `baseline_period_label`, `responsible_id`, `archived_at`.

3. **Motor de cascata (`server/okrCascadeService.ts` & `src/utils/okrCascadeEngine.ts`)**:
   - `server/okrCascadeService.ts:30-35`: query de `strategic_objectives` não filtra `archived_at IS NULL` (ao contrário de `goals` linha 39 e `action_plans` linha 45).
   - `server/okrCascadeService.ts:110-125`: só atualiza `goals.current_value` e `goals.status` quando `g.progressSource === 'activities'`. Metas `metric` mantêm `current_value` intacto.
   - `src/utils/okrCascadeEngine.ts:73-83`: quando `goal.progressSource === 'activities'`, define `progressPercent = activitiesAvgPercent` e **ignora** `goal.targetValue`, `goal.initialValue` e `goal.direction` (sempre considera 100% como alvo).

4. **Falhas de disparo e bugs em endpoints (`server/routes.ts`, `server/okrRoutes.ts`)**:
   - `POST /api/companies/:companyId/bsc/objectives` (`routes.ts:3618-3757`): ao criar objetivo com `createGoal`/`createActionTitle`, **não** chama `recomputeOkrCascadeForCompany` nem `recomputeGoalSummary`.
   - `POST /api/companies/:companyId/entries/batch` (`routes.ts:1564-1675`): chama `syncCompanyGoalsFromEntries` (`linha 1640`), mas **não** chama `recomputeOkrCascadeForCompany`.
   - `PUT /api/companies/:companyId/indicators/:indicatorId` (`routes.ts:1347-1484`): atualiza `goals.target_value`/`status` (`linha 1463`) e chama `recalculateCompanyFormulas` (`linha 1470`), mas **não** chama `syncCompanyGoalsFromEntries` nem `recomputeOkrCascadeForCompany`.
   - `POST /api/companies/:companyId/mindmaps/:mapId/transform` (`routes.ts:2934-3135`), `POST /api/companies/:companyId/simulations/:id/transform-plan` (`routes.ts:3427-3535`) e `POST /api/companies/:companyId/initial-analysis/apply` (`routes.ts:5758-5897`): inserem objetivos/metas/ações **sem** chamar `recomputeOkrCascadeForCompany`.
   - `PUT /api/companies/:companyId/goals/:id` (`routes.ts:4055-4165`): `recomputeGoalSummary` só é chamado se `d.trackingMode !== current.tracking_mode` (`linha 4154`); se `objective_id` da meta muda, `action_plans.objective_id` ligados a essa `goal_id` não é sincronizado.
   - `recomputeGoalSummary` (`routes.ts:1715-1815`) e `syncCompanyGoalsFromEntries` (`routes.ts:1817-1826`): **não** checam `progress_source`, podendo gravar valor do indicador sobre meta `activities`.
   - `PUT /api/companies/:companyId/action-plans/:id` (`routes.ts:4492-4620`): se `status` volta de `'done'` para `'in_progress'`/`'todo'` sem `completionPercent` explícito, `completion_percent` fica preso em `100` (`linha 4514-4517`); se `goalId` é limpo (`null`) sem enviar `objectiveId: null`, mantém `objective_id` antigo (`linha 4550-4561`).
   - `GET /api/companies/:companyId/goals` (`routes.ts:3929-3955`): não retorna contagem/percentual de contribuição das tarefas vinculadas junto às metas.

5. **Autenticação, RBAC e Testes atuais**:
   - `server/auth.ts:100-203` + `server/routes.ts:462-480`: rotas de consultoria protegidas por `requireAuth + requireConsultant` + `assertCompanyOwnership`; portal do cliente (`clientPortalRoutes.ts`) lê `goals` e `action_plans` somente leitura.
   - `npm test`: **66/66 testes passando** (`tsx --test ...`).
   - `npm run lint` (`tsc --noEmit`): **exit code 0**.

---

## 2. Logic Chain

1. **Preservação de produção**: Como `bph_goals` e `bph_action_plans` em `bph_consultoria` possuem registros ativos com `objective_id = NULL` e `goal_id = NULL`, qualquer mudança de schema deve ser exclusivamente aditiva via `ensureTableColumn` com `DEFAULT NULL` ou `DEFAULT` compatível com SQLite e Postgres (`translateSqliteToPostgres`), mantendo `objectiveId` e `goalId` opcionais na API e UI.
2. **Lacuna dos 4 tipos de meta**: Como `goals` possui apenas `direction` (`higher_better | lower_better | target_range`) e `progress_source` (`metric | activities`), e `computeKeyResultProgress` ignora `targetValue` quando `progressSource === 'activities'`, o sistema hoje não consegue representar nem calcular corretamente: (a) meta de alcançar porcentagem específica `X%` sobre tarefas vinculadas, e (b) meta de indicador de tarefa específico separada de meta de indicador numérico com contribuição auxiliar de tarefas.
3. **Lacuna de propagação e proteção contra sobrescrita**: Como `entries/batch`, `indicators/:id`, `bsc/objectives` (POST) e fluxos de transformação não chamam `recomputeOkrCascadeForCompany`, o rollup `Tarefa -> Meta -> Objetivo` falha quando indicadores são atualizados ou itens são criados em lote. Simultaneamente, como `recomputeGoalSummary` não verifica `progress_source`, uma meta vinculada simultaneamente a indicador e tarefas sofre risco de sobrescrita mútua em `goals.current_value`.
4. **Bugs de transição de estado**: Como `PUT /action-plans/:id` não reduz `completion_percent` ao reabrir uma tarefa `'done'` sem informar novo percentual, o cálculo bottom-up continua contando `100%` para a tarefa reaberta; e quando uma meta troca de `objective_id`, suas tarefas vinculadas mantêm `objective_id` desatualizado.

---

## 3. Caveats

- Não foram inspecionados os arquivos de UI completos além de trechos pontuais de `src/modules/GoalsModule.tsx` e `src/modules/BscModule.tsx` para confirmar os enums enviados pelo frontend (coberto pelo Explorer de Frontend).
- Os testes existentes (`npm test`) testam funções puras em `src/utils/okrCascadeEngine.test.ts`, `server/dal/sqlDialect.test.ts` e `server/accessPolicy.test.ts`, mas **não** há testes de integração HTTP contra `server/routes.ts` / `server/okrCascadeService.ts`.
- Nenhuma escrita ou alteração foi realizada no banco de dados nem no código-fonte.

---

## 4. Conclusion

Para implementar os requisitos R1–R4 com segurança em produção:
1. **Schema aditivo seguro**: Adicionar via `ensureTableColumn` em `goals` uma coluna nullable/default (ex.: `goal_type TEXT DEFAULT NULL` ou `target_mode`) representando os tipos (`increase`, `decrease`, `task_indicator`, `target_percent`, mantendo `target_range` retrocompatível), com resolução determinística de fallback para registros existentes (`goal_type IS NULL`).
2. **Motor de cascata & proteção de indicador**:
   - Atualizar `computeKeyResultProgress` (`src/utils/okrCascadeEngine.ts`) para suportar os 4 tipos (incluindo meta de porcentagem `X%` comparando `activitiesAvgPercent` contra `targetValue`, e indicador de tarefa específico).
   - Garantir que `recomputeOkrCascadeForCompany` (`server/okrCascadeService.ts`) filtre `strategic_objectives` com `archived_at IS NULL`, **nunca** altere `goals.current_value` em metas de indicador numérico (`metric`), e que `recomputeGoalSummary` / `syncCompanyGoalsFromEntries` (`server/routes.ts`) ignorem metas cuja fonte de progresso seja exclusivamente tarefas.
   - Expor na resposta de `GET /goals` (ou endpoint dedicado/campo enriquecido) a contribuição das tarefas vinculadas (`activitiesTotal`, `activitiesDone`, `activitiesAvgPercent`) para metas de indicador numérico sem sobrescrever `currentValue`.
3. **Correção de disparos e integridade de vínculos**:
   - Chamar `recomputeOkrCascadeForCompany(companyId)` também em `POST /entries/batch`, `PUT /indicators/:indicatorId`, `POST /bsc/objectives`, `DELETE /bsc/objectives/:id` (após filtrar `archived_at IS NULL`), `mindmaps/:mapId/transform`, `simulations/:id/transform-plan` e `initial-analysis/apply`.
   - Em `PUT /goals/:id`, sincronizar `action_plans.objective_id` quando `objective_id` da meta mudar e ressincronizar `recomputeGoalSummary` se `indicatorId` ou parâmetros métricos mudarem.
   - Em `PUT /action-plans/:id`, tratar saída de `'done'` sem `completionPercent` explícito e sincronização de `objectiveId` ao limpar/trocar `goalId`.
4. **Compatibilidade Portal do Cliente & Auth**: Validar que `clientPortalRoutes.ts` e `clientPortalEngine.ts` continuam exibindo metas e ações normalmente sem quebrar login, `SINGLE_USER_MODE` ou isolamento `bph_consultoria.bph_*`.

Relatório completo detalhado salvo em:
- `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_survey_2/survey_report.md`

---

## 5. Verification Method

1. **Verificação estática e testes unitários atuais**:
   - `npm run lint` (`tsc --noEmit`) — confirmado passando (exit 0).
   - `npm test` (`tsx --test ...`) — confirmado 66/66 passando.
2. **Inspeção read-only do banco ativo (`bph_consultoria`)**:
   - Comando `npx tsx -e "..."` consultando `information_schema.columns`, `bph_schema_migrations` e contagens agregadas em `bph_strategic_objectives`, `bph_goals`, `bph_action_plans` (confirmado exit 0).
3. **Condições de invalidação deste survey**:
   - Caso novas migrations ou alterações em `server/routes.ts`, `server/okrCascadeService.ts`, `server/db.ts` ou `src/utils/okrCascadeEngine.ts` sejam aplicadas antes do planejamento/implementação, revalidar linhas e colunas afetadas.
