# Handoff Report — Explorer 1 (Investigação Causa Raiz F6.2B — M1 Iteração 2)

**Tipo:** Hard Handoff  
**Data:** 2026-12-04T00:22:00Z  
**Agente:** `teamwork_explorer_m1_r2_1`  
**Parent:** `2384870c-1b14-4087-bb48-f58dd820b630`  
**Resumo Executivo:** `strategic_objectives.progress_percent` é exclusivamente derivado da cascata OKR (nenhum schema de API, seed ou componente de UI define ou espera `progressPercent > 0` manual sem KRs/ações órfãs). O bug **F6.2B** ocorre porque `computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:272-290`) ecoa `objective.progressPercent` e `objective.status` quando `keyResults.length === 0 && orphanActions.length === 0`, e `recomputeOkrCascadeForCompany` (`server/okrCascadeService.ts:170-173`) descarta `summary.status` em favor de `obj.status`. A correção exata consiste em retornar sempre `progressPercent = 0` no ramo sem filhos em `computeObjectiveProgress`, reverter `status` para `'nao_iniciado'` quando `objective.status === 'concluido' || Number(objective.progressPercent ?? 0) > 0` (preservando status manual de objetivos novos com `0%` e sem filhos), e simplificar `nextStatus = summary.status` em `server/okrCascadeService.ts`.

---

## 1. Observation

### 1.1 Motor de Cascata (`src/utils/okrCascadeEngine.ts`)
- **`computeObjectiveProgress` (`src/utils/okrCascadeEngine.ts:251-299`)**:
  - Linhas `262-274`:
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
    ```
  - Linhas `276-290`:
    ```ts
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
- **`buildOkrCascadeFlowGraph` (`src/utils/okrCascadeEngine.ts:337-561`)**:
  - Linha `381`: `const objSummaries = perspObjs.map((o) => computeObjectiveProgress(o, goals, actions));`
  - Linhas `382-384`: calcula `perspAvg` como média de `objSummaries[i].progressPercent`.
  - Linhas `507-521`: exibe `progressPercent: objSummary.progressPercent` e `statusLabel` / `statusTone` derivados de `objSummary.status`.

