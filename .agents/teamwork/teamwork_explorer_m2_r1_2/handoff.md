# Handoff Report — Explorer 2 (M2 Iteração 1 · Foco F8)

**Data:** 2026-12-04T01:18:00Z  
**Agente:** `teamwork_explorer_m2_r1_2`  
**Escopo:** F8 (`src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`), contrato de tipos/motor M1 (`src/types.ts`, `src/utils/okrCascadeEngine.ts`), componentes UI (`BrNumericInput.tsx`, `SearchableSelect.tsx`, `ResponsibleSelect.tsx`) e endpoints backend (`server/routes.ts`, `server/okrRoutes.ts`).

**Resumo Executivo:**  
`BscModule.tsx` hoje bloqueia a subaba `Mapa de Cascata OKR` quando `!company.usarBsc || mode === 'strategy'`, oculta objetivos sem perspectiva (`!o.perspective`) na aba `map`, possui `quickKrModal` incompatível com os 4 tipos de meta (usando `<input type="number">` e hardcodando `initialValue: 0, currentValue: 0`), e não dispara `onDataChanged` nem aceita `focusObjectiveId` / `NavigationIntent`. Em paralelo, `OkrCascadeMindMap.tsx` consome `buildOkrCascadeFlowGraph` (M1, imutável em M2) que omite metas órfãs (`!g.objectiveId`) e ações diretas (`orphanActions`), além de não abrir detalhes ao clicar nos nós — ambos os gaps são 100% resolvíveis na camada de apresentação de `OkrCascadeMindMap.tsx` + `ParentItemDetailModal.tsx`.

---

## 1. Observation

### 1.1 `src/modules/BscModule.tsx` — Estado Atual Verificado
- **Props atuais (`src/modules/BscModule.tsx:33-38`):**
  ```ts
  interface BscModuleProps {
    company: Company;
    mode: 'strategy' | 'bsc';
    onCompanyUpdated: () => Promise<void>;
    onNavigateModule?: (mod: 'bsc' | 'goals' | 'actions') => void;
  }
  ```
- **Chamadores em `src/App.tsx:491-510`:**
  - `case 'strategy'` (`491-500`): `<BscModule key={...} company={activeCompany} mode="strategy" onCompanyUpdated={() => loadCompanies(activeCompany.id)} onNavigateModule={(m) => navigateTo(m)} />`
  - `case 'bsc'` (`501-510`): `<BscModule key={...} company={activeCompany} mode={activeCompany.usarBsc ? 'bsc' : 'strategy'} onCompanyUpdated={() => loadCompanies(activeCompany.id)} onNavigateModule={(m) => navigateTo(m)} />`
- **Inicialização e exibição de `activeTab` (`src/modules/BscModule.tsx:71-73, 147-168, 435-455`):**
  - Estado inicial (`71-73`): `useState<'map' | 'cascade' | 'planning'>(mode === 'strategy' ? 'planning' : 'map')`.
  - Efeito (`147-153`): força `'planning'` sempre que `!company.usarBsc`, ou `mode === 'strategy' ? 'planning' : 'map'` quando `company.usarBsc` é `true`.
  - Seletor de abas (`435-455`): só renderiza quando `company.usarBsc && mode === 'bsc'`, mostrando apenas `'map'` (`Mapa estratégico`) e `'cascade'` (`Cascata BSC`). Não há acesso à aba `'cascade'` quando `mode === 'strategy'` ou `!company.usarBsc`, nem acesso a `'planning'` quando `mode === 'bsc'`.
  - **Bug de race identificado na escuta de `bph:bsc-tab` (`src/modules/BscModule.tsx:161-168` vs `src/modules/AppShell.tsx:280-285, 312-317`):** `AppShell` chama `onChangeModule('bsc')` e dispara `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: 'cascade' }))` sincronamente no mesmo tick. Quando `BscModule` estava desmontado (usuário vindo de `goals`, `actions`, etc., com `lazy()`/`startTransition`), o listener em `BscModule` ainda não existia no momento do evento, e o `useEffect([mode, company.usarBsc])` inicializa `activeTab` para `'map'`.
- **Objetivos sem perspectiva na aba `map` (`src/modules/BscModule.tsx:480-632, 811-821`):**
  - Linha `482-483`: itera apenas `BSC_PERSPECTIVES` (`'financeira' | 'clientes' | 'processos' | 'aprendizado'`) com `objectives.filter((o) => o.perspective === persp.key)`.
  - Linha `211` (`openCreateObj`): define `defaultPersp = persp !== undefined ? persp : company.usarBsc ? 'financeira' : ''`.
  - Linha `817-820`: o formulário permite `value: ''` (`'Sem perspectiva (opcional)'`).
  - Logo, qualquer objetivo com `!o.perspective` (`''`) fica invisível na aba `map`.
- **`quickKrModal` atual (`src/modules/BscModule.tsx:82-100, 337-348, 363-390, 983-1071`):**
  - Campos atuais: `objectiveId`, `name`, `progressSource` (`'metric' | 'activities'`), `targetValue` (`string`, usando `<input type="number" step="any">` na linha `1044` — viola regra Section 11 do `BrNumericInput`), `ownerName`, `responsibleId`, `dueDate`.
  - Payload atual (`369-382`): envia `initialValue: 0`, `currentValue: 0`, `targetValue: progressSource === 'activities' ? 100 : Number(quickKrModal.targetValue) || 100`.
  - Faltam: `goalType`, `direction`, `indicatorId`, `initialValue` (via `BrNumericInput`), `targetPercent`, `targetTaskCount`, `trackingMode`, `startDate`, suporte a `BrNumericInput` em todos os campos numéricos, e chamada a `onDataChanged?.()`.
  - **Bug grave no payload atual para redução:** enviar `currentValue: 0` fixo em metas `decrease` (ex.: `initialValue: 50`, `targetValue: 10`) faria `calculateGoalProgress` (`src/utils/analyticsEngine.ts:151`) retornar `100%` (`atingida`) imediatamente!
