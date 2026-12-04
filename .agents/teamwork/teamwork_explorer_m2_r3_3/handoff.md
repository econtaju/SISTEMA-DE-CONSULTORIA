# Hard Handoff — Explorer 3 (Foco F9: `ParentItemDetailModal.tsx` e Contratos M2↔M3)

**Tipo:** Hard Handoff (Investigação Somente-Leitura Concluída)  
**Data:** 2026-12-04T11:18:00Z  
**Agente:** `teamwork_explorer_m2_r3_3` (`98a2c7bc-b8e0-4b0d-adeb-7d67e6a77bf1`)  
**Caller:** `01ceb853-1b19-4467-a48e-af76cb5fdb9c` (`sub_orch_m2`, Iteração 3)  
**Escopo:** Feature F9 (`src/components/ParentItemDetailModal.tsx`) e contratos M2↔M3 (`src/modules/GoalsModule.tsx`, `src/modules/ActionPlansModule.tsx`, `src/App.tsx`).

> **Resumo Executivo:** A base de `src/components/ParentItemDetailModal.tsx` (1.652 linhas) já resolve o fallback fetch sem loops (`currentScope` + `attemptState` + `Promise.allSettled` + `mergeById`), acessibilidade (`Escape` em capture, focus trap, backdrop, `Fechar`) e quase toda a exibição de Objetivo/Meta. Porém, existem **7 deltas pontuais obrigatórios** para fechar 100% dos requisitos de F9 e contratos M2↔M3 nesta Iteração 3: (1) exibir **prioridade** do Objetivo (e Meta), (2) exibir explicitamente **fonte de progresso** na Meta, (3) exibir **indicador numérico vinculado** também em `target_range`/`target_percent` (e `done/total` consistente em `target_percent`), (4) aceitar `onNavigateToTab` além de `onNavigateToParentTab`, (5) aceitar `isOpen` além de `open`, (6) adicionar **`data-testid`s** estáveis em PT-BR/semânticos, e (7) resetar `historyState` ao fechar/trocar `companyId` (bug residual de drill-down).

---

## 1. Observation

### 1.1 Inventário Linha a Linha — `src/components/ParentItemDetailModal.tsx` vs Requisitos F9

#### Requisito 1: Objetivo Estratégico pai (`type === 'objective'`)
| Sub-requisito | Estado Atual | Evidência (`src/components/ParentItemDetailModal.tsx`) | Veredito |
|---|---|---|---|
| Nome | Exibido no `<h2 id={headingId}>` | Linhas `877-878`, `959-964` (`objectiveVm?.objective.name`) | **PRONTO** |
| Perspectiva | Exibida em pill com cor e fallback `"Sem perspectiva definida"` | Linhas `140-143`, `924-932` | **PRONTO** |
| **Prioridade** | **Ausente** — `objective.priority` (`'critica' \| 'alta' \| 'media' \| 'baixa'`, `src/types.ts:815`) não é referenciada em nenhuma linha do arquivo | `grep -n "priority\|prioridade" src/components/ParentItemDetailModal.tsx` → `0` matches | **DELTA (D-F9-1)** |
| Status | Exibido em badge PT-BR (`OBJ_STATUS_LABELS`) usando `objectiveVm.summary.status` | Linhas `91-103`, `933-939` | **PRONTO** |
| Progresso consolidado % | Exibido em número (`%`), barra proporcional e texto de origem do cálculo (`calculationOriginText`) | Linhas `151-156`, `1059-1080` | **PRONTO** |
| Responsável | Exibido com avatar/iniciais, nome e cargo via `resolveResponsibleDisplay` | Linhas `145-149`, `846-874`, `1083-1088` | **PRONTO** |
| Prazo (e início) | Exibido em `Vigência` (`Início` e `Prazo` formatados via `formatIsoDateBr`) | Linhas `1090-1108` | **PRONTO** |
| Descrição / Justificativa / Iniciativas | Exibidos condicionalmente em seção dedicada | Linhas `1113-1152` | **PRONTO** |
| Lista de Metas/KRs vinculadas | Lista clicável (`handleInspect({ type: 'goal', id })`) com tipo, `done/total tarefas`, responsável, status, `%` e barra | Linhas `1154-1224` | **PRONTO** |
| Ações diretas | Seção `Ações diretas vinculadas` exibindo `orphanActions` com responsável, prazo (`act.dueDate`), status e `%` | Linhas `1226-1272` | **PRONTO** (melhoria menor: usar `act.dueDate \|\| act.whenDate` na linha `1252`, igual à linha `1589`) |
| Botão `"Ir para aba de Objetivos"` | Renderiza texto `"Ir para aba de Objetivos"` e chama `resolveParentItemNavigationTarget('objective', id, Boolean(usarBsc))` | Linhas `835-844`, `1637-1646` | **PARCIAL (ver D-F9-4)** — só renderiza/dispara se `onNavigateToParentTab` for passado |

