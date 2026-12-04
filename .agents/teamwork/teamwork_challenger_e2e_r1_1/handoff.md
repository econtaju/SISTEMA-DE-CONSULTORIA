# Empirical Challenge Handoff — Challenger 1 (`teamwork_challenger_e2e_r1_1`)

Verdict: CHALLENGE_FOUND

- **Handoff Type**: Hard
- **Date**: 2026-12-04T01:08:30Z
- **Scope**: Empirical stress-test of `tests/e2e/tier1-feature-coverage.test.ts`, `tests/e2e/tier2-boundary-corner.test.ts`, and `tests/e2e/helpers/api.ts` against `PROJECT.md § Interface Contracts`

---

## 1. Observation

1. **Baseline SQLite & Teardown Integrity**:
   - Pre-run `shasum -a 256 ./data/bph.sqlite`: `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`.
   - Post-run `shasum -a 256 ./data/bph.sqlite`: `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2` (identical).
   - Post-run `ls -la /tmp/bph_e2e*`: only `/tmp/bph_e2e_runner` (`playwright-core` cache) remained; zero `.sqlite`, `-wal`, `-shm`, or `.lock` files left behind.
   - Post-run `lsof -i :3199`: exit `1` (`PORT_3199_FREE`).

2. **Targeted E2E Empirical Executions (`E2E_SERVER_MODE=dev`)**:
   - `T[12]-A1-0[1-5]:` (`tier1-feature-coverage.test.ts` + `tier2-boundary-corner.test.ts`): **10/10 passed** (`9225.9ms`, exit `0`).
   - `T1-A2-0[1-6]:` (`tier1-feature-coverage.test.ts`): **2/6 passed, 4/6 failed** (`34526.9ms`, exit `1`):
     - `T1-A2-01` failed at `tier1-feature-coverage.test.ts:291:14`: `Expected exactly 1 "Identidade & Objetivos" item in sidebar, found 2` (`actual: 2, expected: 1`).
     - `T1-A2-02` passed (`1573.5ms`).
     - `T1-A2-03` failed at `tier1-feature-coverage.test.ts:385:24`: `Timeout 8000ms exceeded — waiting for getByRole('button', { name: /\+\s*(Nova atividade|Criar Tarefa)/i }).first()`.
     - `T1-A2-04` failed at `tier1-feature-coverage.test.ts:460:55`: `waiting for getByText(/KR Capacitacao/i).first() to be visible` (M3 F11 not yet implemented).
     - `T1-A2-05` passed (`2373.3ms`).
     - `T1-A2-06` failed at `tier1-feature-coverage.test.ts:565:59`: `waiting for getByText('Obj Sem Perspectiva').first() to be visible` (M2 F8 not yet implemented).
   - `T1-A3-0[2-6]:|T1-A4-0[1-6]:|T1-A5-0[1345]:` (`tier1-feature-coverage.test.ts`):
     - Run 1: **15/15 passed** (`6786.8ms`, exit `0`).
     - Run 2 (determinism check): **15/15 passed** (`6762.6ms`, exit `0`).
   - `T2-A2-0[1-5]:|T2-A3-0[1-6]:|T2-A4-0[1-6]:|T2-A5-0[1-4]:` (`tier2-boundary-corner.test.ts`): **19/21 passed, 2/21 failed** (`12270.6ms`, exit `1`):
     - `T2-A2-02` failed at `tier2-boundary-corner.test.ts:314:56`: `waiting for getByText('Acao Direta Orfa').first() to be visible` (M2 F8 not yet implemented).
     - `T2-A3-06` failed at `tier2-boundary-corner.test.ts:686:12`: `actual: 201, expected: 400` on `zeroPct` (`goalType: 'target_percent', targetPercent: 0, targetValue: 100`).

