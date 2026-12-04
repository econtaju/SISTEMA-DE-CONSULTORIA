# Handoff Report — Explorer 2 (`teamwork_explorer_m2_r2_2`) — M2 Iteração 2

**Tipo:** Hard Handoff (Investigação Somente Leitura Concluída)  
**Data:** 2026-12-04T01:50:00Z  
**Agente:** `teamwork_explorer_m2_r2_2`  
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Escopo:** Análise e especificação exata da correção de `src/components/OkrCascadeMindMap.tsx` (R2-F1 / R1-F4) e estratégia de extração/teste de helper puro, sem modificar `src/utils/okrCascadeEngine.ts`.

---

## Resumo Executivo

1. **Causa raiz de R2-F1 / R1-F4**: Em `src/components/OkrCascadeMindMap.tsx:234-240`, o Passo 1 filtra ações diretas usando `!objGoals.some((g) => g.id === a.goalId)` (em vez de checar contra todas as metas existentes `goals`), e o Passo 2 (`:356`, `:396`, `:448`) insere nós em `postNodes` sem verificar unicidade de `id`. Isso causa colisão de `act-${act.id}` no Cenário A, deslocamento fantasma de `112px` + aresta cruzada espúria no Cenário B e mudança indevida de pai sob `perspectiveFilter` / colapso no Cenário E.
2. **Helper puro sob `tsx --test`**: Exportar um helper puro diretamente de `src/components/OkrCascadeMindMap.tsx` **quebra** `tsx --test` com `ERR_UNKNOWN_FILE_EXTENSION` porque o arquivo importa `@xyflow/react/dist/style.css` (linha 12), avaliado estaticamente antes de qualquer código em ESM. Para testar via `tsx --test` com coesão de domínio, o helper deve ficar em um módulo `.ts` puro dedicado (ex.: `src/utils/okrCascadeMindMapGraph.ts`, fora de `navigation.ts`); caso o escopo de M2 não deva criar novos arquivos nem alterar `package.json`, manter o helper puro interno e bem encapsulado em `OkrCascadeMindMap.tsx`.

---

## 1. Observation

### 1.1 Pontos exatos observados em `src/components/OkrCascadeMindMap.tsx`
- **Import CSS incompatível com Node/tsx ESM** (`src/components/OkrCascadeMindMap.tsx:12`):
  ```ts
  import '@xyflow/react/dist/style.css';
  ```
  Teste executado diretamente na raiz do projeto:
  ```bash
  npx tsx -e "import('./src/components/OkrCascadeMindMap.tsx').then(() => console.log('OK')).catch((e) => console.error(e.code, e.message))"
  ```
  Resultado observado:
  ```text
  ERR_UNKNOWN_FILE_EXTENSION Unknown file extension ".css" for /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/node_modules/@xyflow/react/dist/style.css
  ```
- **Filtro de objetivos (`src/components/OkrCascadeMindMap.tsx:186-203`)**:
  - Linha 188: `if (perspectiveFilter !== 'all' && o.perspective !== perspectiveFilter) return false;`
  - Linhas 193-195:
    ```ts
    const childActions = actions.filter(
      (a) => a.objectiveId === o.id || childGoals.some((g) => g.id === a.goalId)
    );
    ```
    Se `a.objectiveId === 1` e `a.goalId === 10` (onde Meta `10` é órfã ou pertence a `obj-2`), `obj-1` entra em `filteredObjectives` quando `responsibleFilter` casa com `a`, mesmo que `a` pertença a Meta `10` e não seja exibida sob `obj-1`.
- **Grafo base (`src/components/OkrCascadeMindMap.tsx:206-211` e `src/utils/okrCascadeEngine.ts:342-566`)**:
  - `buildOkrCascadeFlowGraph` recebe `{ objectives: filteredObjectives, goals, actions, collapsedIds }`.
  - Passar `goals` e `actions` completos (não filtrados por `responsibleFilter`) preserva o cálculo real do `progressPercent` de objetivos e KRs (`computeObjectiveProgress` e `computeKeyResultProgress`).
  - `buildOkrCascadeFlowGraph` nunca renderiza `orphanActions`; renderiza apenas `persp-*`, `obj-*`, `kr-*` (quando `g.objectiveId === o.id`) e `act-*` (quando `a.goalId === kr.goal.id`).
