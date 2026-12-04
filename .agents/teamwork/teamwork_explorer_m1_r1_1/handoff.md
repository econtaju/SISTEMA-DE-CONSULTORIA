# Handoff Report — Explorer 1 (M1 Iteração 1): F1 (Schema Aditivo) & Infraestrutura F13

**Resumo em 2 frases:** As 4 colunas aditivas de **F1** (`goal_type`, `target_percent`, `target_task_count`, `target_action_id`) devem ser adicionadas em `server/db.ts` via `ensureTableColumn('goals', ...)` com `DEFAULT NULL`, o que foi verificado compatível tanto com SQLite (`node:sqlite`) quanto com `translateSqliteToPostgres` (`"bph_consultoria"."bph_goals"`). Para **F13**, `server/app.ts` já exporta `createApiApp()` e `ensureDatabaseInitialized()`, mas devido ao `import 'dotenv/config'` (`server/app.ts:1`) e ao hoisting de ES modules (`"type": "module"`), `server/okrCascadeService.test.ts` precisa definir `process.env` (incluindo `BPH_DB_CLIENT='sqlite'`, `BPH_DB_PATH` e `BPH_BACKUP_DIR` em `/tmp`) **antes** de importar `./app.ts` dinamicamente (`await import('./app.ts')`), e `package.json` deve incluir os 12 arquivos atuais + `src/utils/engines.test.ts` + `src/utils/gamificationEngine.test.ts` + `server/okrCascadeService.test.ts`.

---

## 1. Observation

1. **Definição inicial de `goals` e colunas adicionadas por `ensureTableColumn` (`server/db.ts`)**:
   - `server/db.ts:228-251`: `CREATE TABLE IF NOT EXISTS goals` define as colunas base (`id`, `company_id`, `name`, `objective_id`, `indicator_id`, `initial_value`, `current_value`, `target_value`, `range_min`, `range_max`, `tolerance_percent`, `start_date`, `due_date`, `monthly_targets_json`, `owner_name`, `priority`, `direction`, `status`, `notes`, `archived_at`, `updated_at`).
   - `server/db.ts:581-590`: colunas adicionadas posteriormente não estão no `CREATE TABLE`, mas são garantidas de forma idempotente em toda inicialização via `ensureTableColumn`:
     - `goals`: `scenario_id` (`linha 584`), `tracking_mode` (`linha 585`), `progress_source` (`linha 586`), `responsible_id` (`linha 587`).
   - `server/db.ts:280`: `CREATE TABLE IF NOT EXISTS action_plans` é declarada **depois** de `goals` (`linha 228`).
   - Busca `grep -rnE "goal_type|target_percent|target_task_count|target_action_id" src server`: retornou `NO_MATCHES` (nenhuma dessas colunas existe ainda no código).

2. **Funcionamento de `ensureTableColumn` e `translateSqliteToPostgres` (`server/migrations.ts` & `server/dal/sqlDialect.ts`)**:
   - `server/migrations.ts:59-85`:
     - Em Postgres (`dataAdapter.dialect === 'postgres'`, linhas 64-77): resolve `physicalTable = resolvePhysicalTableName(table, env.dbTablePrefix)` (`'bph_goals'`), consulta `SELECT column_name as name FROM information_schema.columns WHERE table_schema = ? AND table_name = ?` com `[env.dbSchema, physicalTable]` e, se ausente, executa `await dataAdapter.execRaw(\`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}\`)`.
     - Em SQLite (linhas 79-84): consulta `PRAGMA table_info(${table})` e, se ausente, executa `await dataAdapter.execRaw(\`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}\`)`.
   - `server/dal/sqlDialect.ts:23`: `'goals'` faz parte de `BPH_TABLES` (36 tabelas — contagem validada por `server/dal/sqlDialect.test.ts:21`).
   - `server/dal/sqlDialect.ts:227-228, 256-266`: `tableClauseRe` inclui `ALTER\s+TABLE`, traduzindo `ALTER TABLE goals ADD COLUMN ...` para `ALTER TABLE "bph_consultoria"."bph_goals" ADD COLUMN ...`.
   - `server/dal/sqlDialect.ts:285`: `code = code.replace(/\bREAL\b/g, 'DOUBLE PRECISION');` (converte `REAL` para `DOUBLE PRECISION`; mantém `DOUBLE PRECISION` intacto se passado diretamente).
   - Teste empírico executado via `npx tsx --input-type=module -e ...` em SQLite temporário (`/tmp`) confirmou que todas as 4 definições (`TEXT DEFAULT NULL`, `DOUBLE PRECISION DEFAULT NULL`, `INTEGER DEFAULT NULL`, `INTEGER DEFAULT NULL`) funcionam na criação e retornam `false` na segunda execução (idempotentes), gerando exatamente:
     - `ALTER TABLE "bph_consultoria"."bph_goals" ADD COLUMN goal_type TEXT DEFAULT NULL`
     - `ALTER TABLE "bph_consultoria"."bph_goals" ADD COLUMN target_percent DOUBLE PRECISION DEFAULT NULL`
     - `ALTER TABLE "bph_consultoria"."bph_goals" ADD COLUMN target_task_count INTEGER DEFAULT NULL`
     - `ALTER TABLE "bph_consultoria"."bph_goals" ADD COLUMN target_action_id INTEGER DEFAULT NULL`

