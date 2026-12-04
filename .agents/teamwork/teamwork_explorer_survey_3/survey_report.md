# Survey Report — Cascade Engine, Testes, Build & Runtime

**Data:** 2026-12-03T20:43:09Z  
**Agente:** Explorer de Survey 3 (`teamwork_explorer_survey_3`)  
**Escopo:** Motor de cálculo de cascata OKR (`src/utils/okrCascadeEngine.ts`, `server/okrCascadeService.ts`, `src/utils/analyticsEngine.ts`), build/typecheck, suíte de testes, variáveis de ambiente e runtime/auth para verificação E2E.

---

## Resumo Executivo

O backend (`server/okrCascadeService.ts`) reutiliza `computeKeyResultProgress` e `computeObjectiveProgress` de `src/utils/okrCascadeEngine.ts`, porém existem **divergências reais entre frontend e backend** (tratamento de `current_value = NULL` convertido para `0`, status de objetivo com apenas ações diretas, não invocação de `recomputeOkrCascadeForCompany` após lançamentos mensais ou criação rápida via objetivo/simulação, e divergência entre `computeGoalPeriodEvolution` e `computeKeyResultProgress` em `GoalsModule.tsx`). O projeto não usa Vitest/Jest/Playwright: os testes unitários rodam via **`tsx --test` (`node:test` + `node:assert/strict`)** e passam hoje (66/66 no script `npm test`, mais 18/18 em dois arquivos de teste fora do `package.json`), além de `tsc --noEmit` e `vite build` passarem sem erros. Como `.env` aponta para PostgreSQL (`BPH_DB_CLIENT="postgres"`) e define `ADMIN_ALLOWED_EMAIL`, a verificação E2E local segura exige sobrescrever variáveis via CLI para subir um SQLite temporário isolado com `ADMIN_ALLOWED_EMAIL=""`.

---

## 1. Motor de Cálculo de Cascata (`okrCascadeEngine.ts` vs `server/okrCascadeService.ts`)

### 1.1 Arquitetura e Funções Atuais

#### `src/utils/okrCascadeEngine.ts`
- **`computeActionEffectiveCompletion(action)`** (`linhas 45–48`):
  - Se `action.status === 'done'` → retorna `100`.
  - Caso contrário → `Math.max(0, Math.min(100, Math.round(Number(action.completionPercent || 0))))`.
- **`computeKeyResultProgress(goal, allActions)`** (`linhas 53–106`):
  - Filtra atividades onde `a.goalId === goal.id`.
  - `activitiesDone`: conta ações com `a.status === 'done' || a.completionPercent >= 100`.
  - `activitiesAvgPercent`: se `activitiesTotal > 0`, média aritmética arredondada (`Math.round`) de `computeActionEffectiveCompletion(a)`; se `0`, retorna `0`.
  - **Modo `goal.progressSource === 'activities'`** (`linhas 73–83`):
    - `progressPercent = activitiesAvgPercent`
    - Status derivado:
      - `progressPercent >= 100 && activitiesTotal > 0` → `'atingida'`
      - `progressPercent >= 65` → `'no_prazo'`
      - `progressPercent >= 35` → `'atencao'`
      - `< 35` → `activitiesTotal > 0 ? 'em_atraso' : 'no_prazo'`
  - **Modo `'metric'` (ou default)** (`linhas 84–95`):
    - Delega para `calculateGoalProgress(...)` em `src/utils/analyticsEngine.ts:109–159`.
    - `progressPercent = Math.max(0, Math.min(100, Math.round(metric.percent)))` e `status = metric.status`.
    - Mesmo neste modo, calcula e devolve `activitiesTotal`, `activitiesDone` e `activitiesAvgPercent` no objeto `KeyResultCascadeSummary` (`linhas 97–105`) sem sobrescrever `progressPercent`.
- **`computeObjectiveProgress(objective, allGoals, allActions)`** (`linhas 111–159`):
  - `objGoals = allGoals.filter(g => g.objectiveId === objective.id)`.
  - `orphanActions = allActions.filter(a => a.objectiveId === objective.id && (!a.goalId || !objGoals.some(g => g.id === a.goalId)))`.
  - Roll-up de `progressPercent` (`linhas 122–134`):
    1. Se `keyResults.length > 0`: média simples não ponderada `Math.round(sum(kr.progressPercent) / keyResults.length)` (campo `objective.weight` **não** é usado como peso).
    2. Senão, se `orphanActions.length > 0`: média simples de `computeActionEffectiveCompletion(a)`.
    3. Senão: `clamp(Math.round(Number(objective.progressPercent ?? 0)), 0, 100)`.
  - Roll-up de `status` (`linhas 136–150`):
    - Se `keyResults.length > 0 || orphanActions.length > 0`:
      - `progressPercent >= 100` → `'concluido'`
      - `progressPercent === 0` → `'nao_iniciado'`
      - `progressPercent < 40 || keyResults.some(kr => kr.status === 'em_atraso')` → `'em_risco'`
      - Caso contrário → `'em_andamento'`.

