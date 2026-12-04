Verdict: CHALLENGE_FOUND

# Empirical Challenge Report — Challenger 1 (`teamwork_challenger_e2e_r2_1b`)

- **Handoff Type**: Hard
- **Date (UTC)**: 2026-12-04T11:19:00Z
- **Scope**: Empirical challenge of `tests/e2e/tier1-feature-coverage.test.ts`, `tests/e2e/tier2-boundary-corner.test.ts`, and `tests/e2e/helpers/api.ts` against merged M2 (`src/utils/navigation.ts`, `src/modules/AppShell.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`, `src/components/ParentItemDetailModal.tsx`) in isolated SQLite mode (`E2E_SERVER_MODE=dev`).

---

## 1. Observation

### 1.1 Baseline Integrity & Static Checks
- `./data/bph.sqlite` SHA-256 **before** all runs:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite`
- `./data/bph.sqlite` SHA-256 **after** all runs:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite` (bit-for-bit unchanged)
- `./node_modules/.bin/tsc --noEmit`: exit `0` (zero errors across `src/`, `server/`, and `tests/e2e/`).
- Port `3199` (`lsof -i :3199`): `PORT_3199_FREE`.
- Temp SQLite cleanup for all Challenger 1 runs (`/tmp/bph_e2e_t1_*.sqlite*`, `/tmp/bph_e2e_t2_*.sqlite*`, `/tmp/bph_e2e_probe_*.sqlite*`): `CHALLENGER1_TMP_CLEAN` (the only `/tmp/bph_e2e_*.sqlite*` present at check time was `/tmp/bph_e2e_t3_3941_1796382980932.sqlite*` owned by active live PID `3941` from parallel Challenger 2 `tier3` run).

### 1.2 Live Tier 1 Executions (`E2E_SERVER_MODE=dev`)
1. **Command (`task-37`)**:
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A1-0[1-5]:|T1-A2-0[1-6]:|T1-A4-0[1-6]:" tests/e2e/tier1-feature-coverage.test.ts
   ```
   **Result**: **16 / 17 PASS** (`exit 1`, `132246.68ms`):
   - `T1-A1-01..05`: **5 / 5 PASS**
   - `T1-A2-01, 02, 03, 05, 06`: **5 / 5 PASS** (note: `T1-A2-06` `OkrCascadeMindMap` now **PASSES** in `5444.67ms` with M2 F8 merged)
   - `T1-A2-04`: **FAIL** (`TimeoutError: waiting for getByText(/KR Capacitacao/i).first() to be visible` at `tier1-feature-coverage.test.ts:587` — expected because M3 F11 in `ActionPlansModule.tsx` is not yet implemented; API & UI creation lines `549-583` succeeded).
   - `T1-A4-01..06`: **6 / 6 PASS** (`T1-A4-05` `25.98ms`, `T1-A4-06` `21.73ms`).

2. **Command (`task-75`, all runnable Tier 1 excluding pending-M3 UI flows)**:
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A1-0[1-5]:|T1-A2-0[12356]:|T1-A3-06:|T1-A4-0[1-6]:|T1-A5-0[1345]:" tests/e2e/tier1-feature-coverage.test.ts
   ```
   **Result**: **21 / 21 PASS** (`exit 0`, `70751.51ms`).

### 1.3 Live Tier 2 Executions (`E2E_SERVER_MODE=dev`)
1. **Command (targeted `A2`, `A3`, `A4`)**:
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A2-0[1-5]:|T2-A3-0[1-6]:|T2-A4-0[1-6]:" tests/e2e/tier2-boundary-corner.test.ts
   ```
   **Result**: **15 / 17 PASS** (`exit 1`, `6706.65ms`):
   - `T2-A2-01, 02, 03, 05`: **PASS** (`T2-A2-02` now **PASSES** in `5026.46ms` with M2 F8 merged; `T2-A2-05` `8.50ms`).
   - `T2-A3-01..05`: **PASS**
   - `T2-A4-01..06`: **PASS** (`T2-A4-05` `7.92ms`).
   - `T2-A2-04`: **FAIL** (`tier2-boundary-corner.test.ts:386`) — `POST /api/companies/4/goals` with `objectiveId: 999999` returned **`HTTP 500 {"error":"FOREIGN KEY constraint failed"}`** (genuine backend defect).
   - `T2-A3-06`: **FAIL** (`tier2-boundary-corner.test.ts:716`) — `POST /api/companies/4/goals` with `goalType: 'target_percent', targetPercent: 0` returned **`201`** instead of **`400`** (genuine backend defect).

2. **Command (`task-76`, all runnable Tier 2 excluding M3 UI & known 2 backend bugs)**:
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A1-0[1-5]:|T2-A2-0[1235]:|T2-A3-0[1-5]:|T2-A4-0[1-6]:|T2-A5-0[1-4]:" tests/e2e/tier2-boundary-corner.test.ts
   ```
   **Result**: **24 / 24 PASS** (`exit 0`, `17543.09ms`).

