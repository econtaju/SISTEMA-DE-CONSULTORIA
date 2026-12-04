# Handoff Report — Challenger 2 (Verificação Empírica Adversarial API/DB — M1 Iteração 1)

**Tipo:** Hard Handoff  
**Data:** 2026-12-04T00:15:00Z  
**Agente:** `teamwork_challenger_m1_r1_2`  
**Parent:** `2384870c-1b14-4087-bb48-f58dd820b630`  
**Veredito:** **`REQUEST_CHANGES`**

---

## 1. Observation

1. **Preservação de `./data/` e `./backups/`**:
   - Antes da execução (`ls -la data backups`): `data/bph.sqlite` (`315392` bytes, `Dec 2 22:07`), `data/bph.sqlite-shm` (`Dec 3 17:41`), `data/bph.sqlite-wal` (`Dec 2 23:53`), `backups/` (`Dec 3 08:53`).
   - Depois da execução e limpeza (`ls -la data backups`): exatamente os mesmos arquivos, tamanhos e timestamps; nenhum arquivo em `/tmp/bph-challenger-m1-*` nem `/tmp/challenger_m1_api.ts` remanesceu.

2. **Execução empírica do script adversarial `/tmp/challenger_m1_api.ts`** via `./node_modules/.bin/tsx /tmp/challenger_m1_api.ts` contra Express real (`createApiApp`) e SQLite isolado em `os.tmpdir()` (`BPH_DB_CLIENT='sqlite'`):
   - **8 de 9 cenários passaram**:
     - `[PASS] F1: translateSqliteToPostgres para ALTER TABLE goals ADD COLUMN (4 colunas)`: gerou exatamente `ALTER TABLE "bph_consultoria"."bph_goals" ADD COLUMN ...` para `goal_type`, `target_percent`, `target_task_count` e `target_action_id`.
     - `[PASS] F1: Meta e acao legadas via SQL direto preservadas sem erro nem 100% falso`: meta inserida via SQL (`objective_id = NULL, goal_type = NULL, progress_source = 'metric', direction = 'lower_better', current_value = NULL`) e ação inserida via SQL (`objective_id = NULL, goal_id = NULL`) sobreviveram a `recomputeOkrCascadeForCompany`, `POST /okr-cascade/recompute`, `GET /goals` e `GET /action-plans` com `currentValue: null` e `computeKeyResultProgress` retornando `0%` (`'atencao'`), sem 100% falso.
     - `[PASS] F4A: Meta decrease ligada a indicatorId + 2 acoes done nunca vira 100% no currentValue`: permaneceu `null` antes do lançamento de andamento e `30` após `PUT /goals/:id/progress` (`year: 2026, month: 4, value: 30`), mantendo `linkedActionsSummary: { total: 2, done: 2, avgPercent: 100 }` e resistindo a `POST /okr-cascade/recompute`.
     - `[PASS] F4B: Inverso - metas target_percent e task_indicator ligadas a indicatorId NAO sao sobrescritas por PUT /indicators e POST /entries/batch`: após `PUT /indicators/:id` (`targetValue: 9999`), `POST /entries/batch` (`value: 8888`) e `PUT /goals/:id/progress` (`value: 7777`), a meta `target_percent` (`80%`) permaneceu com `currentValue = 40, targetValue = 80` e a meta `task_indicator` (`targetTaskCount = 4`) permaneceu com `currentValue = 25, targetValue = 4`.
     - `[PASS] F6.1: PUT /goals/:id parcial apenas { name } preserva todos os campos/vinculos (sem reset por Zod .default())`: testado em metas `decrease` (`trackingMode: 'average'`, `objectiveId`, `indicatorId`, `initialValue`, `targetValue`, `ownerName`, `priority`, `notes`), `target_percent` (`targetPercent: 75`, `indicatorId`) e `task_indicator` (`targetTaskCount: 3`, `targetActionId`). Nenhum campo foi resetado.
     - `[PASS] F6.2A: PUT /goals/:id mudando objectiveId (com outra meta em obj1) propaga action_plans.objective_id e recalcula obj1 e obj2`: quando `obj1` possuía `G0 (0%)` + `G1 (100%)` (50%) e `obj2` possuía `G2 (0%)` (0%), mover `G1` para `obj2` atualizou `action_plans.objective_id` para `obj2`, `obj1.progressPercent` para `0` e `obj2.progressPercent` para `50`.
     - `[PASS] F6.3: PUT /action-plans/:id saindo de done para in_progress (checklist parcial, 100%, vazio) + limpeza goalId + DELETE action-plan`: checklist 1/4 → `25%`; checklist 2/2 → `50%`; sem checklist → `0%`; `{ title }` parcial preservou todos os campos; `{ goalId: null }` sem `objectiveId` limpou `objectiveId` herdado; `{ goalId: null, objectiveId: obj2 }` manteve `obj2`; `DELETE /action-plans/:id` recalculou meta e objetivo pai para `0%`.
     - `[PASS] F5/F6: Isolamento multi-empresa (recalcular empresa A nao afeta empresa B)`: valores forçados via SQL na Empresa B (`progress_percent = 17`, `status = 'em_risco'`, `current_value = 17`, `status = 'em_atraso'`) não foram alterados por `POST /api/companies/:companyA/okr-cascade/recompute` nem por `recomputeOkrCascadeForCompany(companyA)`.
   - **1 cenário FALHOU (bug real reproduzido empiricamente)**:
     - `[FAIL] F6.2B: PUT /goals/:id mudando UNICA meta de obj1 (100%) para obj2 (0%) deve recalcular obj1 para 0%`:
       ```
       AssertionError [ERR_ASSERTION]: obj1 ficou com progressPercent=100 (status=concluido) apos perder sua unica meta!
       100 !== 0
       ```