3. **Direct Code Inspection Observations (New Findings Beyond Reviewer 1)**:
   - `src/modules/AppShell.tsx:254-319` + `src/modules/BscModule.tsx:71-73, 591, 753`:
     - Currently `AppShell.tsx` omits `'strategy'` from `cascadeKeys`, so `usarBsc === true` renders `Identidade & Objetivos` **twice** in the sidebar: first `'strategy'` (`/estrategia` → `BscModule` `planning` tab, which has literal text `+ KR` at `BscModule.tsx:753`), and second `'bsc-map'` (`/bsc` → `BscModule` `map` tab, which has `<Plus className="w-3 h-3" /> Novo Key Result` at `BscModule.tsx:591` — accessible name `"Novo Key Result"` with NO `+` character).
     - Meanwhile `tests/e2e/tier1-feature-coverage.test.ts:330-332` (`T1-A2-02`) queries `page.getByRole('button', { name: /\+\s*(Novo Key Result|Criar Meta|KR)/i }).first()`.
   - `tests/e2e/tier1-feature-coverage.test.ts:1092-1131` (`T1-A4-06`):
     - `obj1` creates `createGoal: { name: 'KR Inline', initialValue: 0, targetValue: 100, direction: 'higher_better' }` and `createActionTitle: 'Acao Inline'` (`todo`, `0%`), and never asserts `obj1.progressPercent` or `createdGoal.status`; `obj2` has zero goals/actions before `deleteObjective`.
   - `tests/e2e/tier2-boundary-corner.test.ts:888-895` (`T2-A4-05`):
     - Line 888 deletes `a1` (`done`), driving `kr.currentValue` and `obj.progressPercent` to `0`. Line 892 then deletes `kr` and line 894 asserts `obj.progressPercent === 0`.
   - `tests/e2e/tier2-boundary-corner.test.ts:442-445` (`T2-A2-05`):
     - Line 442 clears `goalId: null` via `PUT /action-plans/:id`; line 444 asserts `upd.data.goalId === null`, without asserting `upd.data.objectiveId === null` (`server/routes.ts:5002-5007`).
   - `tests/e2e/tier1-feature-coverage.test.ts:723` (`T1-A3-03`):
     - `assert.equal(found.linkedActionsSummary?.progressPercent ?? found.currentValue, 50);` falls back to `found.currentValue` if `linkedActionsSummary.progressPercent` is `undefined`.
   - `tests/e2e/tier1-feature-coverage.test.ts:280-313` (`T1-A2-01`):
     - Checks `identityButtons === 1` for `usarBsc=true` and clicks routes individually without checking sequential sidebar DOM order (`Identidade & Objetivos` → `Metas` → `Planos de ação`) or `usarBsc=false` sidebar uniqueness.
   - `server/routes.ts:4195` & `3640-3643, 3682-3689`:
     - `goalSchema` uses `targetPercent: z.number().finite().min(0).max(100).nullable().optional()`, and `normalizeGoalTypeConfig` treats `targetPercent <= 0` as `null` and falls back to `targetValue` (`100`), returning `201` on `targetPercent: 0` instead of `400`.

---

## 2. Logic Chain

### Challenge Summary

**Overall risk assessment**: **HIGH** (1 new masked false-negative test bug will break on compliant M2; 4+ weak/masked assertions give false positives on backend cascade/reparenting behavior).

### Challenges (Beyond Reviewer 1)

