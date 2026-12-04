# Handoff Report — Explorer 1 (`teamwork_explorer_e2e_r1_1`)

**Resumo Executivo:** O ambiente macOS (`arm64`, Node `v22.14.0`, Chrome `158.0.8127.89`, `tsx` `4.21.0`) suporta execução E2E 100% isolada e sem poluição do repositório usando `./node_modules/.bin/tsx --test` (`node:test`) com `playwright-core` instalado sob demanda em `/tmp/bph_e2e_runner` direcionado ao Google Chrome local (`channel: 'chrome'`, fallback para `chrome-headless-shell` em `~/.cache/puppeteer`). A inicialização isolada em SQLite (`PORT=3199`, `BPH_DB_PATH=/tmp/bph_e2e_test.sqlite`) preserva `./data/bph.sqlite` intacto (SHA-256 verificado) e evita `.env` PostgreSQL; além disso, identificamos uma diferença crítica entre `NODE_ENV=test` (conflito de WebSocket Vite na porta `24678` + `404 /favicon.ico`) e `NODE_ENV=production` (após `npm run build`, com `0` erros de console/página/HTTP).

---

## 1. Observation

### 1.1 Versões de Runtime, Pacotes e Browsers no macOS
- **OS & Arquitetura (`uname -m && sw_vers`):** `arm64`, macOS `15.7.3` (`BuildVersion: 24G419`).
- **Node / npm / npx (`node -v && npm -v && npx -v`):**
  - `node`: `v22.14.0`
  - `npm`: `10.9.2`
  - `npx`: `10.9.2`
- **Projeto (`package.json`, linhas 5, 13, 31, 36–38):**
  - `"type": "module"`
  - `"tsx": "^4.21.0"` instalado localmente em `./node_modules/.bin/tsx`
  - `"engines": { "node": ">=22.0.0" }`
  - Nenhum `package-lock.json` presente (`ls -la package-lock.json` → inexistente; há `bun.lock`).
- **Browsers instalados localmente:**
  - `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` → `Google Chrome 158.0.8127.89`
  - `/Applications/Safari.app/Contents/MacOS/Safari` → presente
  - Edge / Chromium / Brave em `/Applications` → ausentes
- **Caches de automação:**
  - `~/Library/Caches/ms-playwright` → inexistente (`no ms-playwright cache`)
  - `~/.cache/puppeteer` → presente com:
    - `chrome/mac_arm-148.0.7778.97`
    - `chrome-headless-shell/mac_arm-148.0.7778.97/chrome-headless-shell-mac-arm64/chrome-headless-shell` (`148.0.7778.97`)
  - `~/.npm/_npx` → contém `chrome-devtools-mcp@^1.15.0`, `tsx@^4.21.0`, etc. (não contém `playwright` nem `playwright-core`).
  - `npm list -g --depth=0` → apenas `corepack@0.31.0` e `npm@10.9.2`.

### 1.2 Teste de `playwright-core` Zero-Pollution em `/tmp`
- Instalação isolada via `npm --prefix /tmp/bph_e2e_probe install --no-save playwright-core@latest --silent` instalou `playwright-core@1.65.2` sem baixar browsers e sem alterar `package.json` do projeto.
- Observação sobre ESM vs CJS com `tsx`:
  - `tsx -e "..."` e arquivos `.ts` fora de um diretório com `"type": "module"` compilam via esbuild em CJS e falham se houver *top-level await* (`ERROR: Top-level await is currently not supported with the "cjs" output format`).
  - Em arquivos `.mts` ou dentro de função `async` (`import(pathToFileURL('/tmp/bph_e2e_runner/node_modules/playwright-core/index.mjs').href)`), `./node_modules/.bin/tsx --test` executou `node:test` com 100% de sucesso nos 3 modos:
    - `chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] })` → `158.0.8127.89` (`PASS`, `2396ms` cold start)
    - `chromium.launch({ channel: 'chrome', headless: true })` → `158.0.8127.89` (`PASS`, `714ms`)
    - `chromium.launch({ executablePath: '~/.cache/puppeteer/chrome-headless-shell/mac_arm-148.0.7778.97/chrome-headless-shell-mac-arm64/chrome-headless-shell', headless: true })` → `148.0.7778.97` (`PASS`, `1438ms`)

