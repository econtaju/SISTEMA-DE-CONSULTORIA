# Handoff Report — Survey Explorer (Frontend & UI Flows)

**Resumo:** A camada frontend possui uma implementação inicial da cascata OKR & BSC (`AppShell.tsx`, `BscModule.tsx`, `OkrCascadeMindMap.tsx`, `GoalsModule.tsx`, `ActionPlansModule.tsx`, `okrCascadeEngine.ts`), mas apresenta gaps críticos para R1, R2 e R3: grupo de cascata condicionado a `usarBsc`, modos de meta incompletos (apenas `progressSource: 'metric' | 'activities'` e `direction`), divergência de cálculo entre `computeGoalPeriodEvolution` e `computeKeyResultProgress` em `GoalsModule.tsx`, ausência de exibição de `goalId` em `ActionPlansModule.tsx` e ausência total de modal/painel de detalhes + navegação ao clicar no vínculo superior.

Relatório completo detalhado em: `.agents/teamwork/teamwork_explorer_survey_1/survey_report.md`

---

## 1. Observation

1. **Navegação e Menu Lateral (`src/modules/AppShell.tsx`, `src/utils/navigation.ts`, `src/App.tsx`):**
   - `src/utils/navigation.ts:42-63`: `CORE_NAV_ITEMS` define `strategy` (`/estrategia`), `goals` (`/metas`), `bsc` (`/bsc`) em `ESTRATÉGIA`, e `diagnostics` (`/diagnostico`), `actions` (`/planos-de-acao`) em `EXECUÇÃO`.
   - `src/utils/navigation.ts:72-76`: `getVisibleNavItems(usarBsc)` oculta `bsc` quando `usarBsc === false` (padrão de novas empresas em `src/modules/CompaniesModule.tsx:95`: `usarBsc: false`).
   - `src/modules/AppShell.tsx:250-377`: `hasBscCascade = visibleNavItems.some((i) => i.key === 'bsc')` e `cascadeKeys = new Set<NavModule>(['bsc', 'goals', 'actions'])`. Quando `hasBscCascade && (!collapsed || isMobile)`, exibe o grupo `Cascata OKR & BSC` (4 links: `Identidade & Objetivos` -> `bsc` subtab `map`, `Key Results (Metas)` -> `goals`, `Atividades (5W2H)` -> `actions`, `Mapa de Cascata OKR` -> `bsc` subtab `cascade`), deixando `strategy` (`Identidade & Objetivos`) renderizado separadamente logo acima (`linhas 379-406`).
   - `src/App.tsx:491-537`: `GoalsModule` recebe `focusIndicatorId`, `onDataChanged`, `onNavigate`, mas não recebe props de foco/criação por `objectiveId` ou `goalId`; `ActionPlansModule` recebe apenas `companyId`, `year`, `month`, `onNavigate` (sem `onDataChanged`, `focusGoalId`, `focusObjectiveId` ou `focusActionId`).

2. **Objetivos & Mapa de Cascata (`src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`, `src/utils/okrCascadeEngine.ts`):**
   - `src/modules/BscModule.tsx:71-73, 435-455`: O seletor de abas `Mapa estratégico` / `Cascata BSC` só renderiza quando `company.usarBsc && mode === 'bsc'`. Em `mode === 'strategy'` (usado quando `usarBsc === false` ou via `/estrategia`), `activeTab` é fixo em `'planning'` e `OkrCascadeMindMap` não é acessível.
   - `src/modules/BscModule.tsx:483`: Na aba `map`, `objectives.filter((o) => o.perspective === persp.key)` oculta objetivos cadastrados sem perspectiva (`perspective: ''`, permitido na `linha 818`).
   - `src/modules/BscModule.tsx:82-100, 363-390, 983-1071`: `quickKrModal` permite criar KR vinculado a `objectiveId`, mas só oferece `name`, `progressSource` (`'activities' | 'metric'`), `targetValue` (com `<input type="number">` simples), `responsibleId`/`ownerName` e `dueDate`, fixando `initialValue: 0, currentValue: 0` sem `direction`, `indicatorId`, `trackingMode`, `startDate` ou `onDataChanged`.
   - `src/utils/okrCascadeEngine.ts:197-418` e `src/components/OkrCascadeMindMap.tsx:143-280`: `buildOkrCascadeFlowGraph` monta a árvore `perspective -> objective -> key_result -> activity`, mas ignora `orphanActions` (`objectiveId` sem `goalId`) e metas sem `objectiveId`. Clicar nos nós do mapa não abre modal de detalhes nem navega para o item.

