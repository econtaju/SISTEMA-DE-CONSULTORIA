# Handoff — Explorer 3 (M2 Iteração 1): F9 `ParentItemDetailModal.tsx`, Padrões de UI/Acessibilidade e Contrato de Integração

**Tipo:** Hard Handoff  
**Agente:** Explorer 3 (`teamwork_explorer_m2_r1_3`)  
**Milestone / Foco:** M2 — Feature F9 (`src/components/ParentItemDetailModal.tsx`) + consumo por `BscModule`, `OkrCascadeMindMap`, `GoalsModule` e `ActionPlansModule`

---

## 1. Observation

### 1.1 Padrões de Modal/Drawer, Tokens Visuais e Acessibilidade Existentes
- **`src/components/ui/Modal.tsx` (linhas 1–84)**:
  - Usa `createPortal(..., document.body)` (`linha 43`).
  - Backdrop: `fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs`, fechando apenas quando `e.target === e.currentTarget` em `onMouseDown` (`linhas 45–48`).
  - Card do modal: `w-full ${SIZE_MAP[size]} max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden` (`linha 54`).
  - Cabeçalho fixo (`px-6 py-4 border-b ... shrink-0`), corpo com rolagem (`px-6 py-5 overflow-y-auto flex-1`), rodapé fixo (`px-6 py-4 border-t ... bg-slate-50/70 dark:bg-slate-950/50 ... shrink-0`).
  - **Lacunas de a11y em `Modal.tsx` (fora do Write Ownership de M2 conforme `PROJECT.md:124-129`)**:
    - Usa `aria-label={title}` em vez de `aria-labelledby` (`linha 53`).
    - Não gerencia foco na abertura/fechamento nem faz trap de Tab nem trava `overflow` do `document.body`.
    - Listener de `Escape` em `document` (`linha 37`) sem isolamento se sobreposto.
- **`src/components/shared/IndicatorHistoryDrawer.tsx` (linhas 103–110, 203–245)**:
  - Usa `role="dialog"`, `aria-modal="true"`, `aria-label`, `window.addEventListener('keydown', onKeyDown)` para `Escape`, `onMouseDown` no backdrop, botão `X` com `aria-label`, e `font-display text-lg font-bold` no título.
- **`src/components/CompanyResponsiblesModal.tsx` (linhas 103–223)**:
  - Padrão de avatar circular do responsável (`w-7 h-7 rounded-full ... style={{ backgroundColor: r.avatarColor }}`) e lista dividida com `divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border`.

### 1.2 Utilitários de API, Formatação e Cálculo Existentes
- **Cliente de API (`src/services/api.ts`, não `src/utils/api.ts`, que não existe)**:
  - `apiFetch<T>(url, options)` (`linhas 74–138`): envia `Authorization: Bearer ${memoryToken}`, possui cache GET em memória com TTL de 20s (`GET_CACHE_TTL_MS = 20_000`, `linhas 14–15, 80–84`) e deduplicação de requisições simultâneas (`inflightGets`, `linhas 16, 85–88`). Mutações em `/api/companies/:companyId/...` invalidam o cache da empresa (`linhas 30–46`).
- **Formatação (`src/utils/brNumber.ts`, não `src/utils/formatters.ts`, que não existe)**:
  - `formatIndicatorValue(value, unit, decimals, customUnit)` (`linhas 55–89`)
  - `formatPercentBR(value, decimals)` (`linhas 44–53`)
  - `formatIsoDateBr(iso)` (`src/components/ui/DatePickerCalendar.tsx:36-40`)