#### Requisito 2: Meta / KR pai (`type === 'goal'`)
| Sub-requisito | Estado Atual | Evidência (`src/components/ParentItemDetailModal.tsx`) | Veredito |
|---|---|---|---|
| Nome | Exibido no `<h2 id={headingId}>` | Linhas `879`, `959-964` (`goalVm?.goal.name`) | **PRONTO** |
| Tipo da meta em PT-BR | Exibido em pill via `getGoalTypeLabel(goalVm.summary.goalType)` (`src/utils/analyticsEngine.ts:414-427`) | Linhas `945-947` | **PRONTO** |
| **Fonte de progresso** | `progressSource` é apenas testado internamente em `target_percent` (linhas `1443`, `1450`); não há badge/campo explícito exibindo a fonte de progresso em PT-BR (`Indicador numérico (métrica)` vs `Atividades 5W2H`) | `grep -n "progressSource"` → apenas linhas `1443`, `1450` | **DELTA (D-F9-2)** |
| Objetivo pai se houver | Pill clicável `Objetivo pai:` que inspeciona `{ type: 'objective', id: goalVm.parentObjective!.id }` | Linhas `973-995` | **PRONTO** |
| **Indicador numérico se houver** | Exibido apenas dentro do bloco `(goalType === 'increase' \|\| goalType === 'decrease')` (linhas `1302-1309`). **Omitido** em `target_range` (linhas `1367-1429`) e `target_percent` (linhas `1431-1471`) mesmo quando `goalVm.linkedIndicator !== null` | Linhas `1302-1309`, `1367-1471` | **DELTA (D-F9-3)** |
| Valor inicial / atual / alvo | `increase`/`decrease`: inicial, atual, alvo (`1310-1352`); `target_range`: inicial, atual, faixa ideal (`1369-1416`); `target_percent`: % alvo, avanço/indicador, atingimento (`1432-1470`); `task_indicator`: critério específico (`1473-1499`) | Linhas `1299-1499` | **PRONTO** |
| Progresso % | Exibido em `%` e barra proporcional | Linhas `1280-1296` | **PRONTO** |
| Status | Exibido em badge PT-BR via `getGoalStatusLabel(goalVm.summary.status)` | Linhas `948-954` | **PRONTO** |
| Contribuição das tarefas `done/total` | Exibida em box em `increase`/`decrease` (`1353-1363`), `target_range` (`1417-1427`) e `task_indicator` (`1493-1497`). Em `target_percent` aparece apenas no cabeçalho da lista (`1549-1555`) sem formato explícito `done/total` no resumo do card | Linhas `1353-1363`, `1417-1427`, `1493-1497`, `1549-1555` | **PRONTO (refinar `target_percent` em D-F9-3)** |
| Lista das tarefas vinculadas | Lista `Tarefas 5W2H vinculadas ({total})` com título, selo `Indicador-alvo` (`targetActionId`), responsável, prazo, status e `%` | Linhas `1544-1622` | **PRONTO** |
| Responsável & Prazo | `renderResponsibleChip(goalVm.responsible)` e `Vigência` (`Início` / `Prazo`) | Linhas `1502-1529` | **PRONTO** |
| Botão `"Ir para aba de Metas"` | Renderiza texto `"Ir para aba de Metas"` e chama `resolveParentItemNavigationTarget('goal', id, Boolean(usarBsc))` | Linhas `835-844`, `1637-1646` | **PARCIAL (ver D-F9-4)** |

