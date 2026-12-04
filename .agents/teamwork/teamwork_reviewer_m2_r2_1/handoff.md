# Handoff Report — Reviewer 1 (`teamwork_reviewer_m2_r2_1`) — M2 Iteração 2

**Veredito:** **`APPROVE`**  
**Tipo:** Hard Handoff (Revisão Independente & Adversarial Concluída)  
**Data:** 2026-12-04T01:56:00Z  
**Agente:** `teamwork_reviewer_m2_r2_1`  
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Escopo:** Milestone M2 — Features F7, F8, F9 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`)

---

## Review Summary

**Verdict**: **`APPROVE`**

Todos os **9 achados da Iteração 1** (R1-F1, R1-F2, R1-F3, R1-F4, R1-F5 e R2-F1, R2-F2, R2-F3, R2-F4) foram genuinamente corrigidos com rigor técnico, sem introdução de regressões, sem violações de integridade e com total aderência ao Write Ownership de M2 e à compatibilidade retroativa com `src/App.tsx` e `server/routes.ts`.

---

## Verification of Iteration 1 Findings

| Achado | Severidade (R1) | Arquivo | Status na R2 | Evidência Verificada |
|---|---|---|---|---|
| **R1-F1** | Critical | `ParentItemDetailModal.tsx` | **RESOLVED** | Ciclo `currentScope` (`${companyId}:${activeItemType}:${activeItemId}:${retryTick}`) + `attemptState` + `computeFallbackFetchNeeds` exige `!scopeAttempted.<key> && fetched* === null`; `Promise.allSettled` (`lines 586-673`) faz commit atômico pós-settle apenas se `!cancelled`; `useEffect` (`lines 678-689`) não depende de `fetched*` nem de props de arrays; `open: false` e troca de `companyId` resetam caches/estado (`lines 460-478`). |
| **R1-F2 / R2-F3** | Critical / Minor | `ParentItemDetailModal.tsx` | **RESOLVED** | `mergeById` (`lines 268-289`) aplicado via `useMemo` (`lines 485-504`) aos 5 arrays (`resolvedObjectives`, `resolvedGoals`, `resolvedActions`, `resolvedResponsibles`, `resolvedIndicators`), priorizando entradas de `fetched` e preservando entradas exclusivas de `provided` sem duplicatas. |
| **R1-F3 / R2-F4** | Minor | `BscModule.tsx` | **RESOLVED** | `focusObjectiveInView` (`lines 310-334`) calcula `targetTab` (saindo de `'cascade'` para `'map'` ou `'planning'`), chama `setActiveTab(targetTab)`, `clearSessionBscTab()` e despacha `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: targetTab }))`, mantendo a sidebar em `AppShell.tsx:248-254` sincronizada. |
| **R1-F4 / R2-F1** | Major / Minor | `OkrCascadeMindMap.tsx` | **RESOLVED** | `allGoalIds = new Set(goals.map((g) => g.id))` usado em `filterObjectivesForMindMap` (`lines 193-214`) e no Passo 1 (`lines 272-294`); `seenNodeIds`, `seenEdgeIds`, `seenDirectIds` (antes do cálculo de `shift`, `lines 284-325`) e `renderedActivitiesCount` / `renderedKrSummaries` no Passo 2 (`lines 390-545`) garantem unicidade de IDs e ausência de shift fantasma nos Cenários A–E. |
| **R1-F5** | Minor | `AppShell.tsx` | **RESOLVED** | Adicionado `aria-current={sub.active ? 'page' : undefined}` nos botões filhos de `cascadeLinks` (`line 378`). |
| **R2-F2** | Major | `BscModule.tsx` | **RESOLVED** | `handleSaveQuickKr` (`lines 543-561`) verifica `e.currentTarget.querySelector<HTMLInputElement>('input[inputmode="decimal"]')` logo após `e.preventDefault()`, exibe erro identificando o `aria-label` do campo, foca o input pendente e retorna antes de validar ou enviar `POST /goals`. |

---

## Findings

Nenhum achado Critical, Major ou Minor remanescente nesta iteração.

---

## Verified Claims & Adversarial Checks

1. **`ParentItemDetailModal.tsx` (F9)**:
   - `computeFallbackFetchNeeds` + `mergeById` + `buildParentGoalDetailViewModel` + `buildParentObjectiveDetailViewModel` verificados via execução real com `npx tsx` (`ALL_ADVERSARIAL_MODAL_CHECKS_PASSED`):
     - `open: false` retorna todos `false`.
     - Todos `undefined` antes de tentativa retorna todos `true`; após tentativa com falha (`scopeAttempted` marcado `true` e `fetched* === null`) retorna todos `false` (sem loop).
     - Arrays parciais disparam fetch apenas para o recurso faltante e `mergeById` preserva atualização do backend + itens extras locais sem duplicar `id`.
   - `StrictMode`: limpeza `cancelled = true` (`line 676`) impede commit da primeira montagem abortada; a segunda montagem inicia e comita apenas quando `!cancelled`.
   - `retryTick`: incrementa no botão `"Tentar novamente"` (`line 1029`), alterando `currentScope`, invalidando `scopeAttempted` e `fetchError` do escopo anterior sem limpar `error` no retorno antecipado.
   - Acessibilidade & foco: `Escape` registrado em fase `capture: true` com `e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); onCloseRef.current()` (`lines 735-742`, `768`), focus trap com fallback para `dialogRef.current.focus()`, `skipFocusRestoreRef.current = true` antes de `onNavigateToParentTab` + `onClose()` (`lines 835-844`), `bodyRef.current.scrollTo({ top: 0 })` ao trocar item ativo (`lines 691-696`), `loading || willFetch` no skeleton (`line 1011`), e renderização condicional de `"Ir para aba de..."` apenas quando `onNavigateToParentTab` é passado (`lines 1637-1646`).

2. **`OkrCascadeMindMap.tsx` (F8)**:
   - Análise estática e geométrica dos Cenários A–E (`lines 174-550`):
     - **Cenário A** (ação com `objectiveId = 1` e `goalId = 10` onde Goal 10 é órfã `objectiveId = null`): excluída de `directActions` no Passo 1 por `allGoalIds.has(10)`; renderizada uma única vez no Passo 2 sob `kr-10` com `act-50` em `x = 1040`.
     - **Cenário B** (ação com `objectiveId = 1` e `goalId = 10` onde Goal 10 pertence ao Objetivo 2): `act-50` inserida sob `kr-10` no `baseGraph`; Passo 1 sob `obj-1` ignora `act-50` por `allGoalIds.has(10)` — zero shift de `112px`, zero aresta cruzada `e-obj-1-act-50`.
     - **Cenário C** (duplicidade acidental em `baseGraph` ou `actions`): filtrada por `seenNodeIds` / `seenEdgeIds` / `seenDirectIds`.
     - **Cenário D** (`responsibleFilter` ativo em `orphanGoals` quando atividades já estão em `seenNodeIds`): `renderedActivitiesCount` garante `cursorY += ROW_HEIGHT` e `krMidY = krStartY` sem colapso nem divisão por zero (`avgPool` com fallback para `krSummaries`).
     - **Cenário E** (`perspectiveFilter` ocultando `obj-2` enquanto `obj-1` permanece visível e `act-50` tem `objectiveId = 1, goalId = 10`): `allGoalIds.has(10)` permanece `true` (construído sobre `goals` completo, não filtrado), impedindo vazamento de `act-50` para `obj-1`.
   - Nós clicáveis (`lines 612-622`, `666`) preservando `e.stopPropagation()` e classe `nodrag` nos botões internos (`lines 757-801`).

3. **`BscModule.tsx` (F8)**:
   - `grep -n 'type="number"' src/modules/BscModule.tsx`: **0 ocorrências** (`GREP_EXIT=1`).
   - `#quick-kr-form` usa exclusivamente `BrNumericInput` para campos numéricos e bloqueia envio enquanto houver `input[inputmode="decimal"]` aberto (`lines 545-561`). (Confirmado em `BrNumericInput.tsx:270-271` que somente o estado `isEditing === true` renderiza `<input type="text" inputMode="decimal">`, e `Enter` dentro dele aciona `handleConfirm` com `e.preventDefault()`, evitando submit acidental).
   - Payloads `POST /api/companies/:companyId/goals` (`lines 639-661`) compatíveis com `goalSchema` + `normalizeGoalTypeConfig` (`server/routes.ts:4172-4314`, `:3626-3701`) para todos os 4 tipos (`increase`, `decrease`, `task_indicator`, `target_percent`), preservando `currentValue: null` em modo `metric` (D1).
   - Payload `POST /api/companies/:companyId/action-plans` (`lines 682-697`) compatível com `actionSchema` (`server/routes.ts:4797-4899`).
   - `focusObjectiveInView` (`lines 310-334`) sincroniza `activeTab` e `bph:bsc-tab`.