### 1.2 Serviço de Recálculo Backend (`server/okrCascadeService.ts`)
- **Linhas `144-184`** (`recomputeOkrCascadeForCompany`):
  - Linha `161`: preenche `obj.progressPercent = Number(row.progress_percent ?? 0)`.
  - Linhas `168-183`:
    ```ts
    const summary = computeObjectiveProgress(obj, goals, actions);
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

### 1.3 Origem e Uso de `progress_percent` e `status` em `strategic_objectives`
- **Banco (`server/db.ts:88-108, 582`)**:
  - `status TEXT NOT NULL DEFAULT 'em_andamento'`
  - `await ensureTableColumn('strategic_objectives', 'progress_percent', 'REAL NOT NULL DEFAULT 0');`
- **API (`server/routes.ts`)**:
  - `mapObjectiveRow` (`3580-3603`): expõe `progressPercent: Number(r.progress_percent ?? 0)` e `status: r.status || 'em_andamento'`.
  - `objectiveSchema` (`3703-3742`): aceita `status` (`default('em_andamento')`), mas **não possui campo `progressPercent`**.
  - Nenhum `INSERT`/`UPDATE` em `strategic_objectives` fora de `okrCascadeService.ts` escreve `progress_percent` (`routes.ts:3010, 3035, 3485, 3757, 3942, 5466`; `seed.ts:193, 1393`).
  - `PUT /goals/:id` (`routes.ts:4534-4541, 4567`), `DELETE /goals/:id` (`4696`), `PUT /action-plans/:id` (`5047`), `DELETE /action-plans/:id` (`5079`) e `POST/PUT/DELETE /bsc/objectives` (`3901, 3970, 4003`) disparam `recomputeOkrCascadeForCompany(companyId)`.

### 1.4 Consumidores de UI e Testes Existentes
| Arquivo / Local | O que consome / testa | Espera `progressPercent > 0` sem KRs/ações? | Observação |
|---|---|---|---|
| `src/modules/BscModule.tsx:329-333, 556, 565, 745` | `getObjectiveProgress(obj.id)` usa `computeObjectiveProgress(obj, goals, actions).progressPercent`; tabela/card exibem `obj.status` da API e progresso calculado. | **Não.** Modal (`772-914`) não tem campo `progressPercent`, apenas `<SearchableSelect label="Status">` (`846-857`, default `'em_andamento'` em `EMPTY_OBJ:51`). | Se um objetivo novo sem KRs for criado/editado com `status: 'em_andamento'`, o `status` manual deve ser respeitado enquanto `progress_percent === 0`. |
| `src/components/OkrCascadeMindMap.tsx:132-141` | `buildOkrCascadeFlowGraph({ objectives, goals, actions, collapsedIds })` | **Não.** Lê `objSummary.progressPercent` e `objSummary.status` computados por `computeObjectiveProgress`. | Se `obj` vier da API ainda com `progressPercent: 100` obsoleto antes de recarregar ou via estado local, a correção em `computeObjectiveProgress` corrige o nó e a perspectiva na hora. |
| `src/modules/ReportsModule.tsx:304-314, 777-803, 1036-1051` | Usa apenas `perspective`, `name`, `ownerName`, `priority`, `status`, `dueDate`. | **Não.** Não lê `progressPercent` de objetivos. | Sem impacto. |
| `src/modules/GoalsModule.tsx`, `ActionPlansModule.tsx`, `IndicatorsModule.tsx`, `MindMapModule.tsx` | Listam `objectives` para vínculo/dropdown e exibição de nome/perspectiva. | **Não.** | Sem impacto. |
| `src/utils/okrCascadeEngine.test.ts:1-566` | Testa `computeKeyResultProgress`, `computeObjectiveProgress` (linhas `106-125, 490-555`) e `buildOkrCascadeFlowGraph`. | **Não.** Nenhum teste verifica `computeObjectiveProgress(obj, [], [])` preservando `progressPercent > 0`. | Precisa ganhar testes específicos para objetivo sem KRs/ações órfãs (com progresso prévio > 0 e sem progresso prévio). |
| `server/okrCascadeService.test.ts:1-571` | Testa F1, F3 (D1/D2/D3), F4, F5 (D4) e F6 (D8). | **Não.** F6 (`445-571`) moveu `goal` de `objA` para `objB` antes de ter apenas 1 meta em `objA` — ops: na verdade moveu `goal` de `objA` (50%) para `objB`, mas nunca assertou `objA.progressPercent === 0` após o movimento! | Precisa ganhar o caso F6.2B completo (mover única meta 100% de `obj1` para `obj2` e perda da última ação órfã). |

---

## 2. Logic Chain

1. **Derivação exclusiva de `progress_percent`**: `strategic_objectives.progress_percent` não aparece em `objectiveSchema` (`routes.ts:3703-3742`), nem em nenhum `INSERT`/`UPDATE` manual (`routes.ts`, `seed.ts`), nem na UI (`BscModule.tsx`). Portanto, `progress_percent` é 100% derivado da cascata OKR.
2. **Por que F6.2B falha hoje**:
   - Quando `obj1` possui uma única meta `G1` em `100%` (ou uma única ação órfã em `100%`), `recomputeOkrCascadeForCompany` persiste `progress_percent = 100` e `status = 'concluido'` no banco.
   - Ao mover `G1` para `obj2` (`PUT /goals/:id`), desvincular (`{ objectiveId: null }`) ou arquivar (`DELETE /goals/:id`), ou ao desvincular/excluir a última ação órfã, `obj1` passa a ter `keyResults.length === 0 && orphanActions.length === 0`.
   - `computeObjectiveProgress` entra no `else` (`okrCascadeEngine.ts:272-274`), lê `objective.progressPercent` (`100` vindo do banco) e devolve `100`, além de manter `status = 'concluido'` (`276-290`).
   - Adicionalmente, `server/okrCascadeService.ts:170-173` ignora `summary.status` quando `keyResults.length === 0 && orphanActions.length === 0` e força `obj.status`.
3. **Nuance crítica em `status` (para evitar regressão em objetivos novos sem KRs)**:
   - Tanto `BscModule.tsx:51, 846-857` quanto `objectiveSchema` (`routes.ts:3714`) permitem criar/editar um objetivo sem KRs com `status` inicial `'em_andamento'` (default), `'nao_iniciado'` ou `'em_risco'`, e tanto `POST /bsc/objectives` (`routes.ts:3901`) quanto `PUT /bsc/objectives/:id` (`routes.ts:3970`) chamam `recomputeOkrCascadeForCompany(companyId)`.
   - Se `computeObjectiveProgress` forçasse `status = 'nao_iniciado'` *incondicionalmente* quando `keyResults.length === 0 && orphanActions.length === 0`, qualquer objetivo criado/editado sem KRs com `status = 'em_andamento'` seria silenciosamente sobrescrito para `'nao_iniciado'` logo após o `POST`/`PUT`.
   - Em contrapartida, todo objetivo que ganhou progresso via cascata (`1..100%`, inclusive `'concluido'` com `100%`, `'em_andamento'` com `40..99%`, `'em_risco'` com `1..39%`) tem `Number(objective.progressPercent ?? 0) > 0` (e/ou `objective.status === 'concluido'`).
   - Logo, ao perder seu último KR ou última ação órfã, a condição `objective.status === 'concluido' || Number(objective.progressPercent ?? 0) > 0` identifica exatamente os objetivos cujo `status` era fruto de progresso/conclusão anterior e os redefine para `'nao_iniciado'`, ao mesmo tempo em que preserva `status` manual de objetivos recém-criados ainda com `0%`.

---

## 3. Caveats

- Investigação estritamente read-only: nenhuma edição ou execução de testes foi feita por este agente.
- A análise assume que um usuário não cria manualmente um objetivo **sem KRs nem ações** (`0%`) esperando mantê-lo como `'concluido'` — com `0%` e sem entregas vinculadas, reverter `'concluido'` para `'nao_iniciado'` é coerente com o domínio OKR/BSC.

---

## 4. Conclusion

Recomenda-se aplicar **exatamente** as alterações abaixo (todas dentro do escopo M1 definido em `SCOPE.md`):

### 4.1 `src/utils/okrCascadeEngine.ts` (linhas `262-290`, dentro de `computeObjectiveProgress`)
**Substituir:**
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

**Por:**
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
  } else if (
    objective.status === 'concluido' ||
    Number(objective.progressPercent ?? 0) > 0
  ) {
    status = 'nao_iniciado';
  }
```