3. **Inspeção de causa raiz nos arquivos-fonte**:
   - `src/utils/okrCascadeEngine.ts:262-290` (`computeObjectiveProgress`):
     ```ts
     let progressPercent = 0;
     if (keyResults.length > 0) {
       ...
     } else if (orphanActions.length > 0) {
       ...
     } else {
       progressPercent = Math.max(0, Math.min(100, Math.round(Number(objective.progressPercent ?? 0))));
     }

     let status: StrategicObjective['status'] = objective.status;
     if (keyResults.length > 0 || orphanActions.length > 0) {
       ...
     }
     ```
   - `server/okrCascadeService.ts:168-183` (`recomputeOkrCascadeForCompany`):
     ```ts
     const summary = computeObjectiveProgress(obj, goals, actions);
     const nextPercent = summary.progressPercent;
     const nextStatus =
       summary.keyResults.length > 0 || summary.orphanActions.length > 0
         ? summary.status
         : obj.status;
     ```
   - `server/routes.ts:3703-3742`: `objectiveSchema` não expõe campo `progressPercent` — ou seja, `strategic_objectives.progress_percent` no banco é exclusivamente uma coluna derivada da cascata OKR (`server/db.ts:582`).

---

## 2. Logic Chain

1. Quando `obj1` tem uma única meta `G1` em `100%`, `recomputeOkrCascadeForCompany` grava `progress_percent = 100` e `status = 'concluido'` na linha de `obj1` em `strategic_objectives`.
2. Quando `PUT /api/companies/:companyId/goals/:id` move `G1` de `obj1` para `obj2` (ou desvincula com `objectiveId: null`, ou quando `DELETE /goals/:id` arquiva `G1`, ou quando o objetivo perde sua única ação órfã), `obj1` passa a ter `keyResults.length === 0` e `orphanActions.length === 0`.
3. Na execução seguinte de `recomputeOkrCascadeForCompany(companyId)`, `computeObjectiveProgress` entra no ramo `else` e devolve `objective.progressPercent` (o `100` obsoleto armazenado no banco), e `okrCascadeService.ts:170-173` preserva `obj.status` (`'concluido'`).
4. Consequência observada empiricamente via HTTP: `GET /api/companies/:companyId/bsc` continua retornando `obj1` com `progressPercent: 100` e `status: 'concluido'` mesmo após `obj1` não possuir mais nenhuma meta nem ação vinculada, violando o requisito F6 ("ambos `obj1` e `obj2` tiveram `progress_percent` recalculado" ao mover `objectiveId` de `obj1` para `obj2`).

