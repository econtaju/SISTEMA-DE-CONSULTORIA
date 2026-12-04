# Survey Report — Frontend & UI Flows (Cascata OKR & BSC)

**Projeto:** SISTEMA-DE-CONSULTORIA  
**Data:** 2026-12-03  
**Escopo:** Camada Frontend, tipos, utilitários de cálculo e fluxos de UI para Objetivos Estratégicos (`BscModule` / `OkrCascadeMindMap`), Metas / Key Results (`GoalsModule`), Planos de Ação 5W2H (`ActionPlansModule`), navegação (`AppShell`, `App`, `navigation.ts`) e impactos transversais (Dashboard, Relatórios, Portal do Cliente, Auth).

---

## 1. Resumo Executivo: Estado Atual vs Requisitos (R1–R4)

| Requisito | Estado Atual | Classificação | Principais Gaps no Frontend |
|---|---|---|---|
| **R1. Alinhamento operacional sequencial (Objetivo → Metas/KRs → Tarefas)** | Parcialmente implementado | **Parcial** | 1) Grupo `Cascata OKR & BSC` na sidebar (`AppShell.tsx:263-377`) só aparece quando `company.usarBsc === true` (padrão é `false` em `CompaniesModule.tsx:95`) e com sidebar expandida. <br>2) `strategy` (`/estrategia`) fica duplicado fora do grupo e em `mode === 'strategy'` não dá acesso ao `Mapa de Cascata OKR`. <br>3) Criação já vinculada existe parcialmente via modais rápidos simplificados (`quickKrModal` e `quickActionModal` em `BscModule.tsx`; `quickAction` em `GoalsModule.tsx`), mas sem suporte completo aos campos/tipos de meta nem abertura/pré-preenchimento direto ao navegar entre abas. <br>4) Vínculos `objectiveId` e `goalId` já são opcionais no formulário e payload. |
| **R2. Opções de metas (KRs) e propagação justificada entre níveis** | Parcialmente implementado | **Gap crítico de UX e modelo** | 1) UI atual tem `progressSource` (`'metric' \| 'activities'`) + `direction` (`'higher_better' \| 'lower_better' \| 'target_range'`) + `trackingMode` (`'cumulative' \| 'snapshot' \| 'average'`), mas **não expõe claramente os 4 modos exigidos** (aumentar/adição, diminuir/redução, alcançar indicador de tarefa específico, alcançar porcentagem específica). <br>2) `GoalsModule.tsx` ignora `progressSource === 'activities'` nos KPIs do topo, gráfico comparativo, status do card, spark-bars de 12 meses e Drawer de evolução (usa apenas `computeGoalPeriodEvolution`, que lê `progressEntries`/`indicatorEntries`). <br>3) Em metas numéricas, apenas o resumo (`X/Y concluídas (%)`) aparece no rodapé do card; não há detalhamento da contribuição das tarefas no Drawer nem lista das tarefas vinculadas. <br>4) `ActionPlansModule.tsx` não recebe `onDataChanged` em `App.tsx:529-536` para notificar mudança de progresso global (`refreshTick`). |
| **R3. Acompanhamento e abertura do item superior ao clicar no vínculo** | Não implementado | **Gap total** | 1) `GoalsModule.tsx:769` exibe `Objetivo: {obj.name}` como texto estático não clicável. <br>2) `ActionPlansModule.tsx:760-764, 938-942` exibe apenas `BSC: {obj.name}` no Kanban/Lista como texto estático, **não exibe `goalId` (Meta/KR pai)** em nenhuma das 5 visualizações (`kanban`, `table`, `list`, `calendar`, `timeline`). <br>3) Não existe modal/painel de detalhes do item superior ao clicar no vínculo nem botão funcional para navegar para a aba do item superior (e focar/abrir o item). <br>4) No `OkrCascadeMindMap.tsx`, clicar nos nós não abre detalhes nem navega para o item. |
| **R4. Preservação de dados, autenticação e demais módulos** | Estável no estado atual | **Baixo risco se preservada compatibilidade** | 1) Auth/login (`AuthScreen.tsx`), isolamento `CLIENT` (`ClientPortalShell.tsx`) e tokens em memória (`api.ts`) não dependem dos fluxos OKR. <br>2) Consumidores de `Goal` (`GoalsPerformanceCharts.tsx`, `goalChartSeries.ts`, `ReportsModule.tsx`, `clientPortalEngine.ts`, `workflowConnectionsEngine.ts`) assumem campos `direction`, `initialValue`, `currentValue`, `targetValue`, `rangeMin`, `rangeMax`; novos campos ou `goalType` precisam manter fallback seguro para esses módulos. |

