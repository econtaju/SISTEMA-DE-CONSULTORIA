# Handoff Report — Explorer 2 (Foco F8: `BscModule.tsx` e `OkrCascadeMindMap.tsx` — M2 Iteração 3)

**Resumo:** A maior parte de F8 já está implementada no workspace (`quickKrModal` com os 4 tipos de meta e `BrNumericInput`, seção de objetivos sem perspectiva na aba `map`, `OkrCascadeMindMap.tsx` com clique em nós, `orphanActions`, metas órfãs e criação vinculada, além de `focusObjectiveId` e `onDataChanged`). O principal gap concreto para fechar F8 em `BscModule.tsx` está no contrato de props opcionais do **Item 3** (`onFocusObjectiveHandled`, `onNavigateToGoals`, `onNavigateToActions` ainda ausentes em `BscModuleProps` e no roteamento de navegação), além de decisões pontuais sobre suporte opcional a `target_range` e editabilidade/opcionalidade de `objectiveId` no `quickKrModal`.

---

## 1. Observation

### 1.1 `quickKrModal` em `src/modules/BscModule.tsx`
- **Tipos de meta (`src/modules/BscModule.tsx:59`, `1521-1578`)**:
  - `type QuickKrGoalType = 'increase' | 'decrease' | 'task_indicator' | 'target_percent';` (`BscModule.tsx:59`).
  - O `SearchableSelect` `"Tipo de meta (KR)"` (`BscModule.tsx:1521-1578`) oferece exatamente os 4 tipos principais: `'increase'` (`Aumentar (adição)`), `'decrease'` (`Diminuir (redução)`), `'task_indicator'` (`Alcançar indicador de tarefa específico`) e `'target_percent'` (`Alcançar porcentagem específica (objetivo X%)`).
  - **Não** inclui o 5º tipo legado `'target_range'` (`Faixa ideal`) nem os campos `rangeMin`/`rangeMax` no estado `quickKrModal` (`145-177`) ou no payload `POST /api/companies/:companyId/goals` (`641-660`). Em `src/types.ts:785-790` e `server/routes.ts:3665-3670, 4179-4193`, `'target_range'`, `rangeMin` e `rangeMax` são suportados.
- **`BrNumericInput` e ausência de `<input type="number">` (`BscModule.tsx:1618-1671`, `545-561`)**:
  - Verificação via `grep -n "<input" src/modules/BscModule.tsx src/components/OkrCascadeMindMap.tsx` e `grep -nE 'type="number"'`: **zero** `<input type="number">` em ambos os arquivos.
  - `BrNumericInput` é utilizado para:
    - `Valor inicial (linha de base)` (`1618-1626`, `allowEmpty={false}`)
    - `Valor alvo desejado *` / `Valor alvo reduzido *` (`1627-1640`, `allowEmpty={false}`)
    - `Quantidade alvo de tarefas concluídas (opcional)` (`1647-1654`, `unit="integer"`, `allowEmpty={true}`)
    - `Porcentagem alvo (X%) *` (`1664-1671`, `unit="percent"`, `decimals={0}`, `allowEmpty={false}`)
  - `handleSaveQuickKr` (`545-561`) ainda bloqueia salvamento se houver `input[inputmode="decimal"]` aberto sem confirmação.
- **Indicador opcional, `trackingMode`, datas, responsável e `objectiveId`**:
  - Indicador opcional disponível para `increase`/`decrease` (`1583-1601`) e para `target_percent` (`1672-1691`, alternando `progressSource` entre `'metric'` e `'activities'` e ajustando `trackingMode` via `inferDefaultTrackingMode`).
  - `trackingMode` (`snapshot` | `cumulative` | `average`) disponível em `1602-1614`; `startDate` e `dueDate` via `DatePickerCalendar` em `1700-1711`; `ResponsibleSelect` em `1713-1722`.
  - `objectiveId` é preenchido por `openQuickKr(objectiveId)` (`497-515`), exibido apenas no `subtitle` do `Modal` (`1481-1485`), validado com `if (!quickKrModal.objectiveId) return;` (`568`) e enviado no payload (`643`). **Não há** seletor dentro do modal para trocar ou limpar `objectiveId`.

