# Handoff Report — Explorer 1 (`teamwork_explorer_m2_r2_1`) · M2 Iteração 2

**Tipo:** Hard Handoff (Investigação Somente Leitura Concluída)  
**Data:** 2026-12-04T01:49:00Z  
**Agente:** `teamwork_explorer_m2_r2_1`  
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Alvo:** `src/components/ParentItemDetailModal.tsx` (Foco: R1-F1, R1-F2/R2-F3 e edge cases do modal)

---

## Resumo Executivo

A análise detalhada de `src/components/ParentItemDetailModal.tsx` confirmou os dois defeitos críticos reportados na Iteração 1 (`R1-F1` e `R1-F2/R2-F3`) e revelou **5 riscos acoplados** no mecanismo de fetch/estado que precisam ser corrigidos juntos para garantir zero loops, exatamente 1 tentativa por abertura/item (ou retry explícito) e compatibilidade com consumidores futuros de M3 (`GoalsModule`, `ActionPlansModule`). A solução proposta substitui a lógica atual por: (a) resolução memoizada via `mergeById` para todos os 5 arrays, (b) máquina de estado escopada por `currentScope` + `Promise.allSettled` com commit atômico pós-settle (zero cancelamento mid-batch, zero perda de `fetchError`), e (c) ajustes pontuais em `historyState`, skeleton (`willFetch`), `Escape` (`capture: true` + `stopImmediatePropagation`) e restauração de foco na navegação de aba.

---

## 1. Observation

### 1.1 Defeitos diretos em `src/components/ParentItemDetailModal.tsx`
1. **Loop infinito quando `objectives` ou `goals` são `undefined` (`:307-325`, `:391-406`)**:
   - `:307-308`: `missingObjectives = objectives === undefined || ...`
   - `:321`: `const needBsc = missingObjectives && (objectives === undefined || fetchedObjectives === null);`
   - `:322`: `const needGoals = missingGoals && (goals === undefined || fetchedGoals === null);`
   - `:400-401`: `fetchedObjectives` e `fetchedGoals` estão no array de dependências do `useEffect`.
   - Consequência: quando `objectives === undefined`, `objectives === undefined` permanece `true` após `setFetchedObjectives(...)`, mantendo `needBsc === true` indefinidamente e disparando `GET /api/companies/:companyId/bsc` em loop infinito. O mesmo ocorre para `goals === undefined` (`GET /goals`).
2. **Descarte silencioso de `fetchedObjectives` e `fetchedGoals` com arrays parciais (`:293-297`)**:
   - `:293-297`:
     ```ts
     const resolvedObjectives = objectives ?? fetchedObjectives ?? [];
     const resolvedGoals = goals ?? fetchedGoals ?? [];
     const resolvedActions = actions ?? fetchedActions ?? [];
     const resolvedResponsibles = responsibles ?? fetchedResponsibles ?? [];
     const resolvedIndicators = indicators ?? fetchedIndicators ?? [];
     ```
   - Quando um consumidor passa um array parcial (ex.: `[]` ou lista filtrada que não contém `activeItem.id`), o operador `??` escolhe a prop não-nula e ignora `fetched*`, mantendo `"Item não encontrado ou arquivado"`.
   - Adicionalmente, `?? []` cria nova referência de array a cada render quando ambas são nullish, invalidando os `useMemo` de `objectiveVm` (`:500-506`) e `goalVm` (`:519-525`).
3. **Armadilha oculta de erro em `:327-331` e `:376-386` (se corrigido ingenuamente com flag de tentativa)**:
   - `:327-331`:
     ```ts
     if (!needBsc && !needGoals && !needActions && !needResponsibles && !needIndicators) {
       setLoading(false);
       setFetchError(null);
       return;
     }
     ```
   - Se `attempted` impedir `need*` após um erro de rede, o re-render seguinte cai em `!needBsc && ...` e executa `setFetchError(null)`, **apagando o erro** e exibindo `"Item não encontrado ou arquivado"` em vez do botão `"Tentar novamente"`.
