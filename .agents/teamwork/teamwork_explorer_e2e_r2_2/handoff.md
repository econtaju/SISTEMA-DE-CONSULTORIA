# Handoff Report — Iteration 2 Explorer 2 (`teamwork_explorer_e2e_r2_2`)

- **Handoff Type**: Hard
- **Date**: 2026-12-04T01:22:00Z
- **Scope**: Remediation blueprint for `tests/e2e/tier2-boundary-corner.test.ts`, `tests/e2e/helpers/browser.ts`, and `tests/e2e/helpers/server.ts` based on Iteration 1 Reviewer & Challenger findings.

**Executive Summary**: Verified all 7 remediation targets against `server/routes.ts`, `server/dal/index.ts`, `server/db.ts`, `server/env.ts`, `server/app.ts`, `src/utils/okrCascadeEngine.ts`, and `PROJECT.md § Interface Contracts`. Two test assertions (`T2-A2-04` non-existent positive FKs `999999` and `T2-A3-06` `targetPercent: 0 === 400`) expose real backend validation defects in `server/routes.ts` (uncaught SQLite `FOREIGN KEY constraint failed` returning HTTP 500, and `.min(0)` silently coercing `0` to `100` with HTTP 201) and MUST stay strict for M4 remediation; meanwhile, `T2-A2-05`, `T2-A4-05`, `T2-A6-01`, `helpers/browser.ts`, and `helpers/server.ts` require concrete test/harness fixes (including process-group signal teardown in `server.ts` because `tsx` spawns a child `node` process).

---

## 1. Observation

1. **`T2-A2-04` (`tests/e2e/tier2-boundary-corner.test.ts:358-406`) vs `server/routes.ts`, `server/dal/index.ts`, `server/db.ts`, `server/app.ts`**:
   - `tests/e2e/tier2-boundary-corner.test.ts:358-385` currently tests `objectiveId: -5`, `objectiveId: 'xyz'`, `goalId: 0`, and `title: 'A'`, with zero tests for non-existent positive foreign keys (`objectiveId: 999999`, `goalId: 999999`).
   - `server/dal/index.ts:24`: `db.exec('PRAGMA foreign_keys = ON;');`.
   - `server/db.ts:232` (`goals`): `objective_id INTEGER DEFAULT NULL REFERENCES strategic_objectives(id) ON DELETE SET NULL`.
   - `server/db.ts:291,293` (`action_plans`): `objective_id INTEGER DEFAULT NULL REFERENCES strategic_objectives(id) ON DELETE SET NULL`, `goal_id INTEGER DEFAULT NULL REFERENCES goals(id) ON DELETE SET NULL`.
   - `server/routes.ts:4174` (`goalSchema`): `objectiveId: z.number().int().positive().nullable().optional().default(null)`. `POST /goals` (`4209-4314`) and `PUT /goals/:id` (`4318-4575`) perform **zero** existence/ownership query on `strategic_objectives` before `INSERT`/`UPDATE`.
   - `server/routes.ts:4807,4811` (`actionSchema`): `objectiveId` and `goalId` use `z.number().int().positive().nullable().optional().default(null)`. `POST /action-plans` (`4850-4888`) calls `resolveGoalObjectiveId(companyId, d.goalId)` (`server/okrCascadeService.ts:12-22`), which returns `null` when `goalId` is not found, and then inserts raw `d.goalId` / `effectiveObjectiveId` into `action_plans`.
   - `server/app.ts:96-105`: uncaught errors from `asyncHandler` return HTTP `500`. Thus, `objectiveId: 999999` / `goalId: 999999` triggers SQLite `FOREIGN KEY constraint failed` → **HTTP 500** (`ApiClient.request` at `tests/e2e/helpers/api.ts:159-162` strictly fails on `status >= 500`).

2. **`T2-A2-05` (`tests/e2e/tier2-boundary-corner.test.ts:424-452`) vs `server/routes.ts:4850-4851, 4983-5008`**:
   - `tier2:424-431` creates `a1` with `{ goalId: kr.id }` (omitting `objectiveId`). `server/routes.ts:4850-4851` resolves `effectiveObjectiveId = obj.id`.
   - `tier2:442-444` calls `api.updateActionPlan(company.id, a1.id, { goalId: null })` and only asserts `assert.equal(upd.data.goalId, null)`.
   - `server/routes.ts:4991-5008`: when `hasField('goalId')`, `nextGoalId === null`, `!hasField('objectiveId')`, and `prevGoalId != null`, it queries `prevGoalObjId = await resolveGoalObjectiveId(companyId, prevGoalId)` and clears `nextObjectiveId = null` when `nextObjectiveId === prevGoalObjId`. `mapActionRow` (`4722`) returns `objectiveId: r.objective_id ?? null`.