- **`quickActionModal` atual (`src/modules/BscModule.tsx:103-121, 350-361, 392-417, 1074-1130`):**
  - `openQuickAction(goalId: number, objectiveId: number | null)` (`350`) e `handleSaveQuickAction` (`394`) exigem `quickActionModal.goalId` (`if (!quickActionModal.title.trim() || !quickActionModal.goalId) return`), impedindo criação rápida de ação direta vinculada apenas a `objectiveId` (sem `goalId`), e não chamam `onDataChanged?.()`.
- **Mutacões sem `onDataChanged`:** `handleSaveObj` (`276`), `handleDeleteObj` (`286`), `handleSaveQuickKr` (`386`) e `handleSaveQuickAction` (`413`) chamam `await loadData()`, mas não notificam `App.tsx` via `onDataChanged?.()`.
- **Código morto pré-existente observado:** `ChevronDown`, `ChevronRight` (`4-5`) e `expandedKeys`/`setExpandedKeys` (`140-145`) não são usados em `BscModule.tsx`.

### 1.2 `src/components/OkrCascadeMindMap.tsx` — Estado Atual Verificado
- **Props (`src/components/OkrCascadeMindMap.tsx:39-47`):**
  ```ts
  interface OkrCascadeMindMapProps {
    objectives: StrategicObjective[];
    goals: Goal[];
    actions: ActionPlan[];
    responsibles: CompanyResponsible[];
    onQuickCreateKr: (objectiveId: number) => void;
    onQuickCreateAction: (goalId: number, objectiveId: number | null) => void;
    onNavigateModule?: (mod: 'bsc' | 'goals' | 'actions') => void;
  }
  ```
- **Consumo de `buildOkrCascadeFlowGraph` (`src/components/OkrCascadeMindMap.tsx:132-141` e `src/utils/okrCascadeEngine.ts:342-566`):**
  - `OkrCascadeMindMap` filtra apenas `objectives` (`filteredObjectives`, linhas `105-130`) por `perspectiveFilter` (`'all' | BscPerspectiveKey`) e `responsibleFilter` (checando `o`, `childGoals` e `childActions`).
  - Passa `{ objectives: filteredObjectives, goals, actions, collapsedIds }` para `buildOkrCascadeFlowGraph`.
  - **O que `buildOkrCascadeFlowGraph` (`okrCascadeEngine.ts:379-565`) faz e NÃO faz:**
    1. Mapeia `o.perspective || 'processos'` para uma das 4 perspectivas (`380`).
    2. Itera apenas `objSummary.keyResults` (`397-494`). **Ignora `objSummary.orphanActions`** (`a.objectiveId === obj.id && (!a.goalId || !objGoals.some(g => g.id === a.goalId))`).
    3. **Ignora completamente metas órfãs** (`!g.objectiveId`, ou `g.objectiveId` não pertencente a nenhum objetivo em `filteredObjectives`) e suas ações vinculadas (`a.goalId === g.id`).
    4. Usa colunas fixas `COL_X = { perspective: 40, objective: 340, key_result: 690, activity: 1040 }` e `ROW_HEIGHT = 112` (`370-377`).
    5. IDs gerados: `persp-${persp.key}`, `obj-${obj.id}`, `kr-${kr.goal.id}`, `act-${act.id}`.
- **Interatividade dos nós (`src/components/OkrCascadeMindMap.tsx:143-280, 378-392`):**
  - `NodeCard` tem handles `target` (exceto `perspective`) e `source` (exceto `activity`), e botões com `e.stopPropagation()` + `className="nodrag"` (`+ KR`, `+ Ação`, `toggleCollapse`).
  - `<ReactFlow>` (`379-388`) não recebe `onNodeClick`. Clicar no card não abre detalhes nem navega.
  - `collapseAll` (`294-299`) adiciona `obj-${o.id}` e `kr-${g.id}` em `collapsedIds`.

### 1.3 Contrato de Tipos & Motor M1 (`src/types.ts`, `src/utils/okrCascadeEngine.ts`)
- `GoalType` (`src/types.ts:785-790`): `'increase' | 'decrease' | 'task_indicator' | 'target_percent' | 'target_range'`.
- `Goal` (`src/types.ts:847-876`): inclui `goalType?: GoalType | null`, `targetPercent?: number | null`, `targetTaskCount?: number | null`, `targetActionId?: number | null`, `linkedActionsSummary?: GoalLinkedActionsSummary`, `progressSource?: GoalProgressSource` (`'metric' | 'activities'`), `direction: IndicatorDirection`, `trackingMode: GoalTrackingMode`, `responsibleId?: number | null`, `ownerName: string`.
- `okrCascadeEngine.ts` (M1 — **NÃO modificar em M2**):
  - `resolveEffectiveGoalType(goal)` (`74-99`)
  - `isActivityDrivenGoal(goal, activitiesTotal)` (`101-120`)
  - `computeKeyResultProgress(goal, allActions)` (`130-246`):
    - `'task_indicator'`: usa `targetActionId` (se presente em `activities`), senão `targetTaskCount` (`sum(effective) / targetTaskCount`, ou `100` se `activitiesDone >= targetTaskCount`), senão `activitiesAvgPercent`.
    - `'target_percent'`: `targetX = clamp(goal.targetPercent ?? (goal.targetValue > 0 ? goal.targetValue : 100), 1, 100)`. Se `progressSource === 'metric' && indicatorId != null && activitiesTotal === 0`, calcula métrico até `targetX`; caso contrário usa `clamp(round((activitiesAvgPercent / targetX) * 100), 0, 100)`.
    - `'increase'` / `'decrease'` / `'target_range'`: usa `calculateGoalProgress` mantendo `linkedActionsSummary` separado.
  - `computeObjectiveProgress(objective, allGoals, allActions)` (`251-304`): consolida `keyResults`, ou `orphanActions` se `keyResults.length === 0`.