### 1.4 Live Determinism Check (2 Consecutive Runs, `task-70`)
Executed `T1-A2-02:|T1-A2-03:|T1-A4-05:|T1-A4-06:` and `T2-A2-05:|T2-A4-05:` twice consecutively:
- **Run 1**: Tier 1 **4/4 PASS** (`21899.73ms`), Tier 2 **2/2 PASS** (`1380.04ms`).
- **Run 2**: Tier 1 **4/4 PASS** (`25245.35ms`), Tier 2 **2/2 PASS** (`1193.52ms`).
Total: **12 / 12 PASS**, zero flakiness.

### 1.5 Live M2 Browser DOM Probe (`ParentItemDetailModal` + `BscModule` + `OkrCascadeMindMap`)
Executed an isolated Playwright probe against live `BscModule.tsx`, `OkrCascadeMindMap.tsx`, and `ParentItemDetailModal.tsx`:
- Opening `ParentItemDetailModal` by clicking a linked KR pill on `/bsc` (`BscModule.tsx:842`):
  - `modal.locator('button[aria-label="Fechar janela"]').count()` === **`0`**
  - `modal.locator('button[aria-label="Fechar detalhes"]').count()` === **`1`**
  - `modal.getByRole('button', { name: 'Fechar', exact: true }).count()` === **`1`**
  - Clicking `button[aria-label="Fechar detalhes"]` closed the modal (`state: 'hidden'`).
- Navigating to `Mapa de Cascata OKR`, clicking an objective node (`Obj Probe Modal`), clicking `Ir para aba de Objetivos` inside `ParentItemDetailModal` (`ParentItemDetailModal.tsx:1643`), closed modal and returned to `Mapa estratégico` with `Obj Probe Modal` visible and zero runtime errors (`PROBE_OK`).
- Creating a `target_percent` KR via `BscModule` quick modal (`T1-A2-02` path) confirmed `pctLabelCount === 1` and persisted `targetPercent: 100, targetValue: 100, goalType: 'target_percent'`.

---

## 2. Logic Chain

1. Live execution proves all previously unblocked/remediated M1+M2 tests (`T1-A1-01..05`, `T1-A2-01..03,05,06`, `T1-A3-06`, `T1-A4-01..06`, `T1-A5-01,03,04,05`, `T2-A1-01..05`, `T2-A2-01..03,05`, `T2-A3-01..05`, `T2-A4-01..06`, `T2-A5-01..04`) pass deterministically (`21/21` Tier 1, `24/24` Tier 2, `12/12` across 2x determinism runs) and `T2-A2-04` / `T2-A3-06` accurately expose real backend validation defects (`500` on FK `999999`, `201` on `targetPercent: 0`).
2. However, the live M2 browser probe empirically proved (`fecharJanelaCount: 0`, `fecharDetalhesCount: 1`) that `ParentItemDetailModal.tsx:1002` does **not** render `button[aria-label="Fechar janela"]`. Therefore `T1-A6-05` (`tier1-feature-coverage.test.ts:1886`), `T2-A6-03` (`tier2-boundary-corner.test.ts:1290`), and `closeModalIfOpen` (`tests/e2e/helpers/browser.ts:553`) will fail deterministically even after a 100%-compliant M3 implementation.
3. Furthermore, cross-checking `BscModule.tsx:1628-1632` and `ParentItemDetailModal.tsx:1480` (merged M2) against `T1-A3-01..03` shows that M2 renamed numeric target labels from `Valor desejado` to `Valor alvo desejado *` / `Valor alvo reduzido *` and hyphenated `Tarefa-alvo`. If M3 aligns `GoalsModule.tsx` with M2's terminology, `T1-A3-01:745` (`/Valor desejado/i`), `T1-A3-02:793,819` (`/Valor desejado/i`), and `T1-A3-03:905` (`/Tarefa alvo.../i`) will fail on label mismatch.
4. Finally, in `T1-A2-02` (`tier1-feature-coverage.test.ts:443-465`), filling `Porcentagem alvo (X%) *` is wrapped in `if ((await pctLabel.count()) > 0)` without asserting `created.targetPercent === 100` afterward; if `pctLabel` ever stopped matching, `BscModule.tsx:508` defaults `targetPercent` to `80` and the test would silently pass.