---

## 2. Navegação e Arquitetura de Abas (`AppShell.tsx`, `App.tsx`, `navigation.ts`)

### 2.1 Rotas e Menu Lateral
- `src/utils/navigation.ts:20-63` define as rotas canônicas:
  - `strategy` → `/estrategia` (`Identidade & Objetivos`, seção `ESTRATÉGIA`)
  - `goals` → `/metas` (`Metas`, seção `ESTRATÉGIA`)
  - `bsc` → `/bsc` (`Mapa BSC`, seção `ESTRATÉGIA`, filtrada se `!usarBsc` em `getVisibleNavItems` linhas `72-76`)
  - `actions` → `/planos-de-acao` (`Planos de ação (5W2H)`, seção `EXECUÇÃO`)
- `src/modules/AppShell.tsx:250-377`:
  - `hasBscCascade = visibleNavItems.some((i) => i.key === 'bsc')` (depende de `activeCompany?.usarBsc`).
  - `cascadeKeys = new Set<NavModule>(['bsc', 'goals', 'actions'])` (`linha 254`).
  - **Problema de alinhamento R1:**
    1. Quando `usarBsc === false` (valor padrão para novas empresas em `CompaniesModule.tsx:95`), o grupo `Cascata OKR & BSC` **não é renderizado**. Os itens aparecem separados em `ESTRATÉGIA` (`Identidade & Objetivos`, `Metas`) e `EXECUÇÃO` (`Diagnóstico`, `Planos de ação (5W2H)`), e não há acesso à aba `Mapa de Cascata OKR`.
    2. Quando `usarBsc === true` e sidebar não está recolhida (`(!collapsed || isMobile)` linha `263`), `'strategy'` (`Identidade & Objetivos`) **não está em `cascadeKeys`**, fazendo aparecer `Identidade & Objetivos` duplicado: uma vez sob `ESTRATÉGIA` (`strategy` → `BscModule` em `mode="strategy"`) e outra dentro de `Cascata OKR & BSC` (`bsc-map` com label `Identidade & Objetivos`, badge `BSC` → `BscModule` em `mode="bsc"`).
    3. Quando a sidebar está recolhida (`collapsed === true`), o grupo `Cascata OKR & BSC` também não é usado (renderiza botões individuais).
- `src/App.tsx:184-189`: Há um guard que redireciona `activeModule === 'bsc'` para `'strategy'` sempre que `!activeCompany.usarBsc`.
- `src/App.tsx:491-537`:
  - `strategy` e `bsc` renderizam `BscModule` com `onNavigateModule={(m) => navigateTo(m)}`.
  - `goals` renderiza `GoalsModule` com `focusIndicatorId` (`102, 524-525`), `onDataChanged={bumpRefresh}`, `onNavigate={navigateTo}`. **Não possui** prop para focar/abrir/criar meta vinculada a um `objectiveId` ou focar um `goalId`.
  - `actions` renderiza `ActionPlansModule` apenas com `companyId`, `year`, `month`, `onNavigate={navigateTo}`. **Não possui** `onDataChanged` nem props para focar um `actionId` ou pré-vincular `goalId`/`objectiveId`.

---

## 3. CRUD, Listagem e Vinculação por Nível