- **Passo 1 — Ações diretas (`src/components/OkrCascadeMindMap.tsx:225-307`)**:
  - Linhas 234-240:
    ```ts
    const objGoals = goals.filter((g) => g.objectiveId === obj.id);
    const orphanActions = actions.filter(
      (a) =>
        a.objectiveId === obj.id &&
        (!a.goalId || !objGoals.some((g) => g.id === a.goalId)) &&
        matchesResponsible(a.responsibleId, a.who)
    );
    ```
  - Linhas 252-272: calcula `shift` usando `orphanActions.length` **antes** de verificar se `actNodeId` já existe em `postNodes`.
  - Linha 278: `if (!postNodes.some((n) => n.id === actNodeId))` evita inserir o nó duplicado, mas linhas 299-305 executam `postEdges.push({ id: \`e-obj-${obj.id}-${actNodeId}\`, ... })` **incondicionalmente**.
- **Passo 2 — Metas independentes (`src/components/OkrCascadeMindMap.tsx:310-462`)**:
  - Linha 310: só executa quando `perspectiveFilter === 'all'`.
  - Linhas 356, 396 e 448: `postNodes.push(...)` para `act-${act.id}`, `kr-${krSummary.goal.id}` e `'group-orphan-goals'` **sem nenhuma checagem** de duplicidade de `node.id` (e sem checagem de duplicidade de `edge.id` nas linhas 373 e 432).
  - Linha 356: em `visibleActivities`, se uma atividade fosse pulada por já existir em `postNodes`, o `cursorY` e `krMidY` (linhas 380-389) não contabilizariam `renderedActivitiesCount === 0`.

### 1.2 Scripts de teste e ownership em `PROJECT.md` e `package.json`
- `package.json:5`: `"type": "module"`.
- `package.json:13`: `"test"` executa `tsx --test` com lista explícita de arquivos (incluindo `src/utils/navigation.test.ts`).
- `PROJECT.md:124-128`: Write ownership de M2 cobre `src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`. `src/utils/okrCascadeEngine.ts` pertence a M1 e está bloqueado em M2.

---

## 2. Logic Chain

### 2.1 Matriz de Comportamento dos Cenários A–E (Atual vs Corrigido)

Definindo `const allGoalIds = new Set(goals.map((g) => g.id))` e classificando ação direta de objetivo no grafo como:
`a.objectiveId === obj.id && (a.goalId == null || !allGoalIds.has(a.goalId))`
junto com conjuntos globais `seenNodeIds = new Set<string>()` e `seenEdgeIds = new Set<string>()`:

