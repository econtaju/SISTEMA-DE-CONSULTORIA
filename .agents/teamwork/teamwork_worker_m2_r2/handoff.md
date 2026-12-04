# Hard Handoff — Worker Iteração 2 (`teamwork_worker_m2_r2`) · Milestone M2

**Tipo:** Hard Handoff (Correções da Iteração 2 Aplicadas e Verificadas)  
**Data:** 2026-12-04T01:52:55Z  
**Agente:** `teamwork_worker_m2_r2`  
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Escopo:** Milestone M2 (Features F7, F8, F9) — Endereçamento completo de R1-F1..F5 e R2-F1..F4.

---

## 1. Observation

### 1.1 Alterações aplicadas (estritamente dentro do Write Ownership de M2)
1. **`src/components/ParentItemDetailModal.tsx`**:
   - Exportados os helpers puros `INITIAL_FALLBACK_ATTEMPT_STATE`, `mergeById` e `computeFallbackFetchNeeds` (sem acesso a `window`/`document` no top-level, linhas `247-395`).
   - Aplicado `mergeById` via `useMemo` nos 5 arrays (`resolvedObjectives`, `resolvedGoals`, `resolvedActions`, `resolvedResponsibles`, `resolvedIndicators`, linhas `465-484`).
   - Substituído o efeito de fallback fetch por `currentScope`, `attemptState` (`scopeKey`, `attempted`, `error`) e `Promise.allSettled` com commit atômico pós-settle quando `!cancelled` (linhas `486-672`), sem referências a `fetched*`, objetos `activeItem` ou arrays de props nas dependências do `useEffect` e sem limpar `error` no retorno antecipado.
   - Adicionados `useEffect` de reset quando `open === false` ou `companyId` muda (linhas `439-457`).
   - Aplicados ajustes de borda: `historyState` sincronizado por `rootItemKey` (linhas `420-430`), `loading || willFetch` no skeleton (linha `1011`), `Escape` em fase `capture: true` com `e.stopImmediatePropagation()` + `onCloseRef` estável (linhas `417-418`, `715-755`), `skipFocusRestoreRef` em `handleNavigateToTab` (linhas `686`, `836-845`), `bodyRef.current.scrollTo({ top: 0 })` ao trocar item ativo (linhas `675-679`), e renderização condicional de `"Ir para aba de..."` apenas quando `onNavigateToParentTab` é fornecido (linhas `1637-1646`).

2. **`src/components/OkrCascadeMindMap.tsx`** (Opção 2 — encapsulado em `OkrCascadeMindMap.tsx`):
   - Exportados `ExtendedOkrCascadeNodeData`, `OkrCascadeFlowNode`, `OkrCascadeFlowEdge`, `createResponsibleMatcher`, `filterObjectivesForMindMap` e `buildOkrCascadeMindMapGraph` no próprio módulo (linhas `58-76`, `167-588`).
   - Substituído `!objGoals.some((g) => g.id === a.goalId)` por `a.goalId == null || !allGoalIds.has(a.goalId)` com `allGoalIds = new Set(goals.map((g) => g.id))` tanto em `filterObjectivesForMindMap` (linhas `206-223`) quanto no Passo 1 de `buildOkrCascadeMindMapGraph` (linhas `285-296`).
   - Adotados conjuntos globais `seenNodeIds` e `seenEdgeIds` desde `baseGraph`, filtrando `directActions` com `seenDirectIds` e `!seenNodeIds.has(actNodeId)` **antes** do cálculo de `shift` no Passo 1 (linhas `252-370`), e protegendo `kr-*`, `act-*`, `group-orphan-goals` e arestas com `seenNodeIds`/`seenEdgeIds` + `renderedActivitiesCount` no Passo 2 (linhas `373-585`).

3. **`src/modules/BscModule.tsx`**:
   - Em `handleSaveQuickKr` (linhas `543-563`): logo após `e.preventDefault()`, verifica `e.currentTarget.querySelector<HTMLInputElement>('input[inputmode="decimal"]')`; quando presente, exibe mensagem clara com o `aria-label` do campo e chama `pendingNumericInput.focus()`, retornando antes de validar ou enviar `POST /goals`.
   - Em `focusObjectiveInView` (linhas `310-334`): normaliza `targetTab`, atualiza `setActiveTab(targetTab)` se necessário, chama `clearSessionBscTab()` e despacha `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: targetTab }))`.

4. **`src/modules/AppShell.tsx`**:
   - Adicionado `aria-current={sub.active ? 'page' : undefined}` nos botões filhos de `cascadeLinks` (linha `378`).