### 3.1 Nível 1 — Objetivos Estratégicos (`src/modules/BscModule.tsx` e `src/components/OkrCascadeMindMap.tsx`)
- **Carregamento (`BscModule.tsx:170-190`):** busca em paralelo `/bsc`, `/indicators`, `/goals`, `/action-plans`, `/responsibles`.
- **Modos e Abas (`BscModule.tsx:71-73, 147-168, 435-455`):**
  - `mode === 'strategy'` → fixa `activeTab = 'planning'` (Identidade Missão/Visão/Valores + tabela `Catálogo de objetivos estratégicos`). O seletor de abas `Mapa estratégico` / `Cascata BSC` só aparece quando `company.usarBsc && mode === 'bsc'` (`linha 435`).
  - `activeTab === 'map'` (`480-632`): cards por perspectiva (`BSC_PERSPECTIVES`). **Detalhe:** objetivos com `perspective === ''` ("Sem perspectiva (opcional)", permitido no formulário `linha 818`) ficam invisíveis na aba `map` (`linha 483` usa `o.perspective === persp.key`).
  - `activeTab === 'cascade'` (`635-645`): renderiza `<OkrCascadeMindMap />`.
- **Progresso exibido no Objetivo (`BscModule.tsx:329-333, 523, 560-574, 744-746`):**
  - Usa `computeObjectiveProgress(obj, goals, actions).progressPercent` (`src/utils/okrCascadeEngine.ts:111-159`), que faz média simples dos `progressPercent` dos KRs vinculados (`goal.objectiveId === obj.id`), ou média das `orphanActions` (`a.objectiveId === obj.id && !a.goalId`) caso não haja KRs, ou fallback para `objective.progressPercent`.
- **Criação vinculada a partir do Objetivo (`BscModule.tsx:82-100, 337-348, 363-390, 983-1071`):**
  - Botão `+ Novo Key Result` nos cards do Mapa (`linha 586-593`), `+ KR` na tabela de Planejamento (`linha 748-754`) e `+ KR` nos nós de Objetivo do `OkrCascadeMindMap` (`OkrCascadeMindMap.tsx:223-235`) abrem `quickKrModal`.
  - **Limitações do `quickKrModal`:** só tem `name`, `progressSource` (`'activities' | 'metric'`), `targetValue` (input HTML `type="number"`, violando padrão `BrNumericInput`, apenas quando `'metric'`), `responsibleId`/`ownerName` e `dueDate`. Hardcoda `initialValue: 0`, `currentValue: 0` (`373-374`), não permite escolher direção/tipo de meta, indicador, modo de acompanhamento mensal (`trackingMode`) nem data inicial, e não chama `onDataChanged`.
- **Gaps no `OkrCascadeMindMap.tsx` e `okrCascadeEngine.ts:197-418`:**
  - `buildOkrCascadeFlowGraph` não exibe `orphanActions` (ações com `objectiveId` sem `goalId`) nem `goals` órfãs (`objectiveId === null`).
  - Clicar em um nó do grafo não abre detalhes nem navega para a aba do item (só existem os botões `+ KR`, `+ Ação` e colapsar filhos, além dos botões globais `Ver Key Results` e `Ver Atividades` na toolbar `355-372`).

### 3.2 Nível 2 — Metas / Key Results (`src/modules/GoalsModule.tsx`)
- **Carregamento (`GoalsModule.tsx:162-190`):** busca `/goals` (retorna `{ goals, history, progress }`), `/indicators`, `/entries?year=${year}`, `/bsc`, `/action-plans`, `/responsibles`.
- **Listagem e Filtros (`GoalsModule.tsx:449-869`):**
  - Strip de período (meses Jan–Dez). **Não há filtro por `objectiveId`, status ou tipo/fonte de progresso.**
  - Cards em grid 2 colunas (`573-867`) + Slide-over Drawer de Evolução Mensal & Histórico (`872-1297`).
- **Criação / Edição (`GoalsModule.tsx:227-314, 1300-1483`):**
  - `objectiveId` usa `<SearchableSelect clearable />` (`1360-1366`), mantendo o vínculo opcional (`form.objectiveId ? Number(form.objectiveId) : null` na `linha 291`).
  - `indicatorId` também é opcional (`1340-1358`).
  - Criação vinculada de atividade a partir da Meta existe via `quickAction` (`134-150, 803-819, 1486-1572`), enviando `goalId: quickAction.goalId` e `objectiveId: quickAction.objectiveId`.
  - **Não existe** forma de abrir `GoalsModule` com `objectiveId` pré-selecionado vindo da aba de Objetivos (nem link de volta para Objetivos no cabeçalho `410-436`).