### 4.2 `server/okrCascadeService.ts` (linhas `168-174`, dentro de `recomputeOkrCascadeForCompany`)
**Substituir:**
```ts
    const summary = computeObjectiveProgress(obj, goals, actions);
    const nextPercent = summary.progressPercent;
    const nextStatus =
      summary.keyResults.length > 0 || summary.orphanActions.length > 0
        ? summary.status
        : obj.status;
```

**Por:**
```ts
    const summary = computeObjectiveProgress(obj, goals, actions);
    const nextPercent = summary.progressPercent;
    const nextStatus = summary.status;
```

### 4.3 Novos Testes Automatizados (F13)
1. **`src/utils/okrCascadeEngine.test.ts`**:
   - Cobrir `computeObjectiveProgress` com `[]` KRs e `[]` ações:
     - `objective` com `{ progressPercent: 100, status: 'concluido' }` → `{ progressPercent: 0, status: 'nao_iniciado' }`.
     - `objective` com `{ progressPercent: 25, status: 'em_risco' }` → `{ progressPercent: 0, status: 'nao_iniciado' }`.
     - `objective` recém-criado `{ progressPercent: 0, status: 'em_andamento' }` → `{ progressPercent: 0, status: 'em_andamento' }`.
   - Cobrir `buildOkrCascadeFlowGraph` garantindo que nó `obj-<id>` sem KRs nem ações órfãs exiba `progressPercent: 0` e `'Não iniciado'` mesmo se o objeto de entrada trouxer `progressPercent: 100, status: 'concluido'`.
2. **`server/okrCascadeService.test.ts`**:
   - Adicionar cenário **F6.2B**: criar `obj1` e `obj2`; criar única meta `G1` (`100%`) vinculada a `obj1` (`obj1.progressPercent === 100`, `obj1.status === 'concluido'`); executar `PUT /goals/${G1.id}` `{ objectiveId: obj2.id }`; validar via `GET /bsc` que `obj1.progressPercent === 0` e `obj1.status === 'nao_iniciado'`, enquanto `obj2.progressPercent === 100` e `obj2.status === 'concluido'`.
   - Validar também remoção da única ação órfã (`DELETE /action-plans/:id`) de um objetivo sem KRs que estava em `100%` (`'concluido'`) → retorna para `0%` (`'nao_iniciado'`).

---

## 5. Verification Method

Após a implementação em M1 Iteração 2:
1. Inspecionar `src/utils/okrCascadeEngine.ts:251-299` e `server/okrCascadeService.ts:168-184` confirmando as alterações exatas acima.
2. Executar na raiz do projeto:
   - `npm run lint` (`tsc --noEmit`) — deve passar com saída 0.
   - `npm test` — todos os 15 arquivos de teste (incluindo `src/utils/okrCascadeEngine.test.ts` e `server/okrCascadeService.test.ts` com os novos casos F6.2B) devem passar 100%.
   - `npm run build` (`vite build`) — deve completar sem erros.
3. Critério de invalidação: se um objetivo sem KRs nem ações órfãs criado com `status: 'em_andamento'` tiver seu status alterado indevidamente após `POST /bsc/objectives`, ou se `obj1` mantiver `progressPercent > 0` ou `status === 'concluido'` após perder sua única meta ou única ação órfã, a correção está incompleta.
