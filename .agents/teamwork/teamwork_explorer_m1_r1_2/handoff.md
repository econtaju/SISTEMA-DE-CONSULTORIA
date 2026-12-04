# Handoff Report — Explorer 2 (M1 Iteração 1: F2, F4 Tipos/Motor e F13 `okrCascadeEngine.test.ts`)

**Data:** 2026-12-03T20:51:00Z  
**Tipo:** Hard Handoff  
**Escopo:** Features **F2** (4 tipos de meta no motor), **F4** (lado de tipos/motor) e **F13** (expansão de `src/utils/okrCascadeEngine.test.ts`), garantindo 100% de compatibilidade com todos os consumidores atuais em M1 (`npm run lint`, `npm run build`, `npm test`).

**Resumo Executivo:** A extensão de `src/types.ts` (`GoalType`, `GoalLinkedActionsSummary` e campos opcionais em `Goal`) e de `src/utils/okrCascadeEngine.ts` (`resolveEffectiveGoalType`, `computeKeyResultProgress` para 5 tipos e `linkedActionsSummary`) é 100% retrocompatível com todos os consumidores M2/M3 e `server/**` desde que os novos campos em `Goal` permaneçam estritamente opcionais (`?:`) e `calculateGoalProgress` mantenha sua assinatura atual. **Ponto crítico identificado:** registros legados sem `goalType` e com `progressSource === 'activities'` (como `makeGoal` em `src/utils/okrCascadeEngine.test.ts:40,48`, que possui `targetValue: 20`) devem resolver para `'task_indicator'` (fallback `activitiesAvgPercent`) quando `targetPercent` não estiver definido, evitando que `20` seja tratado como `20%` alvo e quebre testes/dados legados.

---

## 1. Observation

### 1.1 Estado atual de tipos e motor (`src/types.ts`, `src/utils/okrCascadeEngine.ts`, `src/utils/analyticsEngine.ts`)
1. `src/types.ts:783`: define `export type GoalProgressSource = 'metric' | 'activities';`. Não existem ainda `GoalType` nem `GoalLinkedActionsSummary`.
2. `src/types.ts:830-854`: interface `Goal` possui campos obrigatórios (`id`, `companyId`, `name`, `objectiveId`, `indicatorId`, `initialValue`, `currentValue`, `targetValue`, `rangeMin`, `rangeMax`, `tolerancePercent`, `startDate`, `dueDate`, `monthlyTargets`, `trackingMode`, `ownerName`, `priority`, `direction`, `status`, `notes`, `updatedAt`) e apenas dois opcionais (`progressSource?: GoalProgressSource`, `responsibleId?: number | null`).
3. `src/utils/okrCascadeEngine.ts:10-43`:
   - `KeyResultCascadeSummary` (`linhas 10-18`): `{ goal, progressPercent, activitiesTotal, activitiesDone, activitiesAvgPercent, status, activities }`.
   - `OkrCascadeNodeData` (`linhas 28-43`): possui `progressSource?: 'metric' | 'activities'` (`linha 42`), preenchido em `buildOkrCascadeFlowGraph` na `linha 337` (`progressSource: krSummary.goal.progressSource || 'metric'`).
4. `src/utils/okrCascadeEngine.ts:45-106`:
   - `computeActionEffectiveCompletion` (`linhas 45-48`): retorna `100` se `action.status === 'done'`, senão `clamp(round(Number(action.completionPercent || 0)), 0, 100)`.
   - `computeKeyResultProgress` (`linhas 53-106`):
     - Calcula `activities`, `activitiesTotal`, `activitiesDone` (`a.status === 'done' || a.completionPercent >= 100`) e `activitiesAvgPercent` (`linhas 57-68`).
     - Se `goal.progressSource === 'activities'` (`linhas 73-83`), usa sempre `activitiesAvgPercent` e ignora `targetValue`/`targetPercent`/`targetTaskCount`/`targetActionId`.
     - Caso contrário (`linhas 84-95`), chama `calculateGoalProgress` (`analyticsEngine.ts:109-159`) passando `goal.direction` e devolve `activitiesTotal`, `activitiesDone`, `activitiesAvgPercent` junto no retorno (`linhas 97-105`).
