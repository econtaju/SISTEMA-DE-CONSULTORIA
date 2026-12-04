# Handoff Report — Survey Explorer 3 (Cascade Engine, Testes, Build & Runtime)

**Data:** 2026-12-03T20:43:09Z  
**Tipo:** Hard Handoff  
**Relatório detalhado:** `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_survey_3/survey_report.md`

---

## 1. Observation

1. **Motor de cascata e cálculos**:
   - `src/utils/okrCascadeEngine.ts:45-159`: implementa `computeActionEffectiveCompletion`, `computeKeyResultProgress` (modos `'activities'` e `'metric'`) e `computeObjectiveProgress` (média simples de KRs, ou média de `orphanActions`, ou `objective.progressPercent` persistido).
   - `src/utils/analyticsEngine.ts:109-159`: implementa `calculateGoalProgress` para `higher_better`, `lower_better` e `target_range`.
   - `server/okrCascadeService.ts:11-165`: importa `computeKeyResultProgress` e `computeObjectiveProgress` de `../src/utils/okrCascadeEngine.ts`, atualiza `goals.current_value` e `goals.status` para `progressSource === 'activities'` (`linhas 110-125`) e atualiza `strategic_objectives.progress_percent` e `status` (`linhas 128-164`).
   - Bugs e divergências diretamente observadas:
     - `server/okrCascadeService.ts:87`: `currentValue: Number(r.current_value ?? 0)` transforma `NULL` em `0` (ao contrário de `GoalsModule` e `routes.ts:3895`, que preservam `null`).
     - `server/okrCascadeService.ts:153`: `const nextStatus = summary.keyResults.length > 0 ? summary.status : obj.status;` ignora `summary.orphanActions.length > 0`, divergindo de `src/utils/okrCascadeEngine.ts:137`.
     - `server/okrCascadeService.ts:30-35`: consulta `strategic_objectives` sem `AND archived_at IS NULL`.
     - `server/routes.ts`: `recomputeOkrCascadeForCompany` é chamado em `/goals` (`4045, 4157, 4247, 4286`), `/action-plans` (`4479, 4600, 4632`), `/bsc/objectives/:id` PUT (`3805`) e `/okr-cascade/recompute` (`server/okrRoutes.ts:198`), mas **NÃO** é chamado em `POST /entries/batch` (`server/routes.ts:1640`), `PUT /indicators/:indicatorId` (`server/routes.ts:1424-1468`), `POST /bsc/objectives` com `createGoal`/`createActionTitle` (`server/routes.ts:3668-3755`) e `POST /simulations/:id/transform` (`server/routes.ts:3460-3535`).
     - `server/routes.ts:4237`: `recomputeGoalSummary` usa `dataAdapter` diretamente dentro de `dataAdapter.transaction(...)` em `PUT /goals/:id/progress`.
     - `server/routes.ts:1715-1815`: `recomputeGoalSummary` não verifica `progress_source`.
     - `src/modules/GoalsModule.tsx:628, 696, 759-786`: no card de meta `progressSource === 'activities'`, o status badge, o texto `ev.progressPercent% atingido` e a cor da barra usam `ev` (`computeGoalPeriodEvolution`), enquanto apenas o número/largura da barra inferior (`linha 760-763`) usa `krSummary.progressPercent`.
     - `src/modules/BscModule.tsx:376-377`: criação rápida de KR com `progressSource === 'activities'` fixa `targetValue: 100`.
     - `src/modules/ReportsModule.tsx:814` e `src/utils/clientPortalEngine.ts:438`: usam `calculateGoalProgress` diretamente sem considerar `progressSource === 'activities'`.

2. **Build, Typecheck e Testes**:
   - `package.json:6-14`: scripts `dev` (`tsx server.ts`), `start` (`NODE_ENV=production tsx server.ts`), `build` (`vite build`), `lint` (`tsc --noEmit`), `test` (`tsx --test <12 arquivos>`).
   - Comandos executados e resultados:
     - `npm run test`: exit code `0` — 66/66 testes passando (`408ms`).
     - `npm run lint`: exit code `0` (`tsc --noEmit`).
     - `npm run build`: exit code `0` — bundle gerado em `dist/` (`410ms`).
     - `./node_modules/.bin/tsx --test src/utils/engines.test.ts src/utils/gamificationEngine.test.ts`: exit code `0` — 18/18 testes passando (esses 2 arquivos estão fora de `package.json` `"test"`).
   - `which npx playwright`: `playwright not found` (sem Vitest, Jest, Playwright ou Cypress no projeto).

3. **Ambiente, Banco e Auth**:
   - `.env` (apenas nomes/flags não-sensíveis verificados): `NODE_ENV="development"`, `PORT="3000"`, `SINGLE_USER_MODE="true"`, `BPH_DB_CLIENT="postgres"`, `BPH_DB_SCHEMA="bph_consultoria"`, `BPH_DB_TABLE_PREFIX="bph_"`; `SESSION_SECRET`, `ADMIN_ALLOWED_EMAIL` e `DATABASE_URL` estão definidos; `ADMIN_PASSCODE` está vazio.
   - `server/dal/index.ts:29-41`: escolhe `PostgresDataAdapter` se `env.dbClient === 'postgres'`, senão `SqliteDataAdapter` no caminho `env.dbPath` (`BPH_DB_PATH` ou `./data/bph.sqlite`).
   - `src/services/api.ts:6`: token de sessão armazenado estritamente em memória JS (`memoryToken`), sendo perdido em recarregamento completo da página (exige login novamente após reload).
   - `server/routes.ts:155-223`: `POST /api/auth/setup` só funciona quando `SELECT COUNT(*) FROM users` é `0` e respeita `ADMIN_ALLOWED_EMAIL` quando `SINGLE_USER_MODE=true`.

