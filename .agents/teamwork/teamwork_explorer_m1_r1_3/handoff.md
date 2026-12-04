# Handoff Report — Explorer 3 (M1 R1): Backend Cascade Service, Endpoints & Integration Tests (F3, F4, F5, F6, F13)

**Resumo Executivo:** A investigação linha-a-linha confirmou todos os desvios D1, D2, D3, D4 e D8 no backend e revelou um **risco crítico adicional em `PUT /goals/:id`**: o uso de `goalSchema.partial()` no Zod v4 (`^4.6.7`) preenche valores `.default(...)` em campos omitidos (ex.: `objectiveId: null`, `indicatorId: null`, `trackingMode: 'snapshot'`), apagando vínculos e configurações em atualizações parciais — devendo adotar o mesmo padrão `rawBody` + `hasField` já usado em `PUT /action-plans/:id`. Este relatório entrega o diagnóstico completo e o plano de implementação linha-a-linha para o Worker cobrindo F3, F4, F5, F6 e F13.

---

## 1. Observation (Evidências Diretas Verificadas)

### 1.1 `server/okrCascadeService.ts` (F3 & F4)
- **D3 — Filtro `archived_at IS NULL` ausente em `strategic_objectives`** (`server/okrCascadeService.ts:30-35`):
  ```ts
  dataAdapter.queryAll<Record<string, unknown>>(
    `SELECT id, status, progress_percent, weight
     FROM strategic_objectives
     WHERE company_id = ?`,
    [companyId]
  ),
  ```
  (Enquanto `goals` na linha `39` e `action_plans` na linha `45` filtram `AND archived_at IS NULL`.)
- **F4 — Query e mapeamento de `goals` incompletos** (`server/okrCascadeService.ts:36-41, 80-104`):
  - `SELECT` (linhas `37-39`) não busca `indicator_id`, `tracking_mode`, `goal_type`, `target_percent`, `target_task_count`, `target_action_id`.
  - Linha `85` fixa `indicatorId: null` e linha `95` fixa `trackingMode: 'snapshot'`.
- **D1 — Coerção indevida de `current_value = NULL` para `0`** (`server/okrCascadeService.ts:87`):
  ```ts
  currentValue: Number(r.current_value ?? 0),
  ```
  E na linha `115`: `Math.round(g.currentValue ?? 0) !== summary.progressPercent`.
  Em metas `lower_better` sem valor atual (`current_value IS NULL`), `0 <= targetValue` resulta em `100%` (`'atingida'`) em `calculateGoalProgress` (`src/utils/analyticsEngine.ts:150`), divergindo de `calculateGoalProgress(null)` (`src/utils/analyticsEngine.ts:118-120`, que retorna `{ percent: 0, status: 'atencao' }`).
- **F4 — Proteção de `goals.current_value` em metas `metric` vs `activities`** (`server/okrCascadeService.ts:110-125`):
  - Linha `111`: `if (g.progressSource !== 'activities') continue;`
  - Linha `120`: grava `summary.progressPercent` em `current_value`. Atenção ao contrato em `PROJECT.md § Interface Contracts` (linhas `96-104`):
    - Para `target_percent` com `progressSource === 'activities'`, `goals.current_value` deve receber `summary.activitiesAvgPercent` (não `summary.progressPercent`), pois `currentValue / targetValue = activitiesAvgPercent / targetX`.
    - Para `task_indicator`, `goals.current_value` recebe `summary.progressPercent` (`0..100`).
    - Para `increase`, `decrease`, `target_range` (e `target_percent` quando `progressSource === 'metric'`), `okrCascadeService` **nunca** deve alterar `goals.current_value` nem `goals.status`.
- **D2 — `strategic_objectives.status` ignora `orphanActions`** (`server/okrCascadeService.ts:153`):
  ```ts
  const nextStatus = summary.keyResults.length > 0 ? summary.status : obj.status;
  ```
  Enquanto `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:137-150`) recalcula `status` quando `keyResults.length > 0 || orphanActions.length > 0`.

### 1.2 `server/routes.ts` — Proteção Bidirecional, Mapeamento & `GET /goals` (F4)
- **`recomputeGoalSummary`** (`server/routes.ts:1715-1815`):
  - Não verifica `g.progress_source`. Se uma meta `'activities'` possuir `indicator_id` ou check-ins em `goal_monthly_progress`, sobrescreve `goals.current_value` e `goals.status` (linhas `1809-1812`).
  - Assinatura atual `(goalId: number, companyId: number)` usa `dataAdapter` global diretamente (linhas `1719, 1733, 1743, 1809`), sem parâmetro `executor: QueryExecutor`.
- **`syncCompanyGoalsFromEntries`** (`server/routes.ts:1817-1826`):
  - Query (linhas `1818-1821`): `SELECT id FROM goals WHERE company_id = ? AND archived_at IS NULL AND indicator_id IS NOT NULL` — não exclui `progress_source = 'activities'`.