### 1.4 Componentes UI Reutilizáveis (`BrNumericInput`, `SearchableSelect`, `ResponsibleSelect`, `DatePickerCalendar`)
- **`BrNumericInput` (`src/components/ui/BrNumericInput.tsx:10-27`):**
  ```ts
  export interface BrNumericInputProps {
    value: number | null;
    onConfirm: (nextValue: number | null) => void | Promise<void>;
    unit?: IndicatorUnit; // default 'currency'; usar 'decimal' | 'percent' | 'integer' | selectedInd?.unit
    customUnit?: string;
    decimals?: number; // default 2 (0 se unit==='integer')
    disabled?: boolean;
    readOnly?: boolean;
    placeholder?: string;
    variant?: 'cell' | 'form'; // default 'form'
    compact?: boolean;
    displayFormatter?: (value: number | null) => string;
    tooltip?: string;
    label?: string;
    ariaLabel?: string;
    className?: string;
    allowEmpty?: boolean; // default true
  }
  ```
  - **Comportamento crítico (`86-120`):** entra em modo edição ao clicar; só chama `onConfirm` ao pressionar `Enter` ou clicar no botão confirmar (`Check`). Clicar fora com alteração não salva (`isDirty`) **não salva silenciosamente** (ativa `pendingOutsideConfirm`).
- **`SearchableSelect` (`src/components/ui/SearchableSelect.tsx:5-41`):**
  - `options: { value: string; label: string; description?: string; group?: string; icon?: React.ReactNode }[]`
  - Single-select (`multiple?: false`): `value: string`, `onChange: (value: string) => void`, `clearable?: boolean`, `label?: string`, `placeholder?: string`, `disabled?: boolean`.
- **`ResponsibleSelect` (`src/components/ui/ResponsibleSelect.tsx:20-31`):**
  - Props: `{ companyId, responsibleId, ownerName, onChange: ({ responsibleId, ownerName }) => void, responsibles?, onResponsibleCreated?, label?, placeholder? }`.
- **`DatePickerCalendar` (`src/components/ui/DatePickerCalendar.tsx:42-51`):**
  - Props: `{ value: string, onChange: (nextIso: string) => void, label?, placeholder?, clearable? }`.

### 1.5 Endpoints Backend (`server/routes.ts` e `server/okrRoutes.ts`)
- **`POST /api/companies/:companyId/goals` (`server/routes.ts:4172-4315`, `normalizeGoalTypeConfig` em `3626-3701`):**
  - `goalSchema`:
    - `name`: `z.string().trim().min(2)` (obrigatório)
    - `objectiveId`: `z.number().int().positive().nullable().optional().default(null)`
    - `indicatorId`: `z.number().int().positive().nullable().optional().default(null)`
    - `initialValue`: `z.number().finite().default(0)` (**não aceita `null`**)
    - `currentValue`: `z.number().finite().nullable().optional().default(null)` (nota `4245-4250`: se `progressSource === 'metric'` e `currentValue: null` for enviado explicitamente, persiste `null`; se omitido, cai para `initialValue`)
    - `targetValue`: `z.number().finite().optional()` (obrigatório se `progressSource !== 'activities' && goalType !== 'target_percent'`, linha `4236-4243`)
    - `rangeMin`, `rangeMax`: `z.number().finite().nullable().optional().default(null)`
    - `trackingMode`: `z.enum(['cumulative', 'snapshot', 'average']).optional().default('snapshot')`
    - `startDate`, `dueDate`: `z.string().optional().default('')`
    - `ownerName`: `z.string().optional().default('')`
    - `responsibleId`: `z.number().int().positive().nullable().optional().default(null)`
    - `priority`: `z.enum(['critica', 'alta', 'media', 'baixa']).optional().default('alta')`
    - `direction`: `z.enum(['higher_better', 'lower_better', 'target_range']).optional().default('higher_better')`
    - `progressSource`: `z.enum(['metric', 'activities']).optional().default('metric')`
    - `goalType`: `z.enum(['increase', 'decrease', 'task_indicator', 'target_percent', 'target_range']).nullable().optional()`
    - `targetPercent`: `z.number().finite().min(0).max(100).nullable().optional()`
    - `targetTaskCount`: `z.number().int().min(0).nullable().optional()`
    - `targetActionId`: `z.number().int().positive().nullable().optional()`
  - **`normalizeGoalTypeConfig` (`3626-3701`):**
    - `'increase'` → força `direction='higher_better'`, `progressSource='metric'`, limpa `targetPercent/targetTaskCount/targetActionId = null`.
    - `'decrease'` → força `direction='lower_better'`, `progressSource='metric'`, limpa campos de atividades.
    - `'task_indicator'` → força `progressSource='activities'`, `targetPercent=null`; se `targetValue === undefined || targetValue <= 0`, define `targetValue = targetTaskCount ?? 100`.
    - `'target_percent'` → força `direction='higher_better'`, limpa `targetTaskCount/targetActionId = null`; `progressSource = allowMetricTargetPercent ? 'metric' : 'activities'` (onde `allowMetricTargetPercent` na linha `4233` exige `hasField('progressSource') && d.progressSource === 'metric' && d.indicatorId != null`); força `targetPercent = clamp(1..100)` e `targetValue = targetPercent`.
  - Pós-commit: se `d.indicatorId && progressSource !== 'activities'`, atualiza `indicators.target_value` e roda `recomputeGoalSummary` (`4300-4306`). Sempre roda `recomputeOkrCascadeForCompany(companyId)` (`4307`).
