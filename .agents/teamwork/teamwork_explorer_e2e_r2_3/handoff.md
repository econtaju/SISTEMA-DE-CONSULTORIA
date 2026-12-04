# Remediation Blueprint Handoff — Explorer 3 (`teamwork_explorer_e2e_r2_3`)

- **Handoff Type**: Hard
- **Date**: 2026-12-04T01:20:00Z
- **Scope**: Iteration 1 findings remediation blueprint for `tests/e2e/tier3-pairwise-combinations.test.ts` and `tests/e2e/tier4-real-world-scenarios.test.ts` (and supporting `PageLike` type in `tests/e2e/helpers/browser.ts`).

**Core Summary**: All 5 sets of Iteration 1 findings in Tiers 3 and 4 (`T3-05`, `T3-09`, `T3-06`, `T3-08`/`T3-01`, and `T4-03`..`T4-06`) have deterministic test-side fixes grounded in the rendered DOM and API contracts of `ActionPlansModule.tsx`, `GoalsModule.tsx`, `BscModule.tsx`, `ReportsModule.tsx`, `ClientPortalView.tsx`, and `App.tsx`. Additionally, `PageLike` in `tests/e2e/helpers/browser.ts` must declare `waitForResponse` so `./node_modules/.bin/tsc --noEmit` passes after fixing `T3-06`, and `T3-06:425` requires explicit M3 alignment on whether partial checklist toggle from `'todo'` promotes to `'in_progress'` alongside fixing the `'done'` → `'in_progress'` status regression.

---

## 1. Observation

Direct file inspections performed (read-only):

1. **`tests/e2e/tier3-pairwise-combinations.test.ts`**:
   - **`T3-01` (`lines 144-154`)**:
     ```ts
     await navigateSidebar(page, /Identidade & Objetivos/i);
     await page.getByText('Obj 4 Tipos Mistos').first().waitFor({ state: 'visible' });
     await page.getByText(/70%/).first().waitFor({ state: 'visible' });
     ...
     await navigateSidebar(page, /Identidade & Objetivos/i);
     await page.getByText(/70%/).first().waitFor({ state: 'visible' });
     ```
     `70%` is queried globally across the page without scoping to `'Obj 4 Tipos Mistos'`.
   - **`T3-05` (`lines 361-372`)**:
     ```ts
     const objFilter = page.locator('[role="combobox"][aria-label*="Objetivo"]').first();
     await searchableSelect(page, objFilter, /Obj Filtro 1/i, 'Obj Filtro 1');
     await page.getByText('KR Filtro G1').first().waitFor({ state: 'visible' });
     assert.equal(await page.getByText('KR Filtro G2').count(), 0);

     // Navigate to Action Plans filtered or via contextual create
     await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
     const goalFilter = page.locator('[role="combobox"][aria-label*="Meta|Key Result"]').first();
     await searchableSelect(page, goalFilter, /KR Filtro G1/i, 'KR Filtro G1');
     await page.getByText('A1 do G1').first().waitFor({ state: 'visible' });
     assert.equal(await page.getByText('A2 do G2').count(), 0);
     ```
     - Line 368 uses `|` inside a CSS attribute substring selector `[aria-label*="Meta|Key Result"]`.
     - The contextual creation of `A3` via `"Nova atividade"` / `"Criar Tarefa"` on `G1` in `/metas` (`r1_3/handoff.md:259`) is omitted.
   - **`T3-06` (`lines 417-444`)**:
     - Lines 419, 433, 440 wait only `await page.waitForTimeout(150)` after clicking checklist items (`Passo 1..4`) before immediately calling `api.listActionPlans(company.id)` (`lines 422, 434, 441`).
     - Line 425 asserts `assert.equal(foundAct.status, 'in_progress')` after toggling 3 of 4 items starting from `status: 'todo'`.
     - Line 443 asserts `assert.equal(foundAct.status, 'in_progress')` after untoggling `Passo 4` from `status: 'done'`.
   - **`T3-08` (`lines 517-521, 533`)**:
     - Lines 518-520 navigate to `/bsc`, re-authenticate, and call `selectCompanyInTopbar(page, company.tradeName)` (`usarBsc=false`), with comment `// Direct /bsc URL should redirect cleanly to /estrategia when usarBsc=false`, but do not assert `page.url()` after line 520 (only at line 533 after clicking the parent modal button).
   - **`T3-09` (`lines 602-606`)**:
     ```ts
     const tpRow = page.locator('tr, div').filter({ hasText: 'Rep TargetPercent 50' }).last();
     await tpRow.getByText(/50%/).first().waitFor({ state: 'visible' });
     ```

