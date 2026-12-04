Verdict: CHALLENGE_FOUND

# Handoff Report — Challenger 2 (`teamwork_challenger_e2e_r2_2b`)

- **Handoff Type**: Hard
- **Date**: 2026-12-04T11:23:00Z
- **Scope**: Empirical stress-testing of Iteration 2 remediations in `tests/e2e/helpers/browser.ts`, `tests/e2e/helpers/server.ts`, `tests/e2e/tier3-pairwise-combinations.test.ts`, and `tests/e2e/tier4-real-world-scenarios.test.ts`, plus live M2/M3 contract probing of `T3-04`, `T3-05`, `T3-06`, `T3-08`, `T4-01`, `T4-03`, and `T4-05`.

---

## 1. Observation

### 1.1 Database Integrity & Cleanup (Before and After All Runs)
- **Before all runs**:
  - `shasum -a 256 ./data/bph.sqlite` → `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite`
  - `lsof -i :3199` → `PORT_3199_FREE`
  - `ls -la /tmp/bph_e2e_*.sqlite*` → `TMP_SQLITE_CLEAN`
- **After all runs**:
  - `shasum -a 256 ./data/bph.sqlite` → `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite` (unchanged)
  - `lsof -i :3199` → `PORT_3199_FREE`
  - `ls -la /tmp/bph_e2e_*.sqlite*` → `TMP_SQLITE_CLEAN`
  - `ls -la /tmp | grep bph` → zero leftover stress-test scripts or directories (`/tmp/bph_lock_stress_*`, `/tmp/bph_srv_*`, `/tmp/bph_probe_*` all removed).
  - `git status --short` → zero modifications to `src/**`, `server/**`, `package.json`, `tests/e2e/**`, `TEST_INFRA.md`, `TEST_READY.md`, or `./data/bph.sqlite`.

### 1.2 Harness Stress-Tests (`/tmp`-only, zero leftover files)

#### A. `tests/e2e/helpers/browser.ts` (`acquireInstallLock` / `loadPlaywright`)
Tested live in isolated subprocesses using `BPH_E2E_RUNNER_DIR` in `/tmp` with a PATH-prepended shim `npm` creating `node_modules/playwright-core/index.mjs`:
```text
PASS Case 1 (dead PID + stale age): { ok: true, elapsedMs: 213 }
PASS Case 2 (dead PID + fresh timestamp): { ok: true, elapsedMs: 74 }
PASS Case 3 (live PID + expired age): { ok: true, elapsedMs: 72 }
PASS Case 4 (missing owner.json + stale mtime): { ok: true, elapsedMs: 72 }
PASS Case 5 (live PID + fresh timestamp waited cleanly): { ok: true, elapsedMs: 1081 }
PASS Case 6 (ownership-checked finally preserved live PID lock): { ok: true, elapsedMs: 74 }
```
- Cases 1–4 recovered stale/dead/metadata-less locks within `72–213ms` and cleaned up `.install.lock`.
- Case 5 did NOT steal a live PID's fresh lock; it waited `1081ms` until the holder removed `.install.lock` at `900ms`, then succeeded.
- Case 6 verified that when `owner.json` contained another live PID, `loadPlaywright`'s `finally` block preserved the other process's lock.

#### B. `tests/e2e/helpers/server.ts` (`VERCEL=''`, `stop()`, `SIGTERM` process-group teardown)
```text
PASS Test A (stop() + VERCEL=1 override): {
  port: 49894,
  dbPath: '/tmp/bph_e2e_stress_stop_3014_1796382776198.sqlite',
  backupDir: '/tmp/bph_e2e_backups_stress_stop_3014_1796382776198',
  status: 200
}
PASS Test B (SIGTERM process-group teardown): {
  readyInfo: {
    port: 49905,
    dbPath: '/tmp/bph_e2e_stress_sig_3014_1796382777131.sqlite',
    backupDir: '/tmp/bph_e2e_backups_stress_sig_3014_1796382777131',
    status: 200
  },
  serverPid: 3034,
  serverPgid: 3033,
  beforeCount: 2,
  afterCount: 0,
  exitCode: { code: 143, sig: null }
}
PASS Port 3199 SIGTERM teardown: {
  readyInfo: {
    port: 3199,
    dbPath: '/tmp/bph_e2e_stress_3199_3181_1796382799680.sqlite',
    backupDir: '/tmp/bph_e2e_backups_stress_3199_3181_1796382799680',
    status: 200
  },
  serverPid: 3186,
  pgid: 3185,
  exitInfo: { code: 143, sig: null }
}
```
- Under `VERCEL=1`, `startIsolatedServer` served `/api/auth/status` HTTP `200` on isolated `/tmp` SQLite.
- Sending `SIGTERM` to the runner exited with `143`, killed all processes in the child server PGID (`afterCount: 0`), freed port `3199`, removed `/tmp/bph_e2e_port_3199.lock`, and deleted `/tmp/bph_e2e_*.sqlite*` + backup dir.

