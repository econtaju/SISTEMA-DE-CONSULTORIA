# Handoff Report — Iteration 2 Explorer 1 (`teamwork_explorer_e2e_r2_1`)

- **Handoff Type**: Hard
- **Date**: 2026-12-04T01:23:00Z
- **Scope**: Line-by-line remediation blueprint for Iteration 1 Reviewer 1 & Challenger 1 findings in `tests/e2e/tier1-feature-coverage.test.ts` (aligned with `src/` and `server/` contracts)

**Executive Summary**: Every one of the 7 targeted test cases in `tests/e2e/tier1-feature-coverage.test.ts` has verified selector, masking, or UI-coverage defects rooted in exact `src/`/`server/` behaviors (SVG `<Plus />` icon buttons lacking literal `+` in accessible names, `page.reload()` clearing in-memory auth tokens, `PUT /indicators/:id` masked by `api.updateGoal`, and `POST /bsc/objectives` `createGoal` needing an `indicatorId` + entry for non-zero creation cascade). Below is the exact, drop-in remediation blueprint for the Test Writer.

---

## 1. Observation

Direct inspection of `tests/e2e/**`, `src/**`, and `server/**` verified the following exact facts:

1. **`T1-A2-01` (`tests/e2e/tier1-feature-coverage.test.ts:280-313`, `src/modules/AppShell.tsx:254-376`, `src/utils/navigation.ts:42-96`, `tests/e2e/helpers/browser.ts:10-55`)**:
   - `T1-A2-01` currently creates only `usarBsc = true` (`line 281`), checks `identityButtons === 1` (`lines 288-295`), and clicks each module separately (`lines 297-307`) without verifying DOM index order (`Identidade & Objetivos` → `Metas` → `Planos de ação`) or `usarBsc = false` sidebar uniqueness (`count === 1` for `Identidade & Objetivos`, `count === 0` for `Mapa BSC`, and sequential order).
   - `AppShell.tsx:254` omits `'strategy'` from `cascadeKeys`, causing 2 `Identidade & Objetivos` buttons when `usarBsc = true`; `AppShell.tsx:529` renders only one `<nav aria-label="Menu principal">` on desktop (`1440x900`) when `mobileMenuOpen === false`.
   - `PageLike` (`tests/e2e/helpers/browser.ts:37-55`) does not expose `evaluate()`; `LocatorLike` (`lines 10-35`) exposes `.locator('button')`, `.count()`, `.nth(i).innerText()`.

2. **`T1-A2-02` (`tests/e2e/tier1-feature-coverage.test.ts:315-357`, `src/modules/BscModule.tsx:526-595, 728-763, 1021-1063`, `src/components/ui/SearchableSelect.tsx:204-215`)**:
   - `tier1:330-332` queries `page.getByRole('button', { name: /\+\s*(Novo Key Result|Criar Meta|KR)/i }).first()`.
   - In `BscModule.tsx:591` (`map` tab), the button is `<Plus className="w-3 h-3" /> Novo Key Result` — `<Plus />` is an SVG icon, so its accessible name is `"Novo Key Result"` (NO literal `+`). Only `BscModule.tsx:753` (`planning` tab `/estrategia`) has literal `+ KR`, which `T1-A2-02` hits today solely because pre-M2 `AppShell.tsx` has the duplicate `Identidade & Objetivos` link. Once M2 implements F7, `T1-A2-02` will time out.
   - `tier1:340-343` uses `const typeCombo = dialog.locator('[role="combobox"]').first(); if ((await typeCombo.count()) > 0) ...` — unlabelled `.first()` collides with `ResponsibleSelect` (also `role="combobox"` via `SearchableSelect.tsx:210`) and silently skips if absent. `SearchableSelect.tsx:214` sets `aria-label={ariaLabel || label || placeholder}`.
   - `tier1:348-352` asserts only `created.objectiveId === objRes.data.id`, omitting `goalType` (`'target_percent'`), `progressSource` (`'activities'`), and UI visibility under `'Expandir Receita Recorrente'` and on `/metas`.