5. `src/utils/okrCascadeEngine.ts:111-159`: `computeObjectiveProgress` agrega `keyResults` por média simples de `kr.progressPercent` (ou `orphanActions` se `keyResults.length === 0`, ou `objective.progressPercent` persistido). Status `'em_risco'` se `progressPercent < 40 || keyResults.some(kr => kr.status === 'em_atraso')`.
6. `src/utils/analyticsEngine.ts:109-159`: `calculateGoalProgress`:
   - `linhas 118-120`: `if (currentValue === null || currentValue === undefined || Number.isNaN(currentValue)) return { percent: 0, status: 'atencao' };` — **já preserva `null`** mesmo em `lower_better`.
   - `linhas 122-135`: `target_range` (100% dentro de `[rangeMin, rangeMax]`, senão distância proporcional; limiares `75/45`).
   - `linhas 137-147`: `higher_better` (`current >= target` → `100%`; `span = target - initial`; fallback `current / target` se `span <= 0`).
   - `linhas 149-159`: `lower_better` (`current <= target` → `100%`; `span = initial - target`; fallback `target / current` se `span <= 0`).
   - `linhas 400-411`: `getGoalStatusLabel(status: Goal['status'])`.

### 1.2 Armadilha descoberta no teste existente (`src/utils/okrCascadeEngine.test.ts`)
- `src/utils/okrCascadeEngine.test.ts:31-57`: `makeGoal()` define `targetValue: 20`, `progressSource: 'activities'`, `direction: 'higher_better'` e **nenhum `goalType`**.
- `src/utils/okrCascadeEngine.test.ts:90-102`: testa `const kr = makeGoal({ progressSource: 'activities' });` com 2 ações (`100%` e `50%`) e afirma `assert.equal(summary.progressPercent, 75)` e `assert.equal(summary.status, 'no_prazo')`.
- `src/utils/okrCascadeEngine.test.ts:104-123` e `125-142`: também usam `makeGoal({ progressSource: 'activities' })` com `targetValue: 20` herdado.

### 1.3 Auditoria de TODOS os consumidores no repositório (M2/M3/Backend/Testes)
Comandos executados:
- `grep -rnE "computeKeyResultProgress|computeObjectiveProgress|calculateGoalProgress|GoalProgressResult|KeyResultCascadeSummary|progressSource|\bGoal\b" src/ server/`
- `grep -rnE "trackingMode:" src/ server/`
- `npm run lint && npm test` → exit `0` (`tsc --noEmit` limpo; `66/66` testes passando em `338ms`).

Consumidores mapeados (fora do write-ownership de M1, NÃO podem quebrar):
1. **Construtores de `Goal` literais (exigem novos campos opcionais em `Goal`)**:
   - `src/utils/engines.test.ts:489, 545, 592, 646, 665`
   - `src/utils/clientPortalEngine.test.ts:111-160`
   - `src/utils/workflowConnectionsEngine.test.ts:58-88`
   - `server/phase3Routes.ts:149-174` (`loadCompanyGoals`)
   - `server/clientPortalRoutes.ts:277-302`
2. **Consumidores de `computeKeyResultProgress` / `computeObjectiveProgress` / `buildOkrCascadeFlowGraph`**:
   - `src/modules/GoalsModule.tsx:759-801`: chama `computeKeyResultProgress(g, actions)`, lê `.progressPercent`, `.activitiesTotal`, `.activitiesDone`, `.activitiesAvgPercent`.
   - `src/modules/BscModule.tsx:332`: chama `computeObjectiveProgress(obj, goals, actions).progressPercent`.
   - `src/components/OkrCascadeMindMap.tsx:134, 187-191`: consome `buildOkrCascadeFlowGraph` e lê `d.progressSource === 'activities'`, `d.activitiesDone`, `d.activitiesCount`, `d.progressPercent`.
   - `server/okrCascadeService.ts:3-6, 80-164`: M1-owned (mapeia `goals` e chama `computeKeyResultProgress` e `computeObjectiveProgress`).