#### Requisito 3: Contratos de Props, Acessibilidade e `data-testid`s
| Item | Estado Atual | Evidência | Veredito |
|---|---|---|---|
| Prop `onNavigateToTab` + `onNavigateToParentTab` | `ParentItemDetailModalProps` (linha `56`) define **apenas** `onNavigateToParentTab`. Linhas `842` e `1637` ignoram `onNavigateToTab` | Linhas `45-58`, `422`, `842`, `1637` | **DELTA (D-F9-4)** — aceitar ambos (`onNavigateToTab` e `onNavigateToParentTab`) |
| Prop `open` + `isOpen` | `ParentItemDetailModalProps` (linha `46`) exige `open: boolean`; **não** aceita `isOpen` | Linhas `46`, `412`, `434`, `461`, `507`, `519`, `568`, `693`, `701`, `733`, `833` | **DELTA (D-F9-5)** — aceitar `open?: boolean; isOpen?: boolean` |
| Botão explícito `Fechar` | Botão `<X aria-label="Fechar detalhes">` (linhas `998-1006`) + botão `Fechar` no footer (linhas `1630-1636`) | Linhas `998-1006`, `1630-1636` | **PRONTO** |
| Teclado (`Escape`) + Focus Trap | Listener `keydown` em fase `capture: true` com `e.preventDefault()`, `e.stopPropagation()`, `e.stopImmediatePropagation()`, focus trap (`Tab`/`Shift+Tab`) e restore de foco | Linhas `699-770` | **PRONTO** |
| Clique no backdrop | `onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}` | Linhas `884-886` | **PRONTO** |
| `data-testid`s / labels claros PT-BR | **0 atributos `data-testid`** em `ParentItemDetailModal.tsx` | `grep -n "data-testid" src/components/ParentItemDetailModal.tsx` → `0` matches | **DELTA (D-F9-6)** |

#### Requisito 4: Fallback Fetch, Loading/Error, Bugs Residuais e Compatibilidade M2↔M3
1. **Fallback fetch e estados loading/error (`src/components/ParentItemDetailModal.tsx:314-409`, `459-690`, `1011-1054`)**:
   - `computeFallbackFetchNeeds` + `currentScope` (`${companyId}:${activeItemType}:${activeItemId}:${retryTick}`) + `attemptState` (`scopeKey`, `attempted`, `error`) + `Promise.allSettled` + `mergeById` garantem no máximo 1 tentativa por recurso por escopo, sem loops infinitos e sem descarte de respostas parciais.
   - Retry (`setRetryTick`) reseta `scopeAttempted` e re-tenta apenas os recursos cujo `fetched*` permanece `null`.
   - Endpoints consumidos batem exatamente com o backend (`server/routes.ts:3606`, `4104`, `4748`, `1127`; `server/okrRoutes.ts:50`):
     - `GET /api/companies/:companyId/bsc` → `{ objectives: StrategicObjective[], relations }`
     - `GET /api/companies/:companyId/goals` → `{ goals: Goal[], history, progress }`
     - `GET /api/companies/:companyId/action-plans` → `ActionPlan[]`
     - `GET /api/companies/:companyId/responsibles` → `CompanyResponsible[]`
     - `GET /api/companies/:companyId/indicators` → `Indicator[]`
2. **BUG RESIDUAL ENCONTRADO — `historyState` não é resetado ao fechar (`open === false`) ou trocar `companyId` (`src/components/ParentItemDetailModal.tsx:434-446`, `460-478`)**:
   - Quando o usuário abre `{ type: 'goal', id: 5 }` (`rootItemKey = 'goal:5'`), clica em `Objetivo pai` (`handleInspect({ type: 'objective', id: 1 })` grava `historyState = { rootKey: 'goal:5', stack: [{ type: 'objective', id: 1 }] }`), fecha o modal (`open = false` → `rootItemKey = 'closed'`), e **reabre o mesmo item `{ type: 'goal', id: 5 }`**:
   - Como os `useEffect` de reset das linhas `460-469` e `471-478` **não** limpam `historyState`, `historyState.rootKey === rootItemKey` (`'goal:5' === 'goal:5'`) volta a ser `true` e o modal reabre diretamente em `Objetivo #1` em vez de `Meta #5`! (**DELTA D-F9-7**).
3. **Compatibilidade M2↔M3 (`BscModule`, `OkrCascadeMindMap`, `GoalsModule`, `ActionPlansModule`, `App.tsx`)**:
   - Chamadores atuais em M2 (`src/modules/BscModule.tsx:1812-1824` e `src/components/OkrCascadeMindMap.tsx:954-966`) passam `open={...}` e `onNavigateToParentTab={...}`. Manter ambos suportados preserva 100% de retrocompatibilidade.
   - `src/modules/GoalsModule.tsx` (`68-77`, `162-190`) e `src/modules/ActionPlansModule.tsx` (`45-50`, `140-163`) já carregam `objectives`, `goals`, `actions`, `indicators` e `responsibles` da empresa ativa, compatíveis diretamente com as props opcionais de `ParentItemDetailModal`.
   - **Nota importante de contrato para M3 (`src/App.tsx:511-537`)**: hoje `App.tsx` não passa `usarBsc={activeUsarBsc}` para `GoalsModule` nem para `ActionPlansModule`. Como `resolveModuleNavigation('strategy', true)` (`src/utils/navigation.ts:238-283`) mantém `'strategy'` em vez de redirecionar para `'bsc'`, M3 deverá passar `usarBsc={activeUsarBsc}` (e handlers de `NavigationIntent`) para `GoalsModule` e `ActionPlansModule` para que o botão `"Ir para aba de Objetivos"` do `ParentItemDetailModal` navegue corretamente para `'bsc'` quando `company.usarBsc === true`.