3. **`T1-A2-03` (`tests/e2e/tier1-feature-coverage.test.ts:359-403`, `src/modules/GoalsModule.tsx:803-820`)**:
   - `tier1:382-385` queries `page.getByRole('button', { name: /\+\s*(Nova atividade|Criar Tarefa)/i }).first()`.
   - `GoalsModule.tsx:818` renders `<Plus className="w-3 h-3" /> Nova atividade` — accessible name `"Nova atividade"` (NO literal `+`). Confirmed failing in Runner 1 at `tier1:385:24` (`Timeout 8000ms exceeded`).
   - Using `.first()` on the page is also unscoped if multiple KR cards are present.

4. **`T1-A2-06` (`tests/e2e/tier1-feature-coverage.test.ts:514-572`, `src/components/OkrCascadeMindMap.tsx:377-393`)**:
   - `tier1:544-551` creates `KR Orfao Mapa` (`objectiveId: null`), and `tier1:534-538` creates `Acao Mapa Ligada`, yet `lines 563-567` never wait for or assert `KR Orfao Mapa` (or `Acao Mapa Ligada`) on `/bsc` Cascade Map.

5. **`T1-A3-02..05` (`tests/e2e/tier1-feature-coverage.test.ts:639-846`, `src/modules/GoalsModule.tsx:846-853, 1300-1483`, `tests/e2e/tier1-feature-coverage.test.ts:1022-1033`)**:
   - `T1-A3-02` (`decrease`, `lines 639-678`) and `T1-A3-03` (`task_indicator` `targetActionId`, `lines 680-743`) create and update Goals strictly via `api.createGoal`/`api.updateGoal`; `T1-A3-04` (`targetTaskCount`, `lines 745-795`) and `T1-A3-05` (`target_percent`, `lines 797-846`) do not open a browser at all. Zero tests in the suite edit an existing Goal via `/metas` UI.
   - `T1-A3-03:723` reads `assert.equal(found.linkedActionsSummary?.progressPercent ?? found.currentValue, 50);`, which masks `linkedActionsSummary.progressPercent === undefined` via `?? found.currentValue`.
   - `GoalsModule.tsx:849` renders the Edit Goal button with `aria-label={\`Editar meta ${g.name}\`}`, opening `<Modal title="Editar meta (histórico preservado)">` (`line 1303`) with `<form id="goal-form">` (`line 1324`), `Motivo da revisão` (`lines 1467-1480`), and `Salvar meta` (`line 1319`). Note: the Goal modal does NOT have a `currentValue` input (`lines 1422-1451` only expose `initialValue`, `targetValue`, or `rangeMin`/`rangeMax`).
   - Auth tokens are stored in memory (`T1-A4-04:1022-1027`): after `await page.reload({ waitUntil: 'domcontentloaded' })`, tests MUST re-authenticate via `await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password)`, `await selectCompanyInTopbar(page, company.tradeName)`, and `await navigateSidebar(page, /Metas|Key Results/i)`.

6. **`T1-A4-05` (`tests/e2e/tier1-feature-coverage.test.ts:1048-1090`, `server/routes.ts:1433-1484`)**:
   - `tier1:1086-1087`:
     ```ts
     await api.updateIndicator(company.id, ind.id, { targetValue: 160 });
     await api.updateGoal(company.id, kr.id, { targetValue: 160 });
     ```
   - `server/routes.ts:1433-1484` already updates linked active metric goals (`UPDATE goals SET target_value = ?, status = ? ...`, inserts `goal_history`, calls `syncCompanyGoalsFromEntries` and `recomputeOkrCascadeForCompany`). Calling `api.updateGoal` at line 1087 completely masks any regression in `PUT /indicators/:id`.

7. **`T1-A4-06` (`tests/e2e/tier1-feature-coverage.test.ts:1092-1131`, `server/routes.ts:3722-3914, 3993-4006`, `server/okrCascadeService.ts:29-182`)**:
   - `tier1:1095-1107` creates `obj1` with `createGoal: { initialValue: 0, targetValue: 100 }` (`progressPercent = 0`) and `createActionTitle: 'Acao Inline'` (`todo`, `0%`), and never asserts `obj1.progressPercent` or `obj1.status`. `obj2` (`lines 1109-1114`) has zero goals or actions before `deleteObjective`.
   - `server/routes.ts:3722-3739` (`objectiveSchema.createGoal`) does NOT accept `currentValue` (always sets `initialCurrent = cg.initialValue` at `line 3807`), EXCEPT when `cg.indicatorId` is provided (`lines 3846-3852`), where `recomputeGoalSummary(createdGoalId, companyId)` syncs `current_value` from existing monthly `entries`, and `line 3901` runs `recomputeOkrCascadeForCompany(companyId)`.