3. **Consumidores de `calculateGoalProgress` (devem manter assinatura e comportamento inalterados em M1)**:
   - `src/utils/clientPortalEngine.ts:438-445` (M3 atualizará para `activities`/tipos)
   - `src/utils/goalEvolution.ts:286-293, 334-341`
   - `src/modules/ReportsModule.tsx:814-821` (M3 atualizará para `computeKeyResultProgress`)
   - `src/utils/engines.test.ts:105-136`
   - `server/routes.ts:1441, 1800, 3999, 4103` (M1-owned)
4. **`package.json:13`**: `"test"` executa 12 arquivos via `tsx --test`. Não inclui ainda `src/utils/engines.test.ts`, `src/utils/gamificationEngine.test.ts` nem `server/okrCascadeService.test.ts`.

---

## 2. Logic Chain

1. **Por que todos os novos campos em `Goal` e `KeyResultCascadeSummary` devem ser opcionais ou computados internamente**:
   - Existem 5+ arquivos fora do write-ownership de M1 (`engines.test.ts`, `clientPortalEngine.test.ts`, `workflowConnectionsEngine.test.ts`, `phase3Routes.ts`, `clientPortalRoutes.ts`) que constroem objetos `Goal` literalmente. Tornar `goalType?`, `targetPercent?`, `targetTaskCount?`, `targetActionId?` e `linkedActionsSummary?` opcionais garante que `tsc --noEmit` passe com zero erros sem modificar nenhum arquivo de M2/M3.
2. **Por que registros legados com `progressSource === 'activities'` e `goalType == null` devem resolver para `'task_indicator'` (quando `targetPercent == null`)**:
   - No sistema atual (`GoalsModule.tsx:1445` e `okrCascadeEngine.test.ts:40, 48, 90-102`), metas `activities` sempre tinham um `targetValue` numérico arbitrário (ex.: `20` contratos, `100` na criação rápida BSC, ou `0`), e `computeKeyResultProgress` (`okrCascadeEngine.ts:73-74`) sempre calculava `activitiesAvgPercent`.
   - Se `resolveEffectiveGoalType` convertesse um registro legado sem `goalType` com `progressSource === 'activities'` e `targetValue: 20` para `'target_percent'`, `computeKeyResultProgress` calcularia `(75 / 20) * 100 = 100%`, **quebrando imediatamente** `okrCascadeEngine.test.ts:100` (`75`) e metas legadas em produção.
   - Resolvendo para `'task_indicator'` (cujo fallback sem `targetActionId`/`targetTaskCount` é `activitiesAvgPercent`), `targetValue: 20` e `targetValue: 100` e `targetValue: 0` preservam 100% o comportamento anterior, e se `targetPercent != null` (mesmo sem `goalType`), resolve para `'target_percent'`.
3. **Por que `calculateGoalProgress` não deve ser quebrado**:
   - `calculateGoalProgress` já implementa exatamente `'higher_better'`, `'lower_better'`, `'target_range'` e o retorno `{ percent: 0, status: 'atencao' }` para `currentValue === null` (`analyticsEngine.ts:118-159`). Mantê-lo estável preserva `goalEvolution.ts`, `ReportsModule.tsx`, `clientPortalEngine.ts` e `engines.test.ts`, enquanto a correção D1 ocorre em `server/okrCascadeService.ts` (não converter `current_value = null` para `0`) e o suporte aos novos tipos ocorre em `computeKeyResultProgress`.
4. **Por que `buildOkrCascadeFlowGraph` deve preencher `progressSource` efetivo a partir de `effectiveType`**:
   - `OkrCascadeMindMap.tsx:187` (M2) ainda checa `d.progressSource === 'activities'`. Se uma meta nova for criada com `goalType: 'task_indicator'` ou `'target_percent'` e `progressSource` omitido/inconsistente, derivar `progressSource: isActivityDrivenGoalType(effectiveType, goal, activitiesTotal) ? 'activities' : 'metric'` em `buildOkrCascadeFlowGraph` mantém o mapa consistente já em M1.

---

## 3. Caveats

