# Handoff Report — Reviewer 2 (`teamwork_reviewer_e2e_r1_2`)

Verdict: REQUEST_CHANGES

---

## 1. Observation

### 1.1 Verificação Independente de Compilação, Baseline e Isolamento de Banco
- **Hash SHA-256 antes (`shasum -a 256 ./data/bph.sqlite`)**:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite`
- **TypeScript (`./node_modules/.bin/tsc --noEmit`)**: exit code `0` (zero erros).
- **Baseline E2E (`E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T[12]-A1-0[1-5]:" tests/e2e/tier1-feature-coverage.test.ts tests/e2e/tier2-boundary-corner.test.ts`)**:
  - Exit code `0`: `tests 10`, `suites 2`, `pass 10`, `fail 0`, `duration_ms 10114.959583`.
  - Tier 1 (`T1-A1-01` .. `T1-A1-05`): 5/5 passed.
  - Tier 2 (`T2-A1-01` .. `T2-A1-05`): 5/5 passed.
- **Execução isolada paralela observada**:
  - Durante execução simultânea com outra instância rodando `tier1` no host (`bph_e2e_t1_7739_1796345915509.sqlite`), a execução standalone de `tier2` (`T2-A1-0[1-5]`) concluiu em `3145.55ms` (`5/5` pass), liberou a porta `3199` imediatamente (`port_clean_immediately`) e removeu apenas seus próprios arquivos `/tmp/bph_e2e_t2_*` sem interferir no processo paralelo.
- **Hash SHA-256 depois (`shasum -a 256 ./data/bph.sqlite`)**:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite` (idêntico).

### 1.2 Inspeção de Isolamento em `tests/e2e/helpers/server.ts`
- `tests/e2e/helpers/server.ts:220-260` define:
  - `runId = options.runId ?? "${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}"`
  - `dbPath = "/tmp/bph_e2e_${runId}.sqlite"` e `backupDir = "/tmp/bph_e2e_backups_${runId}"`
  - Sobrescritas explícitas de `.env`: `BPH_DB_CLIENT: 'sqlite'`, `BPH_DB_PATH: dbPath`, `BPH_BACKUP_DIR: backupDir`, `DATABASE_URL: ''`, `ADMIN_ALLOWED_EMAIL: ''`, `ADMIN_PASSCODE: ''`, `ADMIN_NOTIFY_EMAIL: ''`, `RESEND_API_KEY: ''`, `SINGLE_USER_MODE: 'true'`, `SESSION_SECRET: 'e2e-local-test-secret-minimum-32-chars'`, `FORCE_HTTPS: 'false'`, `TRUST_PROXY: 'false'`, `CORS_ALLOWED_ORIGINS: ''`, `APP_URL: ''`, `DISABLE_HMR: 'true'`.
- Cruzamento com `server/env.ts:70-118` e `server/dal/index.ts:29-41`: confirma que `BPH_DB_CLIENT=sqlite` + `DATABASE_URL=""` garantem `resolvedDbClient === 'sqlite'` e instanciam exclusivamente `SqliteDataAdapter` apontando para `env.dbPath`.
- `tests/e2e/helpers/server.ts:76-132`: trava de porta `/tmp/bph_e2e_port_3199.lock` com verificação de PID vivo (`isPidAlive`) e fallback automático para porta efêmera (`allocateEphemeralPort()`).
- `tests/e2e/helpers/server.ts:182-213, 285-353`: `stop()` remove listeners, executa `terminateChild` (`SIGTERM` + fallback `SIGKILL` após `3500ms`), libera o lock de porta e remove `dbPath`, `-wal`, `-shm`, `-journal` e `backupDir`. `restart()` reutiliza o mesmo `dbPath`/`backupDir`, realoca porta se necessário e atualiza `handle.baseUrl` dinamicamente via getter.

### 1.3 Inspeção de Rigor do Harness em `tests/e2e/helpers/browser.ts`
- `tests/e2e/helpers/browser.ts:81-129`: instala `playwright-core` apenas em `/tmp/bph_e2e_runner` (`BPH_E2E_RUNNER_DIR`) com `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` e lock atômico `.install.lock`, carregando via `import(pathToFileURL(pwEntry).href)`.
- `tests/e2e/helpers/browser.ts:147-179`: prefere `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` (`channel: 'chrome'` / `executablePath`) com fallback para `~/.cache/puppeteer/chrome-headless-shell`.
- `tests/e2e/helpers/browser.ts:192-293`:
  - `isKnownDevNoise(messageOrUrl, mode)` retorna `false` incondicionalmente quando `mode === 'production'` (zero tolerância em `production`).
  - Quando `mode === 'dev'`, filtra exclusivamente `:24678`, `failed to connect to websocket`, `websocket closed without opened` e `/favicon.ico`.
  - `server5xx` nunca é suprimido (nem dentro de `allowExpected4xxDuring`).
- `tests/e2e/helpers/browser.ts:346-365, 424-488`:
  - `loginFromCurrentScreen` trata perda intencional de `memoryToken` após `page.reload()` via `#login-email`/`#login-password`/`Entrar no painel` (e fluxo `/portal`).
  - `searchableSelect` e `fillBrNumericInput` correspondem exatamente aos contratos DOM de `src/components/ui/SearchableSelect.tsx:209-216` (`[role="combobox"]`, `[role="listbox"]`, `[role="option"]`) e `src/components/ui/BrNumericInput.tsx:205-309` (botão -> `input[inputMode="decimal"]` -> `[aria-label="Confirmar valor"]` ou `Enter`).

