# Handoff Report — Explorer 2 (M1 Iteração 2: Investigação Backend F6.2B e Achados Minor)

**Tipo:** Hard Handoff  
**Data:** 2026-12-04T00:22:00Z  
**Agente:** `teamwork_explorer_m1_r2_2`  
**Parent:** `2384870c-1b14-4087-bb48-f58dd820b630`

**Resumo Executivo:** A falha **F6.2B** decorre do ramo `else` em `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:272-290`) combinado com `recomputeOkrCascadeForCompany` (`server/okrCascadeService.ts:168-174`), que ecoam `progress_percent` e `status` obsoletos do banco quando um objetivo perde seu último KR/ação órfã. Recomenda-se zerar `progressPercent = 0` sempre que `keyResults.length === 0 && orphanActions.length === 0`, e transicionar `status` para `'nao_iniciado'` quando o objetivo possuía `progressPercent > 0` derivado anteriormente (preservando o status manual quando `progressPercent === 0`), além de aplicar os dois ajustes Minor confirmados em `server/routes.ts:5049` e `server/okrCascadeService.ts:66-67`.

---

## 1. Observation

### 1.1 Leitura de `server/okrCascadeService.ts` e `src/utils/okrCascadeEngine.ts`

1. **`src/utils/okrCascadeEngine.ts:251-299` (`computeObjectiveProgress`)**:
   ```ts
   let progressPercent = 0;
   if (keyResults.length > 0) {
     progressPercent = Math.round(
       keyResults.reduce((sum, kr) => sum + kr.progressPercent, 0) / keyResults.length
     );
   } else if (orphanActions.length > 0) {
     progressPercent = Math.round(
       orphanActions.reduce((sum, a) => sum + computeActionEffectiveCompletion(a), 0) /
         orphanActions.length
     );
   } else {
     progressPercent = Math.max(0, Math.min(100, Math.round(Number(objective.progressPercent ?? 0))));
   }

   let status: StrategicObjective['status'] = objective.status;
   if (keyResults.length > 0 || orphanActions.length > 0) {
     if (progressPercent >= 100) {
       status = 'concluido';
     } else if (progressPercent === 0) {
       status = 'nao_iniciado';
     } else if (
       progressPercent < 40 ||
       keyResults.some((kr) => kr.status === 'em_atraso')
     ) {
       status = 'em_risco';
     } else {
       status = 'em_andamento';
     }
   }
   ```

2. **`server/okrCascadeService.ts:144-184` (`recomputeOkrCascadeForCompany`)**:
   - Carrega `SELECT id, status, progress_percent, weight FROM strategic_objectives WHERE company_id = ? AND archived_at IS NULL` (linhas `32-34`).
   - Monta `obj.status` (`(row.status as StrategicObjective['status']) || 'em_andamento'`, linha `159`) e `obj.progressPercent` (`Number(row.progress_percent ?? 0)`, linha `161`).
   - Chama `computeObjectiveProgress(obj, goals, actions)` (linha `168`).
   - Linhas `169-183`:
     ```ts
     const nextPercent = summary.progressPercent;
     const nextStatus =
       summary.keyResults.length > 0 || summary.orphanActions.length > 0
         ? summary.status
         : obj.status;

     if (
       Number(row.progress_percent ?? 0) !== nextPercent ||
       String(row.status || '') !== nextStatus
     ) {
       await dataAdapter.execute(
         `UPDATE strategic_objectives SET progress_percent = ?, status = ? WHERE id = ? AND company_id = ?`,
         [nextPercent, nextStatus, objId, companyId]
       );
     }
     ```

### 1.2 Leitura dos endpoints em `server/routes.ts` e uso na UI (`src/modules/BscModule.tsx`)

