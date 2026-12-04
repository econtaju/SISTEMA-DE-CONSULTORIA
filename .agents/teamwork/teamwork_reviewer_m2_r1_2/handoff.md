# Hard Handoff — Revisão Independente e Adversarial (Reviewer 2) · M2 Iteração 1

**Agente:** `teamwork_reviewer_m2_r1_2`  
**Parent:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Milestone:** M2 — Iteração 1 (Features F7, F8, F9)  
**Veredito:** **`REQUEST_CHANGES`**

---

## Review Summary

**Verdict**: `REQUEST_CHANGES`

Os 6 arquivos de M2 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`) compilaram, passaram no build e nos 102 testes automatizados (`npm run lint`, `npm run build`, `npm test`), sem violações de integridade e preservando compatibilidade com `src/App.tsx` e os schemas Zod de `server/routes.ts`.

Contudo, a análise adversarial identificou **2 falhas Major** (uma colisão de IDs/layout no ReactFlow em `OkrCascadeMindMap.tsx` e uma submissão silenciosa de valores padrão obsoletos quando `BrNumericInput` fica em edição não confirmada em `BscModule.tsx`) além de **2 melhorias Minor**.

---

## 1. Observation

### 1.1 Comandos e Evidências Executadas Diretamente
- `npm run lint` (`tsc --noEmit`): exit code `0`.
- `npm run build` (`vite build`): exit code `0` (`✓ 2365 modules transformed`).
- `npm test`: exit code `0` (`tests 102, pass 102, fail 0, skipped 0`, incluindo `9/9` em `src/utils/navigation.test.ts`).
- `grep -n 'type="number"' src/modules/BscModule.tsx`: `none` (0 ocorrências).
- `git diff --name-only`: lista 16 arquivos alterados acumulados no working tree desde o `HEAD` (`1788911`), combinando entregas prévias de M1 (`package.json`, `server/*`, `src/types.ts`, `src/utils/analyticsEngine.ts`, etc.) e os arquivos de M2 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/modules/BscModule.tsx`, além dos arquivos untracked `src/components/ParentItemDetailModal.tsx` e `src/components/OkrCascadeMindMap.tsx`).

### 1.2 Verificação de Payloads Frontend ↔ Backend
- `POST /api/companies/:companyId/goals` (`src/modules/BscModule.tsx:613-635` vs `server/routes.ts:4172-4314` e `normalizeGoalTypeConfig` em `server/routes.ts:3626-3701`):
  - `increase` e `decrease`: envia `goalType`, `progressSource: 'metric'`, `direction` (`higher_better`/`lower_better`), `initialValue`, `currentValue: null` (protegendo D1 em `server/routes.ts:4248`), `targetValue`, `targetPercent: null`, `targetTaskCount: null`, `targetActionId: null`.
  - `task_indicator`: envia `progressSource: 'activities'`, `indicatorId: null`, `currentValue: 0`, `targetValue: cleanTaskCount ?? 100`, `targetTaskCount: cleanTaskCount`.
  - `target_percent`: envia `targetPercent: clampedPercent` (`1..100`), `targetValue: clampedPercent`, `progressSource: isMetricMode ? 'metric' : 'activities'`; quando há indicador, `server/routes.ts:4232-4233` aceita `allowMetricTargetPercent`.
- `POST /api/companies/:companyId/action-plans` (`src/modules/BscModule.tsx:656-671` vs `server/routes.ts:4797-4899`):
  - Envia `title`, `what`, `goalId`, `objectiveId`, `who`, `responsibleId`, `startDate`, `dueDate`, `whenDate`, `priority`, `status: 'todo'`, compatível com `actionSchema`.
- `POST /api/companies/:companyId/bsc/objectives` e `PUT /api/companies/:companyId/bsc/objectives/:id` (`src/modules/BscModule.tsx:392-424` vs `server/routes.ts:3703-3991`):
  - Envia `name`, `description`, `perspective`, `department`, `justification`, `ownerName`, `responsibleId`, `startDate`, `dueDate`, `priority`, `status`, `weight`, `initiatives`, `linkedIndicatorIds`, compatível com `objectiveSchema`.

---

## 2. Findings (Quality Review & Adversarial Challenge)

### [Major] Finding 1 — Colisão de `node.id` no ReactFlow e deslocamento fantasma em `OkrCascadeMindMap.tsx` para ações com `objectiveId` e `goalId` divergentes
- **Where**: `src/components/OkrCascadeMindMap.tsx:235-307` e `src/components/OkrCascadeMindMap.tsx:351-381`
- **What & Attack Scenario**:
  1. Em `ActionPlansModule.tsx:332-334` (ainda pré-M3) e `POST /api/companies/:companyId/action-plans` (`server/routes.ts:4850-4851`), é permitido criar ou editar uma tarefa com `objectiveId = 1` e `goalId = 10` onde a Meta `10` está sem objetivo (`objectiveId = null`, ou seja, uma meta órfã) ou vinculada a outro objetivo (`objectiveId = 2`).
  2. No Passo 1 (`OkrCascadeMindMap.tsx:235-240`), `orphanActions` verifica `a.objectiveId === obj.id && (!a.goalId || !objGoals.some((g) => g.id === a.goalId))`.
  3. **Cenário A (Meta `10` com `objectiveId = null`)**: O Passo 1 adiciona `{ id: 'act-50', ... }` na coluna `x = 690` sob `obj-1` (`line 279`). Em seguida, o Passo 2 (`lines 351-372`, `Metas independentes (sem objetivo)`) **não verifica** `!postNodes.some((n) => n.id === actNodeId)` e adiciona **um segundo nó** `{ id: 'act-50', ... }` em `x = 1040` sob `kr-10`, produzindo **IDs duplicados no array `nodes` do ReactFlow** (colisão de chaves React e falha de renderização/seleção no grafo).
  4. **Cenário B (Meta `10` com `objectiveId = 2`)**: `buildOkrCascadeFlowGraph` já inseriu `act-50` sob `obj-2`, porém o Passo 1 ainda inclui a tarefa em `orphanActions` de `obj-1`, desloca todos os nós abaixo de `obj-1` em `112px` (`lines 252-271`), pula a inserção do nó em `line 278` (`if (!postNodes.some(...))`) e adiciona a aresta cruzada `e-obj-1-act-50` (`line 299`), deixando um vão vertical vazio de `112px` sob `obj-1`.
- **Why**: O predicado de `orphanActions` em `OkrCascadeMindMap.tsx:238` foi copiado de `okrCascadeEngine.ts:259` (onde faz sentido apenas no cálculo por objetivo), mas no grafo único do ReactFlow cada `act-${id}` só pode existir uma única vez.
- **Suggestion**:
  - Considerar como ação direta no grafo apenas ações cujo `goalId` seja nulo ou não exista em `goals` (ex.: `const allGoalIds = new Set(goals.map((g) => g.id)); ... (!a.goalId || !allGoalIds.has(a.goalId))`), ou só computar deslocamento/aresta para ações ainda não presentes em `postNodes`.
  - No Passo 2 (`line 356`), também proteger com `if (!postNodes.some((n) => n.id === actNodeId))` antes de `postNodes.push(...)` (e apenas avançar `cursorY` / criar aresta de forma coerente).

### [Major] Finding 2 — Submissão silenciosa de valores padrão obsoletos quando `BrNumericInput` permanece em edição não confirmada no `quickKrModal`
- **Where**: `src/modules/BscModule.tsx:498-501`, `:535-588`, `:1592-1645` (em conjunto com `src/components/ui/BrNumericInput.tsx:86-102`)
- **What & Attack Scenario**:
  1. Ao abrir `quickKrModal` (`BscModule.tsx:489-507`), `initialValue` inicia em `0`, `targetPercent` inicia em `80` e `targetTaskCount` inicia em `null` (apenas `targetValue` inicia em `null`).
  2. Pelo contrato do `BrNumericInput` (`BrNumericInput.tsx:86-102`), clicar fora sem pressionar `Enter` ou o botão `✓` **não** confirma o rascunho digitado (`isDirty === true` apenas ativa o aviso âmbar).
  3. Se o usuário editar `"Porcentagem alvo (X%)"` (ex.: digitar `50`), `"Valor inicial (linha de base)"` (ex.: digitar `100`) ou `"Quantidade alvo de tarefas"` (ex.: digitar `4`) e clicar diretamente em `"Salvar Key Result"` sem confirmar no `BrNumericInput`, `handleSaveQuickKr` (`BscModule.tsx:535-643`) **não detecta** o campo em edição e envia `POST /api/companies/:companyId/goals` com o valor antigo (`80`, `0` ou `null`), exibindo sucesso ao usuário enquanto salvou o número errado (ou exibindo falso erro `"valor alvo deve ser menor que o valor inicial"` no tipo `decrease` porque `initialValue` ficou em `0`).
- **Why**: Diferente de `targetValue` (que inicia `null` e é validado em `BscModule.tsx:551-555`), os campos com valor default não-nulo (`initialValue: 0`, `targetPercent: 80`) ou opcional (`targetTaskCount: null`) permitem submissão silenciosa com rascunho aberto não confirmado.
- **Suggestion**: Em `handleSaveQuickKr` (ou via verificação do formulário `#quick-kr-form` antes do envio: `const formEl = e.currentTarget; if (formEl.querySelector('input[inputmode="decimal"]')) { notify('Confirme (Enter ou ✓) ou cancele os campos numéricos em edição antes de salvar.', 'error'); return; }`), bloquear o `POST` enquanto houver qualquer `BrNumericInput` aberto dentro do formulário.

### [Minor] Finding 3 — `ParentItemDetailModal.tsx` executa fallback fetch mas ignora `fetchedGoals` / `fetchedObjectives` quando prop parcial não-`undefined` é passada
- **Where**: `src/components/ParentItemDetailModal.tsx:293-297` e `:307-325`
- **What**: Nas linhas `307-316`, se `goals` (ou `objectives`) for passado como array que não contém `activeItem.id`, `missingGoals` dispara o fetch e popula `fetchedGoals`. Porém, `resolvedGoals = goals ?? fetchedGoals ?? []` (`line 294`) usa `??` sobre `goals`, descartando `fetchedGoals` porque `goals !== undefined`. Em M2 `BscModule` passa as listas completas, mas em M3 (caso um módulo passe lista filtrada) o item continuaria exibindo `"Item não encontrado ou arquivado"`.
- **Suggestion**: Priorizar a lista que contém o item ou mesclar `fetchedGoals` quando `!goals?.some(...)` (ou fazer lookup unificado `fetchedGoals ?? goals ?? []` quando `missingGoals` disparou fetch).

### [Minor] Finding 4 — `focusObjectiveInView` em `BscModule.tsx` não sincroniza o destaque da subaba na sidebar do `AppShell`
- **Where**: `src/modules/BscModule.tsx:310-326` e `:692-696`
- **What**: Quando o usuário está na aba `'cascade'` (`Mapa de Cascata OKR`) e clica em `"Ir para aba de Objetivos"` no `ParentItemDetailModal`, `focusObjectiveInView` muda `activeTab` internamente para `'map'` ou `'planning'`, mas não dispara `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: nextTab }))` (diferente de `handleTabSwitch` em `line 689`). Como resultado, a sidebar em `AppShell.tsx:302-308` continua destacando `"Mapa de Cascata OKR"`.
- **Suggestion**: Disparar `bph:bsc-tab` (e limpar `bph_bsc_tab`) dentro de `focusObjectiveInView` quando ocorrer transição de aba.

---

## Verified Claims

- `src/utils/navigation.ts` e `src/utils/navigation.test.ts` sem duplicidade de `Identidade & Objetivos` e com 9/9 testes passando → verificado via leitura e `npm test` → **PASS**
- `src/modules/AppShell.tsx` mantém compatibilidade com `src/App.tsx` (props opcionais) e sincroniza `bph_bsc_tab` + `bph:bsc-tab` sem loop em `useEffect` → verificado via leitura (`lines 247-277`, `284-340`) e `tsc --noEmit` → **PASS**
- `src/components/ParentItemDetailModal.tsx` implementa `aria-labelledby={headingId}`, focus trap com fallback para `dialogRef.current.focus()` quando sem focáveis, restauração de foco, `Escape`, backdrop `onMouseDown`, lock de `document.body.style.overflow` com cleanup, pilha `historyStack` (`← Voltar`) para Objetivo pai ↔ KR, e fechamento automático em `"Ir para aba de..."` → verificado via leitura (`lines 233-245`, `277-279`, `409-472`, `529-537`, `581-688`, `862-914`) → **PASS**
- Ausência de `<input type="number">` em `src/modules/BscModule.tsx` → verificado via `grep -n 'type="number"' src/modules/BscModule.tsx` → **PASS**
- `BscModule.tsx` exibe `"Objetivos sem perspectiva definida"` na aba `map` (`lines 1001-1032`), suporta `focusObjectiveId` com `data-objective-id` (`lines 310-344`, `737`, `1146`), dispara `onDataChanged?.()` após mutações (`lines 427`, `438`, `639`, `679`) e expõe acesso à subaba `cascade` em `strategy` e `bsc` (`lines 713-722`) → **PASS**
- `npm run lint`, `npm run build`, `npm test` (102/102) passam sem erros → verificado via execução direta → **PASS**

---

## 3. Logic Chain

1. Os contratos de navegação (`navigation.ts`, `AppShell.tsx`), acessibilidade do modal (`ParentItemDetailModal.tsx`), payloads HTTP (`BscModule.tsx` ↔ `server/routes.ts`) e verificação de build/tipos/testes atendem aos critérios de F7, F8 e F9, sem regressões nos dados ou na autenticação.
2. Entretanto, o pós-processamento do grafo em `OkrCascadeMindMap.tsx:235-381` permite colisão de `node.id` (`act-${act.id}`) e deslocamento vertical espúrio quando uma ação possui `objectiveId` e `goalId` apontando para uma meta órfã ou de outro objetivo (combinação atualmente possível via `ActionPlansModule` e API).
3. Além disso, o formulário `quickKrModal` em `BscModule.tsx:535-643` não impede submissão quando um `BrNumericInput` com valor inicial não-nulo (`initialValue`, `targetPercent`) ou opcional (`targetTaskCount`) está com rascunho aberto não confirmado, causando persistência silenciosa do valor anterior.
4. Como ambos os defeitos afetam diretamente os dois critérios centrais desta revisão (consistência do `OkrCascadeMindMap` e confirmação do `BrNumericInput` antes do `POST`), o veredito é **`REQUEST_CHANGES`**.

---

## 4. Caveats

- Não há `jsdom` nem suíte Playwright executada nesta etapa de M2 (a trilha E2E / M4 cobrirá execução interativa no navegador); portanto, o comportamento visual de portal, scroll, focus trap e canvas ReactFlow foi verificado por inspeção estática do código e tipagem/build.
- `git diff --name-only` inclui alterações prévias de M1 no working tree porque M1 não foi commitado no `HEAD` atual.

---

## 5. Conclusion

**Veredito: `REQUEST_CHANGES`**.  
Solicita-se ao worker de M2 corrigir:
1. **Finding 1 (Major)** em `src/components/OkrCascadeMindMap.tsx`: impedir duplicação de `act-${act.id}` entre Passo 1 (`orphanActions`) e Passo 2 (`orphanGoals`) e evitar deslocamento/aresta cruzada quando `a.goalId` pertence a outra meta ativa presente em `goals`.
2. **Finding 2 (Major)** em `src/modules/BscModule.tsx`: impedir envio de `#quick-kr-form` enquanto houver `BrNumericInput` em modo de edição aberto/não confirmado (`input[inputmode="decimal"]`), evitando gravação silenciosa de `initialValue`/`targetPercent`/`targetTaskCount` obsoletos.
3. **(Opcional/Recomendado)** Endereçar Findings 3 e 4 (`ParentItemDetailModal.tsx:293-295` e `BscModule.tsx:310-326`).

---

## 6. Verification Method

Após as correções do worker em M2, verificar na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. Inspecionar `src/components/OkrCascadeMindMap.tsx` confirmando unicidade garantida de `node.id` em `postNodes` mesmo quando `actions` possuir item com `objectiveId` e `goalId` apontando para meta órfã ou de outro objetivo.
2. Inspecionar `src/modules/BscModule.tsx` confirmando bloqueio explícito em `handleSaveQuickKr` caso exista `BrNumericInput` ainda em edição (não confirmado com Enter/✓).
3. Executar:
   ```bash
   npm run lint
   npm run build
   npm test
   ```
   Esperado: exit code `0` em todos, `102+ pass, 0 fail`.
4. Condição de invalidação: falha em qualquer comando acima, IDs duplicados gerados por `OkrCascadeMindMap`, ou submissão silenciosa de rascunho não confirmado em `BrNumericInput`.