- **Motor de Cascata e Labels**:
  - `src/utils/okrCascadeEngine.ts`:
    - `resolveEffectiveGoalType(goal)` (`linhas 74–99`): resolve `'increase' | 'decrease' | 'task_indicator' | 'target_percent' | 'target_range'`.
    - `isActivityDrivenGoal(goal, activitiesTotal)` (`linhas 101–120`).
    - `computeActionEffectiveCompletion(action)` (`linhas 122–125`): `done` → `100`, senão `clamp(completionPercent, 0, 100)`.
    - `computeKeyResultProgress(goal, allActions)` (`linhas 130–246`): retorna `KeyResultCascadeSummary` (`goalType`, `progressPercent`, `activitiesTotal`, `activitiesDone`, `activitiesAvgPercent`, `status`, `activities`, `linkedActionsSummary`).
    - `computeObjectiveProgress(objective, allGoals, allActions)` (`linhas 251–304`): retorna `ObjectiveCascadeSummary` (`progressPercent`, `status`, `keyResults`, `orphanActions`).
    - `resolveResponsibleDisplay(responsibleId, fallbackName, responsibles)` (`linhas 306–337`): retorna `{ name, color, roleTitle }`.
  - `src/utils/analyticsEngine.ts`:
    - `getGoalStatusLabel(status)` (`linhas 401–412`): `'Atingida' | 'No prazo' | 'Em atenção' | 'Em atraso'`.
    - `getGoalTypeLabel(goalType)` (`linhas 414–427`): `'Aumentar (adição)' | 'Diminuir (redução)' | 'Indicador de tarefa' | 'Porcentagem específica' | 'Faixa ideal'`.
  - `src/utils/predefinedLibrary.ts` (`linhas 47–87`):
    - `BSC_PERSPECTIVES`: `{ key, label, shortLabel, color, bgSoft, description }[]`.
  - `src/utils/navigation.ts` (`linhas 113–158`):
    - `resolveModuleNavigation(target, usarBsc)`: redireciona `'bsc'` → `'strategy'` quando `usarBsc === false`.

### 1.3 Como os 4 Módulos Consumidores Carregam e Estruturam os Dados
| Módulo | Estado / Props disponíveis | Endpoints que já carrega | Observações críticas |
|---|---|---|---|
| `src/modules/BscModule.tsx` (`33-38, 74-79, 170-190`) | `company` (inclui `company.id`, `company.usarBsc`), `objectives`, `goals`, `actions`, `indicators`, `responsibles`, `relations` | `/bsc`, `/indicators`, `/goals`, `/action-plans`, `/responsibles` | Usa `OBJ_STATUS_LABELS` local (`57-62`). `onNavigateModule` atual aceita `'bsc' | 'goals' | 'actions'` (M2 ampliará para `NavModule` / `NavigationIntent`). |
| `src/components/OkrCascadeMindMap.tsx` (`39-47, 83-91`) | Props: `objectives`, `goals`, `actions`, `responsibles`, `onQuickCreateKr`, `onQuickCreateAction`, `onNavigateModule` | Nenhum (recebe de `BscModule`) | Nós possuem `d.level` (`'perspective' | 'objective' | 'key_result' | 'activity'`), `d.entityId`, `d.parentObjectiveId`, `d.parentGoalId`. Não recebe `companyId` nem `usarBsc` nem `indicators` hoje. |
| `src/modules/GoalsModule.tsx` (`68-77, 124-131, 162-190`) | `companyId`, `goals`, `objectives`, `actions`, `indicators`, `responsibles`, `onNavigate?: (mod: NavModule) => void` | `/goals`, `/indicators`, `/entries?year=`, `/bsc`, `/action-plans`, `/responsibles` | Hoje **não recebe `usarBsc`** (M3 pode passar `usarBsc`, ou `App.tsx` resolve `'bsc'` via `resolveModuleNavigation`!). `actions` contém todas as ações não arquivadas da empresa. |
| `src/modules/ActionPlansModule.tsx` (`45-50, 111-117, 140-163`) | `companyId`, `actions`, `objectives`, `goals`, `indicators`, `responsibles`, `diagnostics`, `onNavigate?: (mod: NavModule) => void` | `/action-plans?year=&month=`, `/bsc`, `/indicators`, `/goals`, `/diagnostics`, `/responsibles` | Verificado em `server/routes.ts:4748-4795`: `GET /action-plans?year=&month=` **não filtra ações por mês/ano** — retorna todas as ações não arquivadas da empresa (apenas enriquece `currentIndicatorValue`). |

---

## 2. Logic Chain