1. **`objectiveSchema` (`server/routes.ts:3703-3742`)**:
   - **Não possui campo `progressPercent`**. `strategic_objectives.progress_percent` (`server/db.ts:582`, `REAL NOT NULL DEFAULT 0`) é exclusivamente derivado da cascata OKR.
   - Possui `status: z.enum(['nao_iniciado', 'em_andamento', 'em_risco', 'concluido']).optional().default('em_andamento')` (`server/routes.ts:3714`).
   - `POST /companies/:companyId/bsc/objectives` (`server/routes.ts:3744-3915`): insere `d.status` e chama `await recomputeOkrCascadeForCompany(companyId)` na linha `3901`.
   - `PUT /companies/:companyId/bsc/objectives/:id` (`server/routes.ts:3917-3991`): usa `hasField` para atualizar `status` (`linha 3958`) e chama `await recomputeOkrCascadeForCompany(companyId)` na linha `3970`.
   - `DELETE /companies/:companyId/bsc/objectives/:id` (`server/routes.ts:3993-4006`): arquiva o objetivo (`archived_at = datetime('now')`) e chama `await recomputeOkrCascadeForCompany(companyId)` na linha `4003`.

2. **`src/modules/BscModule.tsx` (uso de `status` e `progressPercent`)**:
   - `EMPTY_OBJ.status` é `'em_andamento'` (linha `51`).
   - O modal de criação/edição de objetivo expõe o campo manual `Status` (`nao_iniciado`, `em_andamento`, `em_risco`, `concluido`) nas linhas `846-857` e envia `status: form.status` em `POST`/`PUT /bsc/objectives` (linha `253`).
   - O card exibe `OBJ_STATUS_LABELS[obj.status]` vindo da API (linha `556`) e `getObjectiveProgress(obj.id)` calculado via `computeObjectiveProgress(obj, goals, actions).progressPercent` (linhas `329-333`, `523`, `745`).

3. **`PUT/DELETE /goals/:id` e `PUT/DELETE /action-plans/:id` (`server/routes.ts`)**:
   - `PUT /goals/:id` (`linhas 4317-4575`): quando `nextObjectiveId !== prevObjectiveId`, atualiza `action_plans.objective_id` das ações vinculadas à meta (`linhas 4534-4541`) e chama `await recomputeOkrCascadeForCompany(companyId)` (`linha 4567`).
   - `DELETE /goals/:id` (`linhas 4686-4699`): arquiva a meta e chama `await recomputeOkrCascadeForCompany(companyId)` (`linha 4696`).
   - `PUT /action-plans/:id` (`linhas 4902-5067`): atualiza `objective_id` e `goal_id`, e chama `await recomputeOkrCascadeForCompany(companyId)` (`linha 5047`).
   - `DELETE /action-plans/:id` (`linhas 5069-5082`): arquiva a ação e chama `await recomputeOkrCascadeForCompany(companyId)` (`linha 5079`).

4. **Testes existentes**:
   - `src/utils/okrCascadeEngine.test.ts` (linhas `106-125` e `490-566`): todos os testes de `computeObjectiveProgress` passam pelo menos 1 KR ou 1 ação órfã; nenhum teste atual depende de ecoar `objective.progressPercent` quando `keyResults.length === 0 && orphanActions.length === 0`.
   - `server/seed.ts:211,233,252,271,290,1396`: cria objetivos com `'em_andamento'` e `'em_risco'`.

### 1.3 Verificação dos 2 Achados Minor

1. **Achado Minor 1 (`server/routes.ts:5049-5057` em `PUT /action-plans/:id`)**:
   - `actionSchema.status` (`server/routes.ts:4824`) tem `.optional().default('todo')`.
   - Na linha `4920`, `actionSchema.partial().safeParse(req.body)` preenche `d.status = 'todo'` mesmo quando `status` não foi enviado no `req.body` (comportamento do Zod v4 `.default()` dentro de `.partial()`).
   - Na linha `4926-4927`, `nextStatus` é protegido por `hasField('status')`, preservando o valor do banco (`current.status`).
   - Porém, na linha `5049`:
     ```ts
     if (d.status && d.status !== current.status) {
       await logAudit(
         req.user!.id,
         companyId,
         'MOVE',
         'action_plan',
         `Ação "${d.title ?? current.title}" movida para ${nextStatus}.`
       );
     }
     ```
     Quando `current.status` é `'done'` (ou `'in_progress'`, `'waiting'`, `'backlog'`) e um `PUT` parcial omite `status` (ex.: `{ title: 'Novo nome' }`), `d.status` vale `'todo' !== current.status`, disparando um `logAudit(..., 'MOVE', ...)` espúrio.