### 1.3 Live Execution of Tiers 3 & 4 (`E2E_SERVER_MODE=dev`)

1. **Targeted Tier 3** (`E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-01:|T3-02:|T3-07:|T3-09:|T3-10:" tests/e2e/tier3-pairwise-combinations.test.ts`):
   ```text
   ✔ T3-01: Mixed Goal Types Under Same Objective (A3 x A4) (7152.84975ms)
   ✔ T3-02: Concurrent Numeric Metric + Linked Task Updates (A4 x A5) (32.130917ms)
   ✔ T3-07: Endpoint-Triggered Cascades (initial-analysis/apply, mindmaps/transform, simulations/transform-plan) (21.493125ms)
   ✔ T3-09: Reports Module x All 4 Goal Types (D7) (3313.707791ms)
   ✔ T3-10: Client Portal (GET /api/portal/dashboard & Preview) x All 4 Goal Types (103.412791ms)
   ℹ tests 5 | pass 5 | fail 0
   ```
2. **Targeted Tier 4** (`E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T4-02:|T4-04:|T4-06:" tests/e2e/tier4-real-world-scenarios.test.ts`):
   ```text
   ✔ T4-02: Non-BSC Sequential Flow & Legacy/Orphan Data Preservation (usarBsc=false) (7230.9165ms)
   ✔ T4-04: Cross-Module Transformation (Raio-X / Simulações / Mapa Mental) + Reparenting & Deletion (4072.406375ms)
   ✔ T4-06: Multi-Company Isolation, Client Portal Audit & Graceful Error Recovery (8009.646833ms)
   ℹ tests 3 | pass 3 | fail 0
   ```
3. **`T3-08` Live M2/M3 Boundary Check**:
   `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-08:" tests/e2e/tier3-pairwise-combinations.test.ts`
   - Passed all M2 checks (`page.goto('/bsc')` → `/estrategia` redirect, sidebar `/Cascata OKR & BSC|1 · BSC|Mapa BSC/i === 0`, `/Cascata OKR & Estratégia|1 · Obj/i > 0`, `Identidade & Objetivos === 1` at lines `559–574`).
   - Failed ONLY at line `576`: `waiting for getByRole('button', { name: /Obj ToggleBsc/i }).first()` in `GoalsModule` (awaiting M3 `F10`).
4. **`T3-04`, `T3-05`, `T3-06` Live Runs**:
   - `T3-04` (isolated run): failed at line `320` (`waiting for getByRole('button', { name: /KR MultiView/i }).first()` awaiting M3 `F11`).
   - `T3-05` (isolated run): failed at line `371` (`waiting for getByRole('combobox', { name: /Objetivo/i }).first()` awaiting M3 `F10`).
   - `T3-06`: completed all 3 `Promise.all([page.waitForResponse(...PUT...), click()])` checklist toggles (`completionPercent: 75`) and failed at line `468` (`actual: 'todo'`, `expected: 'in_progress'`, awaiting M3 `F11` `ActionPlansModule.tsx:401-402`).
   - *(Note: an earlier combined run `T3-04|T3-05|T3-06` coincided with concurrent Vite dev server activity from another session and hit `page.goto` 15s timeout + `ECONNRESET`; when re-run with `NO_OTHER_PROCS`, `T3-04` and `T3-05` failed cleanly at lines `320` and `371`.)*
5. **`T4-01`, `T4-03`, `T4-05` Live Runs**:
   - `T4-01`: failed at line `197` (`waiting for getByRole('button', { name: /Treinamento 80% Equipe/i }).first()` awaiting M3 `F11`).
   - `T4-03`: failed at line `443` (`drawer.getByText(/100%/).first()` awaiting M3 `F10` Drawer task contribution).
   - `T4-05`: failed at line `685` (`waiting for getByRole('button', { name: /KR T405 60%/i }).first()` awaiting M3 `F11`).