- **Vínculo superior no card (`GoalsModule.tsx:767-770`):**
  - Renderizado como `<span className="truncate">{obj ? \`Objetivo: ${obj.name}\` : DIRECTION_LABELS[g.direction]}</span>` — **não é clicável, não abre modal/painel de detalhes do Objetivo e não navega para a aba de Objetivos**.

### 3.3 Nível 3 — Planos de Ação 5W2H / Tarefas (`src/modules/ActionPlansModule.tsx`)
- **Carregamento (`ActionPlansModule.tsx:140-163`):** busca `/action-plans?year=${year}&month=${month}`, `/bsc`, `/indicators`, `/goals`, `/diagnostics`, `/responsibles`.
- **Listagem e Filtros (`ActionPlansModule.tsx:242-253, 561-632`):**
  - 5 visualizações: `kanban`, `table`, `list`, `calendar`, `timeline`.
  - Filtros existentes: busca textual (`search`), `priorityFilter`, `objectiveFilter`. **Falta `goalFilter` (filtro por Meta/KR)!**
- **Criação / Edição (`ActionPlansModule.tsx:264-366, 1146-1457`):**
  - Campos de vínculo estratégicos (`1316-1377`): `objectiveId`, `indicatorId`, `goalId`, `diagnosticId` (todos opcionais, `null` se vazios).
  - Ao selecionar `goalId` (`1351-1362`), se `matchedGoal?.objectiveId != null`, o formulário preenche `objectiveId` automaticamente. Porém:
    - Ao selecionar `objectiveId` primeiro, a lista de `goalId` (`1363`) não filtra nem destaca as metas daquele objetivo.
    - Se o usuário trocar `objectiveId` depois de escolher `goalId`, um `goalId` inconsistente permanece selecionado até ser alterado manualmente.
- **Exibição de vínculos hierárquicos nas 5 views:**
  - `kanban` (`760-764`): exibe apenas `BSC: {obj.name}` (texto estático). **Não exibe `goalId`!**
  - `list` (`938-942`): exibe apenas `Objetivo BSC: {obj.name}` (texto estático). **Não exibe `goalId`!** (Obs.: `const ind = ...` na linha `901` nem é usada; `goalById` nem existe no componente).
  - `table`, `calendar`, `timeline`: **não exibem nem `objectiveId` nem `goalId`**.
  - Nenhuma view possui clique no vínculo superior para abrir detalhes do Objetivo ou Meta/KR em modal/painel com botão de navegação.
- **Atualização de conclusão (`368-423`):**
  - `handleMoveStatus` seta `completionPercent = 100` quando movido para `'done'`; `handleToggleChecklistItem` recalcula `completionPercent` e move para `'done'` se chegar a 100%.
  - Como `ActionPlansModule` não recebe `onDataChanged` de `App.tsx`, ações alteradas não disparam `bumpRefresh()` para componentes externos (embora `apiFetch` invalide o cache GET de `/api/companies/${companyId}` em mutações, garantindo dados frescos ao trocar de módulo).

---

## 4. Tipos / Modos de Meta (UI Atual vs R2)

### 4.1 O que existe hoje na UI (`GoalsModule.tsx` e `types.ts`)
1. **`progressSource` (`src/types.ts:783`, `GoalsModule.tsx:1369-1386`):**
   - `'metric'`: `"Meta numérica / indicador vinculado (valor inicial → alvo)"`
   - `'activities'`: `"Automático pela execução das atividades (Planos de Ação 5W2H)"`
2. **`direction` (`src/types.ts:45-48`, `GoalsModule.tsx:79-83, 1399-1409`):**
   - `'higher_better'`: `"Quanto maior, melhor"`
   - `'lower_better'`: `"Quanto menor, melhor"`
   - `'target_range'`: `"Permanecer dentro de uma faixa ideal"`
3. **`trackingMode` (`src/types.ts:816`, `GoalsModule.tsx:85-89, 1390-1396`):**
   - `'cumulative'`: `"Soma acumulada mês a mês"`
   - `'snapshot'`: `"Evolução mensal direta / posição"`
   - `'average'`: `"Média acumulada no período"`
