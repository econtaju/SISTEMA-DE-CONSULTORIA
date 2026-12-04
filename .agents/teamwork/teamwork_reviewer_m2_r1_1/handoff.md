# Handoff Report — Reviewer 1 (`teamwork_reviewer_m2_r1_1`) — M2 Iteração 1

**Veredito:** `REQUEST_CHANGES`  
**Tipo:** Hard Handoff (Revisão Independente & Adversarial Concluída)  
**Data:** 2026-12-04T01:44:00Z  
**Agente:** `teamwork_reviewer_m2_r1_1`  
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Escopo:** Features F7, F8, F9 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`)

---

## Review Summary

**Verdict**: **REQUEST_CHANGES**

A implementação de M2 (F7, F8, F9) apresenta ótima estrutura geral, retrocompatibilidade preservada com `src/App.tsx`, suporte completo aos 4 tipos de meta usando exclusivamente `BrNumericInput` (zero `<input type="number">`), acessibilidade sólida no modal e passagem de `tsc --noEmit`, `vite build` e `npm test` (102/102).

Contudo, a revisão adversarial identificou **1 bug crítico (com 2 faces no mesmo mecanismo)** em `src/components/ParentItemDetailModal.tsx` que impede o funcionamento seguro do fallback via `apiFetch` (requisito explícito de F9 para reutilização por M3):
1. **Loop infinito de requisições `GET /bsc` e `GET /goals`** sempre que `objectives === undefined` ou `goals === undefined`.
2. **Descarte silencioso dos dados buscados via fallback (`fetchedObjectives` / `fetchedGoals`)** quando o consumidor passa um array parcial que não contém `activeItem.id`.

Além disso, foram identificados **3 pontos menores** (`BscModule.tsx`, `OkrCascadeMindMap.tsx`, `AppShell.tsx`) que podem ser ajustados na mesma rodada de correção.

---

## Findings

### [Critical] Finding 1 — Loop infinito de `apiFetch` em `ParentItemDetailModal` quando `objectives` ou `goals` são `undefined`

- **What**: O `useEffect` de fallback fetch dispara requisições `GET /api/companies/:companyId/bsc` e/ou `GET /api/companies/:companyId/goals` em loop infinito quando `objectives === undefined` ou `goals === undefined`.
- **Where**: `src/components/ParentItemDetailModal.tsx:307-326` e `:391-406`
- **Why**:
  Nas linhas 307-322:
  ```ts
  const missingObjectives =
    objectives === undefined ||
    (activeItem.type === 'objective' &&
      !objectives.some((o) => o.id === activeItem.id) &&
      !(fetchedObjectives ?? []).some((o) => o.id === activeItem.id));
  ...
  const needBsc = missingObjectives && (objectives === undefined || fetchedObjectives === null);
  const needGoals = missingGoals && (goals === undefined || fetchedGoals === null);
  ```
  Quando um consumidor (como `ActionPlansModule` ou `GoalsModule` em M3) omite `objectives` (`objectives === undefined`), `missingObjectives` é sempre `true` e `(objectives === undefined || fetchedObjectives === null)` também é sempre `true`, mesmo depois que `fetchedObjectives` é preenchido com um array pela API! Como `fetchedObjectives` está na lista de dependências do `useEffect` (linha 400), `setFetchedObjectives(res.objectives || [])` cria uma nova referência de array, re-executa o efeito e dispara outro `GET /bsc` indefinidamente (DDoS local no backend e travamento de UI). O mesmo bug ocorre identicamente para `goals === undefined` (`needGoals` na linha 322 + `fetchedGoals` na linha 401).
- **Suggestion**:
  - Se `objectives === undefined`, só buscar quando `fetchedObjectives === null`.
  - Se `objectives` foi fornecido (array), só buscar como fallback se `activeItem.type === 'objective'` (ou se `activeItem.type === 'goal'` e precisarmos resolver o `parentObjective` caso `goal.objectiveId` não esteja em `objectives`) E `fetchedObjectives === null` (nunca repetir após `fetchedObjectives !== null`!).
  - Mesmo princípio para `needGoals`: buscar apenas quando `fetchedGoals === null` e (`goals === undefined` ou o item/filhos necessários não estiverem em `goals`).

### [Critical] Finding 2 — Fallback fetch descarta `fetchedObjectives` e `fetchedGoals` quando arrays parciais são fornecidos

- **What**: Mesmo quando o fallback fetch busca com sucesso `fetchedObjectives` ou `fetchedGoals` porque o array passado via prop não continha `activeItem.id`, o modal continua exibindo `"Item não encontrado ou arquivado"`.
- **Where**: `src/components/ParentItemDetailModal.tsx:293-294`
- **Why**:
  ```ts
  const resolvedObjectives = objectives ?? fetchedObjectives ?? [];
  const resolvedGoals = goals ?? fetchedGoals ?? [];
  ```
  Como `objectives` (ou `goals`) foi passado como array (ex.: lista filtrada que não inclui `activeItem.id`), ele não é `null`/`undefined`. O operador `??` sempre seleciona `objectives` e ignora completamente `fetchedObjectives` (e `fetchedGoals`), tornando o fallback de item ausente inoperante.
- **Suggestion**:
  Combinar ou priorizar os dados buscados quando presentes:
  ```ts
  const resolvedObjectives = fetchedObjectives ?? objectives ?? [];
  const resolvedGoals = fetchedGoals ?? goals ?? [];
  ```
  (Ou fazer merge por `id` entre `objectives` e `fetchedObjectives` caso o pai tenha itens locais mais recentes).

### [Minor] Finding 3 — Dessincronização da sidebar ao navegar do Mapa de Cascata para Objetivos via `ParentItemDetailModal`

- **What**: Ao abrir `ParentItemDetailModal` a partir de `OkrCascadeMindMap` (subaba `cascade`) e clicar em `"Ir para aba de Objetivos"`, `BscModule` muda corretamente para `'map'` ou `'planning'`, mas a sidebar em `AppShell` continua destacando `"Mapa de Cascata OKR"`.
- **Where**: `src/modules/BscModule.tsx:310-325` (`focusObjectiveInView`)
- **Why**: `handleTabSwitch` (linhas 685-690) despacha `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: normalized }))`, mas `focusObjectiveInView` apenas chama `setActiveTab(...)` sem despachar `'bph:bsc-tab'`.
- **Suggestion**: Em `focusObjectiveInView`, ao alterar `activeTab`, chamar `clearSessionBscTab()` e despachar `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: nextTab }))`.

### [Minor] Finding 4 — Possível ID de nó duplicado no ReactFlow entre `orphanActions` e `orphanGoals`

- **What**: Se uma ação possuir simultaneamente `goalId` apontando para uma meta órfã (sem objetivo ativo) e `objectiveId` apontando para um objetivo ativo, `act-${act.id}` pode ser inserido duas vezes em `postNodes`.
- **Where**: `src/components/OkrCascadeMindMap.tsx:351-372`
- **Why**: O Step 1 (`orphanActions`, linha 278) checa `!postNodes.some((n) => n.id === actNodeId)`, mas o Step 2 (`orphanGoals`, linha 356) faz `postNodes.push` incondicionalmente.
- **Suggestion**: Adicionar verificação `if (!postNodes.some((n) => n.id === actNodeId))` antes de inserir `actNodeId` no Step 2 (ou garantir que ações com `goalId` válido em `orphanGoals` não entrem como `orphanActions` de outro objetivo).

### [Minor] Finding 5 — `aria-current` ausente nos sub-botões do grupo cascata na sidebar

- **What**: Itens de navegação normais possuem `aria-current={isActive ? 'page' : undefined}`, enquanto os botões filhos de `cascadeLinks` não têm `aria-current`.
- **Where**: `src/modules/AppShell.tsx:373-383`
- **Why**: Paridade de acessibilidade com os demais links de navegação.
- **Suggestion**: Adicionar `aria-current={sub.active ? 'page' : undefined}` nos botões de `cascadeLinks`.

---

## Verified Claims

- `src/App.tsx` intacto e compatível com as novas props opcionais de `AppShell` e `BscModule` → verificado via leitura de `src/App.tsx:491-510`, `:569-587` e `tsc --noEmit` → **PASS**
- `src/utils/navigation.ts` preserva API existente e implementa `getSequentialCascadeItems(usarBsc)` sem duplicar `"Identidade & Objetivos"` em ambos os modos (`true`/`false`) → verificado via leitura e `src/utils/navigation.test.ts` (9/9) → **PASS**
- `src/modules/AppShell.tsx` unifica grupo `Cascata OKR & BSC` / `Cascata OKR & Estratégia`, trata `collapsed === true`, drawer mobile, busca global e sincronização `bph:bsc-tab` → verificado via leitura de `src/modules/AppShell.tsx:247-445`, `:718-773` → **PASS**
- `src/modules/BscModule.tsx` suporta os 4 tipos de meta no `quickKrModal` usando exclusivamente `BrNumericInput`, envia `currentValue: null` para `metric`, suporta ações vinculadas a `goalId` e `objectiveId`, exibe `!o.perspective` na aba `map`, expõe `Mapa de Cascata OKR` em ambos os modos e chama `onDataChanged?.()` → verificado via leitura de `BscModule.tsx:489-723`, `:1001-1033`, `:1451-1783` e `grep -n 'type="number"' src/modules/BscModule.tsx` (0 ocorrências) → **PASS**
- `OkrCascadeMindMap.tsx` exibe `orphanActions` e `orphanGoals` sem colisões verticais de layout e torna nós clicáveis preservando `e.stopPropagation()` + `nodrag` → verificado via leitura e análise geométrica de `OkrCascadeMindMap.tsx:205-475`, `:634-691` → **PASS** (com ressalva menor no Finding 4)
- `ParentItemDetailModal.tsx` implementa `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, foco inicial, focus trap, `Escape`, backdrop `onMouseDown` e scroll lock → verificado via leitura de `ParentItemDetailModal.tsx:408-472`, `:574-588` → **PASS**
- `ParentItemDetailModal.tsx` fallback via `apiFetch` seguro → **FAIL** (ver Findings 1 e 2)
- `npm run lint`, `npm run build`, `npm test` executam com exit 0 → verificado por execução real na raiz do projeto → **PASS** (`102 pass, 0 fail`)

