# Hard Handoff — Revisão Adversarial (Reviewer 2) · M2 Iteração 2

**Agente:** `teamwork_reviewer_m2_r2_2`  
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Milestone:** M2 — Iteração 2 (Features F7, F8, F9)  
**Veredito:** **`APPROVE`**

---

## Review Summary

**Verdict**: **`APPROVE`**

A Iteração 2 de M2 corrigiu integralmente todos os achados críticos, maiores e menores da Iteração 1 (`R1-F1..F5` e `R2-F1..F4`) nos 6 arquivos do escopo (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`), preservando estritamente o Write Ownership de M2 (sem alterações em `src/App.tsx`, `package.json`, `server/**` ou arquivos fora do escopo) e sem violações de integridade.

Todos os testes adversariais executados — incluindo `npm run lint`, `npm run build`, `npm test` (`102/102`), simulação de estado/retry em `ParentItemDetailModal` e matriz de estresse geométrico/topológico em `OkrCascadeMindMap` — passaram com exit code `0`.

---

## 1. Observation

### 1.1 Comandos Executados Diretamente na Raiz
- `npm run lint` (`tsc --noEmit`): **exit 0** (0 erros).
- `npm run build` (`vite build`): **exit 0** (`✓ 2365 modules transformed`).
- `npm test` (`tsx --test ...`): **exit 0** (`tests 102, pass 102, fail 0, skipped 0`, incluindo `9/9` em `src/utils/navigation.test.ts`).
- `grep -n 'type="number"' src/modules/BscModule.tsx`: **ZERO_MATCHES**.
- `git diff src/App.tsx`: contém apenas as 2 linhas pré-existentes (`onNavigateModule={(m) => navigateTo(m)}`), sem nenhuma alteração de M2.
- Teste adversarial in-memory em `ParentItemDetailModal.tsx` via `npx tsx -e`: **exit 0** (`PARENT_MODAL_ADVERSARIAL_OK`).
- Testes adversariais in-memory em `OkrCascadeMindMap.tsx` via `npx tsx -e` (cenários combinados + matriz de colapso): **exit 0** (`MINDMAP_ADVERSARIAL_OK` e `FUZZ_MATRIX_OK`).

### 1.2 Verificação dos Pontos Críticos da Revisão Adversarial

1. **`ParentItemDetailModal.tsx` (loops, descarte, retry, race conditions)**:
   - `mergeById` (`lines 268-289`) aplicado via `useMemo` nos 5 arrays (`resolvedObjectives`, `resolvedGoals`, `resolvedActions`, `resolvedResponsibles`, `resolvedIndicators`, `lines 485-504`), garantindo que itens buscados via fallback nunca sejam descartados mesmo quando o chamador fornece arrays parciais.
   - `computeFallbackFetchNeeds` (`lines 314-409`) bloqueia qualquer nova tentativa quando `!scopeAttempted.<key>` é falso ou `fetched* !== null`, eliminando o loop infinito quando props são `undefined` e evitando re-fetch automático em falha de rede.
   - `currentScope = "${companyId}:${activeItemType}:${activeItemId}:${retryTick}"` (`lines 506-509`) + `Promise.allSettled` (`lines 644-673`) com `cancelled` cleanup (`lines 675-677`) e `attemptState` atualizado atomicamente após o settle impedem race conditions ao fechar o modal, trocar `companyId`, navegar internamente (`historyStack`) ou clicar em `"Tentar novamente"` (`setRetryTick`).
   - `Escape` em fase `capture: true` com `e.stopImmediatePropagation()` (`lines 735-769`), `skipFocusRestoreRef` em `handleNavigateToTab` (`lines 835-844`) e reset ao fechar/trocar empresa (`lines 460-478`) estão íntegros.

2. **`OkrCascadeMindMap.tsx` (algoritmo de grafo e invariantes)**:
   - `allGoalIds = new Set(goals.map((g) => g.id))` (`lines 193, 272`) garante que ações com `objectiveId = 1` e `goalId` apontando para uma meta órfã (`objectiveId = null`) ou de outro objetivo (`objectiveId = 2`) **não** entrem como `directActions` de `obj-1`, evitando tanto duplicação de `act-*` quanto deslocamentos fantasmas de `112px`.
   - `seenNodeIds`, `seenEdgeIds`, `seenDirectIds` pré-`shift` (`lines 253-366`) e `renderedActivitiesCount` no Passo 2 (`lines 373-546`) garantem unicidade de IDs e ausência de colisões de coordenadas `(x, y)` em todos os cenários testados (`default`, `perspectiveFilter`, `responsibleFilter`, `collapseAll`, metas órfãs, ações diretas com `goalId` inexistente e múltiplas perspectivas).

3. **`BscModule.tsx` (`quickKrModal`, `quickActionModal`, `BrNumericInput`, `server/routes.ts`)**:
   - `handleSaveQuickKr` (`lines 543-561`) detecta qualquer `<input inputmode="decimal">` aberto dentro de `#quick-kr-form` (único elemento renderizado pelo `BrNumericInput` em modo de edição), bloqueia o submit antes da validação/envio HTTP, foca o campo pendente e exibe orientação clara ao usuário.
   - Os 4 tipos de meta (`increase`, `decrease`, `task_indicator`, `target_percent`) e `quickActionModal` (`goalId = null` para ação direta e `goalId != null` para atividade de KR) geram payloads 100% compatíveis com `goalSchema`, `normalizeGoalTypeConfig` e `actionSchema` em `server/routes.ts` (preservando `currentValue: null` para metas `metric` — regra D1).
   - `focusObjectiveInView` (`lines 310-334`) normaliza a subaba de destino, limpa `bph_bsc_tab` e despacha `bph:bsc-tab`, mantendo a sidebar do `AppShell` sincronizada ao sair de `'cascade'`.

4. **Retrocompatibilidade (`src/App.tsx`, `navigation.ts`, `AppShell.tsx`)**:
   - Todas as novas props de `AppShell.tsx` e `BscModule.tsx` são opcionais; a invocação existente em `src/App.tsx` compila e funciona sem alterações.
   - `getSequentialCascadeItems` preserva ordem sequencial única (`Identidade & Objetivos` → `Metas (KRs)` → `Planos de Ação (5W2H)` → `Mapa de Cascata OKR`) sem duplicidade em `usarBsc = true` e `usarBsc = false`.
   - `AppShell.tsx` inclui `aria-current={sub.active ? 'page' : undefined}` nos botões de `cascadeLinks` (`line 378`).

---

## 2. Challenge Summary (Adversarial Review)

**Overall risk assessment**: **LOW**

### Stress Test Results
- `ParentItemDetailModal` (`mergeById` com arrays parciais; `computeFallbackFetchNeeds` com todos os campos `undefined` antes, após falha e após sucesso; resolução de `parentObjective` ausente) → **PASS** (`PARENT_MODAL_ADVERSARIAL_OK`).
- `OkrCascadeMindMap` (ações com `objectiveId=1` + `goalId` de meta órfã, de outro objetivo e inexistente; `perspectiveFilter`; `responsibleFilter`; `collapseAll`; matriz combinada de colapsos) → **PASS** (0 IDs duplicados, 0 arestas órfãs, 0 colisões `(x,y)` — `MINDMAP_ADVERSARIAL_OK`, `FUZZ_MATRIX_OK`).
- `BscModule` (`BrNumericInput` aberto não confirmado no submit via clique ou teclado em `#quick-kr-form`; alternância entre `increase`/`decrease`/`task_indicator`/`target_percent`; confronto com `server/routes.ts`) → **PASS**.
- `npm run lint`, `npm run build`, `npm test` (102/102) → **PASS**.

### [Low / Informational] Observação sem impacto bloqueante
- **Contexto**: Em `ParentItemDetailModal.tsx:664-671`, se um consumidor passar lista parcial `objectives={[]}` com `goals={undefined}` e `indicators={undefined}`, e na 1ª rodada `goals` tiver sucesso enquanto `indicators` falha, a 2ª rodada subsequente (disparada ao descobrir `activeGoal.objectiveId`) buscará `bsc`; se `bsc` tiver sucesso, `error` será sobrescrito para `null`, exibindo o modal normalmente (apenas sem o nome do indicador vinculado opcional). Como os dados principais (`Goal` + `Objective`) são exibidos corretamente e nenhum loop ocorre, não é defeito nem bloqueio.

---

## 3. Logic Chain

1. Cada vulnerabilidade identificada na Iteração 1 (`R1-F1..F5` e `R2-F1..F4`) recebeu correção estrutural no mecanismo causador (não apenas paliativo superficial), verificada linha a linha no código-fonte.
2. Os testes adversariais executados diretamente contra `ParentItemDetailModal.tsx` e `OkrCascadeMindMap.tsx` comprovaram estabilidade contra loops de `apiFetch`, descarte de dados parciais, colisões de IDs/coordenadas no ReactFlow e falhas de filtro/colapso.
3. Os contratos de payload de `BscModule.tsx` com `server/routes.ts` e a retrocompatibilidade com `src/App.tsx` estão íntegros e validados por `tsc --noEmit`, `vite build` e `npm test` (`102/102`).
4. Logo, o Milestone M2 atende aos requisitos das Features F7, F8 e F9 e está apto para aprovação.

---

## 4. Caveats

- A validação interativa em navegador real (renderização do canvas ReactFlow, foco visual do portal `createPortal`, interação real de mouse/teclado em `BrNumericInput`) não é coberta pelo runner `node --test` e permanece sob responsabilidade da suíte E2E / M4.

---

## 5. Conclusion

**Veredito: `APPROVE`**.  
O Milestone M2 (Features F7, F8, F9) está aprovado na Iteração 2, liberado para integração com M3.

---

## 6. Verification Method

Para reproduzir integralmente a verificação na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. Executar:
   ```bash
   npm run lint && npm run build && npm test
   ```
   Esperado: exit code `0`, `102 pass, 0 fail`.
2. Verificar ausência de `<input type="number">` em `BscModule.tsx`:
   ```bash
   grep -n 'type="number"' src/modules/BscModule.tsx
   ```
   Esperado: nenhuma ocorrência.
3. Condição de invalidação: qualquer regressão em `lint`/`build`/`test` ou alteração fora do escopo de M2 antes do merge/avanço para M3.