3. **`T2-A4-05` (`tests/e2e/tier2-boundary-corner.test.ts:857-895`) vs `src/utils/okrCascadeEngine.ts:251-296` & `server/routes.ts:4686-4699`**:
   - `tier2:888` calls `deleteActionPlan(company.id, a1.id)`, dropping `kr.currentValue` and `obj.progressPercent` from `50` to `0` (`a2` remains at `todo`, `0%`).
   - `tier2:892-894` then calls `deleteGoal(company.id, kr.id)` and asserts `obj.progressPercent === 0` — a `0 -> 0` no-op.
   - `server/routes.ts:4692-4696` archives `goals` (`archived_at = datetime('now')`) without touching `action_plans.objective_id`. Per `src/utils/okrCascadeEngine.ts:258-260`, any surviving action with `objectiveId === obj.id` and archived `goalId` becomes an `orphanAction` if `keyResults.length === 0`.

4. **`T2-A6-01` (`tests/e2e/tier2-boundary-corner.test.ts:1127-1156`) vs `teamwork_explorer_m2_r1_3/handoff.md:170-175`**:
   - `tier2:1130-1140` creates `kr` (`KR Sem Filhos`) with `objectiveId: obj.id` and clicks `Obj Vazio Modal` on `/metas` (`tier2:1146-1148`). Thus `obj` actually has **1 linked Goal**, not `0`.
   - `T1-A6-04` (`tier1-feature-coverage.test.ts:1468-1495`) proves the opaque-box flow for an Objective with 0 Goals: create an orphan action (`objectiveId: obj.id, goalId: null`), open `/planos-de-acao`, and click `page.getByRole('button', { name: /Obj .../i }).first()`.
   - `teamwork_explorer_m2_r1_3/handoff.md:170-175` specifies that when `summary.keyResults.length === 0`, `ParentItemDetailModal` displays an explicit empty-state message for linked Goals/KRs alongside `summary.orphanActions` (and consolidated progress `0%` when orphan action is `todo` 0%).

5. **`T2-A3-06` (`tests/e2e/tier2-boundary-corner.test.ts:679-686`) vs `PROJECT.md:96`, `src/utils/okrCascadeEngine.ts:173-179`, `server/routes.ts:3640-3643, 3682-3689, 3736, 4195`**:
   - `PROJECT.md:96`: `targetX = goal.targetPercent ?? (goal.targetValue > 0 ? goal.targetValue : 100) (clamp 1..100 se > 0)`.
   - `src/utils/okrCascadeEngine.ts:173-179`: clamps `targetX` to `1..100` (`Math.max(1, Math.min(100, rawTarget))`), dividing by `targetX`.
   - `teamwork_spec_miner_e2e_r1_3/handoff.md:109, 219`: explicitly specifies `Invalid numeric ranges / targetPercent <= 0 rejected with 400 in API/UI validation`.
   - `server/routes.ts:4195` (`goalSchema`) and `3736` (`objectiveSchema.createGoal`) currently declare `targetPercent: z.number().finite().min(0).max(100).nullable().optional()`, and `normalizeGoalTypeConfig` (`3640-3643, 3682-3689`) coerces `targetPercent <= 0` to `null` and falls back to `targetValue` (`100`), causing `zeroPct` (`targetPercent: 0`) to return `201` with `targetPercent: 100` instead of `400`.

6. **`tests/e2e/helpers/browser.ts:85-124`**:
   - `acquireInstallLock` (`85-97`) calls `fs.mkdirSync(lockDir)` and retries every `250ms` until `deadline = Date.now() + 90_000` on `EEXIST`. It stores no owner PID or timestamp and never recovers stale locks left behind by `SIGKILL`.
   - `loadPlaywright` (`118-122`) unconditionally runs `fs.rmSync(lockDir, { recursive: true, force: true })` in `finally`.