| Cenário | Estado dos dados | Comportamento atual (com bug) | Comportamento após correção |
|---|---|---|---|
| **A** | `act-50`: `objectiveId=1, goalId=10`; `goal-10`: `objectiveId=null` (órfã) | Passo 1 insere `act-50` em `x=690` sob `obj-1` e Passo 2 insere **outro** `act-50` em `x=1040` sob `kr-10` → **ID duplicado** (`act-50`) e duas arestas para o mesmo ID. | `allGoalIds.has(10) === true` → Passo 1 ignora `act-50` (sem shift e sem aresta espúria). Passo 2 insere `act-50` uma única vez sob `kr-10` (ou se `perspectiveFilter !== 'all'`, não exibe `kr-10` nem promove `act-50` artificialmente para `obj-1`). |
| **B** | `act-50`: `objectiveId=1, goalId=10`; `goal-10`: `objectiveId=2` | `baseGraph` insere `act-50` sob `obj-2 -> kr-10`. Passo 1 ainda inclui `act-50` em `orphanActions` de `obj-1`, desloca nós abaixo em **`112px` fantasma**, pula push do nó, e cria aresta cruzada espúria `e-obj-1-act-50`. | `allGoalIds.has(10) === true` → Passo 1 ignora `act-50` completamente. **Zero shift fantasma**, **zero aresta cruzada**, e `act-50` permanece apenas sob `obj-2 -> kr-10` (inclusive se `obj-2` ou `kr-10` estiver recolhido). |
| **C** | `act-50`: `objectiveId=1, goalId=999` (meta inexistente/arquivada) | Inserido no Passo 1 sob `obj-1` em `x=690` (`COL_X.key_result`). | `allGoalIds.has(999) === false` → Passo 1 inclui `act-50` como ação direta de `obj-1` (desde que `!seenNodeIds.has('act-50')` e `matchesResponsible`), posicionado em `x=690` sem colisão. |
| **D** | `act-50`: `objectiveId=1, goalId=null` (ação direta legítima) | Inserido no Passo 1 sob `obj-1` em `x=690`. | `a.goalId == null` → Passo 1 inclui `act-50` como ação direta de `obj-1`, com shift correto para `objChildNodes.length === 0` ou `> 0`. |
| **E** | `perspectiveFilter` específico (`!= 'all'`) e/ou `responsibleFilter` ativo | Se `perspectiveFilter` ocultar `obj-2` (Cenário B) ou ocultar `group-orphan-goals` (Cenário A), Passo 1 pode tentar "sequestrar" `act-50` para `obj-1` caso ainda não esteja em `postNodes`. Com `responsibleFilter`, `obj-1` aparece falsamente por causa de `act-50` (`goalId=10`). | Classificação por `allGoalIds` é **invariante** a `perspectiveFilter`, `collapsedIds` e `responsibleFilter`: `act-50` nunca muda de pai ao filtrar/recolher. Refinando `filteredObjectives` (`childActions`) com a mesma regra (`a.goalId == null || !allGoalIds.has(a.goalId)`), `obj-1` também não é puxado falsamente por ações vinculadas a metas de terceiros/órfãs. |

### 2.2 Por que `seenNodeIds` e `seenEdgeIds` são necessários em conjunto com `allGoalIds`
1. `allGoalIds` corrige a **semântica** do domínio no grafo (uma ação com `goalId` apontando para uma meta ativa em `goals` nunca é ação direta sem meta de outro objetivo).
2. `seenNodeIds` e `seenEdgeIds` garantem a **invariante estrutural** do ReactFlow (`nodes.map(n => n.id)` e `edges.map(e => e.id)` estritamente únicos) mesmo diante de entradas anômalas (ex.: arrays com IDs repetidos em `actions`/`goals`).
3. Filtrar `!seenNodeIds.has(actNodeId)` e deduplicar `seenDirectIds` **antes** do cálculo de `shift` no Passo 1 garante que `directActions.length` seja sempre exatamente igual à quantidade de nós efetivamente inseridos — eliminando qualquer possibilidade de vão vertical de `112px`.
4. No Passo 2, checar `seenNodeIds.has(krNodeId)`, `seenNodeIds.has(actNodeId)` (com contador `renderedActivitiesCount` para controlar `cursorY += ROW_HEIGHT` e `krMidY`) e `seenNodeIds.has(groupNodeId)` garante zero colisões e layout consistente.

### 2.3 Código Exato Proposto (Drop-in)

Substituir o bloco de `filteredObjectives` e `nodes`/`edges` (`src/components/OkrCascadeMindMap.tsx:167-475`) pela função pura abaixo (definida no próprio `OkrCascadeMindMap.tsx` ou extraída para `src/utils/okrCascadeMindMapGraph.ts`):

