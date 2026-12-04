# E2E Test Infrastructure & Specification (`SISTEMA-DE-CONSULTORIA`)

## 1. Test Philosophy

This E2E test suite follows an **opaque-box, requirement-driven** testing methodology grounded in `.agents/teamwork/ORIGINAL_REQUEST.md` (`R1–R4`, `AC1–AC7`) and `PROJECT.md` (`F1–F14`, `§ Interface Contracts`):

- **Zero-Knowledge of Internal State**: Tests interact exclusively through the public surface of the running application—real HTTP endpoints (`/api/*`) and real rendered browser DOM (`playwright-core` driving headless Chromium/Chrome)—never importing `server/` or `src/` implementation internals and never asserting on private database implementation details directly.
- **Methodology Mix**:
  - **Category-Partition Testing (Tier 1)**: Covers every primary behavior across $N = 6$ orthogonal feature areas (`A1..A6`) derived from `R1..R4` and `F1..F14`.
  - **Boundary Value Analysis (BVA) & Error Path Testing (Tier 2)**: Exercises edge conditions (`0` linked tasks, `targetValue = 0`, `decrease` with `start <= target`, `currentValue = null`, backward task transition `done → in_progress`, orphan direct actions, `targetPercent` exact thresholds & clamping, invalid inputs, RBAC/IDOR rejections, archived records).
  - **Pairwise / Cross-Feature Interaction Testing (Tier 3)**: Tests multi-feature combinations (`A3 × A4`, `A4 × A5`, `A2 × A6`, `Kanban/Table/List/Calendar/Timeline`, checklist toggles × cascade, transformation endpoints, `usarBsc` toggle, Reports, Client Portal).
  - **Real-World End-to-End Workload Scenarios (Tier 4)**: Full consulting lifecycles executed in a real Chromium browser against the live Express + Vite/dist + isolated SQLite stack, explicitly verifying persistence across hard `page.reload()` and full logout + re-login with zero `console.error`, zero uncaught `pageerror`, and zero HTTP `>= 500` responses.
- **No Facade Tests**: Every test executes real requests/UI actions and asserts deterministic specification contracts. Tests are strictly independent (each tier file spawns an isolated temporary SQLite database in `/tmp` and cleans up unconditionally).

---

## 2. Feature Inventory Mapping

### 2.1 Requirement-Driven Feature Areas (`A1..A6`)

| Area ID | Feature Area Name | `ORIGINAL_REQUEST.md` | `PROJECT.md` Features | Tier 1 | Tier 2 |
|---|---|---|---|---|---|
| **A1** | Auth/Setup/Login, Company Management & Legacy Data Preservation | `R4`, `AC4`, `AC7` | `F1`, `F12` | 5 | 5 |
| **A2** | Sequential Flow: Objective → Goal/KR → Task 5W2H (Linked + Optional Unlinked) | `R1`, `AC4` | `F7`, `F8`, `F10`, `F11` | 6 | 5 |
| **A3** | Goal Types: `increase`, `decrease`, `task_indicator`, `target_percent`, legacy `target_range` | `R2`, `AC1` | `F2`, `F10` | 6 | 6 |
| **A4** | Bottom-Up Cascade Propagation & Persistence Across Reload/Re-login | `R2`, `AC1`, `AC2`, `AC7` | `F3`, `F5`, `F6` | 6 | 6 |
| **A5** | Numeric Indicator Protection vs Linked Task Contribution | `R2`, `AC3` | `F4`, `F10` | 5 | 5 |
| **A6** | Parent Link Modal (`ParentItemDetailModal`) & Tab Navigation | `R3`, `AC5` | `F9`, `F10`, `F11` | 5 | 5 |
| **Total** | — | `R1–R4`, `AC1–AC7` | `F1–F14` | **33** | **32** |

### 2.2 `PROJECT.md` Feature Mapping (`F1..F14` → Tiers 1–4)