7. **`tests/e2e/helpers/server.ts:241-310`**:
   - `spawnInstance` (`241-260`) spreads `...process.env` without overriding `VERCEL: ''`. In `server/env.ts:79,81,92`, `isVercel = Boolean(process.env.VERCEL)`, and `server/okrCascadeService.test.ts:20` explicitly sets `process.env.VERCEL = ''`.
   - Empirical process probe (`./node_modules/.bin/tsx -e "console.log('pid=' + process.pid + ' ppid=' + process.ppid)"` from shell `$$ = 9456`) returned `pid=9459 ppid=9457`, proving `tsx` spawns a child `node` process (`9459`).
   - `tests/e2e/helpers/server.ts:262-266` spawns `tsx` without `detached: true` / process-group signaling, and `cleanupOnSignal` (`285-297`) calls `activeChild.kill('SIGKILL')` synchronously followed immediately by `cleanupSqliteFiles(dbPath, backupDir)` without awaiting child/grandchild termination.

---

## 2. Logic Chain

1. **Item 1 (`T2-A2-04`)**: From Observation 1, adding `objectiveId: 999999` (`POST /goals`) and `goalId: 999999` / `objectiveId: 999999` (`POST /action-plans`) tests an unhandled boundary in `server/routes.ts`. Because `PRAGMA foreign_keys = ON` (`server/dal/index.ts:24`) enforces FK constraints on `goals.objective_id` and `action_plans.{goal_id,objective_id}`, `server/routes.ts` must validate existence and `company_id` scope before `INSERT`/`UPDATE` (returning `400` or `404`), otherwise SQLite throws and `server/app.ts:99` returns `500`. Keeping `assert.ok([400, 403, 404].includes(res.status))` in `T2-A2-04` enforces zero `5xx` and catches this real backend bug for M4 remediation.
2. **Item 2 (`T2-A2-05`)**: From Observation 2, `server/routes.ts:4991-5008` explicitly clears `objectiveId` to `null` when `goalId: null` is passed without an explicit `objectiveId` and the action had inherited its `objectiveId` from that goal. Asserting `assert.equal(a1.objectiveId, obj.id)` after creation and `assert.equal(upd.data.objectiveId, null)` at `tier2:445` closes the masked-regression gap.
3. **Item 3 (`T2-A4-05`)**: From Observation 3, keeping `a2` at `0%` after `deleteActionPlan(a1)` leaves `obj` at `0%`, making `deleteGoal(kr.id)` a `0 -> 0` no-op. Furthermore, simply setting `a2` to `100%` before `deleteGoal(kr.id)` would turn `a2` into a `100%` orphan action (`100 -> 100` no-op). Adding a second goal `kr2` (`increase`, `metric`, `100%`, `objectiveId: obj.id`) after `deleteActionPlan(a1)` sets `obj.progressPercent === 50`. Then `deleteGoal(kr.id)` deterministically transitions `obj` **`50 -> 100`** (`status: 'concluido'`), and `deleteGoal(kr2.id)` deterministically transitions `obj` **`100 -> 0`** (`status: 'nao_iniciado'` with `a2` at `0%` as orphan action). Zero no-op transitions remain.
4. **Item 4 (`T2-A6-01`)**: From Observation 4, replacing `createGoal` with a direct orphan action (`goalId: null, objectiveId: obj.id, status: 'todo', completionPercent: 0`) ensures `obj` truly has **0 linked Goals**, exercises opening `ParentItemDetailModal` from `/planos-de-acao` (`T1-A6-04` pattern), and verifies both the direct action rendering and the explicit empty-state text for 0 linked Goals inside `ParentItemDetailModal`.
5. **Item 5 (`T2-A3-06`)**: From Observation 5, `targetPercent: 0` is outside the valid domain `1..100` (`targetX` cannot be `0` without division by zero). Silently coercing `0` to `100` in `server/routes.ts:3682-3689` masks invalid user input. Therefore `assert.equal(zeroPct.status, 400)` at `tier2:686` MUST remain strict, and `server/routes.ts:4195` (and `3736`) should be flagged for M4 (change `.min(0)` to `.min(1)` on `targetPercent` — nullable/optional remains valid for non-`target_percent` goals).
6. **Item 6 (`helpers/browser.ts`)**: From Observation 6, writing `{ pid: process.pid, createdAt: Date.now() }` into `path.join(lockDir, 'owner.json')` immediately after `fs.mkdirSync(lockDir)` preserves atomic lock creation while enabling stale-lock recovery via `isPidAlive(pid)` (`ESRCH` check) and age/orphan-dir grace threshold (`5s` without `owner.json`, `120s` max lock age), eliminating 90s stalls after `SIGKILL`. Checking ownership before `rmSync` in `finally` prevents an expiring process from deleting another process's newly acquired lock.
7. **Item 7 (`helpers/server.ts`)**: From Observation 7, setting `VERCEL: ''` in `env` blocks shell `VERCEL` bleed-through into `server/env.ts:79`. Using `detached: process.platform !== 'win32'` and signaling the process group (`-child.pid`) ensures both `tsx` and its child `node` server exit cleanly without leaving an orphan listener on port `3199`. Making `onSigInt`/`onSigTerm` `await terminateChild(activeChild, 1500)` before `cleanupSqliteFiles` prevents deleting `-wal`/`-shm` while `node` is still shutting down.