#### [Critical] Challenge 1 — Masked False-Negative Selector Bug in `T1-A2-02` (`tier1-feature-coverage.test.ts:331`)
- **Assumption challenged**: `T1-A2-02` currently passes (`1573ms`), so its button selector `/\+\s*(Novo Key Result|Criar Meta|KR)/i` is valid for M2.
- **Attack scenario**: `T1-A2-02` creates a company with `usarBsc: true` and calls `navigateSidebar(page, /Identidade & Objetivos/i)`. Today, `T1-A2-01` proves there are **2** `Identidade & Objetivos` buttons in `AppShell.tsx`, and `.first()` clicks `/estrategia` (`planning` tab), where `BscModule.tsx:753` renders literal `+ KR`. Once M2 implements F7 (removing the duplicate `/estrategia` link so `Identidade & Objetivos` routes to `/bsc` `map` tab), `BscModule.tsx:591` renders `<Plus className="w-3 h-3" /> Novo Key Result`, whose accessible name is `"Novo Key Result"` (no literal `+`). `T1-A2-02` will immediately time out and fail on a 100% compliant M2!
- **Blast radius**: Blocks M4 Gate even when M2 is completely compliant (exact twin of Reviewer 1's Finding 1 on `T1-A2-03`).
- **Mitigation**: Change line 331 in `tests/e2e/tier1-feature-coverage.test.ts` to `/Novo Key Result|Criar Meta|KR/i` (no `\+\s*`), and scope it to the card/row for `'Expandir Receita Recorrente'`.

#### [High] Challenge 2 — False-Positive / No-Op Cascade Assertion in `T1-A4-06` (`tier1-feature-coverage.test.ts:1092-1131`)
- **Assumption challenged**: `T1-A4-06` verifies that `POST /bsc/objectives` (with `createGoal` / `createActionTitle`) and `DELETE /bsc/objectives/:id` trigger `recomputeOkrCascadeForCompany` (D4 / F5).
- **Attack scenario**: `obj1` creates a `metric` goal with `initialValue: 0, targetValue: 100` (`progressPercent = 0`) and `createActionTitle` (`todo`, `0%`), and never reads `obj1.progressPercent`. `obj2` has no goals or actions, so `DELETE /bsc/objectives/:id` has nothing to recompute. Even if `recomputeOkrCascadeForCompany` were removed from both endpoints, `T1-A4-06` would still pass 100%.
- **Blast radius**: Regression in `POST /bsc/objectives` cascade computation goes undetected.
- **Mitigation**: Pass `progressSource: 'activities'` (or non-zero `currentValue` / mark created action `done` or pair with `createGoal: { initialValue: 0, currentValue: 50, targetValue: 100 }` or activity goal) and assert `obj1.progressPercent` in `GET /bsc`.

#### [High] Challenge 3 — False-Positive / No-Op `DELETE /goals/:id` Recompute Assertion in `T2-A4-05` (`tier2-boundary-corner.test.ts:888-895`)
- **Assumption challenged**: `T2-A4-05` verifies that `DELETE /goals/:id` triggers `recomputeOkrCascadeForCompany`.
- **Attack scenario**: Line 888 deletes `a1`, which already drops `kr` and `obj` to `progressPercent === 0`. Line 892 then deletes `kr` and line 894 asserts `obj.progressPercent === 0`. Because `obj` was already `0`, removing `recomputeOkrCascadeForCompany` from `DELETE /goals/:id` leaves `obj.progressPercent === 0` and `T2-A4-05` still passes.
- **Blast radius**: Regression where deleting a non-zero Goal leaves stale non-zero `progress_percent` on its parent Objective goes undetected.
- **Mitigation**: Create a second goal `kr2` (or keep `kr` at `50%` before `deleteGoal`), or delete a `100%` goal while a `0%` goal remains, asserting the objective transitions `50 -> 0` (or `50 -> 100` via orphan action) directly from `DELETE /goals/:id`.

#### [Medium] Challenge 4 — Incomplete Detach Assertion in `T2-A2-05` (`tier2-boundary-corner.test.ts:442-445`) & Fallback Mask in `T1-A3-03` (`tier1-feature-coverage.test.ts:723`)
- **Assumption challenged**: `T2-A2-05` verifies clearing `goalId` clears inherited `objectiveId`, and `T1-A3-03` verifies `linkedActionsSummary.progressPercent`.
- **Attack scenario**:
  - In `T2-A2-05`, `upd.data.objectiveId` is never asserted to be `null`, and because `kr` still exists on `obj`, `obj.progressPercent` stays `0` even if `a1.objectiveId` remained `obj.id` (`server/routes.ts:5002-5007` regression undetected).
  - In `T1-A3-03:723`, `found.linkedActionsSummary?.progressPercent ?? found.currentValue` passes even if `linkedActionsSummary.progressPercent` is `undefined`.
- **Mitigation**: Add `assert.equal(upd.data.objectiveId, null)` in `T2-A2-05:444`, and remove `?? found.currentValue` in `T1-A3-03:723`.

#### [Medium] Challenge 5 — Weak Sequential Order Check in `T1-A2-01` & Unverifiable D3 Symptom in `T2-A4-04`
- **Assumption challenged**: `T1-A2-01` proves sequential sidebar order `Objetivos → Metas → Planos de Ação`.
- **Attack scenario**: `T1-A2-01` only checks `identityButtons === 1` (for `usarBsc=true`) and clicks each button independently; swapping `Planos de ação` above `Metas` or duplicating `Identidade & Objetivos` when `usarBsc=false` would still pass. Also `T2-A6-01` (`tier2-boundary-corner.test.ts:1127-1156`) claims `0 Linked Goals` while creating a linked Goal `KR Sem Filhos` and clicking it on `/metas` (to test `0` Goals, the direct `orphanAction` must be clicked from `/planos-de-acao`).
- **Mitigation**: Assert sequential DOM index order (`strategy/bsc-map` < `goals` < `actions`) in `T1-A2-01` and check `usarBsc=false` too; fix `T2-A6-01` to use an `orphanAction` on `/planos-de-acao` + empty-state check inside the modal.

### Mathematical & State-Transition Audit Results (`PROJECT.md § Interface Contracts`)

- **Rounding & clamping (`0..100`)**: Verified exact in `T1-A3-04` (`150/4 = 37.5 -> 38`, `atencao`), `T1-A4-04` (`(100+40)/2 = 70`, `70/80 = 87.5 -> 88`), `T2-A3-05` (`100/80 = 125 -> 100`), `T2-A4-06` (`round(100/3)=33`, `round(201/3)=67`, `(33+67)/2=50`).
- **`targetPercent` (`1..100`)**: Math exact in `T1-A3-05`, `T1-A4-04`, `T2-A3-05`. On boundary validation (`T2-A3-06` line 686), `targetPercent: 0` currently returns `201` because `server/routes.ts:4195` uses `.min(0)` and `normalizeGoalTypeConfig` silently falls back to `100` — genuine M1 validation defect caught by Tier 2.
- **`targetTaskCount` & `targetActionId`**: Exact in `T1-A3-03`, `T1-A3-04`, `T2-A3-06` (deleted `targetActionId` fallback to `activitiesAvgPercent`).
- **`currentValue = null`, `orphanActions`, `done -> in_progress`, `linkedActionsSummary`**: Exact in `T2-A3-04`, `T2-A5-02`, `T2-A2-01`, `T2-A2-02`, `T2-A4-01`, `T2-A4-02`, `T1-A5-01..05`.

### Stress Test Results

- `T[12]-A1-0[1-5]:` → `10/10` pass (`9.2s`) → **PASS**
- `T1-A2-0[1-6]:` → `2/6` pass (`T1-A2-01` fails on duplicate sidebar; `T1-A2-02` passes via masked `/estrategia` `+ KR` bug; `T1-A2-03` fails on `\+\s*`; `T1-A2-04`/`06` fail on pending M3/M2) → **CHALLENGE CONFIRMED**
- `T1-A3-0[2-6]:|T1-A4-0[1-6]:|T1-A5-0[1345]:` (x2) → `15/15` pass both runs (`6.7s`) → **PASS (Deterministic)**
- `T2-A2..A5` (`21` tests) → `19/21` pass (`T2-A2-02` pending M2; `T2-A3-06` M1 `targetPercent: 0` returns `201`) → **PASS / M1 DEFECT CONFIRMED**
- Clean teardown (`/tmp/bph_e2e*`, port `3199`, `./data/bph.sqlite` sha256) → **PASS**

### Unchallenged Areas

- `E2E_SERVER_MODE=production` (`npm run build` + `dist/`) — deferred to M4 Gate per `SCOPE.md`.
- Full execution of Tier 3 & Tier 4 (Challenger 2 scope).

---

## 3. Caveats

- `T1-A3-01` and `T1-A5-02` were audited statically rather than executed because their target M3 UI (`Tipo de meta` selector and Drawer linked-tasks contribution section in `GoalsModule.tsx`) is still `PLANNED`.
- `T1-A6-01..05` and `T2-A6-01..05` were audited statically because `ParentItemDetailModal` (M2 F9) is still `PLANNED`.

---

## 4. Conclusion

**Verdict: CHALLENGE_FOUND**

Beyond confirming all 5 test-side findings from Reviewer 1 (and M1's `T2-A3-06` `targetPercent: 0` bug), empirical stress-testing uncovered **1 critical masked false-negative test bug** and **4+ false-positive / weak assertions** in Tiers 1 & 2:
1. **`T1-A2-02` (`tier1-feature-coverage.test.ts:331`)** uses `/\+\s*(Novo Key Result|Criar Meta|KR)/i`, which only passes today because pre-M2 `AppShell.tsx` has the duplicate `/estrategia` button (`planning` tab `+ KR`). Once M2 fixes F7, `BscModule.tsx:591` renders `<Plus /> Novo Key Result` (no literal `+`) and `T1-A2-02` will spuriously fail.
2. **`T1-A4-06` (`tier1-feature-coverage.test.ts:1092-1131`)** asserts `0%` defaults without testing non-zero cascade propagation on `POST /bsc/objectives` or `DELETE /bsc/objectives/:id`.
3. **`T2-A4-05` (`tier2-boundary-corner.test.ts:888-895`)** reduces `obj.progressPercent` to `0` before calling `deleteGoal`, turning the `DELETE /goals/:id` cascade assertion into a `0 -> 0` no-op.
4. **`T2-A2-05` (`tier2-boundary-corner.test.ts:444`)** omits `assert.equal(upd.data.objectiveId, null)` when clearing `goalId`.
5. **`T1-A3-03` (`tier1-feature-coverage.test.ts:723`)** masks `undefined` via `?? found.currentValue`, and **`T1-A2-01` (`tier1-feature-coverage.test.ts:287-309`)** omits sequential sidebar DOM order assertion.

On the positive side, all implemented M1 cascade/math formulas in Tiers 1 & 2 match `PROJECT.md § Interface Contracts` exactly and execute deterministically with zero `/tmp`, port `3199`, or `./data/bph.sqlite` pollution.

---

## 5. Verification Method

After the Test Writer resolves Reviewer 1's findings and Challenges 1–5 above:
1. Run `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A2-0[1-6]:" tests/e2e/tier1-feature-coverage.test.ts` (verify `T1-A2-02` and `T1-A2-03` no longer fail on `\+\s*` selector regexes).
2. Run `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A3-0[2-6]:|T1-A4-0[1-6]:|T1-A5-0[1345]:" tests/e2e/tier1-feature-coverage.test.ts` (`15/15` pass).
3. Run `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A2-0[1-5]:|T2-A3-0[1-6]:|T2-A4-0[1-6]:|T2-A5-0[1-4]:" tests/e2e/tier2-boundary-corner.test.ts` (verify `T2-A4-05` transitions from non-zero `>0` to `0` on `deleteGoal`, `T2-A2-05` asserts `objectiveId === null`).
4. Verify clean state: `ls -la /tmp/bph_e2e*`, `lsof -i :3199`, and `shasum -a 256 ./data/bph.sqlite` equals `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`.

**Invalidation condition**: Any edits to `tests/e2e/**`, `server/routes.ts`, or `src/modules/**` require re-running steps 1–4.