4. **Unidade da Meta (`GoalsModule.tsx:390-391`):**
   - `const activeUnit = selectedFormInd?.unit || 'decimal';` — se a meta não estiver vinculada a um `Indicator`, a unidade é sempre `'decimal'` (não há seletor de unidade/% na própria meta).

### 4.2 Mapeamento vs os 4 modos exigidos em R2

| Modo exigido (R2) | Suporte atual no Frontend | Gaps específicos |
|---|---|---|
| **1. Aumentar (adição)** | Parcial (`direction: 'higher_better'` + `trackingMode: 'cumulative' \| 'snapshot'`) | Não há opção explícita/intuitiva com essa nomenclatura no seletor de tipo de meta; usuário precisa combinar 3 dropdowns (`progressSource`, `trackingMode`, `direction`). |
| **2. Diminuir (redução)** | Parcial (`direction: 'lower_better'`) | Mesmo problema: não aparece como tipo explícito "Diminuir (redução)"; `calculateGoalProgress` (`analyticsEngine.ts:149-158`) já calcula redução `(initialValue - currentValue) / (initialValue - targetValue)`. |
| **3. Alcançar um indicador de tarefa específico** | Parcial / Ambíguo (`progressSource: 'activities'` ou `indicatorId`) | Hoje `'activities'` apenas tira a média de `completionPercent` das tarefas 5W2H vinculadas (de 0 a 100%). Não existe distinção explícita nem campo para metas baseadas em indicador de tarefa específico (ex.: meta baseada na conclusão de tarefas/entregas específicas vs indicador numérico de KPI) nem exibição integrada na UX. |
| **4. Alcançar uma porcentagem específica (objetivo X)** | **Ausente** | 1) Sem `indicatorId` de unidade `percent`, `GoalsModule` força `activeUnit = 'decimal'` (`linha 391`), impossibilitando cadastrar alvo `X%` diretamente. <br>2) No modo `progressSource === 'activities'`, `computeKeyResultProgress` (`okrCascadeEngine.ts:73-83`) assume sempre alvo 100% (`activitiesAvgPercent`), ignorando `targetValue` (objetivo `X%`) e `initialValue`/`direction`. <br>3) Quando `progressSource === 'activities'` é selecionado no modal (`1369-1386`), os campos numéricos `initialValue`, `targetValue`, `trackingMode`, `direction` continuam todos visíveis sem adaptação contextual. |

---

## 5. Como Progresso e Contribuição das Tarefas São Exibidos Hoje

1. **Inconsistência grave em `GoalsModule.tsx` para metas baseadas em atividades (`progressSource === 'activities'`):**
   - `computeGoalPeriodEvolution` (`src/utils/goalEvolution.ts:109-388`) só lê `progressEntries` (check-ins manuais mensais), `indicatorEntries` (lançamentos de indicador) e `goal.currentValue`. **Não calcula nem considera tarefas (`actions`)!**
   - Em `GoalsModule.tsx`:
     - **KPIs do topo (`363-375`)**: usam `ev.status` e `ev.movementSentiment` (logo, metas `'activities'` ficam com 0% / `Em atenção` a menos que `goal.currentValue` tenha sido persistido pelo backend e sem série mensal!).
     - **Gráfico de barras comparativo (`377-388`)**: usa `ev.progressPercent`.
     - **Status no topo do card (`627-629`)**: usa `getGoalStatusLabel(ev.status)`.
     - **Grid de métricas do período (`633-686`) e Spark-bars 12 meses (`688-755`)**: usam `ev.*` e exibem `formatIndicatorValue(..., unit='decimal', dec=2)`.
     - **Barra de progresso inferior (`758-787`)**: calcula `krSummary = computeKeyResultProgress(g, actions)` e mostra `displayPct = g.progressSource === 'activities' ? krSummary.progressPercent : ev.progressPercent`, **mas a cor da barra (`776-783`) ainda mistura `ev.status` (`ev.status === 'em_atraso'` / `'atencao'`)** em vez de `krSummary.status`!
     - **Slide-Over Drawer (`872-1297`)**: usa exclusivamente `drawerEvolution` — **não exibe o progresso real por tarefas nem a lista de tarefas vinculadas**.