---

## Challenge Summary (Adversarial Review)

**Overall risk assessment**: **HIGH** (por conta do loop infinito de API em `ParentItemDetailModal.tsx` ao integrar com M3).

### [Critical] Challenge 1 — Consumidor M3 omitindo `objectives` ou `goals` em `ParentItemDetailModal`
- **Assumption challenged**: Assumiu-se que `missingObjectives && (objectives === undefined || fetchedObjectives === null)` pararia após o primeiro fetch.
- **Attack scenario**: `ActionPlansModule` (M3) abre `<ParentItemDetailModal open item={{ type: 'goal', id: 10 }} goals={goals} companyId={1} onClose={...} />` sem passar `objectives` (`undefined`). `needBsc` permanece `true` após `setFetchedObjectives`, entrando em loop infinito de `GET /api/companies/1/bsc`.
- **Blast radius**: Travamento da aba do navegador, rajada contínua de requisições autenticadas ao backend/banco (especialmente grave com pool Postgres/serverless).
- **Mitigation**: Alterar `needBsc` e `needGoals` para exigirem `fetchedObjectives === null` / `fetchedGoals === null`, e ajustar `resolvedObjectives` / `resolvedGoals` para `fetchedObjectives ?? objectives ?? []` e `fetchedGoals ?? goals ?? []`.