4. **Cancelamento prematuro e re-execução mid-batch (`:338-374` + `:400-404`)**:
   - Cada `apiFetch` chama `setFetched*(...)` assim que sua Promise individual resolve, antes de as demais terminarem. Como `fetched*` está nas dependências do `useEffect`, a primeira resposta altera `need*`/`fetched*`, dispara o cleanup (`cancelled = true`) para as tarefas irmãs ainda em voo e reinicia o `useEffect`.
   - Além disso, com `Promise.all(tasks)` (`:376`), se 1 tarefa falhar e outra já tiver chamado `setFetched*`, `setFetched*` dispara um re-render em que a tarefa falha ainda tem `fetched* === null`, causando uma 2ª tentativa imediata não solicitada antes de parar.
5. **Dependências instáveis por referência de objeto/função (`:393`, `:395-399`, `:472`)**:
   - `:290-291` & `:393`: `activeItem` é passado como dependência de `useEffect` (`:393`, `:472`) e `useMemo` (`:500`, `:519`) por referência de objeto. Consumidores que passem `item={{ type: 'goal', id: 10 }}` inline recriam `activeItem` a cada render do pai; combinado com `fetchError`, isso re-dispararia `apiFetch` a cada re-render.
   - `:472`: `onClose` está nas deps do listener `keydown`; `BscModule.tsx:1796` e `OkrCascadeMindMap.tsx:845` passam `onClose={() => ...}` inline, re-registrando o listener no `document` a cada render.
6. **Cache stale entre fechamentos e reaberturas (`:281-288`)**:
   - `fetchedObjectives..fetchedIndicators` só são limpos quando `companyId` muda (`:282-288`), nunca quando `open` vai de `true -> false` ou `false -> true`. Ao fechar o modal, editar uma meta/tarefa e reabrir na mesma empresa (`open: false -> true`), `fetched*` antigos continuariam sendo exibidos.
7. **Dependências cruzadas omitidas na detecção de itens faltantes (`:307-320`)**:
   - `:307-311`: quando `activeItem.type === 'goal'`, se `objectives` for um array parcial que não contém `goal.objectiveId`, `missingObjectives` é `false` — ocultando o chip `"Objetivo pai"`.
   - `:317-319`: `missingActions`, `missingResponsibles` e `missingIndicators` só checam `=== undefined`, ignorando o caso de lista parcial sem `goal.targetActionId`, `goal.indicatorId` ou `responsibleId`.
8. **Outros edge cases observados em `ParentItemDetailModal.tsx` e consumidores**:
   - **Flash de 1 frame antes do skeleton (`:704-747`)**: no 1º render após `open: false -> true` (quando faltam dados), `loading` ainda é `false` até o `useEffect` rodar, exibindo `"Item não encontrado ou arquivado"` por 1 frame antes do skeleton.
   - **1-frame lag de `historyStack` ao trocar `item` externo (`:276-279`, `:290-291`)**: `historyStack` é limpo em `useEffect([open, item?.type, item?.id])`, então no 1º render após mudança de `item`, `activeItem` ainda aponta para o topo antigo de `historyStack`.
   - **Concorrência de `Escape` com `Modal.tsx` (`:435-472` vs `src/components/ui/Modal.tsx:32-39`)**: ambos usam `document.addEventListener('keydown', ...)` na fase de *bubble*; `e.stopPropagation()` no `ParentItemDetailModal` **não** impede outros listeners já anexados em `document` de fecharem um modal de fundo simultaneamente (é preciso `capture: true` + `e.stopImmediatePropagation()`).
   - **Restauração de foco ao navegar para outra aba (`:424-431` + `:529-537`)**: `handleNavigateToTab` chama `onNavigateToParentTab` e `onClose()`. No cleanup do `useEffect` de foco (`:427-430`), se o elemento gatilho ainda estiver montado no DOM (`prev.isConnected`), `prev.focus()` pode puxar foco/scroll de volta para o botão antigo em vez de manter o foco/scroll no item alvo da aba.
   - **Botão `"Ir para aba de..."` sem callback (`:1330-1337`)**: renderizado mesmo quando `onNavigateToParentTab` é `undefined`.
   - **Scroll do corpo ao navegar em `historyStack` (`:703`)**: o container `overflow-y-auto` preserva a posição de scroll anterior ao trocar de KR ↔ Objetivo.