```ts
export type ExtendedOkrCascadeNodeData = OkrCascadeNodeData & {
  isDirectObjectiveAction?: boolean;
  isOrphanGroup?: boolean;
};

export interface OkrCascadeFlowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: ExtendedOkrCascadeNodeData;
}

export interface OkrCascadeFlowEdge {
  id: string;
  source: string;
  target: string;
  animated?: boolean;
  style?: Record<string, string | number>;
}

export function createResponsibleMatcher(
  responsibleFilter: string,
  responsibles: CompanyResponsible[]
): (responsibleId: number | null | undefined, fallbackName: string | undefined) => boolean {
  const selectedResp = responsibleFilter
    ? responsibles.find((r) => String(r.id) === responsibleFilter)
    : undefined;
  return (responsibleId, fallbackName) => {
    if (!responsibleFilter) return true;
    if (String(responsibleId || '') === responsibleFilter) return true;
    if ((fallbackName || '') === responsibleFilter) return true;
    if (
      selectedResp &&
      fallbackName &&
      fallbackName.trim().toLowerCase() === selectedResp.name.trim().toLowerCase()
    ) {
      return true;
    }
    return false;
  };
}

export function filterObjectivesForMindMap(params: {
  objectives: StrategicObjective[];
  goals: Goal[];
  actions: ActionPlan[];
  perspectiveFilter: 'all' | BscPerspectiveKey;
  responsibleFilter: string;
  matchesResponsible: (
    responsibleId: number | null | undefined,
    fallbackName: string | undefined
  ) => boolean;
}): StrategicObjective[] {
  const {
    objectives,
    goals,
    actions,
    perspectiveFilter,
    responsibleFilter,
    matchesResponsible,
  } = params;
  const allGoalIds = new Set(goals.map((g) => g.id));

  return objectives.filter((o) => {
    if (perspectiveFilter !== 'all' && o.perspective !== perspectiveFilter) return false;
    if (responsibleFilter) {
      const matchObj = matchesResponsible(o.responsibleId, o.ownerName);
      const childGoals = goals.filter((g) => g.objectiveId === o.id);
      const matchGoal = childGoals.some((g) =>
        matchesResponsible(g.responsibleId, g.ownerName)
      );
      const childActions = actions.filter(
        (a) =>
          (a.objectiveId === o.id && (a.goalId == null || !allGoalIds.has(a.goalId))) ||
          childGoals.some((g) => g.id === a.goalId)
      );
      const matchAction = childActions.some((a) =>
        matchesResponsible(a.responsibleId, a.who)
      );
      if (!matchObj && !matchGoal && !matchAction) return false;
    }
    return true;
  });
}

export function buildOkrCascadeMindMapGraph(params: {
  objectives: StrategicObjective[];
  goals: Goal[];
  actions: ActionPlan[];
  responsibles: CompanyResponsible[];
  collapsedIds: Set<string>;
  perspectiveFilter: 'all' | BscPerspectiveKey;
  responsibleFilter: string;
}): { nodes: OkrCascadeFlowNode[]; edges: OkrCascadeFlowEdge[] } {
  const {
    objectives,
    goals,
    actions,
    responsibles,
    collapsedIds,
    perspectiveFilter,
    responsibleFilter,
  } = params;

  const matchesResponsible = createResponsibleMatcher(responsibleFilter, responsibles);
  const filteredObjectives = filterObjectivesForMindMap({
    objectives,
    goals,
    actions,
    perspectiveFilter,
    responsibleFilter,
    matchesResponsible,
  });

  const baseGraph = buildOkrCascadeFlowGraph({
    objectives: filteredObjectives,
    goals,
    actions,
    collapsedIds,
  });

  const seenNodeIds = new Set<string>();
  const postNodes: OkrCascadeFlowNode[] = [];
  for (const n of baseGraph.nodes) {
    if (seenNodeIds.has(n.id)) continue;
    seenNodeIds.add(n.id);
    postNodes.push({
      ...n,
      data: { ...n.data },
    });
  }

  const seenEdgeIds = new Set<string>();
  const postEdges: OkrCascadeFlowEdge[] = [];
  for (const e of baseGraph.edges) {
    if (seenEdgeIds.has(e.id)) continue;
    seenEdgeIds.add(e.id);
    postEdges.push({ ...e });
  }

  const allGoalIds = new Set(goals.map((g) => g.id));

  // Step 1: Insert direct objective actions without vertical collision or duplicate IDs
  for (const obj of filteredObjectives) {
    const perspKey = obj.perspective || 'processos';
    const perspNodeId = `persp-${perspKey}`;
    const objNodeId = `obj-${obj.id}`;
    if (collapsedIds.has(perspNodeId) || collapsedIds.has(objNodeId)) continue;

    const objNode = postNodes.find((n) => n.id === objNodeId);
    if (!objNode) continue;

    const seenDirectIds = new Set<string>();
    const directActions = actions.filter((a) => {
      if (a.objectiveId !== obj.id) return false;
      if (a.goalId != null && allGoalIds.has(a.goalId)) return false;
      if (!matchesResponsible(a.responsibleId, a.who)) return false;
      const actNodeId = `act-${a.id}`;
      if (seenNodeIds.has(actNodeId) || seenDirectIds.has(actNodeId)) return false;
      seenDirectIds.add(actNodeId);
      return true;
    });
    if (directActions.length === 0) continue;

    const objChildNodes = postNodes.filter(
      (n) =>
        n.data.parentObjectiveId === obj.id &&
        (n.data.level === 'key_result' || n.data.level === 'activity')
    );

    let insertStartY: number;
    if (objChildNodes.length === 0) {
      insertStartY = objNode.position.y;
      const shift = (directActions.length - 1) * ROW_HEIGHT;
      if (shift > 0) {
        for (const n of postNodes) {
          if (n.position.y > objNode.position.y) {
            n.position.y += shift;
          }
        }
      }
    } else {
      const maxChildY = Math.max(
        objNode.position.y,
        ...objChildNodes.map((n) => n.position.y)
      );
      const shift = directActions.length * ROW_HEIGHT;
      for (const n of postNodes) {
        if (n.position.y > maxChildY) {
          n.position.y += shift;
        }
      }
      insertStartY = maxChildY + ROW_HEIGHT;
    }

    directActions.forEach((act, idx) => {
      const actNodeId = `act-${act.id}`;
      if (seenNodeIds.has(actNodeId)) return;
      seenNodeIds.add(actNodeId);

      const pct = computeActionEffectiveCompletion(act);
      const resp = resolveResponsibleDisplay(act.responsibleId, act.who, responsibles);
      postNodes.push({
        id: actNodeId,
        type: 'okrNode',
        position: { x: COL_X.key_result, y: insertStartY + idx * ROW_HEIGHT },
        data: {
          level: 'activity',
          label: act.title,
          perspective: obj.perspective,
          progressPercent: pct,
          statusLabel: ACTION_STATUS_LABEL[act.status] || 'A fazer',
          statusTone: getActionTone(act, pct),
          ownerName: resp.name,
          dueDate: act.dueDate || act.whenDate || '',
          entityId: act.id,
          parentObjectiveId: obj.id,
          parentGoalId: null,
          isDirectObjectiveAction: true,
        },
      });

      const edgeId = `e-obj-${obj.id}-${actNodeId}`;
      if (!seenEdgeIds.has(edgeId)) {
        seenEdgeIds.add(edgeId);
        postEdges.push({
          id: edgeId,
          source: objNodeId,
          target: actNodeId,
          animated: act.status === 'in_progress',
          style: { stroke: '#0ea5e9', strokeWidth: 1.8, strokeDasharray: '5 4' },
        });
      }
    });
  }

  // Step 2: Insert orphan goals (!g.objectiveId or objective missing) when perspectiveFilter === 'all'
  if (perspectiveFilter === 'all') {
    const objectiveIds = new Set(objectives.map((o) => o.id));
    const orphanGoals = goals.filter((g) => {
      const isOrphan = g.objectiveId == null || !objectiveIds.has(g.objectiveId);
      if (!isOrphan) return false;
      if (!responsibleFilter) return true;
      const matchGoal = matchesResponsible(g.responsibleId, g.ownerName);
      const matchChildAction = actions.some(
        (a) => a.goalId === g.id && matchesResponsible(a.responsibleId, a.who)
      );
      return matchGoal || matchChildAction;
    });

    if (orphanGoals.length > 0) {
      const groupNodeId = 'group-orphan-goals';
      const startY =
        postNodes.length > 0 ? Math.max(...postNodes.map((n) => n.position.y)) + 160 : 40;
      let cursorY = startY;
      const groupCollapsed = collapsedIds.has(groupNodeId);

      const krSummaries = orphanGoals.map((g) => computeKeyResultProgress(g, actions));
      const renderedKrSummaries: typeof krSummaries = [];

      if (!groupCollapsed) {
        for (const krSummary of krSummaries) {
          const krNodeId = `kr-${krSummary.goal.id}`;
          if (seenNodeIds.has(krNodeId)) continue;
          seenNodeIds.add(krNodeId);
          renderedKrSummaries.push(krSummary);

          const krStartY = cursorY;
          const krCollapsed = collapsedIds.has(krNodeId);
          const goalMatches = matchesResponsible(
            krSummary.goal.responsibleId,
            krSummary.goal.ownerName
          );
          const visibleActivities =
            responsibleFilter && !goalMatches
              ? krSummary.activities.filter((a) =>
                  matchesResponsible(a.responsibleId, a.who)
                )
              : krSummary.activities;

          let renderedActivitiesCount = 0;
          if (!krCollapsed && visibleActivities.length > 0) {
            for (const act of visibleActivities) {
              const actNodeId = `act-${act.id}`;
              if (seenNodeIds.has(actNodeId)) continue;
              seenNodeIds.add(actNodeId);
              renderedActivitiesCount += 1;

              const pct = computeActionEffectiveCompletion(act);
              const resp = resolveResponsibleDisplay(act.responsibleId, act.who, responsibles);
              postNodes.push({
                id: actNodeId,
                type: 'okrNode',
                position: { x: COL_X.activity, y: cursorY },
                data: {
                  level: 'activity',
                  label: act.title,
                  progressPercent: pct,
                  statusLabel: ACTION_STATUS_LABEL[act.status] || 'A fazer',
                  statusTone: getActionTone(act, pct),
                  ownerName: resp.name,
                  dueDate: act.dueDate || act.whenDate || '',
                  entityId: act.id,
                  parentObjectiveId: null,
                  parentGoalId: krSummary.goal.id,
                },
              });

              const actEdgeId = `e-${krNodeId}-${actNodeId}`;
              if (!seenEdgeIds.has(actEdgeId)) {
                seenEdgeIds.add(actEdgeId);
                postEdges.push({
                  id: actEdgeId,
                  source: krNodeId,
                  target: actNodeId,
                  animated: act.status === 'in_progress',
                  style: { stroke: pct >= 100 ? '#10b981' : '#6366f1', strokeWidth: 1.8 },
                });
              }
              cursorY += ROW_HEIGHT;
            }
          }

          if (renderedActivitiesCount === 0) {
            cursorY += ROW_HEIGHT;
          }

          const krMidY =
            !krCollapsed && renderedActivitiesCount > 0
              ? Math.round((krStartY + cursorY - ROW_HEIGHT) / 2)
              : krStartY;
          const krResp = resolveResponsibleDisplay(
            krSummary.goal.responsibleId,
            krSummary.goal.ownerName,
            responsibles
          );

          postNodes.push({
            id: krNodeId,
            type: 'okrNode',
            position: { x: COL_X.key_result, y: krMidY },
            data: {
              level: 'key_result',
              label: krSummary.goal.name,
              progressPercent: krSummary.progressPercent,
              statusLabel:
                krSummary.status === 'atingida'
                  ? 'Atingida'
                  : krSummary.status === 'em_atraso'
                    ? 'Em atraso'
                    : krSummary.status === 'atencao'
                      ? 'Atenção'
                      : 'No prazo',
              statusTone:
                krSummary.status === 'atingida'
                  ? 'emerald'
                  : krSummary.status === 'em_atraso'
                    ? 'rose'
                    : krSummary.status === 'atencao'
                      ? 'amber'
                      : 'indigo',
              ownerName: krResp.name,
              dueDate: krSummary.goal.dueDate || '',
              entityId: krSummary.goal.id,
              parentObjectiveId: null,
              activitiesCount: krSummary.activitiesTotal,
              activitiesDone: krSummary.activitiesDone,
              progressSource: isActivityDrivenGoal(krSummary.goal, krSummary.activitiesTotal)
                ? 'activities'
                : 'metric',
              goalType: krSummary.goalType,
            },
          });

          const krEdgeId = `e-${groupNodeId}-${krNodeId}`;
          if (!seenEdgeIds.has(krEdgeId)) {
            seenEdgeIds.add(krEdgeId);
            postEdges.push({
              id: krEdgeId,
              source: groupNodeId,
              target: krNodeId,
              style: { stroke: '#d4af37', strokeWidth: 2, strokeDasharray: '5 4' },
            });
          }
        }
      } else {
        cursorY += ROW_HEIGHT;
      }

      if (!seenNodeIds.has(groupNodeId)) {
        seenNodeIds.add(groupNodeId);
        const avgPool = renderedKrSummaries.length > 0 ? renderedKrSummaries : krSummaries;
        const groupAvg = Math.round(
          avgPool.reduce((acc, kr) => acc + kr.progressPercent, 0) / avgPool.length
        );
        const groupMidY =
          !groupCollapsed && renderedKrSummaries.length > 0
            ? Math.round((startY + cursorY - ROW_HEIGHT) / 2)
            : startY;

        postNodes.push({
          id: groupNodeId,
          type: 'okrNode',
          position: { x: COL_X.objective, y: groupMidY },
          data: {
            level: 'perspective',
            label: 'Metas independentes (sem objetivo)',
            progressPercent: groupAvg,
            statusLabel: `${orphanGoals.length} meta(s)`,
            statusTone: groupAvg >= 80 ? 'emerald' : groupAvg >= 40 ? 'indigo' : 'amber',
            isOrphanGroup: true,
          },
        });
      }
    }
  }

  return { nodes: postNodes, edges: postEdges };
}
```