2. **`tests/e2e/tier4-real-world-scenarios.test.ts`**:
   - **`T4-03` (`lines 451-455`)**:
     Executes `page.reload()` → `loginFromCurrentScreen()` → `logoutViaUi()` → `loginFromCurrentScreen()` → `guard.assertNoRuntimeErrors('T4-03')` without selecting `companyName`, navigating to `/metas`, or asserting UI/API data persistence post-reload/re-login.
   - **`T4-04` (`lines 461-536`)**:
     - Executes `applyInitialAnalysis` (`lines 467-481`) and `transformMindMap` (`lines 484-491`), but omits `simulations/:id/transform-plan` and Action unlinking/relinking (`PUT /action-plans/:id`) specified in `TEST_INFRA.md:133`.
     - Lines 526-528 call `navigateSidebar(page, /^Dashboard$/i)`, `navigateSidebar(page, /^Diagnóstico$/i)`, `navigateSidebar(page, /^Acompanhamentos$/i)` back-to-back (150ms each) with zero heading/content `waitFor`.
     - Lines 530-532 reload + re-login without selecting company or verifying persisted data in UI/API.
   - **`T4-05` (`lines 622-627`)**:
     - Navigates to `/relatorios`, checks `KR T405 60%`, then lines 625-626 reload + re-login without re-selecting company or asserting persisted report/KR progress in UI/API.
   - **`T4-06` (`lines 687-689`)**:
     - Logs in as `CLIENT` on `/portal` and waits only for `page.getByText('KR Alpha 80%').first().waitFor({ state: 'visible' })` without asserting visible `100%` or `Meta atingida`.

3. **Cross-Referenced Source & Helper Files**:
   - `src/components/ui/SearchableSelect.tsx:210-214`: renders `role="combobox"` with `aria-label={ariaLabel || label || placeholder}`.
   - `src/modules/GoalsModule.tsx:803-819` & `1486-1572`: button renders `<Plus className="w-3 h-3" /> Nova atividade` (accessible name `"Nova atividade"`, no literal `+`), opening modal `#kr-quick-action-form` with `input[type="text"]` (`Título da atividade *`) and submit button `"Salvar atividade"` which `POST`s `goalId` and `objectiveId` to `/api/companies/:companyId/action-plans`.
   - `src/modules/BscModule.tsx:727-746`: in `/estrategia` (`planning` tab), objectives render in `<table>` rows `<tr>` containing both `{o.name}` (first `<td>`) and `{getObjectiveProgress(o.id)}%` (fifth `<td>`). In `/bsc` (`map` tab, `lines 526-567`), objectives render in card `<div>`s containing `<h3>{obj.name}</h3>` and `<span>{progress}%</span>`.
   - `src/App.tsx:184-189`: `useEffect` redirects `activeModule === 'bsc'` to `strategy` (`/estrategia`) via `syncUrl` once `activeCompany` (`usarBsc: false`) is selected.
   - `src/modules/ActionPlansModule.tsx:394-423`:
     ```ts
     const nextStatus: ActionStatus =
       nextPct === 100 && action.status !== 'done' ? 'done' : action.status;
     ```
     Fires `apiFetch('/api/companies/${companyId}/action-plans/${action.id}', { method: 'PUT', body: JSON.stringify({ checklist: nextChecklist, completionPercent: nextPct, status: nextStatus }) })` asynchronously after optimistic `setActions`. Currently neither transitions `todo` → `in_progress` at 75% nor transitions `done` → `in_progress` when untoggled below 100%.
   - `server/routes.ts:4934-4948`: `PUT /api/companies/:companyId/action-plans/:id` only resets `completionPercent` on `String(current.status) === 'done' && nextStatus !== 'done' && !hasExplicitCompletion`. `PROJECT.md § F11` (`line 39`) specifies: *"correção de regressão de status no toggle de checklist"*.
   - `src/modules/ReportsModule.tsx:807-845`: under `<h3>Acompanhamento de Metas</h3>`, each goal renders `<div key={g.id}>` containing `<div className="font-semibold ...">{g.name}</div>` (`line 827`) and a sibling `<div>` (`lines 828-833`) containing `<span>Avanço</span>` and `<span>{prog.percent.toFixed(0)}%</span>`.
   - `src/components/portal/ClientPortalView.tsx:345-429` & `src/utils/clientPortalEngine.ts:467`: `data-testid="portal-goals-block"` renders each goal row `<div key={goal.id}>` → `<div className="flex ...">` (`line 381`) containing `{goal.name}` (`line 383`), `<SemaphoreLabel status={goal.semaphore} label={goal.statusLabel} />` (`line 409`, `'Meta atingida'` when `progressPct >= 100`), and `<span>{goal.progressPct}%</span>` (`line 411`).
   - `src/modules/CompanyDashboardModule.tsx:948-950`: `<h1>Dashboard empresarial</h1>`.
   - `src/modules/DiagnosticsModule.tsx:288-290, 328-330`: `<h1>Diagnóstico</h1>`.
   - `src/modules/MeetingsModule.tsx:349-351`: `<h1>Acompanhamentos e Reuniões</h1>`.
   - `tests/e2e/helpers/browser.ts:37-55`: `PageLike` interface does not yet declare `waitForResponse`. Lines `85-97` (`acquireInstallLock`) wait 90s on `.install.lock` without stale-lock recovery.