| Feature | Summary | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|---|---|---|---|---|---|
| **F1** | Schema aditivo & preservação de registros sem vínculo | `T1-A1-01`, `T1-A1-04`, `T1-A2-05`, `T1-A3-01..05` | `T2-A1-05`, `T2-A2-03` | `T3-01`, `T3-03` | `T4-01`, `T4-02` |
| **F2** | 4 tipos de meta (`increase`, `decrease`, `task_indicator`, `target_percent`) + `target_range` | `T1-A3-01..06` | `T2-A3-01..06` | `T3-01`, `T3-06`, `T3-09`, `T3-10` | `T4-01`, `T4-02`, `T4-06` |
| **F3** | Edge cases D1 (`current_value=NULL`), D2 (`orphanActions`), D3 (`archived_at`) | `T1-A4-01..04` | `T2-A2-01`, `T2-A2-02`, `T2-A3-04`, `T2-A4-04`, `T2-A5-02` | `T3-01`, `T3-03` | `T4-02`, `T4-03`, `T4-04` |
| **F4** | Proteção bidirecional indicador numérico vs contribuição das tarefas | `T1-A5-01..05` | `T2-A5-01..05` | `T3-02`, `T3-10` | `T4-03` |
| **F5** | Disparo bottom-up em endpoints (`/bsc/objectives`, `/entries/batch`, `/indicators`, transformações) | `T1-A4-01..06` | `T2-A4-05`, `T2-A4-06` | `T3-02`, `T3-07` | `T4-01`, `T4-04` |
| **F6** | Atualizações parciais `PUT /goals/:id` e `PUT /action-plans/:id` (D8) | `T1-A4-01`, `T1-A4-02` | `T2-A2-05`, `T2-A4-01..03`, `T2-A5-03` | `T3-03`, `T3-06` | `T4-04`, `T4-05` |
| **F7** | Alinhamento operacional sequencial na navegação (`Objetivos → Metas → Planos 5W2H`) | `T1-A1-03`, `T1-A2-01` | `T2-A6-02` | `T3-08` | `T4-01`, `T4-02` |
| **F8** | Criação vinculada a partir de Objetivos & Mapa BSC/OKR | `T1-A2-02`, `T1-A2-06` | `T2-A2-02` | `T3-01`, `T3-08` | `T4-01`, `T4-02` |
| **F9** | Modal compartilhado `ParentItemDetailModal` + botão navegar para aba | `T1-A6-01..05` | `T2-A6-01..05` | `T3-04`, `T3-08` | `T4-01`, `T4-05` |
| **F10** | Gestão de Metas (`GoalsModule`) com 4 opções, Drawer, filtro, criar tarefa | `T1-A2-03`, `T1-A3-01..05`, `T1-A5-02`, `T1-A6-01` | `T2-A3-01`, `T2-A3-05`, `T2-A5-05` | `T3-01`, `T3-05`, `T3-09` | `T4-01`, `T4-03`, `T4-05` |
| **F11** | Gestão 5W2H (`ActionPlansModule`) views, filtros, vínculos clicáveis, checklist | `T1-A2-03..05`, `T1-A6-03`, `T1-A6-04` | `T2-A2-04`, `T2-A2-05`, `T2-A4-01` | `T3-03..06` | `T4-01`, `T4-02`, `T4-05` |
| **F12** | Consistência em Relatórios, Portal do Cliente e preservação R4 | `T1-A1-01..05` | `T2-A1-01..05` | `T3-09`, `T3-10` | `T4-01..06` |
| **F13** | Cobertura automatizada motor/API (complementada pelo E2E) | `T1-A3-01..06`, `T1-A4-01..06` | `T2-A3-01..06`, `T2-A4-01..06` | `T3-01..03`, `T3-07` | `T4-01..06` |
| **F14** | Suíte E2E opaca (Tiers 1–4) em instância SQLite isolada | 33 | 32 | 10 | 6 |

---

## 3. Test Architecture

### 3.1 Isolated SQLite Server (`/tmp`)
- **Zero Production/Dev Data Touch**: Never connects to PostgreSQL (`.env` `DATABASE_URL`) and never touches `./data/bph.sqlite`.
- Each server instance selects a free TCP port (defaulting to `3199` when free, falling back to an ephemeral OS-assigned port if busy) and creates an isolated database and backup directory in `/tmp`:
  - `BPH_DB_CLIENT=sqlite`
  - `BPH_DB_PATH=/tmp/bph_e2e_<runId>.sqlite`
  - `BPH_BACKUP_DIR=/tmp/bph_e2e_backups_<runId>`