2. **Em metas numéricas / com indicador (`progressSource === 'metric'`):**
   - O card exibe no rodapé (`789-802`): `Atividades: {krSummary.activitiesDone}/{krSummary.activitiesTotal} concluídas ({krSummary.activitiesAvgPercent}%)` sem alterar `ev.progressPercent` (que vem do indicador/lançamento).
   - **Gap para R2:** falta exibir a contribuição/acompanhamento das tarefas vinculadas de forma detalhada (lista das tarefas vinculadas, status e percentual individual) dentro do card expandido ou Drawer da meta, deixando claro que **não sobrescreve** o valor numérico lançado do indicador.
3. **Em Objetivos (`BscModule.tsx` e `OkrCascadeMindMap.tsx`):**
   - `BscModule` e `OkrCascadeMindMap` usam `computeObjectiveProgress` (`okrCascadeEngine.ts:111-159`), que chama `computeKeyResultProgress` para cada KR vinculado.
   - **Nota:** `computeKeyResultProgress` (`okrCascadeEngine.ts:84-95`) para `progressSource !== 'activities'` usa `goal.currentValue` direto (não `computeGoalPeriodEvolution`), podendo divergir do `%` exibido no card da meta em `GoalsModule` se a meta tiver lançamentos mensais acumulados/média em `goal_monthly_progress` ou `monthly_entries` sem atualizar `goal.currentValue` para o mês selecionado.

---

## 6. O Que Falta Para Atender R1, R2, R3 e R4 no Frontend

### 6.1 Para R1 (Criação vinculada + Vínculo opcional + Alinhamento de abas)
1. **Menu lateral / acesso unificado (`AppShell.tsx`, `navigation.ts`):**
   - Garantir que o fluxo sequencial `Objetivos → Metas (KRs) → Planos de Ação (5W2H)` seja claro e acessível tanto com `usarBsc = true` quanto `usarBsc = false` (sem duplicar `Identidade & Objetivos` na sidebar).
2. **Abertura contextual entre abas (`App.tsx`, `BscModule.tsx`, `GoalsModule.tsx`, `ActionPlansModule.tsx`):**
   - Suportar intenções de foco/criação em `App.tsx` (similar ao padrão já existente `goalFocusIndicatorId` e `pendingReportId`):
     - `BscModule`: focar/destacar ou abrir modal de detalhe de um `objectiveId`; botão "Criar Meta (KR) vinculada" (seja via modal completo reutilizável ou navegando para `goals` já com `objectiveId` pré-preenchido e mantendo seleção opcional).
     - `GoalsModule`: props `focusGoalId` / `createForObjectiveId` + filtro por `objectiveId` + botão para criar Tarefa (5W2H) vinculada (via modal ou navegando para `actions` com `goalId` e `objectiveId` pré-preenchidos).
     - `ActionPlansModule`: props `focusActionId` / `createForGoalId` / `createForObjectiveId` + `goalFilter` (filtro por Meta/KR) + filtro/sincronização consistente entre `objectiveId` e `goalId` no formulário (mantendo ambos opcionais).

### 6.2 Para R2 (4 Opções de Meta + Propagação Justificada)
1. **Modelo & Formulário de Metas (`types.ts`, `GoalsModule.tsx`, `BscModule.tsx`):**
   - Expor os 4 tipos/modos de meta de forma clara na criação/edição (tanto em `GoalsModule` quanto no `quickKrModal` do `BscModule`, ou unificando o modal):
     1. Aumentar (adição)
     2. Diminuir (redução)
     3. Alcançar indicador de tarefa específico
     4. Alcançar porcentagem específica (objetivo X)
   - Adaptar os campos exibidos no formulário conforme o modo escolhido (ex.: ocultar/desabilitar campos de indicador quando for baseado puramente em tarefas; permitir informar unidade `%` e alvo `X%` no modo porcentagem específica; usar `BrNumericInput` no `quickKrModal`).
2. **Consistência de cálculo e exibição em `GoalsModule.tsx` e `okrCascadeEngine.ts`:**
   - Unificar a fonte de cálculo de `GoalsModule` (KPIs do topo, gráfico de barras, status do card, barra de progresso e Drawer) para respeitar metas baseadas em tarefas/porcentagem e metas numéricas/indicador.
   - Em metas numéricas/indicador, exibir no Drawer (e resumo no card) as tarefas 5W2H vinculadas e sua contribuição percentual/conclusão **sem sobrescrever** o valor numérico do indicador.
   - Passar `onDataChanged` para `ActionPlansModule` e `BscModule` em `App.tsx` para manter HUD/Jornada/cache sincronizados após edições.