- **`PUT /indicators/:indicatorId`** (`server/routes.ts:1424-1468`):
  - Loop `linkedGoals` (linhas `1434-1467`) não filtra `progress_source != 'activities'` ao sincronizar `target_value` e `status`.
- **`mapGoalRow` (`server/routes.ts:3887-3913`), `GET /goals` (`3929-3955`), `goalSchema` (`3957-3978`), `POST /goals` (`3987-4053`)**:
  - Não mapeiam nem persistem `goalType`, `targetPercent`, `targetTaskCount`, `targetActionId`.
  - `GET /goals` retorna `{ goals, history, progress }` sem `linkedActionsSummary`.
  - `POST /goals` (linhas `4038-4045`): chama `recomputeGoalSummary(newGoalId, companyId)` sempre que `d.indicatorId` está presente, mesmo se `d.progressSource === 'activities'`.

### 1.3 `server/routes.ts` — Cobertura de Disparo `recomputeOkrCascadeForCompany` (F5 / D4)
Verificação dos 7 endpoints:
1. `POST /api/companies/:companyId/bsc/objectives` (`server/routes.ts:3618-3757`): insere objetivo, `createGoal` (linhas `3668-3696`) e `createActionTitle` (linhas `3698-3720`); **não chama** `recomputeGoalSummary` nem `recomputeOkrCascadeForCompany(companyId)`.
2. `DELETE /api/companies/:companyId/bsc/objectives/:id` (`server/routes.ts:3828-3840`): arquiva `strategic_objectives` (`archived_at = datetime('now')`); **não chama** `recomputeOkrCascadeForCompany(companyId)`.
3. `POST /api/companies/:companyId/entries/batch` (`server/routes.ts:1564-1675`): executa transação (`1601-1635`), depois pós-commit (`1637-1648`) chama `recalculateCompanyFormulas` e `syncCompanyGoalsFromEntries`; **não chama** `recomputeOkrCascadeForCompany(companyId)`.
4. `PUT /api/companies/:companyId/indicators/:indicatorId` (`server/routes.ts:1347-1484`): atualiza indicador + `recalculateCompanyFormulas` (`1470`); **não chama** `syncCompanyGoalsFromEntries(companyId)` nem `recomputeOkrCascadeForCompany(companyId)`.
5. `POST /api/companies/:companyId/mindmaps/:mapId/transform` (`server/routes.ts:2934-3135`): cria `strategic_objectives`, `goals` (`3045-3063`) e `action_plans` (`3064-3085`); **não chama** `recomputeOkrCascadeForCompany(companyId)`.
6. `POST /api/companies/:companyId/simulations/:id/transform-plan` (`server/routes.ts:3427-3535`): cria `strategic_objectives`, `goals`, `action_plans` (`3448-3518`); **não chama** `recomputeOkrCascadeForCompany(companyId)`.
7. `POST /api/companies/:companyId/initial-analysis/apply` (`server/routes.ts:5391-5910`): cria/atualiza lançamentos (`5544-5552`), `goals` (`5758-5829`) e `action_plans` (`5839-5897`); **não chama** `syncCompanyGoalsFromEntries` nem `recomputeOkrCascadeForCompany(companyId)`.

### 1.4 `server/routes.ts` — Integridade Parcial (F6 / D8)
- **`PUT /api/companies/:companyId/goals/:id`** (`server/routes.ts:4055-4165`):
  - **Descoberta crítica Zod v4**: Testado com `./node_modules/.bin/tsx -e "..."`: `goalSchema.partial().parse({ name: 'x' })` preenche todos os campos com `.default(...)` (`objectiveId: null`, `indicatorId: null`, `trackingMode: 'snapshot'`, etc.). Sem `hasField` (como usado em `actionSchema.partial()`, linhas `4547-4548`), payloads parciais em `PUT /goals/:id` sobrescrevem campos omitidos!
  - Linha `4154`: `if (d.trackingMode && d.trackingMode !== current.tracking_mode)` — só chama `recomputeGoalSummary` quando `trackingMode` muda, ignorando mudanças em `indicatorId`, `targetValue`, `initialValue`, `direction`, `goalType`, `rangeMin`, `rangeMax`, `startDate`, `dueDate`, `progressSource`.
  - Não propaga mudança de `objective_id` da meta para `action_plans.objective_id` das tarefas vinculadas (`WHERE goal_id = ? AND company_id = ?`).
- **`PUT /api/companies/:companyId/action-plans/:id`** (`server/routes.ts:4492-4620`):
  - Linhas `4513-4517`:
    ```ts
    const nextStatus = d.status ?? String(current.status);
    let nextCompletion = d.completionPercent ?? Number(current.completion_percent);
    if (nextStatus === 'done' && d.completionPercent === undefined) {
      nextCompletion = 100;
    }
    ```
    Quando `current.status === 'done'` (`completion_percent = 100`) e `nextStatus !== 'done'` sem `completionPercent` explícito, `nextCompletion` permanece `100`.
  - Linhas `4550-4561`: quando `{ goalId: null }` é enviado sem `objectiveId`, mantém `current.objective_id` mesmo quando `objective_id` era apenas herdado da meta desvinculada.