### 1.4 Inspeção de `tests/e2e/tier3-pairwise-combinations.test.ts`, `tests/e2e/tier4-real-world-scenarios.test.ts` e `tests/e2e/run-all.ts`
- `tests/e2e/run-all.ts:12-69`: executa os 4 tiers sequencialmente com `E2E_SERVER_MODE`, acumula exit codes (`overallExit = 1` em qualquer falha) e exibe resumo por tier (81 testes esperados).
- Verificação de integridade: **zero** mocks, stubs, resultados hardcoded ou testes facade/skip em Tiers 3 e 4.
- **Defeito observado 1 — `tests/e2e/tier3-pairwise-combinations.test.ts:368` (`T3-05`)**:
  ```ts
  const goalFilter = page.locator('[role="combobox"][aria-label*="Meta|Key Result"]').first();
  ```
  O comando `grep -rn 'aria-label\*=' tests/e2e/` confirmou que esta é a única ocorrência de `|` dentro de seletor de atributo CSS `*=` em toda a suíte.
- **Defeito observado 2 — `tests/e2e/tier3-pairwise-combinations.test.ts:605-606` (`T3-09`)**:
  ```ts
  const tpRow = page.locator('tr, div').filter({ hasText: 'Rep TargetPercent 50' }).last();
  await tpRow.getByText(/50%/).first().waitFor({ state: 'visible' });
  ```
  Em `src/modules/ReportsModule.tsx:823-833`, cada meta é renderizada como:
  ```tsx
  <div key={g.id} className="rounded-lg border ...">
    <div className="font-semibold text-slate-900 dark:text-white">{g.name}</div>
    <div className="mt-2 flex justify-between ...">
      <span>Avanço</span>
      <span className="font-semibold ...">{prog.percent.toFixed(0)}%</span>
    </div>
  ```

---

## 2. Logic Chain

1. **Integridade do Ambiente e Isolamento (`server.ts` + `browser.ts`)**:
   - A partir das observações 1.1 e 1.2, todas as variáveis críticas de `.env` (`DATABASE_URL`, `BPH_DB_CLIENT`, `BPH_DB_PATH`, `BPH_BACKUP_DIR`, `ADMIN_ALLOWED_EMAIL`, `ADMIN_PASSCODE`, `FORCE_HTTPS`, `TRUST_PROXY`, `CORS_ALLOWED_ORIGINS`) são neutralizadas antes do spawn de `server.ts`, e `server/env.ts` + `server/dal/index.ts` respeitam integralmente `process.env`. A igualdade exata do SHA-256 de `./data/bph.sqlite` antes e depois das execuções confirma isolamento absoluto.
   - O `browser.ts` implementa corretamente captura estrita em `production`, filtragem mínima e justificada em `dev` (apenas HMR 24678 e `/favicon.ico`), e helpers fiéis a `SearchableSelect` e `BrNumericInput`.