### 2.4 Avaliação da Extração de Helper Puro Testável (`tsx --test`)
1. **Exportar de `OkrCascadeMindMap.tsx`? NÃO funciona para `tsx --test`**. Como comprovado por execução direta (`ERR_UNKNOWN_FILE_EXTENSION` em `@xyflow/react/dist/style.css`), em ES Modules todos os `import` estáticos do módulo são resolvidos antes da execução, independentemente da posição da função no arquivo.
2. **Colocar junto a `navigation.ts`? NÃO recomendado**. `navigation.ts` trata exclusivamente de rotas, `NavModule` e `NavigationIntent`; misturar layout de nós/arestas de OKR violaria coesão de módulo.
3. **Alternativas válidas**:
   - **Opção 1 (Máxima testabilidade automatizada — se autorizado adicionar arquivo em `src/utils/` e entrada em `package.json:13`)**: Extrair `buildOkrCascadeMindMapGraph`, `filterObjectivesForMindMap` e `createResponsibleMatcher` para `src/utils/okrCascadeMindMapGraph.ts` (puro TS, importando apenas `../types.ts` e `./okrCascadeEngine.ts`, sem `.css`/React/JSX) + `src/utils/okrCascadeMindMapGraph.test.ts` executado no `npm test`, mantendo `OkrCascadeMindMap.tsx` chamando `buildOkrCascadeMindMapGraph(...)` dentro de `useMemo`.
   - **Opção 2 (Estrito aos arquivos de M2 em `PROJECT.md`)**: Manter `buildOkrCascadeMindMapGraph` como função pura interna dentro de `src/components/OkrCascadeMindMap.tsx` (sem modificar `navigation.ts` nem `package.json`), validada via `tsc --noEmit`, `vite build` e E2E (M4).