---

## 3. Exact Remediation Blueprint

### 3.1 `tests/e2e/tier2-boundary-corner.test.ts`

1. **`T2-A2-04` (`lines 358-406`)**:
   - After `shortTitleAction` (line `384`), add non-existent positive FK checks (zero `5xx` enforced by `ApiClient.request` + explicit `400`/`403`/`404` status assertion):
     ```ts
     const nonExistentObjGoal = await api.createGoal(company.id, {
       name: 'Meta Obj Inexistente',
       objectiveId: 999999,
       targetValue: 100,
     });
     assert.ok(
       [400, 403, 404].includes(nonExistentObjGoal.status),
       `Expected 400/403/404 for non-existent objectiveId, got ${nonExistentObjGoal.status}`
     );

     const nonExistentGoalAction = await api.createActionPlan(company.id, {
       title: 'Acao Goal Inexistente',
       goalId: 999999,
     });
     assert.ok(
       [400, 403, 404].includes(nonExistentGoalAction.status),
       `Expected 400/403/404 for non-existent goalId, got ${nonExistentGoalAction.status}`
     );

     const nonExistentObjAction = await api.createActionPlan(company.id, {
       title: 'Acao Obj Inexistente',
       objectiveId: 999999,
     });
     assert.ok(
       [400, 403, 404].includes(nonExistentObjAction.status),
       `Expected 400/403/404 for non-existent objectiveId on action, got ${nonExistentObjAction.status}`
     );
     ```
   - **Downstream M4 Note**: This will fail with `HTTP 500 (FOREIGN KEY constraint failed)` until `server/routes.ts` validates `objectiveId` / `goalId` existence & `company_id` ownership before `INSERT`/`UPDATE` in `/goals` and `/action-plans`.

2. **`T2-A2-05` (`lines 424-446`)**:
   - After creating `a1` (line `431`), assert inherited link: `assert.equal(a1.objectiveId, obj.id);`.
   - At line `444` (immediately after `assert.equal(upd.data.goalId, null);`), add:
     ```ts
     assert.equal(upd.data.objectiveId, null);
     ```

3. **`T2-A3-06` (`line 686`)**:
   - **Keep `assert.equal(zeroPct.status, 400);` STRICT** — do NOT relax to `201`.
   - Record as M4/M1 fix target in `server/routes.ts:4195` & `3736` (`targetPercent: z.number().finite().min(1).max(100).nullable().optional()`).

4. **`T2-A4-05` (`lines 857-895`)**:
   - Keep lines `858-890` (`deleteActionPlan(a1)` transitioning `kr.currentValue: 50 -> 0` and `obj.progressPercent: 50 -> 0`).
   - Replace lines `892-894` with a deterministic non-zero → `100` → `0` goal-deletion sequence:
     ```ts
     const kr2 = (
       await api.createGoal(company.id, {
         name: 'KR Metric Keep 100',
         objectiveId: obj.id,
         goalType: 'increase',
         progressSource: 'metric',
         initialValue: 0,
         currentValue: 100,
         targetValue: 100,
       })
     ).data;
     assert.equal(
       (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)?.progressPercent,
       50
     );

     // Delete activity goal kr (0%) -> remaining metric goal kr2 (100%) drives obj 50 -> 100
     await api.deleteGoal(company.id, kr.id);
     const objAfterFirstGoalDel = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
     assert.equal(objAfterFirstGoalDel.progressPercent, 100);
     assert.equal(objAfterFirstGoalDel.status, 'concluido');

     // Delete last goal kr2 -> orphan A2 (0%) drives obj 100 -> 0
     await api.deleteGoal(company.id, kr2.id);
     const objAfterSecondGoalDel = (await api.getBsc(company.id)).data.objectives.find((o) => o.id === obj.id)!;
     assert.equal(objAfterSecondGoalDel.progressPercent, 0);
     assert.equal(objAfterSecondGoalDel.status, 'nao_iniciado');
     ```