2. **Defeitos Determinísticos em Tier 3 (`T3-05` e `T3-09`)**:
   - Em `T3-05` (`tests/e2e/tier3-pairwise-combinations.test.ts:368`), em sintaxe CSS `[aria-label*="Meta|Key Result"]` realiza busca por **substring literal** `"Meta|Key Result"` (com o caractere pipe `|`), e não alternância regex. Nenhum `aria-label` real do filtro de Meta em `ActionPlansModule` conterá o literal `"Meta|Key Result"`. Atualmente `T3-05` falha na linha 361 (`objFilter` ainda ausente em M3), mascarando o bug da linha 368; assim que M3 implementar os filtros, a linha 368 falhará por erro do próprio teste.
   - Em `T3-09` (`tests/e2e/tier3-pairwise-combinations.test.ts:605-606`), `page.locator('tr, div').filter({ hasText: 'Rep TargetPercent 50' })` casa em ordem de documento o `<section>/<div>` externo, o card `<div>` (`ReportsModule.tsx:823`) e o `<div>` interno do título (`ReportsModule.tsx:827`: `<div>Rep TargetPercent 50</div>`). Ao chamar `.last()`, `tpRow` aponta para o `<div>` interno do título, que **não contém** o irmão `<div>` onde `{prog.percent.toFixed(0)}%` (`50%`) é exibido. Logo, mesmo após M3 corrigir `ReportsModule.tsx` (D7), `tpRow.getByText(/50%/)` continuará falhando por timeout.
3. **Veredito**:
   - Embora a infraestrutura (`server.ts`, `browser.ts`, `run-all.ts`) e Tier 4 sejam de alta qualidade e sem violações de integridade, os dois bugs de seletor em Tier 3 garantem falsos negativos contra uma implementação M3 100% conforme. Portanto, o veredito objetivo é `REQUEST_CHANGES`.

---

## 3. Review Report

### Review Summary

**Verdict**: REQUEST_CHANGES

### Findings

#### [Major] Finding 1 — Seletor CSS inválido tratando `|` como regex em `T3-05`
- **What**: Uso de `[role="combobox"][aria-label*="Meta|Key Result"]` esperando comportamento de regex OR em um seletor de substring literal CSS (`*=`).
- **Where**: `tests/e2e/tier3-pairwise-combinations.test.ts:368`
- **Why**: Em CSS, `aria-label*="Meta|Key Result"` só casa se o `aria-label` tiver literalmente os caracteres `"Meta|Key Result"`. Quando M3 adicionar o filtro `goalFilter` (`ActionPlansModule.tsx`), `T3-05` continuará falhando na linha 368.
- **Suggestion**: Substituir por `page.getByRole('combobox', { name: /Meta|Key Result/i }).first()`.

#### [Major] Finding 2 — `.last()` seleciona o `<div>` interno do título (sem o percentual) em `T3-09`
- **What**: `page.locator('tr, div').filter({ hasText: 'Rep TargetPercent 50' }).last()` seleciona o `<div>` filho que contém apenas o nome da meta (`ReportsModule.tsx:827`), excluindo o `<div>` irmão que exibe `50%` (`ReportsModule.tsx:828-833`).
- **Where**: `tests/e2e/tier3-pairwise-combinations.test.ts:605-606`
- **Why**: Mesmo após M3 corrigir `ReportsModule.tsx` para usar `computeKeyResultProgress` (D7), `tpRow.getByText(/50%/).first().waitFor()` falhará porque o percentual está fora do `<div>` selecionado por `.last()`.
- **Suggestion**: Filtrar pelo card/linha que contém tanto o nome quanto o texto de progresso, por exemplo:
  `page.locator('tr, div').filter({ hasText: 'Rep TargetPercent 50' }).filter({ hasText: /Avanço|%/i }).last()` (ou localizar dentro da seção `Acompanhamento de Metas`).