---

## 3. Caveats

- **Preservação de porcentagens no `baseGraph`**: Não filtrar `goals` ou `actions` antes de chamar `buildOkrCascadeFlowGraph`, pois `computeObjectiveProgress` e `computeKeyResultProgress` precisam de todas as metas e tarefas da empresa para computar os percentuais reais mesmo com `responsibleFilter` ativo.
- **Objetivos sem perspectiva (`perspective: ''`)**: Mantido `o.perspective !== perspectiveFilter` na filtragem por perspectiva específica, enquanto `perspectiveFilter === 'all'` segue o fallback `'processos'` de `okrCascadeEngine.ts:380`.
- **Nenhuma alteração de código realizada**: Investigação 100% somente leitura; o código proposto foi validado por leitura estática e análise formal de casos de borda, devendo ser compilado e testado pelo worker de M2 após aplicação.

---

## 4. Conclusion

1. A correção definitiva para **R2-F1 / R1-F4** em `src/components/OkrCascadeMindMap.tsx` consiste em:
   - Substituir `!objGoals.some((g) => g.id === a.goalId)` por `a.goalId == null || !allGoalIds.has(a.goalId)` (tanto no Passo 1 quanto em `filterObjectivesForMindMap`), tornando o vínculo pai invariante nos Cenários A, B, C, D e E.
   - Adotar `seenNodeIds` e `seenEdgeIds` em todo o pipeline (`baseGraph`, Passo 1 com filtragem pré-`shift` e `seenDirectIds`, Passo 2 com `renderedActivitiesCount`), garantindo **unicidade absoluta** de `node.id` e `edge.id` e **zero deslocamento fantasma (`112px`)**.
