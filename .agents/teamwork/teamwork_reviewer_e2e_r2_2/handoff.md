# Handoff Report — Reviewer 2 (`teamwork_reviewer_e2e_r2_2`)

Verdict: REQUEST_CHANGES

- **Handoff Type**: Hard
- **Date**: 2026-12-04T01:57:10Z
- **Scope**: Independent review and adversarial evaluation of Iteration 2 remediations in `tests/e2e/helpers/browser.ts`, `tests/e2e/helpers/server.ts`, `tests/e2e/run-all.ts`, `tests/e2e/tier3-pairwise-combinations.test.ts`, and `tests/e2e/tier4-real-world-scenarios.test.ts`.

---

## 1. Observation

### 1.1 Static Verification, DB Integrity, and Environment Isolation
- **SHA-256 of `./data/bph.sqlite` before**:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite`
- **`./node_modules/.bin/tsc --noEmit`**:
  Exit code `0` (0 errors across the entire project, including `tests/e2e/**`).
- **CSS pipe locator check** (`grep -nE "locator\([^)]*['\"][^'\"]*\|[^'\"]*['\"]" tests/e2e/*.ts`):
  `NO_PIPE_IN_CSS_LOCATOR`
- **Internal imports check** (`grep -rnE "from ['\"](\.\./|\.\./\.\./)*(src|server)/|better-sqlite3|sqlite3|bph\.sqlite" tests/e2e/`):
  `NO_INTERNAL_IMPORTS`
- **Port & `/tmp` cleanup after all runs**:
  - `lsof -i :3199` → `PORT_3199_FREE`
  - `ls -la /tmp/bph_e2e_*.sqlite*` → `TMP_SQLITE_CLEAN`
- **SHA-256 of `./data/bph.sqlite` after**:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite` (unchanged)

### 1.2 Live E2E Execution (`E2E_SERVER_MODE=dev`)
1. **Targeted Tier 3** (`E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-01:|T3-02:|T3-07:|T3-09:|T3-10:" tests/e2e/tier3-pairwise-combinations.test.ts`):
   - **5 / 5 PASS** (`4640.55ms`, exit `0`):
     - `T3-01` (2123.90ms) — PASS
     - `T3-02` (23.84ms) — PASS
     - `T3-07` (23.31ms) — PASS
     - `T3-09` (1186.74ms) — PASS
     - `T3-10` (108.07ms) — PASS
2. **Targeted Tier 4** (`E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T4-02:|T4-04:|T4-06:" tests/e2e/tier4-real-world-scenarios.test.ts`):
   - **3 / 3 PASS** (`8166.27ms`, exit `0`):
     - `T4-02` (2503.74ms) — PASS
     - `T4-04` (2521.16ms) — PASS
     - `T4-06` (1886.84ms) — PASS
3. **Adversarial `VERCEL=1` env override stress test** (`VERCEL=1 E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-01:" tests/e2e/tier3-pairwise-combinations.test.ts`):
   - **1 / 1 PASS** (`3987.30ms`, exit `0`) — `server.ts` overrode `VERCEL: ''` cleanly and ran against isolated `/tmp` SQLite.
4. **Live `T3-06` `waitForResponse` race check** (`E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-06:" tests/e2e/tier3-pairwise-combinations.test.ts`):
   - Completed all 3 `Promise.all([page.waitForResponse(...PUT...), click()])` toggles cleanly, passed `assert.equal(foundAct.completionPercent, 75)` (line 467), and failed at line 468 (`actual: 'todo'`, `expected: 'in_progress'`) against pre-M3 `src/modules/ActionPlansModule.tsx:401-402`.

### 1.3 Verification of Iteration 1 Remediations
- **`tests/e2e/helpers/browser.ts`**:
  - `PageLike.waitForResponse` added (`lines 44-54`).
  - `INSTALL_LOCK_STALE_MS = 120_000`, `INSTALL_LOCK_META_GRACE_MS = 5_000`, `isPidAlive`, `owner.json` (`{ pid, createdAt }`), stale-lock recovery on `EEXIST` (`lines 96-151`), and ownership-checked cleanup in `finally` (`lines 172-185`) implemented.
- **`tests/e2e/helpers/server.ts`**:
  - `VERCEL: ''` in child `env` (`line 276`), `detached: process.platform !== 'win32'` (`line 284`), `killChildTree` (`process.kill(-child.pid, signal)`, `lines 182-196`), `terminateChild` without premature `child.killed` check (`lines 198-230`), and idempotent async `onSignal` awaiting `terminateChild(activeChild, 1500)` before `cleanupSqliteFiles` (`lines 318-340`).
- **Tiers 3 & 4 remediations**:
  - `T3-01` (`lines 145-161`): scoped `/(?:^|\D)70%/` inside `'Obj 4 Tipos Mistos'` before and after reload.
  - `T3-05` (`lines 370-403`): CSS pipe removed (`getByRole('combobox', { name: /Meta|Key Result/i }).first()`), contextual creation of `'A3 Contextual G1'` from `G1` restored, `goalFilter` asserts visibility of `'A1 do G1'` & `'A3 Contextual G1'` and absence of `'A2 do G2'`.
  - `T3-06` (`lines 449-486`): `waitForTimeout(150)` replaced by `Promise.all([page.waitForResponse(...PUT...), ...click()])`.
  - `T3-08` (`lines 559-583`): immediate `waitForURL(/\/estrategia/)` + `assert.match`, and sidebar aligned with merged M2 `src/utils/navigation.ts:49-79` (`/Cascata OKR & BSC|1 · BSC|Mapa BSC/i` === 0, `/Cascata OKR & Estratégia|1 · Obj/i` > 0).
  - `T3-09` (`lines 651-668`): scoped to `section` `'Acompanhamento de Metas'` + card filter containing goal name & `/Avanço|%/i` before `.last()`, checking all 4 goal types.
  - `T4-02`, `T4-03`, `T4-04`, `T4-05`, `T4-06`: post-reload + re-login `selectCompanyInTopbar` + UI/API persistence assertions added; `T4-04` includes `simulations/:id/transform-plan`, action unlink/relink, and explicit `<h1>` heading waits; `T4-06` scopes to `portal-goals-block` asserting `Meta atingida` & `/(?:^|\D)100%/`.

### 1.4 New Defect Observed Against Merged M2 `ParentItemDetailModal.tsx`
- **`src/components/ParentItemDetailModal.tsx:1002`** (M2, already merged):
  ```tsx
  <button
    ref={closeBtnRef}
    type="button"
    onClick={onClose}
    aria-label="Fechar detalhes"
  ```
  And footer button at line 1635 renders text `Fechar` (no `aria-label="Fechar janela"`).
- **`tests/e2e/tier3-pairwise-combinations.test.ts:320-325`** (`T3-04`):
  ```ts
  await page.getByRole('button', { name: /KR MultiView/i }).first().click();
  const modal = page.locator('[role="dialog"]').last();
  await modal.waitFor({ state: 'visible' });
  await modal.getByText('KR MultiView').first().waitFor({ state: 'visible' });
  await modal.locator('button[aria-label="Fechar janela"]').click();
  await modal.waitFor({ state: 'hidden' });
  ```
- **Same pattern also observed in**:
  - `tests/e2e/tier1-feature-coverage.test.ts:1886` (`T1-A6-05`)
  - `tests/e2e/tier2-boundary-corner.test.ts:1290` (`T2-A6-03`)
  - `tests/e2e/helpers/browser.ts:553` (`closeModalIfOpen`)

---

## 2. Logic Chain

1. **Harness & Environment Isolation (`server.ts`, `browser.ts`, `run-all.ts`)**:
   - `server.ts` neutralizes `.env` PostgreSQL/auth/Vercel settings (`BPH_DB_CLIENT: 'sqlite'`, `DATABASE_URL: ''`, `VERCEL: ''`, `ADMIN_ALLOWED_EMAIL: ''`) — confirmed by cross-reading `server/env.ts:78-84` and empirically passing `T3-01` with `VERCEL=1` in the parent environment. Process-group teardown (`detached` + `killChildTree`) and async signal cleanup prevent orphan child processes or leftover SQLite WAL/SHM files, confirmed by free port `3199`, clean `/tmp`, and identical `./data/bph.sqlite` SHA-256.
   - `browser.ts` implements atomic `.install.lock` with `owner.json`, PID liveness + age recovery, `waitForResponse`, strict `production` runtime error assertions, and zero integrity violations (no mocks, stubs, hardcoded outputs, or internal imports).
2. **Remediated Tier 3 & Tier 4 Coverage**:
   - All Iteration 1 Reviewer 2 & Challenger 2 findings were genuinely fixed (`T3-01`, `T3-09`, `T4-02`, `T4-04`, `T4-06` all pass live, and `T3-06` completes its 3 `PUT` responses cleanly before hitting pre-M3 status behavior).
3. **Deterministic Test-Side Selector Bug in `T3-04:324`**:
   - Clicking `KR MultiView` in `T3-04:320` opens `ParentItemDetailModal` (`PROJECT.md § F9, F11`). Because merged `src/components/ParentItemDetailModal.tsx:1002` uses `aria-label="Fechar detalhes"` (and footer button `"Fechar"`), not `aria-label="Fechar janela"` (which belongs to `src/components/ui/Modal.tsx:66`), `T3-04:324` (`modal.locator('button[aria-label="Fechar janela"]').click()`) will deterministically time out (8,000ms) even after M3 implements `F11` completely.
   - The identical mismatch exists in `T1-A6-05:1886` and `T2-A6-03:1290`.
4. **Verdict**:
   - Because `T3-04:324` guarantees a false-negative failure against compliant M2/M3 code, the verdict is **`REQUEST_CHANGES`**.

---

## 3. Review Summary & Findings

**Verdict**: `REQUEST_CHANGES`

### [Major] Finding 1 — Wrong modal close `aria-label` in `T3-04` (and `T1-A6-05`, `T2-A6-03`) for `ParentItemDetailModal`
- **What**: Test calls `modal.locator('button[aria-label="Fechar janela"]').click()` after opening `ParentItemDetailModal`.
- **Where**:
  - `tests/e2e/tier3-pairwise-combinations.test.ts:324` (`T3-04`)
  - (Also present in `tests/e2e/tier1-feature-coverage.test.ts:1886`, `tests/e2e/tier2-boundary-corner.test.ts:1290`, and `tests/e2e/helpers/browser.ts:553`)
- **Why**: Merged M2 `src/components/ParentItemDetailModal.tsx:1002` sets `aria-label="Fechar detalhes"` (not `"Fechar janela"`), and line 1635 renders `<button>Fechar</button>`. `T3-04` will deterministically fail on timeout even after M3 wires `ParentItemDetailModal` into `ActionPlansModule.tsx`.
- **Suggestion**: Replace with `modal.locator('button[aria-label="Fechar detalhes"], button[aria-label="Fechar janela"]').first().click()` (or `modal.getByRole('button', { name: /Fechar/i }).first().click()`), and update `closeModalIfOpen` in `browser.ts:553` plus `T1-A6-05:1886` and `T2-A6-03:1290` similarly.

### [Minor] Finding 2 — M3 Contract Alignment Notes for `T3-05` & `T3-06` (No test defect, document for M3)
- **Where**: `tests/e2e/tier3-pairwise-combinations.test.ts:399` (`T3-05`) and `tests/e2e/tier3-pairwise-combinations.test.ts:468` (`T3-06`).
- **Details**:
  - `T3-05:399` queries `page.getByRole('combobox', { name: /Meta|Key Result/i }).first()`. M3 (`F11`) must ensure the `goalFilter` `SearchableSelect` in `ActionPlansModule.tsx` exposes a `label` or `aria-label` matching `/Meta|Key Result/i`.
  - `T3-06:468` asserts `foundAct.status === 'in_progress'` after toggling 3 of 4 checklist items (`75%`) starting from `status: 'todo'`, whereas pre-M3 `ActionPlansModule.tsx:401-402` retains `'todo'` until `100%` and `PROJECT.md § F11` highlights checklist status regression (`done -> in_progress`). M3 should ensure `handleToggleChecklistItem` transitions `'todo'` / `'backlog'` / `'done'` to `'in_progress'` whenever `0 < nextPct < 100` (or align the spec before M4).

### [Minor] Finding 3 — Cold-start TOCTOU window in `acquireInstallLock` stale-lock recovery
- **Where**: `tests/e2e/helpers/browser.ts:133-143`
- **Details**: If two cold processes simultaneously observe an expired/dead `.install.lock`, one can `rmSync` + `mkdirSync` right before the second executes `rmSync`. Low likelihood in practice since `playwright-core` is installed once in `/tmp/bph_e2e_runner` and `finally` checks `owner.json` PID before removal.

### Verified Claims
- `./node_modules/.bin/tsc --noEmit` exits `0` (0 TS errors in `tests/e2e/**` and `src/**`) → verified directly → **pass**.
- Zero CSS pipe locators & zero internal `src/`/`server/` imports → verified via `grep` → **pass**.
- `T3-01`, `T3-02`, `T3-07`, `T3-09`, `T3-10` pass (`5/5`) and `T4-02`, `T4-04`, `T4-06` pass (`3/3`) → verified directly → **pass**.
- `VERCEL: ''` in `server.ts` blocks `VERCEL=1` env bleed-through → verified empirically (`T3-01` under `VERCEL=1`) → **pass**.
- `./data/bph.sqlite` unchanged, port `3199` free, `/tmp/bph_e2e_*.sqlite*` clean → verified directly → **pass**.

---

## 4. Challenge Report (Adversarial Stress-Test)

**Overall risk assessment**: MEDIUM (blocks `T3-04` post-M3 if unfixed; harness isolation is LOW risk / robust)

### Challenges
1. **[High] `ParentItemDetailModal` close button mismatch (`T3-04:324`)**:
   - **Assumption challenged**: That all tests awaiting M3 have selectors aligned with already-merged M2 components.
   - **Attack scenario**: M3 wires `ParentItemDetailModal` into `ActionPlansModule.tsx`; `T3-04` opens `KR MultiView`, verifies title, then waits 8s for `button[aria-label="Fechar janela"]` which does not exist in `ParentItemDetailModal.tsx:1002` (`aria-label="Fechar detalhes"`).
   - **Blast radius**: Breaks `T3-04` (and `T1-A6-05`, `T2-A6-03`) deterministically in M4.
   - **Mitigation**: Match `button[aria-label="Fechar detalhes"], button[aria-label="Fechar janela"]` (or `/Fechar/i`).
2. **[Medium] Checklist `todo -> in_progress` transition (`T3-06:468`)**:
   - **Assumption challenged**: That M3's checklist status fix covers forward `todo -> in_progress` as well as backward `done -> in_progress`.
   - **Attack scenario**: If M3 only fixes `done -> in_progress` when `< 100%` without transitioning `todo -> in_progress` at `75%`, `T3-06:468` continues failing (`'todo' !== 'in_progress'`).
   - **Mitigation**: Explicitly coordinate with M3 (`ActionPlansModule.tsx:401-402`) so `0 < nextPct < 100` sets `'in_progress'` from `'todo'`/`'backlog'`/`'done'`.
3. **[Low] `T4-05:710` `\b100%` span boundary**:
   - **Assumption challenged**: That `ReportsModule.tsx` keeps `%` in an isolated `<span>` rather than adjacent text nodes.
   - **Mitigation**: Works today (verified by `T3-09` passing); optionally use `/(?:^|\D)100%/` for consistency with `T3-01` and `T4-06`.

### Unchallenged Areas
- `E2E_SERVER_MODE=production` full 81-test run (awaits M3 completion and `npm run build`).
- Live stale `.install.lock` PID-recovery simulation in `browser.ts` (verified by code inspection only).

---

## 5. Caveats

- Read-only review: zero edits made to `src/**`, `server/**`, `tests/e2e/**`, `package.json`, or `./data/bph.sqlite`.
- `T3-04`, `T3-05`, `T3-06`, `T3-08`, `T4-01`, `T4-03`, `T4-05` cannot pass end-to-end until M3 (`GoalsModule.tsx`, `ActionPlansModule.tsx`, `App.tsx`) is implemented; their selectors were audited statically against merged M2 components (`ParentItemDetailModal.tsx`, `navigation.ts`, `AppShell.tsx`) and `PROJECT.md § Interface Contracts`.

---

## 6. Conclusion

The E2E harness (`browser.ts`, `server.ts`, `run-all.ts`), Tier 4 scenarios (`T4-02`, `T4-04`, `T4-06` passing; `T4-01`, `T4-03`, `T4-05` cleanly structured), and remediated Tier 3 tests (`T3-01`, `T3-02`, `T3-05`, `T3-06`, `T3-07`, `T3-08`, `T3-09`, `T3-10`) are solid and free of integrity violations. However, `T3-04:324` (as well as `T1-A6-05:1886`, `T2-A6-03:1290`, and `browser.ts:553`) targets `button[aria-label="Fechar janela"]` when closing `ParentItemDetailModal`, whereas merged `src/components/ParentItemDetailModal.tsx:1002` uses `aria-label="Fechar detalhes"`.

**Verdict: REQUEST_CHANGES** — fix the `ParentItemDetailModal` close selector in `T3-04:324` (and `T1-A6-05:1886`, `T2-A6-03:1290`, `browser.ts:553`), and track the `T3-05`/`T3-06` M3 contract notes.

---

## 7. Verification Method

Run from `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. Inspect `src/components/ParentItemDetailModal.tsx:1002` vs `tests/e2e/tier3-pairwise-combinations.test.ts:324` (and `tier1:1886`, `tier2:1290`, `browser.ts:553`).
2. After fixing the selector, run:
   ```sh
   ./node_modules/.bin/tsc --noEmit
   grep -nE "locator\([^)]*['\"][^'\"]*\|[^'\"]*['\"]" tests/e2e/*.ts || echo "NO_PIPE_IN_CSS_LOCATOR"
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-01:|T3-02:|T3-07:|T3-09:|T3-10:" tests/e2e/tier3-pairwise-combinations.test.ts
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T4-02:|T4-04:|T4-06:" tests/e2e/tier4-real-world-scenarios.test.ts
   lsof -i :3199 || echo "PORT_3199_FREE"
   shasum -a 256 ./data/bph.sqlite
   ```
3. **Invalidation condition**: Any modification to `tests/e2e/**`, `src/components/ParentItemDetailModal.tsx`, `src/modules/ActionPlansModule.tsx`, or `src/modules/GoalsModule.tsx` invalidates these checks and requires re-verification.