3. **Metas / Key Results (`src/modules/GoalsModule.tsx`, `src/utils/goalEvolution.ts`, `src/utils/analyticsEngine.ts`):**
   - `src/modules/GoalsModule.tsx:1369-1451`: O modal de criação/edição expõe `progressSource` (`'metric' | 'activities'`), `trackingMode` (`'cumulative' | 'snapshot' | 'average'`), `direction` (`'higher_better' | 'lower_better' | 'target_range'`), `indicatorId` (opcional) e `objectiveId` (opcional, `SearchableSelect` com `clearable` padrão `true`).
   - `src/modules/GoalsModule.tsx:391`: `const activeUnit = selectedFormInd?.unit || 'decimal'`. Sem `indicatorId` percentual, a meta sempre formata valores em decimal, não havendo modo dedicado para "alcançar porcentagem específica (objetivo X)" nem para "alcançar indicador de tarefa específico".
   - `src/modules/GoalsModule.tsx:363-388, 577, 627-755, 872-1297`: Os KPIs do topo, o `BarChart`, o status no cabeçalho do card, o grid mensal, as spark-bars de 12 meses e o Slide-Over Drawer usam exclusivamente `evolutionByGoalId` (`computeGoalPeriodEvolution`, `src/utils/goalEvolution.ts:109-388`), que não lê `actions` nem trata `progressSource === 'activities'`. Apenas a barra inferior do card (`linhas 759-787`) usa `krSummary.progressPercent`, mas mantendo a cor baseada em `ev.status` (`linhas 776-783`).
   - `src/modules/GoalsModule.tsx:789-823`: Para metas com `actions`, exibe `Atividades: {done}/{total} concluídas ({avg}%)` e botão `+ Nova atividade`, mas o Drawer (`872-1297`) não lista as tarefas vinculadas nem detalha sua contribuição.
   - `src/modules/GoalsModule.tsx:769`: Exibe `{obj ? \`Objetivo: ${obj.name}\` : DIRECTION_LABELS[g.direction]}` como `<span>` não clicável; não há modal do objetivo pai nem botão para ir à aba de Objetivos.

4. **Planos de Ação 5W2H (`src/modules/ActionPlansModule.tsx`):**
   - `src/modules/ActionPlansModule.tsx:573-594`: Possui filtros de busca, `priorityFilter` e `objectiveFilter`, mas não possui filtro por `goalId`.
   - `src/modules/ActionPlansModule.tsx:1316-1377`: O formulário permite `objectiveId` e `goalId` opcionais (`null` quando vazios). Ao escolher `goalId` (`1351-1362`), preenche `objectiveId` se `matchedGoal?.objectiveId != null`, mas escolher `objectiveId` não filtra as opções de `goalId` (`1363`).
   - `src/modules/ActionPlansModule.tsx:760-764, 831-890, 938-942`: `kanban` e `list` exibem apenas `BSC: {obj.name}` / `Objetivo BSC: {obj.name}` como texto estático; **nenhuma das 5 views** (`kanban`, `table`, `list`, `calendar`, `timeline`) exibe `goalId` (Meta/KR pai), abre detalhes do item superior ao clicar ou oferece botão para ir à aba do item superior.