---

## 2. Logic Chain

1. **Why literal `\+\s*` breaks on compliant M2 & M3 (`T1-A2-02`, `T1-A2-03`)**:
   - From Observations 2 and 3, `<Plus />` renders an `<svg>` element rather than text `+`, so Playwright's accessible-name calculation returns `"Novo Key Result"` (`BscModule.tsx:591`) and `"Nova atividade"` (`GoalsModule.tsx:818`). Removing `\+\s*` and scoping via `.filter({ hasText: ... }).filter({ has: ... }).last()` targets the exact parent card/row reliably across both pre-M2 and post-M2/M3 UIs.
2. **Why `T1-A2-01` needs DOM index + `usarBsc=false` verification**:
   - From Observation 1, checking only `count === 1` for `usarBsc=true` leaves sidebar order inversion and `usarBsc=false` duplicates untested. Reading `nav.locator('button').nth(i).innerText()` sequentially via `LocatorLike` verifies `idxObj >= 0`, `idxGoals > idxObj`, and `idxActions > idxGoals` for both `usarBsc=true` and `usarBsc=false` without needing `page.evaluate()`.
3. **Why `T1-A2-02` needs labelled combobox + API/UI assertions**:
   - From Observation 2, `SearchableSelect.tsx:214` guarantees accessible `aria-label` on `[role="combobox"]`. Selecting via `dialog.getByRole('combobox', { name: /Tipo de meta|Cálculo de progresso|Fonte de cálculo/i }).first()` prevents `ResponsibleSelect` collision and catches missing selector regressions, while asserting `goalType === 'target_percent'`, `progressSource === 'activities'`, and UI visibility on Objectives + `/metas` verifies F8 end-to-end.
4. **Why `T1-A3-02..05` can cleanly test UI creation, UI edition, and reload persistence (`AC1`)**:
   - From Observation 5, `GoalsModule.tsx` already provides the `Nova meta` modal, `Editar meta <name>` button (`aria-label`), and `Salvar meta` submit flow. Designing `T1-A3-02` (UI create + UI edit `targetValue` `decrease` + reload), `T1-A3-03` (UI create `task_indicator` + UI edit `targetActionId` + reload + remove `?? found.currentValue`), `T1-A3-04` (UI create `task_indicator` `targetTaskCount` + reload), and `T1-A3-05` (UI create + UI edit `targetPercent` + reload) gives full `AC1` UI creation + edition + reload coverage for all 4 goal types while respecting `GoalsModule`'s modal fields (leaving `currentValue` updates to API/entries or Drawer) and in-memory auth reload protocol (`T1-A4-04`).
5. **Why `T1-A4-05` and `T1-A4-06` currently mask regressions**:
   - From Observation 6, removing `api.updateGoal` in `T1-A4-05` forces `PUT /indicators/:id` to prove both `kr.targetValue === 160` and `O1.progressPercent === 50`.
   - From Observation 7, pre-seeding an indicator entry (`60`) and passing `indicatorId` inside `POST /bsc/objectives` `createGoal` (with `status: 'nao_iniciado'`) proves `POST /bsc/objectives` recomputes `obj1.progressPercent === 60` and `obj1.status === 'em_andamento'` directly; creating `obj2` with `activities` goal + action marked `done` (`100%`) before `DELETE /bsc/objectives/:id` proves deletion of a non-zero objective + `POST /okr-cascade/recompute` preserves `obj1` at `60%` and excludes `obj2` cleanly (D3).

---

### Exact Line-by-Line Remediation Blueprint (`tests/e2e/tier1-feature-coverage.test.ts`)