#### [Minor] Finding 3 — Lock de instalação sem recuperação de lock órfão em `browser.ts`
- **What**: `acquireInstallLock` cria `.install.lock` via `fs.mkdirSync(lockDir)` e aguarda até `90_000ms` caso já exista, sem verificar se o processo dono ainda está ativo.
- **Where**: `tests/e2e/helpers/browser.ts:85-97`
- **Why**: Se um `npm install` inicial for morto abruptamente (`SIGKILL`), execuções futuras travarão por 90s antes de falhar.
- **Suggestion**: Gravar `pid` dentro de um arquivo de metadados no lock ou checar idade (`mtimeMs`) / liveness para limpar locks obsoletos, análogo ao `tryAcquirePreferredPortLock` em `server.ts`.

#### [Minor] Finding 4 — Navegação rápida sem asserção de carregamento em `T4-04`
- **What**: `T4-04` navega sequencialmente para `Dashboard`, `Diagnóstico` e `Acompanhamentos` sem aguardar elemento/heading visível em cada tela antes de trocar de aba.
- **Where**: `tests/e2e/tier4-real-world-scenarios.test.ts:526-528`
- **Why**: Aguardar apenas `150ms` (interno de `navigateSidebar`) pode abortar fetches antes da renderização completa, tornando a checagem dessas 3 telas mais fraca que a de `T1-A1-05`.
- **Suggestion**: Aguardar `waitFor({ state: 'visible' })` de um heading ou conteúdo esperado de cada módulo (como em `T1-A1-05`).

### Verified Claims
- `./node_modules/.bin/tsc --noEmit` passa sem erros → verificado via execução direta → **pass** (exit 0).
- Baseline `T[12]-A1-0[1-5]:` passa em modo `dev` → verificado via execução direta → **pass** (`10/10` pass).
- `./data/bph.sqlite` permanece intocado → verificado via `shasum -a 256` antes/depois → **pass** (`03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`).
- Isolamento de `.env` e caminhos `/tmp` em `server.ts` → verificado via leitura cruzada com `server/env.ts` e `server/dal/index.ts` → **pass**.
- Zero filtragem de erros em `E2E_SERVER_MODE=production` em `browser.ts` → verificado via `isKnownDevNoise` (`if (mode !== 'dev') return false;`) → **pass**.

---

## 4. Challenge Report (Adversarial Stress-Test)

**Overall risk assessment**: MEDIUM

### Challenges

#### [High] Challenge 1 — Falsos negativos pós-M3 por seletores frágeis em Tier 3
- **Assumption challenged**: Que todas as falhas atuais em Tier 3 decorrem apenas de M2/M3 ainda estarem planejados.
- **Attack scenario**: Após M3 implementar `goalFilter` (`ActionPlansModule.tsx`) e corrigir `ReportsModule.tsx` (D7), `T3-05:368` e `T3-09:605` continuam falhando por bugs nos próprios seletores dos testes.
- **Blast radius**: Bloqueia o Gate M4 mesmo com a aplicação funcionando corretamente.
- **Mitigation**: Corrigir os dois seletores apontados nos Findings 1 e 2 antes de M4.

#### [Medium] Challenge 2 — Cobertura UI vs API em Tier 3 (`T3-02`, `T3-03`, `T3-07`, `T3-10`) e `T4-01`
- **Assumption challenged**: Que cenários de Tier 3/4 exercitem browser + API de ponta a ponta.
- **Attack scenario**: `T3-02`, `T3-03`, `T3-07` e `T3-10` executam exclusivamente via `ApiClient` (sem abrir Playwright), e `T4-01` cria as metas/tarefas/lançamentos via `api.*` antes de validar a UI. Uma regressão apenas de formulário UI em criação de `task_indicator` ou `target_percent` não seria pega por `T4-01` isoladamente (embora `T1-A3-01` e `T1-A2-02/03` testem formulários UI).
- **Blast radius**: Médio — mitigado pela cobertura de UI em Tier 1 (`T1-A2-*`, `T1-A3-*`, `T1-A6-*`) e nos demais testes de Tier 3/4.
- **Mitigation**: Aceitável como está, ou opcionalmente adicionar verificação UI no Drawer de `T3-02` e `T3-10` (`/portal`).