3. **Instanciação do App Express, `.env`, DAL e side-effects em disco (`server.ts`, `server/app.ts`, `server/env.ts`, `server/dal/index.ts`, `server/migrations.ts`)**:
   - `server/app.ts:1`: `import 'dotenv/config';` carrega `.env` assim que `server/app.ts` é avaliado (se as variáveis ainda não estiverem em `process.env`).
   - `server/app.ts:14-22, 28-108`: exporta `ensureDatabaseInitialized()` e `createApiApp()`, montando `/api` com `express.json()`, middleware que chama `await ensureDatabaseInitialized()`, `apiRouter`, handler 404 e handler de erro 500 — **sem** iniciar Vite, **sem** `app.listen()` e **sem** iniciar `startDailyBackupScheduler` (o scheduler com `setInterval` só é chamado em `server.ts:13`, confirmado via `grep`).
   - `server/env.ts:52-53, 70-76, 80-83`: avalia `process.env` no momento do carregamento do módulo (`env.dbClient`, `env.dbPath`, `env.backupDir`, `env.singleUserMode`, `env.adminAllowedEmail`, `env.adminPasscode`, `env.resendApiKey`).
   - `server/dal/index.ts:48-49`: cria o singleton `dataAdapter = buildDataAdapter()` no momento do carregamento do módulo.
   - `server/migrations.ts:12, 148-153, 254-258, 316, 375`: `const BACKUPS_DIR = env.backupDir;` (padrão `./backups` no root do projeto se `BPH_BACKUP_DIR` não estiver definido). Em um banco SQLite novo, `runPhase1AdditiveMigrations` grava `meta-divergences-log.json` em `BACKUPS_DIR` (`linha 257`) e `runPhase2`/`runPhase3` geram arquivos `.sqlite` de backup em `BACKUPS_DIR`.
   - `server/auth.ts:126-144` e `server/routes.ts:189-204`: quando `SINGLE_USER_MODE='true'` e `ADMIN_ALLOWED_EMAIL` está definido, restringem `POST /api/auth/setup` e `requireAuth` ao e-mail configurado; no `.env` do workspace, `BPH_DB_CLIENT="postgres"` está ativo.
   - Verificação empírica com `npx tsx`: ao definir `process.env.BPH_DB_CLIENT = 'sqlite'`, `BPH_DB_PATH`, `BPH_BACKUP_DIR`, `ADMIN_ALLOWED_EMAIL = ''`, `ADMIN_PASSCODE = ''`, `RESEND_API_KEY = ''`, `SINGLE_USER_MODE = 'false'` **antes** de `await import('./server/app.ts')`, o servidor iniciou em `127.0.0.1:0` (porta efêmera), respondeu `GET /api/health` com `200 { status: 'ok', database: 'ok', engine: 'sqlite' }`, gravou backups apenas dentro de `/tmp/...` e encerrou sem pendências após `server.close()` e `dataAdapter.close()`.