#### `src/utils/analyticsEngine.ts:109–159` (`calculateGoalProgress`)
- **`currentValue === null || undefined || NaN`** → `{ percent: 0, status: 'atencao' }`.
- **`direction === 'target_range'`**:
  - Dentro de `[min, max]` → `100%`, `'atingida'`.
  - Fora da faixa → `dist = current < min ? min - current : current - max`; `refScale = max(|max - min|, |targetValue|, 1)`; `pct = clamp(round((1 - dist / refScale) * 100), 0, 99)`. Status: `>=75` `'no_prazo'`, `>=45` `'atencao'`, `<45` `'em_atraso'`.
- **`direction === 'higher_better'`**:
  - Se `currentValue >= targetValue` → `100%`, `'atingida'`.
  - `span = targetValue - initialValue`.
  - Se `span <= 0` → fallback `targetValue !== 0 ? clamp(round((currentValue / targetValue) * 100), 0, 100) : 0` (limiares `80/50`).
  - Se `span > 0` → `clamp(round(((currentValue - initialValue) / span) * 100), 0, 100)` (limiares `75/45`).
- **`direction === 'lower_better'`**:
  - Se `currentValue <= targetValue` → `100%`, `'atingida'`.
  - `span = initialValue - targetValue`.
  - Se `span <= 0` → fallback `currentValue !== 0 ? clamp(round((targetValue / currentValue) * 100), 0, 100) : 0` (limiares `80/50`).
  - Se `span > 0` → `clamp(round(((initialValue - currentValue) / span) * 100), 0, 100)` (limiares `75/45`).

#### `server/okrCascadeService.ts`
- `resolveGoalObjectiveId(companyId, goalId)` (`linhas 11–21`): consulta `SELECT objective_id FROM goals WHERE id = ? AND company_id = ?` para herança automática de `objective_id` em ações vinculadas a uma meta.
- `recomputeOkrCascadeForCompany(companyId)` (`linhas 28–165`):
  - Lê `strategic_objectives` (`linhas 30–35`), `goals` (`archived_at IS NULL`, `linhas 36–41`), `action_plans` (`archived_at IS NULL`, `linhas 42–48`).
  - Chama `computeKeyResultProgress(g, actions)`.
  - Para KRs com `progressSource === 'activities'`, persiste `current_value = summary.progressPercent` e `status = summary.status` quando houver mudança (`linhas 110–125`).
  - Para cada objetivo, chama `computeObjectiveProgress(obj, goals, actions)` e atualiza `progress_percent` e `status` em `strategic_objectives` (`linhas 128–164`).

---

### 1.2 Tipos de Meta Suportados Hoje vs Requisito R2

| Tipo de Meta (R2) | Suporte Atual no Código | Lacunas / Observações |
|---|---|---|
| **Aumentar (adição)** | `direction: 'higher_better'` + `progressSource: 'metric'` | Funciona bem com `initialValue < targetValue`. Se usuário deixar `initialValue = targetValue` ou `start > target`, cai em fallback incorreto (`current >= target` dá 100%). |
| **Diminuir (redução)** | `direction: 'lower_better'` + `progressSource: 'metric'` | Funciona com `initialValue > targetValue`. Exige que `initialValue` (linha de base) seja preenchido (`> targetValue`); se ficar `0` (default), `span <= 0`. |
| **Alcançar indicador de tarefa específico** | Parcial via `progressSource: 'activities'` | Hoje calcula apenas a média de `completionPercent` das tarefas vinculadas (`goalId = goal.id`), assumindo sempre 100% como alvo. Não há semântica explícita de "concluir N tarefas / atingir indicador de tarefa específico" nem diferenciação de regra no formulário (`GoalsModule.tsx`). |
| **Alcançar porcentagem específica (X%)** | Incompleto | Não existe modo dedicado para "alcançar X%" (seja X% das tarefas vinculadas ou X% como meta percentual explícita). Em `BscModule.tsx:376`, quando `progressSource === 'activities'`, `targetValue` é forçado para `100`; em `computeKeyResultProgress:74`, `targetValue` é totalmente ignorado (não normaliza `activitiesAvgPercent / targetValue`). |
| **Faixa ideal** (legado/existente) | `direction: 'target_range'` | Já suportado e deve ser preservado para compatibilidade retroativa. |

