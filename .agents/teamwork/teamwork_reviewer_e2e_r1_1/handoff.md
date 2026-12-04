# Quality & Adversarial Review Handoff — Reviewer 1 (`teamwork_reviewer_e2e_r1_1`)

Verdict: REQUEST_CHANGES

- **Handoff Type**: Hard
- **Date**: 2026-12-04T01:02:00Z
- **Scope**: E2E Testing Track (Feature F14) — Completeness, Opaque-Box Discipline, Contract Accuracy & Adversarial Stress-Test

---

## 1. Observation

1. **Test Counts & Opaque-Box Static Checks**:
   - Command:
     ```sh
     grep -rnE "from ['\"](\.\./|\.\./\.\./)*(src|server)/|better-sqlite3|sqlite3|bph\.sqlite" tests/e2e/ || echo "NO_INTERNAL_IMPORTS_OR_SQLITE_READS"
     ./node_modules/.bin/tsc --noEmit
     ```
   - Output: `NO_INTERNAL_IMPORTS_OR_SQLITE_READS`; `./node_modules/.bin/tsc --noEmit` exited `0`.
   - Exact `test(...)` counts verified across all 4 tier files:
     - `tests/e2e/tier1-feature-coverage.test.ts`: `33` (`T1-A1-01`..`T1-A6-05`)
     - `tests/e2e/tier2-boundary-corner.test.ts`: `32` (`T2-A1-01`..`T2-A6-05`)
     - `tests/e2e/tier3-pairwise-combinations.test.ts`: `10` (`T3-01`..`T3-10`)
     - `tests/e2e/tier4-real-world-scenarios.test.ts`: `6` (`T4-01`..`T4-06`)
     - Total: `81` tests, matching `TEST_INFRA.md` and `tests/e2e/run-all.ts`.

2. **Baseline & Targeted E2E Execution (Isolated SQLite)**:
   - `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T[12]-A1-0[1-5]:" tests/e2e/tier1-feature-coverage.test.ts tests/e2e/tier2-boundary-corner.test.ts` → `10/10` passed (`exit 0`).
   - `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A3-0[1-6]:" tests/e2e/tier2-boundary-corner.test.ts` → `5/6` passed; `T2-A3-06` failed at **`tests/e2e/tier2-boundary-corner.test.ts:686:12`** (`actual: 201, expected: 400` on `zeroPct` `targetPercent: 0`, because `server/routes.ts:4195` uses `.min(0)` rather than `.gt(0)`/`.min(1)`). Note: `badType` (line 668) and `overPct` (line 677) already returned `400` and passed.
   - `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A2-03:" tests/e2e/tier1-feature-coverage.test.ts` → failed at `tests/e2e/tier1-feature-coverage.test.ts:385:24`: `Timeout 8000ms exceeded — waiting for getByRole('button', { name: /\+\s*(Nova atividade|Criar Tarefa)/i }).first()`.
   - `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A2-02:" tests/e2e/tier1-feature-coverage.test.ts` → passed (`exit 0`) against unimplemented M2 UI.
   - `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A2-04:" tests/e2e/tier1-feature-coverage.test.ts` → failed at `tests/e2e/tier1-feature-coverage.test.ts:460:55` waiting for `KR Capacitacao` text on `/planos-de-acao` (expected M3 F11).
   - Post-run integrity: `shasum -a 256 ./data/bph.sqlite` = `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2` (unchanged), `port_3199_clean`, `tmp_sqlite_clean`.