---

## 2. Logic Chain

1. **`T3-05` (`tier3:361-372`)**:
   - Because CSS `[attr*="a|b"]` searches for literal `"a|b"`, `page.locator('[role="combobox"][aria-label*="Meta|Key Result"]')` can never match real labels (`"Meta"`, `"Key Result"`, `"Filtrar por Meta/KR"`). Using Playwright's role locator `page.getByRole('combobox', { name: /Meta|Key Result/i }).first()` resolves against `SearchableSelect`'s `aria-label` (`SearchableSelect.tsx:214`).
   - After filtering `/metas` by `Obj Filtro 1` (`G2` count === 0), clicking `/Nova atividade|Criar Tarefa/i` on `G1` (without literal `+`, matching `GoalsModule.tsx:818` and `T2-A5-05`), filling `'A3 Contextual G1'` in the dialog, submitting via `/Salvar atividade|Criar plano/i`, verifying `A3` persists with `goalId === g1.id && objectiveId === o1.id`, navigating to `/planos-de-acao` (if not already redirected there by M3), and filtering by `goalFilter = KR Filtro G1` tests the complete pairwise combination (`A2 × A6`) specified in `r1_3`.
2. **`T3-09` (`tier3:602-607`)**:
   - Because `ReportsModule.tsx:827` puts `{g.name}` inside a child `<div>` with no sibling percentage text, `.filter({ hasText: 'Rep TargetPercent 50' }).last()` selects that child `<div>` instead of the card `<div>` (`line 823`). Filtering to the `Acompanhamento de Metas` section and chaining `.filter({ hasText: 'Rep TargetPercent 50' }).filter({ hasText: /Avanço|%/i }).last()` excludes the inner title `<div>` (which lacks `"Avanço"` and `"%"`) and deterministically targets the goal card. Adding card-level checks for `'Rep TaskIndicator 100'` (`100%`), `'Rep Increase 50'` (`50%`), and `'Rep Decrease 100'` (`100%`) covers all 4 types in `ReportsModule`.