---

### 1.3 Casos Extremos Mapeados

1. **0 tarefas vinculadas (`activitiesTotal === 0`)**:
   - `okrCascadeEngine.ts:62-83`: `activitiesAvgPercent = 0`, `progressPercent = 0`, `status = 'no_prazo'`.
   - `okrCascadeService.ts:110-125`: ao criar uma meta `activities` com `initialValue = 0, currentValue = 0` e 0 tarefas, `status` vai para `'no_prazo'`, mas se `current_value` era `NULL` no banco, vira `0` na comparação.
2. **Tarefa `status === 'done'` vs `completionPercent` manual**:
   - `okrCascadeEngine.ts:45-48`: `status === 'done'` sempre retorna `100`, mesmo que `completionPercent` no banco seja `< 100`.
   - `ActionPlansModule.tsx:314-320`: se houver checklist, ao salvar o modal o `completionPercent` é recalculado pela proporção de itens marcados; ao marcar/desmarcar na lista rápida (`linhas 394-419`), `nextPct === 100` promove `status` para `'done'`, mas desmarcar um item de uma tarefa já `'done'` **não** regride `status` de `'done'`, fazendo `computeActionEffectiveCompletion` continuar retornando `100` apesar do checklist incompleto.
   - `server/routes.ts:4515-4517`: `PUT /action-plans/:id` só força `nextCompletion = 100` se `d.completionPercent === undefined`; se o payload enviar `{ status: 'done', completionPercent: 30 }`, grava `30` no banco.
3. **Meta com `targetValue = 0` (`meta = 0`)**:
   - Em `lower_better` (ex.: reduzir defeitos de `20` para `0`): `span = 20 - 0 = 20 > 0` funciona normalmente (`((20 - current) / 20) * 100`).
   - Em `higher_better` com `initialValue = 0, targetValue = 0, currentValue = 0`: `currentValue >= targetValue` retorna `100%` (`atingida`).
   - Em `analyticsEngine.ts:341` (`computeIndicatorAnalytics`), `targetValue !== 0` impede cálculo de `targetAttainmentPercent` quando `targetValue === 0` (retorna `null`).
4. **Redução onde `start > target` (`initialValue > targetValue`)**:
   - Com `direction: 'lower_better'`: funciona (`span = initial - target > 0`).
   - Se `direction` ficar por engano `'higher_better'` com `start = 100, target = 40`: `current >= target` (ex.: `100 >= 40`) retorna **`100%` (`atingida`) imediatamente**.
   - Em `server/okrCascadeService.ts:87`: `currentValue: Number(r.current_value ?? 0)` transforma `NULL` em `0`. Numa meta `lower_better` recém-criada sem valor atual (`initial = 50, target = 10, current = null`), `0 <= 10` marca **`100%` (`atingida`) falsamente**!
5. **Porcentagem específica X**:
   - Se `targetValue = 80` e `progressSource = 'activities'`, o cálculo atual ignora `80` e usa `activitiesAvgPercent` puro (então 80% das tarefas concluídas exibem `80%` em vez de `100%` do objetivo X). Se `progressSource = 'metric'` e `unit = 'percent'`, `calculateGoalProgress` trata corretamente `initialValue -> targetValue = 80` apenas se houver lançamento numérico da meta (sem vínculo automático com tarefas).
6. **Indicador numérico vs tarefa**:
   - `GoalsModule.tsx:759-801` e `OkrCascadeMindMap.tsx:187-191` já exibem `activitiesDone/activitiesTotal` como acompanhamento em metas `metric`, sem sobrescrever `currentValue`. Porém, `server/routes.ts:1715-1815` (`recomputeGoalSummary`) **não** verifica `progress_source` — se uma meta `'activities'` tiver `indicator_id` ou check-ins mensais, `recomputeGoalSummary` sobrescreve `current_value` com o valor do indicador antes de `recomputeOkrCascadeForCompany` sobrescrever de volta.
7. **Consolidação no objetivo pai**:
   - Média aritmética simples entre KRs (`okrCascadeEngine.ts:124-126`). Se houver 0 KRs mas existirem ações diretas (`orphanActions`), usa a média dessas ações (`linhas 127-131`).