5. **`T2-A6-01` (`lines 1127-1156`)**:
   - Remove `createGoal('KR Sem Filhos', ...)` completely.
   - Replace with a direct orphan action (`goalId: null, objectiveId: obj.id`), verify `0` linked goals via API, open from `/planos-de-acao`, and assert empty-state message inside `ParentItemDetailModal`:
     ```ts
     test('T2-A6-01: Modal for Objective with 0 Linked Goals (Direct Action Only / Empty State)', async () => {
       const company = await createTestCompany(true, 'Empresa Modal Empty');
       const obj = (await api.createObjective(company.id, { name: 'Obj Vazio Modal' })).data;
       await api.createActionPlan(company.id, {
         title: 'Acao Direta Modal Vazio',
         objectiveId: obj.id,
         goalId: null,
         status: 'todo',
         completionPercent: 0,
       });

       const linkedGoals = (await api.listGoals(company.id)).data.goals.filter((g) => g.objectiveId === obj.id);
       assert.equal(linkedGoals.length, 0);

       const { context, page, guard } = await openManagedPage(browser, server.mode);
       try {
         await loginViaUi(page, server.baseUrl, ADMIN.email, ADMIN.password);
         await selectCompanyInTopbar(page, company.tradeName);
         await navigateSidebar(page, /Planos de ação|Atividades \(5W2H\)/i);

         await page.getByRole('button', { name: /Obj Vazio Modal/i }).first().click();
         const modal = page.locator('[role="dialog"]').last();
         await modal.waitFor({ state: 'visible' });
         await modal.getByText('Obj Vazio Modal').first().waitFor({ state: 'visible' });
         await modal.getByText('Acao Direta Modal Vazio').first().waitFor({ state: 'visible' });
         await modal.getByText(/Nenhuma meta|Nenhum Key Result|Nenhum KR|Sem metas/i).first().waitFor({ state: 'visible' });
         guard.assertNoRuntimeErrors('T2-A6-01');
       } finally {
         await context.close();
       }
     });
     ```

### 3.2 `tests/e2e/helpers/browser.ts` (`lines 85-124`)

- Add `isPidAlive(pid: number)` (checking `(err as NodeJS.ErrnoException)?.code === 'EPERM'` → `true`, else `false`).
- Add `INSTALL_LOCK_STALE_MS = 120_000` and `INSTALL_LOCK_META_GRACE_MS = 5_000`.
- In `acquireInstallLock(lockDir)`:
  - On `fs.mkdirSync(lockDir)` success, immediately write `path.join(lockDir, 'owner.json')` with `{ pid: process.pid, createdAt: Date.now() }`.
  - On `EEXIST`:
    - Check `ownerFile = path.join(lockDir, 'owner.json')` and `fs.statSync(lockDir)`:
    - If `ownerFile` exists: parse `{ pid, createdAt }`; if `!isPidAlive(pid)` or `Date.now() - createdAt > INSTALL_LOCK_STALE_MS`, call `fs.rmSync(lockDir, { recursive: true, force: true })` and `continue`.
    - Else (no `ownerFile`): if `Date.now() - lockStat.mtimeMs > INSTALL_LOCK_META_GRACE_MS`, call `fs.rmSync(lockDir, { recursive: true, force: true })` and `continue`.
    - Sleep `250ms` and retry until `deadline`.
- In `loadPlaywright` `finally`: verify `owner.json` still belongs to `process.pid` (or `owner.json` absent) before calling `fs.rmSync(lockDir, { recursive: true, force: true })`.

### 3.3 `tests/e2e/helpers/server.ts` (`lines 182-310`)

1. **Child `env` (`lines 241-260`)**:
   - Explicitly add `VERCEL: '',` inside `const env: NodeJS.ProcessEnv = { ... }` so `server/env.ts:79` always resolves `isVercel = false`.