5. **Demais Módulos, Auth e Testes Baseline:**
   - `src/modules/AuthScreen.tsx`, `src/modules/ClientPortalShell.tsx` e `src/services/api.ts`: autenticação por `memoryToken` e isolamento `CLIENT` em `/portal` são independentes dos fluxos OKR; `invalidateApiCacheForMutation` (`src/services/api.ts:30-46`) limpa o cache GET de `/api/companies/${companyId}` em qualquer mutação.
   - Outros consumidores de `Goal`/`Objective`/`ActionPlan`: `src/components/dashboard/GoalsPerformanceCharts.tsx`, `src/utils/goalChartSeries.ts`, `src/utils/goalTargetResolver.ts`, `src/modules/ReportsModule.tsx:807-844`, `src/utils/clientPortalEngine.ts:412-495`, `src/modules/DiagnosticsModule.tsx:250-275`, `src/modules/MindMapModule.tsx:2618-2653`, `src/modules/MeetingsModule.tsx:284`, `src/utils/workflowConnectionsEngine.ts`.
   - Baseline verificado via `npm run lint && npm test`: `tsc --noEmit` passou sem erros e `66/66` testes unitários passaram.

---

## 2. Logic Chain

1. **R1 (Sequenciamento e criação vinculada mantendo vínculo opcional):** Como `AppShell.tsx:263` condiciona o grupo `Cascata OKR & BSC` a `usarBsc === true` (desativado por padrão em `CompaniesModule.tsx:95`) e duplica `strategy` fora do grupo, o fluxo sequencial Objetivo → Metas → Tarefas fica fragmentado para empresas sem `usarBsc` e redundante para empresas com `usarBsc`. Além disso, `BscModule.tsx:983-1071` cria KRs via modal simplificado incompleto e não há passagem de contexto (`objectiveId`/`goalId`) entre `BscModule`, `GoalsModule` e `ActionPlansModule` em `App.tsx`. Os vínculos `objectiveId` e `goalId` já são opcionais nos formulários e payloads, bastando preservá-los assim.
2. **R2 (4 tipos de meta e propagação justificada):** Como `GoalsModule.tsx` expõe apenas `progressSource` (`'metric' | 'activities'`) + `direction` (`'higher_better' | 'lower_better' | 'target_range'`) + `activeUnit = selectedFormInd?.unit || 'decimal'` (`linha 391`), não existem na UI modos explícitos e contextualizados para os 4 cenários exigidos (aumentar/adição, diminuir/redução, alcançar indicador de tarefa específico e alcançar porcentagem específica). E como `GoalsModule.tsx` mistura `computeGoalPeriodEvolution` (topo, gráfico, status, spark-bars, drawer) com `computeKeyResultProgress` (apenas o número da barra inferior), metas baseadas em tarefas exibem 0% / status errado na maioria da tela, enquanto metas numéricas não mostram as tarefas vinculadas no Drawer.
3. **R3 (Vínculos hierárquicos clicáveis + modal de detalhe + botão de navegação):** Como `GoalsModule.tsx:769` renderiza o objetivo pai como texto estático e `ActionPlansModule.tsx` não renderiza `goalId` em nenhuma view (e renderiza `objectiveId` como texto estático apenas em Kanban e Lista), o usuário não consegue inspecionar o item superior nem saltar diretamente para a aba correspondente a partir do vínculo.
4. **R4 (Preservação de dados, auth e módulos):** Como `DiagnosticsModule`, `MindMapModule`, `ReportsModule`, `CompanyDashboardModule` (`GoalsPerformanceCharts`), `ClientPortalEngine` e `workflowConnectionsEngine` consomem `Goal` assumindo `direction`, `initialValue`, `currentValue`, `targetValue`, `rangeMin`, `rangeMax` e `status`, qualquer evolução do frontend e dos tipos precisa manter compatibilidade retroativa com registros existentes e novos campos opcionais/com default seguro.

---

## 3. Caveats

- Esta investigação cobriu estritamente a camada Frontend (`src/`) e apenas consultou `server/okrCascadeService.ts` e `server/okrRoutes.ts` de forma read-only para confirmar contratos de API já existentes; detalhes de schema SQL, migrações e rotas completas de `/goals`, `/bsc` e `/action-plans` em `server/routes.ts` devem ser cruzados com o Explorer de Backend/DB.
- Não foi executada renderização E2E em browser nesta etapa (apenas leitura estática de código + `npm run lint` e `npm test`).