3. **`T3-06` (`tier3:417-444`)**:
   - `ActionPlansModule.tsx:412` sends an async `PUT` after optimistic UI update. Waiting `150ms` (`waitForTimeout(150)`) creates a race between the `PUT` completing on the server and the subsequent `api.listActionPlans()` / `api.listGoals()` GET, and also risks overlapping `PUT`s when clicking `Passo 1`, `Passo 2`, `Passo 3` sequentially. Wrapping each click with `Promise.all([page.waitForResponse(...), ...click()])` eliminates the race. Calling `page.waitForResponse` requires adding `waitForResponse` to `PageLike` in `tests/e2e/helpers/browser.ts` so `tsc --noEmit` stays green.
   - On status transitions in `ActionPlansModule.tsx:401-402`: M3 F11 explicitly requires fixing the backward status regression (`done` → `in_progress` when checklist drops `< 100%`), which is asserted at `T3-06:443`. However, `T3-06:425` also asserts `todo` → `in_progress` on the first forward partial toggle (75%). Either M3 updates `ActionPlansModule.tsx:401-402` to promote `(todo|backlog) && nextPct > 0 && nextPct < 100` → `'in_progress'` (matching `r1_3` spec `T3-06`), OR if M3 preserves `'todo'` until moved/started and only fixes `done` → `in_progress`, `T3-06:425` must be adjusted to assert `foundAct.completionPercent === 75` and `foundAct.status !== 'done'` while keeping strict `status === 'done'` at `line 436` and strict `status === 'in_progress'` at `line 443`.
4. **`T3-08:520` & `T3-01:146,152`**:
   - In `T3-08`, `App.tsx:184-189` triggers a client-side `history.replaceState` redirect from `/bsc` to `/estrategia` when `activeCompany` (`usarBsc: false`) is selected. Waiting `page.waitForURL(/\/estrategia/)` and asserting `assert.match(page.url(), /\/estrategia/)` right after `selectCompanyInTopbar` proves the direct-URL guard works independently of the later modal navigation check (`line 533`).
   - In `T3-01`, scoping `70%` to the `'Obj 4 Tipos Mistos'` row/card (`locator('tr, div').filter({ hasText: 'Obj 4 Tipos Mistos' }).filter({ hasText: /\b70%/ }).last()`) both before and after reload prevents false matches from unrelated `70%` strings on the page.
5. **`T4-03`, `T4-04`, `T4-05`, `T4-06`**:
   - `T4-03:451-455`, `T4-04:530-532`, and `T4-05:625-627` only proved login succeeded after reload, not that the mutated domain state re-rendered in the UI and remained intact in the API. Re-selecting `companyName`, navigating to the target module, waiting for key persisted entities/percentages, and re-asserting API state closes this persistence gap.
   - `T4-04` lacked `simulations/:id/transform-plan` and `PUT /action-plans/:id` unlink/relink from `TEST_INFRA.md:133`, and switched across `Dashboard`, `Diagnóstico`, `Acompanhamentos` without waiting for each module's `<h1>` heading (`Dashboard empresarial`, `Diagnóstico`, `Acompanhamentos e Reuniões`).
   - `T4-06:687-689` only checked goal name visibility in `/portal`; scoping to `page.getByTestId('portal-goals-block')` and filtering the `'KR Alpha 80%'` row for both `/Meta atingida/i` and `/\b100%/` verifies `ClientPortalView.tsx:381-412` displays the computed `target_percent` result.

---

## 3. Caveats

- All recommendations are strictly read-only blueprints; no edits were made to `tests/e2e/**`, `src/**`, `server/**`, `TEST_INFRA.md`, or `package.json`.
- Notice a subtle interaction between `T3-05` (`A3` creation via `"Nova atividade"`/`"Criar Tarefa"`) and M3 F10/F11: if M3 keeps the quick-create dialog on `/metas` (`GoalsModule.tsx:1486`) vs navigating to `/planos-de-acao` with a pre-filled modal (`PROJECT.md § Interface Contracts §3`), the recommended snippet handles both (`if (!/\/planos-de-acao/.test(page.url())) await navigateSidebar(...)`), while also checking `A3`'s `goalId` & `objectiveId` via API.
- For `T3-06:425`, the exact rule for `todo` + partial checklist toggle (stay `todo` vs auto-promote to `in_progress`) is an M3 product/code detail not explicitly prescribed in `PROJECT.md § F11` (which highlights status regression out of `done`), so both options are documented below.

---

## 4. Conclusion — Exact Remediation Blueprint

### A. Helper Type Update (`tests/e2e/helpers/browser.ts`)

**Where**: `tests/e2e/helpers/browser.ts:37-55` (`PageLike` interface)
- **Add `waitForResponse`** to `PageLike` so `tsc --noEmit` allows `page.waitForResponse(...)` in `T3-06`:
  ```ts
  waitForResponse(
    urlOrPredicate:
      | string
      | RegExp
      | ((response: {
          url(): string;
          status(): number;
          request(): { method(): string };
        }) => boolean | Promise<boolean>),
    options?: { timeout?: number }
  ): Promise<{ url(): string; status(): number }>;
  ```