- **`PUT /api/companies/:companyId/goals/:id/progress`** (`server/routes.ts:4167-4274`):
  - Linhas `4200-4245`: dentro de `dataAdapter.transaction(async (tx) => ...)`, chama `await recomputeGoalSummary(goalId, companyId)` (linha `4237`) e `await logAudit(...)` (linha `4238`) usando `dataAdapter` global em vez de `tx`.
  - Em `server/dal/postgresAdapter.ts:59, 95, 172`, `PostgresDataAdapter` usa `AsyncLocalStorage<PoolClient>` (`txStorage`), e `server/dal/sqliteAdapter.ts:52-66` usa conexão única com `BEGIN IMMEDIATE`. Ainda assim, passar `tx` explicitamente a `recomputeGoalSummary(goalId, companyId, tx)` elimina acoplamento implícito e garante que nenhuma leitura/escrita ocorra fora de `tx`. `recomputeOkrCascadeForCompany(companyId)` permanece pós-commit (`linha 4247`), evitando transações aninhadas no SQLite.

### 1.5 Suíte de Testes e Runner (F13)
- Runner: `tsx --test` (`node:test` + `node:assert/strict`) — baseline atual passa `66/66` (`npm test`).
- `server/app.ts` exporta `createApiApp()` e `ensureDatabaseInitialized()` (Express puro sem Vite nem `app.listen`).
- `server/env.ts` lê `process.env` no momento do import (`BPH_DB_CLIENT`, `BPH_DB_PATH`, `BPH_BACKUP_DIR`, `ADMIN_ALLOWED_EMAIL`, `SESSION_SECRET`). Em ESM, usar `await import('./app.ts')` **após** configurar `process.env` para banco SQLite temporário em `os.tmpdir()` garante isolamento total do `.env` (Postgres).
- `src/utils/engines.test.ts` e `src/utils/gamificationEngine.test.ts` existem no repo, mas não constam em `package.json` `"test"` (linha `13`).

---

## 2. Logic Chain (Raciocínio → Decisões de Implementação)

1. Como `PostgresDataAdapter` e `SqliteDataAdapter` executam `recomputeOkrCascadeForCompany` com múltiplas queries `Promise.all` + `UPDATE`s sequenciais e `recalculateCompanyFormulas` abre transação própria (`server/db.ts:674`), **toda chamada a `recomputeOkrCascadeForCompany(companyId)` deve ocorrer fora/após qualquer `dataAdapter.transaction(...)`** — pós-commit no Postgres/SQLite evita tanto leitura de snapshot antigo quanto erro de transação aninhada (`cannot start a transaction within a transaction`) no SQLite.
2. Como `goalSchema.partial()` no Zod v4 injeta defaults em campos ausentes, `PUT /goals/:id` deve seguir o padrão `rawBody` + `hasField` de `PUT /action-plans/:id` antes de aplicar defaults/normalizações de `goalType`.
3. Para proteger metas numéricas (`metric`) sem quebrar metas de tarefas (`activities`), a regra de escrita deve ser estritamente particionada:
   - `recomputeGoalSummary` e `syncCompanyGoalsFromEntries` e o loop de `PUT /indicators/:indicatorId` **só escrevem** em metas com `progress_source !== 'activities'`.
   - `recomputeOkrCascadeForCompany` **só escreve** `goals.current_value`/`status` em metas com `progress_source === 'activities'` (gravando `activitiesAvgPercent` em `target_percent` e `progressPercent` em `task_indicator`), nunca em metas `metric`.
   - `GET /goals` sempre computa `linkedActionsSummary` em memória via `computeKeyResultProgress` como metadado somente-leitura.

---

## 3. Caveats (Ressalvas e Escopo)

- **Dependência de F1 & F2 (outros Explorers de M1)**: Este plano assume que F1 adicionará as colunas `goal_type`, `target_percent`, `target_task_count`, `target_action_id` em `goals` (`server/db.ts` + `server/migrations.ts`) e que F2 adicionará `GoalType`, `resolveEffectiveGoalType(goal)` e a lógica dos 4 tipos em `src/types.ts` e `src/utils/okrCascadeEngine.ts`. O Worker deve executar F1 e F2 antes (ou junto) de F3–F6.
- **Campos `periodStart`/`periodEnd`**: No schema real do banco (`server/db.ts:240-241`) e de `goalSchema` (`server/routes.ts:3967-3968`), os nomes canônicos são `start_date`/`startDate` e `due_date`/`dueDate`. Não existem colunas `period_start`/`period_end`.
- **`PUT /bsc/objectives/:id`** (`server/routes.ts:3774`): Também usa `objectiveSchema.partial()` com `.default(...)` — embora fora do escopo estrito de F6, recomenda-se aplicar `hasField` lá também se houver tempo, ou ao menos não enviar `PUT` parciais sem os campos obrigatórios nos testes.
- **`server/clientPortalRoutes.ts:201-302`**: Seleciona colunas explícitas de `goals` sem `goal_type`/`progress_source` — pertence ao escopo de M3 (F12) segundo `SCOPE.md`; não alterar em M1 para respeitar Write Ownership.
- **`logAudit` dentro da `tx` em `PUT /goals/:id/progress`** (`routes.ts:4238`): Pode permanecer na `tx` via `AsyncLocalStorage` ou ser movido para logo após o commit junto com `recomputeOkrCascadeForCompany` (preferível mover para pós-commit ou aceitar `executor`).