### 1.2 Aba `map` de `src/modules/BscModule.tsx`
- Em `BscModule.tsx:730-737`:
  - `knownPerspectives` contém as 4 chaves de `BSC_PERSPECTIVES`.
  - `uncategorizedObjs = objectives.filter((o) => !o.perspective || !knownPerspectives.has(o.perspective))`.
- Em `BscModule.tsx:1027-1058` (dentro de `{activeTab === 'map' && ...}`):
  - Renderiza seção dedicada `"Objetivos sem perspectiva definida"` quando `uncategorizedObjs.length > 0`, com botão `+ Adicionar objetivo` (`openCreateObj('')`) e `uncategorizedObjs.map((obj) => renderObjectiveCard(obj, '#64748B'))`.
  - Cada card gerado por `renderObjectiveCard` possui `data-objective-id={obj.id}` (`763`).

### 1.3 Props opcionais de `src/modules/BscModule.tsx`, `focusObjectiveId` e `onDataChanged`
- Assinatura atual de `BscModuleProps` (`BscModule.tsx:46-57`):
  ```ts
  interface BscModuleProps {
    company: Company;
    mode: 'strategy' | 'bsc';
    onCompanyUpdated: () => Promise<void>;
    onNavigateModule?: (mod: 'bsc' | 'goals' | 'actions') => void;
    focusObjectiveId?: number | null;
    onConsumeFocusObjective?: () => void;
    onDataChanged?: () => void;
    onNavigateWithIntent?: (intent: NavigationIntent) => void;
    initialSubTab?: BscSubTab | null;
    onConsumeInitialSubTab?: () => void;
  }
  ```
- **Ausentes em `BscModuleProps`**:
  - `onFocusObjectiveHandled?: () => void`
  - `onNavigateToGoals?: (opts?: { objectiveId?: number; createForObjectiveId?: number }) => void`
  - `onNavigateToActions?: (opts?: { objectiveId?: number; goalId?: number; createForObjectiveId?: number; createForGoalId?: number }) => void`
- **Roteamento de navegação (`BscModule.tsx:216-233`, `873-883`, `1237-1247`)**:
  - `navigateIntent` (`216-233`) só verifica `onNavigateWithIntent` e `onNavigateModule`.
  - O botão `Gerenciar Metas` (`873`) e o botão `5W2H` (`1237`) usam a guarda `{(onNavigateWithIntent || onNavigateModule) && (...)}` — ou seja, não renderizam se apenas `onNavigateToGoals` ou `onNavigateToActions` forem passados.
  - Em `src/App.tsx:493-509`, `BscModule` atualmente recebe apenas `company`, `mode`, `onCompanyUpdated` e `onNavigateModule`.
- **Comportamento de `focusObjectiveId` (`BscModule.tsx:310-344`, `763-765`, `1172-1174`)**:
  - Quando `focusObjectiveId` e `dataLoaded` são verdadeiros (`336-344`):
    - Se o objetivo não existe em `objectives`: chama apenas `onConsumeFocusObjective?.()` (`339`).
    - Se existe: chama `focusObjectiveInView(focusObjectiveId)` (troca da aba `'cascade'` para `'map'` ou `'planning'` se necessário, seta `highlightedObjectiveId` por 4000ms aplicando `ring-2 ring-amber-500`, e faz `scrollIntoView` após `90ms`) e chama apenas `onConsumeFocusObjective?.()` (`343`).
    - **Não chama** `onFocusObjectiveHandled?.()`.
- **Chamadas a `onDataChanged?.()`**:
  - `handleSaveObj` (criar/editar objetivo): chama `onDataChanged?.()` na linha `435`.
  - `handleDeleteObj` (arquivar/excluir objetivo): chama `onDataChanged?.()` na linha `446`.
  - `handleSaveQuickKr` (criar KR): chama `onDataChanged?.()` na linha `665`.
  - `handleSaveQuickAction` (criar ação rápida): chama `onDataChanged?.()` na linha `705`.
  - (Observação menor: `saveIdentity` em `354-365`, `handleCreateRelation` em `452-478` e `handleDeleteRelation` em `480-487` não chamam `onDataChanged?.()`.)