---

## 2. Divergências Identificadas entre Frontend, Backend e Módulos

| # | Localização | Divergência / Bug | Impacto |
|---|---|---|---|
| **D1** | `server/okrCascadeService.ts:87` vs `src/modules/GoalsModule.tsx` | Backend converte `current_value = NULL` para `Number(null ?? 0) = 0`. | Em metas `lower_better` (redução) com `current_value` nulo, backend grava `100%` (`atingida`) no objetivo pai, enquanto `calculateGoalProgress(null)` retorna `0%` (`atencao`). |
| **D2** | `server/okrCascadeService.ts:153` vs `src/utils/okrCascadeEngine.ts:137` | Backend faz `summary.keyResults.length > 0 ? summary.status : obj.status`, enquanto engine faz `keyResults.length > 0 \|\| orphanActions.length > 0`. | Objetivos sem KRs mas com tarefas 5W2H diretas atualizam `progress_percent` no banco, mas **nunca atualizam `status`** no banco (diferindo do mapa/cards no frontend). |
| **D3** | `server/okrCascadeService.ts:30-35` | `SELECT ... FROM strategic_objectives WHERE company_id = ?` omite `AND archived_at IS NULL`. | Recalcula objetivos arquivados desnecessariamente (baixo risco, mas inconsistente com `goals`/`action_plans`). |
| **D4** | `server/routes.ts:1640`, `1465`, `3518`, `3668-3755` | `POST /entries/batch`, `PUT /indicators/:id`, `POST /simulations/:id/transform` e `POST /bsc/objectives` (com `createGoal`/`createActionTitle`) **não chamam `recomputeOkrCascadeForCompany(companyId)`**. | Lançamentos mensais em indicadores alteram `goals.current_value`, mas `strategic_objectives.progress_percent` e `status` no banco ficam obsoletos até outra mutação em metas/ações. |
| **D5** | `src/modules/GoalsModule.tsx:628, 696, 759-786` | No mesmo card de meta, para `progressSource === 'activities'`, o topo e a cor da barra usam `ev.progressPercent` / `ev.status` (de `computeGoalPeriodEvolution`, que lê lançamentos mensais e geralmente dá `0%`/`atencao`), enquanto a barra inferior usa `krSummary.progressPercent`! | Usuário vê "0% atingido / Em atenção" no topo do card e "75%" na barra inferior do mesmo card. |
| **D6** | `src/modules/GoalsModule.tsx:760-763` vs `okrCascadeEngine.ts:85-94` | Para `progressSource === 'metric'`, `GoalsModule` exibe progresso relativo ao `(year, month)` selecionado (`computeGoalPeriodEvolution`), enquanto `BscModule`, `OkrCascadeMindMap` e `okrCascadeService` usam `goal.currentValue` global (último resumo salvo). | Percentual da mesma meta pode divergir entre a aba Metas (filtrada por mês) e o Mapa BSC/Cascata (snapshot global). |
| **D7** | `src/modules/ReportsModule.tsx:814` e `src/utils/clientPortalEngine.ts:438` | Ambos chamam `calculateGoalProgress` diretamente sem considerar `progressSource === 'activities'` nem a normalização específica de metas de tarefas/porcentagem. | Relatórios executivos e Portal do Cliente podem exibir % divergente da Cascata OKR se `targetValue != 100` ou `initialValue != 0`. |
| **D8** | `server/routes.ts:4237` | `recomputeGoalSummary(goalId, companyId)` usa `dataAdapter` global dentro da callback de `dataAdapter.transaction(async (tx) => ...)`. | No SQLite/Postgres, leituras/updates em `recomputeGoalSummary` rodam fora da transação `tx` (pode ler estado pré-commit no Postgres se não usar `tx`). |

---

## 3. Build, Typecheck e Suíte de Testes Disponível

### 3.1 Scripts em `package.json`
- `npm run dev` → `tsx server.ts` (Express + Vite middleware em porta `PORT`, default `3000`)
- `npm start` → `NODE_ENV=production tsx server.ts` (serve `dist/` estático)
- `npm run build` → `vite build` (Vite 8.3.0/8.4.1 + Rolldown; verificado com sucesso em `410ms`)
- `npm run lint` → `tsc --noEmit` (TypeScript `^7.0.2`; verificado com exit code `0`)
- `npm test` → `tsx --test <12 arquivos de teste>` (runner nativo `node:test` via `tsx`; verificado: **66/66 testes passando** em `408ms`).