3. **Direct Code Inspection Observations**:
   - `src/modules/GoalsModule.tsx:818`: `<Plus className="w-3 h-3" /> Nova atividade` — `<Plus />` is an SVG icon, so the accessible button name is `"Nova atividade"` (no literal `+` text). Yet `tests/e2e/tier1-feature-coverage.test.ts:383` searches for `/\+\s*(Nova atividade|Criar Tarefa)/i`. (By contrast, `tests/e2e/tier2-boundary-corner.test.ts:1116` correctly searches `/Nova atividade|Criar Tarefa/i` without `\+\s*`).
   - `tests/e2e/tier3-pairwise-combinations.test.ts:368`: `const goalFilter = page.locator('[role="combobox"][aria-label*="Meta|Key Result"]').first();` — uses `|` inside a CSS `[aria-label*=...]` substring selector, and omits the contextual creation (`A3`) check from `spec_miner`'s `T3-05`.
   - `tests/e2e/tier1-feature-coverage.test.ts:1086-1087` (`T1-A4-05`): Calls `await api.updateIndicator(company.id, ind.id, { targetValue: 160 });` immediately followed by `await api.updateGoal(company.id, kr.id, { targetValue: 160 });` before checking `O1.progressPercent === 50`. Meanwhile `server/routes.ts:1433-1484` is explicitly responsible for syncing linked metric goals and calling `recomputeOkrCascadeForCompany`.
   - `tests/e2e/tier1-feature-coverage.test.ts:339-352` (`T1-A2-02`): Uses unlabelled `dialog.locator('[role="combobox"]').first()` conditionally (`if ((await typeCombo.count()) > 0)`), and never asserts `created.goalType` or `created.progressSource === 'activities'` or UI display under `O1`/`/metas`.
   - Across all 81 tests (`tests/e2e/tier*.ts`), `Tipo de meta` in `/metas` UI is selected only once (`T1-A3-01` for `increase` creation). `T1-A3-02` (`decrease`), `T1-A3-03` (`task_indicator` `targetActionId`), `T1-A3-04` (`task_indicator` `targetTaskCount`), and `T1-A3-05` (`target_percent`) create and update goals exclusively via `api.createGoal`/`api.updateGoal` (`T1-A3-04` and `T1-A3-05` do not even open a browser), and zero tests edit an existing Goal via the `/metas` UI.

---

## 2. Logic Chain

### Review Findings

#### [Major] Finding 1 — Test-side accessible-name bug in `T1-A2-03`
- **What**: `T1-A2-03` requires a literal `+` character (`/\+\s*(Nova atividade|Criar Tarefa)/i`) in the button's accessible name.
- **Where**: `tests/e2e/tier1-feature-coverage.test.ts:382-385`.
- **Why**: `GoalsModule.tsx:818` renders `<Plus className="w-3 h-3" /> Nova atividade` using an SVG icon, so its accessible name is `"Nova atividade"`, causing `T1-A2-03` to fail even though the button exists and is expected to remain an icon+text button after M3.
- **Suggestion**: Change the regex to `/Nova atividade|Criar Tarefa/i` (matching `T2-A5-05` line 1116), and verify the button belongs to the target KR card if multiple KRs exist.

#### [Major] Finding 2 — Test-side CSS selector bug & dropped contextual flow in `T3-05`
- **What**: `T3-05` uses a regex pipe `|` inside a CSS attribute selector (`[aria-label*="Meta|Key Result"]`) and skips the contextual creation (`A3` from `G1` in `/metas`) specified in `teamwork_spec_miner_e2e_r1_3/handoff.md`.
- **Where**: `tests/e2e/tier3-pairwise-combinations.test.ts:366-371`.
- **Why**: CSS `[aria-label*="Meta|Key Result"]` matches only the literal substring `"Meta|Key Result"`, so it will never match `"Meta"`, `"Key Result"`, or `"Filtrar por Meta/KR"` even after M3 implements `goalFilter`.
- **Suggestion**: Replace with `page.getByRole('combobox', { name: /Meta|Key Result/i }).first()` (matching `SearchableSelect.tsx:214` `aria-label={ariaLabel || label || placeholder}`), and restore clicking `"Nova atividade"`/`"Criar Tarefa"` on `G1` in `/metas` and verifying `goalFilter` shows both `A1` and `A3`.

#### [Major] Finding 3 — Self-defeating / masked assertion in `T1-A4-05`
- **What**: `T1-A4-05` calls `api.updateGoal(company.id, kr.id, { targetValue: 160 })` right after `api.updateIndicator(company.id, ind.id, { targetValue: 160 })`.
- **Where**: `tests/e2e/tier1-feature-coverage.test.ts:1086-1089`.
- **Why**: `PROJECT.md § Feature Inventory` (F5) requires `PUT /indicators/:indicatorId` itself to trigger `recomputeOkrCascadeForCompany` (and `server/routes.ts:1433-1484` syncs linked metric goals). Calling `api.updateGoal` masks any regression where `PUT /indicators/:id` fails to sync the linked goal or recompute the objective cascade.
- **Suggestion**: Remove line 1087 (`await api.updateGoal(...)`) and assert both `kr.targetValue === 160` and `O1.progressPercent === 50` directly from `PUT /indicators/:id`.