2. **Achado Minor 2 (`server/okrCascadeService.ts:66-67`)**:
   - `ActionPlan` em `src/types.ts:910-911` define `baselineIndicatorValue?: number | null;` e `baselinePeriodLabel?: string;`.
   - `grep -rn` em `src/` e `server/` confirma que `baselineValue` e `baselineLabel` não pertencem a `ActionPlan` (`server/routes.ts:4724-4728` e `server/phase3Routes.ts:196-200` mapeiam `baselineIndicatorValue` e `baselinePeriodLabel`).
   - `server/okrCascadeService.ts:66-67` ainda possui no objeto literal do `.map()`:
     ```ts
     baselineValue: null,
     baselineLabel: '',
     ```

---

## 2. Logic Chain

### 2.1 Por que `progress_percent` deve ir para `0` quando `keyResults.length === 0 && orphanActions.length === 0`
1. Como observado em `server/routes.ts:3703-3742` e `src/modules/BscModule.tsx:772-914`, `progress_percent` não é editável manualmente em nenhuma API ou tela — é exclusivamente calculado pela cascata OKR (`recomputeOkrCascadeForCompany`).
2. Quando um objetivo tem sua única meta movida (`PUT /goals/:id`), desvinculada (`objectiveId: null`), arquivada (`DELETE /goals/:id`), ou perde sua única ação órfã (`PUT/DELETE /action-plans/:id`), ele passa a ter `keyResults.length === 0 && orphanActions.length === 0`.
3. Como `computeObjectiveProgress` atualmente retorna `objective.progressPercent` no ramo `else` (`src/utils/okrCascadeEngine.ts:273`), ele devolve o valor obsoleto que estava gravado em `strategic_objectives.progress_percent` (ex.: `100`).
4. Logo, em `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:272-274`), o ramo `else` deve atribuir `progressPercent = 0`. Isso corrige simultaneamente a persistência em `recomputeOkrCascadeForCompany` e a renderização em memória no frontend (`BscModule.tsx` e `OkrCascadeMindMap.tsx`).

### 2.2 Como tratar `strategic_objectives.status` quando `keyResults.length === 0 && orphanActions.length === 0`
1. **Por que NÃO forçar `status = 'nao_iniciado'` incondicionalmente**:
   - Tanto `objectiveSchema` (`server/routes.ts:3714`) quanto `BscModule.tsx:51,846-857` permitem escolher manualmente `status` (com default `'em_andamento'` na criação e edição manual).
   - Ambos `POST /bsc/objectives` (`linha 3901`) e `PUT /bsc/objectives/:id` (`linha 3970`) executam `recomputeOkrCascadeForCompany(companyId)` ao final.
   - Se `recomputeOkrCascadeForCompany` forçasse `status = 'nao_iniciado'` para qualquer objetivo sem KRs/ações, criaria uma regressão: criar um objetivo com `status: 'em_andamento'` (ou editar manualmente o status de um objetivo sem KRs para `'em_andamento'` / `'em_risco'`) seria imediatamente sobrescrito para `'nao_iniciado'`.
2. **Invariante exata da cascata OKR**:
   - Em `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:277-290`), sempre que um objetivo possui `keyResults.length > 0 || orphanActions.length > 0`:
     - Se `progressPercent === 0` → `status = 'nao_iniciado'`.
     - Se `status` for `'em_andamento'`, `'em_risco'` ou `'concluido'` pela cascata → **`progressPercent` persistido no banco é obrigatoriamente `> 0`** (respectivamente `>= 40`, `< 40` / com KR em atraso, ou `100`).