---

## 4. Conclusion — Plano de Implementação Linha-a-Linha para o Worker

### Passo 1 — `server/okrCascadeService.ts` (F3 + F4)

1. **Importar `resolveEffectiveGoalType` de `../src/utils/okrCascadeEngine.ts`** (linha `2-5`, provido por F2):
   ```ts
   import {
     computeKeyResultProgress,
     computeObjectiveProgress,
     resolveEffectiveGoalType,
   } from '../src/utils/okrCascadeEngine.ts';
   ```
2. **D3 — Filtrar objetivos ativos** (`linhas 30-35`):
   - Alterar SQL para:
     ```sql
     SELECT id, status, progress_percent, weight
     FROM strategic_objectives
     WHERE company_id = ? AND archived_at IS NULL
     ```
3. **F4 — Selecionar novos campos de `goals`** (`linhas 36-41`):
   - Alterar SQL para:
     ```sql
     SELECT id, objective_id, indicator_id, initial_value, current_value, target_value,
            range_min, range_max, tracking_mode, direction, status, progress_source,
            goal_type, target_percent, target_task_count, target_action_id
     FROM goals
     WHERE company_id = ? AND archived_at IS NULL
     ```
4. **D1 + F4 — Mapear `goals` preservando `NULL` e novos campos** (`linhas 80-104`):
   - Linha `85`: `indicatorId: r.indicator_id != null ? Number(r.indicator_id) : null,`
   - Linha `87` (**D1**):
     ```ts
     currentValue:
       r.current_value === null || r.current_value === undefined
         ? null
         : Number(r.current_value),
     ```
   - Linha `95`: `trackingMode: (r.tracking_mode as Goal['trackingMode']) || 'snapshot',`
   - Após linha `100` (`progressSource`), adicionar:
     ```ts
     goalType: (r.goal_type as Goal['goalType']) ?? null,
     targetPercent: r.target_percent != null ? Number(r.target_percent) : null,
     targetTaskCount: r.target_task_count != null ? Number(r.target_task_count) : null,
     targetActionId: r.target_action_id != null ? Number(r.target_action_id) : null,
     ```
5. **F4 — Proteger `goals.current_value` em metas `metric` e persistir valor correto para `target_percent` vs `task_indicator`** (`linhas 110-125`):
   - Substituir linhas `110-125` por:
     ```ts
     for (const g of goals) {
       if (g.progressSource !== 'activities') continue;
       const summary = krById.get(g.id);
       if (!summary) continue;
       const effectiveType = resolveEffectiveGoalType(g);
       const nextPersistedCurrent =
         effectiveType === 'target_percent'
           ? summary.activitiesAvgPercent
           : summary.progressPercent;
       const currentRounded =
         g.currentValue === null || g.currentValue === undefined
           ? null
           : Math.round(g.currentValue);
       if (currentRounded !== nextPersistedCurrent || g.status !== summary.status) {
         await dataAdapter.execute(
           `UPDATE goals SET current_value = ?, status = ? WHERE id = ? AND company_id = ?`,
           [nextPersistedCurrent, summary.status, g.id, companyId]
         );
         g.currentValue = nextPersistedCurrent;
         g.status = summary.status;
       }
     }
     ```
6. **D2 — Atualizar `strategic_objectives.status` quando houver apenas `orphanActions`** (`linha 153`):
   - Substituir:
     ```ts
     const nextStatus = summary.keyResults.length > 0 ? summary.status : obj.status;
     ```
     por:
     ```ts
     const nextStatus =
       summary.keyResults.length > 0 || summary.orphanActions.length > 0
         ? summary.status
         : obj.status;
     ```

---

### Passo 2 — `server/routes.ts`: Imports, Proteções F4 e `recomputeGoalSummary` (F4 + F6/D8)

1. **Importar `computeKeyResultProgress` e `type QueryExecutor`** (`server/routes.ts:52, 63`):
   - Importar `computeKeyResultProgress` de `'../src/utils/okrCascadeEngine.ts'` e `type Goal, type ActionPlan` na linha `34` de `'../src/types.ts'`.
   - Importar `type QueryExecutor` de `'./dal/index.ts'` (já re-exportado em `server/dal/index.ts:53`).