### 1.3 Precedência de Variáveis de Ambiente e Isolamento de Banco (`server.ts`, `server/env.ts`, `server/dal/index.ts`, `server/app.ts`)
- `server.ts:1` e `server/app.ts:1` executam `import 'dotenv/config';` (carrega `.env` sem sobrescrever variáveis já definidas no `process.env`).
- Variáveis presentes no `.env` (apenas nomes verificados): `NODE_ENV`, `PORT`, `APP_URL`, `SESSION_SECRET`, `CORS_ALLOWED_ORIGINS`, `TRUST_PROXY`, `FORCE_HTTPS`, `SESSION_TTL_HOURS`, `ADMIN_PASSCODE`, `SINGLE_USER_MODE`, `ADMIN_ALLOWED_EMAIL`, `ADMIN_NOTIFY_EMAIL`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `BPH_DB_CLIENT`, `DATABASE_URL`, `BPH_DB_SCHEMA`, `BPH_DB_TABLE_PREFIX`, `BPH_DB_SSL`, `BPH_DB_PATH`, `BPH_BACKUP_DIR`, `BPH_BACKUP_RETENTION_COUNT`, `BPH_DAILY_BACKUP_HOUR`, `GEMINI_API_KEY`.
- Em `server/env.ts:70-83`:
  - `BPH_DB_CLIENT=sqlite` garante `resolvedDbClient = 'sqlite'` (desde que `VERCEL` não esteja definido), e `server/dal/index.ts:30-41` cria `SqliteDataAdapter` em `env.dbPath` sem instanciar `PostgresDataAdapter`.
  - `ADMIN_ALLOWED_EMAIL=""` e `ADMIN_PASSCODE=""` no ambiente impedem `dotenv/config` de injetar valores do `.env` porque strings vazias já existem em `process.env`.
  - **Ponto de atenção**: se `.env` definir `FORCE_HTTPS=true`, `TRUST_PROXY=true` ou `CORS_ALLOWED_ORIGINS`, essas variáveis só não interferem se sobrescritas explicitamente (ex.: `FORCE_HTTPS=false TRUST_PROXY=false CORS_ALLOWED_ORIGINS=""`). No modo `NODE_ENV=test`, `server/app.ts:50` não redireciona HTTPS porque verifica `if (env.isProduction && env.forceHttps ...)`.

### 1.4 Verificação do Servidor Isolado na Porta `3199`
- **Checksum antes:** `./data/bph.sqlite` SHA-256 `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`, `stat` `1796260020 315392`.
- **Comando `NODE_ENV=test` (exato da especificação):**
  ```sh
  PORT=3199 NODE_ENV=test BPH_DB_CLIENT=sqlite BPH_DB_PATH=/tmp/bph_e2e_test.sqlite BPH_BACKUP_DIR=/tmp/bph_e2e_backups ADMIN_ALLOWED_EMAIL="" ADMIN_PASSCODE="" SINGLE_USER_MODE=true SESSION_SECRET=e2e-local-test-secret-minimum-32-chars ./node_modules/.bin/tsx server.ts
  ```
  - Log de boot:
    - `[Migration] Backup SQLite gerado em: /tmp/bph_e2e_backups/2026-12-03_1749.sqlite`
    - `[Backup] Backup diário automático gerado: daily_2026-12-03.sqlite`
    - `WebSocket server error: Port 24678 is already in use`
    - `Business Performance Hub running on http://0.0.0.0:3199 (test | sqlite)`
  - `GET /api/auth/status` → `HTTP 200`, `{"initialized":false,"envPasscodeActive":false,"singleUserMode":true,"restrictedEmailSetup":false}`
  - `GET /api/health` → `HTTP 200`, `{"status":"ok","database":"ok","engine":"sqlite"}`
  - `GET /` → `HTTP 200`, HTML React + `<script type="module" src="/@vite/client"></script>`
  - Renderização em Chrome Headless (`dtMs: 1432`, `bodyLen: 928`, título `"Business Performance Hub — Plataforma de Consultoria e Performance Empresarial"`):
    - Mesmo com `DISABLE_HMR=true` (configurado em `vite.config.ts:39`), Vite 8 em `middlewareMode: true` (`server.ts:19-22`) ainda tentou abrir a porta `24678` (ocupada neste host pelo processo externo `node` PID `21933`, `lsof -i :24678`) e injetou `/@vite/client`, gerando no browser:
      - `consoleErrors`: `ws://127.0.0.1:24678` handshake 400 + `[vite] failed to connect to websocket` + `Failed to load resource: 404 (Not Found)` (`GET /favicon.ico` → `HTTP 404` no dev server Vite).
      - `pageErrors`: `"Error: WebSocket closed without opened."`
      - `failedReqs` (`response >= 400` de recursos da app): `[]`.