- *(Optional minor hardening from `r1_2` Finding 3)*: in `acquireInstallLock` (`browser.ts:85-97`), write/check a PID/timestamp file so a crashed `npm install` lock older than e.g. 60s or owned by a dead PID is reclaimed instead of blocking 90s.

---

### B. Tier 3 Fixes (`tests/e2e/tier3-pairwise-combinations.test.ts`)

#### 1. `T3-01` — Scope `70%` to `'Obj 4 Tipos Mistos'` (`lines 144-154`)
- **Replace lines 144-153**:
  ```ts
  await navigateSidebar(page, /Identidade & Objetivos/i);
  const objRowBefore = page
    .locator('tr, div')
    .filter({ hasText: 'Obj 4 Tipos Mistos' })
    .filter({ hasText: /\b70%/ })
    .last();
  await objRowBefore.waitFor({ state: 'visible' });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
  await selectCompanyInTopbar(page, company.tradeName);
  await navigateSidebar(page, /Identidade & Objetivos/i);
  const objRowAfter = page
    .locator('tr, div')
    .filter({ hasText: 'Obj 4 Tipos Mistos' })
    .filter({ hasText: /\b70%/ })
    .last();
  await objRowAfter.waitFor({ state: 'visible' });
  ```

#### 2. `T3-05` — Fix CSS pipe selector & restore contextual creation of `A3` (`lines 359-374`)
- **Replace lines 361-372**:
  ```ts
  const objFilter = page.getByRole('combobox', { name: /Objetivo/i }).first();
  await searchableSelect(page, objFilter, /Obj Filtro 1/i, 'Obj Filtro 1');
  await page.getByText('KR Filtro G1').first().waitFor({ state: 'visible' });
  assert.equal(await page.getByText('KR Filtro G2').count(), 0);

  // Contextual creation of A3 directly from G1 in /metas
  await page.getByRole('button', { name: /Nova atividade|Criar Tarefa/i }).first().click();
  const dialog = page.locator('[role="dialog"]').last();
  await dialog.waitFor({ state: 'visible' });
  await dialog.locator('input[type="text"]').first().fill('A3 Contextual G1');
  await dialog.getByRole('button', { name: /Salvar atividade|Criar plano/i }).click();
  await dialog.waitFor({ state: 'hidden' });

  const createdActions = (await api.listActionPlans(company.id)).data;
  const a3 = createdActions.find((a) => a.title === 'A3 Contextual G1');
  assert.ok(a3, 'Expected A3 Contextual G1 to be persisted');
  assert.equal(a3.goalId, g1.id);
  assert.equal(a3.objectiveId, o1.id);

  if (!/\/planos-de-acao/.test(page.url())) {
    await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);
  }
  const goalFilter = page.getByRole('combobox', { name: /Meta|Key Result/i }).first();
  await searchableSelect(page, goalFilter, /KR Filtro G1/i, 'KR Filtro G1');
  await page.getByText('A1 do G1').first().waitFor({ state: 'visible' });
  await page.getByText('A3 Contextual G1').first().waitFor({ state: 'visible' });
  assert.equal(await page.getByText('A2 do G2').count(), 0);
  ```

#### 3. `T3-06` — Replace `waitForTimeout(150)` with `waitForResponse` & clarify status transition (`lines 417-444`)
- **Helper inside `T3-06`**:
  ```ts
  const toggleChecklistAndWait = async (stepLabel: string) => {
    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.request().method() === 'PUT' &&
          res.url().includes(`/api/companies/${company.id}/action-plans/${act.id}`) &&
          res.status() === 200
      ),
      page.getByText(stepLabel).first().click(),
    ]);
  };
  ```
