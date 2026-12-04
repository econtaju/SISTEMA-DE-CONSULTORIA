# Hard Handoff — Explorer M2 R1_1 (F7: Navegação Sequencial)

**Tipo:** Hard Handoff (Investigação concluída — somente leitura)  
**Data:** 2026-12-04T01:16:00Z  
**Agente:** `teamwork_explorer_m2_r1_1`  
**Milestone:** M2 — Iteração 1 (Foco: F7 — `src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, compatibilidade com `src/App.tsx` e consumidores)  

---

## Resumo Executivo

A duplicidade de `Identidade & Objetivos` na sidebar ocorre porque, quando `usarBsc === true`, `AppShell.tsx:254` define `cascadeKeys = new Set<NavModule>(['bsc', 'goals', 'actions'])` **sem incluir `'strategy'`**, fazendo `'strategy'` renderizar fora do acordeão sob `ESTRATÉGIA` com rótulo `Identidade & Objetivos`, enquanto o primeiro item dentro de `Cascata OKR & BSC` (`bsc-map` em `AppShell.tsx:275-286`) repete exatamente o rótulo `'Identidade & Objetivos'`. Além disso, quando `usarBsc === false` (padrão de novas empresas em `CompaniesModule.tsx:95`), `hasBscCascade` é `false` (`AppShell.tsx:250`) e o grupo sequencial não é renderizado, separando `Identidade & Objetivos` e `Metas` (sob `ESTRATÉGIA`) de `Planos de ação (5W2H)` (sob `EXECUÇÃO`, após `Diagnóstico`) e ocultando o acesso ao `Mapa de Cascata OKR`.

A solução proposta unifica o grupo sequencial **`Identidade & Objetivos → Metas (KRs) → Planos de Ação (5W2H) → Mapa de Cascata OKR`** para **ambos** os valores de `usarBsc` (quando a sidebar está expandida ou em mobile), inclui `'strategy'` em `cascadeKeys` para eliminar a duplicidade e a seção redundante, preserva `getVisibleNavItems` e a API existente de `navigation.ts` com novos tipos/helpers de `NavigationIntent` alinhados ao §3 de `PROJECT.md`, e mantém `src/App.tsx` 100% compatível sem alterações em M2.

---

## 1. Observation

### 1.1 Análise Linha a Linha — `src/utils/navigation.ts` (239 linhas)

- **Linhas 1–18:** Importa `FEATURES` (`../config/features`) e `NavModule` (`../types`). Exporta `DiagnosticsViewMode = 'gut' | 'mindmap'`, `NavItemSpec` (`key`, `label`, `section`, `path`) e `ResolvedNavigation` (`module`, `diagnosticsView?`, `redirectedFrom?`, `canonicalPath`).
- **Linhas 20–40 (`MODULE_PATHS`):** Mapeia todos os 18 valores de `NavModule` para URLs canônicas, incluindo `strategy: '/estrategia'`, `goals: '/metas'`, `bsc: '/bsc'`, `actions: '/planos-de-acao'`.
- **Linhas 42–63 (`CORE_NAV_ITEMS`):** Define os itens na ordem:
  - Linhas 54–56 (`ESTRATÉGIA`): `strategy` (`'Identidade & Objetivos'`, `/estrategia`), `goals` (`'Metas'`, `/metas`), `bsc` (`'Mapa BSC'`, `/bsc`).
  - Linhas 58–59 (`EXECUÇÃO`): `diagnostics` (`'Diagnóstico'`, `/diagnostico`), `actions` (`'Planos de ação (5W2H)'`, `/planos-de-acao`).
- **Linhas 65–70 (`FOOTER_SETTINGS_ITEM`):** `settings` (`'Configurações'`, `/configuracoes`).
- **Linhas 72–96 (`getVisibleNavItems(usarBsc: boolean)`):**
  - Linha 74: `if (item.key === 'bsc' && !usarBsc) return false;` — oculta `bsc` quando `usarBsc === false`; mantém `strategy`, `goals`, `diagnostics`, `actions` nas respectivas seções (`ESTRATÉGIA` e `EXECUÇÃO`).
  - Linhas 78–93: Injeta `gamification` e `operations` apenas quando `FEATURES.gamificacao` / `FEATURES.comercial` estão habilitadas.
- **Linhas 98–106 (`getCanonicalPath`):** Retorna `/mapa-mental` para `diagnostics` com view `'mindmap'`, ou `MODULE_PATHS[module] || '/'`.
- **Linhas 113–158 (`resolveModuleNavigation`):**
  - Linhas 138–144: Quando `target === 'bsc' && !usarBsc`, redireciona para `{ module: 'strategy', redirectedFrom: 'bsc', canonicalPath: '/estrategia' }`.
- **Linhas 160–239 (`PATH_TO_TARGET` e `resolveRoutePath`):** Normaliza URLs legadas/aliases (`/estrategia`, `/strategy`, `/bsc`, `/mapa-bsc`, `/metas`, `/planos-de-acao`, etc.) usando `resolveModuleNavigation`.
- **Ausência atual:** Não há definição de `NavigationIntent`, `BscSubTab`, `resolveObjectivesModule` nem metadados da sequência OKR.

### 1.2 Análise Linha a Linha — `src/utils/navigation.test.ts` (105 linhas)

Execução verificada com `./node_modules/.bin/tsx --test src/utils/navigation.test.ts` → **5/5 pass**.
- **Linhas 11–15:** Valida `FEATURES.gamificacao === false`, `FEATURES.comercial === false`, `FEATURES.dashboardCustomBuilder === false`.
- **Linhas 17–44 (`getVisibleNavItems(false)`):**
  - Linha 20–27: Exige que as seções distintas sejam **exatamente** `['CARTEIRA', 'RAIO-X', 'NÚMEROS', 'ESTRATÉGIA', 'EXECUÇÃO', 'REUNIÕES']`.
  - Linha 30–34: Exige `bsc === false`, `gamification === false`, `operations === false`, `mindmap === true`, `settings === false`.
- **Linhas 46–53 (`getVisibleNavItems(true)`):**
  - Exige item `key === 'bsc'` com `label === 'Mapa BSC'`, `section === 'ESTRATÉGIA'`, `path === '/bsc'`.
- **Linhas 55–90 (`resolveRoutePath`):** Valida redirecionamentos legados e `/bsc` com `usarBsc = false` (`-> strategy`) vs `true` (`-> bsc`).
- **Linhas 92–105 (`resolveModuleNavigation`):** Valida `mindmap`, `gamification`, `diagnostics`.

### 1.3 Análise Linha a Linha — `src/modules/AppShell.tsx` (990 linhas)

- **Linhas 55–71 (`AppShellProps`):** Recebe `user`, `companies`, `activeCompanyId`, `onChangeCompany`, `activeModule`, `onChangeModule`, `diagnosticsView?`, `year`, `month`, `onChangePeriod`, `darkMode`, `onToggleTheme`, `onLogout`, `refreshTick?`, `children`.
- **Linhas 119–134:**
  - `collapsed`: persistido em `localStorage['bph_sidebar_collapsed']`.
  - `mobileMenuOpen`: drawer mobile (`lg:hidden`).
  - `okrMenuOpen`: `useState(true)` (acordeão aberto por padrão).
  - `activeBscSubTab`: `useState<'map' | 'cascade' | 'planning'>('map')` (linha 134).
- **Linhas 237–244:** Escuta `window.addEventListener('bph:bsc-tab', handler)` para atualizar `activeBscSubTab`.
- **Linhas 246–255:**
  - `activeCompany = companies.find((c) => c.id === activeCompanyId) || null;`
  - `visibleNavItems = getVisibleNavItems(Boolean(activeCompany?.usarBsc));`
  - `hasBscCascade = visibleNavItems.some((i) => i.key === 'bsc');` (linha 250 — `true` **somente** se `usarBsc === true`).
  - `cascadeKeys = new Set<NavModule>(['bsc', 'goals', 'actions']);` (linha 254 — **não inclui `'strategy'`**).
- **Linhas 259–407 (`renderSidebarLinks(isMobile = false)`):**
  1. **Com `usarBsc === true` e sidebar expandida (`!collapsed || isMobile`):**
     - Ao iterar `visibleNavItems`, o primeiro item de estratégia é `'strategy'` (`navigation.ts:54`). Como `'strategy'` **não** está em `cascadeKeys`, cai no fluxo padrão (linhas 379–406): renderiza seção `ESTRATÉGIA` e botão **`Identidade & Objetivos`**.
     - No item seguinte (`'goals'`), entra no `if (hasBscCascade && (!collapsed || isMobile) && cascadeKeys.has(item.key))` (linha 263): marca `renderedCascadeGroup = true`, seta `lastSection = 'ESTRATÉGIA'`, renderiza **outra** seção `ESTRATÉGIA & OKR` (linha 324) e o acordeão `Cascata OKR & BSC` (linhas 326–374) com 4 subitens:
       - `bsc-map` (linhas 275–286): **`label: 'Identidade & Objetivos'`**, `badge: 'BSC'`, `active: activeModule === 'bsc' && activeBscSubTab !== 'cascade'`, clicando em `'bsc'` + `'map'`. **Aqui ocorre a duplicidade exata de `'Identidade & Objetivos'`!**
       - `metas-kr` (linhas 288–296): `'Key Results (Metas)'`, `badge: 'KR'`, `'goals'`.
       - `planos-5w2h` (linhas 298–306): `'Atividades (5W2H)'`, `badge: 'Ações'`, `'actions'`.
       - `bsc-cascade` (linhas 308–318): `'Mapa de Cascata OKR'`, `badge: 'Mapa'`, `'bsc'` + `'cascade'`.
     - Ao chegar em `'bsc'` e `'actions'`, `renderedCascadeGroup` é `true`, então retorna `null` (linha 264). `'diagnostics'` cai fora de `cascadeKeys` e renderiza normalmente sob `EXECUÇÃO`.
  2. **Com `usarBsc === false` (padrão de novas empresas, `CompaniesModule.tsx:95`) e sidebar expandida:**
     - `hasBscCascade` é `false`. A linha 263 nunca é executada.
     - Renderiza lista plana: `ESTRATÉGIA` (`Identidade & Objetivos`, `Metas`) seguido de `EXECUÇÃO` (`Diagnóstico`, `Planos de ação (5W2H)`).
     - Não há grupo sequencial `Objetivos → Metas (KRs) → Planos de Ação (5W2H)` nem acesso ao `Mapa de Cascata OKR`.
  3. **Com `collapsed === true` e `isMobile === false` (desktop recolhido):**
     - `(!collapsed || isMobile)` é `false`. A linha 263 não é executada.
     - Renderiza botões individuais apenas com ícones e `title={item.label}` (linhas 388–404):
       - `usarBsc === false`: `strategy` (`Identidade & Objetivos`), `goals` (`Metas`), `diagnostics` (`Diagnóstico`), `actions` (`Planos de ação (5W2H)`).
       - `usarBsc === true`: `strategy` (`Identidade & Objetivos`), `goals` (`Metas`), `bsc` (`Mapa BSC`), `diagnostics` (`Diagnóstico`), `actions` (`Planos de ação (5W2H)`).
     - Não há duplicidade de rótulo em modo recolhido (`'Identidade & Objetivos'` vs `'Mapa BSC'`), e os rótulos de seção ficam ocultos (`showSection === false`).
  4. **Com `isMobile === true` (drawer mobile, linhas 529–559):**
     - `renderSidebarLinks(true)` força `(!collapsed || isMobile) === true`, reproduzindo exatamente o mesmo comportamento da sidebar desktop expandida (duplicidade quando `usarBsc === true`, ausência de grupo sequencial quando `usarBsc === false`).
- **Bugs adicionais observados em `AppShell.tsx`:**
  - **Race condition no `bph:bsc-tab`:** Ao clicar em `Mapa de Cascata OKR` estando em outro módulo (ex.: `goals`), `AppShell` chama `onChangeModule('bsc')` e `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: 'cascade' }))` sincronamente antes do `BscModule` montar (inclusive com `React.lazy`). Quando `BscModule` monta depois, o listener `useEffect` (`BscModule.tsx:161-168`) ainda não existia no momento do disparo, abrindo em `'map'` em vez de `'cascade'`. (Nota: `AppShell.tsx:882-889` + `SettingsModule.tsx:82-86` já resolvem esse mesmo padrão para `bph_settings_tab` usando `window.sessionStorage` + `CustomEvent`).
  - **Dessincronia de `activeBscSubTab`:** Se o usuário entra em `'bsc'`/`'cascade'`, navega para `'goals'` e depois retorna para `'bsc'` ou `'strategy'` por fora da sidebar (botão voltar do navegador, `InitialAnalysisModule`, busca global ou `ParentItemDetailModal`), `activeBscSubTab` permanece `'cascade'` e destaca o subitem errado na sidebar.
  - **Busca global (linhas 686–718):** Ao clicar em um objetivo (linha 691), chama `onChangeModule(activeCompany?.usarBsc ? 'bsc' : 'strategy')`; ao clicar em um plano de ação (linha 710), chama `onChangeModule('actions')`. Não há prop opcional para enviar `NavigationIntent` com o `id` focado.

### 1.4 Análise de `src/App.tsx` e Demais Consumidores de `navigation.ts`

- **`src/App.tsx` (M3 — NÃO alterar em M2):**
  - Linhas 5–10: Importa `getCanonicalPath`, `resolveModuleNavigation`, `resolveRoutePath`, `type DiagnosticsViewMode`.
  - Linhas 95, 142, 170, 271, 295: Usa `resolveRoutePath`, `resolveModuleNavigation` e `getCanonicalPath` com as assinaturas exatas atuais.
  - Linhas 184–189: Guard `if (activeCompany && activeModule === 'bsc' && !activeCompany.usarBsc)` redireciona `'bsc'` para `'strategy'`.
  - Linhas 491–537: Renderiza `BscModule` (`mode="strategy"` em `'strategy'`; `mode={activeCompany.usarBsc ? 'bsc' : 'strategy'}` em `'bsc'`), `GoalsModule`, `ActionPlansModule`.
  - Linhas 569–587: Passa apenas as props atuais para `<AppShell ... />`.
- **Demais consumidores encontrados via `grep` em `src/` e `server/`:**
  - `src/modules/DiagnosticsModule.tsx:30`: importa `type DiagnosticsViewMode`.
  - `src/modules/ClientPortalShell.tsx`: **não** importa `navigation.ts` nem `AppShell.tsx` (fluxo totalmente isolado para `role === 'CLIENT'`).
  - `src/modules/CompaniesModule.tsx`: usa `NavModule`; cria empresas com `usarBsc: false` por padrão (linha 95).
  - `src/modules/InitialAnalysisModule.tsx:1563`, `PortfolioOverview.tsx`, `CompanyDashboardModule.tsx`, `MeetingsModule.tsx`, `SimulationsModule.tsx`, `MonthlyEntriesModule.tsx`, `MindMapModule.tsx`, `GamificationHubModule.tsx`, `OperationsHubModule.tsx`, `server/routes.ts:6458-6518`: usam apenas `NavModule` (`'strategy'`, `'bsc'`, `'goals'`, `'actions'`, etc.) e callbacks `onNavigate(mod)`.

---

## 2. Logic Chain — Proposta Exata e Detalhada para F7

### 2.1 `src/utils/navigation.ts` — Tipos, Helpers e Metadados Sequenciais

1. **Preservar 100% da API existente** (`DiagnosticsViewMode`, `NavItemSpec`, `ResolvedNavigation`, `MODULE_PATHS`, `FOOTER_SETTINGS_ITEM`, `getVisibleNavItems`, `getCanonicalPath`, `resolveModuleNavigation`, `resolveRoutePath`) e manter `CORE_NAV_ITEMS` com os mesmos `key`, `label`, `section` e `path` para não quebrar `navigation.test.ts` nem nenhum consumidor.
2. **Adicionar tipos e helpers de `NavigationIntent` (alinhados ao §3 de `PROJECT.md` e `SCOPE.md`):**

```ts
export type BscSubTab = 'planning' | 'map' | 'cascade';