### 1.4 Live Probing of Unreached `T4-01`, `T4-05`, and `ParentItemDetailModal` Steps
Executed a `/tmp`-only Playwright probe directly against merged M2 (`BscModule.tsx`, `OkrCascadeMindMap.tsx`, `ParentItemDetailModal.tsx`, `AppShell.tsx`, `navigation.ts`) and `ReportsModule.tsx`:
1. **`T4-01:212–226` (M2 `Mapa de Cascata OKR`, `ReportsModule`, reload, `server.restart()`, re-login)**:
   ```text
   PASS Probe 1a: Mapa de Cascata OKR renders objective
   OBSERVED ParentItemDetailModal close buttons: { closeJanelaCount: 0, closeDetalhesCount: 1 }
   PASS Probe 1b: Reports renders Treinamento 80% Equipe
   PASS Probe 1c: Post-restart re-login + Identidade & Objetivos
   ```
   - Also confirmed Reviewer 2's finding live: `ParentItemDetailModal` (`src/components/ParentItemDetailModal.tsx:1002`) has `closeJanelaCount: 0` and `closeDetalhesCount: 1`.
2. **NEW DEFECT EMPIRICALLY REPRODUCED in `T4-05:704–710`** (`tests/e2e/tier4-real-world-scenarios.test.ts:704-710`):
   ```text
   GOALS SEC TEXT: "Acompanhamento de Metas\nKR T405 60%\nAvanço\n100%"
   KR ROW TEXT: "KR T405 60%"
   KR ROW TEXTCONTENT: "KR T405 60%"
   MATCH \b100%: 0
   MATCH (?:^|\D)100%: 0
   ```
   And `await krRow.getByText(/\b100%/).first().waitFor({ state: 'visible' })` timed out after `8000ms`!

---

## 2. Logic Chain

1. **Harness & Environment Isolation (`browser.ts`, `server.ts`)**:
   - All 6 lock-recovery/contention scenarios on `loadPlaywright` / `acquireInstallLock` and all 3 `server.ts` teardown/`VERCEL=1` scenarios passed empirically with 0 leftover processes, 0 lock leaks, and 0 SQLite file leaks. The harness isolation is sound.
2. **M2 Contract Verification (`T3-08`, `T4-01`)**:
   - Running `T3-08` live proved lines `559–574` pass against merged M2 (`AppShell.tsx`, `navigation.ts`, `App.tsx`) and fail strictly at `GoalsModule` (`line 576`, awaiting M3). Probing `T4-01:212–226` proved `Mapa de Cascata OKR`, `ReportsModule`, and `server.restart()` persistence all pass live.