### 1.2 Verificação de contratos com consumidores e backend
- Consumidores atuais (`src/modules/BscModule.tsx:1786-1798` e `src/components/OkrCascadeMindMap.tsx:835-847`) passam todas as 5 listas (`objectives`, `goals`, `actions`, `responsibles`, `indicators`).
- Consumidores futuros em M3 (`src/modules/GoalsModule.tsx` e `src/modules/ActionPlansModule.tsx`) podem omitir listas não carregadas (`undefined`) ou passar listas parciais.
- Endpoints reais verificados em `server/routes.ts` e `server/okrRoutes.ts` e `src/services/api.ts`:
  - `GET /api/companies/:companyId/bsc` → `{ objectives: StrategicObjective[], relations }` (`server/routes.ts:3606-3624`)
  - `GET /api/companies/:companyId/goals` → `{ goals: Goal[], history, progress }` (`server/routes.ts:4104-4169`)
  - `GET /api/companies/:companyId/action-plans` → `ActionPlan[]` (`server/routes.ts:4748-4794`)
  - `GET /api/companies/:companyId/responsibles` → `CompanyResponsible[]` (`server/okrRoutes.ts:50-62`)
  - `GET /api/companies/:companyId/indicators` → `Indicator[]` (`server/routes.ts:1127-1138`)
  - `src/services/api.ts:80-88` deduplica GETs simultâneos (`inflightGets`) e cacheia GETs por 20s com invalidação automática em mutações (`invalidateApiCacheForMutation`).

---

## 2. Logic Chain

1. **Eliminação completa de loops e controle estrito de tentativas (`R1-F1`)**:
   - Introduzir um escopo imutável por tentativa:
     ```ts
     const currentScope =
       open && activeItemType && activeItemId != null && companyId
         ? `${companyId}:${activeItemType}:${activeItemId}:${retryTick}`
         : 'closed';
     ```
   - Manter `attemptState: { scopeKey: string; attempted: Partial<Record<FallbackResourceKey, boolean>>; error: string | null }`.
   - Derivação síncrona por render:
     ```ts
     const scopeAttempted = attemptState.scopeKey === currentScope ? attemptState.attempted : {};
     const fetchError = attemptState.scopeKey === currentScope ? attemptState.error : null;
     ```
   - Para cada um dos 5 recursos, `need*` exige **simultaneamente**:
     1. Modal aberto com `activeItemType`, `activeItemId != null` e `companyId` válidos;
     2. `!scopeAttempted[key]` (ainda não tentado neste `currentScope`);
     3. `fetched* === null` (ainda não carregado nesta sessão de abertura/empresa);
     4. Condição de ausência na prop:
        - `needBsc`: `objectives === undefined || (activeItemType === 'objective' && !activeObjectiveForFetch) || (activeItemType === 'goal' && activeGoalForFetch?.objectiveId != null && !resolvedObjectives.some((o) => o.id === activeGoalForFetch.objectiveId))`
        - `needGoals`: `goals === undefined || (activeItemType === 'goal' && !activeGoalForFetch)`
        - `needActions`: `actions === undefined || (activeItemType === 'goal' && activeGoalForFetch?.targetActionId != null && !resolvedActions.some((a) => a.id === activeGoalForFetch.targetActionId))`
        - `needResponsibles`: `responsibles === undefined || (activeObjectiveForFetch?.responsibleId != null && !resolvedResponsibles.some((r) => r.id === activeObjectiveForFetch.responsibleId)) || (activeGoalForFetch?.responsibleId != null && !resolvedResponsibles.some((r) => r.id === activeGoalForFetch.responsibleId))`
        - `needIndicators`: `indicators === undefined || (activeGoalForFetch?.indicatorId != null && !resolvedIndicators.some((i) => i.id === activeGoalForFetch.indicatorId))`
   - Executar os runners necessários com `Promise.allSettled` e **somente após o settle (quando `!cancelled`)** atualizar em bloco único (`setFetched*` para os que cumpriram, `setAttemptState` marcando todos os `ranKeys` como `true` + `firstError`, e `setLoading(false)`).
   - O `useEffect` de fetch depende **exclusivamente** de `[open, companyId, currentScope, needBsc, needGoals, needActions, needResponsibles, needIndicators]` — **sem** `fetched*`, **sem** objetos `activeItem` e **sem** referências de array de props! E no retorno antecipado (`!need*`), apenas garante `setLoading(false)` **sem nunca limpar `attemptState.error`**.
   - **Por que funciona em todos os casos**:
     - `objectives === undefined` → busca `/bsc` 1 vez; após settle, `fetchedObjectives !== null` e `scopeAttempted.bsc === true` → `needBsc` vira `false` permanentemente.
     - Erro de fetch (inclusive falha parcial onde 4 endpoints respondem e 1 falha) → `scopeAttempted[key] = true` para todos os executados e `attemptState.error` é preservado; zero re-disparos mesmo se o pai re-renderizar com novo `item` inline ou arrays inline.
     - Retry explícito (`setRetryTick(t => t + 1)`) → `currentScope` muda imediatamente → `scopeAttempted` vira `{}` e `fetchError` vira `null` no mesmo render → apenas recursos ainda com `fetched* === null` são re-tentados.
     - Mudança de `item` (`historyStack` ou `onInspectItem`) → `currentScope` muda → recursos já em cache (`fetched* !== null`) não são buscados novamente; recursos ainda `null` e necessários ao novo item têm 1 tentativa limpa.
     - Fechar e reabrir (`open: true -> false -> true`) → `useEffect([open])` quando `!open` reseta todos os `fetched*` para `null`, `attemptState` para inicial e `loading` para `false`, garantindo dados atualizados (via `apiFetch`, que respeita cache TTL 20s + invalidação em mutações) e 1 tentativa limpa na próxima abertura.
     - React `<StrictMode>` → nenhum estado é mutado antes do settle; se a 1ª montagem for cancelada, `cancelled === true` descarta seus resultados e a 2ª montagem completa normalmente.