---

## 2. Logic Chain

1. Como `server/okrCascadeService.ts` importa `computeKeyResultProgress` e `computeObjectiveProgress` de `src/utils/okrCascadeEngine.ts`, a base matemática já é compartilhada; contudo, os mapeamentos SQL -> objeto (`current_value ?? 0` na linha `87`) e a condição de atualização de status do objetivo (linha `153`), somados às rotas que atualizam indicadores/lançamentos sem disparar `recomputeOkrCascadeForCompany`, criam dessincronizações reais entre o banco/BSC e a aba Metas.
2. Para atender R2 (aumentar/adição, diminuir/redução, alcançar indicador de tarefa específico e alcançar porcentagem específica X) sem quebrar metas existentes (`metric`/`activities` + `higher_better`/`lower_better`/`target_range`), a modelagem precisará estender `okrCascadeEngine.ts` (e schema/rotas de `goals`) mantendo defaults compatíveis e sincronizando `okrCascadeService.ts`, `GoalsModule.tsx`, `BscModule.tsx`, `ReportsModule.tsx` e `clientPortalEngine.ts`.
3. Como `npm test` usa `tsx --test` (`node:test`) com execução em ~0,4s e `tsc --noEmit` + `vite build` funcionam perfeitamente, não é necessário migrar para Vitest/Jest; novos testes unitários e de integração API+SQLite podem usar o próprio `tsx --test`.
4. Como `.env` aponta para PostgreSQL (`BPH_DB_CLIENT="postgres"`) e trava `ADMIN_ALLOWED_EMAIL`, subir o app diretamente com `npm run dev` tocaria o Postgres configurado e bloquearia usuários de teste. Sobrescrever variáveis na linha de comando com `BPH_DB_CLIENT=sqlite`, `BPH_DB_PATH=/tmp/...` e `ADMIN_ALLOWED_EMAIL=""` isola 100% os dados de produção e locais.

---

## 3. Caveats

- Por ser uma investigação read-only, não foi inicializado o servidor HTTP nem executado fluxo de browser neste passo, nem consultado o banco PostgreSQL remoto (`DATABASE_URL`).
- Não foi investigado em detalhe o conteúdo completo de `src/modules/CompanyDashboardModule.tsx` ou `src/modules/OperationsHubModule.tsx` além dos pontos que referenciam `okrCascadeEngine` / `calculateGoalProgress`.
- A execução de E2E em navegador real dependerá de instalar/utilizar Playwright (`npx playwright` / Chrome) ou Chrome DevTools MCP, pois não há runner E2E instalado no `package.json`.

---

## 4. Conclusion

O projeto possui base funcional e rápida de build/typecheck (`tsc --noEmit` + `vite build`) e suíte `tsx --test` operando sem falhas, mas exige correções pontuais no motor e nos pontos de disparo de cascata (especialmente `D1`, `D2`, `D4`, `D5`, `D6`, `D7` e suporte ao tipo "indicador de tarefa específico" e "porcentagem específica X"). Toda verificação integrada e E2E deve rodar com `BPH_DB_CLIENT=sqlite`, `BPH_DB_PATH` em `/tmp` e `ADMIN_ALLOWED_EMAIL=""` para preservar integralmente o banco de produção/Postgres, `./data/bph.sqlite`, usuários e autenticação.

---

## 5. Verification Method

1. **Testes e build atuais (baseline já validado)**:
   - `npm run test` (deve retornar 66/66 `pass`)
   - `./node_modules/.bin/tsx --test src/utils/engines.test.ts src/utils/gamificationEngine.test.ts` (18/18 `pass`)
   - `npm run lint` (`tsc --noEmit`, exit 0)
   - `npm run build` (`vite build`, exit 0)
2. **Arquivos a inspecionar após implementação**:
   - `src/utils/okrCascadeEngine.ts`, `src/utils/analyticsEngine.ts`, `server/okrCascadeService.ts`, `server/routes.ts`, `src/modules/GoalsModule.tsx`, `src/modules/BscModule.tsx`, `src/modules/ActionPlansModule.tsx`, `src/modules/ReportsModule.tsx`, `src/utils/clientPortalEngine.ts`.
3. **Execução E2E isolada (UI + API + SQLite temporário)**:
   - Iniciar servidor isolado em porta livre (ex.: `3199`) com `BPH_DB_CLIENT=sqlite`, `BPH_DB_PATH=/tmp/bph_e2e_test.sqlite`, `ADMIN_ALLOWED_EMAIL=""`, `NODE_ENV=test`, `PORT=3199`.
   - Executar setup (`POST /api/auth/setup` ou via `AuthScreen`), criar empresa, percorrer fluxo `Objetivo -> Meta/KR (4 modos) -> Tarefa`, testar clique no vínculo superior, recarregar página e reautenticar para confirmar persistência e ausência de erros de console/API.
   - **Condição de invalidação**: se qualquer alteração quebrar metas `higher_better`/`lower_better`/`target_range` existentes, sobrescrever `currentValue` de metas de indicador numérico com % de tarefas, ou rodar testes contra `DATABASE_URL` / `./data/bph.sqlite` sem isolamento.