### 1.2 Comandos de verificação executados diretamente na raiz
- `npm run lint` (`tsc --noEmit`): **exit 0** (0 erros)
- `npm run build` (`vite build`): **exit 0** (`✓ 2365 modules transformed`)
- `npm test` (`tsx --test ...`): **exit 0** (`tests 102, suites 1, pass 102, fail 0, cancelled 0, skipped 0`)
- `grep -n 'type="number"' src/modules/BscModule.tsx`: **ZERO_MATCHES** (0 ocorrências)
- Verificação direta dos helpers puros de `src/components/ParentItemDetailModal.tsx` via `npx tsx`: **exit 0** (`ALL_PARENT_MODAL_HELPER_ASSERTIONS_PASSED`, cobrindo `mergeById` e `computeFallbackFetchNeeds` em `closed`, todos `undefined` antes/depois de `scopeAttempted`, e arrays parciais).
- `git status --short` / `git diff --name-only`: apenas os arquivos previamente alterados de M1/repo + os arquivos do Write Ownership de M2 (`src/modules/AppShell.tsx`, `src/modules/BscModule.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/components/OkrCascadeMindMap.tsx`). Nenhuma alteração em `package.json`, `src/App.tsx`, `src/types.ts`, `src/utils/okrCascadeEngine.ts`, `server/**`, `GoalsModule.tsx`, `ActionPlansModule.tsx`, `data/*`, `backups/*`, e nenhum novo arquivo criado em `src/utils/`.

---

## 2. Logic Chain

1. **R1-F1 e R1-F2/R2-F3 (`ParentItemDetailModal.tsx`)**: Separar o ciclo de tentativas em `currentScope` + `attemptState` garante no máximo 1 tentativa por recurso em cada escopo (impedindo loops quando props são `undefined` ou falham na rede), enquanto `Promise.allSettled` + commit atômico pós-settle evita cancelamentos mid-batch e preserva `fetchError`. Aplicar `mergeById` nos 5 arrays assegura que itens buscados via fallback nunca sejam descartados por props parciais.
2. **R2-F1 e R1-F4 (`OkrCascadeMindMap.tsx`)**: Usar `allGoalIds` para identificar ações diretas torna a associação pai-filho invariante a `perspectiveFilter`, `responsibleFilter` e `collapsedIds` (eliminando desvios nos Cenários A, B e E), enquanto `seenNodeIds`, `seenEdgeIds`, `seenDirectIds` pré-`shift` e `renderedActivitiesCount` impedem matematicamente qualquer ID duplicado ou deslocamento fantasma de `112px`.
3. **R2-F2 (`BscModule.tsx`)**: Como `BrNumericInput` é o único componente em `src/` a renderizar `<input inputmode="decimal">` e apenas enquanto aberto (`isEditing === true`), checá-lo no submit de `#quick-kr-form` impede o envio silencioso de valores default antigos ou erros enganosos.
4. **R1-F3/R2-F4 e R1-F5 (`BscModule.tsx` e `AppShell.tsx`)**: Despachar `bph:bsc-tab` + `clearSessionBscTab()` em `focusObjectiveInView` mantém a sidebar sincronizada ao sair de `'cascade'`, e `aria-current` nos botões de `cascadeLinks` completa a paridade de acessibilidade.

---

## 3. Caveats

- Conforme a restrição estrita de Write Ownership de M2 (proibido editar `package.json` e proibido criar novos arquivos em `src/utils/`), `OkrCascadeMindMap.tsx` seguiu a Opção 2 (mantendo `buildOkrCascadeMindMapGraph` encapsulado e exportado em `src/components/OkrCascadeMindMap.tsx`), e `OkrCascadeMindMap.tsx` não pode ser importado diretamente no `tsx --test` por causa do import estático `@xyflow/react/dist/style.css`; a validação interativa em browser fica coberta por E2E / M4, enquanto os helpers de `ParentItemDetailModal.tsx` foram verificados diretamente em `tsx`.

---

## 4. Conclusion

Todas as correções obrigatórias da Iteração 2 de M2 foram implementadas e validadas com sucesso (`npm run lint`, `npm run build` e `npm test` passando com exit code `0`, `0` ocorrências de `type="number"` em `BscModule.tsx` e respeito estrito ao Write Ownership de M2). O código está pronto para re-revisão dos Reviewers de M2.

---

## 5. Verification Method

Na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. Executar:
   ```bash
   npm run lint && npm run build && npm test
   ```
   Esperado: exit code `0` em todos os comandos, `102 pass, 0 fail`.
2. Verificar ausência de `<input type="number">` em `BscModule.tsx`:
   ```bash
   grep -n 'type="number"' src/modules/BscModule.tsx
   ```
   Esperado: zero ocorrências.
3. Inspecionar os arquivos modificados:
   - `src/components/ParentItemDetailModal.tsx` (helpers exportados `mergeById`, `computeFallbackFetchNeeds`, `INITIAL_FALLBACK_ATTEMPT_STATE`, `currentScope` + `attemptState` + `Promise.allSettled`)
   - `src/components/OkrCascadeMindMap.tsx` (`createResponsibleMatcher`, `filterObjectivesForMindMap`, `buildOkrCascadeMindMapGraph`, `allGoalIds`, `seenNodeIds`, `seenEdgeIds`)
   - `src/modules/BscModule.tsx` (`handleSaveQuickKr` checando `input[inputmode="decimal"]` e `focusObjectiveInView` despachando `'bph:bsc-tab'`)
   - `src/modules/AppShell.tsx` (`aria-current={sub.active ? 'page' : undefined}` em `cascadeLinks`)
4. Condição de invalidação: qualquer falha em `lint`/`build`/`test`, ocorrência de `type="number"` em `BscModule.tsx`, alteração fora do Write Ownership de M2 ou re-introdução dos achados R1-F1..F5 / R2-F1..F4.