4. **`AppShell.tsx`, `navigation.ts` e `navigation.test.ts` (F7)**:
   - Fluxo sequencial de 4 passos (`Identidade & Objetivos` → `Metas (KRs)` → `Planos de Ação (5W2H)` → `Mapa de Cascata OKR`) sem duplicidade de `Identidade & Objetivos` em ambos os modos `usarBsc` (`true`/`false`), com `aria-current={sub.active ? 'page' : undefined}` (`AppShell.tsx:378`) e total compatibilidade com `src/App.tsx:491-510, 569-587`.

5. **Integridade & Write Ownership**:
   - `git status --short` e `git diff --name-only` confirmam que nenhuma alteração fora do Write Ownership de M2 foi introduzida nesta rodada (`src/App.tsx`, `package.json`, `server/**`, `GoalsModule.tsx`, `ActionPlansModule.tsx`, `data/*`, `backups/*` preservados; nenhum arquivo novo em `src/utils/`).

---

## Challenge Summary (Adversarial Review)

**Overall risk assessment**: **LOW**

- **Residual observation (non-blocking)**: Em `ParentItemDetailModal.tsx:664-671`, se uma requisição em pass 1 falhar (ex.: `goals` com `goals === undefined` retorna 500) enquanto `bsc` sucede e revela um `responsibleId` ausente que dispara pass 2 apenas para `responsibles` (e pass 2 sucede), `firstError` de pass 2 (`null`) sobrescreveria o `error` de pass 1. Probabilidade extremamente baixa (pois com props omitidas `responsibles` já roda no mesmo batch de pass 1) e não causa loop nem perda de dados.
- **Unchallenged areas**: Renderização visual interativa no navegador (ReactFlow canvas, focus trap em DOM real, scroll suave), a ser validada na suíte E2E (F14 / M4).