### 1.4 `src/components/OkrCascadeMindMap.tsx`
- **Clique nos nós (`OkrCascadeMindMap.tsx:612-622`, `954-1096`)**:
  - `level === 'objective'`: chama `openObjectiveDetail(d.entityId)` (`596-602`), disparando `onInspectObjective` (passado por `BscModule` em `1076`) ou abrindo `ParentItemDetailModal` interno (`954-966`).
  - `level === 'key_result'`: chama `openGoalDetail(d.entityId)` (`604-610`), disparando `onInspectGoal` (`BscModule.tsx:1077`) ou abrindo `ParentItemDetailModal` interno.
  - `level === 'activity'`: abre o Modal de resumo da atividade (`969-1096`) com progresso, responsável, prazo, links clicáveis para `Meta/KR` (`1052-1065`) e `Objetivo` (`1066-1080`) e botão `"Abrir em Planos de Ação (5W2H)"` (`985-1001`).
- **Ações diretas do objetivo (`orphanActions`) (`274-366`, `690-699`)**:
  - Insere nós de ação direta (`isDirectObjectiveAction: true`, badge `"Ação direta"`, aresta tracejada `#0ea5e9` ligando `obj-${obj.id}` → `act-${act.id}`) evitando colisões verticais (deslocamento por `ROW_HEIGHT`) e respeitando `responsibleFilter` e `collapsedIds`.
- **Metas órfãs (`368-547`)**:
  - Quando `perspectiveFilter === 'all'`, agrupa metas com `g.objectiveId == null || !objectiveIds.has(g.objectiveId)` sob o nó `'group-orphan-goals'` (`"Metas independentes (sem objetivo)"`), conectando seus KRs e atividades e respeitando `responsibleFilter` e `collapsedIds`.
- **Criação vinculada (`754-792`)**:
  - Nó `objective`: botões `+ KR` (`onQuickCreateKr(d.entityId!)`) e `+ Ação` (`onQuickCreateAction(null, d.entityId!)`), ambos com `e.stopPropagation()` e `nodrag`.
  - Nó `key_result`: botão `+ Ação` (`onQuickCreateAction(d.entityId!, d.parentObjectiveId ?? null)`), com `e.stopPropagation()` e `nodrag`.
  - Integrado a `BscModule.tsx:1072-1073`, onde abre `quickKrModal` / `quickActionModal`, persiste na API, recarrega dados e chama `onDataChanged?.()`.
- **Observação menor de UX**:
  - Quando `+ Ação` é clicado em uma meta órfã (`parentObjectiveId: null`), `BscModule.tsx:1735-1739` exibe `subtitle` `undefined` no `quickActionModal` (em vez de `Meta/KR: <nome>`), embora a criação funcione normalmente (`BscModule.tsx:678` aceita `goalId !== null` com `objectiveId === null`).

---

## 2. Logic Chain

1. Comparando `src/modules/BscModule.tsx` com o contrato exigido para F8 na Iteração 3:
   - O **Item 2** (aba `map` exibindo objetivos sem perspectiva) está 100% atendido (`730-737`, `1027-1058`).
   - O **Item 4** (`OkrCascadeMindMap.tsx`) está funcionalmente atendido em clique de nós, `orphanActions`, metas órfãs e criação vinculada (`274-547`, `596-640`, `754-792`, `954-1096`).
   - O **Item 1** (`quickKrModal`) atende integralmente os 4 tipos (`increase`, `decrease`, `task_indicator`, `target_percent`), uso exclusivo de `BrNumericInput`, indicador opcional, `trackingMode`, datas, responsável e vínculo com `objectiveId`; restam apenas duas extensões **opcionais** conforme escopo desejado pelo M2/Worker: (a) incluir `'target_range'` + `rangeMin`/`rangeMax` via `BrNumericInput`, e (b) tornar `objectiveId` selecionável/opcional no formulário do `quickKrModal`.
   - O **Item 3** apresenta **deltas objetivos de contrato** em `BscModuleProps`: `onFocusObjectiveHandled`, `onNavigateToGoals` e `onNavigateToActions` ainda não existem na interface nem no roteamento/renderização condicional dos botões (`46-57`, `216-233`, `336-344`, `873`, `1237`).