---

## 3. Challenge Report

## Challenge Summary

**Overall risk assessment**: HIGH (1 confirmed blocker test selector bug + 2 M2/M3 label-contract fragility risks + 1 unguarded default assertion in Tier 1/2)

## Challenges

### [Critical] Challenge 1 — Confirmed Test Selector Mismatch on `ParentItemDetailModal` Close (`T1-A6-05`, `T2-A6-03`, `helpers/browser.ts`)
- **Assumption challenged**: Tests assume all dialogs use `Modal.tsx`'s `button[aria-label="Fechar janela"]`.
- **Attack scenario**: Empirically reproduced against live M2 `ParentItemDetailModal`: `modal.locator('button[aria-label="Fechar janela"]').count() === 0`, while `modal.locator('button[aria-label="Fechar detalhes"]').count() === 1`. Both `tier1-feature-coverage.test.ts:1886` (`T1-A6-05`) and `tier2-boundary-corner.test.ts:1290` (`T2-A6-03`), plus `helpers/browser.ts:553` (`closeModalIfOpen`), will time out after 8000ms even with compliant M3.
- **Blast radius**: Blocks M4 E2E gate (`T1-A6-05`, `T2-A6-03`, and `T3-04` in Tier 3).
- **Mitigation**: Update `T1-A6-05:1886`, `T2-A6-03:1290` (and `T3-04:324`) to `modal.locator('button[aria-label="Fechar detalhes"], button[aria-label="Fechar janela"]').first().click()` and include `button[aria-label="Fechar detalhes"]` in `closeModalIfOpen` (`helpers/browser.ts:553`).

### [Medium] Challenge 2 — Label Contract Drift Between M2 (`BscModule`/`ParentItemDetailModal`) and `T1-A3-01..03`
- **Assumption challenged**: `T1-A3-01:745` and `T1-A3-02:793,819` assume M3 `GoalsModule.tsx` retains legacy label `"Valor desejado"`, and `T1-A3-03:905` assumes `"Tarefa alvo"` has no hyphen.
- **Attack scenario**: Merged M2 `BscModule.tsx:1628-1632` uses `"Valor alvo reduzido *"` / `"Valor alvo desejado *"` (does NOT match `/Valor desejado/i`), and `ParentItemDetailModal.tsx:1480` uses `"Tarefa-alvo"` (does NOT match `/Tarefa alvo/i`). Note Reviewer 1 flagged `T1-A3-02` & `T1-A3-03`, and we additionally flag **`T1-A3-01:745`** (`label` hasText `/Valor desejado/i`).
- **Blast radius**: False-negative failures in `T1-A3-01`, `T1-A3-02`, and `T1-A3-03` if M3 adopts M2's unified wording.
- **Mitigation**: Broaden regexes in `tier1-feature-coverage.test.ts:745,793,819` to `/Valor desejado|Valor alvo/i` and `:905` to `/Tarefa-?alvo|Tarefa específica|Indicador de tarefa|Atividade alvo/i`.

### [Low] Challenge 3 — Conditional `if (pctLabel.count() > 0)` Without `targetPercent === 100` Assertion in `T1-A2-02`
- **Assumption challenged**: `T1-A2-02` (`tier1-feature-coverage.test.ts:443-465`) guarantees the UI set `targetPercent` to `100` instead of falling back to `BscModule.tsx:508`'s default `80`.
- **Attack scenario**: While our live probe confirmed `pctLabelCount === 1` and `targetPercent === 100` right now, if the label changes in `BscModule.tsx`, the `if ((await pctLabel.count()) > 0)` block is silently skipped and `created.targetPercent` becomes `80`, which lines `459-465` never assert.
- **Blast radius**: Could mask a broken numeric input selector in `T1-A2-02`.
- **Mitigation**: Assert `assert.equal(created.targetPercent, 100)` after `assert.equal(created.goalType, 'target_percent')` in `T1-A2-02`.