- Investigação read-only: nenhuma edição foi aplicada aos arquivos de código; os trechos propostos abaixo devem ser validados pelo Worker via `npm run lint`, `npm run build` e `npm test`.
- A persistência e o cálculo no backend (`server/migrations.ts`, `server/okrCascadeService.ts`, `server/routes.ts` e `server/okrCascadeService.test.ts`) estão sob responsabilidade do Explorer 1 / Worker de backend, devendo usar exatamente os contratos definidos abaixo (especialmente: em `target_percent` no modo `'activities'`, `goals.current_value` recebe `summary.activitiesAvgPercent` conforme `PROJECT.md § Interface Contracts`, enquanto em `task_indicator` recebe `summary.progressPercent`; em `increase`/`decrease`/`target_range`, `goals.current_value` **nunca** é sobrescrito por `recomputeOkrCascadeForCompany`).
- `ReportsModule.tsx` e `clientPortalEngine.ts` continuam usando `calculateGoalProgress` até M3 (conforme `SCOPE.md` / `PROJECT.md`, F12 pertence a M3).

---

## 4. Conclusion — Plano Exato para o Worker

### 4.1 Contrato em `src/types.ts` (inserir antes de `export interface Goal` em `linhas 783–855`)
1. Logo após `export type GoalProgressSource = 'metric' | 'activities';` (`linha 783`), adicionar:
```ts
export type GoalType =
  | 'increase'        // Aumentar (adição) — metric / higher_better
  | 'decrease'        // Diminuir (redução) — metric / lower_better
  | 'task_indicator'  // Alcançar indicador de tarefa específico — activities
  | 'target_percent'  // Alcançar porcentagem específica (objetivo X%) — activities
  | 'target_range';   // Faixa ideal (legado/compatibilidade) — metric / target_range

export type GoalStatus = 'no_prazo' | 'atencao' | 'em_atraso' | 'atingida';

export interface GoalLinkedActionsSummary {
  total: number;
  done: number;
  avgPercent: number;
  progressPercent: number;
  status: GoalStatus;
}
```
2. Na interface `Goal` (`linhas 830-854`), substituir `status: 'no_prazo' | ...` por `status: GoalStatus;` (equivalente) e adicionar 5 propriedades **opcionais**:
```ts
  goalType?: GoalType | null;
  targetPercent?: number | null;
  targetTaskCount?: number | null;
  targetActionId?: number | null;
  linkedActionsSummary?: GoalLinkedActionsSummary;
```

### 4.2 Contrato em `src/utils/analyticsEngine.ts` (opcional, 100% aditivo)
- **Não alterar** a assinatura nem a lógica de `calculateGoalProgress` (`linhas 109-159`), que já preserva `currentValue === null` → `{ percent: 0, status: 'atencao' }` em todos os modos (`higher_better`, `lower_better`, `target_range`).
- Opcionalmente, exportar apenas um helper puro `getGoalTypeLabel(goalType: GoalType): string` ao lado de `getGoalStatusLabel` (`linha 400`) se desejado; nada existente muda.

### 4.3 Implementação exata em `src/utils/okrCascadeEngine.ts`
1. **Imports (`linhas 1-8`)**: importar `GoalLinkedActionsSummary`, `GoalType` de `'../types.ts'`.
2. **Interfaces (`linhas 10-43`)**:
   - Em `KeyResultCascadeSummary`, adicionar `goalType: GoalType;` e `linkedActionsSummary: GoalLinkedActionsSummary;`.
   - Em `OkrCascadeNodeData`, adicionar `goalType?: GoalType;`.
