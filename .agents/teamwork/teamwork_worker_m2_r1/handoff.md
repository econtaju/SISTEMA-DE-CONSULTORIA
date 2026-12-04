# Hard Handoff — Worker M2 Iteração 1 (Features F7, F8, F9)

**Tipo:** Hard Handoff (Implementação e Verificação Concluídas)  
**Data:** 2026-12-04T01:40:00Z  
**Agente:** `teamwork_worker_m2_r1`  
**Parent:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Milestone:** M2 — Navegação Sequencial, Modal Superior & Módulo de Objetivos (F7, F8, F9)  

---

## 1. Observation

### 1.1 Arquivos Criados/Modificados (Write Ownership Estrito de M2)
Apenas os 6 arquivos autorizados do projeto foram criados ou modificados (além dos artefatos de metadados na state folder `.agents/teamwork/teamwork_worker_m2_r1/`):

1. **`src/utils/navigation.ts`** (F7):
   - Preservada 100% da API existente (`DiagnosticsViewMode`, `NavItemSpec`, `ResolvedNavigation`, `MODULE_PATHS`, `CORE_NAV_ITEMS`, `FOOTER_SETTINGS_ITEM`, `getVisibleNavItems`, `getCanonicalPath`, `resolveModuleNavigation`, `resolveRoutePath`).
   - Exportados os tipos `BscSubTab` (`'planning' | 'map' | 'cascade'`), `NavigationIntent`, `ResolvedNavigationIntent`, `SequentialCascadeNavStep`.
   - Exportados os helpers puros `resolveObjectivesModule`, `getSequentialCascadeItems`, `resolveNavigationIntent`, `buildObjectiveIntent`, `buildGoalIntent`, `buildActionIntent` e `resolveParentItemNavigationTarget`.
   - `getSequentialCascadeItems(usarBsc)` retorna sempre os 4 passos ordenados (`Identidade & Objetivos` → `Metas (KRs)` → `Planos de Ação (5W2H)` → `Mapa de Cascata OKR`) sem duplicidade de `Identidade & Objetivos`, ajustando `targetModule` (`'bsc'`/`'strategy'`) e `subTab` (`'map'`/`'planning'`/`'cascade'`) conforme `usarBsc`.

2. **`src/utils/navigation.test.ts`** (F7):
   - Mantidos intactos os 5 testes originais.
   - Adicionados 4 novos testes cobrindo `resolveObjectivesModule`, `getSequentialCascadeItems(false)` / `getSequentialCascadeItems(true)` (ordem e ausência de duplicidade de `Identidade & Objetivos`), `resolveNavigationIntent` (normalização `'bsc' -> 'strategy'` e `'map' -> 'planning'` quando `!usarBsc`, preservação de `'cascade'` e IDs de foco/criação) e `buildObjectiveIntent` / `buildGoalIntent` / `buildActionIntent` / `resolveParentItemNavigationTarget`.
   - Execução verificada: `9/9` testes passando.

3. **`src/modules/AppShell.tsx`** (F7):
   - Adicionada prop opcional `onNavigateWithIntent?: (intent: NavigationIntent) => void` em `AppShellProps` (100% retrocompatível com `src/App.tsx`).
   - Incluído `'strategy'` em `cascadeKeys = new Set<NavModule>(['strategy', 'bsc', 'goals', 'actions'])` e removido o gate `hasBscCascade` para o grupo sequencial quando `(!collapsed || isMobile)`, usando `getSequentialCascadeItems(usarBsc)` em ambos os modos (`Cascata OKR & BSC` quando `usarBsc === true` e `Cascata OKR & Estratégia` quando `usarBsc === false`), eliminando a duplicidade de `Identidade & Objetivos` e disponibilizando acesso direto ao `Mapa de Cascata OKR`.
   - Sincronizado `bph_bsc_tab` via `window.sessionStorage` (`try/catch`) + `CustomEvent('bph:bsc-tab', { detail: step.subTab })`, além de `useEffect` com `prevModuleRef` ressincronizando `activeBscSubTab` quando `activeModule` muda por fora da sidebar.
   - Atualizada busca global (objetivos e planos de ação) para acionar `onNavigateWithIntent` quando presente, com fallback para `onChangeModule`.
   - Modo recolhido (`collapsed === true && !isMobile`) preservado com ícones individuais sem duplicidade.