2. **`recomputeGoalSummary(goalId, companyId, executor = dataAdapter)`** (`linhas 1715-1815`):
   - Alterar assinatura para aceitar `executor: QueryExecutor = dataAdapter`.
   - Na query `SELECT * FROM goals WHERE id = ? AND company_id = ?` (linha `1730`), adicionar `progress_source?: string | null; status?: string;` no tipo genérico e usar `executor.queryOne(...)`.
   - Logo após `if (!g) return null;` (linha `1731`), inserir guarda **F4**:
     ```ts
     if ((g.progress_source || 'metric') === 'activities') {
       return {
         currentValue: g.current_value === null ? null : Number(g.current_value),
         status: String(g.status || 'no_prazo'),
       };
     }
     ```
   - Substituir `dataAdapter.queryAll` (`1733`, `1743`) e `dataAdapter.execute` (`1809`) por `executor.queryAll` e `executor.execute`.
3. **`syncCompanyGoalsFromEntries(companyId)`** (`linhas 1817-1826`):
   - Alterar SQL (`linhas 1819-1820`) para:
     ```sql
     SELECT id FROM goals
     WHERE company_id = ? AND archived_at IS NULL
       AND indicator_id IS NOT NULL
       AND (progress_source IS NULL OR progress_source != 'activities')
     ```
4. **`PUT /indicators/:indicatorId` — Proteger metas `'activities'` e disparar F5** (`linhas 1424-1471`):
   - Na query `linkedGoals` (`linhas 1434-1435`), adicionar `progress_source` ao `SELECT` e `WHERE ... AND (progress_source IS NULL OR progress_source != 'activities')` para nunca alterar `target_value`/`status` de metas de atividades.
   - Logo após `await recalculateCompanyFormulas(companyId);` (`linha 1470`), adicionar (**F5**):
     ```ts
     await syncCompanyGoalsFromEntries(companyId);
     await recomputeOkrCascadeForCompany(companyId);
     ```

---

### Passo 3 — `server/routes.ts`: `mapGoalRow`, `GET /goals`, `goalSchema`, `POST /goals`, `PUT /goals/:id`, `PUT /goals/:id/progress` (F4 + F6)

1. **`mapGoalRow(r, linkedActionsSummary?)`** (`linhas 3887-3913`):
   - Adicionar campos após `progressSource`:
     ```ts
     goalType: (r.goal_type as Goal['goalType']) ?? null,
     targetPercent: r.target_percent != null ? Number(r.target_percent) : null,
     targetTaskCount: r.target_task_count != null ? Number(r.target_task_count) : null,
     targetActionId: r.target_action_id != null ? Number(r.target_action_id) : null,
     ...(linkedActionsSummary ? { linkedActionsSummary } : {}),
     ```
2. **`GET /api/companies/:companyId/goals`** (`linhas 3929-3955`):
   - No `Promise.all`, adicionar 4ª query:
     ```ts
     dataAdapter.queryAll<Record<string, unknown>>(
       `SELECT id, goal_id, status, completion_percent
        FROM action_plans
        WHERE company_id = ? AND archived_at IS NULL`,
       [companyId]
     ),
     ```
   - Mapear `actionRows` para `ActionPlan[]` mínimos e para cada `row` em `rows`:
     ```ts
     const goals = rows.map((r) => {
       const mapped = mapGoalRow(r) as Goal;
       const summary = computeKeyResultProgress(mapped, actions);
       return {
         ...mapped,
         linkedActionsSummary: {
           total: summary.activitiesTotal,
           done: summary.activitiesDone,
           avgPercent: summary.activitiesAvgPercent,
           progressPercent: summary.progressPercent,
           status: summary.status,
         },
       };
     });
     ```
     (Sem alterar `mapped.currentValue`!)
3. **`goalSchema`** (`linhas 3957-3978`):
   - Adicionar:
     ```ts
     goalType: z
       .enum(['increase', 'decrease', 'task_indicator', 'target_percent', 'target_range'])
       .nullable()
       .optional(),
     targetPercent: z.number().finite().min(0).max(100).nullable().optional(),
     targetTaskCount: z.number().int().min(0).nullable().optional(),
     targetActionId: z.number().int().positive().nullable().optional(),
     ```
   - Criar helper local `normalizeGoalTypeConfig(...)` para manter consistência entre `goalType`, `direction`, `progressSource`, `targetPercent`, `targetTaskCount`, `targetActionId`, `targetValue`:
     - `'increase'` → `direction: 'higher_better'`, `progressSource: 'metric'`
     - `'decrease'` → `direction: 'lower_better'`, `progressSource: 'metric'`
     - `'target_range'` → `direction: 'target_range'`, `progressSource: 'metric'`
     - `'task_indicator'` → `progressSource: 'activities'`
     - `'target_percent'` → `progressSource: input.progressSource ?? (input.indicatorId && !hasExplicitActivities ? 'metric' : 'activities')`, normalizando `targetPercent = input.targetPercent && input.targetPercent > 0 ? input.targetPercent : (input.targetValue > 0 ? Math.min(100, input.targetValue) : 100)` e `targetValue = targetPercent` se `targetValue <= 0`.
     - Quando `goalType` for `null`/`undefined`: preserva `direction` e `progressSource` enviados/existentes (100% retrocompatível).
     - Se `targetTaskCount != null && targetTaskCount <= 0` → normalizar para `null`; se `targetPercent != null && targetPercent <= 0` → `null` (exceto se calculado).