- Explicit environment overrides block any `.env` bleed-through:
  - `DATABASE_URL=""`
  - `ADMIN_ALLOWED_EMAIL=""`
  - `ADMIN_PASSCODE=""`
  - `ADMIN_NOTIFY_EMAIL=""`
  - `RESEND_API_KEY=""`
  - `SINGLE_USER_MODE=true`
  - `SESSION_SECRET=e2e-local-test-secret-minimum-32-chars`
  - `FORCE_HTTPS=false`
  - `TRUST_PROXY=false`
  - `CORS_ALLOWED_ORIGINS=""`
  - `APP_URL=""`
- **Server Modes (`E2E_SERVER_MODE`)**:
  - `E2E_SERVER_MODE=production` (`NODE_ENV=production`): serves pre-built `dist/` via Express with **strict zero-tolerance** for browser `console.error`, `pageerror`, `requestfailed`, and unexpected HTTP `>= 400` / `>= 500`. Recommended for the final Gate (M4) after `npm run build`.
  - `E2E_SERVER_MODE=dev` (`NODE_ENV=test`, default during concurrent development): runs Express + Vite `middlewareMode` without needing a `dist/` rebuild. In `dev` mode only, the browser runtime error collector filters solely the known Vite HMR WebSocket port-24678 handshake noise and `/favicon.ico` 404, while continuing to fail strictly on any application JS error, React error, `requestfailed`, or API `>= 500`.
- **Lifecycle**: `startIsolatedServer()` polls `GET /api/auth/status` until HTTP `200`, supports `restart()` against the exact same `/tmp/bph_e2e_<runId>.sqlite` file to verify real process-restart durability, and guarantees `SIGTERM`/`SIGKILL` + `/tmp` cleanup in `finally` and `SIGINT`/`SIGTERM` handlers.

### 3.2 Zero-Pollution Browser Driver (`playwright-core` in `/tmp`)
- `package.json` is never modified.
- `tests/e2e/helpers/browser.ts` checks `BPH_E2E_RUNNER_DIR` (default `/tmp/bph_e2e_runner`). If `node_modules/playwright-core/index.mjs` is absent, it installs `playwright-core` via `npm --prefix /tmp/bph_e2e_runner install --no-save playwright-core --silent` (without downloading browsers) and imports it dynamically via `pathToFileURL`.
- Browser binary resolution:
  1. Local Google Chrome (`channel: 'chrome'`, headless) when `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` exists.
  2. Fallback to `chrome-headless-shell` in `~/.cache/puppeteer/chrome-headless-shell`.
- Custom UI helpers encapsulate opaque-box DOM contracts:
  - `SearchableSelect`: clicks `[role="combobox"]` → optional search input → clicks `[role="option"]` inside `[role="listbox"]`.
  - `BrNumericInput`: clicks formatted display button → fills `input[inputMode="decimal"]` → presses `Enter` or clicks `[aria-label="Confirmar valor"]`.
  - Memory-only auth token handling across `page.reload()`: re-authenticates through `#login-email`, `#login-password`, and `Entrar no painel` after reload.

### 3.3 Directory Layout & Test Runner
- Runner: `./node_modules/.bin/tsx --test` (`node:test` + `node:assert/strict`).

```text
TEST_INFRA.md
tests/e2e/
├── helpers/
│   ├── api.ts                           # Typed HTTP fetch client for /api/*
│   ├── browser.ts                       # playwright-core /tmp bootstrap, error guards, UI helpers
│   └── server.ts                        # Isolated SQLite server lifecycle, restart(), cleanup
├── tier1-feature-coverage.test.ts       # 33 tests: T1-A1-01 .. T1-A6-05
├── tier2-boundary-corner.test.ts        # 32 tests: T2-A1-01 .. T2-A6-05
├── tier3-pairwise-combinations.test.ts  # 10 tests: T3-01 .. T3-10
├── tier4-real-world-scenarios.test.ts   #  6 tests: T4-01 .. T4-06
└── run-all.ts                           # Unified entrypoint executing Tiers 1–4 with tier summary
```

### 3.4 Exact Run Commands

- **Run all 4 tiers in `dev` mode (no rebuild required)**:
  ```sh
  E2E_SERVER_MODE=dev ./node_modules/.bin/tsx tests/e2e/run-all.ts
  ```