#### [Major] Finding 4 — Weakened / false-positive test in `T1-A2-02`
- **What**: `T1-A2-02` conditionally selects an unlabelled `.locator('[role="combobox"]').first()` and never asserts `goalType` or `progressSource` or UI rendering.
- **Where**: `tests/e2e/tier1-feature-coverage.test.ts:339-352`.
- **Why**: Currently `T1-A2-02` passes against unimplemented M2 (`F8`) because it only asserts `created.objectiveId === objRes.data.id`, and `.first()` is brittle once M2 adds 4-type selection alongside `ResponsibleSelect` (which also uses `role="combobox"`).
- **Suggestion**: Locate the type/source combobox by label (`/Tipo de meta|Cálculo de progresso/i`), assert `created.goalType === 'target_percent'` (or `progressSource === 'activities'`), and assert `KR Implantação CRM` appears under `Expandir Receita Recorrente` in Objectives and in `/metas` showing the parent Objective.

#### [Major] Finding 5 — Missing UI creation & edition coverage for 3 of 4 Goal Types (`AC1` / `F10`)
- **What**: `T1-A3-02` (`decrease`), `T1-A3-03` (`task_indicator` `targetActionId`), `T1-A3-04` (`task_indicator` `targetTaskCount`), and `T1-A3-05` (`target_percent`) all create and update Goals strictly via `api.createGoal`/`api.updateGoal`. Zero tests edit a Goal via `/metas` UI.
- **Where**: `tests/e2e/tier1-feature-coverage.test.ts:639-846` (and across `tier2`–`tier4`).
- **Why**: `ORIGINAL_REQUEST.md` (`AC1`) explicitly requires *"Criação e edição de Metas (KRs) suportam aumentar (adição), diminuir (redução), alcançar indicador de tarefa específico e alcançar porcentagem específica, persistindo corretamente no backend e após recarregamento da página"*, and `spec_miner/handoff.md` specified Browser + API for `T1-A3-02`, `T1-A3-03`, and `T1-A3-05`. Testing only `increase` creation in the UI leaves the `GoalsModule.tsx` 4-type form and edit modal largely unverified.
- **Suggestion**: Update `T1-A3-02`..`T1-A3-05` so each of the 4 goal types (`decrease`, `task_indicator` with `targetActionId`/`targetTaskCount`, and `target_percent`) is created or edited through the `/metas` UI modal and verified after `page.reload()`.

#### [Minor] Finding 6 — Additional test precision & traceability gaps
- **`T1-A2-06`** (`tier1-feature-coverage.test.ts:544-567`): Creates `KR Orfao Mapa` (`objectiveId: null`) but never asserts it renders on `/bsc` Cascade Map (`PROJECT.md` F8).
- **`T2-A6-01`** (`tier2-boundary-corner.test.ts:1127-1156`): Titled *"Objective with 0 Linked Goals & 0 Tasks"*, yet creates a linked Goal `KR Sem Filhos` (so `obj` has 1 Goal, 0 Tasks) and does not assert any empty-state message inside the modal. Use a direct `orphanAction` (`goalId: null, objectiveId: obj.id`) to test an Objective with truly `0` Goals, and assert empty-state rendering.
- **`T2-A2-04`** (`tier2-boundary-corner.test.ts:358-406`): Tests `-5`, `'xyz'`, `0`, but does not test a non-existent positive foreign key (e.g., `objectiveId: 999999` or `goalId: 999999`).
- **Upstream handoff inaccuracy (`r1_4`)**: `teamwork_test_writer_e2e_r1_4/handoff.md` claimed `T2-A3-06` failed because `invalid goalType` returned `201`; in fact `invalid_type` returned `400` (passed) and line 686 (`targetPercent: 0`) returned `201`.

### Adversarial Challenge Summary