3. **Funções puras a exportar**:
   - `deriveActivitiesGoalStatus(progressPercent: number, activitiesTotal: number): Goal['status']`:
     - `progressPercent >= 100 && activitiesTotal > 0` → `'atingida'`
     - `progressPercent >= 65` → `'no_prazo'`
     - `progressPercent >= 35` → `'atencao'`
     - senão → `activitiesTotal > 0 ? 'em_atraso' : 'no_prazo'`
   - `resolveEffectiveGoalType(goal: Pick<Goal, 'goalType' | 'progressSource' | 'direction' | 'targetPercent' | 'targetTaskCount' | 'targetActionId'>): GoalType`:
     1. Se `goal.goalType` for um dos 5 literais válidos (`'increase' | 'decrease' | 'task_indicator' | 'target_percent' | 'target_range'`), retorna `goal.goalType`.
     2. Se `goal.targetActionId != null || goal.targetTaskCount != null`, retorna `'task_indicator'`.
     3. Se `goal.targetPercent != null`, retorna `'target_percent'`.
     4. Se `goal.progressSource === 'activities'`, retorna `'task_indicator'` (compatibilidade total com legados onde `targetValue` é numérico arbitrário, ex.: `20` em `okrCascadeEngine.test.ts:40`).
     5. Se `goal.direction === 'lower_better'`, retorna `'decrease'`.
     6. Se `goal.direction === 'target_range'`, retorna `'target_range'`.
     7. Senão, retorna `'increase'`.
   - `isActivityDrivenGoal(goal: Goal, activitiesTotal = 0): boolean`:
     - `const effectiveType = resolveEffectiveGoalType(goal);`
     - `if (effectiveType === 'task_indicator') return true;`
     - `if (effectiveType === 'target_percent') return !(goal.progressSource === 'metric' && goal.indicatorId != null && activitiesTotal === 0);`
     - `return false;`
   - `computeKeyResultProgress(goal: Goal, allActions: ActionPlan[]): KeyResultCascadeSummary`:
     - Calcular sempre:
       - `activities = allActions.filter((a) => a.goalId === goal.id)`
       - `activitiesTotal = activities.length`
       - `activitiesDone = activities.filter((a) => a.status === 'done' || a.completionPercent >= 100).length`
       - `activitiesAvgPercent = activitiesTotal > 0 ? Math.round(activities.reduce((s, a) => s + computeActionEffectiveCompletion(a), 0) / activitiesTotal) : 0`
     - `effectiveType = resolveEffectiveGoalType(goal)`
     - Switch em `effectiveType`:
       - **`'task_indicator'`**:
         - Se `goal.targetActionId != null` e `const targetAction = activities.find((a) => a.id === goal.targetActionId)` existir:
           `progressPercent = computeActionEffectiveCompletion(targetAction)`
         - Else if `goal.targetTaskCount != null && goal.targetTaskCount > 0`:
           - Se `activitiesDone >= goal.targetTaskCount` → `progressPercent = 100`
           - Senão `totalEffective = activities.reduce((sum, a) => sum + computeActionEffectiveCompletion(a), 0)` e `progressPercent = Math.max(0, Math.min(100, Math.round(totalEffective / goal.targetTaskCount)))`
         - Else:
           `progressPercent = activitiesAvgPercent`
         - `status = deriveActivitiesGoalStatus(progressPercent, activitiesTotal)`
       - **`'target_percent'`**:
         - `const rawTarget = goal.targetPercent != null && goal.targetPercent > 0 ? goal.targetPercent : goal.targetValue > 0 ? goal.targetValue : 100;`
         - `const targetX = Math.max(1, Math.min(100, rawTarget));`
         - Se `goal.progressSource === 'metric' && goal.indicatorId != null && activitiesTotal === 0`:
           `metric = calculateGoalProgress({ initialValue: goal.initialValue, currentValue: goal.currentValue, targetValue: targetX, rangeMin: null, rangeMax: null, direction: 'higher_better' })`
           `progressPercent = Math.max(0, Math.min(100, Math.round(metric.percent)))`
           `status = metric.status`
         - Senão:
           `progressPercent = Math.max(0, Math.min(100, Math.round((activitiesAvgPercent / targetX) * 100)))`
           `status = deriveActivitiesGoalStatus(progressPercent, activitiesTotal)`
       - **`'increase'` / `'decrease'` / `'target_range'`**:
         - `const effectiveDirection: Goal['direction'] = effectiveType === 'decrease' ? 'lower_better' : effectiveType === 'target_range' ? 'target_range' : 'higher_better';`
         - Chama `calculateGoalProgress({ initialValue: goal.initialValue, currentValue: goal.currentValue, targetValue: goal.targetValue, rangeMin: goal.rangeMin, rangeMax: goal.rangeMax, direction: effectiveDirection })`
         - **Importante:** não converter `goal.currentValue === null` para `0`.
         - `progressPercent = Math.max(0, Math.min(100, Math.round(metric.percent)))`
         - `status = metric.status`
     - `linkedActionsSummary: GoalLinkedActionsSummary`:
       - Para metas guiadas por tarefas (`effectiveType === 'task_indicator'`, ou `effectiveType === 'target_percent'` fora do fallback `metric` com 0 tarefas): `{ total: activitiesTotal, done: activitiesDone, avgPercent: activitiesAvgPercent, progressPercent, status }`.
       - Para metas numéricas (`'increase'`, `'decrease'`, `'target_range'`, ou `'target_percent'` em modo `metric` com 0 tarefas): `{ total: activitiesTotal, done: activitiesDone, avgPercent: activitiesAvgPercent, progressPercent: activitiesAvgPercent, status: deriveActivitiesGoalStatus(activitiesAvgPercent, activitiesTotal) }`.
     - Retornar `{ goal, goalType: effectiveType, progressPercent, activitiesTotal, activitiesDone, activitiesAvgPercent, status, activities, linkedActionsSummary }`.