- **Run all 4 tiers in `production` mode (strict 0-error gate after build)**:
  ```sh
  npm run build && E2E_SERVER_MODE=production ./node_modules/.bin/tsx tests/e2e/run-all.ts
  ```
- **Run an individual tier standalone**:
  ```sh
  E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test tests/e2e/tier1-feature-coverage.test.ts
  ```
- **Run baseline tests (`T1-A1-*`, `T2-A1-*`)**:
  ```sh
  E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T[12]-A1-0[1-5]:" tests/e2e/tier1-feature-coverage.test.ts tests/e2e/tier2-boundary-corner.test.ts
  ```

---

## 4. Real-World Application Scenarios (Tier 4)

| Scenario ID | Title | End-to-End Scope |
|---|---|---|
| `T4-01` | Full BSC Consulting Company Setup & Cascade Lifecycle (`usarBsc=true`) | Setup → Company (`usarBsc: true`) + Indicators → Objectives → 4 Goal Types (`increase`, `decrease`, `target_percent`, `task_indicator`) → 5W2H Tasks → Monthly Entries & Task Updates → `ParentItemDetailModal` + Tab Navigation → `Mapa BSC` → `Relatórios` → Reload + Re-login |
| `T4-02` | Non-BSC Sequential Flow & Legacy/Orphan Data Preservation (`usarBsc=false`) | Legacy unlinked Goal (`goalType: null, objectiveId: null`), `target_range` Goal, unlinked Task → `usarBsc: false` sequential sidebar (`Identidade & Objetivos → Metas → Planos 5W2H`, no `Mapa BSC`) → Direct orphan action under Objective → Transition to KR-based consolidation → Reload + Re-login |
| `T4-03` | Numeric Indicator Protection Under Concurrent Task Execution | Numeric `increase` (`currentValue: null`) + `decrease` Goals → 3 linked 5W2H Tasks completed (`100%`) → Verify Drawer shows task contribution while `currentValue` remains untouched (`null` / initial) → Post monthly entries → Reload + Re-login |
| `T4-04` | Cross-Module Transformation (`Raio-X` / `Simulações` / `Mapa Mental`) + Reparenting & Deletion | `initial-analysis/apply` → `mindmaps/:id/transform` → `simulations/:id/transform-plan` → Goal reparenting (`PUT /goals/:id`) + Action unlinking/relinking → Objective deletion (`DELETE /bsc/objectives/:id`) → Adjacent modules (`Dashboard`, `Diagnóstico`, `Acompanhamentos`) health → Reload + Re-login |
| `T4-05` | Multi-View Execution, Backward Transition, Parent Modal Drill-Down & Strategic Report | Objective → `target_percent` (60%) → 2 Tasks with checklists → Execution across `Kanban`, `Tabela`, `Lista` with `goalFilter` → Backward transition `done → in_progress` without explicit `completionPercent` → Parent Modal drill-down (`Task → Goal → Objective`) → Saved Strategic Report → Reload + Re-login |
| `T4-06` | Multi-Company Isolation, Client Portal Audit & Graceful Error Recovery | Alpha vs Beta tenant isolation → Invalid UI/API error handling (zero `5xx`, zero crash) → Consultant logs out, approved `CLIENT` user logs into `/portal` → Verifies Alpha 4-type goals & RBAC `403` isolation → Consultant re-login & integrity check |

---

## 5. Coverage Thresholds

| Tier | Description | Required Minimum | Implemented Count | Status |
|---|---|---|---|---|
| **Tier 1** | Feature Coverage ($\ge 5 \times 6$ areas) | $\ge 30$ | **33** (`T1-A1-01`..`T1-A6-05`) | Met |
| **Tier 2** | Boundary & Corner Cases ($\ge 5 \times 6$ areas) | $\ge 30$ | **32** (`T2-A1-01`..`T2-A6-05`) | Met |
| **Tier 3** | Pairwise Combinations ($\ge N = 6$) | $\ge 6$ | **10** (`T3-01`..`T3-10`) | Met |
| **Tier 4** | Real-World Scenarios ($\ge \max(5, N/2)$) | $\ge 5$ | **6** (`T4-01`..`T4-06`) | Met |
| **Total** | Full E2E Suite | $\ge 71$ | **81** | Met |