- **Teste comparativo em `NODE_ENV=production` (servindo `dist/` pré-compilado com `FORCE_HTTPS=false TRUST_PROXY=false CORS_ALLOWED_ORIGINS=""`):**
  - Log de boot: `Business Performance Hub running on http://0.0.0.0:3199 (production | sqlite)`
  - Renderização em Chrome Headless:
    - `bodyLen: 928`
    - `consoleErrors: []`
    - `pageErrors: []`
    - `httpErrors: []`
    - `reqFailed: []`
- **Pós-encerramento e limpeza:**
  - `kill $SRV_PID` encerrou o servidor limpo; `lsof -i :3199` → porta livre.
  - Arquivos temporários `/tmp/bph_e2e_test.sqlite*`, `/tmp/bph_e2e_backups`, logs e diretórios de probe removidos.
  - **Checksum depois:** `./data/bph.sqlite` SHA-256 `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`, `stat` `1796260020 315392` (inalterado byte a byte).

---

## 2. Logic Chain

1. **Zero-Pollution Browser Driver (`playwright-core` em `/tmp/bph_e2e_runner`)**:
   - Como `SCOPE.md` proíbe alterar `package.json`, não podemos adicionar `playwright` ou `@playwright/test` às `devDependencies`.
   - `playwright-core` não existe no cache `~/.npm/_npx`, porém instala em segundos para `/tmp/bph_e2e_runner` via `npm --prefix /tmp/bph_e2e_runner install --no-save playwright-core@latest` sem baixar navegadores e sem tocar no repositório.
   - O sistema já possui Google Chrome `158.0.8127.89` (`/Applications/Google Chrome.app`) e `chrome-headless-shell` `148.0.7778.97` (`~/.cache/puppeteer`). `playwright-core` com `channel: 'chrome'` abre em ~714ms (com fallback automático para `executablePath` do Chrome ou do `chrome-headless-shell`).
2. **Test Runner (`./node_modules/.bin/tsx --test` + `node:test`)**:
   - O projeto já usa `tsx --test` em `package.json:13` e possui `"type": "module"` (`package.json:5`).
   - Importar `playwright-core` dinamicamente via `import(pathToFileURL('/tmp/bph_e2e_runner/node_modules/playwright-core/index.mjs').href)` dentro de uma função `async` (`loadPlaywright()`) evita dependência de `NODE_PATH` em ESM e evita erros de *top-level await* caso algum script rode fora de contexto ESM.
   - Um pequeno bootstrapper em `tests/e2e/helpers/browser.ts` pode verificar se `/tmp/bph_e2e_runner/node_modules/playwright-core/index.mjs` existe e, se ausente, rodar automaticamente `npm --prefix /tmp/bph_e2e_runner install --no-save playwright-core` (respeitando também variável opcional `BPH_E2E_RUNNER_DIR`).
3. **Estratégia de Servidor Isolado (`NODE_ENV=production` vs `NODE_ENV=test`)**:
   - Em `NODE_ENV=test`, `server.ts` sempre sobe Vite em `middlewareMode: true`, que no Vite 8 tenta usar a porta fixa `24678` para WS de HMR mesmo com `DISABLE_HMR=true`. Como há outro Vite na máquina ocupando `24678` (e `/favicon.ico` retorna 404 no dev server), `pageErrors` registra `"Error: WebSocket closed without opened."`.
   - Em `NODE_ENV=production` (com `dist/` recém-compilado via `npm run build`), `server.ts:25-29` serve `dist/` estaticamente e faz fallback para `index.html`, eliminando o cliente Vite e entregando **zero** `consoleErrors`, `pageErrors` e `httpErrors`.
   - Portanto:
     - **Default recomendado no harness** quando `E2E_MODE=production` (ou no Gate final M4): executar `npm run build` antes (opcional/configurável) e subir o servidor com `NODE_ENV=production FORCE_HTTPS=false TRUST_PROXY=false CORS_ALLOWED_ORIGINS="" APP_URL="" RESEND_API_KEY="" ADMIN_ALLOWED_EMAIL="" ADMIN_PASSCODE="" SINGLE_USER_MODE=true`. Assertividade estrita: `0` console errors, `0` page errors, `0` failed requests, `0` API 5xx.
     - **Modo rápido iterativo (`E2E_MODE=dev` / `NODE_ENV=test`)** útil enquanto M1–M3 ainda editam `src/**` sem rebuild: sobe com `NODE_ENV=test` (sem precisar `npm run build`), mas o coletor de erros de browser do harness **filtra exclusivamente** o erro conhecido do `@vite/client` WS porta `24678` e `/favicon.ico` 404, continuando a falhar em qualquer erro de JS da aplicação, React ErrorBoundary ou requisição `/api/**` >= 400 inesperada.
