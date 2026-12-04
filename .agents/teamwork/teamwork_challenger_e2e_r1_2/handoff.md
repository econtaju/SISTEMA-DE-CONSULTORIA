# Handoff Report — Challenger 2 (`teamwork_challenger_e2e_r1_2`)

Verdict: CHALLENGE_FOUND

---

## 1. Observation

### 1.1 Integridade do Banco Local, Porta `3199` e Limpeza `/tmp`
- **Hash SHA-256 antes (`shasum -a 256 ./data/bph.sqlite`)**:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite`
- **Hash SHA-256 depois de todos os testes e stress-tests (`shasum -a 256 ./data/bph.sqlite`)**:
  `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2  ./data/bph.sqlite` (idêntico).
- **Porta `3199` (`lsof -i :3199`)**: vazia após todas as execuções (incluindo após falhas de asserção).
- **`/tmp/bph_e2e_*`**: contém exclusivamente `/tmp/bph_e2e_runner/node_modules` (`playwright-core`); zero arquivos `.sqlite`, `-wal`, `-shm`, `backups` ou `port_3199.lock` residuais.

### 1.2 Testes Empíricos de Concorrência, Lock Obsoleto, `server.restart()`, `production` e `isKnownDevNoise`
1. **Recuperação de lock obsoleto (`tests/e2e/helpers/server.ts:76-101`)**:
   - Gravado PID morto `999999` em `/tmp/bph_e2e_port_3199.lock` e chamado `startIsolatedServer()`.
   - Resultado observado: `[PASS] Stale lock recovery acquired port 3199`; após `stop()`, `/tmp/bph_e2e_port_3199.lock` foi removido (`false`).
2. **Spawn concorrente de 3 servidores isolados (`Promise.all`)**:
   - Execução 1: `[INFO] Concurrent ports: [ 3199, 51307, 51308 ]`
   - Execução 2: `[INFO] Concurrent ports: [ 3199, 51331, 51332 ]`
   - Após criar admin + empresa + objetivo em `s1`, `GET /api/auth/status` em `s2` e `s3` retornou `initialized: false` (zero cross-talk).
   - Mesmo quando uma asserção falhou dentro do `try` na Execução 1, o bloco `finally` removeu todos os bancos e locks `/tmp/bph_e2e_*` (`TMP_CLEAN` verificado).
3. **Durabilidade de `server.restart()` (`tests/e2e/helpers/server.ts:332-340`)**:
   - Mesmo arquivo `/tmp/bph_e2e_stress_r1_1796346259976.sqlite` preservado após `await s1.restart()`; novo `ApiClient` autenticou em `POST /api/auth/login` (200) e recuperou `CompS1` e `Obj Persistente`.
   - **Observação empírica adicional**: na Execução 1, `oldToken` do `ApiClient` retornou `200` (não `401`) após `s1.restart()` porque o token do backend é HMAC-SHA256 stateless assinado com `SESSION_SECRET` fixo (`tests/e2e/helpers/server.ts:254`). Apenas o `memoryToken` do frontend React é perdido em `page.reload()`.
4. **Modo `E2E_SERVER_MODE=production` contra `dist/` existente e rigor de `isKnownDevNoise` (`tests/e2e/helpers/browser.ts:192-256`)**:
   - Com `dist/` presente, `startIsolatedServer({ mode: 'production' })` + `setupAdminViaUi` + `createCompanyViaUi` passou `guard.assertNoRuntimeErrors('production-smoke')` com zero erros.
   - Ao injetar `console.error('failed to connect to websocket on :24678')` via `page.evaluate`, `guard` em modo `production` capturou `consoleErrors.length === 1`, enquanto `attachErrorListeners(page, 'dev')` filtrou `:24678` e capturou apenas `Real app crash error` (`consoleErrors.length === 1`).

### 1.3 Execução Direcionada de Tiers 3 e 4 (`E2E_SERVER_MODE=dev`)
1. **Testes direcionados solicitados**:
   - `T3-01` & `T3-02` (`--test-name-pattern="T3-01:|T3-02:" tests/e2e/tier3-pairwise-combinations.test.ts`): **2/2 pass** (`4008.79ms`).
   - `T4-02`, `T4-04`, `T4-06` (`--test-name-pattern="T4-02:|T4-04:|T4-06:" tests/e2e/tier4-real-world-scenarios.test.ts`): **3/3 pass** (`7611.91ms`).
   - Ambos executados em paralelo sem colisão de porta ou banco.
2. **Execução observacional dos demais testes de Tier 3 (`T3-04`, `T3-06`, `T3-07`, `T3-08`, `T3-09`, `T3-10`)**:
   - `T3-07` e `T3-10`: **pass**.
   - `T3-04:311` (`getByRole('button', { name: /KR MultiView/i })`) e `T3-08:527` (`getByRole('button', { name: /Obj ToggleBsc/i })`): **fail** (M2/M3 `ParentItemDetailModal` ainda `PLANNED`).
   - `T3-06:425`: **fail** (`actual: 'todo'`, `expected: 'in_progress'` após marcar 3 de 4 itens do checklist).
   - `T3-09:606`: **fail** (`Timeout 8000ms exceeded` em `locator('tr, div').filter({ hasText: 'Rep TargetPercent 50' }).last().getByText(/50%/).first()`).

### 1.4 Provas Empíricas de DOM e Lacunas em Tiers 3 e 4
1. **Reprodução empírica de `T3-09:605-606` (`tests/e2e/tier3-pairwise-combinations.test.ts:605-606` vs `src/modules/ReportsModule.tsx:823-833`)**:
   - Probe isolado no browser contra `/relatorios` exibiu:
     - `[EMPIRICAL T3-09] .last() innerText: "Rep TargetPercent 50"`
     - `[EMPIRICAL T3-09] filtered card innerText: "Rep TargetPercent 50\nAvanço\n50%"`
   - Ou seja, `ReportsModule` já exibe `50%` no card, mas `.last()` captura apenas o `<div>` interno do título, causando falha determinística do próprio teste.
2. **Seletor CSS inválido em `T3-05:368` (`tests/e2e/tier3-pairwise-combinations.test.ts:368`)**:
   - `page.locator('[role="combobox"][aria-label*="Meta|Key Result"]').first()` exige substring literal `"Meta|Key Result"`.
3. **Corrida assíncrona em `T3-06:417-444` (`tests/e2e/tier3-pairwise-combinations.test.ts:417-444` vs `src/modules/ActionPlansModule.tsx:394-423`)**:
   - `T3-06:419, 433, 440` usa apenas `await page.waitForTimeout(150)` após clicar nos itens do checklist antes de chamar `api.listActionPlans(company.id)` (`T3-06:422, 434, 441`), sem aguardar a resposta HTTP `PUT /api/companies/:id/action-plans/:id`.
   - Além disso, `T3-06:425` exige transição automática `'todo' -> 'in_progress'` ao marcar 3/4 do checklist, enquanto `ActionPlansModule.tsx:401-402` atualmente mantém `action.status` até `100%`, e `PROJECT.md § F11` menciona apenas regressão de status na saída de `'done'`.
4. **Lacunas de asserção pós-reload, escopo e cobertura UI em Tier 3 e Tier 4**:
   - `T3-08:517-520`: comenta `// Direct /bsc URL should redirect cleanly to /estrategia when usarBsc=false` (verificado empiricamente: `[EMPIRICAL T3-08] URL after /bsc + select NoBscCo: http://127.0.0.1:51619/estrategia`), porém o teste não faz `assert.match(page.url(), /\/estrategia/)` após a linha 520 (só na linha 533).
   - `T3-01:146,152`: verifica `page.getByText(/70%/).first()` globalmente sem escopar ao card de `'Obj 4 Tipos Mistos'`.
   - `T4-03:451-455`, `T4-04:530-532`, `T4-05:625-627`: executam `page.reload()` + `loginFromCurrentScreen()` + `guard.assertNoRuntimeErrors(...)` sem navegar/re-selecionar empresa nem validar que os dados e percentuais persistiram na UI/API após reload e re-login.
   - `T4-04:461-536`: omite `simulations/:id/transform-plan` e desvinculação/revinculação de ação listados no contrato de `T4-04` em `TEST_INFRA.md:133`, e nas linhas 526-528 troca de aba (`Dashboard`, `Diagnóstico`, `Acompanhamentos`) com apenas `150ms` sem `waitFor` de conteúdo (permitindo que fetches abortados sejam ignorados por `net::ERR_ABORTED` em `browser.ts:241`).
   - `T4-06:687-689` vs `src/components/portal/ClientPortalView.tsx:380-414`: valida apenas a visibilidade do nome `'KR Alpha 80%'` no `/portal`, sem asserção de que `100%` / `Meta atingida` aparece renderizado na UI do portal.