### 1. `T1-A2-01` (`lines 280-313`)
- **Problem**: Only tests `usarBsc=true`, does not check sequential sidebar DOM order, does not test `usarBsc=false`.
- **Fix Strategy**:
  1. Create both `companyBsc = await createTestCompany(true, 'Empresa Sidebar BSC')` and `companySimple = await createTestCompany(false, 'Empresa Sidebar Simples')`.
  2. Add a local helper `assertSequentialSidebar(page, expectBscMap: boolean)`:
     ```ts
     const nav = page.locator('nav[aria-label="Menu principal"]');
     await nav.waitFor({ state: 'visible' });
     const identityCount = await nav.getByRole('button', { name: /Identidade & Objetivos/i }).count();
     assert.equal(identityCount, 1, `Expected exactly 1 "Identidade & Objetivos" (usarBsc=${expectBscMap}), found ${identityCount}`);

     const bscCount = await nav.getByRole('button', { name: /Mapa BSC|Mapa de Cascata OKR/i }).count();
     if (expectBscMap) {
       assert.ok(bscCount > 0, 'Expected BSC map button when usarBsc=true');
     } else {
       assert.equal(bscCount, 0, 'Expected BSC map button hidden when usarBsc=false');
     }

     const buttons = nav.locator('button');
     const btnCount = await buttons.count();
     const labels: string[] = [];
     for (let i = 0; i < btnCount; i++) {
       labels.push((await buttons.nth(i).innerText()).trim());
     }
     const idxObj = labels.findIndex((t) => /Identidade & Objetivos/i.test(t));
     const idxGoals = labels.findIndex((t) => /\b(Metas|Key Results)\b/i.test(t));
     const idxActions = labels.findIndex((t) => /Planos de ação|Atividades \(5W2H\)/i.test(t));
     assert.ok(idxObj >= 0, `Missing Identidade & Objetivos in sidebar: ${labels.join(' | ')}`);
     assert.ok(idxGoals > idxObj, `Expected Metas (${idxGoals}) after Identidade & Objetivos (${idxObj})`);
     assert.ok(idxActions > idxGoals, `Expected Planos de ação (${idxActions}) after Metas (${idxGoals})`);
     ```
  3. Run `assertSequentialSidebar(page, true)` + sequential `navigateSidebar` clicks & URL assertions (`/\/(estrategia|bsc)/`, `/\/metas/`, `/\/planos-de-acao/`, `/\/bsc/`).
  4. Switch via `await selectCompanyInTopbar(page, companySimple.tradeName)`, run `assertSequentialSidebar(page, false)` + sequential `navigateSidebar` clicks (`/\/estrategia/`, `/\/metas/`, `/\/planos-de-acao/`).

### 2. `T1-A2-02` (`lines 315-357`)
- **Problem**: Literal `\+\s*` fails on `<Plus /> Novo Key Result` (`BscModule.tsx:591`); `.first()` unscoped to Objective; unlabelled conditional `dialog.locator('[role="combobox"]').first()` skips/collides; omits `goalType`/`progressSource` and UI assertions.
- **Fix Strategy**:
  1. Replace lines 329-346:
     ```ts
     const objCard = page
       .locator('div, tr')
       .filter({ hasText: 'Expandir Receita Recorrente' })
       .filter({
         has: page.getByRole('button', { name: /Novo Key Result|Criar Meta|Criar Key Result|\bKR\b/i }),
       })
       .last();
     await objCard.waitFor({ state: 'visible' });
     await objCard
       .getByRole('button', { name: /Novo Key Result|Criar Meta|Criar Key Result|\bKR\b/i })
       .first()
       .click();

     const dialog = page.locator('[role="dialog"]').last();
     await dialog.waitFor({ state: 'visible' });
     await dialog.locator('input[type="text"]').first().fill('KR Implantação CRM');

     const typeCombo = dialog
       .getByRole('combobox', { name: /Tipo de meta|Cálculo de progresso|Fonte de cálculo/i })
       .first();
     await typeCombo.waitFor({ state: 'visible' });
     await searchableSelect(
       page,
       typeCombo,
       /porcentagem específica|Alcançar porcentagem|porcentagem|Automático pela conclusão/i
     );

     // Fill targetPercent = 100 if contextual input appears in M2 Quick KR modal
     const pctLabel = dialog.locator('label', { hasText: /Porcentagem|Percentual|Objetivo \(%\)/i }).first();
     if ((await pctLabel.count()) > 0) {
       const pctContainer = pctLabel.locator('..');
       const rawInput = pctContainer.locator('input').first();
       if ((await rawInput.count()) > 0 && (await rawInput.isVisible())) {
         await rawInput.fill('100');
       } else {
         await fillBrNumericInput(page, pctContainer, '100');
       }
     }

     await dialog.getByRole('button', { name: /Salvar Key Result|Salvar meta/i }).click();
     await dialog.waitFor({ state: 'hidden' });
     ```
  2. Verify UI rendering under `'Expandir Receita Recorrente'` right after save:
     ```ts
     await objCard.getByText('KR Implantação CRM').first().waitFor({ state: 'visible' });
     ```
  3. Strengthen API assertions (lines 348-352):
     ```ts
     assert.equal(created.objectiveId, objRes.data.id);
     assert.equal(created.progressSource, 'activities');
     assert.equal(created.goalType, 'target_percent');
     ```
  4. Navigate to `/metas` and verify parent Objective display on the KR card:
     ```ts
     await navigateSidebar(page, /Metas|Key Results/i);
     const krCard = page
       .locator('div')
       .filter({ hasText: 'KR Implantação CRM' })
       .filter({ hasText: 'Expandir Receita Recorrente' })
       .last();
     await krCard.waitFor({ state: 'visible' });
     ```