- **Replace lines 417-444**:
  ```ts
  for (const step of ['Passo 1', 'Passo 2', 'Passo 3']) {
    await toggleChecklistAndWait(step);
  }

  let actions = (await api.listActionPlans(company.id)).data;
  let foundAct = actions.find((a) => a.id === act.id)!;
  assert.equal(foundAct.completionPercent, 75);
  assert.equal(foundAct.status, 'in_progress'); // See M3 Alignment Note below!

  let foundKr = (await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)!;
  assert.equal(foundKr.linkedActionsSummary?.progressPercent, 100);
  assert.equal(foundKr.status, 'atingida');

  // Complete 4th item -> 100% done
  await toggleChecklistAndWait('Passo 4');
  foundAct = (await api.listActionPlans(company.id)).data.find((a) => a.id === act.id)!;
  assert.equal(foundAct.completionPercent, 100);
  assert.equal(foundAct.status, 'done');

  // Untoggle 1 item -> back to 75% in_progress (no regression stuck at done!)
  await toggleChecklistAndWait('Passo 4');
  foundAct = (await api.listActionPlans(company.id)).data.find((a) => a.id === act.id)!;
  assert.equal(foundAct.completionPercent, 75);
  assert.equal(foundAct.status, 'in_progress');
  ```
- **M3 Alignment Note for `ActionPlansModule.tsx:394-423`**:
  - Currently `ActionPlansModule.tsx:401-402` is:
    `const nextStatus: ActionStatus = nextPct === 100 && action.status !== 'done' ? 'done' : action.status;`
  - That has TWO gaps relative to `T3-06`:
    1. When `action.status === 'done'` and `nextPct < 100`, `nextStatus` stays `'done'` (the status regression bug cited in `PROJECT.md § F11`). Fixing this to `'in_progress'` makes line 443 pass.
    2. When `action.status === 'todo'` and `nextPct === 75` (lines 417-425), `nextStatus` stays `'todo'`. **Decision point for M3**:
       - *Preferred (matches `r1_3` spec `T3-06`)*: M3 updates `ActionPlansModule.tsx:401-402` so `(action.status === 'todo' || action.status === 'backlog') && nextPct > 0 && nextPct < 100` also transitions to `'in_progress'`.
       - *Alternative (if M3 intentionally keeps `'todo'` until explicit move and only fixes `done` → `in_progress`)*: update `T3-06:425` to `assert.ok(foundAct.status === 'in_progress' || foundAct.status === 'todo')` while keeping strict `assert.equal(foundAct.status, 'done')` (`line 436`) and strict `assert.equal(foundAct.status, 'in_progress')` (`line 443`).

#### 4. `T3-08` — Immediate `/estrategia` URL assertion after selecting `usarBsc=false` on `/bsc` (`lines 517-521`)
- **After line 520 (`await selectCompanyInTopbar(page, company.tradeName);`), insert**:
  ```ts
  await page.waitForURL(/\/estrategia/, { timeout: 10_000 });
  assert.match(page.url(), /\/estrategia/);
  ```

#### 5. `T3-09` — Fix `.last()` inner-title `<div>` bug & verify all 4 goal type percentages (`lines 602-607`)
- **Replace lines 602-606**:
  ```ts
  const goalsSection = page.locator('section').filter({ hasText: 'Acompanhamento de Metas' });
  await goalsSection.waitFor({ state: 'visible' });

  const expectReportGoalPct = async (goalName: string, pctRegex: RegExp) => {
    const card = goalsSection
      .locator('tr, div')
      .filter({ hasText: goalName })
      .filter({ hasText: /Avanço|%/i })
      .last();
    await card.waitFor({ state: 'visible' });
    await card.getByText(pctRegex).first().waitFor({ state: 'visible' });
  };

  await expectReportGoalPct('Rep Increase 50', /\b50%/);
  await expectReportGoalPct('Rep Decrease 100', /\b100%/);
  await expectReportGoalPct('Rep TargetPercent 50', /\b50%/);
  await expectReportGoalPct('Rep TaskIndicator 100', /\b100%/);
  ```

---

### C. Tier 4 Fixes (`tests/e2e/tier4-real-world-scenarios.test.ts`)