---

## 2. Logic Chain

1. **Isolamento e infraestrutura (`server.ts`, `browser.ts`, `run-all.ts`)**:
   - Os testes empíricos de concorrência (3 servidores simultâneos), lock obsoleto (`PID 999999`), `server.restart()`, modo `production` sobre `dist/` e limpeza `/tmp` + porta `3199` + SHA-256 idêntico de `./data/bph.sqlite` comprovam que o harness de isolamento e a guarda de runtime em `production`/`dev` funcionam corretamente sem tocar no banco real.
2. **Defeitos bloqueantes e lacunas nos testes de Tiers 3 e 4**:
   - A reprodução empírica em `T3-09:605` prova que o teste falha mesmo quando `ReportsModule` já renderiza `50%`, devido ao `.last()` capturar apenas o nó filho do título.
   - Em `T3-05:368`, a sintaxe CSS `*=` com `|` é deterministicamente inválida como regex OR.
   - Em `T3-06:417-444`, a ausência de `waitForResponse` para o `PUT` de checklist cria condição de corrida sob carga, e a asserção `status === 'in_progress'` partindo de `'todo'` precisa estar alinhada explicitamente com o contrato M3.
   - Em `T4-03`, `T4-04`, `T4-05`, `T4-06` e `T3-08`, as asserções pós-reload e de UI no `/portal` / redirecionamento `/bsc` estão incompletas, permitindo falsos positivos ou cobertura parcial frente a `TEST_INFRA.md`.