2. Como `src/App.tsx` (ownership de M3) hoje só passa `company`, `mode`, `onCompanyUpdated` e `onNavigateModule`, todas as novas props em `BscModuleProps` devem permanecer opcionais para manter 100% de retrocompatibilidade imediata no build atual e desbloquear M3.

---

## 3. Caveats

- Investigação estritamente de leitura; nenhum arquivo de código-fonte foi alterado e nenhum teste foi executado por este Explorer.
- Não foi inspecionado o comportamento visual em navegador (apenas análise estática completa de `BscModule.tsx`, `OkrCascadeMindMap.tsx`, `ParentItemDetailModal.tsx`, `navigation.ts`, `okrCascadeEngine.ts`, `types.ts`, `App.tsx` e `server/routes.ts`).
- Quanto a `target_range` e `objectiveId` editável no `quickKrModal`, `SCOPE.md:10` e `PROJECT.md:36` mencionam "suporte aos 4 tipos de meta" e "vinculada ao Objetivo", enquanto o dispatch pergunta explicitamente "mais opção/suporte `target_range` se aplicável" e "editável/opcional caso desejado no modal". Por isso, ambos são classificados separadamente como **deltas opcionais/recomendados**, enquanto os gaps do Item 3 são **deltas necessários** para conformidade literal da interface.

---

## 4. Conclusion

### Requisitos já prontos (sem necessidade de alteração)
1. **Aba `map` de `BscModule.tsx`**: exibe objetivos sem perspectiva em seção dedicada `"Objetivos sem perspectiva definida"` (`730-737`, `1027-1058`).
2. **Núcleo de `quickKrModal` (`BscModule.tsx`)**: suporta os 4 tipos (`increase`, `decrease`, `task_indicator`, `target_percent`), usa `BrNumericInput` sem nenhum `<input type="number">`, permite indicador opcional, `trackingMode`, `initialValue`, `targetValue`, `targetPercent`, `targetTaskCount`, datas, responsável e mantém `objectiveId` vinculado (`59`, `543-669`, `1521-1722`).
3. **`focusObjectiveId` (comportamento visual) e `onDataChanged` em `BscModule.tsx`**: destaca/rola para o objetivo focado saindo da subaba `cascade` (`310-344`) e chama `onDataChanged?.()` após criar/editar/excluir objetivos, KRs e ações rápidas (`435`, `446`, `665`, `705`).
4. **`OkrCascadeMindMap.tsx`**: nós clicáveis para detalhes/navegação (Objetivo, KR, Tarefa + vínculos superiores no modal de tarefa), exibição de `orphanActions` e metas órfãs (`group-orphan-goals`), e botões funcionais `+ KR` / `+ Ação` (`274-547`, `596-640`, `754-792`, `954-1096`).

### Deltas pontuais para o Worker nesta Iteração 3
1. **[Obrigatório — Contrato `BscModuleProps` / `focusObjectiveId`] (`src/modules/BscModule.tsx:46-57`, `336-344`)**:
   - Adicionar `onFocusObjectiveHandled?: () => void;` em `BscModuleProps` e desestruturar na assinatura do componente.
   - No `useEffect` de `focusObjectiveId` (`336-344`), chamar `onFocusObjectiveHandled?.()` além de `onConsumeFocusObjective?.()` (tanto no retorno antecipado quando o objetivo não for encontrado quanto após `focusObjectiveInView(focusObjectiveId)`).