4. **`src/components/ParentItemDetailModal.tsx`** (F9 — novo arquivo):
   - Exporta `ParentItemTarget`, `ParentItemDetailModalProps`, `ParentItemDetailModal`, `buildParentObjectiveDetailViewModel`, `buildParentGoalDetailViewModel` (helpers puros sem acesso top-level a DOM/window).
   - Renderiza `createPortal(..., document.body)` com tokens visuais consistentes com `Modal.tsx` (`z-50`, `bg-slate-950/60 backdrop-blur-xs`, `max-w-3xl max-h-[90vh]`, `rounded-2xl`, dark mode).
   - Implementa acessibilidade completa: `role="dialog"`, `aria-modal="true"`, `aria-labelledby={headingId}`, captura e restauração de foco ao fechar, foco inicial ao abrir, focus trap (`Tab` / `Shift+Tab`), fechamento por `Escape`, backdrop `onMouseDown` (`e.target === e.currentTarget`), botão `X` (`aria-label="Fechar detalhes"`), botão `Fechar` e lock de `document.body.style.overflow` com cleanup.
   - Estratégia híbrida: consome listas opcionais (`objectives`, `goals`, `actions`, `responsibles`, `indicators`) quando fornecidas e executa fallback via `apiFetch` apenas para listas `undefined` ou item ausente quando `companyId` é informado, com estados de loading, erro (com `"Tentar novamente"`) e `"Item não encontrado ou arquivado"`.
   - Exibe detalhes completos de Objetivo pai (perspectiva BSC ou `"Sem perspectiva definida"`, status e progresso consolidado via `computeObjectiveProgress`, origem do cálculo, responsável via `resolveResponsibleDisplay`, início/prazo via `formatIsoDateBr`, descrição/justificativa/iniciativas, KRs vinculados clicáveis e `orphanActions`) e de Meta/KR pai (Objetivo pai clicável com pilha interna `"← Voltar"` ou `onInspectItem`, tipo via `resolveEffectiveGoalType` + `getGoalTypeLabel`, progresso/status via `computeKeyResultProgress`, exibição contextual para `increase`, `decrease`, `target_range`, `target_percent` e `task_indicator` com `formatIndicatorValue` / `formatPercentBR`, destaque explícito de que tarefas não sobrescrevem o indicador em metas numéricas, lista de tarefas 5W2H destacando `targetActionId`).
   - Rodapé com botão `"Ir para aba de Objetivos"` / `"Ir para aba de Metas"` resolvido por `resolveParentItemNavigationTarget` que chama `onNavigateToParentTab?.(targetModule, item.id)` e fecha o modal (`onClose()`).

5. **`src/modules/BscModule.tsx`** (F8):
   - Adicionadas props opcionais retrocompatíveis com `src/App.tsx`: `focusObjectiveId`, `onConsumeFocusObjective`, `onDataChanged`, `onNavigateWithIntent`, `initialSubTab`, `onConsumeInitialSubTab`.
   - Resolvida a race condition de `bph:bsc-tab` lendo `initialSubTab` e `sessionStorage.getItem('bph_bsc_tab')` na inicialização e `useEffect` (limpando após consumir) + listener `bph:bsc-tab`.
   - Exposto seletor de subabas consistente em ambos os modos (`strategy` e `bsc`, com ou sem `company.usarBsc`), garantindo sempre acesso a `Mapa de Cascata OKR` (`'cascade'`).
   - Adicionada seção `"Objetivos sem perspectiva definida"` na aba `map` para objetivos com `!o.perspective` (ou perspectiva desconhecida), com CTA `+ Adicionar objetivo` chamando `openCreateObj('')`.
   - Adicionado suporte a `focusObjectiveId` com `data-objective-id={obj.id}`, transição para aba visível, `scrollIntoView` suave e destaque `ring-2 ring-amber-500`.
   - Evoluído `quickKrModal` para os 4 tipos de meta (`increase`, `decrease`, `task_indicator`, `target_percent`) usando exclusivamente `BrNumericInput` (zero `<input type="number">` — verificado via `grep`), com validações amigáveis pré-POST e payload enviando `currentValue: isMetricMode ? null : 0`.
   - Evoluído `quickActionModal` para aceitar `openQuickAction(goalId: number | null, objectiveId: number | null)` (incluindo ações diretas vinculadas ao Objetivo), integração com `ParentItemDetailModal` nos cards/tabela/KRs, e disparo de `onDataChanged?.()` após `handleSaveObj`, `handleDeleteObj`, `handleSaveQuickKr` e `handleSaveQuickAction`.

6. **`src/components/OkrCascadeMindMap.tsx`** (F8):
   - Mantido `src/utils/okrCascadeEngine.ts` intocado; pós-processamento realizado na camada de apresentação de `OkrCascadeMindMap.tsx`.
   - Inserção de `orphanActions` (ações diretas ligadas a um objetivo visível sem KR correspondente) sem colisão vertical, com badge `"Ação direta"` e edge tracejada `#0ea5e9` conectada ao objetivo.
   - Inserção de metas órfãs (`!g.objectiveId` ou objetivo ausente) + suas ações vinculadas sob o nó colapsável `"Metas independentes (sem objetivo)"` quando `perspectiveFilter === 'all'`, usando `computeKeyResultProgress`.
   - Aplicação coerente de `responsibleFilter` às ações diretas e metas órfãs.
   - Nós clicáveis via `onNodeClick` no `<ReactFlow>` (preservando `e.stopPropagation()` e `nodrag` nos botões internos `+ KR`, `+ Ação` e colapso) abrindo `ParentItemDetailModal` para Objetivos/Metas ou modal leve de resumo da Atividade com links para Meta/Objetivo pai e navegação para `Planos de Ação`.
   - Adicionado botão `+ Ação` nos nós `objective` chamando `onQuickCreateAction(null, d.entityId!)`.