---

## 2. Logic Chain

1. A partir da leitura linha a linha de `ParentItemDetailModal.tsx` e do grep no arquivo, confirmou-se ausência total de `priority`/`prioridade`, `data-testid`, `isOpen` e `onNavigateToTab`, além de omissão do campo explícito `fonte de progresso` e da exibição de `linkedIndicator` fora do ramo `increase`/`decrease`.
2. Pelo rastreio de estado em `ParentItemDetailModal.tsx:434-478` e `772-784`, concluiu-se que `historyState` persiste após `open` virar `false`, reativando o stack antigo sempre que o mesmo `rootItemKey` é reaberto.
3. Pelo exame dos chamadores (`BscModule.tsx`, `OkrCascadeMindMap.tsx`) e futuros consumidores M3 (`GoalsModule.tsx`, `ActionPlansModule.tsx`, `App.tsx`), concluiu-se que tornar `open`/`isOpen` opcionais (com fallback `open ?? isOpen`) e `onNavigateToTab`/`onNavigateToParentTab` equivalentes (`onNavigateToTab ?? onNavigateToParentTab`) garante zero regressão em M2 e aderência integral aos contratos M3.
4. Pelo baseline `npm run lint && npm test` (executado diretamente), confirmou-se que a base atual compila e passa 102/102 testes antes dos ajustes da Iteração 3.

---

## 3. Caveats

- Investigação estritamente somente-leitura: nenhum arquivo de código foi editado neste turno.
- O comportamento de renderização DOM completa do modal (`createPortal`) não possui suíte React/JSDOM no `npm test` atual (`package.json:13` executa testes unitários/integração via `tsx --test`); os helpers puros de `ParentItemDetailModal.tsx` podem ser testados em `tsx --test` e o fluxo visual completo será exercitado em browser no E2E / M4.
- Nota informativa (não requer mudança se o comportamento atual for desejado): quando `fetchError` ocorre em um recurso auxiliar (ex.: `/responsibles`) mesmo que o item principal já tenha sido recebido via props, a linha `1020` exibe o card de erro com botão `"Tentar novamente"` em vez de exibir o item sem responsável. Isso garante erro explícito e retry determinístico.

---

## 4. Conclusion — Checklist Exato de Deltas para o Worker (Iteração 3)

### O que JÁ está pronto em `src/components/ParentItemDetailModal.tsx`
- Exibição de Objetivo (nome, perspectiva, status, progresso consolidado %, responsável, vigência/prazo, descrição/justificativa/iniciativas, lista clicável de Metas/KRs vinculadas, lista de ações diretas).
- Exibição de Meta/KR (nome, tipo PT-BR, Objetivo pai clicável, valores por tipo para todos os 5 `GoalType`s, progresso %, status, tarefas vinculadas com `Indicador-alvo`, responsável, vigência/prazo).
- Fallback fetch robusto (`currentScope`, `attemptState`, `Promise.allSettled`, `mergeById`, loading skeleton, error + retry, empty/not-found state).
- Acessibilidade: `Escape` capture + `stopImmediatePropagation`, focus trap (`Tab`/`Shift+Tab`), restore de foco (com `skipFocusRestoreRef` na navegação), clique no backdrop e botão explícito `Fechar`.

### Deltas Pontuais Obrigatórios em `src/components/ParentItemDetailModal.tsx`
1. **D-F9-1 (Prioridade em Objetivo e Meta)**:
   - Adicionar mapa `PRIORITY_LABELS` (`critica: 'Crítica'`, `alta: 'Alta'`, `media: 'Média'`, `baixa: 'Baixa'`) e `PRIORITY_BADGE`.
   - Exibir badge/rótulo de **Prioridade** no cabeçalho/metadados do Objetivo (`objectiveVm.objective.priority`) — e também da Meta (`goalVm.goal.priority`) para consistência.
2. **D-F9-2 (Fonte de progresso explícita em Meta/KR)**:
   - Exibir explicitamente a fonte de progresso em PT-BR no modo `goal` (usando `isActivityDrivenGoal(goalVm.goal, goalVm.summary.activitiesTotal)` ou `goalVm.goal.progressSource`): ex. `"Fonte: Atividades 5W2H (automático)"` vs `"Fonte: Indicador numérico (métrica)"`.