3. **Regra resultante**:
   - Quando `keyResults.length === 0 && orphanActions.length === 0`:
     - Se `Number(objective.progressPercent ?? 0) > 0` (ou seja, o objetivo tinha progresso derivado de metas/ações que acabaram de ser movidas, desvinculadas ou removidas): zerar `progressPercent = 0` **e** atualizar `status = 'nao_iniciado'`.
     - Se `Number(objective.progressPercent ?? 0) === 0` (objetivo recém-criado sem KRs/ações, ou editado manualmente sem KRs/ações): manter `progressPercent = 0` e **preservar `objective.status`** (ex.: `'em_andamento'` definido pelo usuário).
4. **Unificação Engine ↔ Service**:
   - Colocando essa regra diretamente em `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:272-290`), `recomputeOkrCascadeForCompany` (`server/okrCascadeService.ts:168-174`) pode usar diretamente `const nextPercent = summary.progressPercent; const nextStatus = summary.status;`, eliminando duplicação de regra condicional entre o engine e o service.

### 2.3 Mudanças Propostas (Snippets antes → depois)

1. **`src/utils/okrCascadeEngine.ts` (linhas `262-290`)**:
   ```ts
   // Antes:
   } else {
     progressPercent = Math.max(0, Math.min(100, Math.round(Number(objective.progressPercent ?? 0))));
   }

   let status: StrategicObjective['status'] = objective.status;
   if (keyResults.length > 0 || orphanActions.length > 0) {
     ...
   }

   // Depois:
   } else {
     progressPercent = 0;
   }

   let status: StrategicObjective['status'] = objective.status;
   if (keyResults.length > 0 || orphanActions.length > 0) {
     if (progressPercent >= 100) {
       status = 'concluido';
     } else if (progressPercent === 0) {
       status = 'nao_iniciado';
     } else if (
       progressPercent < 40 ||
       keyResults.some((kr) => kr.status === 'em_atraso')
     ) {
       status = 'em_risco';
     } else {
       status = 'em_andamento';
     }
   } else if (Number(objective.progressPercent ?? 0) > 0) {
     status = 'nao_iniciado';
   }
   ```

2. **`server/okrCascadeService.ts` (linhas `66-67` e `170-173`)**:
   - Linhas `66-67` (Minor 2):
     ```ts
     // Antes:
     baselineValue: null,
     baselineLabel: '',

     // Depois:
     baselineIndicatorValue: null,
     baselinePeriodLabel: '',
     ```
   - Linhas `170-173` (F6.2B):
     ```ts
     // Antes:
     const nextStatus =
       summary.keyResults.length > 0 || summary.orphanActions.length > 0
         ? summary.status
         : obj.status;

     // Depois:
     const nextStatus = summary.status;
     ```

3. **`server/routes.ts` (linha `5049` — Minor 1)**:
   ```ts
   // Antes:
   if (d.status && d.status !== current.status) {

   // Depois:
   if (hasField('status') && d.status && d.status !== current.status) {
   ```

4. **Testes a adicionar em `src/utils/okrCascadeEngine.test.ts` e `server/okrCascadeService.test.ts`**:
   - Em `okrCascadeEngine.test.ts`: testar `computeObjectiveProgress` com `0` KRs e `0` ações órfãs para (a) objetivo com `progressPercent: 100, status: 'concluido'` → retorna `0%` e `'nao_iniciado'`; (b) objetivo com `progressPercent: 0, status: 'em_andamento'` → retorna `0%` e preserva `'em_andamento'`.
   - Em `server/okrCascadeService.test.ts`:
     - Reproduzir F6.2B: criar `obj1` e `obj2`, criar única meta `G1` em `obj1` com `100%` (`obj1` fica `100%`, `'concluido'`), mover `G1` para `obj2` via `PUT /goals/:id`, verificar `obj1` (`progressPercent === 0`, `status === 'nao_iniciado'`) e `obj2` (`progressPercent === 100`, `status === 'concluido'`); também testar `DELETE /goals/:id` e `DELETE /action-plans/:id` quando última ação órfã é removida, além de verificar que `POST/PUT /bsc/objectives` sem KRs com `status: 'em_andamento'` preserva `'em_andamento'`.
     - Testar Minor 1: após `PUT /action-plans/:id` parcial `{ title }` em tarefa com `status: 'done'`, verificar em `audit_logs` que não foi gerado registro `'MOVE'`.

