# Handoff Report — Explorer 1 (Foco F7: Navegação Sequencial)

**Agente:** `teamwork_explorer_m2_r3_1`  
**Milestone:** M2 — Iteração 3 (Step 2B.a)  
**Tipo:** Hard Handoff (Investigação Read-Only Concluída)  
**Data:** 2026-12-04T11:15:30Z  

**Resumo Executivo:** Os arquivos de F7 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`) já estão implementados, compilando sem erros (`tsc --noEmit` exit `0`), com todos os testes passando (`9/9` em `navigation.test.ts` e `102/102` no `npm test`) e **100% compatíveis** com `src/App.tsx` e com as rotas existentes (`/estrategia`, `/bsc`, `/metas`, `/planos-de-acao`). Na sidebar expandida (desktop e mobile), a sequência **Identidade & Objetivos → Metas (KRs) → Planos de Ação (5W2H) → Mapa de Cascata OKR** funciona sem duplicar `Identidade & Objetivos` tanto para `usarBsc === true` quanto para `usarBsc === false`. Há apenas **gaps menores e não-bloqueantes** (comportamento da sidebar desktop recolhida quando `collapsed && !isMobile`, `aria-controls` ausente no botão do acordeão OKR e cobertura de testes faltante em `src/utils/navigation.test.ts`).

---

## 1. Observation

### 1.1 `src/utils/navigation.ts`
- **Helpers e contratos de intenção sequencial (`lines 20-143`)**:
  - `BscSubTab = 'planning' | 'map' | 'cascade'` (`line 20`).
  - `NavigationIntent` (`lines 22-30`): `{ targetModule, focusObjectiveId?, focusGoalId?, createForObjectiveId?, focusActionId?, createForGoalId?, subTab? }`.
  - `resolveObjectivesModule(usarBsc)` (`lines 45-47`): retorna `'bsc'` se `usarBsc === true`, senão `'strategy'`.
  - `getSequentialCascadeItems(usarBsc)` (`lines 49-79`): retorna exatamente 4 passos ordenados:
    1. `{ id: 'okr-objectives', label: 'Identidade & Objetivos', badge: usarBsc ? '1 · BSC' : '1 · Obj', targetModule: usarBsc ? 'bsc' : 'strategy', subTab: usarBsc ? 'map' : 'planning' }`
    2. `{ id: 'metas-kr', label: 'Metas (KRs)', badge: '2 · KR', targetModule: 'goals' }`
    3. `{ id: 'planos-5w2h', label: 'Planos de Ação (5W2H)', badge: '3 · 5W2H', targetModule: 'actions' }`
    4. `{ id: 'okr-cascade-map', label: 'Mapa de Cascata OKR', badge: 'Mapa', targetModule: usarBsc ? 'bsc' : 'strategy', subTab: 'cascade' }`
  - `resolveNavigationIntent`, `buildObjectiveIntent`, `buildGoalIntent`, `buildActionIntent`, `resolveParentItemNavigationTarget` (`lines 81-143`): presentes e tipados.
- **Rotas e visibilidade (`lines 145-364`)**:
  - `MODULE_PATHS` (`lines 145-165`): `strategy: '/estrategia'`, `goals: '/metas'`, `bsc: '/bsc'`, `actions: '/planos-de-acao'`.
  - `CORE_NAV_ITEMS` (`lines 167-188`): mantém `strategy` (`Identidade & Objetivos`), `goals` (`Metas`), `bsc` (`Mapa BSC`), `diagnostics` (`Diagnóstico`), `actions` (`Planos de ação (5W2H)`).
  - `getVisibleNavItems(usarBsc)` (`lines 197-221`): filtra `bsc` quando `!usarBsc`.
  - `resolveModuleNavigation` (`lines 238-283`): quando `target === 'bsc' && !usarBsc`, redireciona para `{ module: 'strategy', redirectedFrom: 'bsc', canonicalPath: '/estrategia' }`.
  - `PATH_TO_TARGET` e `resolveRoutePath` (`lines 285-364`): mapeiam `/estrategia`, `/strategy`, `/planejamento-estrategico`, `/metas`, `/goals`, `/bsc`, `/mapa-bsc`, `/balanced-scorecard`, `/planos-de-acao`, `/actions`.

### 1.2 `src/modules/AppShell.tsx`
- **Assinatura (`lines 62-79`)**: `AppShellProps` mantém todas as props usadas por `src/App.tsx` e adiciona apenas `onNavigateWithIntent?: (intent: NavigationIntent) => void` (`line 69`) como opcional.
- **Sincronização de subaba BSC (`lines 142-144, 247-277`)**:
  - Ouve evento `window` `'bph:bsc-tab'` (`lines 247-254`) e lê `window.sessionStorage.getItem('bph_bsc_tab')` ao entrar em `'bsc'` ou `'strategy'` (`lines 259-277`).
  - Se `!usarBsc && activeBscSubTab === 'map'`, normaliza para `'planning'` (`line 274-276`).
- **Renderização da Sidebar (`lines 282-446`)**:
  - `cascadeKeys = new Set<NavModule>(['strategy', 'bsc', 'goals', 'actions'])` (`line 284`).
  - Quando `!collapsed || isMobile` (`line 294`), ao encontrar o primeiro item em `cascadeKeys` (`strategy`), ativa `renderedCascadeGroup = true`, define `lastSection = 'ESTRATÉGIA'` e renderiza a seção `ESTRATÉGIA & OKR` com o grupo colapsável `Cascata OKR & BSC` (`usarBsc === true`) ou `Cascata OKR & Estratégia` (`usarBsc === false`) contendo os 4 passos de `getSequentialCascadeItems(usarBsc)`.
  - Os itens subsequentes em `cascadeKeys` (`goals`, `bsc` quando `usarBsc === true`, `actions`) retornam `null` em `if (renderedCascadeGroup) return null;` (`line 295`).
  - Ao clicar em um passo da cascata (`lines 315-339`): grava `sessionStorage('bph_bsc_tab')`, dispara `bph:bsc-tab` quando `step.subTab` existe, usa `onNavigateWithIntent(resolveNavigationIntent(...).intent)` se fornecida, ou faz fallback para `onChangeModule(step.targetModule)` (`line 336`).
  - Na busca global (`lines 726-748`, `759-767`), cliques em Objetivos e Planos de Ação também usam `onNavigateWithIntent` com fallback seguro para `onChangeModule`.
  - **Comportamento no modo recolhido (`collapsed && !isMobile`, `lines 294, 404-441`)**: a condição `(!collapsed || isMobile)` é falsa, portanto o rail recolhido renderiza os itens brutos de `getVisibleNavItems(usarBsc)` — quando `usarBsc === true`, renderiza ambos `strategy` (`Compass`, `title="Identidade & Objetivos"`) e `bsc` (`Layers`, `title="Mapa BSC"`), com `diagnostics` entre `bsc` e `actions`, e o `onClick` (`lines 415-429`) chama `onChangeModule(item.key)` diretamente (sem `onNavigateWithIntent`).
- **Acessibilidade (`AppShell.tsx`)**:
  - `<nav aria-label="Menu principal">` (`line 289`).
  - Botão do acordeão OKR possui `aria-expanded={okrMenuOpen}` (`line 352`), mas **não possui `aria-controls`**.
  - Botões da cascata e demais links possuem `aria-current={... ? 'page' : undefined}` (`lines 378, 431, 459`).
  - Botão de colapso possui `aria-label` dinâmico (`line 507`).
  - Drawer mobile (`lines 565-595`) não possui `role="dialog"`, `aria-modal="true"` nem fechamento via `Escape` (comportamento pré-existente à M2).

### 1.3 Compatibilidade com `src/App.tsx` e consumidores
- `src/App.tsx:5-10` importa `getCanonicalPath`, `resolveModuleNavigation`, `resolveRoutePath`, `type DiagnosticsViewMode` de `./utils/navigation`.
- `src/App.tsx:569-587` passa exatamente as props originais para `<AppShell ...>` (sem `onNavigateWithIntent`, pois a fiação pertence a M3 conforme `PROJECT.md § Code Layout`).
- `grep -rn "utils/navigation\|bph:bsc-tab\|bph_bsc_tab\|AppShell" src/` confirmou todos os consumidores: `src/App.tsx`, `src/modules/AppShell.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/DiagnosticsModule.tsx`.

### 1.4 `src/utils/navigation.test.ts` e Execução de Verificação
- Comando `npm run lint` (`tsc --noEmit`): **exit 0**.
- Comando `./node_modules/.bin/tsx --test src/utils/navigation.test.ts`: **9/9 pass** (`0 fail`).
- Comando `npm test`: **102/102 pass** (`0 fail`).
- Cobertura atual de `navigation.test.ts`:
  - Testa `FEATURES`, `getVisibleNavItems(false)`, `getVisibleNavItems(true)` (presença de `bsc`), redirecionamentos legados (`/gamification`, `/comercial`, `/mindmap`, `/diagnostico/mapa`, `/mapa-mental/`, `/bsc`), `resolveModuleNavigation`, `resolveObjectivesModule`, `getSequentialCascadeItems` (ordem, `targetModule`, `subTab`, contagem `=== 1` de `'Identidade & Objetivos'`), `resolveNavigationIntent` (normalização `bsc -> strategy` e `map -> planning` quando `usarBsc=false`, preservação de `cascade` e `goals`), e builders de intenção (`buildObjectiveIntent`, `buildGoalIntent`, `buildActionIntent`, `resolveParentItemNavigationTarget`).

---

## 2. Logic Chain

1. **Sequência operacional e não-duplicidade na sidebar (Pergunta 1)**:
   - Pela observação 1.1 (`navigation.ts:49-79`) e 1.2 (`AppShell.tsx:284-402`), na sidebar expandida (desktop e mobile) os 4 módulos `['strategy', 'bsc', 'goals', 'actions']` são consolidados uma única vez no grupo `Cascata OKR & BSC` / `Cascata OKR & Estratégia`, renderizando exatamente a sequência `Identidade & Objetivos → Metas (KRs) → Planos de Ação (5W2H) → Mapa de Cascata OKR` para ambos os valores de `usarBsc`, com apenas 1 item `Identidade & Objetivos` (sem duplicação quando `usarBsc === true`).
   - Apenas no estado recolhido desktop (`collapsed === true && !isMobile`, observação 1.2) o `AppShell` volta a renderizar os ícones brutos de `getVisibleNavItems(usarBsc)`, onde `strategy` e `bsc` coexistem como dois ícones distintos apontando para `BscModule`, e `diagnostics` fica entre `bsc` e `actions`.
2. **Compatibilidade de rotas e assinaturas com `src/App.tsx` (Pergunta 2)**:
   - Pelas observações 1.1, 1.2 e 1.3, todas as rotas (`/estrategia`, `/bsc`, `/metas`, `/planos-de-acao` e aliases) e todas as assinaturas importadas por `src/App.tsx` permanecem intactas. A adição de `onNavigateWithIntent` em `AppShellProps` é opcional e possui fallback explícito para `onChangeModule`, confirmado pelo `tsc --noEmit` com exit `0`.
3. **Gaps, acessibilidade e testes faltantes (Pergunta 3)**:
   - Embora não haja regressões (`102/102` testes verdes), a inspeção de `navigation.test.ts` (observação 1.4) mostra ausência de testes explícitos para as rotas core `/estrategia`, `/metas`, `/planos-de-acao`, aliases (`/strategy`, `/mapa-bsc`, etc.), fallback de rota desconhecida, `getCanonicalPath`, labels/badges de `getSequentialCascadeItems` e casos adicionais de `resolveNavigationIntent` (`usarBsc=true` com `subTab='map'`, `actions`, fallback de flag). Em `AppShell.tsx`, há oportunidades pontuais de acessibilidade (`aria-controls` no acordeão OKR e `role="dialog"`/`Escape` no drawer mobile) e consistência do rail recolhido.

---

## 3. Caveats

- Investigação estritamente estática + execução de testes unitários/de tipo (`tsc --noEmit`, `tsx --test`); não foi executada renderização DOM em browser nesta etapa (que pertence à suíte E2E / verificação visual).
- Em `getVisibleNavItems(true)` (`navigation.ts:197-221`), manter `bsc` (`Mapa BSC`) visível no retorno da função é explicitamente exigido pelo teste preexistente `navigation.test.ts:53-60`; portanto, qualquer deduplicação adicional no rail recolhido (`collapsed && !isMobile`) deve ocorrer em `AppShell.tsx` (não removendo `bsc` de `getVisibleNavItems(true)`), para não quebrar contratos/testes existentes.
- Se M3 passar a usar `onNavigateWithIntent` vindo de outros módulos para navegar até `bsc`/`strategy` com `subTab` específico, recomenda-se que o handler em `App.tsx` (ou o próprio `BscModule`) continue disparando `'bph:bsc-tab'` para manter `AppShell.activeBscSubTab` sincronizado.

---

## 4. Conclusion

A entrega atual de **F7** em `src/utils/navigation.ts` e `src/modules/AppShell.tsx` está **funcionalmente aderente e 100% retrocompatível** com `src/App.tsx`, todas as rotas existentes e ambos os modos `usarBsc === true` / `false` na barra lateral expandida (sem duplicar `Identidade & Objetivos`).

**Ajustes recomendados para o Worker da Iteração 3 (baixo risco e estritamente dentro do Write Ownership de M2):**
1. **`src/utils/navigation.test.ts` (Recomendado — cobertura completa de F7):**
   - Adicionar testes explícitos de `resolveRoutePath` para `/estrategia`, `/metas`, `/planos-de-acao` (com `usarBsc = false` e `true`), aliases (`/strategy`, `/planejamento-estrategico`, `/mapa-bsc`, `/balanced-scorecard`, `/goals`, `/actions`) e rota desconhecida (`/desconhecida` → `/`).
   - Testar `getCanonicalPath` diretamente (incluindo `('diagnostics', 'mindmap')` → `'/mapa-mental'`).
   - Validar em `getSequentialCascadeItems` os `label` e `badge` esperados (`1 · BSC` / `1 · Obj`, `2 · KR`, `3 · 5W2H`, `Mapa`) e em `getVisibleNavItems(true)` que não há duplicidade de rótulo `Identidade & Objetivos`.
   - Cobrir em `resolveNavigationIntent`: `{ targetModule: 'bsc', focusObjectiveId: 12, subTab: 'map' }` com `usarBsc = true`, `{ targetModule: 'actions', focusActionId: 5, createForGoalId: 7, createForObjectiveId: 3 }` e fallback de módulo desabilitado (`'gamification'`).
2. **`src/modules/AppShell.tsx` (Polimento opcional / recomendado):**
   - Acessibilidade: adicionar `id="okr-cascade-submenu"` no container da lista de subitens (`line 372`) e `aria-controls="okr-cascade-submenu"` no botão toggle (`line 349-353`). Opcionalmente adicionar `role="dialog" aria-modal="true" aria-label="Menu lateral"` no drawer mobile (`line 572`) e handler de `Escape` para fechá-lo.
   - Modo recolhido (`collapsed && !isMobile`, `lines 294, 404-441`): avaliar consolidar/ocultar o ícone redundante `bsc` quando `usarBsc === true` (ou redirecionar o highlight de `strategy` para `bsc` / vice-versa quando em modo recolhido) e usar `onNavigateWithIntent` quando disponível nos cliques de `strategy`/`bsc`/`goals`/`actions` para manter paridade com o modo expandido.

---

## 5. Verification Method

1. Inspecionar diretamente os arquivos:
   - `src/utils/navigation.ts` (linhas 20-165, 197-283, 285-364)
   - `src/modules/AppShell.tsx` (linhas 62-79, 247-277, 282-446, 564-595, 720-775)
   - `src/utils/navigation.test.ts` (linhas 1-220)
   - `src/App.tsx` (linhas 5-16, 140-190, 568-589)
2. Executar na raiz do projeto:
   - `npm run lint` (esperado: exit `0`)
   - `./node_modules/.bin/tsx --test src/utils/navigation.test.ts` (esperado: `9/9 pass`, ou mais após inclusão dos novos casos)
   - `npm test` (esperado: exit `0`, zero falhas)
3. **Condição de invalidação:** qualquer alteração em `AppShellProps` que torne prop nova obrigatória, remoção de chave/rota em `MODULE_PATHS`/`PATH_TO_TARGET` ou remoção de `bsc` de `getVisibleNavItems(true)` quebrará compatibilidade com `src/App.tsx` ou testes existentes.
