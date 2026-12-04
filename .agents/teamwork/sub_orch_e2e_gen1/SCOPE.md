# Scope: E2E Testing Track (Opaque-Box Tiers 1–4)

## Architecture
- Opaque-box E2E test suite exercising the real full-stack application (browser UI + HTTP API + isolated SQLite DB persistence across reload and re-login).
- Output restricted exclusively to:
  - `TEST_INFRA.md` (project root)
  - `tests/e2e/**` (test runner, helpers, Tiers 1–4 suites)
  - `TEST_READY.md` (project root, published only after passing Gate)
- Zero modifications to `src/**`, `server/**`, or `package.json`.
- Always runs against an isolated temporary SQLite database in `/tmp` with `ADMIN_ALLOWED_EMAIL=""` and dedicated `PORT` (never touching `.env` PostgreSQL or `./data/bph.sqlite`).

## Feature Inventory (Coverage Mapping from PROJECT.md & ORIGINAL_REQUEST.md)

| # | Feature / Requirement | E2E Coverage Target | Status |
|---|-----------------------|---------------------|--------|
| F1 | Schema aditivo e retrocompatível / preservação de registros sem vínculo | Tiers 1, 2 (orphan items `objectiveId: null, goalId: null`, reload) | PLANNED |
| F2 | 4 tipos de meta (`increase`, `decrease`, `task_indicator`, `target_percent`) + `target_range` | Tiers 1, 2, 3, 4 | PLANNED |
| F3 | Edge cases de cálculo (`currentValue=null`, 0 tarefas, ações diretas órfãs) | Tier 2 | PLANNED |
| F4 | Proteção bidirecional indicador numérico vs tarefas (contribuição visível sem sobrescrever `currentValue`) | Tiers 1, 3, 4 | PLANNED |
| F5 | Disparo bottom-up em endpoints (`/bsc/objectives`, `/entries/batch`, `/indicators`, `/goals`, `/action-plans`) | Tiers 1, 3 | PLANNED |
| F6 | Atualizações parciais de Metas e Tarefas (saída de `done`, limpeza/edição de `goalId`/`objectiveId`) | Tiers 2, 3 | PLANNED |
| F7 | Alinhamento operacional sequencial na navegação (`Objetivos → Metas (KRs) → Planos de Ação 5W2H`) | Tiers 1, 3, 4 | PLANNED |
| F8 | Criação vinculada a partir de Objetivos & Mapa BSC/OKR | Tiers 1, 3, 4 | PLANNED |
| F9 | Modal de detalhes do item superior (`ParentItemDetailModal`) + botão navegar para aba correspondente | Tiers 1, 3, 4 | PLANNED |
| F10 | Gestão de Metas (KRs) com 4 opções, filtro por objetivo, tarefas vinculadas, botão criar tarefa | Tiers 1, 2, 3, 4 | PLANNED |
| F11 | Gestão de Planos de Ação 5W2H vinculada, views (`kanban`, `table`, `list`), filtros, toggle checklist | Tiers 1, 2, 3, 4 | PLANNED |
| F12 | Consistência Cross-Module & Preservação R4 (auth/setup/login, empresas, relatórios, portal, zero console/5xx errors) | Tiers 1, 2, 4 | PLANNED |
| F14 | Infraestrutura e Suíte E2E Opaque-Box (Tiers 1–4) | All Tiers | IN_PROGRESS |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|--------------|--------|
| E2E-1 | E2E Infrastructure & Tiers 1–4 Suite | `TEST_INFRA.md`, `tests/e2e/**`, `TEST_READY.md` via Explorer → Test Writer → Reviewers → Challengers → Auditor | none | IN_PROGRESS |

## Interface Contracts
- Isolated Server Startup:
  `PORT=3199 NODE_ENV=test BPH_DB_CLIENT=sqlite BPH_DB_PATH=/tmp/bph_e2e_test.sqlite BPH_BACKUP_DIR=/tmp/bph_e2e_backups ADMIN_ALLOWED_EMAIL="" ADMIN_PASSCODE="" SINGLE_USER_MODE=true SESSION_SECRET=e2e-local-test-secret-minimum-32-chars ./node_modules/.bin/tsx server.ts`
- Note: While M1–M3 are implemented in parallel, baseline/auth/compatibility/syntax/runner execution against the isolated server is verified now, and full 100% pass of new M1–M3 features occurs in M4 (Final Milestone), documented clearly in `TEST_READY.md`.