2. **[Obrigatório — Contrato `onNavigateToGoals` / `onNavigateToActions`] (`src/modules/BscModule.tsx:46-57`, `216-233`, `873`, `1237`)**:
   - Adicionar em `BscModuleProps`:
     - `onNavigateToGoals?: (opts?: { objectiveId?: number; createForObjectiveId?: number }) => void;`
     - `onNavigateToActions?: (opts?: { objectiveId?: number; goalId?: number; createForObjectiveId?: number; createForGoalId?: number }) => void;`
   - Atualizar `navigateIntent` (`216-233`) para, quando `onNavigateWithIntent` não estiver definido (ou integrando ambos sem duplicar chamadas):
     - se `intent.targetModule === 'goals'` e `onNavigateToGoals` existir → chamar `onNavigateToGoals({ objectiveId: intent.createForObjectiveId, createForObjectiveId: intent.createForObjectiveId })` (ou se `onNavigateToGoals` não existir, cair no `onNavigateModule?.('goals')`).
     - se `intent.targetModule === 'actions'` e `onNavigateToActions` existir → chamar `onNavigateToActions({ objectiveId: intent.createForObjectiveId, goalId: intent.createForGoalId, createForObjectiveId: intent.createForObjectiveId, createForGoalId: intent.createForGoalId })` (senão cair no `onNavigateModule?.('actions')`).
   - Atualizar as guardas de renderização dos botões:
     - `BscModule.tsx:873`: `{(onNavigateWithIntent || onNavigateToGoals || onNavigateModule) && (`
     - `BscModule.tsx:1237`: `{(onNavigateWithIntent || onNavigateToActions || onNavigateModule) && (`
3. **[Opcional / Recomendado se aplicável no M2] (`src/modules/BscModule.tsx` — `quickKrModal`)**:
   - **Suporte a `target_range` (`rangeMin`/`rangeMax`)**: caso desejado alinhar com os 5 valores de `GoalType` (`src/types.ts:785-790`), estender `QuickKrGoalType` com `'target_range'`, adicionar `rangeMin: number | null` e `rangeMax: number | null` ao estado `quickKrModal`, renderizar 2 `BrNumericInput` (`Mínimo da faixa *` e `Máximo da faixa *`) quando `goalType === 'target_range'`, validar `rangeMin < rangeMax` (ou `<=`) em `handleSaveQuickKr` e enviar `direction: 'target_range'`, `rangeMin`, `rangeMax` no `POST /goals`.
   - **`objectiveId` editável/opcional no `quickKrModal`**: caso desejado permitir alterar/limpar o objetivo pai dentro do modal, adicionar um `SearchableSelect` `"Objetivo estratégico pai (opcional)"` em `#quick-kr-form` e remover o `if (!quickKrModal.objectiveId) return;` de `568` (ajustando também a mensagem de toast de sucesso em `662` quando `objectiveId` for `null`).
4. **[Menor / Opcional de UX] (`src/modules/BscModule.tsx:1735-1739`, `354-365`, `452-487`)**:
   - No `subtitle` do `quickActionModal` (`1735-1739`), quando `quickActionModal.objectiveId` for `null` e `quickActionModal.goalId` estiver preenchido (ação rápida em meta órfã vinda do `OkrCascadeMindMap`), exibir `Key Result: ${goals.find((g) => g.id === quickActionModal.goalId)?.name ?? ''}`.
   - Avaliar chamar `onDataChanged?.()` também em `saveIdentity`, `handleCreateRelation` e `handleDeleteRelation` se desejado.

---

## 5. Verification Method

1. Inspecionar os arquivos após a edição do Worker:
   - `src/modules/BscModule.tsx`: confirmar em `BscModuleProps` a presença de `onFocusObjectiveHandled`, `onNavigateToGoals`, `onNavigateToActions` (mantendo `onConsumeFocusObjective`, `onNavigateWithIntent`, `onNavigateModule`, `onDataChanged`, `focusObjectiveId`), confirmar chamada em `useEffect` de `focusObjectiveId`, confirmar `navigateIntent` e guardas das linhas `873` e `1237`.
   - `grep -nE 'type="number"' src/modules/BscModule.tsx src/components/OkrCascadeMindMap.tsx` deve retornar vazio.
2. Rodar as verificações do projeto na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
   - `npm run lint` (`tsc --noEmit` — exit 0, validando compatibilidade com `src/App.tsx`, `src/components/OkrCascadeMindMap.tsx` e `src/components/ParentItemDetailModal.tsx`)
   - `npm run build` (`vite build` — exit 0)
   - `npm test` (suíte completa — exit 0)
3. **Condição de invalidação**: qualquer erro de tipo em `src/App.tsx` (que ainda não passa `onNavigateToGoals`/`onNavigateToActions`/`onFocusObjectiveHandled`), falha em `npm run lint`/`npm run build`, ou quebra de clique/criação vinculada em `OkrCascadeMindMap.tsx`.
