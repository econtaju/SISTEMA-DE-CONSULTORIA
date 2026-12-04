# BRIEFING — 2026-12-03T20:51:00Z

## Mission
Probe the local macOS environment and runtime to determine the best zero-pollution E2E browser/API execution strategy for SISTEMA-DE-CONSULTORIA, verify isolated SQLite server startup, and recommend the E2E harness/runner architecture for `tests/e2e/**`.

## 🔒 My Identity
- Archetype: Explorer (`teamwork_explorer_e2e_r1_1`)
- Roles: Explorer, Synthesizer
- Working directory: `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`
- State folder: `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_e2e_r1_1`
- Original parent: `b88a1971-552c-455a-b717-76cd398bccb5`
- Milestone: E2E Testing Track (Round 1 Probe)

## 🔒 Key Constraints
- Read-only investigation — do NOT implement or modify `src/**`, `server/**`, `package.json`, `.env`, or `./data/bph.sqlite`.
- NEVER run commands against PostgreSQL (`.env`). Always use the isolated SQLite environment variables if starting the server.
- Only write reports/state files inside `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_e2e_r1_1` (except temporary runtime probe directories in `/tmp` which must be cleaned up or noted cleanly).

## Current Parent
- Conversation ID: `b88a1971-552c-455a-b717-76cd398bccb5`
- Updated: 2026-12-03T20:51:00Z

## Investigation State
- **Explored paths**: `ORIGINAL_REQUEST.md`, `PROJECT.md`, `sub_orch_e2e/SCOPE.md`, `package.json`, `server.ts`, `server/env.ts`, `server/dal/index.ts`, `server/app.ts`, `server/auth.ts`, `server/db.ts`, `vite.config.ts`.
- **Key findings**:
  - Runtime: Node `v22.14.0`, npm/npx `10.9.2`, macOS `15.7.3` `arm64`, local `./node_modules/.bin/tsx` (`^4.21.0`).
  - Browsers: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` (`158.0.8127.89`), Puppeteer cache `chrome` + `chrome-headless-shell` (`mac_arm-148.0.7778.97`), Safari. No `~/Library/Caches/ms-playwright`.
  - Zero-pollution browser driver: `playwright-core@1.65.2` installed into `/tmp/bph_e2e_runner` via `npm --prefix /tmp/bph_e2e_runner install --no-save playwright-core@latest` + loaded dynamically via `import(pathToFileURL(...).href)` inside `./node_modules/.bin/tsx --test` works cleanly with `channel: 'chrome'` (714ms), `executablePath` Chrome (2.4s), and `chrome-headless-shell` (1.4s).
  - Isolated SQLite server (`PORT=3199`, `BPH_DB_CLIENT=sqlite`, `BPH_DB_PATH=/tmp/bph_e2e_test.sqlite`) starts cleanly, leaves `./data/bph.sqlite` byte-identical (verified SHA-256), and does not connect to `.env` Postgres.
  - Critical Vite discovery: `NODE_ENV=test` triggers Vite middleware WS port 24678 collision (external PID 21933) and `/favicon.ico` 404; `NODE_ENV=production` (serving built `dist/` with `FORCE_HTTPS=false TRUST_PROXY=false CORS_ALLOWED_ORIGINS=""`) yields 0 console errors, 0 page errors, and 0 HTTP errors.
- **Unexplored areas**: End-to-end auth/setup/CRUD UI flows (out of scope for Round 1 probe; handed off to Test Writer).

## Key Decisions Made
- Recommend `playwright-core` in `/tmp/bph_e2e_runner` + `./node_modules/.bin/tsx --test` + `node:test`/`node:assert/strict` with `channel: 'chrome'` primary and `chrome-headless-shell` fallback.
- Recommend supporting both `E2E_SERVER_MODE=production` (built `dist/`, strict zero console/page/HTTP errors gate) and `E2E_SERVER_MODE=dev` (`NODE_ENV=test`, filtering only Vite `@vite/client` WS 24678 / `/favicon.ico` if 24678 is occupied externally).

## Artifact Index
- `.agents/teamwork/teamwork_explorer_e2e_r1_1/DISPATCH.md` — Dispatch log
- `.agents/teamwork/teamwork_explorer_e2e_r1_1/BRIEFING.md` — Persistent working memory
- `.agents/teamwork/teamwork_explorer_e2e_r1_1/progress.md` — Liveness heartbeat
- `.agents/teamwork/teamwork_explorer_e2e_r1_1/handoff.md` — Final 5-component report