### 3.2 Cobertura Atual e Lacunas de Teste
- **Unitários**:
  - `src/utils/okrCascadeEngine.test.ts`: possui apenas **3 testes** básicos (`activities`, roll-up básico em objetivo, `buildOkrCascadeFlowGraph`). Não cobre: 0 tarefas, `lower_better`, `target_range`, `targetValue = 0`, `currentValue = null`, objetivos com ações diretas (`orphanActions`), porcentagem específica X, nem `recomputeOkrCascadeForCompany` contra banco SQLite.
  - **Nota**: existem ainda `src/utils/engines.test.ts` e `src/utils/gamificationEngine.test.ts` (18 testes que passam ao rodar `./node_modules/.bin/tsx --test ...`), mas **não estão listados** no script `"test"` do `package.json`!
- **Frameworks ausentes**: Não há Vitest, Jest, Playwright, Cypress ou Puppeteer instalados (`playwright not found` no sistema; nada em `package.json`).
- **O que adicionar para verificação completa**:
  1. Expandir `src/utils/okrCascadeEngine.test.ts` para todos os novos tipos de meta e casos extremos.
  2. Adicionar teste de integração de backend (`server/okrCascadeService.test.ts`) usando SQLite temporário (`BPH_DB_CLIENT=sqlite` + `BPH_DB_PATH` em `/tmp` ou `os.tmpdir()`) e `supertest` ou `fetch` contra `createApiApp()` / servidor efêmero, validando persistência após reload/nova consulta, propagação em `POST /entries/batch`, `POST/PUT/DELETE /goals`, `POST/PUT/DELETE /action-plans`.
  3. Para E2E de UI real (`UI -> API -> banco -> reload` sem erros no console): usar **Playwright** (ou `playwright` devDependency / `npx playwright` com Chromium) OU navegador headless via Chrome DevTools MCP se disponível na máquina, executando contra instância isolada.

---

## 4. Variáveis de Ambiente, Auth e Fluxo Seguro para Execução Local E2E