#### [Low] Challenge 3 — Variável `VERCEL` herdada do shell e `SIGKILL` síncrono em `cleanupOnSignal`
- **Assumption challenged**: Que nenhum ambiente externo tenha `VERCEL=1` exportado e que `cleanupOnSignal` sempre remova `-wal`/`-shm` após `SIGKILL`.
- **Attack scenario**: Em `server.ts`, `VERCEL` não é sobrescrita explicitamente (`VERCEL: ''`), embora `DATABASE_URL=''` e `TRUST_PROXY='false'` evitem impacto funcional em `server/env.ts`. Em abortos abruptos (`SIGINT`/`SIGTERM`), `cleanupOnSignal` chama `activeChild.kill('SIGKILL')` e imediatamente `cleanupSqliteFiles()` sem aguardar saída do processo filho.
- **Blast radius**: Baixo — afeta apenas encerramento abrupto por sinal, não `stop()` normal.
- **Mitigation**: Opcionalmente definir `VERCEL: ''` em `spawnInstance` (`tests/e2e/helpers/server.ts:241-260`).

### Unchallenged Areas
- Execução de toda a suíte em `E2E_SERVER_MODE=production` (`npm run build && E2E_SERVER_MODE=production ./node_modules/.bin/tsx tests/e2e/run-all.ts`), pois M2 e M3 ainda estão em estado `PLANNED`.

---

## 5. Caveats
- A suíte completa `run-all.ts` (81 casos) e o modo `E2E_SERVER_MODE=production` não foram reexecutados nesta revisão por escopo explícito (baseline `T[12]-A1-0[1-5]:` + `tsc --noEmit` + auditoria estática/adversarial dos arquivos solicitados).
- Os `11` desvios de Tier 1, `8` de Tier 2, `5` de Tier 3 e `3` de Tier 4 previamente reportados por `r1_4` não foram alterados por este revisor (restrição estrita read-only).

---

## 6. Conclusion
A arquitetura de isolamento (`tests/e2e/helpers/server.ts`), o harness de browser zero-pollution (`tests/e2e/helpers/browser.ts`), o runner (`tests/e2e/run-all.ts`) e os cenários de Tier 4 (`tests/e2e/tier4-real-world-scenarios.test.ts`, incluindo `server.restart()`, reload com re-login, isolamento multi-tenant e Portal do Cliente) são sólidos, rigorosos e livres de testes facade. Contudo, dois bugs determinísticos de seletor em `tests/e2e/tier3-pairwise-combinations.test.ts` (`T3-05:368` e `T3-09:605`) impediriam a aprovação da suíte mesmo com M3 implementado.

**Verdict: REQUEST_CHANGES** — corrigir `T3-05:368` e `T3-09:605` (e opcionalmente os achados menores em `browser.ts` e `T4-04`).

---

## 7. Verification Method
1. Inspecionar as linhas apontadas:
   - `tests/e2e/tier3-pairwise-combinations.test.ts:368` (`[aria-label*="Meta|Key Result"]`)
   - `tests/e2e/tier3-pairwise-combinations.test.ts:605-606` vs `src/modules/ReportsModule.tsx:823-833`
   - `tests/e2e/helpers/server.ts:220-353` e `tests/e2e/helpers/browser.ts:81-293`
2. Após correção dos seletores pelo Test Writer, executar:
   ```sh
   ./node_modules/.bin/tsc --noEmit
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T[12]-A1-0[1-5]:" tests/e2e/tier1-feature-coverage.test.ts tests/e2e/tier2-boundary-corner.test.ts
   shasum -a 256 ./data/bph.sqlite
   ```
3. **Condição de invalidação**: Qualquer alteração em `tests/e2e/**`, `src/modules/ReportsModule.tsx` ou `src/modules/ActionPlansModule.tsx` exige revalidação dos seletores e reexecução dos testes afetados.