### 3. `T1-A2-03` (`lines 381-399`)
- **Problem**: Literal `\+\s*` fails on `<Plus /> Nova atividade` (`GoalsModule.tsx:818`); `.first()` unscoped.
- **Fix Strategy**:
  1. Replace lines 381-385:
     ```ts
     const krCard = page
       .locator('div')
       .filter({ hasText: 'KR Funil Vendas' })
       .filter({ has: page.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }) })
       .last();
     await krCard.waitFor({ state: 'visible' });
     await krCard.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }).first().click();
     ```
  2. After `await dialog.waitFor({ state: 'hidden' })` and API checks (`task.goalId === goal.id`, `task.objectiveId === obj.id`), verify `krCard` reflects the linked task count (`0/1` or `'Configurar funil CRM'`) and navigate to `/planos-de-acao` to assert `'Configurar funil CRM'` is visible.

### 4. `T1-A2-06` (`lines 563-568`)
- **Problem**: `KR Orfao Mapa` (`objectiveId: null`, line 544) and `Acao Mapa Ligada` (line 534) are created but never asserted on `/bsc` Cascade Map.
- **Fix Strategy**:
  - After line 566 (`await page.getByText('Acao Direta Sem KR').first().waitFor({ state: 'visible' });`), add:
    ```ts
    await page.getByText('Acao Mapa Ligada').first().waitFor({ state: 'visible' });
    await page.getByText('KR Orfao Mapa').first().waitFor({ state: 'visible' });
    ```

### 5. `T1-A3-02..05` (`lines 639-846`) — UI Creation/Edition + Reload Persistence + Line 723 Fix
- **Shared helper pattern** (local to `tier1-feature-coverage.test.ts`):
  - `fillDialogNumeric(page, dialog, labelRegex, value)`: checks for visible `<input>` under `label` (`..`) first, else delegates to `fillBrNumericInput(page, label.locator('..'), value)`. Handles both `BrNumericInput` and standard numeric inputs cleanly.
  - `reloadAndReenterMetas(page, companyName)`:
    ```ts
    await page.reload({ waitUntil: 'domcontentloaded' });
    await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
    await selectCompanyInTopbar(page, companyName);
    await navigateSidebar(page, /Metas|Key Results/i);
    ```