4. **Script `"test"` em `package.json` e arquivos `*.test.ts` existentes**:
   - `package.json:5`: `"type": "module"`.
   - `package.json:13`: `"test"` lista **12** arquivos com `tsx --test`:
     `server/dal/sqlDialect.test.ts`, `server/accessPolicy.test.ts`, `src/utils/navigation.test.ts`, `src/utils/goalTargetResolver.test.ts`, `src/utils/clientPortalEngine.test.ts`, `src/utils/workflowConnectionsEngine.test.ts`, `src/utils/backupRetention.test.ts`, `src/utils/mindMapLlmBridge.test.ts`, `src/utils/whiteboardEngine.test.ts`, `src/utils/calcEngine.test.ts`, `src/utils/imageAnnotationEngine.test.ts`, `src/utils/okrCascadeEngine.test.ts`.
   - `find src server -name "*.test.ts" | sort` encontrou **14** arquivos existentes no repositório. Os **2** não listados em `package.json` são:
     - `src/utils/engines.test.ts` (13 testes)
     - `src/utils/gamificationEngine.test.ts` (5 testes)
   - Execuções atuais:
     - `npm test`: **66/66 passando** (exit 0).
     - `npx tsx --test src/utils/engines.test.ts src/utils/gamificationEngine.test.ts`: **18/18 passando** (exit 0).
     - `npm run lint` (`tsc --noEmit`): **exit 0**.

---

## 2. Logic Chain

1. **Onde adicionar as 4 colunas de F1**:
   - Como `server/db.ts:584-587` já centraliza as evoluções aditivas da tabela `goals` (`scenario_id`, `tracking_mode`, `progress_source`, `responsible_id`) via `ensureTableColumn` — e como `action_plans` só é criada na linha 280 (depois de `goals` na linha 228) — adicionar as 4 novas colunas em `server/db.ts` logo após a linha 587 usando `ensureTableColumn('goals', ...)` evita qualquer erro de referência antecipada em `CREATE TABLE IF NOT EXISTS goals`, preserva 100% das linhas existentes em `bph_consultoria.bph_goals` (`objective_id = NULL`, etc.) com `DEFAULT NULL`, e não cria arquivos de backup desnecessários em `migrations.ts`.
2. **Por que `DOUBLE PRECISION DEFAULT NULL` e `TEXT DEFAULT NULL` / `INTEGER DEFAULT NULL` são seguros nos dois bancos**:
   - Em PostgreSQL (`server/migrations.ts:64-77`), `ensureTableColumn` verifica `information_schema.columns` contra `table_schema = 'bph_consultoria'` e `table_name = 'bph_goals'`, e `translateSqliteToPostgres` reescreve `ALTER TABLE goals` para `ALTER TABLE "bph_consultoria"."bph_goals"` mantendo tipos padrão `TEXT`, `DOUBLE PRECISION` e `INTEGER` com `DEFAULT NULL`. Em SQLite (`node:sqlite`), `DOUBLE PRECISION` recebe afinidade numérica `REAL` e aceita `NULL`/números em ponto flutuante sem restrições.
3. **Por que `server/okrCascadeService.test.ts` exige `process.env` antes de `await import(...)`**:
   - Como `package.json:5` define `"type": "module"`, imports estáticos (`import ... from './app.ts'`) sofrem hoisting e executam `server/app.ts:1` (`import 'dotenv/config'`), `server/env.ts` e `server/dal/index.ts` **antes** de qualquer atribuição `process.env.*` no topo do arquivo de teste. Como `.env` configura `BPH_DB_CLIENT="postgres"`, um import estático faria o teste abrir pool no PostgreSQL de produção! Definir `process.env.BPH_DB_CLIENT = 'sqlite'`, `BPH_DB_PATH`, `BPH_BACKUP_DIR` e flags de auth **antes** de usar `await import('./app.ts')` garante que `dotenv/config` não sobrescreva essas chaves (`dotenv` preserva chaves já existentes em `process.env`) e isola 100% do banco e dos backups em `/tmp`.
4. **Limpeza e encerramento limpo no teste de integração**:
   - Como `createApiApp()` não inicia `setInterval` (`backupService.ts` só é chamado em `server.ts:13`), chamar `server.close()`, `await dataAdapter.close()` e `fs.rmSync(tmpDir, { recursive: true, force: true })` no hook `after()` do `node:test` garante término imediato do processo filho sem handles abertos nem arquivos residuais.
5. **Atualização do `"test"` em `package.json`**:
   - Como `src/utils/engines.test.ts` (13 testes) e `src/utils/gamificationEngine.test.ts` (5 testes) já passam integralmente, incluí-los junto aos 12 existentes e ao novo `server/okrCascadeService.test.ts` (total 15 arquivos) cumpre integralmente F13 (`SCOPE.md:16`).