- **`POST /api/companies/:companyId/bsc/objectives` (`server/routes.ts:3703-3915`):**
  - `objectiveSchema` aceita `perspective` (`'' | 'financeira' | 'clientes' | 'processos' | 'aprendizado'`), `responsibleId`, `ownerName`, `createGoal` (opcional, com os mesmos campos de `goalType`), `createActionTitle` (opcional), e dispara `recomputeOkrCascadeForCompany(companyId)`.
- **`POST /api/companies/:companyId/action-plans` (`server/routes.ts:4797-4900`):**
  - `actionSchema`: `title` (`min(2)`), `what`, `why`, `whereText`, `whenDate`, `who`, `responsibleId`, `how`, `howMuch`, `objectiveId` (nullable optional), `indicatorId` (nullable optional), `goalId` (nullable optional), `priority`, `startDate`, `dueDate`, `completionPercent`, `checklist`, `notes`, `status` (`'todo'` default).
  - Linha `4850-4851`: se `objectiveId` for `null` e `goalId` existir, resolve `effectiveObjectiveId` a partir da meta; se apenas `objectiveId` for enviado (`goalId: null`), cria uma ação direta (`orphanAction`) vinculada ao objetivo! Dispara `recomputeOkrCascadeForCompany(companyId)` (`4889`).
- **`server/okrRoutes.ts`:** CRUD de `company_responsibles` e `POST /companies/:companyId/okr-cascade/recompute`.

---

## 2. Logic Chain

### 2.1 Especificação para `BscModule.tsx` (F8)

#### A. Props (`BscModuleProps`)
Manter compatibilidade total com `src/App.tsx:493-509` tornando todas as novas props opcionais:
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
  initialSubTab?: 'planning' | 'map' | 'cascade' | null;
  onConsumeInitialSubTab?: () => void;
}
```
Helper interno de navegação para não quebrar callers que só passam `onNavigateModule`:
```ts
const navigateIntent = (intent: NavigationIntent) => {
  if (onNavigateWithIntent) {
    onNavigateWithIntent(intent);
    return;
  }
  if (intent.targetModule === 'bsc' || intent.targetModule === 'goals' || intent.targetModule === 'actions') {
    onNavigateModule?.(intent.targetModule);
  }
};
```

#### B. Inicialização de `activeTab`, acesso consistente ao `Mapa de Cascata OKR` e correção do race `bph:bsc-tab`
1. **Problema:** Hoje `mode === 'strategy'` ou `!company.usarBsc` esconde o seletor de subabas e impede o usuário de acessar `cascade` (`Mapa de Cascata OKR`); e `bph:bsc-tab` disparado por `AppShell` antes da montagem de `BscModule` é perdido.
2. **Solução recomendada:**
   - Em `src/utils/navigation.ts` / `AppShell.tsx` (coordenação com F7) ou via fallback seguro em `BscModule`:
     - Se `initialSubTab` for passado, usar como aba inicial (respeitando que `'map'` só existe quando `company.usarBsc` — se `!company.usarBsc` e pedir `'map'`, cair para `'planning'`). Consumir via `onConsumeInitialSubTab?.()`.
     - Para preservar o evento `bph:bsc-tab` mesmo quando disparado antes da montagem: aceitar `initialSubTab` + manter listener `bph:bsc-tab` em `BscModule` (e, em F7/AppShell, passar via `NavigationIntent` ou armazenar `sessionStorage`/module state em `navigation.ts` como último tab solicitado caso `AppShell` continue usando `CustomEvent`).
     - No `useEffect([mode, company.usarBsc])`, só resetar para default (`mode === 'strategy' || !company.usarBsc ? 'planning' : 'map'`) se não houver `initialSubTab` ativo (ou se `activeTab === 'map' && !company.usarBsc`).
   - **Visibilidade dos botões de subaba (`BscModule.tsx:435-455`):**
     - Sempre exibir seletor de subabas no header (independente de `company.usarBsc` e `mode`!):
       - Se `company.usarBsc`:
         - `Mapa estratégico` (`'map'`)
         - `Identidade & Catálogo` (`'planning'`)
         - `Mapa de Cascata OKR` (`'cascade'`)
       - Se `!company.usarBsc`:
         - `Identidade & Objetivos` (`'planning'`)
         - `Mapa de Cascata OKR` (`'cascade'`)
     - O botão `Causa e efeito` (`relModalOpen`) continua condicionado a `company.usarBsc && activeTab === 'map'` (ou `company.usarBsc && mode === 'bsc'`).
     - Quando o usuário estiver em `'cascade'` e clicar em `AppShell` (`Mapa de Cascata OKR`), mesmo com `usarBsc === false`, `BscModule` abre `'cascade'` normalmente sem violar o guard de `App.tsx:184-189` (que redireciona `bsc` → `strategy` quando `!usarBsc`).

#### C. Exibição de objetivos sem perspectiva (`!o.perspective`) na aba `map`
1. Na aba `activeTab === 'map'`, após renderizar `BSC_PERSPECTIVES.map(...)`:
2. Calcular:
   ```ts
   const knownPerspectives = new Set<string>(BSC_PERSPECTIVES.map((p) => p.key));
   const uncategorizedObjs = objectives.filter(
     (o) => !o.perspective || !knownPerspectives.has(o.perspective)
   );
   ```
3. Se `uncategorizedObjs.length > 0` (ou sempre com CTA se desejado — recomendável exibir quando `uncategorizedObjs.length > 0` para não poluir empresas 100% BSC), renderizar uma `<section>` com o mesmo layout de camada BSC:
   - Título: `"Objetivos sem perspectiva definida"`
   - Subtítulo: `"Objetivos estratégicos gerais ou criados sem vínculo com uma perspectiva BSC."`
   - Cor neutra (`#64748B`), botão `"+ Adicionar objetivo"` chamando `openCreateObj('')` e os mesmos cards de objetivo.