---

## 3. Caveats

- A compatibilidade com PostgreSQL para `ALTER TABLE goals ADD COLUMN ...` foi verificada empiricamente via `translateSqliteToPostgres` (não contra um servidor PostgreSQL de produção, conforme restrição estrita da missão).
- Como o Challenger é review-only, nenhuma alteração foi aplicada ao repositório; o script temporário `/tmp/challenger_m1_api.ts` e os bancos em `/tmp` foram removidos após a coleta da evidência.

---

## 4. Conclusion

**Veredito: `REQUEST_CHANGES`**

A implementação de M1 passou em 8 de 9 suítes adversariais (F1 DDL/legado, proteção bidirecional extrema F4A/F4B, preservação de payload parcial contra `.default()` do Zod v4 em `PUT /goals/:id` e `PUT /action-plans/:id`, saída de `'done'` com/sem checklist, limpeza de `goalId` e isolamento multi-empresa), porém apresenta **1 falha confirmada em F6**:

- **Bug F6.2B (Severidade Média/Alta)**: Quando um objetivo (`obj1`) fica sem KRs e sem ações órfãs (por exemplo, ao mover sua única meta `G1` para `obj2` via `PUT /goals/:id` com `{ objectiveId: obj2.id }`, ou ao desvincular/arquivar sua única meta/ação), `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:272-274`) e `recomputeOkrCascadeForCompany` (`server/okrCascadeService.ts:168-173`) ecoam o `progress_percent` e `status` anteriores gravados no banco (`100` e `'concluido'`) em vez de recalcular para `0` e status não-concluído (ex.: `'nao_iniciado'` ou restaurar/zerar progresso derivado).
- **Correção recomendada**:
  - Em `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:272-290`), quando `keyResults.length === 0 && orphanActions.length === 0`, retornar `progressPercent = 0` (e em `recomputeOkrCascadeForCompany`, se `row.progress_percent > 0` sem KRs nem ações órfãs, zerar `progress_percent = 0` e ajustar `status` de `'concluido'`/`'em_risco'` para `'nao_iniciado'`/`'em_andamento'`, verificando se algum consumidor de UI/teste depende do comportamento anterior).

---

## 5. Verification Method

Reprodução mínima do bug encontrado (sem tocar em `./data/` ou `./backups/`):

1. Criar `obj1` e `obj2` via `POST /api/companies/:cid/bsc/objectives`.
2. Criar única meta `G1` vinculada a `obj1` com `initialValue: 0, currentValue: 100, targetValue: 100` (`obj1.progressPercent` torna-se `100`, `status: 'concluido'`).
3. Executar `PUT /api/companies/:cid/goals/${G1.id}` com `{ objectiveId: obj2.id }`.
4. Consultar `GET /api/companies/:cid/bsc`:
   - **Esperado após correção**: `obj2.progressPercent === 100` e `obj1.progressPercent === 0` (e `obj1.status !== 'concluido'`).
   - **Atual (bugado)**: `obj2.progressPercent === 100`, mas `obj1.progressPercent === 100` e `obj1.status === 'concluido'`.
5. Após a correção, reexecutar `npm run lint`, `npm run build`, `npm test` e adicionar o caso F6.2B a `server/okrCascadeService.test.ts`.