2. Não exportar helper para `tsx --test` a partir de `OkrCascadeMindMap.tsx` (quebra por causa do import CSS do ReactFlow) nem misturar em `navigation.ts`. Preferir extração para `src/utils/okrCascadeMindMapGraph.ts` + `.test.ts` (se permitido incluir no `package.json:13`) ou manter a função pura encapsulada dentro de `OkrCascadeMindMap.tsx`.
3. `src/utils/okrCascadeEngine.ts` permanece intacto.

---

## 5. Verification Method

Após o worker de M2 aplicar a correção (em `src/components/OkrCascadeMindMap.tsx` e, se adotada Opção 1, `src/utils/okrCascadeMindMapGraph.ts` + `.test.ts`):
1. **Inspeção estática**:
   - Confirmar presença de `allGoalIds = new Set(goals.map((g) => g.id))` e que Passo 1 só aceita `a.goalId == null || !allGoalIds.has(a.goalId)`.
   - Confirmar presença de `seenNodeIds` / `seenEdgeIds` cobrindo `baseGraph`, Passo 1 (antes do cálculo de `shift`) e Passo 2 (`kr-*`, `act-*`, `group-orphan-goals` e arestas).
   - Confirmar `git diff src/utils/okrCascadeEngine.ts` vazio.
2. **Testes e build na raiz do projeto**:
   ```bash
   npm run lint
   npm run build
   npm test
   ```
   - Esperado: exit code `0` em todos (`0` falhas).
   - Se Opção 1 for adotada, os testes unitários em `src/utils/okrCascadeMindMapGraph.test.ts` devem asserir diretamente para os Cenários A, B, C, D e E:
     - `new Set(nodes.map((n) => n.id)).size === nodes.length`
     - `new Set(edges.map((e) => e.id)).size === edges.length`
     - Posição `y` esperada sem vão fantasma de `112px` e ausência de aresta `e-obj-1-act-50` nos Cenários A e B.
3. **Condição de invalidação**: Qualquer `ERR_UNKNOWN_FILE_EXTENSION`, falha em `lint`/`build`/`test`, duplicação de `node.id`/`edge.id` ou modificação em `src/utils/okrCascadeEngine.ts`.