4. **`POST /api/companies/:companyId/goals`** (`linhas 3987-4053`):
   - Incluir `goal_type, target_percent, target_task_count, target_action_id` no `INSERT INTO goals` e nos parâmetros.
   - Se `effectiveProgressSource === 'activities'`:
     - Usar `initialCurrent = d.currentValue ?? 0`, `initialStatus = 'no_prazo'`.
     - **NÃO** atualizar `indicators.target_value` nem chamar `recomputeGoalSummary`.
   - Se `effectiveProgressSource !== 'activities'` e `d.indicatorId`:
     - Atualizar `indicators.target_value` e chamar `await recomputeGoalSummary(newGoalId, companyId)`.
   - Chamar `await recomputeOkrCascadeForCompany(companyId);` antes de ler a linha final.
5. **`PUT /api/companies/:companyId/goals/:id`** (`linhas 4055-4165` — **F6**):
   - Ler `rawBody` e `hasField = (k: string) => Object.prototype.hasOwnProperty.call(rawBody, k);`.
   - Para **todos** os campos de `goalSchema` (`name`, `objectiveId`, `indicatorId`, `initialValue`, `currentValue`, `targetValue`, `rangeMin`, `rangeMax`, `tolerancePercent`, `startDate`, `dueDate`, `monthlyTargets`, `trackingMode`, `ownerName`, `responsibleId`, `priority`, `direction`, `progressSource`, `goalType`, `targetPercent`, `targetTaskCount`, `targetActionId`, `notes`), resolver:
     `hasField(k) && d[k] !== undefined ? d[k] : current.<col>`.
   - Aplicar `normalizeGoalTypeConfig(...)` apenas com os valores efetivos (ou campos alterados).
   - Gravar `goal_type = ?, target_percent = ?, target_task_count = ?, target_action_id = ?` no `UPDATE goals`.
   - Só atualizar `indicators.target_value` quando `linkedIndicatorId && effectiveProgressSource !== 'activities'`.
   - **Sincronização em cascata de `action_plans.objective_id`** quando `objective_id` da meta mudar:
     ```ts
     const prevObjectiveId = current.objective_id != null ? Number(current.objective_id) : null;
     if (nextObjectiveId !== prevObjectiveId) {
       await dataAdapter.execute(
         `UPDATE action_plans
          SET objective_id = ?, updated_at = datetime('now')
          WHERE goal_id = ? AND company_id = ? AND archived_at IS NULL`,
         [nextObjectiveId, id, companyId]
       );
     }
     ```
   - **Ressincronização de `recomputeGoalSummary`** (substituir linha `4154-4156`):
     ```ts
     const shouldRecomputeMetricSummary =
       effectiveProgressSource !== 'activities' &&
       (nextIndicatorId !== (current.indicator_id != null ? Number(current.indicator_id) : null) ||
         nextTrackingMode !== String(current.tracking_mode || 'snapshot') ||
         nextTarget !== Number(current.target_value) ||
         nextInit !== Number(current.initial_value) ||
         nextDir !== String(current.direction || 'higher_better') ||
         nextGoalType !== ((current.goal_type as string | null) ?? null) ||
         nextMin !== (current.range_min != null ? Number(current.range_min) : null) ||
         nextMax !== (current.range_max != null ? Number(current.range_max) : null) ||
         nextStartDate !== String(current.start_date || '') ||
         nextDueDate !== String(current.due_date || '') ||
         effectiveProgressSource !== String(current.progress_source || 'metric'));

     if (shouldRecomputeMetricSummary) {
       await recomputeGoalSummary(id, companyId);
     }
     await recomputeOkrCascadeForCompany(companyId);
     ```
6. **`PUT /api/companies/:companyId/goals/:id/progress`** (`linhas 4167-4274` — **D8**):
   - Linha `4237`: passar `tx` explicitamente: `await recomputeGoalSummary(goalId, companyId, tx);`.
   - Mover `await logAudit(...)` (linha `4238`) para logo após a saída de `dataAdapter.transaction(...)` (ou executar via `tx.execute` dentro de `tx` — mover para pós-commit junto com `recomputeOkrCascadeForCompany(companyId)` na linha `4247` mantém a transação mínima e limpa).

---

### Passo 4 — `server/routes.ts`: `PUT /action-plans/:id` (F6) e demais endpoints de disparo (F5)