4. **Isolamento Total de Dados**:
   - Cada execução do harness deve usar um arquivo único em `/tmp` (ex.: `/tmp/bph_e2e_${process.pid}_${Date.now()}.sqlite`) e diretório de backup próprio em `/tmp/bph_e2e_backups_${process.pid}_${Date.now()}`, com `cleanup` em `finally`/signal handlers e sobrescrita explícita de todas as variáveis sensíveis de `.env` (`BPH_DB_CLIENT=sqlite`, `DATABASE_URL=""`, `ADMIN_ALLOWED_EMAIL=""`, `ADMIN_PASSCODE=""`, `ADMIN_NOTIFY_EMAIL=""`, `RESEND_API_KEY=""`, `FORCE_HTTPS=false`, `TRUST_PROXY=false`, `CORS_ALLOWED_ORIGINS=""`).

---

## 3. Caveats

- **Fluxos funcionais pós-login não exercitados nesta sonda:** Por escopo do Round 1, testamos boot, `/api/auth/status`, `/api/health` e renderização da tela inicial sem criar usuário nem executar CRUD de Objetivos/Metas/Tarefas (responsabilidade da suíte a ser escrita em `tests/e2e/**`).
- **Dependência de rede/cache npm na primeira execução em ambiente limpo:** `npm --prefix /tmp/bph_e2e_runner install --no-save playwright-core` funciona offline se já estiver no cache local do npm (`~/.npm`), mas na primeira vez em uma máquina sem cache requer acesso ao registry npm.
- **Execução concorrente de M1–M3:** Durante a sonda, havia modificações em andamento na working tree (M1). O `dist/` atual (`Dec 3 17:42`) pode ficar defasado à medida que M2/M3 alterarem `src/**`; logo, na Fase M4 (ou sempre que rodar `E2E_MODE=production`), `npm run build` deve preceder os testes.
- **Porta `24678` ocupada no host atual:** Processo externo `node` PID `21933` escuta em `24678` (`* :proactivate`). Não encerramos esse processo por pertencer a outro ambiente/serviço do usuário.

---

## 4. Conclusion

Recomenda-se adotar a seguinte arquitetura em `tests/e2e/**` e documentá-la em `TEST_INFRA.md`:

1. **Runner & Linguagem:**
   - Arquivos em `tests/e2e/**/*.test.ts` (ou `.mts`) executados via `./node_modules/.bin/tsx --test` usando `node:test` e `node:assert/strict` (zero novas dependências em `package.json`).
2. **Driver de Browser Zero-Pollution (`tests/e2e/helpers/browser.ts`):**
   - Diretório isolado `/tmp/bph_e2e_runner` (configurável via `BPH_E2E_RUNNER_DIR`).
   - Bootstrap automático: se `playwright-core/index.mjs` não existir em `/tmp/bph_e2e_runner`, executa `npm --prefix /tmp/bph_e2e_runner install --no-save playwright-core --silent`.
   - Import dinâmico ESM: `import(pathToFileURL(pwEntry).href)`.
   - Resolução de browser:
     1. `chromium.launch({ channel: 'chrome', headless: true })` (se `/Applications/Google Chrome.app` existir);
     2. Fallback: `chrome-headless-shell` em `~/.cache/puppeteer/chrome-headless-shell/**/chrome-headless-shell`.