---

## 3. Caveats

- Não foi executado teste de escrita contra o PostgreSQL de produção (investigação estritamente read-only); a compatibilidade Postgres foi verificada via inspeção de `server/migrations.ts`, `server/dal/postgresAdapter.ts`, `server/dal/sqlDialect.ts` e execução real de `translateSqliteToPostgres`.
- Caso o Worker opte também por ler `goal_type`, `target_percent`, `target_task_count`, `target_action_id` em `server/okrCascadeService.ts` e `server/routes.ts` (`mapGoalRow`, `goalSchema`, `POST/PUT /goals`), lembrar que o SQLite só aceita strings/numbers/null/bigint nos parâmetros de `node:sqlite` (booleanos não existem nativamente — nenhum dos 4 novos campos é booleano).
- Na suíte HTTP (`server/okrCascadeService.test.ts`), se rodar em ambiente onde `BPH_DB_CLIENT=postgres` já estiver exportado no shell pai, definir `process.env.BPH_DB_CLIENT = 'sqlite'` dentro do próprio arquivo de teste antes do `await import(...)` também prevalece sobre o shell pai porque `tsx --test` executa cada arquivo de teste em seu próprio processo filho.

---

## 4. Conclusion

### Estratégia recomendada para F1 (`server/db.ts`)

1. **Adicionar as 4 colunas via `ensureTableColumn` em `server/db.ts` logo após a linha 587** (sem alterar `BPH_TABLES` em `server/dal/sqlDialect.ts`, que já contém `'goals'` e tem `length === 36` validada por teste):
   ```ts
   // Em server/db.ts, após linha 587 (`responsible_id`):
   await ensureTableColumn('goals', 'goal_type', `TEXT DEFAULT NULL`);
   await ensureTableColumn('goals', 'target_percent', `DOUBLE PRECISION DEFAULT NULL`);
   await ensureTableColumn('goals', 'target_task_count', `INTEGER DEFAULT NULL`);
   await ensureTableColumn('goals', 'target_action_id', `INTEGER DEFAULT NULL`);
   ```
2. **Não adicionar `REFERENCES action_plans(id)`** na definição de `target_action_id` (para manter compatibilidade com `ALTER TABLE` no Postgres/SQLite e porque `action_plans` é declarada após `goals` em `server/db.ts:280`).
3. **Preservação de registros legados**: como todas têm `DEFAULT NULL`, registros existentes (`objective_id = NULL`, `goal_type = NULL`) não são alterados e o fallback `resolveEffectiveGoalType(goal)` (F2) resolve dinamicamente o comportamento retrocompatível.

### Estratégia recomendada para F13 (`server/okrCascadeService.test.ts` e `package.json`)