1. **`PUT /api/companies/:companyId/action-plans/:id`** (`linhas 4492-4620` — **F6**):
   - Mover `rawBody` / `hasField` (`linhas 4547-4548`) para antes de calcular `nextCompletion` (`linha 4513`).
   - **Saída de `'done'` sem `completionPercent` explícito**:
     ```ts
     const nextStatus = hasField('status') && d.status !== undefined ? d.status : String(current.status);
     const hasExplicitCompletion = hasField('completionPercent') && d.completionPercent !== undefined;
     let nextCompletion = hasExplicitCompletion
       ? d.completionPercent!
       : Number(current.completion_percent ?? 0);

     if (nextStatus === 'done' && !hasExplicitCompletion) {
       nextCompletion = 100;
     } else if (String(current.status) === 'done' && nextStatus !== 'done' && !hasExplicitCompletion) {
       const effectiveChecklist =
         hasField('checklist') && d.checklist
           ? d.checklist
           : safeJson<{ done?: boolean }[]>(current.checklist_json, []);
       if (effectiveChecklist.length > 0) {
         const doneItems = effectiveChecklist.filter((i) => Boolean(i.done)).length;
         const pct = Math.round((doneItems / effectiveChecklist.length) * 100);
         nextCompletion = pct >= 100 ? (nextStatus === 'in_progress' ? 50 : 0) : pct;
       } else {
         nextCompletion = 0;
       }
     }
     ```
   - **Limpeza de `goalId` mantendo `objectiveId` opcional** (`linhas 4550-4561`):
     ```ts
     const prevGoalId = current.goal_id != null ? Number(current.goal_id) : null;
     const nextGoalId =
       hasField('goalId') && d.goalId !== undefined ? d.goalId : prevGoalId;

     let nextObjectiveId =
       hasField('objectiveId') && d.objectiveId !== undefined
         ? d.objectiveId
         : (current.objective_id != null ? Number(current.objective_id) : null);

     if (hasField('goalId')) {
       if (nextGoalId != null && (!hasField('objectiveId') || d.objectiveId == null)) {
         const inheritedObjId = await resolveGoalObjectiveId(companyId, nextGoalId);
         if (inheritedObjId) {
           nextObjectiveId = inheritedObjId;
         } else if (!hasField('objectiveId') && prevGoalId != null) {
           const prevGoalObjId = await resolveGoalObjectiveId(companyId, prevGoalId);
           if (prevGoalObjId != null && nextObjectiveId === prevGoalObjId) {
             nextObjectiveId = null;
           }
         }
       } else if (nextGoalId === null && !hasField('objectiveId') && prevGoalId != null) {
         const prevGoalObjId = await resolveGoalObjectiveId(companyId, prevGoalId);
         if (prevGoalObjId != null && nextObjectiveId === prevGoalObjId) {
           nextObjectiveId = null;
         }
       }
     }
     ```
     *Resultado*:
     - `{ goalId: null, objectiveId: 5 }` → `goalId = null`, `objectiveId = 5` (mantém vínculo direto opcional).
     - `{ goalId: null, objectiveId: null }` → ambos `null`.
     - `{ goalId: null }` (sem `objectiveId`) quando `objective_id` foi herdado da meta antiga → limpa ambos (`null`).
     - `{ goalId: null }` quando `objective_id` era independente da meta antiga → preserva `objective_id`.
     - `{ goalId: 20 }` → herda `objective_id` da meta `20` se não houver `objectiveId` explícito.

2. **Demais endpoints de disparo F5 (pós-commit, sem transação aberta)**:
   - `POST /api/companies/:companyId/entries/batch` (após linha `1640`, dentro de `if (affectedYears.size > 0)` e **após** a transação `1601-1635`): adicionar `await recomputeOkrCascadeForCompany(companyId);`.
   - `POST /api/companies/:companyId/bsc/objectives`:
     - Em `objectiveSchema.createGoal` (`3605-3614`), aceitar opcionalmente `trackingMode`, `progressSource`, `goalType`, `targetPercent`, `targetTaskCount`.
     - Se `createdGoalId && d.createGoal?.indicatorId && (d.createGoal.progressSource ?? 'metric') !== 'activities'`, chamar `await recomputeGoalSummary(createdGoalId, companyId);`.
     - Antes da linha `3751` (`SELECT * FROM strategic_objectives WHERE id = ?`), chamar `await recomputeOkrCascadeForCompany(companyId);`.
   - `DELETE /api/companies/:companyId/bsc/objectives/:id` (após linha `3837`): adicionar `await recomputeOkrCascadeForCompany(companyId);`.
   - `POST /api/companies/:companyId/mindmaps/:mapId/transform` (após linha `3116`):
     - Se `targetType === 'goal' && indicatorId`, sincronizar via `syncCompanyGoalsFromEntries(companyId)`.
     - Se `['objective', 'initiative', 'goal', 'action_plan'].includes(targetType)`, chamar `await recomputeOkrCascadeForCompany(companyId);`.
   - `POST /api/companies/:companyId/simulations/:id/transform-plan` (após linha `3518`):
     - Se `createdGoalIds.length > 0`, chamar `await syncCompanyGoalsFromEntries(companyId);`.
     - Chamar `await recomputeOkrCascadeForCompany(companyId);`.
   - `POST /api/companies/:companyId/initial-analysis/apply` (após linha `5898`, antes de `logAudit`):
     ```ts
     if (syncIndicatorsAndEntries || syncGoalsAndActions) {
       await syncCompanyGoalsFromEntries(companyId);
       await recomputeOkrCascadeForCompany(companyId);
     }
     ```