**Overall risk assessment**: **HIGH** (until test-side selector bugs and masked/missing UI assertions are fixed, passing the suite in M4 could yield false confidence on `AC1`, `F5`, `F8`, `F10`, and `F11`, or fail spuriously on `T1-A2-03` and `T3-05`).

- **Strengths verified**:
  - Zero internal imports (`src/`, `server/`), zero direct SQLite assertions, complete `/tmp` isolation (`BPH_DB_PATH=/tmp/bph_e2e_*.sqlite`), deterministic teardown, `./data/bph.sqlite` checksum preserved (`03dfea...`).
  - `TEST_INFRA.md` and `tests/e2e/helpers/{api,browser,server}.ts` are clean, well-structured, and aligned with `PROJECT.md § Interface Contracts` (`GoalType`, `targetPercent`, `targetTaskCount`, `targetActionId`, `linkedActionsSummary`, `currentValue = null`, `done -> in_progress`).
  - All 81 test cases execute cleanly in ~4.4 min without hanging, and `T1-A1-01..05` + `T2-A1-01..05` pass 10/10.

---

## 3. Caveats

- `E2E_SERVER_MODE=production` (`npm run build` + Express serving `dist/`) was not executed in this review turn (per `SCOPE.md`, production mode gate runs in M4 after M1–M3 completion).
- Only `T[12]-A1-0[1-5]`, `T2-A3-0[1-6]`, `T1-A2-02`, `T1-A2-03`, and `T1-A2-04` were re-executed by Reviewer 1; full 81-test baseline counts were cited from `r1_4` and spot-checked.

---

## 4. Conclusion

**Verdict: REQUEST_CHANGES**

While the E2E infrastructure (`TEST_INFRA.md`, `helpers/server.ts`, `helpers/browser.ts`, `helpers/api.ts`), exact test counts (`33 + 32 + 10 + 6 = 81`), and opaque-box isolation are sound, the test suite currently contains **5 actionable test-side defects / coverage gaps**:
1. `T1-A2-03` (`tier1-feature-coverage.test.ts:383`) requires literal `+` in an SVG-icon button's accessible name.
2. `T3-05` (`tier3-pairwise-combinations.test.ts:368`) uses invalid CSS regex syntax `[aria-label*="Meta|Key Result"]` and omits the contextual creation check.
3. `T1-A4-05` (`tier1-feature-coverage.test.ts:1087`) masks `PUT /indicators/:id` cascade propagation by immediately calling `api.updateGoal`.
4. `T1-A2-02` (`tier1-feature-coverage.test.ts:340-352`) uses an unlabelled conditional combobox selector and omits `goalType`/`progressSource` assertions.
5. `T1-A3-02`..`T1-A3-05` skip `/metas` UI creation and editing for `decrease`, `task_indicator`, and `target_percent`, leaving `AC1`'s UI creation/edition requirement uncovered for 3 of the 4 goal types.

These must be corrected in `tests/e2e/**` before approving the E2E suite for M4 gating. (Additionally, M1 should address `T2-A3-06` line 686 where `targetPercent: 0` returns `201` instead of `400`).

---

## 5. Verification Method

After the Test Writer addresses Findings 1–6 in `tests/e2e/**`, verify with:
1. `./node_modules/.bin/tsc --noEmit` (exit `0`).
2. `grep -rnE "from ['\"](\.\./|\.\./\.\./)*(src|server)/|better-sqlite3|sqlite3|bph\.sqlite" tests/e2e/` (zero matches).
3. `grep -nE 'locator\([^)]*\|[^)]*\)' tests/e2e/*.ts` (zero matches for `|` inside CSS attribute selectors).
4. `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T[12]-A1-0[1-5]:" tests/e2e/tier1-feature-coverage.test.ts tests/e2e/tier2-boundary-corner.test.ts` (`10/10` pass).
5. `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx tests/e2e/run-all.ts` (all 81 tests execute cleanly; remaining failures strictly attributable to unimplemented M2/M3 or M1 `T2-A3-06`).
6. Confirm `shasum -a 256 ./data/bph.sqlite` remains `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2` and `/tmp/bph_e2e_*.sqlite*` is clean.

**Invalidation condition**: Any modification to `tests/e2e/**` or `TEST_INFRA.md` requires re-running steps 1–6.