---

## 1. Observation
Comandos executados diretamente na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
- `npm run lint` (`tsc --noEmit`): **exit 0**
- `npm run build` (`vite build`): **exit 0** (`✓ 2365 modules transformed`)
- `npm test`: **exit 0** (`tests 102, suites 1, pass 102, fail 0, cancelled 0, skipped 0`, incluindo `9/9` em `src/utils/navigation.test.ts`)
- `grep -n 'type="number"' src/modules/BscModule.tsx`: sem ocorrências (`GREP_EXIT=1`)
- `npx tsx -e "..."` sobre exports de `src/components/ParentItemDetailModal.tsx`: **exit 0** (`ALL_ADVERSARIAL_MODAL_CHECKS_PASSED`)
- `git status --short` / `git diff --name-only`: apenas arquivos de M1/infra pré-existentes no working tree e os 6 arquivos do Write Ownership de M2 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`).

## 2. Logic Chain
1. Os 6 arquivos de M2 atendem integralmente às features F7, F8 e F9 descritas em `PROJECT.md` e `.agents/teamwork/sub_orch_m2/SCOPE.md`.
2. Todos os achados bloqueantes e menores da Iteração 1 (`R1-F1..R1-F5` e `R2-F1..R2-F4`) foram endereçados nas linhas exatas inspecionadas e validados por análise estática, tipagem, build, testes unitários e assertions diretas em `tsx`.
3. O Write Ownership de M2 foi estritamente respeitado e não há impacto negativo em autenticação, banco de dados ou módulos consumidores (`src/App.tsx`).
4. Portanto, M2 está aprovado para prosseguir para M3.

## 3. Caveats
- A execução interativa em DOM/navegador (ReactFlow, foco de modal, persistência ponta a ponta contra o servidor HTTP) não integra a suíte unitária `node --test` e permanece sob escopo da trilha E2E (M4).

## 4. Conclusion
**Veredito: `APPROVE`**.  
O Milestone M2 (Features F7, F8, F9) está aprovado sem pendências bloqueantes.

## 5. Verification Method
Para revalidar independentemente na raiz do projeto:
```bash
npm run lint && npm run build && npm test
grep -n 'type="number"' src/modules/BscModule.tsx
git diff --name-only
```
Esperado: exit `0` em `lint`, `build` e `test` (`102 pass, 0 fail`), nenhuma ocorrência no `grep`, e nenhuma alteração fora do escopo de M2 além das entregas pré-existentes de M1.