---

### Passo 5 — `server/okrCascadeService.test.ts` e `package.json` (F13)

1. **Criar `server/okrCascadeService.test.ts`**:
   - **Isolamento obrigatório antes de qualquer import do app**:
     Setar `process.env.NODE_ENV = 'test'`, `BPH_DB_CLIENT = 'sqlite'`, `BPH_DB_PATH` em `os.tmpdir()`, `BPH_BACKUP_DIR` em `os.tmpdir()`, `ADMIN_ALLOWED_EMAIL = ''`, `ADMIN_PASSCODE = ''`, `SINGLE_USER_MODE = 'true'`, `SESSION_SECRET` (>= 32 chars) **antes** de `await import('./app.ts')`, `await import('./dal/index.ts')` e `await import('./okrCascadeService.ts')`.
   - Asserir `assert.equal(dataAdapter.dialect, 'sqlite')`.
   - Subir `createApiApp().listen(0, '127.0.0.1')` e usar `fetch` nativo. Limpar `server.close()`, `dataAdapter.close()` e `fs.rmSync(tmpDir, { recursive: true, force: true })` em `after(...)`.
   - **Cenários obrigatórios**:
     1. Setup admin (`POST /api/auth/setup`), criação de empresa (`POST /api/companies` com `usarBsc: true`) e criação/leitura de registros legados sem vínculo (`objectiveId: null`, `goalId: null`).
     2. **F3 (D1, D2, D3)**: meta `lower_better` com `current_value = NULL` mantém `0%` no objetivo pai (não `100%`); objetivo sem KRs com `orphanActions` atualiza `status` (`'concluido'` / `'em_risco'`); objetivo arquivado (`DELETE /bsc/objectives/:id`) é ignorado por `recomputeOkrCascadeForCompany`.
     3. **F4**: os 4 tipos de meta (`increase`, `decrease`, `target_percent` ex.: `80%`, `task_indicator` por `targetTaskCount` e `targetActionId`), verificando persistência, proteção de `goals.current_value` em metas `metric` com tarefas vinculadas, `recomputeGoalSummary` / `syncCompanyGoalsFromEntries` ignorando `'activities'`, e `GET /goals` retornando `linkedActionsSummary`.
     4. **F5 (D4)**: disparo automático da cascata em `POST /entries/batch`, `PUT /indicators/:indicatorId`, `POST /bsc/objectives` (com `createGoal` e `createActionTitle`), `DELETE /bsc/objectives/:id`, `POST /mindmaps/:id/transform`, `POST /simulations/:id/transform-plan` e `POST /initial-analysis/apply`.
     5. **F6 (D8)**: `PUT /goals/:id` ressincronizando `recomputeGoalSummary` ao mudar parâmetros métricos e propagando mudança de `objectiveId` para `action_plans` (e preservando campos omitidos em `PUT` parcial!); `PUT /action-plans/:id` saindo de `'done'` sem `completionPercent` explícito e limpando `goalId: null` com e sem `objectiveId` explícito; `PUT /goals/:id/progress` atualizando em transação e propagando para o objetivo pai.
2. **Atualizar `package.json` (`linha 13`)**:
   - Incluir `src/utils/engines.test.ts`, `src/utils/gamificationEngine.test.ts` e `server/okrCascadeService.test.ts` junto aos 12 arquivos existentes no script `"test"`.

---

## 5. Verification Method (Como Verificar Independentemente)

1. **Verificação de tipos e build**:
   ```bash
   npm run lint
   npm run build
   ```
   Condição de sucesso: exit code `0` em ambos.
2. **Suíte completa de testes unitários e de integração**:
   ```bash
   npm test
   ```
   Condição de sucesso: todos os 15 arquivos de teste (incluindo `server/okrCascadeService.test.ts` e `src/utils/okrCascadeEngine.test.ts`) executam em SQLite temporário sem tocar no Postgres de produção nem em `./data/bph.sqlite`, com `0` falhas.
3. **Condições de invalidação**:
   - Se `dataAdapter.dialect` no teste de integração não for `'sqlite'` → falha imediata de isolamento.
   - Se qualquer `PUT /goals/:id` parcial zerar `objectiveId`/`indicatorId` omitidos → Zod `.default()` vazou sem `hasField`.
   - Se `recomputeOkrCascadeForCompany` alterar `current_value` de meta `metric` ou `syncCompanyGoalsFromEntries` alterar `current_value` de meta `activities` → violação de F4.