2. **Resolução e merge sem descarte silencioso (`R1-F2 / R2-F3`)**:
   - Criar helper puro exportado `mergeById<T extends { id: number }>(provided: T[] | undefined, fetched: T[] | null): T[]`:
     - Se `!fetched`: retorna `provided ?? EMPTY_LIST` (zero cópia quando `provided` existe).
     - Se `!provided || provided.length === 0`: retorna `fetched` (preserva ordem e referência do backend).
     - Caso contrário: percorre `fetched` primeiro (garantindo dados mais recentes do servidor e ordem canônica do backend) e acrescenta itens de `provided` cujo `id` não esteja em `fetched` (evitando duplicatas e preservando qualquer item local extra).
   - Aplicar `mergeById` com `useMemo` para **todos os 5 arrays** (`resolvedObjectives`, `resolvedGoals`, `resolvedActions`, `resolvedResponsibles`, `resolvedIndicators`).

3. **Edge cases complementares**:
   - Substituir `historyStack` + `useEffect` por `historyState = { rootKey, stack }` sincronizado por `rootItemKey = open && item ? "${item.type}:${item.id}" : 'closed'` para zerar a pilha instantaneamente ao fechar ou trocar `item` externo.
   - Skeleton considera `loading || willFetch` (`willFetch = needBsc || needGoals || needActions || needResponsibles || needIndicators`) para evitar flash de `"Item não encontrado"` no 1º frame.
   - `Escape` usa `{ capture: true }` + `e.stopImmediatePropagation()` e `onCloseRef` estável.
   - `skipFocusRestoreRef` evita restaurar foco ao gatilho antigo ao clicar em `"Ir para aba de..."`.
   - Reset de `bodyRef.current?.scrollTo({ top: 0 })` ao mudar `activeItemType`/`activeItemId`.
   - Exibir `"Ir para aba de..."` apenas quando `onNavigateToParentTab` for fornecido e `!loading && !fetchError` (ou desabilitado durante loading/error).

---

## 3. Caveats

- Se um consumidor passar **propositalmente** uma lista parcial para `goals` (ex.: 1 meta de outro objetivo) e abrir um `objective` (`activeItem.type === 'objective'`), `needGoals` só dispara quando `goals === undefined`. Disparo automático para `goals.length === 0` quando `type === 'objective'` foi deliberadamente **evitado** porque empresas sem metas possuem `goals === []` legítimo e isso causaria uma chamada desnecessária ao `/goals` a cada abertura de objetivo. Consumidores como `GoalsModule` e `ActionPlansModule` devem passar o array completo de `goals`/`objectives` ou omiti-los (`undefined`) para acionar o fallback.
- Em M3, `BscModule` passa todas as 5 listas completas (comportamento inalterado — zero requisições extras).
- Como esta investigação é estritamente somente leitura, o código proposto abaixo deve ser aplicado pelo Worker da Iteração 2 e validado com `npm run lint`, `npm run build`, `npm test` e testes unitários dedicados para `mergeById` e `computeFallbackFetchNeeds` (sugerido extrair/exportar esses helpers puros).