- **Per-test remediation**:
  1. **`T1-A3-02` (`decrease`, `lines 639-678`)**:
     - Create `obj` (`'Obj Custos'`) via API.
     - Open `/metas` UI → click `Nova meta|Cadastrar primeira meta` → fill `'Meta Reduzir Churn'` → select `Tipo de meta` `/Diminuir|Redução/i` → select `Objetivo estratégico` `/Obj Custos/i` → fill `Valor inicial` `'20'` → fill `Valor desejado` `'10'` → `Salvar meta` → wait dialog hidden.
     - Verify API `created.goalType === 'decrease'`, `created.direction === 'lower_better'`, `created.progressSource === 'metric'`.
     - Update `currentValue: 14` via `api.updateGoal` → assert `bsc` `progressPercent === 60`; update `currentValue: 10` → assert `status === 'atingida'`, `progressPercent === 100`.
     - **UI Edition**: Click `page.getByRole('button', { name: /Editar meta Meta Reduzir Churn/i }).first()`, update `Valor desejado` from `'10'` to `'8'`, fill `Motivo da revisão` (`'Ajuste meta churn'`), click `Salvar meta`, wait hidden.
     - **Reload Persistence**: `await reloadAndReenterMetas(page, company.tradeName)` → assert `'Meta Reduzir Churn'` visible, `GET /goals` has `goalType === 'decrease'` & `targetValue === 8`, `GET /bsc` has `progressPercent === 83`.
  2. **`T1-A3-03` (`task_indicator` `targetActionId`, `lines 680-743`)**:
     - Create `obj` (`'Obj GoLive'`) via API.
     - Open `/metas` UI → create `'KR GoLive Especifico'` via `Nova meta` modal selecting `Tipo de meta` `/indicador de tarefa|tarefa específico/i` and `Objetivo estratégico` `/Obj GoLive/i` → `Salvar meta`.
     - Verify `kr.goalType === 'task_indicator'`, `kr.progressSource === 'activities'`.
     - Create `a1` (`'Pre-requisito 1'`, `done`, `100%`) and `a2` (`'Marco Go-Live'`, `in_progress`, `50%`) via API.
     - **UI Edition**: `await reloadAndReenterMetas(page, company.tradeName)` (so `/metas` loads `a1` & `a2`) → click `page.getByRole('button', { name: /Editar meta KR GoLive Especifico/i }).first()` → in Edit dialog, locate `dialog.getByRole('combobox', { name: /Tarefa alvo|Tarefa específica|Indicador de tarefa|Atividade alvo/i }).first()` and select `'Marco Go-Live'` → `Salvar meta` → wait hidden.
     - **Reload Persistence**: `await reloadAndReenterMetas(page, company.tradeName)` → assert `'KR GoLive Especifico'` visible.
     - **Fix Line 723**: Replace `assert.equal(found.linkedActionsSummary?.progressPercent ?? found.currentValue, 50);` with **`assert.equal(found.linkedActionsSummary?.progressPercent, 50);`** (remove `?? found.currentValue` fallback mask), and assert `found.goalType === 'task_indicator'`, `found.targetActionId === a2.id`, `found.currentValue === 50`, `found.currentValue !== 75`.
     - Update `a2` to `done` (`100%`) → assert `found.currentValue === 100`, `found.linkedActionsSummary?.progressPercent === 100`, `found.status === 'atingida'`.
  3. **`T1-A3-04` (`task_indicator` `targetTaskCount`, `lines 745-795`)**:
     - Create `obj` (`'Obj Entregas'`) via API.
     - Open `/metas` UI → click `Nova meta` → fill `'KR 4 Entregas'` → select `Tipo de meta` `/indicador de tarefa|tarefa específico/i` → select `Objetivo estratégico` `/Obj Entregas/i` → fill `targetTaskCount` field (label matching `/Quantidade.*tarefa|Número.*tarefa|Qtd.*tarefa|Tarefas alvo|Meta de tarefas/i`) with `'4'` → `Salvar meta`.
     - Verify API `kr.goalType === 'task_indicator'`, `kr.targetTaskCount === 4`.
     - Create `a1` (`done`, `100%`), `a2` (`in_progress`, `50%`) → assert `currentValue === 38`, `linkedActionsSummary?.progressPercent === 38`, `status === 'atencao'`.
     - Complete `a2`, add `a3` & `a4` (`done`) → assert `currentValue === 100`, `status === 'atingida'`.
     - **Reload Persistence**: `await reloadAndReenterMetas(page, company.tradeName)` → assert `'KR 4 Entregas'` and `'100%'` visible in `/metas`, and API still returns `targetTaskCount === 4`, `currentValue === 100`.
  4. **`T1-A3-05` (`target_percent`, `lines 797-846`)**:
     - Create `obj` (`'Obj 80%'`) via API.
     - Open `/metas` UI → click `Nova meta` → fill `'KR Alcancar 80%'` → select `Tipo de meta` `/porcentagem específica|Alcançar porcentagem/i` → select `Objetivo estratégico` `/Obj 80%/i` → fill `targetPercent` field (label `/Porcentagem|Percentual|Objetivo \(%\)/i`) with `'90'` → `Salvar meta`.
     - Verify API `kr.goalType === 'target_percent'`, `kr.targetPercent === 90`.
     - Create `a1` (`40%`), `a2` (`40%`) → update `a1` and `a2` to `80%` → assert `currentValue === 80`, `linkedActionsSummary?.progressPercent === 89` (`round((80/90)*100)`).
     - **UI Edition + Reload Persistence**: Click `Editar meta KR Alcancar 80%`, change `targetPercent` from `'90'` to `'80'`, `Salvar meta` → `await reloadAndReenterMetas(page, company.tradeName)` → assert `'KR Alcancar 80%'` and `'100%'` visible in `/metas`, and API confirms `goalType === 'target_percent'`, `targetPercent === 80`, `currentValue === 80`, `linkedActionsSummary?.progressPercent === 100`, `status === 'atingida'`.