### 1.2 Resultados das Verificações Executadas
Executados na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
- `npm run lint` (`tsc --noEmit`): **exit 0** (sem erros de tipo, `src/App.tsx` intacto).
- `npm run build` (`vite build`): **exit 0** (`✓ 2365 modules transformed`).
- `npm test`: **exit 0** (`102 pass, 0 fail, 0 skipped` — todas as 15 suítes verdes, incluindo 9/9 em `src/utils/navigation.test.ts`).
- `grep -n 'type="number"' src/modules/BscModule.tsx`: **nenhuma ocorrência encontrada**.
- `git diff --name-only` / `git status --short`: apenas os 6 arquivos do Write Ownership de M2 foram criados/modificados por este worker além da state folder; `data/*` e `backups/*` permanecem intactos.

---

## 2. Logic Chain

1. A unificação do grupo sequencial em `AppShell.tsx` consumindo `getSequentialCascadeItems(usarBsc)` e incluindo `'strategy'` em `cascadeKeys` elimina simultaneamente a duplicação de `'Identidade & Objetivos'` (quando `usarBsc === true`) e a fragmentação da navegação sequencial (quando `usarBsc === false`).
2. O uso coordenado de `sessionStorage['bph_bsc_tab']` + `CustomEvent('bph:bsc-tab')` entre `AppShell.tsx` e `BscModule.tsx` garante que tanto a navegação com módulo já montado quanto a transição lazy a partir de outros módulos abram exatamente a subaba solicitada (`'map'`, `'planning'` ou `'cascade'`).
3. O modal `ParentItemDetailModal.tsx` encapsula acessibilidade de diálogo modal (portal, foco, focus trap, Escape, scroll lock), lógica de view-model baseada no motor canônico M1 (`computeObjectiveProgress`, `computeKeyResultProgress`) e fallback `apiFetch`, servindo imediatamente a `BscModule` / `OkrCascadeMindMap` em M2 e pronto para consumo em M3 (`GoalsModule`, `ActionPlansModule`).
4. O envio de `currentValue: null` em metas numéricas (`increase`/`decrease`) no `quickKrModal` de `BscModule.tsx` impede o falso 100% em metas de redução (D1), e a validação prévia garante que valores inseridos em `BrNumericInput` estejam confirmados antes do `POST`.
5. O pós-processamento em `OkrCascadeMindMap.tsx` torna visíveis tanto ações diretas no objetivo quanto metas sem objetivo sem alterar `src/utils/okrCascadeEngine.ts` (M1), mantendo o grafo livre de colisões verticais.

---

## 3. Caveats

- Conforme escopo estrito de M2 (`SCOPE.md`), `src/App.tsx`, `src/modules/GoalsModule.tsx`, `src/modules/ActionPlansModule.tsx`, `src/modules/ReportsModule.tsx` e `src/utils/clientPortalEngine.ts` não foram modificados. Portanto, a propagação inter-abas completa de `NavigationIntent` (`focusObjectiveId`, `focusGoalId`, `createForObjectiveId`, `focusActionId`, `onDataChanged` em `App.tsx`) e a abertura de `ParentItemDetailModal` a partir de `GoalsModule` e `ActionPlansModule` dependem do Milestone M3 (os fallbacks via `onChangeModule` / `onNavigateModule` preservam integralmente o comportamento atual até M3).
- Não há `jsdom` / `@testing-library/react` na suíte de testes unitários do projeto (`tsx --test`), de modo que o comportamento DOM/visual de portal, foco, ReactFlow e submissão de formulários foi validado por análise estática + `tsc --noEmit` + `vite build`, ficando a verificação interativa completa no navegador para a trilha E2E / M4.

---

## 4. Conclusion

As features **F7**, **F8** e **F9** do Milestone **M2** foram implementadas integralmente dentro do Write Ownership exclusivo de 6 arquivos, preservando 100% de compatibilidade com `src/App.tsx`, M1, autenticação e dados em `./data` e `./backups`, com `npm run lint`, `npm run build` e `npm test` (102/102) passando com sucesso.

---

## 5. Verification Method

Para verificar de forma independente na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. Executar verificação de tipos, build e suíte de testes:
   ```bash
   npm run lint
   npm run build
   npm test
   ```
   Esperado: todos os comandos com exit code `0`, `102 pass, 0 fail`.
2. Verificar os arquivos modificados e ausência de `<input type="number">` em `BscModule.tsx`:
   ```bash
   git status --short
   grep -n 'type="number"' src/modules/BscModule.tsx
   ```
   Esperado: apenas os 6 arquivos de M2 alterados/criados por esta iteração (`navigation.ts`, `navigation.test.ts`, `AppShell.tsx`, `ParentItemDetailModal.tsx`, `BscModule.tsx`, `OkrCascadeMindMap.tsx`) além de `.agents/teamwork/teamwork_worker_m2_r1/`, e zero ocorrências de `type="number"`.
3. Condição de invalidação: falha em `tsc --noEmit`, `vite build`, qualquer teste em `npm test`, ou modificação fora do Write Ownership de M2.