3. **D-F9-3 (Indicador vinculado em todos os tipos métricos/percentuais + `done/total` explícito em `target_percent`)**:
   - Exibir `Indicador vinculado: {goalVm.linkedIndicator.name}` sempre que `goalVm.linkedIndicator` existir (cobrindo também `target_range` e `target_percent`, não apenas `increase`/`decrease`).
   - Em `target_percent`, exibir explicitamente a contribuição das tarefas `done/total` (ex.: `Contribuição das tarefas: {done}/{total} concluídas · média {avg}%`) quando houver tarefas vinculadas (ou nota informativa coerente).
   - Em `orphanActions` do Objetivo (linha `1252`), usar `act.dueDate || act.whenDate` com fallback consistente igual à lista de tarefas da Meta.
4. **D-F9-4 (Contrato `onNavigateToTab` + retrocompatibilidade `onNavigateToParentTab`)**:
   - Em `ParentItemDetailModalProps`: adicionar `onNavigateToTab?: (targetModule: NavModule, itemId: number) => void;` mantendo `onNavigateToParentTab?: (targetModule: NavModule, itemId: number) => void;`.
   - Resolver `const navigateCallback = onNavigateToTab ?? onNavigateToParentTab;`.
   - Usar `navigateCallback?.(navIntent.targetModule, activeItem.id)` em `handleNavigateToTab` e `{navigateCallback && (...)}` no botão `"Ir para aba de Objetivos"` / `"Ir para aba de Metas"`.
5. **D-F9-5 (Contrato `open` + `isOpen`)**:
   - Em `ParentItemDetailModalProps`: trocar `open: boolean` por `open?: boolean; isOpen?: boolean;`.
   - Computar `const modalOpen = open !== undefined ? open : Boolean(isOpen);` e substituir todas as leituras/dependências internas de `open` por `modalOpen`.
6. **D-F9-6 (`data-testid`s e labels claros em português)**:
   - Adicionar `data-testid`s estáveis nos elementos principais:
     - `parent-item-detail-backdrop`, `parent-item-detail-modal`, `parent-item-detail-title`, `parent-item-detail-close-icon`, `parent-item-detail-back-btn`, `parent-item-detail-priority`, `parent-item-detail-progress`, `parent-item-detail-progress-source`, `parent-item-detail-parent-objective-btn`, `parent-item-detail-linked-goals`, `parent-item-detail-linked-tasks`, `parent-item-detail-loading`, `parent-item-detail-error`, `parent-item-detail-retry-btn`, `parent-item-detail-not-found`, `parent-item-detail-close-btn`, `parent-item-detail-navigate-btn`.
7. **D-F9-7 (Bug residual de reset de `historyState`)**:
   - Chamar `setHistoryState({ rootKey: 'closed', stack: [] });` dentro do `useEffect` quando `!modalOpen` (linha `460-469`) e quando `companyId` muda (linha `471-478`), impedindo que reabrir o mesmo `item` após drill-down abra no item do histórico anterior.

---

## 5. Verification Method

1. **Baseline já verificado neste turno**:
   - `npm run lint && npm test` → `tsc --noEmit` exit `0`; `tsx --test` `102 pass, 0 fail`.
2. **Como verificar após as edições do Worker (Iteração 3)**:
   - Executar na raiz do projeto:
     ```bash
     npm run lint && npm run build && npm test
     ```
     Esperado: exit code `0` em todos os comandos.
   - Inspecionar `src/components/ParentItemDetailModal.tsx` confirmando:
     - `open?: boolean; isOpen?: boolean;` e `onNavigateToTab?: ...; onNavigateToParentTab?: ...;` em `ParentItemDetailModalProps`.
     - Exibição de `priority` em Objetivo (e Meta), `progressSource` em Meta, `linkedIndicator` em `target_range`/`target_percent`, presença de `data-testid="parent-item-detail-modal"` / `parent-item-detail-navigate-btn` / `parent-item-detail-close-btn`, e `setHistoryState({ rootKey: 'closed', stack: [] })` nos efeitos de reset.
   - **Condição de invalidação**: erro de tipo em `BscModule.tsx` ou `OkrCascadeMindMap.tsx`, ausência de `onNavigateToTab` ou `isOpen`, ausência de prioridade/fonte de progresso/indicador em `target_range` ou `target_percent`, ou regressão no fallback fetch / `historyState`.