### 6. `T1-A4-05` (`lines 1086-1090`)
- **Problem**: Line 1087 (`await api.updateGoal(company.id, kr.id, { targetValue: 160 });`) masks `PUT /indicators/:id` sync + cascade (`server/routes.ts:1433-1484`).
- **Fix Strategy**:
  - Delete line 1087 (`await api.updateGoal(...)`).
  - After `await api.updateIndicator(company.id, ind.id, { targetValue: 160 });`:
    ```ts
    const goalsAfter = (await api.listGoals(company.id)).data.goals;
    const krAfter = goalsAfter.find((g) => g.id === kr.id);
    assert.equal(krAfter?.targetValue, 160, 'Expected PUT /indicators/:id to sync linked metric goal targetValue');
    assert.equal(krAfter?.currentValue, 80);

    bsc = (await api.getBsc(company.id)).data;
    assert.equal(bsc.objectives.find((o) => o.id === obj.id)?.progressPercent, 50);
    ```

### 7. `T1-A4-06` (`lines 1092-1131`)
- **Problem**: `POST /bsc/objectives` creates a `0%` goal + `0%` action and never checks `progressPercent`; `obj2` is empty (`0%`) before `DELETE /bsc/objectives/:id`.
- **Fix Strategy**:
  1. Pre-create `ind` (`targetValue: 100`, `direction: 'higher_better'`) and post monthly entry `{ indicatorId: ind.id, year: 2026, month: 6, value: 60 }`.
  2. Call `api.createObjective` for `obj1` with `status: 'nao_iniciado'`, `createGoal: { name: 'KR Inline', indicatorId: ind.id, initialValue: 0, targetValue: 100, direction: 'higher_better', trackingMode: 'snapshot', progressSource: 'metric' }`, `createActionTitle: 'Acao Inline'`.
  3. Assert directly on `obj1`:
     - `assert.equal(obj1.progressPercent, 60);`
     - `assert.equal(obj1.status, 'em_andamento');`
  4. Verify `createdGoal.currentValue === 60`, `createdGoal.objectiveId === obj1.id`, `createdAction.goalId === createdGoal.id`, `createdAction.objectiveId === obj1.id`.
  5. Create `obj2` via `api.createObjective` with `status: 'em_andamento'`, `createGoal: { name: 'KR Removivel', progressSource: 'activities', goalType: 'target_percent', targetPercent: 100 }`, `createActionTitle: 'Acao Removivel'`.
  6. Mark `'Acao Removivel'` `done` (`100%`) and verify in `GET /bsc` that `obj2.progressPercent === 100` (`status === 'concluido'`).
  7. Call `DELETE /bsc/objectives/${obj2.id}` (200) and `POST /okr-cascade/recompute` (200).
  8. Assert `GET /bsc` excludes `obj2` (`archived_at IS NULL` D3 check), `obj1` preserves `progressPercent === 60` and `status === 'em_andamento'`, and no runtime/5xx errors occur.

---

## 3. Caveats