#### D. Suporte a `focusObjectiveId` e ações vinculadas nos cards/tabela
1. Adicionar estado `highlightedObjectiveId` (e opcionalmente ref/lookup por `data-objective-id={obj.id}`):
   - Quando `focusObjectiveId` mudar e `objectives` estiver carregado (`objectives.some(o => o.id === focusObjectiveId)`):
     - Se `activeTab === 'map'` e `!company.usarBsc`, mudar para `'planning'`.
     - Definir `highlightedObjectiveId = focusObjectiveId`.
     - Abrir `ParentItemDetailModal` (`detailItem = { type: 'objective', id: focusObjectiveId }`) **ou** rolar suavemente até `[data-objective-id="${focusObjectiveId}"]` via `requestAnimationFrame` / `setTimeout(..., 80)` + `scrollIntoView({ behavior: 'smooth', block: 'center' })` e destacar com `ring-2 ring-amber-500`. (Recomendado: fazer **ambos** — highlight + scroll suave no catálogo/mapa E abrir o modal de detalhe se desejado, ou highlight + scroll quando vindo de "Ir para aba de Objetivos" de `ParentItemDetailModal`! Note: se o usuário acabou de clicar "Ir para aba de Objetivos" dentro do `ParentItemDetailModal` em Metas/Ações, ele espera ver o objetivo focado/destacado na tela de Objetivos, e NÃO o mesmo modal reabrindo imediatamente na cara dele! Portanto: **destaque visual + scroll suave + garantir que o objetivo esteja visível na aba ativa (`map` se `usarBsc` e `mode==='bsc'`, ou `planning`)**, consumindo `onConsumeFocusObjective?.()` e removendo o ring após ~4s ou mantendo sutilmente).
2. **Ações em cada Objetivo (card da aba `map` e linha da tabela `planning`):**
   - Botão/clique no nome do objetivo (ou ícone `Eye`/info `"Detalhes"`) → abre `ParentItemDetailModal` (`type: 'objective'`) mostrando KRs vinculados, ações diretas, indicadores e botões de criação/navegação.
   - Botão `+ KR` / `+ Meta` → abre `quickKrModal` (inline) + opção `"Gerenciar Metas"` (`navigateIntent({ targetModule: 'goals', createForObjectiveId: obj.id })` ou `{ targetModule: 'goals', focusGoalId }` quando clicando em um KR).
   - Botão `+ Ação` / `+ Tarefa 5W2H` → abre `quickActionModal(null, obj.id)` (inline para ação direta) ou `navigateIntent({ targetModule: 'actions', createForObjectiveId: obj.id })`.

#### E. Evolução exata do `quickKrModal` para os 4 tipos de meta
Substituir o estado atual de `quickKrModal` por:
```ts
type QuickKrGoalType = 'increase' | 'decrease' | 'task_indicator' | 'target_percent';

const [quickKrModal, setQuickKrModal] = useState<{
  open: boolean;
  objectiveId: number | null;
  name: string;
  goalType: QuickKrGoalType;
  progressSource: 'metric' | 'activities';
  indicatorId: string; // '' quando opcional/não vinculado
  trackingMode: GoalTrackingMode; // 'snapshot' | 'cumulative' | 'average'
  initialValue: number | null;
  targetValue: number | null;
  targetPercent: number | null;
  targetTaskCount: number | null;
  startDate: string;
  dueDate: string;
  ownerName: string;
  responsibleId: number | null;
}>(...)
```
**Regras de campos contextuais na UI do `quickKrModal`:**
1. **Seletor `Tipo de meta (KR)` (`SearchableSelect` `clearable={false}`):**
   - `'increase'`: `"Aumentar (adição)"` → seta `progressSource = 'metric'`, `targetPercent = null`, `targetTaskCount = null`, `initialValue = initialValue ?? 0`.
   - `'decrease'`: `"Diminuir (redução)"` → seta `progressSource = 'metric'`, `targetPercent = null`, `targetTaskCount = null`, `initialValue = initialValue ?? 0`.
   - `'task_indicator'`: `"Alcançar indicador de tarefa específico"` → seta `progressSource = 'activities'`, `indicatorId = ''`, `targetPercent = null`.
   - `'target_percent'`: `"Alcançar porcentagem específica (objetivo X%)"` → seta `progressSource = 'activities'` (padrão; só muda para `'metric'` se o usuário vincular um `indicatorId` e optar por medição via indicador), `targetTaskCount = null`, `targetPercent = targetPercent ?? 80`.