---

## 4. Conclusion

Recomenda-se aplicar exatamente a refatoração abaixo em `src/components/ParentItemDetailModal.tsx` (além dos ajustes menores já aprovados em `BscModule.tsx`, `OkrCascadeMindMap.tsx` e `AppShell.tsx`):

### Código Proposto (`src/components/ParentItemDetailModal.tsx`)

#### A. Helpers puros exportáveis (facilita teste unitário em Node sem DOM)
```ts
export type FallbackResourceKey =
  | 'bsc'
  | 'goals'
  | 'actions'
  | 'responsibles'
  | 'indicators';

export interface FallbackAttemptState {
  scopeKey: string;
  attempted: Partial<Record<FallbackResourceKey, boolean>>;
  error: string | null;
}

export const INITIAL_FALLBACK_ATTEMPT_STATE: FallbackAttemptState = {
  scopeKey: 'closed',
  attempted: {},
  error: null,
};

const EMPTY_LIST: never[] = [];

export function mergeById<T extends { id: number }>(
  provided: T[] | undefined,
  fetched: T[] | null
): T[] {
  if (!fetched) return provided ?? (EMPTY_LIST as T[]);
  if (!provided || provided.length === 0) return fetched;
  const seen = new Set<number>();
  const merged: T[] = [];
  for (const entry of fetched) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      merged.push(entry);
    }
  }
  for (const entry of provided) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      merged.push(entry);
    }
  }
  return merged;
}

export interface ComputeFallbackFetchNeedsInput {
  open: boolean;
  companyId?: number;
  activeItemType: ParentItemTarget['type'] | null;
  activeItemId: number | null;
  objectives?: StrategicObjective[];
  goals?: Goal[];
  actions?: ActionPlan[];
  responsibles?: CompanyResponsible[];
  indicators?: Indicator[];
  fetchedObjectives: StrategicObjective[] | null;
  fetchedGoals: Goal[] | null;
  fetchedActions: ActionPlan[] | null;
  fetchedResponsibles: CompanyResponsible[] | null;
  fetchedIndicators: Indicator[] | null;
  resolvedObjectives: StrategicObjective[];
  resolvedGoals: Goal[];
  resolvedActions: ActionPlan[];
  resolvedResponsibles: CompanyResponsible[];
  resolvedIndicators: Indicator[];
  scopeAttempted: Partial<Record<FallbackResourceKey, boolean>>;
}

export function computeFallbackFetchNeeds(input: ComputeFallbackFetchNeedsInput): {
  needBsc: boolean;
  needGoals: boolean;
  needActions: boolean;
  needResponsibles: boolean;
  needIndicators: boolean;
} {
  const {
    open,
    companyId,
    activeItemType,
    activeItemId,
    objectives,
    goals,
    actions,
    responsibles,
    indicators,
    fetchedObjectives,
    fetchedGoals,
    fetchedActions,
    fetchedResponsibles,
    fetchedIndicators,
    resolvedObjectives,
    resolvedGoals,
    resolvedActions,
    resolvedResponsibles,
    resolvedIndicators,
    scopeAttempted,
  } = input;

  if (!open || !companyId || !activeItemType || activeItemId == null) {
    return {
      needBsc: false,
      needGoals: false,
      needActions: false,
      needResponsibles: false,
      needIndicators: false,
    };
  }

  const activeObjective =
    activeItemType === 'objective'
      ? resolvedObjectives.find((o) => o.id === activeItemId) ?? null
      : null;

  const activeGoal =
    activeItemType === 'goal'
      ? resolvedGoals.find((g) => g.id === activeItemId) ?? null
      : null;

  const needBsc =
    !scopeAttempted.bsc &&
    fetchedObjectives === null &&
    (objectives === undefined ||
      (activeItemType === 'objective' && !activeObjective) ||
      (activeItemType === 'goal' &&
        activeGoal?.objectiveId != null &&
        !resolvedObjectives.some((o) => o.id === activeGoal.objectiveId)));

  const needGoals =
    !scopeAttempted.goals &&
    fetchedGoals === null &&
    (goals === undefined || (activeItemType === 'goal' && !activeGoal));

  const needActions =
    !scopeAttempted.actions &&
    fetchedActions === null &&
    (actions === undefined ||
      (activeItemType === 'goal' &&
        activeGoal?.targetActionId != null &&
        !resolvedActions.some((a) => a.id === activeGoal.targetActionId)));

  const needResponsibles =
    !scopeAttempted.responsibles &&
    fetchedResponsibles === null &&
    (responsibles === undefined ||
      (activeObjective?.responsibleId != null &&
        !resolvedResponsibles.some((r) => r.id === activeObjective.responsibleId)) ||
      (activeGoal?.responsibleId != null &&
        !resolvedResponsibles.some((r) => r.id === activeGoal.responsibleId)));

  const needIndicators =
    !scopeAttempted.indicators &&
    fetchedIndicators === null &&
    (indicators === undefined ||
      (activeGoal?.indicatorId != null &&
        !resolvedIndicators.some((i) => i.id === activeGoal.indicatorId)));

  return {
    needBsc,
    needGoals,
    needActions,
    needResponsibles,
    needIndicators,
  };
}
```