1. **Portal acessível próprio vs `<Modal>`**: Como `src/components/ui/Modal.tsx` está fora do Write Ownership de M2 (`PROJECT.md:124-129`) e não suporta `aria-labelledby` nem gestão de foco (foco inicial + retorno ao elemento acionador + trap de Tab), `ParentItemDetailModal.tsx` deve renderizar seu próprio `createPortal(..., document.body)` reutilizando exatamente os mesmos tokens Tailwind de `Modal.tsx` (`z-50`, `bg-slate-950/60 backdrop-blur-xs`, `max-w-3xl max-h-[90vh]`, `rounded-2xl`, `bg-white dark:bg-slate-900`, `border-slate-200 dark:border-slate-800`), garantindo conformidade total de acessibilidade sem tocar em arquivos de fora de M2.
2. **Suporte híbrido cache local + fallback API**: Em `BscModule`, `GoalsModule` e `ActionPlansModule`, todas as listas (`objectives`, `goals`, `actions`, `responsibles`, `indicators`) já existem em memória, portanto passá-las como props opcionais elimina latência e evita spinners desnecessários. Porém, se `ParentItemDetailModal` for aberto de um contexto parcial (ex.: `OkrCascadeMindMap` sem `indicators`, ou um widget/relatório que só tenha `companyId`, `type` e `itemId`, ou lista em cache sem o `itemId`), distinguir `prop === undefined` (não fornecido → buscar via `apiFetch` somente o que faltar) torna o componente autocontido e beneficiado pelo cache de 20s do `apiFetch`.
3. **Resolução de `targetModule` respeitando `usarBsc`**: Como `GoalsModule` e `ActionPlansModule` atualmente recebem apenas `companyId` (e não `company`), `ParentItemDetailModal` deve receber `usarBsc?: boolean` (default `false`) e usar `resolveObjectivesModule(Boolean(usarBsc))` (de `src/utils/navigation.ts`, a ser adicionado em M2) → `'bsc'` quando `usarBsc === true` e `'strategy'` quando `usarBsc === false`, e `'goals'` para metas. Ainda que um chamador esqueça `usarBsc`, `App.tsx` já passa por `resolveModuleNavigation` que redireciona `'bsc'` → `'strategy'` quando `!usarBsc`.
4. **Cálculos 100% consistentes com M1**: Reutilizar `computeObjectiveProgress`, `computeKeyResultProgress`, `resolveEffectiveGoalType`, `computeActionEffectiveCompletion`, `resolveResponsibleDisplay`, `getGoalStatusLabel` e `getGoalTypeLabel` garante que os números, tipos e status exibidos no modal sejam idênticos aos calculados no backend (`server/okrCascadeService.ts`) e nos módulos.

---

## 3. Caveats

- Os caminhos citados no dispatch (`src/utils/formatters.ts` e `src/utils/api.ts`) não existem neste repositório; os equivalentes reais são `src/utils/brNumber.ts` (+ `formatIsoDateBr` em `src/components/ui/DatePickerCalendar.tsx`) e `src/services/api.ts`.
- Não há biblioteca de testes DOM (`jsdom` / `@testing-library/react`) instalada em `package.json`; por isso, testes automatizados via `tsx --test` devem focar em helpers puros (sem JSX/DOM), deixando a validação de `createPortal`/foco/`Escape` para `tsc --noEmit`, `vite build` e testes E2E (Playwright na trilha E2E/M4).
- Ao integrar `<ParentItemDetailModal>` no `GoalsModule` e `ActionPlansModule` em M3, lembrar de passar `usarBsc={activeCompany.usarBsc}` a partir de `src/App.tsx` (hoje `GoalsModule` e `ActionPlansModule` não recebem `usarBsc`).

---

## 4. Conclusion