3. **Why `T4-05:704–710` Fails Deterministically (New Defect)**:
   - In `ReportsModule.tsx:823–832`, each goal card is structured as:
     ```tsx
     <div key={g.id} className="rounded-lg border ...">
       <div className="font-semibold ...">{g.name}</div>
       <div className="mt-2 flex justify-between ...">
         <span>Avanço</span>
         <span>{prog.percent.toFixed(0)}%</span>
       </div>
     ```
   - In `T4-05`, the goal name is **`'KR T405 60%'`**, which **contains the literal `%` character**.
   - At `tests/e2e/tier4-real-world-scenarios.test.ts:704–708`, the selector chains `.filter({ hasText: 'KR T405 60%' }).filter({ hasText: /Avanço|%/i }).last()`.
   - Because `'KR T405 60%'` matches `/Avanço|%/i` via `%`, the inner title element `<div class="font-semibold ...">KR T405 60%</div>` satisfies BOTH filters. Calling `.last()` selects that inner title `<div>` (`"KR T405 60%"`) instead of the outer card `<div>` (`"KR T405 60%\nAvanço\n100%"`).
   - Therefore, line `710` (`await krRow.getByText(/\b100%/).first().waitFor({ state: 'visible' })`) **deterministically times out** even when `ReportsModule` renders `100%` accurately. (This was hidden in `T3-09` because `T3-09`'s goal names did not contain `%`, and hidden in full `T4-05` runs because `T4-05` currently stops earlier at line `685` awaiting M3 `F11`.)
4. **Confirmation of Reviewer 2's `T3-04:324` Defect**:
   - Probing `ParentItemDetailModal` on `BscModule` directly measured `{ closeJanelaCount: 0, closeDetalhesCount: 1 }`, confirming Reviewer 2's finding (`T3-04:324`, `T1-A6-05:1886`, `T2-A6-03:1290`, `browser.ts:553`).

---

## 3. Challenge Report

**Overall risk assessment**: **HIGH** (two deterministic test-side selector defects — `T3-04:324` and newly discovered `T4-05:707` — will fail M4 Gate even after M3 is 100% implemented; harness isolation is LOW risk / verified robust).

### Challenges

1. **[High — NEW] `T4-05:704–710` `.filter({ hasText: /Avanço|%/i }).last()` matches title-only child `<div>` when goal name contains `%`**
   - **Assumption challenged**: That `.filter({ hasText: /Avanço|%/i }).last()` in `ReportsModule` always selects the outer goal card `<div>` rather than an inner child `<div>`.
   - **Attack scenario**: Whenever a goal name includes `%` (such as `'KR T405 60%'` in `T4-05`), the inner `<div class="font-semibold ...">KR T405 60%</div>` matches both `'KR T405 60%'` and `/Avanço|%/i`. `.last()` picks the inner `<div>`, whose text is only `"KR T405 60%"`, causing `krRow.getByText(/\b100%/).first().waitFor()` at line `710` to time out after 8000ms.
   - **Blast radius**: Deterministically breaks `T4-05` in M4 even with a 100% compliant `ReportsModule` and M3 implementation. (`T3-09:658` uses the same `/Avanço|%/i` pattern and only survived because its goal names lacked `%`.)
   - **Mitigation**: Change `tier4-real-world-scenarios.test.ts:707` (and `tier3-pairwise-combinations.test.ts:658`) from `.filter({ hasText: /Avanço|%/i })` to `.filter({ hasText: /Avanço/i })` and update line `710` to `/(?:^|\D)100%/` (or add `.filter({ hasText: /(?:^|\D)100%/ })` before `.last()`).

2. **[High — Confirmed from Reviewer 2] `T3-04:324` `ParentItemDetailModal` close `aria-label` mismatch (`Fechar janela` vs `Fechar detalhes`)**
   - **Assumption challenged**: That `ParentItemDetailModal` uses `aria-label="Fechar janela"` like `Modal.tsx`.
   - **Empirical result**: Observed `{ closeJanelaCount: 0, closeDetalhesCount: 1 }` live on `ParentItemDetailModal`.
   - **Blast radius**: Deterministically breaks `T3-04:324` (plus `T1-A6-05:1886`, `T2-A6-03:1290`, and `browser.ts:553`).
   - **Mitigation**: Match `button[aria-label="Fechar detalhes"], button[aria-label="Fechar janela"]` (or `/Fechar/i`).

3. **[Medium — M3 Contract Note] `T3-06:468` `todo -> in_progress` checklist transition**
   - **Assumption challenged**: Confirmed live that `ActionPlansModule.tsx:401-402` currently keeps `'todo'` at 75% (`actual: 'todo', expected: 'in_progress'`). M3 (`F11`) must transition `'todo'`/`'backlog'`/`'done'` to `'in_progress'` whenever `0 < nextPct < 100`.

### Stress Test Results

| Scenario | Expected Behavior | Actual Empirical Behavior | Result |
|---|---|---|---|
| `browser.ts` `.install.lock` dead PID / expired age / missing `owner.json` (Cases 1–4) | Recover quickly and remove own lock | Recovered in `72–213ms`, lock cleaned | **PASS** |
| `browser.ts` `.install.lock` live PID + fresh timestamp (Case 5) | Wait until released, do not steal | Waited `1081ms` until 900ms release, succeeded | **PASS** |
| `browser.ts` `finally` with foreign live PID in `owner.json` (Case 6) | Do not delete another PID's lock | Preserved foreign lock on exit | **PASS** |
| `server.ts` `stop()` + `VERCEL=1` override (Test A) | Serve `/api/auth/status` 200 on SQLite and clean up | Served 200, freed port, removed `/tmp` DB | **PASS** |
| `server.ts` `SIGTERM` teardown on port `3199` & ephemeral port (Tests B & C) | Exit runner `143`, kill PGID (`0` orphans), free port `3199`, clean `/tmp` | `afterCount: 0`, `PORT_3199_FREE`, lock & DB removed | **PASS** |
| `T3-01, T3-02, T3-07, T3-09, T3-10` (`E2E_SERVER_MODE=dev`) | 5 / 5 pass | 5 / 5 pass (`11.94s`) | **PASS** |
| `T4-02, T4-04, T4-06` (`E2E_SERVER_MODE=dev`) | 3 / 3 pass | 3 / 3 pass (`20.32s`) | **PASS** |
| `T3-08` M2 steps (`/bsc` redirect & sidebar) | M2 steps pass, stops only at `GoalsModule:576` | M2 steps passed, failed at `line 576` | **PASS (M2)** |
| `T4-01:212–226` unreached M2/Reports/restart probe | Cascade map, Reports, restart re-login pass | All 3 probe steps passed | **PASS (M2/Reports)** |
| `T4-05:704–710` unreached Reports card assertion probe | `krRow` finds `KR T405 60%` card with `100%` | `krRow` matched inner title `<div>` only (`"KR T405 60%"`); timed out at line `710` | **FAIL (New Test Bug)** |

### Unchallenged Areas
- Full 81-test run in `E2E_SERVER_MODE=production` (awaits M3 completion, selector fixes, and `npm run build`).

---

## 4. Caveats

- Read-only empirical verification: zero files modified in `src/**`, `server/**`, `tests/e2e/**`, `package.json`, or `./data/bph.sqlite`.
- As observed during `T3-04|T3-05|T3-06` in `task-79`, running multiple heavy Vite `dev`-mode E2E processes simultaneously on the same host can cause transient `page.goto` 15s timeouts/`ECONNRESET`; running sequentially (or in `production` mode for the final M4 Gate) avoids this contention.

---

## 5. Conclusion

**Verdict: CHALLENGE_FOUND**

While the Iteration 2 harness remediations (`browser.ts` lock recovery/ownership, `server.ts` process-group `SIGTERM` teardown and `VERCEL=''` override), all 8 targeted Tier 3/Tier 4 passing tests (`T3-01,02,07,09,10`, `T4-02,04,06`), and merged M2 flows (`T3-08:559-574`, `T4-01:212-226`) are empirically verified and solid, probing the unreached `T4-05` Reports step uncovered a **new deterministic test-side selector defect** at `tests/e2e/tier4-real-world-scenarios.test.ts:704–710` (`.filter({ hasText: /Avanço|%/i }).last()` matches `'KR T405 60%'` title-only `<div>` because the goal name contains `%`, causing `krRow.getByText(/\b100%/)` to time out), alongside empirically confirming Reviewer 2's finding at `T3-04:324` (`Fechar janela` vs `Fechar detalhes`). Both selector defects must be fixed before M4 Gate execution.

---

## 6. Verification Method

Run from `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. Inspect `src/modules/ReportsModule.tsx:823–833` vs `tests/e2e/tier4-real-world-scenarios.test.ts:704–710` (and `tests/e2e/tier3-pairwise-combinations.test.ts:655–661`).
2. Inspect `src/components/ParentItemDetailModal.tsx:1002` vs `tests/e2e/tier3-pairwise-combinations.test.ts:324` (and `tier1:1886`, `tier2:1290`, `browser.ts:553`).
3. After fixing both selectors, re-run:
   ```sh
   ./node_modules/.bin/tsc --noEmit
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-01:|T3-02:|T3-07:|T3-09:|T3-10:" tests/e2e/tier3-pairwise-combinations.test.ts
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T4-02:|T4-04:|T4-06:" tests/e2e/tier4-real-world-scenarios.test.ts
   lsof -i :3199 || echo "PORT_3199_FREE"
   ls -la /tmp/bph_e2e_*.sqlite* 2>/dev/null || echo "TMP_SQLITE_CLEAN"
   shasum -a 256 ./data/bph.sqlite
   ```
4. **Invalidation condition**: Any change to `tests/e2e/**`, `src/modules/ReportsModule.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/ActionPlansModule.tsx`, or `src/modules/GoalsModule.tsx` invalidates these findings and requires re-verification.