3. **Ciclo de Vida do Servidor Isolado (`tests/e2e/helpers/server.ts`):**
   - Seleciona porta livre (default `3199` ou porta efêmera `0`/livre via `net.createServer()` para evitar conflitos paralelos).
   - Cria paths exclusivos em `/tmp`: `BPH_DB_PATH=/tmp/bph_e2e_${runId}.sqlite` e `BPH_BACKUP_DIR=/tmp/bph_e2e_backups_${runId}`.
   - Sobrescreve explicitamente variáveis de `.env`:
     - `BPH_DB_CLIENT=sqlite`, `DATABASE_URL=""`, `ADMIN_ALLOWED_EMAIL=""`, `ADMIN_PASSCODE=""`, `ADMIN_NOTIFY_EMAIL=""`, `RESEND_API_KEY=""`, `SINGLE_USER_MODE=true`, `SESSION_SECRET=e2e-local-test-secret-minimum-32-chars`, `FORCE_HTTPS=false`, `TRUST_PROXY=false`, `CORS_ALLOWED_ORIGINS=""`, `APP_URL=""`.
   - Suporta `E2E_SERVER_MODE=production` (padrão no Gate final após `npm run build` — assertividade estrita de 0 erros) e `E2E_SERVER_MODE=dev` (`NODE_ENV=test` — útil antes do rebuild de M2/M3, filtrando exclusivamente o ruído conhecido de WS Vite `24678` e `/favicon.ico` 404).
   - Aguarda `GET /api/auth/status` retornar HTTP `200`, suporta `restart()` (para validar persistência real após reinício do processo servidor) e garante `SIGTERM` → `SIGKILL` + remoção dos arquivos em `/tmp` no `finally`.
4. **Organização recomendada em `tests/e2e/`:**
   - `tests/e2e/helpers/browser.ts` — bootstrap `playwright-core` + launch Chrome + captura estrita de `console.error`, `pageerror`, `requestfailed` e respostas `>= 500` (e `>= 400` não esperadas).
   - `tests/e2e/helpers/server.ts` — spawn/healthcheck/restart/teardown do servidor SQLite isolado em `/tmp`.
   - `tests/e2e/helpers/api.ts` — cliente HTTP fino (`fetch`) para setup/login/seed/cleanup e assertions de persistência API↔DB.
   - `tests/e2e/tier1-smoke-auth-cascade.test.ts` (Tier 1)
   - `tests/e2e/tier2-compatibility-edge-cases.test.ts` (Tier 2)
   - `tests/e2e/tier3-goal-types-propagation.test.ts` (Tier 3)
   - `tests/e2e/tier4-cross-module-navigation.test.ts` (Tier 4)
   - `tests/e2e/run-all.ts` (orquestrador opcional que garante `build` em modo `production` e executa Tiers 1–4 sequencialmente com código de saída explícito).

---

## 5. Verification Method

Para verificar independentemente todos os achados desta sonda sem alterar arquivos do projeto:

1. **Verificar runtime e browsers disponíveis:**
   ```sh
   node -v && npm -v && "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --version && ls -la ~/.cache/puppeteer/chrome-headless-shell
   ```
2. **Verificar driver zero-pollution `playwright-core` + `tsx --test`:**
   ```sh
   rm -rf /tmp/bph_e2e_verify && mkdir -p /tmp/bph_e2e_verify
   npm --prefix /tmp/bph_e2e_verify install --no-save playwright-core@latest --silent
   ./node_modules/.bin/tsx -e "import('node:url').then(async ({pathToFileURL}) => { const {chromium} = await import(pathToFileURL('/tmp/bph_e2e_verify/node_modules/playwright-core/index.mjs').href); const b = await chromium.launch({channel:'chrome', headless:true}); console.log(b.version()); await b.close(); })"
   rm -rf /tmp/bph_e2e_verify
   ```
3. **Verificar isolamento de banco e boot do servidor em `/tmp`:**
   ```sh
   shasum -a 256 ./data/bph.sqlite
   PORT=3199 NODE_ENV=production FORCE_HTTPS=false TRUST_PROXY=false CORS_ALLOWED_ORIGINS="" BPH_DB_CLIENT=sqlite BPH_DB_PATH=/tmp/bph_e2e_verify.sqlite BPH_BACKUP_DIR=/tmp/bph_e2e_verify_backups ADMIN_ALLOWED_EMAIL="" ADMIN_PASSCODE="" SINGLE_USER_MODE=true SESSION_SECRET=e2e-local-test-secret-minimum-32-chars ./node_modules/.bin/tsx server.ts &
   PID=$!; sleep 2; curl -sS http://127.0.0.1:3199/api/auth/status; echo ""; kill $PID; wait $PID 2>/dev/null || true
   rm -rf /tmp/bph_e2e_verify.sqlite* /tmp/bph_e2e_verify_backups
   shasum -a 256 ./data/bph.sqlite
   ```
   (Os dois hashes SHA-256 de `./data/bph.sqlite` devem ser idênticos.)
4. **Condições de invalidação:**
   - Alteração de `server.ts`, `server/env.ts` ou `vite.config.ts` mudando `NODE_ENV=test` / `middlewareMode` / `dotenv`.
   - Remoção ou atualização incompatível de `/Applications/Google Chrome.app`.