4. **Atualização compatível em `buildOkrCascadeFlowGraph` (`linha 337`)**:
   - Incluir `goalType: krSummary.goalType` e `progressSource: isActivityDrivenGoal(krSummary.goal, krSummary.activitiesTotal) ? 'activities' : 'metric'`.

### 4.4 Casos de teste a adicionar em `src/utils/okrCascadeEngine.test.ts` (F13)
Manter os 3 testes existentes intactos (garantindo retrocompatibilidade) e adicionar testes cobrindo:
1. **`resolveEffectiveGoalType`**:
   - Prioriza `goalType` explícito sobre `direction`/`progressSource`.
   - Fallback legado sem `goalType`: `progressSource: 'activities'` (inclusive com `targetValue: 20`) → `'task_indicator'`; `progressSource: 'activities'` + `targetPercent: 80` → `'target_percent'`; `direction: 'lower_better'` → `'decrease'`; `direction: 'target_range'` → `'target_range'`; default → `'increase'`.
2. **Tipo `'increase'` (adição)**:
   - Progresso linear (`initial: 100, current: 150, target: 200` → `50%`, `'atencao'`).
   - Meta atingida (`current >= target` → `100%`, `'atingida'`).
   - `currentValue = null` → `0%`, `'atencao'`.
   - Presença de tarefas vinculadas calcula `activitiesTotal`, `activitiesDone`, `activitiesAvgPercent` e `linkedActionsSummary` **sem alterar** `progressPercent` nem `status` do indicador numérico.
3. **Tipo `'decrease'` (redução)**:
   - Redução com `initial > target` (`initial: 50, current: 30, target: 10` → `50%`, `'atencao'`; `current: 10` → `100%`, `'atingida'`).
   - **Caso crítico D1 (`currentValue = null` em `decrease`)**: `initial: 50, current: null, target: 10` → **DEVE retornar `0%` e `'atencao'`** (nunca `100%` como aconteceria se assumisse `0`).
   - `targetValue = 0` (`initial: 20, current: 10, target: 0` → `50%`; `current: 0` → `100%`).
   - Tarefas vinculadas populam `activitiesTotal`/`activitiesDone`/`activitiesAvgPercent` sem alterar `progressPercent` numérico.
4. **Tipo `'target_range'` (faixa ideal)**:
   - Dentro da faixa (`rangeMin: 25, rangeMax: 40, current: 32` → `100%`, `'atingida'`), fora da faixa (`current: 15` → `< 100%`), `currentValue = null` → `0%`, `'atencao'`.
5. **Tipo `'task_indicator'` (indicador de tarefa específico)**:
   - Sem `targetActionId` e sem `targetTaskCount` (média das atividades): `0` tarefas → `0%` e `'no_prazo'`; tarefas parciais → `activitiesAvgPercent`; todas `'done'` (inclusive `status: 'done'` com `completionPercent: 30`) → `100%` e `'atingida'`.
   - Com `targetActionId`: acompanha apenas a tarefa alvo dentro de `goalActions` (ex.: tarefa alvo `60%` enquanto outra tarefa está `100%` → KR = `60%`, `'atencao'`; tarefa alvo `'done'` → `100%`, `'atingida'`); se `targetActionId` inexistente, faz fallback para `targetTaskCount` / `activitiesAvgPercent`.
   - Com `targetTaskCount` (`> 0`): ex. `targetTaskCount: 4`, 1 `done` (`100`) + 1 `in_progress` (`60`) → `round(160 / 4) = 40%`, `'atencao'`; quando `activitiesDone >= targetTaskCount` (ex.: 4 concluídas de 5 vinculadas) → `100%`, `'atingida'`; com `0` tarefas → `0%`, `'no_prazo'`.