---

## 3. Caveats

- Investigação estritamente read-only: nenhuma alteração foi feita nos arquivos do repositório; as propostas acima precisam ser aplicadas pelo Worker e verificadas por build/testes.
- Observação colateral em `DELETE /goals/:id` (`server/routes.ts:4686-4699`): se a meta arquivada possuía ações vinculadas (`goal_id = G1.id, objective_id = obj1.id`), o arquivamento da meta não limpa `action_plans.goal_id`, fazendo com que essas ações passem a contar como `orphanActions` de `obj1` em `computeObjectiveProgress` (pois `!objGoals.some(g => g.id === a.goalId)`). Esse comportamento já existia antes; não altera a correção de F6.2B para metas sem ações ou movidas via `PUT /goals/:id` (que já propaga `objective_id`).
- Caso um usuário tenha manualmente marcado um objetivo **sem** KRs nem ações como `'concluido'` (`progress_percent = 0`) no `BscModule.tsx`, a regra `Number(objective.progressPercent ?? 0) > 0` preserva esse status manual (não há falso reset); inversamente, qualquer objetivo que teve progresso > 0 via cascata e perdeu todos os filhos terá `progress_percent` zerado para `0` e `status` redefinido para `'nao_iniciado'`.

---

## 4. Conclusion

1. **F6.2B**: Alterar `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:272-290`) para retornar `progressPercent = 0` quando `keyResults.length === 0 && orphanActions.length === 0`, e `status = 'nao_iniciado'` quando `Number(objective.progressPercent ?? 0) > 0` (preservando `objective.status` quando `progressPercent === 0`), simplificando `server/okrCascadeService.ts:170-173` para `const nextStatus = summary.status;`.
2. **Minor 1 (`server/routes.ts:5049`)**: Confirmado e seguro — trocar `if (d.status && d.status !== current.status)` por `if (hasField('status') && d.status && d.status !== current.status)` para eliminar `logAudit(..., 'MOVE', ...)` espúrio em `PUT /action-plans/:id` parcial.
3. **Minor 2 (`server/okrCascadeService.ts:66-67`)**: Confirmado e seguro — trocar `baselineValue: null, baselineLabel: ''` por `baselineIndicatorValue: null, baselinePeriodLabel: ''` para alinhar ao tipo `ActionPlan` (`src/types.ts:910-911`).

---

## 5. Verification Method

Após aplicação pelo Worker na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:

1. **Inspeção de arquivos**:
   - `src/utils/okrCascadeEngine.ts` (linhas `262-295`): confirmar `progressPercent = 0` no `else` e `else if (Number(objective.progressPercent ?? 0) > 0) { status = 'nao_iniciado'; }`.
   - `server/okrCascadeService.ts` (linhas `66-67` e `168-174`): confirmar `baselineIndicatorValue`/`baselinePeriodLabel` e `nextStatus = summary.status`.
   - `server/routes.ts` (linha `5049`): confirmar `hasField('status') && d.status && d.status !== current.status`.
2. **Comandos de verificação** (garantindo preservação de `data/` e `backups/`):
   ```bash
   ls -la data backups
   npm run lint
   npm run build
   npm test
   ls -la data backups
   ```
3. **Critérios de aprovação**:
   - `npm run lint`, `npm run build` e `npm test` retornam `exit 0` (incluindo novos testes F6.2B e Minor 1 em `okrCascadeEngine.test.ts` e `okrCascadeService.test.ts`).
   - Cenário F6.2B do Challenger 2 (`PUT /goals/:id` movendo única meta 100% de `obj1` para `obj2`) retorna `obj1.progressPercent === 0` e `obj1.status === 'nao_iniciado'`, enquanto objetivos criados/editados sem KRs com `status: 'em_andamento'` preservam `'em_andamento'`.
   - `data/bph.sqlite` e `backups/` permanecem com timestamps e tamanhos intactos.