2. **Campos para `'increase'` e `'decrease'`:**
   - `indicatorId` (`SearchableSelect` opcional, `clearable={true}`): ao selecionar indicador, herdar `unit` para os `BrNumericInput`s e `trackingMode = inferDefaultTrackingMode(ind)` (`src/utils/goalEvolution.ts` — ou default `'snapshot'`). Se sem indicador, usar `unit="decimal"`.
   - `trackingMode` (`SearchableSelect`): `'cumulative' | 'snapshot' | 'average'`.
   - `initialValue`: `<BrNumericInput label="Valor inicial (linha de base)" unit={activeUnit} value={quickKrModal.initialValue} allowEmpty={false} onConfirm={(v) => ...} />`
   - `targetValue`: `<BrNumericInput label={goalType === 'decrease' ? 'Valor alvo reduzido *' : 'Valor alvo desejado *'} unit={activeUnit} value={quickKrModal.targetValue} allowEmpty={false} onConfirm={(v) => ...} />`
   - Validação antes do POST: se `targetValue === null`, notificar erro (`"Confirme o valor alvo antes de salvar."`). Para `decrease`, se `initialValue !== null && targetValue >= initialValue`, alertar erro amigável (`"Em metas de redução, o valor alvo deve ser menor que o valor inicial."`).
3. **Campos para `'task_indicator'`:**
   - `targetTaskCount`: `<BrNumericInput label="Quantidade alvo de tarefas concluídas (opcional)" unit="integer" value={quickKrModal.targetTaskCount} allowEmpty={true} placeholder="Vazio = média das tarefas" onConfirm={(v) => ...} />`
   - Texto explicativo: `"O progresso será calculado automaticamente pelas tarefas 5W2H vinculadas (média de conclusão ou meta de N tarefas concluídas)."`
4. **Campos para `'target_percent'`:**
   - `targetPercent`: `<BrNumericInput label="Porcentagem alvo (X%) *" unit="percent" decimals={0} value={quickKrModal.targetPercent} allowEmpty={false} onConfirm={(v) => ...} />`
   - Opcionalmente `indicatorId` (filtrando indicadores `unit === 'percent'` ou qualquer indicador se usuário quiser medir X% por indicador em vez de tarefas 5W2H; se `indicatorId` estiver preenchido e usuário escolher `'metric'`, enviar `progressSource: 'metric'`, senão `'activities'`).
   - Validação antes do POST: `targetPercent !== null && targetPercent >= 1 && targetPercent <= 100`.
5. **Campos comuns:** `startDate` (`DatePickerCalendar`), `dueDate` (`DatePickerCalendar`), `ResponsibleSelect` (`responsibleId` + `ownerName`).
6. **Payload exato para `POST /api/companies/${company.id}/goals`:**
   ```ts
   const isMetricMode =
     quickKrModal.goalType === 'increase' ||
     quickKrModal.goalType === 'decrease' ||
     (quickKrModal.goalType === 'target_percent' &&
       quickKrModal.progressSource === 'metric' &&
       Boolean(quickKrModal.indicatorId));

   const direction: Goal['direction'] =
     quickKrModal.goalType === 'decrease' ? 'lower_better' : 'higher_better';

   const clampedPercent =
     quickKrModal.goalType === 'target_percent'
       ? Math.max(1, Math.min(100, Number(quickKrModal.targetPercent ?? 100)))
       : null;

   const cleanTaskCount =
     quickKrModal.goalType === 'task_indicator' &&
     quickKrModal.targetTaskCount != null &&
     quickKrModal.targetTaskCount > 0
       ? Math.round(quickKrModal.targetTaskCount)
       : null;

   const payload = {
     name: quickKrModal.name.trim(),
     objectiveId: quickKrModal.objectiveId,
     indicatorId: isMetricMode && quickKrModal.indicatorId ? Number(quickKrModal.indicatorId) : null,
     goalType: quickKrModal.goalType,
     progressSource: isMetricMode ? 'metric' : 'activities',
     direction,
     trackingMode: quickKrModal.trackingMode,
     initialValue: isMetricMode ? (quickKrModal.initialValue ?? 0) : 0,
     currentValue: isMetricMode ? null : 0, // CRÍTICO: null em metric evita 100% falso em 'decrease' (D1)!
     targetValue:
       quickKrModal.goalType === 'target_percent'
         ? clampedPercent!
         : quickKrModal.goalType === 'task_indicator'
           ? (cleanTaskCount ?? 100)
           : Number(quickKrModal.targetValue),
     targetPercent: clampedPercent,
     targetTaskCount: cleanTaskCount,
     targetActionId: null,
     startDate: quickKrModal.startDate,
     dueDate: quickKrModal.dueDate,
     ownerName: quickKrModal.ownerName,
     responsibleId: quickKrModal.responsibleId,
   };
   ```
   Após `POST` com sucesso: `setQuickKrModal(...)`, `await loadData()`, `onDataChanged?.()`.

#### F. Evolução do `quickActionModal`
- Permitir `openQuickAction(goalId: number | null, objectiveId: number | null)`.
- Aceitar criação tanto a partir de um KR (`goalId != null`) quanto diretamente de um Objetivo (`goalId === null && objectiveId != null`).
- Enviar `startDate` (hoje), `dueDate`, `whenDate: dueDate`, `priority`, `who`, `responsibleId`, `goalId`, `objectiveId`, `status: 'todo'` para `POST /api/companies/${company.id}/action-plans`.
- Disparar `await loadData()` e `onDataChanged?.()`.

---

### 2.2 Especificação para `OkrCascadeMindMap.tsx` (F8)

Como `src/utils/okrCascadeEngine.ts` pertence a M1 e **não pode ser alterado em M2**, toda a adaptação de apresentação deve ficar em `src/components/OkrCascadeMindMap.tsx`:

1. **Novas props opcionais em `OkrCascadeMindMapProps` (retrocompatíveis):**
   ```ts
   interface OkrCascadeMindMapProps {
     objectives: StrategicObjective[];
     goals: Goal[];
     actions: ActionPlan[];
     responsibles: CompanyResponsible[];
     onQuickCreateKr: (objectiveId: number) => void;
     onQuickCreateAction: (goalId: number | null, objectiveId: number | null) => void;
     onNavigateModule?: (mod: 'bsc' | 'goals' | 'actions') => void;
     onNavigateWithIntent?: (intent: NavigationIntent) => void;
     onInspectObjective?: (objectiveId: number) => void;
     onInspectGoal?: (goalId: number) => void;
   }
   ```
   *(Obs.: Se `OkrCascadeMindMap` também puder renderizar `ParentItemDetailModal` internamente quando `onInspectObjective`/`onInspectGoal` não forem passados, funciona de forma autônoma em qualquer lugar.)*

2. **Pós-processamento do grafo de `buildOkrCascadeFlowGraph` para exibir `orphanActions` e metas órfãs (`!g.objectiveId`):**
   - Chamar `const baseGraph = buildOkrCascadeFlowGraph({ objectives: filteredObjectives, goals, actions, collapsedIds })`.
   - **Passo 1 — Inserir ações diretas (`orphanActions`) vinculadas a Objetivos (`a.objectiveId != null && (!a.goalId || !objGoals.some(g => g.id === a.goalId))`):**
     - Para cada objetivo visível em `filteredObjectives` (cujo nó `persp-${o.perspective || 'processos'}` e `obj-${o.id}` não estejam em `collapsedIds`):
       - Calcular `orphanActions` filtradas por `responsibleFilter` (se ativo).
       - Localizar `objNode = nodes.find(n => n.id === 'obj-' + o.id)`. Se não houver `orphanActions`, seguir.
       - Encontrar os KRs já existentes desse objetivo (`krNodes = nodes.filter(n => n.data.parentObjectiveId === o.id && n.data.level === 'key_result')`).
       - **Posicionamento sem colisão:**
         - Se `krNodes.length === 0`: a 1ª ação direta pode ser posicionada na mesma linha `y = objNode.position.y` na coluna `x = 690` (ou `1040` — usar `x = 690` torna visualmente óbvio que está ligada diretamente ao Objetivo sem passar por um KR!), e se houver `N > 1` ações diretas, deslocar todos os nós com `position.y > objNode.position.y` para baixo por `(N - 1) * 112` e posicionar as ações em `y = objNode.position.y + i * 112`.
         - Se `krNodes.length > 0`: encontrar o `maxChildY` do bloco desse objetivo (maior `y` entre seus KRs e respectivas atividades), deslocar todos os nós existentes com `position.y > maxChildY` para baixo por `N * 112`, e inserir as `N` ações diretas em `x = 690`, `y = maxChildY + (i + 1) * 112`.
       - Criar nó `act-${act.id}` (`level: 'activity'`, `parentObjectiveId: o.id`, `parentGoalId: null`, com badge/tag `"Ação direta"` na renderização do `NodeCard`!) e edge tracejada `e-obj-${o.id}-act-${act.id}` (`source: obj-${o.id}`, `target: act-${act.id}`, `style: { stroke: '#0ea5e9', strokeWidth: 1.8, strokeDasharray: '5 4' }`).
   - **Passo 2 — Inserir metas órfãs (`!g.objectiveId`) e suas tarefas vinculadas:**
     - Quando `perspectiveFilter === 'all'` (pois metas órfãs não têm perspectiva BSC):
       - Selecionar `orphanGoals = goals.filter(g => g.objectiveId == null || !objectives.some(o => o.id === g.objectiveId))`.
       - Se `responsibleFilter` estiver ativo, filtrar `orphanGoals` onde a meta ou alguma ação filha (`a.goalId === g.id`) corresponda a `responsibleFilter`.
       - Se `orphanGoals.length > 0`:
         - Calcular `startY = nodes.length > 0 ? Math.max(...nodes.map(n => n.position.y)) + 160 : 40`.
         - Criar um nó raiz sintético `'group-orphan-goals'` em `(x: 340, y: startY)` (usando `level: 'perspective'` ou um nível/marcador visual próprio `"Metas independentes (sem objetivo)"`, não clicável para modal, colapsável via `collapsedIds`).
         - Se `!collapsedIds.has('group-orphan-goals')`, para cada meta órfã `g` usar `computeKeyResultProgress(g, actions)` (de `okrCascadeEngine.ts`!) para montar o nó `kr-${g.id}` em `x = 690` e suas atividades `act-${a.id}` em `x = 1040` (se `!collapsedIds.has('kr-' + g.id)`), com edges conectando `group-orphan-goals -> kr-${g.id} -> act-${a.id}`!
         - Incluir `'group-orphan-goals'` em `collapseAll` se desejar recolher tudo.
   - **Observação sobre `filteredObjectives` + `responsibleFilter` (`105-130`):**
     - Verificar que `responsibleFilter` também permite encontrar ações diretas (`orphanActions`) já na linha `118-120` (`a.objectiveId === o.id`), e no Passo 1/Passo 2 aplicar o mesmo filtro para não exibir ações/metas órfãs de outros responsáveis quando um responsável estiver filtrado.