### 4.1 Estrutura de Variáveis (`.env` e `.env.example`, sem expor segredos)
Variáveis presentes no `.env` atual:
- Ambiente/Servidor: `NODE_ENV` (`"development"`), `PORT` (`"3000"`), `APP_URL`, `CORS_ALLOWED_ORIGINS`, `TRUST_PROXY`, `FORCE_HTTPS`
- Auth/Sessão: `SESSION_SECRET` (definido), `SESSION_TTL_HOURS`, `ADMIN_PASSCODE` (vazio no `.env`), `SINGLE_USER_MODE` (`"true"`), `ADMIN_ALLOWED_EMAIL` (**definido no `.env!**), `ADMIN_NOTIFY_EMAIL`
- E-mail: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`
- Banco: `BPH_DB_CLIENT` (`"postgres"` no `.env`), `DATABASE_URL` (**definido no `.env**), `BPH_DB_SCHEMA` (`"bph_consultoria"`), `BPH_DB_TABLE_PREFIX` (`"bph_"`), `BPH_DB_SSL`, `BPH_DB_PATH`, `BPH_BACKUP_DIR`, `BPH_BACKUP_RETENTION_COUNT`, `BPH_DAILY_BACKUP_HOUR`
- Outros: `GEMINI_API_KEY`

> **Atenção Crítica:** Como `.env` configura `BPH_DB_CLIENT="postgres"` apontando para `DATABASE_URL` (e também existe `./data/bph.sqlite`), rodar `npm run dev` diretamente conectará no banco Postgres de produção/desenvolvimento! Além disso, `ADMIN_ALLOWED_EMAIL` está preenchido no `.env`.

### 4.2 Fluxo de Autenticação (`server/auth.ts`, `server/routes.ts:134-341`, `src/modules/AuthScreen.tsx`)
- Token HMAC-SHA256 assinado com `SESSION_SECRET`, mantido **apenas em memória JS** no frontend (`src/services/api.ts:6`) — ou seja, ao recarregar a página (`F5`/`page.reload()`), o usuário precisa refazer login na `AuthScreen` (comportamento intencional de segurança do app!).
- Em um banco **novo/vazio**: `GET /api/auth/status` retorna `{ initialized: false }`, abrindo a tela de **Setup inicial** (`POST /api/auth/setup`), que cria o usuário `ADMIN`, executa `seedOwnerDefaults(userId)` e retorna `{ token, user }`.
- Se `ADMIN_ALLOWED_EMAIL` não for sobrescrito para `""`, o setup/login rejeita com `403` qualquer e-mail diferente do configurado no `.env`.
- Não há endpoint automático de seed de empresa demo para novos cadastros (`seedVerticeDemo` em `server/seed.ts` não é exportado/invocado automaticamente no setup — `seedOwnerDefaults` cria apenas `consulting_types` e `templates`). Em ambiente E2E isolado, após `setup`, cria-se uma empresa via `POST /api/companies` (com `usarBsc: true`).

### 4.3 Comando Seguro para Subir Servidor + UI Isolado (Sem Tocar em Produção nem em `./data/bph.sqlite`)
Como `server.ts` importa `dotenv/config` (que **não sobrescreve** variáveis já definidas no shell), pode-se subir o app completo (Express + Vite SPA na mesma porta) apontando para um banco SQLite descartável em `/tmp`:

```bash
PORT=3199 \
NODE_ENV=test \
BPH_DB_CLIENT=sqlite \
BPH_DB_PATH=/tmp/bph_e2e_test.sqlite \
BPH_BACKUP_DIR=/tmp/bph_e2e_backups \
ADMIN_ALLOWED_EMAIL="" \
ADMIN_PASSCODE="" \
SINGLE_USER_MODE=true \
SESSION_SECRET=e2e-local-test-secret-minimum-32-chars \
./node_modules/.bin/tsx server.ts
```

Isso garante:
1. Zero contato com PostgreSQL/Supabase (`DATABASE_URL` ignorada porque `BPH_DB_CLIENT=sqlite`).
2. Zero alteração em `./data/bph.sqlite` ou `./backups/`.
3. Fluxo limpo de `setup` -> criação de empresa -> `Objetivo -> Meta/KR -> Tarefa` -> reload + re-login -> verificação de persistência.

---

## 5. Lista de Features e Critérios de Verificação Técnica e E2E

### Verificação Técnica (Unitário + Integração + Build)
1. `npm run lint` (`tsc --noEmit`) sem erros.
2. `npm run build` (`vite build`) sem erros.
3. `npm test` cobrindo:
   - Todos os tipos de meta (aumentar/adição, diminuir/redução, indicador de tarefa específico, porcentagem específica X, faixa ideal).
   - Casos extremos: 0 tarefas, tarefa `done` vs `%` manual, meta `0`, redução `start > target`, `currentValue = null`, objetivo com KRs mistos (`metric` + `activities`) e com ações diretas sem KR.
   - Paridade exata entre frontend (`okrCascadeEngine.ts`) e backend (`okrCascadeService.ts` + SQLite real).
   - Propagação em todos os endpoints mutáveis (`/goals`, `/goals/:id/progress`, `/action-plans`, `/entries/batch`, `/indicators/:id`, `/bsc/objectives`).
   - Preservação de registros sem vínculo (`objectiveId: null`, `goalId: null`).

### Verificação Ponta a Ponta (UI → API → Banco → Reload → Re-login)
1. **Auth & Preservação**: setup/login funcional; criação/listagem de empresas e módulos preservados; zero erros em `console.error` / `pageerror` / HTTP 5xx.
2. **Fluxo Sequencial Objetivo → Meta/KR → Tarefa**:
   - Criar Objetivo em `Identidade & Objetivos` / `Mapa BSC`.
   - Criar Meta/KR vinculada diretamente a partir do Objetivo (e testar os 4 modos: adição, redução com `start > target`, indicador de tarefa específico, porcentagem específica X).
   - Criar Tarefa 5W2H vinculada diretamente a partir da Meta/KR (verificando herança automática de `objectiveId`).
   - Criar também Meta e Tarefa **sem vínculo** (compatibilidade opcional).
3. **Propagação Justificada & Persistência**:
   - Concluir / atualizar `%` da tarefa vinculada a meta de tarefa/porcentagem → Meta e Objetivo pai atualizam automaticamente na UI e persistem após `reload` + re-login.
   - Em meta vinculada a indicador numérico com tarefas relacionadas → progresso das tarefas aparece como acompanhamento/contribuição sem sobrescrever `currentValue` do indicador.
4. **Navegação pelo Vínculo Superior**:
   - Clicar no vínculo do item superior em uma Meta (Objetivo pai) ou Tarefa (Meta pai / Objetivo pai) abre painel/modal na própria tela com detalhes do item superior e botão funcional que navega para a aba correspondente.