---

## 4. Conclusion

O frontend já possui a base estrutural da cascata (`objectiveId` em `goals`, `goalId` + `objectiveId` em `action_plans`, `progressSource` e `okrCascadeEngine.ts`), mas necessita de ajustes coordenados em **5 frentes no frontend**:
1. **Navegação e Contexto (`AppShell.tsx`, `App.tsx`, `navigation.ts`):** Unificar/alinhar a exposição sequencial `Objetivos → Metas (KRs) → Planos de Ação (5W2H)` (independente de `usarBsc`, evitando duplicidade de `Identidade & Objetivos`) e adicionar estado de foco/criação vinculada entre módulos (`onDataChanged` também em `ActionPlansModule` e `BscModule`).
2. **4 Opções de Meta (`types.ts`, `GoalsModule.tsx`, `BscModule.tsx`):** Estruturar claramente na UI os 4 modos exigidos (aumentar/adição, diminuir/redução, alcançar indicador de tarefa específico, alcançar porcentagem específica X), adaptando dinamicamente os campos do modal (incluindo `quickKrModal` em `BscModule.tsx` com `BrNumericInput`) e mantendo `objectiveId`/`indicatorId` opcionais.
3. **Unificação de Progresso e Contribuição de Tarefas (`GoalsModule.tsx`, `okrCascadeEngine.ts`):** Corrigir KPIs, gráfico, status, spark-bars e Drawer de `GoalsModule.tsx` para refletir corretamente metas baseadas em tarefas/porcentagem; em metas numéricas/indicador, listar no Drawer as tarefas vinculadas e sua contribuição sem sobrescrever o valor do indicador.
4. **Vínculos Clicáveis + Modal/Painel Superior (`GoalsModule.tsx`, `ActionPlansModule.tsx`, `OkrCascadeMindMap.tsx`):** Exibir `goalId` e `objectiveId` nas views de `ActionPlansModule` (plus filtro `goalFilter` e filtragem contextual de `goalId` por `objectiveId` no modal) e `objectiveId` em `GoalsModule`, tornando todo vínculo superior clicável para abrir um modal/painel de detalhes na própria tela com botão funcional para navegar à aba do item superior.
5. **Compatibilidade R4:** Manter `AuthScreen`, `ClientPortalShell` e os consumidores de `Goal` (`GoalsPerformanceCharts`, `ReportsModule`, `DiagnosticsModule`, `MindMapModule`, `clientPortalEngine`) compatíveis com dados legados sem vínculo ou sem novos campos.

---

## 5. Verification Method

1. **Verificação estática de tipos e testes unitários atuais:**
   - `npm run lint` (`tsc --noEmit`) — atualmente exit 0.
   - `npm test` — atualmente `66/66` testes passando (incluindo `src/utils/navigation.test.ts` e `src/utils/okrCascadeEngine.test.ts`).
2. **Inspeção direta dos arquivos-alvo:**
   - `src/modules/AppShell.tsx:250-406` (sidebar e subabas BSC/OKR)
   - `src/modules/BscModule.tsx:71-100, 363-455, 480-645, 983-1130` (tabs, criação rápida de KR/Ação)
   - `src/modules/GoalsModule.tsx:363-396, 573-867, 872-1297, 1300-1483` (discrepância `ev` vs `krSummary`, modos de meta, vínculo estático)
   - `src/modules/ActionPlansModule.tsx:561-594, 760-764, 831-944, 1316-1377` (filtros, ausência de `goalId` nas views e de clique no vínculo superior)
   - `src/App.tsx:491-537` (props entre módulos)
3. **Condição de invalidação:** Caso alterações no backend alterem endpoints ou nomes de campos (`progressSource`, `goalType`, `targetPercent`, etc.), os contratos descritos na seção 4 e 6 do `survey_report.md` deverão ser revalidados contra o schema final da API.