3. **Nós clicáveis para inspeção/navegação sem conflitar com ReactFlow:**
   - Adicionar `cursor-pointer` no `NodeCard` quando `d.level !== 'perspective'` e `d.entityId != null`.
   - Passar `onNodeClick={(_event, node) => handleNodeClick(node.data as OkrCascadeNodeData)}` no `<ReactFlow>` (`OkrCascadeMindMap.tsx:379`).
     - No ReactFlow, `onNodeClick` só dispara em clique simples (não durante drag/pan) e botões internos com `e.stopPropagation()` + `className="nodrag"` (`+ KR`, `+ Ação`, `chevron`) não disparam `onNodeClick`.
   - Comportamento do `handleNodeClick`:
     - `d.level === 'objective' && d.entityId`: abre `ParentItemDetailModal` (`{ type: 'objective', id: d.entityId }`).
     - `d.level === 'key_result' && d.entityId`: abre `ParentItemDetailModal` (`{ type: 'goal', id: d.entityId }`).
     - `d.level === 'activity' && d.entityId`: abre modal leve de resumo da atividade (título, status, `%`, responsável, prazo, Meta pai e Objetivo pai clicáveis via `ParentItemDetailModal`, e botão `"Abrir em Planos de Ação (5W2H)"` navegando com `{ targetModule: 'actions', focusActionId: d.entityId }`).
   - Adicionar botão `+ Ação` também nos nós `objective` (opcional, ao lado de `+ KR`, chamando `onQuickCreateAction(null, d.entityId)` com `e.stopPropagation()` e `nodrag`).

---

## 3. Caveats

- **Imutabilidade de M1:** `src/utils/okrCascadeEngine.ts`, `src/types.ts` e `server/**` pertencem ao Milestone M1 (já aprovado) e **não podem ser modificados em M2**. Toda lógica adicional do grafo (metas órfãs e `orphanActions`) deve ficar encapsulada em `src/components/OkrCascadeMindMap.tsx`.
- **Coordenação com `AppShell.tsx` / `navigation.ts` (F7) e `ParentItemDetailModal.tsx` (F9):**
  - `BscModule.tsx` deve manter props opcionais retrocompatíveis com `src/App.tsx` (que só será alterado em M3).
  - `ParentItemDetailModal.tsx` deve aceitar `objectives`, `goals`, `actions`, `responsibles` já carregados por `BscModule` / `OkrCascadeMindMap` para evitar fetches redundantes.
- **Comportamento do `BrNumericInput`:** `onConfirm` só é disparado com `Enter` ou clique no botão verde `Check` (`BrNumericInput.tsx:104-144`). O `quickKrModal` deve validar valores obrigatórios (`targetValue` / `targetPercent`) antes do `apiFetch` e exibir mensagem clara se o usuário tentar submeter sem confirmar o campo numérico.
- **Escopo de validação:** Esta investigação foi estritamente read-only; nenhuma alteração ou build foi executado por este agente.

---

## 4. Conclusion

A implementação de **F8** em M2 exige:
1. Em `src/modules/BscModule.tsx`:
   - Adicionar props opcionais (`focusObjectiveId`, `onConsumeFocusObjective`, `onDataChanged`, `onNavigateWithIntent`, `initialSubTab`, `onConsumeInitialSubTab`) mantendo retrocompatibilidade com `src/App.tsx`.
   - Expor seletor de subabas consistente em ambos os modos (`strategy` e `bsc`, com ou sem `company.usarBsc`) dando acesso ao `Mapa de Cascata OKR`, e corrigir o race de `bph:bsc-tab` na montagem.
   - Renderizar seção dedicada `"Objetivos sem perspectiva definida"` na aba `map` quando houver objetivos com `!o.perspective`.
   - Atualizar `quickKrModal` para suportar os 4 tipos de meta (`increase`, `decrease`, `task_indicator`, `target_percent`) usando `BrNumericInput` (nunca `<input type="number">`), enviando `currentValue: null` para metas `metric` (evitando falso 100% em redução), e chamando `onDataChanged?.()`.
   - Atualizar `quickActionModal` para aceitar criação vinculada a `goalId` e/ou `objectiveId`, disparando `onDataChanged?.()`.
   - Suportar `focusObjectiveId` (scroll suave + destaque visual) e integrar `ParentItemDetailModal` + botões de criação/navegação contextual.
2. Em `src/components/OkrCascadeMindMap.tsx`:
   - Pós-processar `{ nodes, edges }` retornado por `buildOkrCascadeFlowGraph` para inserir `orphanActions` (ligadas diretamente ao Objetivo sem colisão vertical) e metas órfãs (`!g.objectiveId`, com suas tarefas) quando `perspectiveFilter === 'all'`.
   - Conectar `onNodeClick` no `<ReactFlow>` para abrir `ParentItemDetailModal` (Objetivos e Metas/KRs) ou resumo da Atividade com navegação para `Objetivos`, `Metas` ou `Planos de Ação`, preservando `stopPropagation` + `nodrag` nos botões internos.

---

## 5. Verification Method

Após a implementação em M2 pelos Workers, verificar independentemente:
1. **Typecheck & Build:**
   - `npm run lint` (`tsc --noEmit` → exit 0, garantindo compatibilidade com `src/App.tsx` sem alterá-lo em M2)
   - `npm run build` (`vite build` → exit 0)
2. **Testes automatizados existentes + novos testes unitários de layout/grafo se extraído helper:**
   - `npm test` (todos os testes verdes, incluindo `navigation.test.ts` e `okrCascadeEngine.test.ts`)
3. **Inspeção estática de conformidade:**
   - `git diff --name-only` confirmando zero alterações em `src/utils/okrCascadeEngine.ts`, `src/types.ts`, `server/**` e `src/App.tsx`.
   - Verificar ausência de `<input type="number"` em `src/modules/BscModule.tsx`.
   - Verificar que `POST /api/companies/:companyId/goals` em `BscModule.tsx` envia `goalType`, `progressSource`, `direction`, `targetPercent`, `targetTaskCount`, `indicatorId`, `startDate`, `dueDate`, `responsibleId`, `ownerName`, `initialValue`, `currentValue`, `targetValue` em conformidade com `goalSchema` (`server/routes.ts:4172-4200`) e `normalizeGoalTypeConfig` (`server/routes.ts:3626-3701`).