1. **Estrutura isolada recomendada para `server/okrCascadeService.test.ts`**:
   ```ts
   import test, { after, before } from 'node:test';
   import assert from 'node:assert/strict';
   import fs from 'node:fs';
   import http from 'node:http';
   import os from 'node:os';
   import path from 'node:path';

   // 1) Configurar ambiente isolado ANTES de importar app/env/dal (evita hoisting + dotenv/.env Postgres)
   const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bph-okr-test-'));
   process.env.NODE_ENV = 'test';
   process.env.BPH_DB_CLIENT = 'sqlite';
   process.env.BPH_DB_PATH = path.join(tmpDir, 'test.sqlite');
   process.env.BPH_BACKUP_DIR = path.join(tmpDir, 'backups');
   process.env.ADMIN_ALLOWED_EMAIL = '';
   process.env.ADMIN_PASSCODE = '';
   process.env.RESEND_API_KEY = '';
   process.env.SINGLE_USER_MODE = 'false';
   process.env.SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';

   const { createApiApp, ensureDatabaseInitialized } = await import('./app.ts');
   const { dataAdapter } = await import('./dal/index.ts');

   let server: http.Server;
   let baseUrl = '';
   let authToken = '';
   let companyId = 0;

   async function api(method: string, route: string, body?: unknown) {
     const res = await fetch(`${baseUrl}${route}`, {
       method,
       headers: {
         'Content-Type': 'application/json',
         ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
       },
       body: body !== undefined ? JSON.stringify(body) : undefined,
     });
     const json = await res.json();
     return { status: res.status, json };
   }

   before(async () => {
     assert.equal(dataAdapter.dialect, 'sqlite');
     await ensureDatabaseInitialized();
     const app = createApiApp();
     server = http.createServer(app);
     await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
     const addr = server.address() as { port: number };
     baseUrl = `http://127.0.0.1:${addr.port}`;

     // Setup inicial + criação de empresa real via HTTP
     const setup = await api('POST', '/api/auth/setup', {
       name: 'Consultor Teste',
       email: 'consultor@teste.local',
       password: 'password123',
       recoveryPhrase: 'frase-teste',
     });
     assert.equal(setup.status, 201);
     authToken = setup.json.token;

     const comp = await api('POST', '/api/companies', {
       legalName: 'Empresa Teste LTDA',
       tradeName: 'Empresa Teste',
       usarBsc: true,
     });
     assert.equal(comp.status, 201);
     companyId = comp.json.id;
   });

   after(async () => {
     if (server) {
       await new Promise<void>((resolve, reject) =>
         server.close((err) => (err ? reject(err) : resolve()))
       );
     }
     await dataAdapter.close();
     fs.rmSync(tmpDir, { recursive: true, force: true });
   });
   ```
   - Nota sobre `POST /api/companies`: retorna `201` com `{ id, ... }` (`server/routes.ts:815-875`). A empresa recém-criada permite testar imediatamente objetivos (`/api/companies/:companyId/bsc/objectives`), metas (`/goals`), planos de ação (`/action-plans`), indicadores (`/indicators`, `/entries/batch`), portal do cliente/legado sem vínculo (`objectiveId: null`, `goalId: null`) e consulta de `schema`/`goals` via API real!
   - Caso queira testar também `POST /api/companies/:companyId/goals/:id/progress` ou `PUT /indicators/:id` ou `mindmaps/:id/transform`, os dados criados por `bootstrapCompanyDefaults(companyId)` já incluem um mapa mental padrão e categorias.

2. **Atualização recomendada em `package.json:13`**:
   ```json
   "test": "tsx --test server/dal/sqlDialect.test.ts server/accessPolicy.test.ts server/okrCascadeService.test.ts src/utils/navigation.test.ts src/utils/goalTargetResolver.test.ts src/utils/clientPortalEngine.test.ts src/utils/workflowConnectionsEngine.test.ts src/utils/backupRetention.test.ts src/utils/mindMapLlmBridge.test.ts src/utils/whiteboardEngine.test.ts src/utils/calcEngine.test.ts src/utils/imageAnnotationEngine.test.ts src/utils/okrCascadeEngine.test.ts src/utils/engines.test.ts src/utils/gamificationEngine.test.ts"
   ```

---

## 5. Verification Method

1. **Comandos para validar após implementação pelo Worker**:
   - `npm run lint` (`tsc --noEmit` — deve sair com código 0).
   - `npm test` (deve executar todos os 15 arquivos de teste incluindo `engines.test.ts`, `gamificationEngine.test.ts`, `okrCascadeEngine.test.ts` expandido e `okrCascadeService.test.ts`, todos passando sem tocar no Postgres nem em `./data/bph.sqlite` ou `./backups/`).
   - `npm run build` (`vite build` — garantir que nenhuma importação quebrou o bundle frontend).
   - `git status` (confirmar que nenhum arquivo fora de `SISTEMA-DE-CONSULTORIA` ou em `./data/` / `./backups/` foi criado pelos testes).
2. **Inspeção de arquivos**:
   - `server/db.ts` (linhas ~584-592): confirmar `ensureTableColumn` com as 4 colunas `DEFAULT NULL`.
   - `server/okrCascadeService.test.ts`: confirmar definição de `process.env` antes de `await import('./app.ts')`, `BPH_BACKUP_DIR` em `tmpDir`, e `after()` fechando `server` e `dataAdapter`.
   - `package.json` (linha 13): confirmar todos os 15 arquivos no script `"test"`.
3. **Condições de invalidação**:
   - Se `server/app.ts` ou `server/env.ts` forem refatorados para ler `.env` de outra forma ou se `BPH_TABLES` em `server/dal/sqlDialect.ts` for alterado, revalidar `sqlDialect.test.ts` e o isolamento de ambiente do teste de integração.