#### 1. `T4-03` — Post-reload + re-login UI & API persistence verification (`lines 451-455`)
- **After line 454 (`await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);`), add before `guard.assertNoRuntimeErrors('T4-03')`**:
  ```ts
  await selectCompanyInTopbar(page, companyName);
  await navigateSidebar(page, /Metas|Key Results/i);

  const ticketCard = page
    .locator('div')
    .filter({ hasText: 'Elevar Ticket Medio' })
    .filter({ hasText: /50% atingido|\b50%/ })
    .last();
  await ticketCard.waitFor({ state: 'visible' });

  const recCard = page
    .locator('div')
    .filter({ hasText: 'Reduzir Reclamacoes' })
    .filter({ hasText: /50% atingido|\b50%/ })
    .last();
  await recCard.waitFor({ state: 'visible' });

  await page.getByRole('button', { name: /Elevar Ticket Medio/i }).first().click();
  const drawerAfter = page.locator('[role="dialog"][aria-label*="Evolução e histórico"]').last();
  await drawerAfter.waitFor({ state: 'visible' });
  await drawerAfter.getByText(/100%/).first().waitFor({ state: 'visible' });
  await drawerAfter
    .locator('button[aria-label="Fechar janela"], button[aria-label="Fechar painel da meta"]')
    .first()
    .click();

  const persistedGoals = (await api.listGoals(company.id)).data.goals;
  assert.equal(persistedGoals.find((g) => g.id === gRec.id)?.currentValue, 25);
  assert.equal(persistedGoals.find((g) => g.id === gTicket.id)?.currentValue, 125);
  assert.equal(persistedGoals.find((g) => g.id === gTicket.id)?.linkedActionsSummary?.avgPercent, 100);
  ```

#### 2. `T4-04` — Add `simulations/:id/transform-plan`, Action unlink/relink, module heading waits & post-reload verification (`lines 493-536`)
- **After Mind Map transform (`line 491`), add Simulation transform**:
  ```ts
  // Simulation transform-plan
  const sim = (await api.createSimulation(company.id, { name: 'Cenario T404' })).data;
  const simTr = await api.transformSimulationPlan(company.id, sim.id, {
    scenarioName: 'Cenario T404',
    objectives: [{ name: 'Obj Simulado T404', perspective: 'processos' }],
    goals: [{ name: 'Meta Simulada T404', initialValue: 0, targetValue: 100 }],
    actions: [{ title: 'Acao Simulada T404' }],
  });
  assert.equal(simTr.status, 201);
  assert.equal(simTr.data.createdObjectiveIds.length, 1);
  assert.equal(simTr.data.createdGoalIds.length, 1);
  assert.equal(simTr.data.createdActionIds.length, 1);
  ```
- **After goal reparenting (`lines 515-517`), add Action unlinking & relinking (`PUT /action-plans/:id`)**:
  ```ts
  // Unlink action -> KR and Obj B drop to 0%
  await api.updateActionPlan(company.id, act.id, { goalId: null, objectiveId: null });
  assert.equal((await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)?.currentValue, 0);
  assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === objB.id)?.progressPercent, 0);

  // Relink action to KR (auto-resolves objectiveId -> objB.id) -> back to 100%
  const relinked = await api.updateActionPlan(company.id, act.id, { goalId: kr.id });
  assert.equal(relinked.data.objectiveId, objB.id);
  assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === objB.id)?.progressPercent, 100);
  ```
- **Replace lines 526-532** (explicit heading waits on `Dashboard`, `Diagnóstico`, `Acompanhamentos` + post-reload UI/API verification):
  ```ts
  await navigateSidebar(page, /^Dashboard$/i);
  await page.getByRole('heading', { name: /Dashboard empresarial/i }).first().waitFor({ state: 'visible' });

  await navigateSidebar(page, /^Diagnóstico$/i);
  await page.getByRole('heading', { name: /^Diagnóstico$/i }).first().waitFor({ state: 'visible' });

  await navigateSidebar(page, /^Acompanhamentos$/i);
  await page.getByRole('heading', { name: /Acompanhamentos e Reuniões/i }).first().waitFor({ state: 'visible' });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
  await selectCompanyInTopbar(page, companyName);
  await navigateSidebar(page, /Identidade & Objetivos/i);
  await page.getByText('Obj Destino T404').first().waitFor({ state: 'visible' });
  await page.getByText('Obj Simulado T404').first().waitFor({ state: 'visible' });
  assert.equal(await page.getByText('Obj Obsoleto T404').count(), 0);

  const bscAfter = (await api.getBsc(company.id)).data.objectives;
  assert.equal(bscAfter.find((o) => o.id === objB.id)?.progressPercent, 100);
  assert.ok(bscAfter.some((o) => o.name === 'Obj Simulado T404'));
  assert.equal(bscAfter.some((o) => o.id === objObsolete.id), false);
  guard.assertNoRuntimeErrors('T4-04');
  ```