- **M2/M3 Parallel Timing**: In `T1-A2-02` and `T1-A3-02..05`, exact `<label>` wording in `BscModule.tsx` Quick KR modal (M2 F8) and `GoalsModule.tsx` 4-type form (M3 F10) is not yet implemented on disk. All recommended selectors use multi-variant case-insensitive accessibility regexes aligned with `PROJECT.md § Feature Inventory` (`F8`, `F10`) and `T1-A3-01` conventions (`Tipo de meta`, `Objetivo estratégico`, `Valor inicial`, `Valor desejado`).
- **Scope Boundary**: Findings strictly affecting `tier2` (`T2-A6-01`, `T2-A2-04`, `T2-A2-05`, `T2-A4-05`), `tier3` (`T3-05`, `T3-09`, etc.), `tier4`, and `helpers/browser.ts` were outside this Explorer's `tier1` scope (handled by Explorer 2).
- **M1 Validation Defect (`T2-A3-06` `targetPercent: 0`)**: Verified in `server/routes.ts:4195, 3640-3643, 3682-3689` that `goalSchema` allows `.min(0)` and falls back to `100` instead of returning `400`; remains an M1/M4 server fix (read-only constraint prevents editing `server/routes.ts` here).

---

## 4. Conclusion

All 7 Iteration 1 Reviewer 1 & Challenger 1 items in `tests/e2e/tier1-feature-coverage.test.ts` are fully diagnosed with exact line numbers and drop-in opaque-box remediation strategies:
- Removing `\+\s*` and scoping cards in `T1-A2-02` and `T1-A2-03` prevents false-negative timeouts against `<Plus />` SVG buttons.
- Checking DOM index order + `usarBsc=false` in `T1-A2-01`, asserting `goalType`/`progressSource`/UI display in `T1-A2-02`, and checking `KR Orfao Mapa` + `Acao Mapa Ligada` in `T1-A2-06` closes Area A2 gaps.
- Adding UI creation, UI edition, and `loginFromCurrentScreen`-aware `page.reload()` checks across `T1-A3-02..05` (plus removing `?? found.currentValue` at `T1-A3-03:723`) covers `AC1` for all 4 goal types.
- Removing `api.updateGoal` in `T1-A4-05` and seeding non-zero indicator/activity cascades in `T1-A4-06` eliminates masked/no-op backend cascade assertions.

---

## 5. Verification Method

After the Test Writer applies this blueprint to `tests/e2e/tier1-feature-coverage.test.ts`:
1. Static typecheck & opaque-box discipline:
   ```sh
   ./node_modules/.bin/tsc --noEmit
   grep -rnE "from ['\"](\.\./|\.\./\.\./)*(src|server)/|better-sqlite3|sqlite3|bph\.sqlite" tests/e2e/ || echo "CLEAN"
   ```
2. Run remediated Tier 1 groups against the isolated SQLite server (`E2E_SERVER_MODE=dev`):
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A2-0[1236]:|T1-A3-0[2-5]:|T1-A4-0[56]:" tests/e2e/tier1-feature-coverage.test.ts
   ```
   - Expected pre-M2/M3: `T1-A2-03`, `T1-A4-05`, `T1-A4-06` **PASS** immediately; `T1-A2-01` fails strictly on duplicate `Identidade & Objetivos` (expected pending M2 F7); `T1-A2-02` fails on missing `goalType === 'target_percent'` / `Tipo de meta` (expected pending M2 F8, NOT on `\+\s*`); `T1-A2-06` fails on missing `Obj Sem Perspectiva` / `KR Orfao Mapa` (expected pending M2 F8); `T1-A3-02..05` fail strictly on missing `Tipo de meta` combobox (expected pending M3 F10).
   - Expected post-M2/M3 (M4 Gate): all 10 tests **PASS 10/10**.
3. Verify zero side effects: `shasum -a 256 ./data/bph.sqlite` unchanged, `lsof -i :3199` empty, `/tmp/bph_e2e_*.sqlite*` clean.

**Invalidation condition**: Any change to `BscModule.tsx` or `GoalsModule.tsx` accessible labels/roles during M2/M3 or any edit to `tests/e2e/**` requires re-running Steps 1–3.