6. **Tipo `'target_percent'` (porcentagem específica X%)**:
   - `targetPercent` customizado (`targetPercent: 80`): `activitiesAvgPercent = 40` → `round((40 / 80) * 100) = 50%` (`'atencao'`); `activitiesAvgPercent = 80` → `100%` (`'atingida'`); `activitiesAvgPercent = 100` → clamp `100%`.
   - Fallback para `targetValue` quando `targetPercent` é `null` (`targetValue: 50`, `activitiesAvgPercent: 35` → `70%`, `'no_prazo'`).
   - `targetValue <= 0` (`targetValue: 0` e `targetValue: -10`, `targetPercent: null`) → fallback seguro para `100%` (sem divisão por zero / `NaN`, `activitiesAvgPercent: 50` → `50%`).
   - Zero tarefas vinculadas (`activitiesTotal: 0`) → `0%`, `'no_prazo'`.
   - Modo métrica com indicador vinculado (`progressSource: 'metric'`, `indicatorId: 5`, `activitiesTotal: 0`, `currentValue: 40`, `targetPercent: 80`) → `50%`.
7. **`computeObjectiveProgress` com cenários mistos e ações órfãs**:
   - Objetivo misturando KRs `increase`, `decrease`, `task_indicator` e `target_percent`.
   - Objetivo sem KRs mas com `orphanActions` diretas (`status` atualizado para `'em_andamento'`/`'concluido'`/`'em_risco'`).
   - Objetivo com KRs sem ações (`0%` → `'nao_iniciado'`) ou com algum KR `'em_atraso'` → `'em_risco'`.
8. **`package.json` `"test"` (F13)**: incluir `src/utils/engines.test.ts`, `src/utils/gamificationEngine.test.ts` e `server/okrCascadeService.test.ts` mantendo os 12 arquivos atuais.

---

## 5. Verification Method

1. **Verificação estática e build (após edição pelo Worker)**:
   - `npm run lint` (`tsc --noEmit`) → deve retornar exit code `0` (confirma retrocompatibilidade total com `src/modules/**`, `src/components/**`, `src/utils/clientPortalEngine.ts`, `server/**`).
   - `npm run build` (`vite build`) → deve retornar exit code `0`.
2. **Execução da suíte unitária**:
   - `./node_modules/.bin/tsx --test src/utils/okrCascadeEngine.test.ts` → 100% dos testes novos e os 3 legados passando.
   - `npm test` → 100% dos testes da suíte passando sem falhas.
3. **Arquivos a inspecionar**:
   - `src/types.ts` (presença de `GoalType`, `GoalStatus`, `GoalLinkedActionsSummary`, opcionais em `Goal`).
   - `src/utils/okrCascadeEngine.ts` (`resolveEffectiveGoalType`, `computeKeyResultProgress`, `buildOkrCascadeFlowGraph`).
   - `src/utils/okrCascadeEngine.test.ts` (cobertura de todos os cenários listados em § 4.4).
4. **Condições de invalidação**:
   - Se qualquer campo adicionado em `Goal` for obrigatório (quebrando literais em `engines.test.ts`, `clientPortalEngine.test.ts`, `phase3Routes.ts` ou `clientPortalRoutes.ts`).
   - Se `resolveEffectiveGoalType` dividir `activitiesAvgPercent` por `targetValue` em registros legados sem `goalType` e sem `targetPercent` (quebrando `okrCascadeEngine.test.ts:90-102`).
   - Se `computeKeyResultProgress` converter `currentValue === null` em `0` para `'decrease'` ou sobrescrever `progressPercent` de metas `'increase'`/`'decrease'`/`'target_range'` com `activitiesAvgPercent`.