export interface NavigationIntent {
  targetModule: NavModule;
  focusObjectiveId?: number;
  focusGoalId?: number;
  createForObjectiveId?: number;
  focusActionId?: number;
  createForGoalId?: number;
  subTab?: BscSubTab | string;
}

export interface ResolvedNavigationIntent {
  navigation: ResolvedNavigation;
  intent: NavigationIntent;
}

export interface SequentialCascadeNavStep {
  id: 'okr-objectives' | 'metas-kr' | 'planos-5w2h' | 'okr-cascade-map';
  label: string;
  badge: string;
  targetModule: 'bsc' | 'strategy' | 'goals' | 'actions';
  subTab?: BscSubTab;
}
```

3. **Funções puras a exportar em `src/utils/navigation.ts`:**
- `resolveObjectivesModule(usarBsc: boolean): 'bsc' | 'strategy'`
  - Retorna `usarBsc ? 'bsc' : 'strategy'`.
- `getSequentialCascadeItems(usarBsc: boolean): SequentialCascadeNavStep[]`
  - Retorna sempre os 4 passos na ordem canônica, independente de `usarBsc`, **sem duplicar `Identidade & Objetivos`**:
    1. `{ id: 'okr-objectives', label: 'Identidade & Objetivos', badge: usarBsc ? '1 · BSC' : '1 · Obj', targetModule: resolveObjectivesModule(usarBsc), subTab: usarBsc ? 'map' : 'planning' }`
    2. `{ id: 'metas-kr', label: 'Metas (KRs)', badge: '2 · KR', targetModule: 'goals' }`
    3. `{ id: 'planos-5w2h', label: 'Planos de Ação (5W2H)', badge: '3 · 5W2H', targetModule: 'actions' }`
    4. `{ id: 'okr-cascade-map', label: 'Mapa de Cascata OKR', badge: 'Mapa', targetModule: resolveObjectivesModule(usarBsc), subTab: 'cascade' }`
- `resolveNavigationIntent(intent: NavigationIntent, usarBsc: boolean): ResolvedNavigationIntent`
  - Resolve `navigation = resolveModuleNavigation(intent.targetModule, usarBsc)`.
  - Se `navigation.module === 'strategy'` e `intent.subTab === 'map'`, normaliza `subTab` para `'planning'` (pois `!usarBsc` não possui mapa de perspectivas BSC, preservando `'cascade'` e `'planning'`).
  - Retorna `{ navigation, intent: { ...intent, targetModule: navigation.module, subTab } }`.
- Builders convenientes (para F8, F9 e M3):
  - `buildObjectiveIntent(objectiveId: number, usarBsc: boolean, subTab?: BscSubTab): NavigationIntent` → `{ targetModule: resolveObjectivesModule(usarBsc), focusObjectiveId: objectiveId, ...(subTab ? { subTab } : {}) }`
  - `buildGoalIntent(opts: { focusGoalId?: number; createForObjectiveId?: number }): NavigationIntent` → `{ targetModule: 'goals', ...opts }`
  - `buildActionIntent(opts: { focusActionId?: number; createForGoalId?: number; createForObjectiveId?: number }): NavigationIntent` → `{ targetModule: 'actions', ...opts }`

### 2.2 `src/modules/AppShell.tsx` — Grupo Sequencial Unificado na Sidebar

1. **Props opcionais (retrocompatível com `src/App.tsx`):**
   - Adicionar `onNavigateWithIntent?: (intent: NavigationIntent) => void;` em `AppShellProps` (opcional, sem exigir mudanças em `src/App.tsx` durante M2).
2. **Eliminar condição `hasBscCascade` e incluir `'strategy'` em `cascadeKeys`:**
   - Alterar linha 254 para:
     ```ts
     const cascadeKeys = new Set<NavModule>(['strategy', 'bsc', 'goals', 'actions']);
     ```
   - Na linha 263, remover `hasBscCascade &&`, deixando:
     ```ts
     if ((!collapsed || isMobile) && cascadeKeys.has(item.key)) {
     ```
   - **Por que funciona nos 2 modos e sem duplicação:**
     - Em `CORE_NAV_ITEMS`, `'strategy'` é o primeiro item de `cascadeKeys` encontrado no `.map`. Ele renderiza o bloco único do grupo sob o cabeçalho `ESTRATÉGIA & OKR` (`lastSection = 'ESTRATÉGIA'`), e `'goals'`, `'bsc'` (se `usarBsc`) e `'actions'` retornam `null` porque `renderedCascadeGroup` já é `true`.
     - `'diagnostics'` (`EXECUÇÃO`) permanece fora de `cascadeKeys`, mantendo a transição `ESTRATÉGIA` (`lastSection`) → `EXECUÇÃO` (`showSection = true`) perfeitamente íntegra.
     - Como `'strategy'` está em `cascadeKeys`, `Identidade & Objetivos` **nunca** é renderizado duas vezes.
     - Como `getSequentialCascadeItems(Boolean(activeCompany?.usarBsc))` é usado para ambos os valores de `usarBsc`, empresas com `usarBsc === false` também passam a ver o grupo sequencial completo (`Identidade & Objetivos → Metas (KRs) → Planos de Ação (5W2H) → Mapa de Cascata OKR`), com título do acordeão `activeCompany?.usarBsc ? 'Cascata OKR & BSC' : 'Cascata OKR & Estratégia'` e `isGroupActive = cascadeKeys.has(activeModule)`.
3. **Destaque ativo (`active`) por passo do grupo:**
   - `'okr-objectives'`: `activeModule === 'strategy' && activeBscSubTab !== 'cascade'` || `(activeModule === 'bsc' && activeBscSubTab !== 'cascade')` (destaca tanto quando aberto via `/estrategia` quanto via `/bsc` em `'map'` ou `'planning'`).
   - `'metas-kr'`: `activeModule === 'goals'`.
   - `'planos-5w2h'`: `activeModule === 'actions'`.
   - `'okr-cascade-map'`: `(activeModule === 'bsc' || activeModule === 'strategy') && activeBscSubTab === 'cascade'`.
4. **Sincronização confiável de `subTab` (`bph_bsc_tab` + `bph:bsc-tab`):**
   - Ao clicar em `'okr-objectives'` ou `'okr-cascade-map'`:
     - Definir `setActiveBscSubTab(step.subTab)`
     - Persistir em `window.sessionStorage.setItem('bph_bsc_tab', step.subTab)` (dentro de `try/catch`) para que `BscModule` leia no mount caso ainda não estivesse montado
     - Disparar `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: step.subTab }))` para atualização imediata se `BscModule` já estiver montado
     - Chamar `onChangeModule(step.targetModule)` (e se `onNavigateWithIntent` existir, enviar `resolveNavigationIntent({ targetModule: step.targetModule, subTab: step.subTab }, Boolean(activeCompany?.usarBsc)).intent`)
     - Fechar `setMobileMenuOpen(false)`.
   - Adicionar um `useEffect` monitorando mudanças de `activeModule` (via `useRef` para `prevModule`): quando `activeModule` muda para `'bsc'` ou `'strategy'` vindo de outro módulo e não há `'bph_bsc_tab'` pendente em `sessionStorage`, redefinir `activeBscSubTab` para `activeModule === 'bsc' && activeCompany?.usarBsc ? 'map' : 'planning'`.
5. **Comportamento em `collapsed === true` (desktop recolhido) e mobile:**
   - **`collapsed === true && !isMobile`:** Mantém renderização por ícones individuais (`strategy`, `goals`, `bsc` se `usarBsc`, `diagnostics`, `actions`) com `title={item.label}` — sem duplicidade (`'Identidade & Objetivos'` vs `'Mapa BSC'`) e sem quebra de layout nos `68px` de largura.
   - **`isMobile === true`:** `(!collapsed || isMobile)` é sempre `true`, exibindo o grupo sequencial completo no drawer mobile e fechando o drawer ao selecionar qualquer passo.
6. **Busca global (`AppShell.tsx:691, 710`):**
   - Objetivo: se `onNavigateWithIntent` existir, chamar `onNavigateWithIntent(buildObjectiveIntent(o.id, Boolean(activeCompany?.usarBsc)))`; senão `onChangeModule(resolveObjectivesModule(Boolean(activeCompany?.usarBsc)))`.
   - Plano de ação: se `onNavigateWithIntent` existir, chamar `onNavigateWithIntent(buildActionIntent({ focusActionId: a.id }))`; senão `onChangeModule('actions')`.

### 2.3 `src/utils/navigation.test.ts` — Casos de Teste a Manter e Adicionar

Manter os 5 testes existentes 100% verdes e adicionar testes cobrindo:
1. `resolveObjectivesModule(true)` retorna `'bsc'` e `resolveObjectivesModule(false)` retorna `'strategy'`.
2. `getSequentialCascadeItems(false)` e `getSequentialCascadeItems(true)`:
   - Retornam exatamente 4 itens na ordem `['okr-objectives', 'metas-kr', 'planos-5w2h', 'okr-cascade-map']`.
   - Não duplicam `'Identidade & Objetivos'` (`filter(i => i.label === 'Identidade & Objetivos').length === 1`).
   - Quando `usarBsc === false`, `okr-objectives` e `okr-cascade-map` apontam para `'strategy'` (`subTab: 'planning'` e `'cascade'`).
   - Quando `usarBsc === true`, `okr-objectives` e `okr-cascade-map` apontam para `'bsc'` (`subTab: 'map'` e `'cascade'`).
3. `resolveNavigationIntent`:
   - Preserva `focusObjectiveId`, `focusGoalId`, `createForObjectiveId`, `focusActionId`, `createForGoalId`.
   - Redireciona `targetModule: 'bsc'` para `'strategy'` quando `usarBsc === false`, normalizando `subTab: 'map'` para `'planning'` e preservando `subTab: 'cascade'`.
4. `buildObjectiveIntent`, `buildGoalIntent`, `buildActionIntent` produzem payloads exatos esperados pelo contrato §3 de `PROJECT.md`.

---

## 3. Caveats

1. **Dependência coordenada com F8 (`src/modules/BscModule.tsx`):**
   - Em `AppShell.tsx`, clicar em `Identidade & Objetivos` quando `usarBsc === true` navega para `'bsc'` (`subTab: 'map'`), e clicar em `Mapa de Cascata OKR` quando `usarBsc === false` navega para `'strategy'` (`subTab: 'cascade'`).
   - Para que o usuário com `usarBsc === true` também acesse Missão/Visão/Valores (`planning`) dentro de `'bsc'`, e o usuário com `usarBsc === false` também visualize o `Mapa de Cascata OKR` (`cascade`) dentro de `'strategy'`, a tarefa F8 em `BscModule.tsx` precisa ler `sessionStorage.getItem('bph_bsc_tab')` no mount/efeito, não forçar `setActiveTab('planning')` sobrescrevendo `'cascade'` quando `!company.usarBsc`, e expor os seletores de sub-aba (`planning` / `map` / `cascade`) conforme `company.usarBsc`.
2. **Escopo M2 vs M3 (`src/App.tsx`, `GoalsModule.tsx`, `ActionPlansModule.tsx`):**
   - `src/App.tsx` não pode ser alterado em M2. Por isso `AppShellProps.onNavigateWithIntent` é estritamente opcional em M2; o wiring completo de `NavigationIntent` em `App.tsx` ocorrerá em M3 (F11).
3. **Sem impacto em Auth, Portal do Cliente ou demais módulos:**
   - `ClientPortalShell.tsx` não usa `navigation.ts` nem `AppShell.tsx`.
   - `getVisibleNavItems`, `resolveModuleNavigation`, `resolveRoutePath`, `getCanonicalPath` e `MODULE_PATHS` permanecem 100% retrocompatíveis com `App.tsx` e todos os módulos existentes.
4. **Investigação somente leitura:** Nenhum arquivo de código-fonte foi modificado por este agente.

---

## 4. Conclusion

A entrega de **F7** deve atuar exclusivamente em `src/utils/navigation.ts`, `src/utils/navigation.test.ts` e `src/modules/AppShell.tsx`:
1. Exportar `BscSubTab`, `NavigationIntent`, `ResolvedNavigationIntent`, `SequentialCascadeNavStep`, `resolveObjectivesModule`, `getSequentialCascadeItems`, `resolveNavigationIntent`, `buildObjectiveIntent`, `buildGoalIntent` e `buildActionIntent` em `src/utils/navigation.ts`, mantendo intacta toda a API atual.
2. Em `src/modules/AppShell.tsx`, incluir `'strategy'` em `cascadeKeys`, remover o gate `hasBscCascade` do grupo sequencial expandido/mobile, consumir `getSequentialCascadeItems(Boolean(activeCompany?.usarBsc))`, sincronizar `bph_bsc_tab` via `sessionStorage` + `CustomEvent('bph:bsc-tab')` e adicionar `onNavigateWithIntent?` opcional.
3. Expandir `src/utils/navigation.test.ts` cobrindo os novos helpers e garantindo ausência de duplicidade de `Identidade & Objetivos` para ambos `usarBsc === true` e `usarBsc === false`.

---

## 5. Verification Method

Após implementação de F7 (e F8/F9 em M2), verificar independentemente na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. **Testes unitários de navegação:**
   ```bash
   ./node_modules/.bin/tsx --test src/utils/navigation.test.ts
   ```
   Esperado: 100% dos testes (existentes + novos) passando (`fail 0`).
2. **Suíte completa de testes:**
   ```bash
   npm test
   ```
   Esperado: todas as suítes passando (`fail 0`).
3. **Verificação de tipos e build (garantindo compatibilidade com `src/App.tsx` intocado e demais consumidores):**
   ```bash
   npm run lint && npm run build
   ```
   Esperado: `tsc --noEmit` exit `0` e `vite build` exit `0`.
4. **Inspeção visual / E2E:** Verificar que na sidebar expandida e mobile, com `usarBsc = true` e `usarBsc = false`, o item `'Identidade & Objetivos'` aparece exatamente **1 vez** dentro do grupo sequencial `Identidade & Objetivos → Metas (KRs) → Planos de Ação (5W2H) → Mapa de Cascata OKR`, e que `collapsed === true` exibe os ícones sem duplicidade ou quebra de layout.
5. **Condição de invalidação:** Qualquer alteração de retorno em `getVisibleNavItems`, `resolveModuleNavigation` ou `resolveRoutePath` que quebre os asserts de `navigation.test.ts`, ou erro de tipagem em `src/App.tsx`, invalida a implementação.