### 6.3 Para R3 (Exibição de Vínculos e Abertura do Item Superior na Própria Tela)
1. **Componente reutilizável de inspeção do item superior (ex.: `ParentHierarchyModal` ou Drawer/Modal compartilhado):**
   - Em **Metas (`GoalsModule.tsx`)**: tornar o vínculo `Objetivo: {obj.name}` (no card e no Drawer) um botão/badge interativo clicável. Ao clicar, abrir Modal/Painel na própria tela com os detalhes do Objetivo pai (nome, perspectiva, descrição/justificativa, responsável, prazo, status, progresso consolidado, lista de KRs vinculados) e um botão funcional `"Ir para aba de Objetivos"` (que fecha o modal e navega para `bsc` ou `strategy` conforme `company.usarBsc`, idealmente destacando o objetivo).
   - Em **Planos de Ação (`ActionPlansModule.tsx`)**: exibir explicitamente os vínculos com **Meta/KR pai (`goalId`)** e **Objetivo pai (`objectiveId`)** nos cards Kanban, Tabela e Lista (e opcionalmente Cronograma). Tornar ambos clicáveis para abrir um Modal/Painel na própria tela com os detalhes do item superior (Meta/KR ou Objetivo, incluindo progresso, direção/alvo, responsável, prazo e itens vinculados) + botão funcional `"Ir para aba de Metas"` ou `"Ir para aba de Objetivos"`.
   - Em **Mapa de Cascata OKR (`OkrCascadeMindMap.tsx`)**: opcionalmente permitir clicar no nó para abrir o mesmo painel de detalhes + navegação direta para a aba do item.

### 6.4 Para R4 (Impactos em Outros Módulos e Autenticação)
- **Autenticação & Portal do Cliente (`AuthScreen.tsx`, `ClientPortalShell.tsx`, `api.ts`):**
  - Nenhum acoplamento direto com `goals`/`bsc`/`action-plans` na camada de login/sessão. `apiFetch` usa `memoryToken` e `invalidateApiCacheForMutation` limpa automaticamente o cache de `/api/companies/${companyId}` em mutações.
  - `ClientPortalView.tsx` consome dados já resolvidos de `/api/portal/dashboard` (e `clientPortalEngine.ts` usa `calculateGoalProgress` no servidor/utilitário).
- **Módulos consumidores de `Goal` e `StrategicObjective` que devem ser preservados com fallback seguro:**
  - `src/components/dashboard/GoalsPerformanceCharts.tsx` e `src/utils/goalChartSeries.ts` (`CompanyDashboardModule.tsx:1488-1495`, widget `goals_comparison`): consomem `Goal[]` e usam `goal.direction`, `goal.targetValue`, `goal.rangeMin`, `goal.rangeMax`, `goal.monthlyTargets`.
  - `src/utils/goalTargetResolver.ts`: usado por `CompanyDashboardModule`, `MonthlyEntriesModule` e `workflowConnectionsEngine`.
  - `src/modules/ReportsModule.tsx:807-844`: renderiza metas usando `calculateGoalProgress`.
  - `src/modules/DiagnosticsModule.tsx:263-272` e `src/modules/MindMapModule.tsx:2618-2653`: criam Objetivos/Metas/Ações via API com payloads parciais (`initialValue`, `targetValue`, `direction`) — qualquer novo campo em `Goal` precisa ter default/opcionalidade compatível para não quebrar esses fluxos!
  - `src/modules/MeetingsModule.tsx:284` e `src/utils/workflowConnectionsEngine.ts`: criam `action-plans` e leem `goal.status` — manter `goal.status` (`no_prazo | atencao | em_atraso | atingida`) inalterado.
  - `src/utils/navigation.test.ts` e `src/utils/okrCascadeEngine.test.ts`: se rotas/navItems mudarem em `navigation.ts`, `navigation.test.ts` precisará permanecer compatível ou ser atualizado de forma consciente.