2. **Process-group spawn & teardown (`lines 182-213, 262-266, 285-310`)**:
   - Helper `killChildTree(child: ChildProcess, signal: NodeJS.Signals)`:
     - If `process.platform !== 'win32' && child.pid`: try `process.kill(-child.pid, signal)` first, then fallback to `child.kill(signal)`.
     - Else: `child.kill(signal)`.
   - In `spawn(tsxBin, ['server.ts'], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })`.
   - In `terminateChild(child, timeoutMs = 3500)`: use `killChildTree(child, 'SIGTERM')` and fallback to `killChildTree(child, 'SIGKILL')` (waiting up to `500ms` after `SIGKILL` for `'exit'` before resolving, so child `node` closes SQLite WAL handles before `cleanupSqliteFiles`).
   - In signal handlers (`285-310`):
     - Track `let cleaningUp = false;` + `if (stopped || cleaningUp) return;`.
     - Synchronous `cleanupOnSignal` (for `process.once('exit', cleanupOnSignal)`): if `activeChild && activeChild.exitCode === null`, call `killChildTree(activeChild, 'SIGKILL')`, then `releasePreferredPortLock(holdsLock)` and `cleanupSqliteFiles`.
     - Async `onSignal(code: number)` for `SIGINT` (`130`) / `SIGTERM` (`143`): set `cleaningUp = true; stopped = true; process.removeListener('exit', cleanupOnSignal);`, `await terminateChild(activeChild, 1500);`, `activeChild = null;`, `releasePreferredPortLock(holdsLock);`, `if (!options.keepTempFilesOnStop) cleanupSqliteFiles(dbPath, backupDir);`, then `process.exit(code);`.

---

## 4. Caveats

- **Read-only scope**: No files in `src/**`, `server/**`, `tests/e2e/**`, `TEST_INFRA.md`, or `package.json` were modified by this Explorer.
- **Pending M2 UI (`ParentItemDetailModal`)**: Exact Portuguese wording of the 0-Goals empty-state message in `ParentItemDetailModal.tsx` is not yet committed in `src/components/` (`M2` is in progress). Using `/Nenhuma meta|Nenhum Key Result|Nenhum KR|Sem metas/i` aligns with `teamwork_explorer_m2_r1_3/handoff.md:170` (`"Estado vazio explícito se summary.keyResults.length === 0"`), and should be confirmed once M2 merges `ParentItemDetailModal.tsx`.
- **Two backend defects flagged for M4 (do NOT weaken tests)**:
  1. `server/routes.ts:4195` & `3736` (`targetPercent: 0` returning `201` instead of `400` in `T2-A3-06`).
  2. `server/routes.ts:4209-4575` & `4827-5067` (missing FK existence/company check for positive non-existent `objectiveId: 999999` / `goalId: 999999` causing SQLite `PRAGMA foreign_keys = ON` to return HTTP `500` in `T2-A2-04`).

---

## 5. Conclusion

All 7 findings affecting `tests/e2e/tier2-boundary-corner.test.ts`, `tests/e2e/helpers/browser.ts`, and `tests/e2e/helpers/server.ts` have verified root causes and exact, race-free remediation steps ready for the Iteration 2 Test Writer. `T2-A2-04` and `T2-A3-06` must enforce strict `4xx`/zero-`5xx` API contracts and expose the two backend validation gaps for M4 remediation.

---

## 6. Verification Method

After the Iteration 2 Test Writer applies the blueprint above:
1. `./node_modules/.bin/tsc --noEmit` → exit `0`.
2. Verify `T2-A2-05` & `T2-A4-05`:
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A2-05:|T2-A4-05:" tests/e2e/tier2-boundary-corner.test.ts
   ```
   (Both pass; `T2-A4-05` transitions `50 -> 0`, `50 -> 100`, `100 -> 0`.)
3. Verify `T2-A2-04` & `T2-A3-06` strictly catch the backend validation bugs (returning `500` on `999999` and `201` on `targetPercent: 0` until M4 fixes `server/routes.ts`):
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A2-04:|T2-A3-06:" tests/e2e/tier2-boundary-corner.test.ts
   ```
4. Verify `browser.ts` stale `.install.lock` recovery:
   Create `/tmp/bph_e2e_runner/.install.lock/owner.json` with `{"pid":999999,"createdAt":1700000000000}` and run any browser test — confirm it recovers immediately without stalling 90s.
5. Verify `server.ts` `VERCEL=''` & signal teardown:
   Run `VERCEL=1 E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A1-01:" tests/e2e/tier2-boundary-corner.test.ts` (must still use SQLite and pass), and verify `lsof -i :3199` is empty and `./data/bph.sqlite` SHA-256 remains `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`.

**Invalidation condition**: Any change to `server/routes.ts`, `server/env.ts`, `server/dal/index.ts`, `src/components/ParentItemDetailModal.tsx`, or `tests/e2e/**` requires re-running steps 1–5.