#### B. Substituição no corpo de `ParentItemDetailModal` (substitui linhas ~261–538)
```tsx
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const skipFocusRestoreRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const rootItemKey = open && item ? `${item.type}:${item.id}` : 'closed';
  const [historyState, setHistoryState] = useState<{
    rootKey: string;
    stack: ParentItemTarget[];
  }>({ rootKey: 'closed', stack: [] });

  const historyStack = useMemo(
    () => (historyState.rootKey === rootItemKey ? historyState.stack : (EMPTY_LIST as ParentItemTarget[])),
    [historyState, rootItemKey]
  );

  const [fetchedObjectives, setFetchedObjectives] = useState<StrategicObjective[] | null>(null);
  const [fetchedGoals, setFetchedGoals] = useState<Goal[] | null>(null);
  const [fetchedActions, setFetchedActions] = useState<ActionPlan[] | null>(null);
  const [fetchedResponsibles, setFetchedResponsibles] = useState<CompanyResponsible[] | null>(null);
  const [fetchedIndicators, setFetchedIndicators] = useState<Indicator[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [attemptState, setAttemptState] = useState<FallbackAttemptState>(INITIAL_FALLBACK_ATTEMPT_STATE);
  const [retryTick, setRetryTick] = useState(0);

  // Reset fetched fallback caches & attempt state when modal closes or companyId changes
  useEffect(() => {
    if (open) return;
    setFetchedObjectives(null);
    setFetchedGoals(null);
    setFetchedActions(null);
    setFetchedResponsibles(null);
    setFetchedIndicators(null);
    setAttemptState(INITIAL_FALLBACK_ATTEMPT_STATE);
    setLoading(false);
  }, [open]);

  useEffect(() => {
    setFetchedObjectives(null);
    setFetchedGoals(null);
    setFetchedActions(null);
    setFetchedResponsibles(null);
    setFetchedIndicators(null);
    setAttemptState(INITIAL_FALLBACK_ATTEMPT_STATE);
  }, [companyId]);

  const activeItem: ParentItemTarget | null =
    historyStack.length > 0 ? historyStack[historyStack.length - 1] : item;
  const activeItemType = activeItem?.type ?? null;
  const activeItemId = activeItem?.id ?? null;

  const resolvedObjectives = useMemo(
    () => mergeById(objectives, fetchedObjectives),
    [objectives, fetchedObjectives]
  );
  const resolvedGoals = useMemo(
    () => mergeById(goals, fetchedGoals),
    [goals, fetchedGoals]
  );
  const resolvedActions = useMemo(
    () => mergeById(actions, fetchedActions),
    [actions, fetchedActions]
  );
  const resolvedResponsibles = useMemo(
    () => mergeById(responsibles, fetchedResponsibles),
    [responsibles, fetchedResponsibles]
  );
  const resolvedIndicators = useMemo(
    () => mergeById(indicators, fetchedIndicators),
    [indicators, fetchedIndicators]
  );

  const currentScope =
    open && activeItemType && activeItemId != null && companyId
      ? `${companyId}:${activeItemType}:${activeItemId}:${retryTick}`
      : 'closed';

  const scopeAttempted =
    attemptState.scopeKey === currentScope ? attemptState.attempted : {};
  const fetchError =
    attemptState.scopeKey === currentScope ? attemptState.error : null;

  const { needBsc, needGoals, needActions, needResponsibles, needIndicators } = useMemo(
    () =>
      computeFallbackFetchNeeds({
        open,
        companyId,
        activeItemType,
        activeItemId,
        objectives,
        goals,
        actions,
        responsibles,
        indicators,
        fetchedObjectives,
        fetchedGoals,
        fetchedActions,
        fetchedResponsibles,
        fetchedIndicators,
        resolvedObjectives,
        resolvedGoals,
        resolvedActions,
        resolvedResponsibles,
        resolvedIndicators,
        scopeAttempted,
      }),
    [
      open,
      companyId,
      activeItemType,
      activeItemId,
      objectives,
      goals,
      actions,
      responsibles,
      indicators,
      fetchedObjectives,
      fetchedGoals,
      fetchedActions,
      fetchedResponsibles,
      fetchedIndicators,
      resolvedObjectives,
      resolvedGoals,
      resolvedActions,
      resolvedResponsibles,
      resolvedIndicators,
      scopeAttempted,
    ]
  );

  const willFetch = needBsc || needGoals || needActions || needResponsibles || needIndicators;

  // Fallback fetch when lists are omitted or requested item/parent is not yet in provided arrays
  useEffect(() => {
    if (!open || activeItemType == null || activeItemId == null || !companyId) {
      setLoading(false);
      return;
    }
    if (!needBsc && !needGoals && !needActions && !needResponsibles && !needIndicators) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    let nextObjectives: StrategicObjective[] | null = null;
    let nextGoals: Goal[] | null = null;
    let nextActions: ActionPlan[] | null = null;
    let nextResponsibles: CompanyResponsible[] | null = null;
    let nextIndicators: Indicator[] | null = null;

    const runners: Array<{ key: FallbackResourceKey; run: () => Promise<void> }> = [];

    if (needBsc) {
      runners.push({
        key: 'bsc',
        run: async () => {
          const res = await apiFetch<{ objectives?: StrategicObjective[] }>(
            `/api/companies/${companyId}/bsc`
          );
          nextObjectives = Array.isArray(res?.objectives) ? res.objectives : [];
        },
      });
    }
    if (needGoals) {
      runners.push({
        key: 'goals',
        run: async () => {
          const res = await apiFetch<{ goals?: Goal[] }>(
            `/api/companies/${companyId}/goals`
          );
          nextGoals = Array.isArray(res?.goals) ? res.goals : [];
        },
      });
    }
    if (needActions) {
      runners.push({
        key: 'actions',
        run: async () => {
          const res = await apiFetch<ActionPlan[]>(
            `/api/companies/${companyId}/action-plans`
          );
          nextActions = Array.isArray(res) ? res : [];
        },
      });
    }
    if (needResponsibles) {
      runners.push({
        key: 'responsibles',
        run: async () => {
          const res = await apiFetch<CompanyResponsible[]>(
            `/api/companies/${companyId}/responsibles`
          );
          nextResponsibles = Array.isArray(res) ? res : [];
        },
      });
    }
    if (needIndicators) {
      runners.push({
        key: 'indicators',
        run: async () => {
          const res = await apiFetch<Indicator[]>(
            `/api/companies/${companyId}/indicators`
          );
          nextIndicators = Array.isArray(res) ? res : [];
        },
      });
    }

    Promise.allSettled(runners.map((r) => r.run())).then((results) => {
      if (cancelled) return;
      const ranKeys: Partial<Record<FallbackResourceKey, boolean>> = {};
      let firstError: string | null = null;
      results.forEach((result, idx) => {
        ranKeys[runners[idx].key] = true;
        if (result.status === 'rejected' && firstError === null) {
          firstError =
            result.reason instanceof Error
              ? result.reason.message
              : 'Não foi possível carregar os detalhes do item.';
        }
      });

      if (nextObjectives !== null) setFetchedObjectives(nextObjectives);
      if (nextGoals !== null) setFetchedGoals(nextGoals);
      if (nextActions !== null) setFetchedActions(nextActions);
      if (nextResponsibles !== null) setFetchedResponsibles(nextResponsibles);
      if (nextIndicators !== null) setFetchedIndicators(nextIndicators);

      setAttemptState((prev) => ({
        scopeKey: currentScope,
        attempted: {
          ...(prev.scopeKey === currentScope ? prev.attempted : {}),
          ...ranKeys,
        },
        error: firstError,
      }));
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [
    open,
    companyId,
    activeItemType,
    activeItemId,
    currentScope,
    needBsc,
    needGoals,
    needActions,
    needResponsibles,
    needIndicators,
  ]);

  // Reset scrollable body position when switching active item inside modal
  useEffect(() => {
    if (open) {
      bodyRef.current?.scrollTo({ top: 0 });
    }
  }, [open, activeItemType, activeItemId]);

  // Body scroll lock & focus management
  const hasActiveItem = Boolean(activeItemType && activeItemId != null);
  useEffect(() => {
    if (!open || !hasActiveItem) return;

    skipFocusRestoreRef.current = false;
    previousActiveElementRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rafId = window.requestAnimationFrame(() => {
      if (closeBtnRef.current) {
        closeBtnRef.current.focus();
      } else {
        dialogRef.current?.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.overflow = prevOverflow;
      const prev = previousActiveElementRef.current;
      if (
        !skipFocusRestoreRef.current &&
        prev &&
        prev.isConnected &&
        typeof prev.focus === 'function'
      ) {
        prev.focus();
      }
    };
  }, [open, hasActiveItem]);

  // Escape (capture phase so background Modal doesn't also close) & Focus trap
  useEffect(() => {
    if (!open || !hasActiveItem) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !dialogRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [open, hasActiveItem]);

  const handleInspect = useCallback(
    (next: ParentItemTarget) => {
      if (onInspectItem) {
        onInspectItem(next);
        return;
      }
      setHistoryState((prev) => ({
        rootKey: rootItemKey,
        stack: [...(prev.rootKey === rootItemKey ? prev.stack : []), next],
      }));
    },
    [onInspectItem, rootItemKey]
  );

  const handleBack = useCallback(() => {
    setHistoryState((prev) => ({
      rootKey: rootItemKey,
      stack: prev.rootKey === rootItemKey ? prev.stack.slice(0, -1) : [],
    }));
  }, [rootItemKey]);
```
- E nos `useMemo` de `objectiveVm` / `goalVm`: usar `activeItemType === 'objective'` / `activeItemType === 'goal'` e `activeItemId` em vez de `activeItem` objeto.
- Em `handleNavigateToTab`: definir `skipFocusRestoreRef.current = true;` antes de chamar `onNavigateToParentTab?.(...)` e `onClose()`.
- No corpo JSX (`:703-704`): usar `ref={bodyRef}` e `{loading || willFetch ? ( ... ) : fetchError ? ( ... ) : ...}`.
- No botão do footer (`:1330-1337`): renderizar apenas quando `onNavigateToParentTab` existir (`{onNavigateToParentTab && (<button ... />)}`).