## Stress Test Results
- `T1-A1-0[1-5]:|T1-A2-0[12356]:|T1-A3-06:|T1-A4-0[1-6]:|T1-A5-0[1345]:` → expected PASS → **21/21 PASS** (`70.75s`) → **PASS**
- `T2-A1-0[1-5]:|T2-A2-0[1235]:|T2-A3-0[1-5]:|T2-A4-0[1-6]:|T2-A5-0[1-4]:` → expected PASS → **24/24 PASS** (`17.54s`) → **PASS**
- `T1-A2-02|T1-A2-03|T1-A4-05|T1-A4-06|T2-A2-05|T2-A4-05` (2x consecutive runs) → expected 100% deterministic PASS → **12/12 PASS** → **PASS**
- `T2-A2-04|T2-A3-06` → expected expose backend validation defects → **`HTTP 500 FK failed` / `HTTP 201 on targetPercent: 0`** → **PASS (test exposes real defects)**
- Live M2 `ParentItemDetailModal` close probe → expected `button[aria-label="Fechar janela"]` present → **`count === 0` (`Fechar detalhes` `count === 1`)** → **FAIL (confirmed test bug)**

## Unchallenged Areas
- `E2E_SERVER_MODE=production` (`npm run build` + `dist/`) — reserved for M4 final gate after M3 merge.
- Live execution of M3-only UI tests (`T1-A3-01..05`, `T1-A5-02`, `T1-A6-01..05`, `T2-A5-05`, `T2-A6-01..05`) — `GoalsModule.tsx` and `ActionPlansModule.tsx` M3 changes are not yet merged (challenged statically + via M2 `ParentItemDetailModal` live DOM).

---

## 4. Caveats
- All empirical test runs used `E2E_SERVER_MODE=dev` against isolated `/tmp` SQLite databases; production bundle (`dist/`) behavior and PostgreSQL dialect were not executed in this turn.
- During our final `/tmp` listing, `/tmp/bph_e2e_t3_3941_1796382980932.sqlite*` belonged to an active parallel Challenger 2 (`PID 3941`, `R+`) `tier3` process and was intentionally left untouched.

---

## 5. Conclusion
**Verdict: CHALLENGE_FOUND**

Empirically verified that all 45 runnable Tier 1 (`21/21`) and Tier 2 (`24/24`) tests—including newly unblocked M2 Cascade Map tests `T1-A2-06` and `T2-A2-02`—pass deterministically (`12/12` across two consecutive runs on the Iteration 2 remediations), `T2-A2-04` and `T2-A3-06` cleanly expose real backend validation defects for M4, and `./data/bph.sqlite` remains bit-for-bit untouched. However, a live browser probe against merged M2 `ParentItemDetailModal.tsx` empirically confirms Reviewer 1's blocking defect (`button[aria-label="Fechar janela"]` has count `0` vs `button[aria-label="Fechar detalhes"]` count `1`) affecting `T1-A6-05`, `T2-A6-03`, and `closeModalIfOpen`, and also identifies `T1-A3-01:745` (`/Valor desejado/i`) and `T1-A2-02` (missing `assert.equal(created.targetPercent, 100)`) for test-side hardening before Iteration 3 closes.

---

## 6. Verification Method
From `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. Confirm `shasum -a 256 ./data/bph.sqlite` equals `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`, `lsof -i :3199` is empty, and `./node_modules/.bin/tsc --noEmit` exits `0`.
2. Re-run runnable Tier 1 & Tier 2 suites:
   ```sh
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T1-A1-0[1-5]:|T1-A2-0[12356]:|T1-A3-06:|T1-A4-0[1-6]:|T1-A5-0[1345]:" tests/e2e/tier1-feature-coverage.test.ts
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A1-0[1-5]:|T2-A2-0[1235]:|T2-A3-0[1-5]:|T2-A4-0[1-6]:|T2-A5-0[1-4]:" tests/e2e/tier2-boundary-corner.test.ts
   ```
3. After Test Writer patches `Fechar detalhes`, `/Valor desejado|Valor alvo/i` (`T1-A3-01` & `T1-A3-02`), `Tarefa-?alvo` (`T1-A3-03`), and `assert.equal(created.targetPercent, 100)` (`T1-A2-02`), inspect `grep -rnE "Fechar janela|Valor desejado" tests/e2e/` and re-run `tsc --noEmit`.

**Invalidation condition**: Any edit to `tests/e2e/**`, `src/**`, or `server/**` invalidates these empirical results and requires re-running Steps 1–3.