A arquitetura atual já possui todos os blocos de domínio (`computeObjectiveProgress`, `computeKeyResultProgress`, `resolveEffectiveGoalType`, `resolveResponsibleDisplay`, `getGoalStatusLabel`, `getGoalTypeLabel`), formatação (`brNumber.ts`, `formatIsoDateBr`) e cache de API (`apiFetch`) necessários para construir `src/components/ParentItemDetailModal.tsx` (F9) em M2 de forma autocontida, acessível (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`, trap de foco, `Escape`, backdrop e scroll interno limpo) e imediatamente ergonômica tanto para `BscModule`/`OkrCascadeMindMap` (M2) quanto para `GoalsModule`/`ActionPlansModule` (M3).

### 4.1 Especificação Completa de `src/components/ParentItemDetailModal.tsx`

#### 4.1.1 Contrato de Props TypeScript

```ts
import type {
  ActionPlan,
  CompanyResponsible,
  Goal,
  Indicator,
  NavModule,
  StrategicObjective,
} from '../types';

export type ParentItemTarget =
  | { type: 'objective'; id: number }
  | { type: 'goal'; id: number };

export interface ParentItemDetailModalProps {
  /** Controla abertura; alternativamente pode ser controlado via `open` + `item` */
  open: boolean;
  /** Item superior a inspecionar (Objetivo ou Meta/KR). Se `null`, não renderiza. */
  item: ParentItemTarget | null;

  /** Obrigatório para fallback de busca via API quando listas não forem fornecidas */
  companyId?: number;
  /** Define se a aba de Objetivos deve resolver para `'bsc'` (true) ou `'strategy'` (false). Default: `false` */
  usarBsc?: boolean;

  /** Listas já carregadas pelo módulo pai (opcionais — evita refetch redundante) */
  objectives?: StrategicObjective[];
  goals?: Goal[];
  actions?: ActionPlan[];
  responsibles?: CompanyResponsible[];
  indicators?: Indicator[];

  /** Fecha o modal */
  onClose: () => void;

  /**
   * Callback disparado ao clicar no botão "Ir para aba de Objetivos" / "Ir para aba de Metas".
   * O modal garante fechar (`onClose()`) ao acionar a navegação.
   */
  onNavigateToParentTab?: (targetModule: NavModule, itemId: number) => void;

  /**
   * Opcional: permite navegar/inspecionar outro item pai/filho dentro do próprio modal
   * (ex.: clicar no Objetivo pai dentro da visão de Meta/KR, ou clicar em um KR dentro da visão de Objetivo).
   * Se omitido, o modal pode manter uma pilha interna simples de histórico (com botão "Voltar") ou abrir o item diretamente.
   */
  onInspectItem?: (nextItem: ParentItemTarget) => void;
}
```

> **Ergonomia extra (helper de conversão opcional):** caso algum consumidor prefira `type?: 'objective' | 'goal'; itemId?: number | null`, `ParentItemDetailModal` pode aceitar **prioritariamente** `item: ParentItemTarget | null` (ou um union discriminado simples `{ open, item, ... }` alinhado ao `SCOPE.md:33`), pois `{ type: 'objective' | 'goal'; id: number } | null` evita estados impossíveis (`type` sem `itemId`) e facilita gerenciar um único `useState<ParentItemTarget | null>(null)` nos módulos consumidores.

#### 4.1.2 Estratégia de Fallback via `apiFetch`
Quando `open && item`:
1. Normalizar qual coleção foi fornecida (`objectives !== undefined`, `goals !== undefined`, `actions !== undefined`, `responsibles !== undefined`, `indicators !== undefined`).
2. Para `type === 'objective'`:
   - Necessários: `objectives`, `goals`, `actions`, `responsibles` (e `indicators` opcional para mostrar unidade nos KRs numéricos).
   - Se `companyId` existir e algum dos arrays necessários estiver `undefined` **ou** o `item.id` não existir no `objectives` fornecido (cache potencialmente desatualizado): disparar `Promise.all` apenas para os endpoints faltantes:
     - `apiFetch<{ objectives: StrategicObjective[] }>(\`/api/companies/${companyId}/bsc\`)`
     - `apiFetch<{ goals: Goal[] }>(\`/api/companies/${companyId}/goals\`)`
     - `apiFetch<ActionPlan[]>(\`/api/companies/${companyId}/action-plans\`)`
     - `apiFetch<CompanyResponsible[]>(\`/api/companies/${companyId}/responsibles\`)`
     - `apiFetch<Indicator[]>(\`/api/companies/${companyId}/indicators\`)`
3. Para `type === 'goal'`:
   - Necessários: `goals`, `objectives` (para resolver o Objetivo pai do KR), `actions` (para listar as tarefas 5W2H vinculadas e calcular progresso/contribuição), `responsibles`, `indicators` (para formatar valores na unidade/casas decimais do indicador vinculado).
   - Mesmo critério: buscar somente o que for `undefined` ou se `goals` fornecido não contiver `item.id`.
4. Tratar cancelamento (`let cancelled = false`) ao fechar/trocar `item`, exibir estado de `loading` skeleton discreto durante fetch pendente, estado de erro amigável com botão `"Tentar novamente"` em caso de falha de rede, e estado `"Item não encontrado ou arquivado"` caso `item.id` não exista após carregamento.

#### 4.1.3 Dados Exibidos por Tipo de Item

#### A) Quando `item.type === 'objective'` (Objetivo Estratégico Pai)
1. **Cabeçalho**:
   - Badge de nível: `Objetivo Estratégico` + pill da **Perspectiva BSC** com cor de `BSC_PERSPECTIVES` (ou `"Sem perspectiva definida"` quando `objective.perspective === ''`).
   - Título (`<h2 id={headingId}>`): `objective.name`.
   - Subtítulo/metadados: `objective.department`, peso (`Peso: ${objective.weight}%`), status via badge semântico (`Não iniciado` / `Em andamento` / `Em risco` / `Concluído` — calculado por `computeObjectiveProgress(...).status`).
2. **Bloco de Progresso Consolidado & Metadados**:
   - Barra de progresso + percentual consolidado (`summary.progressPercent%` via `computeObjectiveProgress(objective, goals, actions)`).
   - Nota explicativa discreta da origem do cálculo: `"Consolidado pela média de N Meta(s)/KR(s)"`, ou `"Consolidado por M atividade(s) direta(s) sem KR"`, ou `"Nenhuma meta ou atividade vinculada"`.
   - **Responsável**: avatar com inicial e cor (`resolveResponsibleDisplay(objective.responsibleId, objective.ownerName, responsibles)`) + nome + cargo (`roleTitle`).
   - **Período / Prazo**: `Início: ${formatIsoDateBr(objective.startDate) || '—'}` e `Prazo: ${formatIsoDateBr(objective.dueDate) || '—'}`.
3. **Descrição e Justificativa**:
   - Exibir `objective.description` e `objective.justification` (quando preenchidos) + `objective.initiatives` (lista em bullets se `initiatives.length > 0`).
4. **Lista de Metas / KRs Vinculados (`summary.keyResults`)**:
   - Para cada `kr` em `summary.keyResults`:
     - Nome (`kr.goal.name`), tipo (`getGoalTypeLabel(kr.goalType)`), badge de status (`getGoalStatusLabel(kr.status)`), barra/percentual (`kr.progressPercent%`), contagem de tarefas (`${kr.activitiesDone}/${kr.activitiesTotal} tarefas`) e responsável.
     - Se `onInspectItem` ou drill-down interno ativo, permitir clicar no KR para inspecioná-lo (opcional, com botão `"← Voltar"`).
   - Estado vazio explícito se `summary.keyResults.length === 0`.
5. **Ações Diretas Órfãs (`summary.orphanActions`, exibido quando `orphanActions.length > 0`)**:
   - Lista de ações vinculadas diretamente ao objetivo (`a.objectiveId === objective.id && !a.goalId`), mostrando `a.title`, status da tarefa (`Backlog` / `A fazer` / `Em andamento` / `Aguardando` / `Concluído`), `computeActionEffectiveCompletion(a)%`, e responsável (`resolveResponsibleDisplay(a.responsibleId, a.who, responsibles).name`).
6. **Rodapé**:
   - Botão secundário `"Fechar"`.
   - Botão primário `"Ir para aba de Objetivos"` (chama `onNavigateToParentTab(usarBsc ? 'bsc' : 'strategy', objective.id)` e em seguida `onClose()`).

#### B) Quando `item.type === 'goal'` (Meta / KR Pai)
1. **Cabeçalho**:
   - Badge de nível: `Meta / Key Result` + badge do **Tipo de Meta** (`getGoalTypeLabel(krSummary.goalType)`).
   - Título (`<h2 id={headingId}>`): `goal.name`.
   - **Vínculo com Objetivo pai** (se `goal.objectiveId` resolver em `objectives`): pill/botão mostrando `Objetivo pai: ${parentObjective.name}` (com cor da perspectiva; clicável para inspecionar o objetivo pai via stack interno ou `onInspectItem`, se desejado).
2. **Bloco de Progresso & Valores por Tipo de Meta**:
   - Barra de progresso + percentual principal (`krSummary.progressPercent%`) + badge de status (`getGoalStatusLabel(krSummary.status)`).
   - **Grid contextual conforme `krSummary.goalType`**:
     - `'increase'` / `'decrease'`:
       - `Valor inicial` (`formatIndicatorValue(goal.initialValue, unit, dec, customUnit)`)
       - `Valor atual` (`formatIndicatorValue(goal.currentValue, unit, dec, customUnit)`)
       - `Valor alvo` (`formatIndicatorValue(goal.targetValue, unit, dec, customUnit)`)
       - Se houver `linkedIndicator`: mostrar nome do indicador vinculado.
       - Bloco complementar de **contribuição das tarefas** (`${krSummary.activitiesDone}/${krSummary.activitiesTotal} concluídas · média ${krSummary.activitiesAvgPercent}%`) com nota explícita: *"As tarefas acompanham a execução sem sobrescrever o valor numérico do indicador."*
     - `'target_range'`:
       - `Valor atual`, `Faixa ideal (${min} – ${max})`, `Valor inicial` + bloco complementar de tarefas sem sobrescrever métrica.
     - `'target_percent'`:
       - `Porcentagem alvo (Objetivo X%)`: `${targetX}%` (`goal.targetPercent ?? (goal.targetValue > 0 ? goal.targetValue : 100)`).
       - `Avanço atual das tarefas`: `${krSummary.activitiesAvgPercent}%` (ou valor do indicador se `progressSource === 'metric' && indicatorId && activitiesTotal === 0`).
       - `Atingimento da meta`: `${krSummary.progressPercent}%`.
     - `'task_indicator'`:
       - Regra de indicador de tarefa:
         - Se `goal.targetActionId != null`: exibir nome da tarefa-alvo e seu avanço (`targetAction ? computeActionEffectiveCompletion(targetAction) : 0%`).
         - Senão se `goal.targetTaskCount != null && goal.targetTaskCount > 0`: exibir `${krSummary.activitiesDone} de ${goal.targetTaskCount} tarefas concluídas`.
         - Senão: exibir média das tarefas vinculadas (`${krSummary.activitiesAvgPercent}%`).
   - **Resumo de contribuição das tarefas** (sempre visível em destaque quando houver tarefas ou em metas `activities`): `activitiesDone`, `activitiesTotal`, `activitiesAvgPercent%`.
   - **Responsável** (`resolveResponsibleDisplay(goal.responsibleId, goal.ownerName, responsibles)`) e **Prazo / Vigência** (`Início` → `Prazo`).
   - Observações (`goal.notes`, se preenchidas).
3. **Lista de Tarefas 5W2H Vinculadas (`krSummary.activities`)**:
   - Cada item exibe:
     - `a.title` (destacando se `a.id === goal.targetActionId` com tag `"Indicador-alvo"`).
     - Badge de status 5W2H (`Backlog`, `A fazer`, `Em andamento`, `Aguardando`, `Concluído`).
     - Conclusão % (`computeActionEffectiveCompletion(a)%`) com mini barra visual.
     - Responsável (`resolveResponsibleDisplay(a.responsibleId, a.who, responsibles).name`) e prazo (`formatIsoDateBr(a.dueDate)`).
   - Estado vazio explícito se `krSummary.activities.length === 0`.
4. **Rodapé**:
   - Botão secundário `"Fechar"`.
   - Botão primário `"Ir para aba de Metas"` (chama `onNavigateToParentTab('goals', goal.id)` e em seguida `onClose()`).

#### 4.1.4 Requisitos de Acessibilidade e UX (Obrigatórios)
1. **Semântica ARIA**:
   - Container do diálogo com `role="dialog"`, `aria-modal="true"`, `aria-labelledby={headingId}` (gerado com `useId()`, ligado ao `<h2>` principal do modal) e `aria-describedby={descId}` (opcional para o subtítulo/resumo).
2. **Teclado e Fechamento**:
   - Fechar com tecla `Escape` (`keydown` listener enquanto `open === true`).
   - Clique no backdrop fecha apenas se `e.target === e.currentTarget` em `onMouseDown` (evita fechar ao selecionar texto e soltar o mouse fora do card).
   - Botão fechar explícito no cabeçalho (`type="button"`, `aria-label="Fechar detalhes"`) + botão `"Fechar"` no rodapé.
3. **Gestão de Foco e Scroll Limpo**:
   - Ao abrir (`open === true`): salvar `document.activeElement as HTMLElement | null` em `ref`; mover foco para o botão fechar ou container do diálogo (`tabIndex={-1}`) após o mount (`requestAnimationFrame` / `useEffect`).
   - **Trap de foco (`Tab` / `Shift+Tab`)**: interceptar `Tab` dentro do container do modal para ciclar apenas entre elementos focáveis visíveis dentro do diálogo.
   - Ao fechar: restaurar foco para `previousActiveElementRef.current?.focus()` se ainda conectado ao DOM.
   - Scroll limpo: travar scroll do `document.body` (`overflow = 'hidden'`, restaurando valor anterior no cleanup) apenas enquanto aberto; área interna com `max-h-[90vh] flex flex-col` e corpo `overflow-y-auto overscroll-contain flex-1`.

### 4.2 Plano de Integração (M2 Imediato + Preparação Limpa para M3)

#### 4.2.1 Integração Direta em M2
1. **`src/utils/navigation.ts` (F7)**:
   - Exportar `NavigationIntent` e helper `resolveObjectivesModule(usarBsc: boolean): 'bsc' | 'strategy'` (`return usarBsc ? 'bsc' : 'strategy';`).
2. **`src/modules/BscModule.tsx` (F8 + F9)**:
   - Adicionar estado `const [inspectedItem, setInspectedItem] = useState<ParentItemTarget | null>(null);`.
   - Nos cards da aba `map` e linhas da tabela `planning`: permitir clicar no nome do Objetivo ou botão `"Detalhes"` (e opcionalmente nos KRs listados no card) para abrir `ParentItemDetailModal`.
   - Na tabela `planning` e cards `map`: ao usar `<ParentItemDetailModal>`, passar `open={inspectedItem !== null}`, `item={inspectedItem}`, `companyId={company.id}`, `usarBsc={company.usarBsc}`, `objectives`, `goals`, `actions`, `responsibles`, `indicators`, `onClose={() => setInspectedItem(null)}`.
   - Handler `onNavigateToParentTab={(targetModule, itemId) => ...}`:
     - Se `targetModule === 'bsc' || targetModule === 'strategy'`: dentro do próprio `BscModule`, pode focar o objetivo localmente (scroll + destaque + mudar para aba `'map'` ou `'planning'` conforme `mode`) ou acionar `onNavigateWithIntent`.
     - Se `targetModule === 'goals'`: acionar `onNavigateWithIntent?.({ targetModule: 'goals', focusGoalId: itemId })` (com fallback para `onNavigateModule?.('goals')` até M3 conectar `App.tsx`).
   - Passar `onInspectItem={setInspectedItem}` para `<OkrCascadeMindMap />`.
3. **`src/components/OkrCascadeMindMap.tsx` (F8 + F9)**:
   - Adicionar prop opcional `onInspectItem?: (item: ParentItemTarget) => void;` (e opcionalmente fallback local de `ParentItemDetailModal` caso usado standalone, embora `BscModule` já centralize o modal!).
   - Em `NodeCard`:
     - Quando `d.level === 'objective' && d.entityId`: tornar o card/título clicável (com `cursor-pointer` e `nodrag` no botão/título ou `onClick` no card ignorando botões filhos que já usam `e.stopPropagation()`) chamando `onInspectItem?.({ type: 'objective', id: d.entityId })`.
     - Quando `d.level === 'key_result' && d.entityId`: chamar `onInspectItem?.({ type: 'goal', id: d.entityId })`.
     - Quando `d.level === 'activity' && d.entityId`: se tiver `d.parentGoalId`, oferecer clique para inspecionar a Meta/KR pai (`onInspectItem?.({ type: 'goal', id: d.parentGoalId })`) ou botão `"Ir p/ Ações"` (`onNavigateModule?.('actions')`).

#### 4.2.2 Preparação Limpa para M3 (`GoalsModule`, `ActionPlansModule`, `App.tsx`)
1. **`src/modules/GoalsModule.tsx` (M3 — F10)**:
   - Substituir `<span className="truncate">{obj ? \`Objetivo: ${obj.name}\` : ...}</span>` (`GoalsModule.tsx:768-770`) por um `<button type="button">` estilizado como badge interativo clicável (`onClick={() => setParentModalItem({ type: 'objective', id: obj.id })}`), além de exibir o mesmo vínculo clicável no cabeçalho do Slide-over Drawer (`886-904`).
   - Renderizar `<ParentItemDetailModal open={parentModalItem !== null} item={parentModalItem} companyId={companyId} usarBsc={usarBsc} objectives={objectives} goals={goals} actions={actions} responsibles={responsibles} indicators={indicators} onClose={() => setParentModalItem(null)} onNavigateToParentTab={(targetModule, itemId) => ...} />`.
   - Em M3, `App.tsx` passará `usarBsc={activeCompany.usarBsc}` e `onNavigateWithIntent` para `GoalsModule` (mantendo fallback `onNavigate?.(targetModule)` retrocompatível).
2. **`src/modules/ActionPlansModule.tsx` (M3 — F11)**:
   - Adicionar `goalById = useMemo(() => new Map(goals.map((g) => [g.id, g])), [goals])`.
   - Exibir badges clicáveis de **Meta/KR pai** (`action.goalId`) e **Objetivo pai** (`action.objectiveId`) nas views `kanban`, `list`, `table` (e opcionalmente `calendar`/`timeline`).
   - Ao clicar em `Meta/KR: ...`, abrir `ParentItemDetailModal` com `{ type: 'goal', id: action.goalId }`; ao clicar em `Objetivo: ...`, abrir com `{ type: 'objective', id: action.objectiveId }`.
   - Como `ActionPlansModule` já tem `objectives`, `goals`, `actions`, `responsibles` e `indicators` carregados, a abertura será instantânea; e `onNavigateToParentTab` navegará para `'goals'` (com `focusGoalId`) ou `'bsc' | 'strategy'` (com `focusObjectiveId`).

### 4.3 Plano de Testes e Verificações Recomendadas para M2 (além de `navigation.test.ts`)

Como o runner de testes do projeto (`npm test` em `package.json:13`) executa via Node `tsx --test` sem `jsdom`/`@testing-library/react`, recomenda-se uma abordagem em duas camadas:

1. **Exportar helpers puros de resolução de dados diretamente de `src/components/ParentItemDetailModal.tsx`** (ou de arquivo de teste `src/components/ParentItemDetailModal.test.ts` se adicionado ao script `"test"`, respeitando o Write Ownership de M2 em `PROJECT.md:124-129`; evitar acesso a `document`/`window` no top-level do módulo permite importar os helpers puros diretamente no Node `tsx --test`):
   - **Testes unitários recomendados (`src/components/ParentItemDetailModal.test.ts` ou caso o Worker/Orchestrator prefira incluir no `navigation.test.ts` para `resolveParentItemNavigationTarget`)**:
     - `resolveParentItemNavigationTarget(type, itemId, usarBsc)`:
       - `('objective', 42, true)` → `{ targetModule: 'bsc', focusObjectiveId: 42 }`.
       - `('objective', 42, false)` → `{ targetModule: 'strategy', focusObjectiveId: 42 }`.
       - `('goal', 77, true)` e `('goal', 77, false)` → `{ targetModule: 'goals', focusGoalId: 77 }`.
     - `buildParentObjectiveDetailViewModel(objectiveId, objectives, goals, actions, responsibles, indicators)`:
       - Consolidação de progresso via `computeObjectiveProgress`, listagem de KRs vinculados com `getGoalTypeLabel`, inclusão de `orphanActions`, resolução de perspectiva vazia (`''`) vs válida, e fallback quando `objectiveId` não existe (`null`).
     - `buildParentGoalDetailViewModel(goalId, objectives, goals, actions, responsibles, indicators)`:
       - Resolução correta para todos os 5 `GoalType` (`increase`, `decrease`, `task_indicator` por `targetActionId` / `targetTaskCount` / média, `target_percent`, `target_range`), resolução de `parentObjective`, resumo de contribuição das tarefas (`activitiesDone`/`activitiesTotal`/`activitiesAvgPercent`) e marcação de tarefa-alvo (`isTargetAction`).
2. **Verificações estáticas e de build obrigatórias em M2**:
   - `npm run lint` (`tsc --noEmit`) — garante zero erros de tipos entre `ParentItemDetailModal.tsx`, `BscModule.tsx`, `OkrCascadeMindMap.tsx`, `AppShell.tsx` e `navigation.ts`.
   - `npm run build` (`vite build`) — garante bundling limpo no Vite/React 19.
   - `npm test` — garante todas as 15+ suítes existentes + novos testes de M2 passando sem regressão.
3. **Checklist de verificação manual / E2E para acessibilidade e fluxo**:
   - Abrir `ParentItemDetailModal` no `BscModule` (aba `map` e `planning`) e no `OkrCascadeMindMap` (clicar em nó de Objetivo e nó de KR).
   - Confirmar atributos no DOM: `[role="dialog"][aria-modal="true"][aria-labelledby]`, onde o `id` referenciado aponta para o `<h2>` do título.
   - Testar tecla `Escape`, clique fora (backdrop), clique no botão `X` e botão `Fechar`, verificando restauração de foco no elemento acionador e `document.body.style.overflow` restaurado.
   - Testar botão `"Ir para aba de Metas"` / `"Ir para aba de Objetivos"` confirmando fechamento do modal e transição correta para `'bsc'` (quando `usarBsc = true`), `'strategy'` (quando `usarBsc = false`) ou `'goals'`.

---

## 5. Verification Method

1. Inspecionar os arquivos citados para confirmar os símbolos e contratos existentes:
   - `src/components/ui/Modal.tsx`, `src/components/shared/IndicatorHistoryDrawer.tsx`
   - `src/services/api.ts`, `src/utils/brNumber.ts`, `src/utils/okrCascadeEngine.ts`, `src/utils/analyticsEngine.ts`, `src/utils/navigation.ts`
   - `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`, `src/modules/GoalsModule.tsx`, `src/modules/ActionPlansModule.tsx`, `server/routes.ts`
2. Após a implementação em M2, executar na raiz do projeto:
   - `npm run lint` (esperado: exit 0)
   - `npm run build` (esperado: exit 0)
   - `npm test` (esperado: 100% pass incluindo testes de `navigation.test.ts` e novos testes de helpers de M2)
3. Condição de invalidação: qualquer alteração em `src/types.ts` (não prevista em M2) ou mudança de assinatura das rotas `/api/companies/:companyId/{bsc,goals,action-plans,responsibles,indicators}` exigiria ajuste no fallback `apiFetch` especificado.