---

## 5. Verification Method

Após aplicar as mudanças em `src/components/ParentItemDetailModal.tsx`:
1. **Testes unitários recomendados (novo arquivo ou em `src/components/ParentItemDetailModal.test.ts` adicionado ao `npm test`, ou validando lógica pura)**:
   - `mergeById(undefined, fetched)` → retorna `fetched`.
   - `mergeById(partial, null)` → retorna `partial`.
   - `mergeById(partialWithStale, fetched)` → retorna `fetched` + itens exclusivos de `partial`, sem duplicatas por `id`.
   - `computeFallbackFetchNeeds`:
     - Todos os 5 `undefined` com `scopeAttempted = {}` → todos `need* = true`; após marcar `scopeAttempted = { bsc: true, ... }` (mesmo com `fetched* = null` simulando erro de rede) → todos `need* = false` (zero loop).
     - `objectives` parcial sem `activeGoal.objectiveId` → `needBsc = true` uma única vez.
     - `goals` parcial sem `activeItemId` → `needGoals = true` uma única vez.
     - `actions` parcial sem `activeGoal.targetActionId` / `indicators` parcial sem `activeGoal.indicatorId` / `responsibles` parcial sem `responsibleId` → `need* = true` uma única vez.
     - `open: false` → todos `need* = false`.
2. **Comandos na raiz do projeto**:
   ```bash
   npm run lint
   npm run build
   npm test
   ```
   Esperado: exit code `0` em todos os comandos, zero regressões.
3. **Condição de invalidação**: qualquer re-disparo de `apiFetch` após `scopeAttempted[key] === true` sem mudança de `retryTick`/`activeItem`/`open`, qualquer descarte de `fetched*` quando array parcial é passado, ou falha em `lint`/`build`/`test`.
