# Hard Handoff — Challenger 2 (`teamwork_challenger_m2_r2_2b`) — Milestone M2 (Iteração 2)

**Veredito: `APPROVE`**
**Data:** 2026-12-04T11:14:00Z
**Agente:** `teamwork_challenger_m2_r2_2b` (Empirical Challenger)
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`
**Escopo:** Validação empírica ponta a ponta de M2 (F7, F8, F9) — compatibilidade com servidor real Express + SQLite isolado, build, tipos, testes e contratos UI ↔ Backend.

---

## 1. Observation

### 1.1 Teste Empírico HTTP + SQLite Isolado em `os.tmpdir()`
Executado contra instância real de `createApiApp()` + `ensureDatabaseInitialized()` via `./node_modules/.bin/tsx` com isolamento completo (`NODE_ENV='test'`, `BPH_DB_CLIENT='sqlite'`, `BPH_DB_PATH` e `BPH_BACKUP_DIR` em `os.tmpdir()/bph-m2-e2e-*`, `DATABASE_URL=''`, `VERCEL=''`, `SINGLE_USER_MODE='true'`).

Payloads exatos replicados de `src/modules/BscModule.tsx` (`handleSaveQuickKr` linhas 570–661 e `handleSaveQuickAction` linhas 680–697):

1. **`increase` (`handleSaveQuickKr`)**:
   - Payload `{ goalType: 'increase', progressSource: 'metric', direction: 'higher_better', initialValue: 20, currentValue: null, targetValue: 100, targetPercent: null, targetTaskCount: null, targetActionId: null }`.
   - `POST /api/companies/:companyId/goals` → **HTTP 201**, persistido com `goalType: 'increase'`, `progressSource: 'metric'`, `direction: 'higher_better'`, `currentValue: null`.
2. **`decrease` com `currentValue: null` (`handleSaveQuickKr`)**:
   - Payload `{ goalType: 'decrease', progressSource: 'metric', direction: 'lower_better', initialValue: 50, currentValue: null, targetValue: 10 }`.
   - `POST /api/companies/:companyId/goals` → **HTTP 201**, `currentValue: null`.
   - `GET /api/companies/:companyId/bsc` e query direta em `strategic_objectives.progress_percent` → **`0` (`0%`)**, confirmando ausência de `100%` falso.
3. **`task_indicator` sem `targetTaskCount` (`handleSaveQuickKr` + `handleSaveQuickAction` com `goalId != null`)**:
   - `POST /goals` (`targetTaskCount: null`, `targetValue: 100`, `progressSource: 'activities'`) → **HTTP 201**.
   - `POST /action-plans` (`goalId != null`, `objectiveId != null`) → **HTTP 201**.
   - `PUT /action-plans/:id` (`{ status: 'in_progress', completionPercent: 50 }`) → objetivo pai atualizado para **`progressPercent: 50`**.
   - `PUT /action-plans/:id` (`{ status: 'done' }`) → objetivo pai atualizado para **`progressPercent: 100`**, `status: 'concluido'`; `GET /goals` retornou `linkedActionsSummary: { progressPercent: 100, status: 'atingida', ... }`.
4. **`task_indicator` com `targetTaskCount = 2`**:
   - `POST /goals` (`targetTaskCount: 2`, `targetValue: 2`, `progressSource: 'activities'`) → **HTTP 201**.
   - 1 tarefa concluída (`status: 'done'`) → objetivo pai atualizado para **`progressPercent: 50`** e `linkedActionsSummary.progressPercent === 50`.
5. **`target_percent` em modo `activities` (`targetPercent: 80`, sem indicador)**:
   - `POST /goals` (`progressSource: 'activities'`, `targetPercent: 80`, `targetValue: 80`) → **HTTP 201**.
   - Tarefa vinculada atualizada para `completionPercent: 40` → `40 / 80 = 50%` no objetivo pai e `linkedActionsSummary.progressPercent === 50`.
6. **`target_percent` em modo `metric` (`targetPercent: 80`, com indicador vinculado e objetivo sem perspectiva `perspective: ''`)**:
   - `POST /goals` (`progressSource: 'metric'`, `indicatorId`, `targetPercent: 80`, `targetValue: 80`) → **HTTP 201**.
   - `POST /entries/batch` lançando `value: 40` no mês/ano vigente (`>= startDate` da meta) → objetivo pai atualizado para **`progressPercent: 50`**. *(Nota operacional observada: `recomputeGoalSummary` em `server/routes.ts:1794-1804` filtra lançamentos com `year/month >= start_date`; como `startDate` padrão de `BscModule` é o dia atual, lançamentos de meses anteriores ao mês de criação não entram no cálculo a menos que `startDate` seja ajustado para o período desejado.)*
7. **`handleSaveQuickAction` com `goalId: null` (ação direta no objetivo)**:
   - `POST /action-plans` (`goalId: null`, `objectiveId`) → **HTTP 201** (`goalId: null`, `objectiveId` preservado).
   - `PUT /action-plans/:id` (`{ status: 'done' }`) → objetivo pai recalculado para **`progressPercent: 100`**, `status: 'concluido'`.
8. **Endpoints fallback de `ParentItemDetailModal.tsx` (`lines 588-642`) e ViewModels**:
   - `GET /api/companies/:companyId/bsc` → HTTP 200 `{ objectives: StrategicObjective[], relations: ObjectiveRelation[] }` (inclui `id`, `name`, `status`, `progressPercent`, `initiatives[]`).
   - `GET /api/companies/:companyId/goals` → HTTP 200 `{ goals: Goal[] }` (todos com `linkedActionsSummary: { total, done, avgPercent, progressPercent, status }`).
   - `GET /api/companies/:companyId/action-plans` → HTTP 200 `ActionPlan[]`.
   - `GET /api/companies/:companyId/responsibles` → HTTP 200 `CompanyResponsible[]`.
   - `GET /api/companies/:companyId/indicators` → HTTP 200 `Indicator[]`.
   - `buildParentObjectiveDetailViewModel` e `buildParentGoalDetailViewModel` executados diretamente sobre os payloads reais da API passaram todas as asserções (incluindo objetivo sem perspectiva `"Sem perspectiva definida"`, ação direta órfã e `decrease` com `currentValue: null`).
   - Resultado final da execução: `ALL_M2_E2E_HTTP_SQLITE_CHECKS_PASSED` (exit code `0`).

### 1.2 Build, Tipos, Testes e Verificações Estáticas
- `npm run lint` (`tsc --noEmit`) → **exit code 0** (zero erros de tipo).
- `npm run build` (`vite build`) → **exit code 0** (`✓ 2365 modules transformed`).
- `npm test` → **exit code 0**, **`102 pass, 0 fail, 0 skipped`** (inclui `server/okrCascadeService.test.ts` e `src/utils/navigation.test.ts`).
- Busca estática por `<input type="number">` (`grep -n "type=\"number\"\|type='number'"` em `BscModule.tsx`, `ParentItemDetailModal.tsx`, `AppShell.tsx`, `OkrCascadeMindMap.tsx`) → **0 ocorrências** (`ZERO type=number matches`). Todos os campos numéricos de `quickKrModal` utilizam `BrNumericInput` (`inputMode="decimal"`).
- Retrocompatibilidade com `src/App.tsx`:
  - `AppShell.tsx:62-79`: `onNavigateWithIntent?` é opcional; todas as props passadas por `src/App.tsx:569-587` permanecem idênticas e compatíveis.
  - `BscModule.tsx:46-57`: `focusObjectiveId?`, `onConsumeFocusObjective?`, `onDataChanged?`, `onNavigateWithIntent?`, `initialSubTab?`, `onConsumeInitialSubTab?` são todas opcionais; a chamada atual em `src/App.tsx:493-509` continua compilando e funcionando sem alterações.
- Integridade de `./data/*` e `./backups/*`:
  - Checksums SHA-256 antes e depois idênticos (7/7 arquivos):
    - `data/bph.sqlite`: `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`
    - `data/bph.sqlite-shm`: `ca53adc907c6e5f13f46804e53ba87204c09cea41120f2b08241ea140f10b934`
    - `data/bph.sqlite-wal`: `e98edbc1945de35d056cf353e7e659830fa544aa599dbd46b54fb104e3e77269`
    - `backups/2026-12-02_2207.sqlite`: `6ae9b09c79f169f23b4b631453cbdc42113812e892951467ea28258e5d330b83`
    - `backups/2026-12-02_2207_00.sqlite`: `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`
    - `backups/daily_2026-12-02.sqlite`: `9130a5ff0411ae44d2cef6c5e9b817e0c0393c6e47b5ff81642132714f91fecc`
    - `backups/meta-divergences-log.json`: `8f4130c8974c2480a9c5a44391f49f3bbe82d6e9de1bc781c5cbd4049a5ad17a`

---

## 2. Logic Chain
1. Os payloads reais construídos por `BscModule.tsx` (`handleSaveQuickKr` para todos os 4 tipos + variantes e `handleSaveQuickAction` para ação direta ou vinculada a KR) foram validados diretamente via HTTP contra `createApiApp()` + SQLite isolado, retornando `201` e propagando corretamente `linkedActionsSummary` e `strategic_objectives.progress_percent`/`status` em todas as transições testadas (inclusive mantendo `decrease` com `currentValue: null` em `0%`).
2. Os 5 endpoints de fallback de `ParentItemDetailModal.tsx` retornam exatamente os formatos e campos consumidos pelos ViewModels e renderização do modal, verificados empiricamente com os dados persistidos.
3. `tsc --noEmit`, `vite build`, a suíte completa de `102` testes automatizados e a auditoria estática (`<input type="number">`, contratos opcionais para `src/App.tsx`, checksums de `data/*` e `backups/*`) passaram sem desvios.
4. Portanto, não há defeitos bloqueantes na integração UI ↔ Backend de M2.

---

## 3. Caveats
- A validação de `OkrCascadeMindMap.tsx` em runtime Node puro não pôde importar o módulo `.tsx` diretamente devido ao `import '@xyflow/react/dist/style.css'` (limitação do loader ESM do Node sem bundler); o bundle Vite (`npm run build`) transformou o módulo com sucesso e a renderização visual no navegador fica a cargo da trilha E2E (M4).
- O comportamento de `recomputeGoalSummary` filtrando lançamentos de indicadores anteriores a `startDate` (mês da criação) é contrato pré-existente do backend (`server/routes.ts:1794-1804`) e funcionou conforme esperado ao lançar no mês vigente.

---

## 4. Conclusion
**Veredito: `APPROVE`.** O Milestone **M2 (Features F7, F8, F9)** é compatível ponta a ponta com o servidor real, tipos TypeScript, build Vite, suíte de testes automatizados e contratos de `ParentItemDetailModal.tsx` e `src/App.tsx`, mantendo `data/*` e `backups/*` 100% intactos.

---

## 5. Verification Method
Na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
1. `npm run lint && npm run build && npm test` (esperado: exit `0`, `102 pass, 0 fail`).
2. `grep -n "type=\"number\"\|type='number'" src/modules/BscModule.tsx src/components/ParentItemDetailModal.tsx src/modules/AppShell.tsx src/components/OkrCascadeMindMap.tsx` (esperado: vazio).
3. `shasum -a 256 data/* backups/*` (esperado: checksums idênticos aos listados na Seção 1.2).
4. Reexecução do harness inline via `./node_modules/.bin/tsx -e "..."` com `BPH_DB_CLIENT='sqlite'`, `DATABASE_URL=''`, `VERCEL=''` em `os.tmpdir()` (esperado: `ALL_M2_E2E_HTTP_SQLITE_CHECKS_PASSED`, exit `0`).