3. **Conclusão**:
   - Como foram reproduzidos defeitos determinísticos de teste e lacunas concretas de asserção além dos achados prévios do Reviewer 2, o veredito empírico é `CHALLENGE_FOUND`.

---

## 3. Caveats

- A suíte completa `tests/e2e/run-all.ts` (81 casos) em `E2E_SERVER_MODE=production` não foi executada integralmente porque M2/M3 ainda estão em estado `PLANNED` (ex.: `ParentItemDetailModal` e `goalFilter` ausentes em `src/`), causando falhas esperadas em testes que dependem de M2/M3 (`T3-04`, `T3-08`).
- Nenhuma modificação foi realizada em `src/**`, `server/**`, `tests/e2e/**`, `TEST_INFRA.md` ou `package.json` (restrição estrita read-only).

---

## 4. Conclusion

**Verdict: CHALLENGE_FOUND**

1. **Confirmado sólido**: `tests/e2e/helpers/server.ts`, `tests/e2e/helpers/browser.ts` e `tests/e2e/run-all.ts` isolam portas (`3199` + lock + fallback efêmero), bancos `/tmp`, `server.restart()` e captura estrita em `E2E_SERVER_MODE=production` sem qualquer toque a `.env` ou `./data/bph.sqlite`.
2. **Desafios confirmados que exigem correção em `tests/e2e/`**:
   - **[High]** `T3-09:605-606` (reproduzido empiricamente): substituir `.last()` pelo container do card/linha contendo o nome da meta e o progresso (`filter({ hasText: 'Rep TargetPercent 50' }).filter({ hasText: /Avanço|%/i }).last()`).
   - **[High]** `T3-05:368`: substituir `[role="combobox"][aria-label*="Meta|Key Result"]` por `page.getByRole('combobox', { name: /Meta|Key Result/i }).first()`.
   - **[Medium]** `T3-06:417-444`: aguardar explicitamente a resposta `PUT /action-plans/` (`page.waitForResponse`) em vez de `waitForTimeout(150)`, e alinhar com M3 se checklist parcial a partir de `'todo'` deve transicionar para `'in_progress'`.
   - **[Medium]** `T4-03:451-455`, `T4-04:526-532`, `T4-05:625-627`, `T4-06:688`: adicionar verificações de persistência em UI/API após `page.reload()` + re-login, aguardar carregamento visível em `Dashboard`/`Diagnóstico`/`Acompanhamentos` em `T4-04` (e cobrir `simulations/transform-plan` + unlink/relink conforme `TEST_INFRA.md`), e validar `100%` no card do `/portal` em `T4-06`.
   - **[Low]** `T3-08:520` e `T3-01:146,152`: asserir `assert.match(page.url(), /\/estrategia/)` logo após selecionar empresa `usarBsc=false` em `/bsc` (`T3-08`), e escopar `70%` ao card de `'Obj 4 Tipos Mistos'` (`T3-01`).

---

## 5. Verification Method

1. **Inspeção direta dos pontos apontados**:
   - `tests/e2e/tier3-pairwise-combinations.test.ts`: linhas `146-152`, `368`, `417-444`, `517-520`, `605-606` vs `src/modules/ReportsModule.tsx:823-833` e `src/modules/ActionPlansModule.tsx:394-423`.
   - `tests/e2e/tier4-real-world-scenarios.test.ts`: linhas `451-455`, `461-536`, `625-627`, `687-689` vs `TEST_INFRA.md:133` e `src/components/portal/ClientPortalView.tsx:380-414`.
2. **Comandos de verificação executados (reexecutáveis)**:
   ```sh
   shasum -a 256 ./data/bph.sqlite
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T3-01:|T3-02:" tests/e2e/tier3-pairwise-combinations.test.ts
   E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T4-02:|T4-04:|T4-06:" tests/e2e/tier4-real-world-scenarios.test.ts
   shasum -a 256 ./data/bph.sqlite
   lsof -i :3199 || true
   ```
3. **Condição de invalidação**: Qualquer alteração em `tests/e2e/**`, `src/modules/{ReportsModule,ActionPlansModule,BscModule}.tsx`, `src/components/portal/ClientPortalView.tsx` ou `server/auth.ts` requer reexecução dos testes e probes empíricos correspondentes.