#### 3. `T4-05` — Verify report card percentage + post-reload UI & API persistence (`lines 622-627`)
- **Replace lines 622-627**:
  ```ts
  const assertReportPersistedInUi = async () => {
    await navigateSidebar(page, /^Relatórios$/i);
    await page.getByText('Relatorio Estrategico T405').first().waitFor({ state: 'visible' });
    const goalsSec = page.locator('section').filter({ hasText: 'Acompanhamento de Metas' });
    const krRow = goalsSec
      .locator('tr, div')
      .filter({ hasText: 'KR T405 60%' })
      .filter({ hasText: /Avanço|%/i })
      .last();
    await krRow.waitFor({ state: 'visible' });
    await krRow.getByText(/\b100%/).first().waitFor({ state: 'visible' });
  };

  await assertReportPersistedInUi();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await loginFromCurrentScreen(page, ADMIN.email, ADMIN.password);
  await selectCompanyInTopbar(page, companyName);
  await assertReportPersistedInUi();

  assert.equal((await api.listGoals(company.id)).data.goals.find((g) => g.id === kr.id)?.status, 'atingida');
  assert.equal((await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent, 100);
  guard.assertNoRuntimeErrors('T4-05');
  ```

#### 4. `T4-06` — Assert `100%` / `Meta atingida` on `'KR Alpha 80%'` card in `/portal` (`lines 687-689`)
- **Replace line 688 (`await page.getByText('KR Alpha 80%').first().waitFor({ state: 'visible' });`)**:
  ```ts
  const portalGoalsBlock = page.getByTestId('portal-goals-block');
  await portalGoalsBlock.waitFor({ state: 'visible' });
  const krAlphaCard = portalGoalsBlock
    .locator('div')
    .filter({ hasText: 'KR Alpha 80%' })
    .filter({ hasText: /Meta atingida/i })
    .filter({ hasText: /\b100%/ })
    .last();
  await krAlphaCard.waitFor({ state: 'visible' });
  ```

---

## 5. Verification Method

Once the Test Writer applies these changes to `tests/e2e/helpers/browser.ts`, `tests/e2e/tier3-pairwise-combinations.test.ts`, and `tests/e2e/tier4-real-world-scenarios.test.ts`, verify with:

1. **Static & Type Checks**:
   ```sh
   ./node_modules/.bin/tsc --noEmit
   grep -nE 'locator\([^)]*\|[^)]*\)' tests/e2e/*.ts || echo "NO_PIPE_IN_CSS_LOCATOR"
   grep -rnE "from ['\"](\.\./|\.\./\.\./)*(src|server)/|better-sqlite3|sqlite3|bph\.sqlite" tests/e2e/ || echo "NO_INTERNAL_IMPORTS"
   ```
   Expected: `tsc` exits `0`, `NO_PIPE_IN_CSS_LOCATOR`, `NO_INTERNAL_IMPORTS`.
2. **Targeted E2E Execution (`E2E_SERVER_MODE=dev`)**:
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-01:|T3-08:|T3-09:" tests/e2e/tier3-pairwise-combinations.test.ts
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test tests/e2e/tier4-real-world-scenarios.test.ts
   ```
   Expected right now (before M3): `T3-01` and `T3-09` pass (`T3-09` fix unblocks it immediately!); `T4-02`, `T4-03`, `T4-04`, `T4-06` pass (`T4-01`, `T4-05` await M2/M3 `ParentItemDetailModal`). After M2/M3 completion: `T3-01..T3-10` (10/10) and `T4-01..T4-06` (6/6) pass in both `dev` and `production` modes.
3. **Production DB Integrity**:
   Confirm `shasum -a 256 ./data/bph.sqlite` remains `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2` and `/tmp/bph_e2e_*.sqlite*` is clean.

**Invalidation condition**: Any change to DOM structure/labels in `GoalsModule.tsx`, `ActionPlansModule.tsx`, `BscModule.tsx`, `ReportsModule.tsx`, or `ClientPortalView.tsx` during M2/M3 requires re-verifying the affected selectors.