### [Medium] Challenge 2 — Reordenação vertical de `orphanActions` com múltiplos objetivos em `OkrCascadeMindMap`
- **Assumption challenged**: Shift vertical `n.position.y > maxChildY` pode mover nó de perspectiva (`x = 40`) sem colisão, mas sua posição `y` deixa de ser o ponto médio exato dos objetivos filhos se houver `orphanActions` apenas no primeiro objetivo.
- **Blast radius**: Cosmético apenas (nenhuma sobreposição de cards, pois coluna `perspective` está em `x = 40` e `objective` em `x = 340`).
- **Mitigation**: Aceitável manter como está (risco baixo).

### [Low] Challenge 3 — Integridade & Segurança
- Nenhuma violação de integridade (zero resultados hardcoded, zero stubs/facades, zero `<input type="number">`, zero modificação de `data/*`, `backups/*`, `server/**`, `src/App.tsx`).

---

## 1. Observation
- `git status --short` / `git diff --name-only`: Working tree contém alterações de M1 + arquivos pré-existentes no repositório e os 6 arquivos de M2 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`). Confirmado via inspeção direta que `src/App.tsx`, `src/types.ts`, `src/utils/okrCascadeEngine.ts`, `src/modules/GoalsModule.tsx`, `src/modules/ActionPlansModule.tsx` e `server/**` não contêm código de M2.
- Comandos executados na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
  - `npm run lint` (`tsc --noEmit`): **exit 0**
  - `npm run build` (`vite build`): **exit 0** (`✓ 2365 modules transformed`)
  - `npm test`: **exit 0** (`102 pass, 0 fail, 0 skipped`, incluindo `9/9` em `src/utils/navigation.test.ts`)
  - `grep -n 'type="number"' src/modules/BscModule.tsx`: sem ocorrências.

## 2. Logic Chain
1. F7 (`navigation.ts`, `navigation.test.ts`, `AppShell.tsx`) e F8 (`BscModule.tsx`, `OkrCascadeMindMap.tsx`) atendem aos requisitos funcionais e de contrato de `SCOPE.md` e compilam/testam sem erros junto a `src/App.tsx`.
2. Em F9 (`ParentItemDetailModal.tsx`), a condição `const needBsc = missingObjectives && (objectives === undefined || fetchedObjectives === null)` combinada com `fetchedObjectives` nas dependências do `useEffect` garante matematicamente que, sempre que `objectives === undefined`, `needBsc` será `true` em toda renderização subsequente ao fetch, gerando loop infinito de `GET /bsc` (e o mesmo para `goals === undefined` com `GET /goals`).
3. Adicionalmente, `resolvedObjectives = objectives ?? fetchedObjectives ?? []` e `resolvedGoals = goals ?? fetchedGoals ?? []` impedem que os arrays retornados pelo fallback sejam utilizados quando o chamador passou um array parcial.
4. Como o fallback via `apiFetch` para consumidores externos (como M3) é requisito explícito de F9, o veredito deve ser `REQUEST_CHANGES` até a correção destes defeitos.

## 3. Caveats
- Os fluxos de UI no navegador (ReactFlow drag/click, focus trap, scrollIntoView, submissão de formulários contra o servidor) foram verificados por inspeção estática e análise de contratos com `server/routes.ts` e `BrNumericInput.tsx`, uma vez que a suíte unitária (`node --test`) não executa DOM/browser (coberto por E2E / M4).

## 4. Conclusion
**Veredito: `REQUEST_CHANGES`**.  
Solicita-se ao worker de M2 corrigir os Findings 1 e 2 (críticos) em `src/components/ParentItemDetailModal.tsx` e, opcionalmente na mesma passagem, os Findings 3, 4 e 5 (menores), reexecutando `npm run lint`, `npm run build` e `npm test` antes da re-revisão.

## 5. Verification Method
Após as correções em `src/components/ParentItemDetailModal.tsx`:
1. Inspecionar `src/components/ParentItemDetailModal.tsx` ao redor das linhas 290-406 confirmando:
   - `needBsc` só é verdadeiro quando `fetchedObjectives === null` (mesmo se `objectives === undefined`).
   - `needGoals` só é verdadeiro quando `fetchedGoals === null` (mesmo se `goals === undefined`).
   - `resolvedObjectives` e `resolvedGoals` utilizam `fetchedObjectives` / `fetchedGoals` quando disponíveis (ex.: `fetchedObjectives ?? objectives ?? []`).
2. Reexecutar na raiz do projeto:
   ```bash
   npm run lint && npm run build && npm test
   ```
   Esperado: exit 0 em todos os comandos, `102+ pass, 0 fail`.
3. Condição de invalidação: qualquer loop no `useEffect` de fallback ou falha em `lint`/`build`/`test`.
