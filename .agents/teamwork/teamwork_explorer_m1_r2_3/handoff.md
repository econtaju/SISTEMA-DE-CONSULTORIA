# Handoff Report — Explorer 3 (Cobertura de Testes de Regressão F6.2B — M1 Iteração 2)

**Tipo:** Hard Handoff  
**Data:** 2026-12-04T00:21:00Z  
**Agente:** `teamwork_explorer_m1_r2_3`  
**Parent:** `2384870c-1b14-4087-bb48-f58dd820b630`

> **Resumo Executivo:** Todos os 96 testes atuais (`npm test`) passam e **nenhum** teste existente em `src/utils/okrCascadeEngine.test.ts` ou `server/okrCascadeService.test.ts` depende do fallback legado `objective.progressPercent` quando um objetivo não tem metas nem ações órfãs. Projetamos cobertura exata de regressão (unitária + integração API/SQLite) para os 4 casos solicitados — incluindo a confirmação de um **segundo bug real** no Caso 4 (`server/routes.ts:5049` gera `audit_logs` espúrio `'MOVE'` em `PUT /action-plans/:id` parcial sem `status` devido ao `.default('todo')` do Zod v4 em `actionSchema.partial()`).

---

## 1. Observation

1. **Leitura integral de `src/utils/okrCascadeEngine.test.ts` (566 linhas, 9 testes)**:
   - Linhas `106-125`: `computeObjectiveProgress aggregates progress bottom-up from KRs` testa `computeObjectiveProgress(obj, [kr1, kr2], actions)` (2 KRs).
   - Linhas `127-144`: `buildOkrCascadeFlowGraph` testa `obj` com 1 KR e 1 atividade.
   - Linhas `490-566`: `computeObjectiveProgress mixes all goal types and updates status for orphanActions` testa `obj` com 4 KRs, `orphanObj` com 1 `orphanAction`, e `atRiskObj` com 2 KRs.
   - **Constatação:** Nenhum dos 9 testes chama `computeObjectiveProgress` com `keyResults.length === 0 && orphanActions.length === 0`.

2. **Leitura integral de `server/okrCascadeService.test.ts` (571 linhas, 5 testes)**:
   - Linhas `1-45`: configura isolamento antes dos imports dinâmicos (`await import('./app.ts')`, `./dal/index.ts`, `./okrCascadeService.ts`):
     ```ts
     const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bph-okr-test-'));
     process.env.NODE_ENV = 'test';
     process.env.BPH_DB_CLIENT = 'sqlite';
     process.env.BPH_DB_PATH = path.join(tmpDir, 'test.sqlite');
     process.env.BPH_BACKUP_DIR = path.join(tmpDir, 'backups');
     ```
   - Linhas `47-82`: `before()` valida `assert.equal(dataAdapter.dialect, 'sqlite')`; `after()` fecha o servidor HTTP, executa `await dataAdapter.close()` e remove `tmpDir` com `fs.rmSync(tmpDir, { recursive: true, force: true })`.
   - Os 5 testes atuais (`F1` linhas `84-118`, `F3` linhas `120-187`, `F4` linhas `189-347`, `F5` linhas `349-443`, `F6` linhas `445-571`) criam seus próprios objetivos/metas/ações isolados. Nenhum teste depende de `progress_percent` legado em objetivo sem KRs/ações (na linha `181-186`, `objD2` é arquivado e `archivedRow` deve permanecer `20` / `'em_risco'` porque `recomputeOkrCascadeForCompany` filtra `archived_at IS NULL`, o que não é afetado).

3. **Consumidores de `computeObjectiveProgress` e `progressPercent` no código-fonte (`grep -rn`)**:
   - `src/utils/okrCascadeEngine.ts:251-299` (`computeObjectiveProgress`):
     - Linhas `272-274`: `else { progressPercent = Math.max(0, Math.min(100, Math.round(Number(objective.progressPercent ?? 0)))); }`
     - Linhas `276-290`: `let status: StrategicObjective['status'] = objective.status;` só é recalculado se `keyResults.length > 0 || orphanActions.length > 0`.
   - `server/okrCascadeService.ts:168-183` (`recomputeOkrCascadeForCompany`):
     - `nextPercent = summary.progressPercent;`
     - `nextStatus = summary.keyResults.length > 0 || summary.orphanActions.length > 0 ? summary.status : obj.status;`
   - `src/modules/BscModule.tsx:329-333`: usa `computeObjectiveProgress(obj, goals, actions).progressPercent` apenas para exibição na UI.
   - `src/components/OkrCascadeMindMap.tsx` via `buildOkrCascadeFlowGraph` (`src/utils/okrCascadeEngine.ts:381`): usa `computeObjectiveProgress(o, goals, actions)`.
   - `server/routes.ts:3703-3742` (`objectiveSchema`): não aceita campo `progressPercent` no payload de criação/edição de objetivo; `strategic_objectives.progress_percent` (`server/db.ts:582`) é exclusivamente derivada do motor de cascata.

4. **Bug adicional confirmado no Caso 4 (`server/routes.ts:4824, 4920, 5049-5057`)**:
   - `actionSchema` (`server/routes.ts:4824`): `status: z.enum(['backlog', 'todo', 'in_progress', 'waiting', 'done']).optional().default('todo')`.
   - `PUT /companies/:companyId/action-plans/:id` (`server/routes.ts:4920`): `const parsed = actionSchema.partial().safeParse(req.body);`.
   - Em Zod v4, `.partial()` preserva `.default('todo')`: quando `req.body` omite `status` (ex.: `{ title: 'Novo título' }`), `d.status` vale `'todo'` (e não `undefined`).
   - Enquanto `nextStatus` (`server/routes.ts:4926-4927`) protege o `UPDATE` usando `hasField('status') && d.status !== undefined ? d.status : String(current.status)` (`'done'`), a verificação do log de auditoria na linha `5049` ainda faz:
     ```ts
     if (d.status && d.status !== current.status) {
       await logAudit(
         req.user!.id,
         companyId,
         'MOVE',
         'action_plan',
         `Ação "${d.title ?? current.title}" movida para ${nextStatus}.`
       );
     }
     ```
   - Como `'todo' && 'todo' !== 'done'` é `true`, **toda edição parcial sem `status` em uma tarefa `'done'` (ou qualquer status != `'todo'`) grava um registro espúrio `'MOVE'` em `audit_logs`** (`Ação "..." movida para done.`).

5. **Isolamento do SQLite e preservação de `./data/` e `./backups/`**:
   - `npm test` executado em `2026-12-03T21:19` passou `96/96` testes (`0` falhas).
   - Os logs de migração de `server/okrCascadeService.test.ts` confirmaram uso exclusivo de `/var/folders/.../T/bph-okr-test-*/backups/...`.
   - `ls -la data backups` após `npm test` confirmou exatamente os mesmos arquivos, tamanhos (`bph.sqlite`: `315392` bytes) e timestamps (`Dec 2 22:07` / `Dec 3 08:53`).
   - Observação em `server/app.ts:1` + `server/env.ts:79-83`: `app.ts` importa `dotenv/config` (que não sobrescreve `process.env` já definido), porém `env.ts:81` usa `values.BPH_DB_CLIENT === 'postgres' || (isVercel && values.DATABASE_URL.length > 0)`. Caso `VERCEL` esteja no ambiente e `DATABASE_URL` no `.env`, `resolvedDbClient` poderia virar `'postgres'`. Limpar `process.env.DATABASE_URL = ''` e `process.env.VERCEL = ''` no topo de `server/okrCascadeService.test.ts` elimina até essa hipótese remota.

---

## 2. Logic Chain

1. **Impacto em testes existentes**: Como nenhum teste existente em `src/utils/okrCascadeEngine.test.ts` ou `server/okrCascadeService.test.ts` testa `computeObjectiveProgress` com `keyResults.length === 0 && orphanActions.length === 0` esperando `objective.progressPercent` legado, alterar `computeObjectiveProgress` para retornar `progressPercent = 0` quando não há KRs nem ações órfãs **não quebra nenhum dos 96 testes atuais** (nem a UI, pois `BscModule` e `OkrCascadeMindMap` já usam `computeObjectiveProgress` para exibir o progresso real calculado dos filhos).
2. **Design de correção consistente para `status` sem quebrar edição manual de objetivos novos**:
   - Em `src/utils/okrCascadeEngine.ts:272-290`:
     - No ramo `else` (`keyResults.length === 0 && orphanActions.length === 0`), definir `progressPercent = 0`.
     - Para `status`, objetivos novos criados manualmente sem KRs podem iniciar em `'em_andamento'` (`objectiveSchema` default em `server/routes.ts:3714`). Porém, se o objetivo estava em `'concluido'` ou `'em_risco'`, **ou** se tinha progresso derivado anterior (`Number(objective.progressPercent ?? 0) > 0`), ao perder sua última meta/ação ele deve voltar para `'nao_iniciado'` (`status !== 'concluido'`).
     - Regra recomendada em `computeObjectiveProgress`:
       ```ts
       } else {
         progressPercent = 0;
         if (
           objective.status === 'concluido' ||
           objective.status === 'em_risco' ||
           Number(objective.progressPercent ?? 0) > 0
         ) {
           status = 'nao_iniciado';
         }
       }
       ```
     - E em `server/okrCascadeService.ts:170-173`, usar diretamente `const nextStatus = summary.status;` (pois `computeObjectiveProgress` já preserva `'em_andamento'`/`'nao_iniciado'` quando `row.progress_percent === 0` e zera para `'nao_iniciado'` quando havia progresso/conclusão anterior).
3. **Design da correção para o Caso 4 (`audit_logs` `'MOVE'`)**:
   - Em `server/routes.ts:5049`, substituir `if (d.status && d.status !== current.status)` por `if (hasField('status') && d.status !== undefined && nextStatus !== String(current.status))`.
   - Isso impede que o `.default('todo')` do Zod gere `'MOVE'` falso em atualizações parciais sem `status`, mantendo o registro legítimo quando `status` é explicitamente alterado.
4. **Cobertura exata de testes de regressão proposta**:
   - **Unitário (`src/utils/okrCascadeEngine.test.ts`)**:
     1. Novo `test('computeObjectiveProgress resets progressPercent to 0 and clears concluido/em_risco when no KRs or orphan actions remain (F6.2B)', ...)`:
        - Passar `makeObjective({ id: 1, progressPercent: 100, status: 'concluido' })` com `goals = []` (ou apenas meta de `objectiveId: 2`) e `actions = []` → verificar `progressPercent === 0`, `status === 'nao_iniciado'`.
        - Passar `makeObjective({ id: 2, progressPercent: 45, status: 'em_andamento' })` sem KRs/ações → verificar `progressPercent === 0`, `status === 'nao_iniciado'`.
        - Passar `makeObjective({ id: 3, progressPercent: 0, status: 'em_andamento' })` (objetivo recém-criado sem KRs/ações) → verificar `progressPercent === 0`, `status === 'em_andamento'`.
        - Verificar `buildOkrCascadeFlowGraph` com objetivo sem KRs e `progressPercent: 100` legado → nó `obj-1` exibe `data.progressPercent === 0`.
   - **Integração API+DB (`server/okrCascadeService.test.ts`)**:
     - Adicionar um novo bloco `test('F6.2B: removing/moving/unlinking last goal or orphan action resets objective to 0%, and partial action update without status does not log spurious MOVE', async () => { ... })` contendo os 4 casos:
       - **Caso 1 (`PUT /goals/:id` movendo única meta `100%` de `obj1` para `obj2`)**:
         - Criar `obj1` e `obj2` via `POST /bsc/objectives`.
         - Criar `g1` vinculada a `obj1` (`goalType: 'increase'`, `initialValue: 0`, `currentValue: 100`, `targetValue: 100`) e opcionalmente `a1` vinculada a `g1` (`status: 'done'`) para também confirmar propagação de `action_plans.objective_id`.
         - Confirmar via `GET /bsc` que antes do move `obj1.progressPercent === 100` e `obj1.status === 'concluido'`, e `obj2.progressPercent === 0`.
         - `PUT /goals/${g1.id}` com `{ objectiveId: obj2.id }`.
         - Verificar `GET /bsc`: `obj1.progressPercent === 0`, `obj1.status !== 'concluido'` (`'nao_iniciado'`), `obj2.progressPercent === 100`, `obj2.status === 'concluido'`.
       - **Caso 2A (`PUT /goals/:id` desvinculando `{ objectiveId: null }` a última meta)**:
         - Criar `objUnlink` + única meta `gUnlink` (`initialValue: 0, currentValue: 100, targetValue: 100`).
         - Confirmar `objUnlink.progressPercent === 100` e `status === 'concluido'`.
         - `PUT /goals/${gUnlink.id}` com `{ objectiveId: null }`.
         - Verificar `GET /bsc`: `objUnlink.progressPercent === 0` e `objUnlink.status !== 'concluido'`.
       - **Caso 2B (`DELETE /goals/:id` arquivando a última meta)**:
         - Criar `objDelGoal` + única meta `gDel` (`initialValue: 0, currentValue: 100, targetValue: 100`).
         - Confirmar `objDelGoal.progressPercent === 100` e `status === 'concluido'`.
         - `DELETE /goals/${gDel.id}` (status `200`).
         - Verificar `GET /bsc`: `objDelGoal.progressPercent === 0` e `objDelGoal.status !== 'concluido'`.
       - **Caso 3A (`PUT /action-plans/:id` desvinculando `{ objectiveId: null }` a única ação órfã)**:
         - Criar `objOrphanPut` + única ação órfã `actOrphan1` (`objectiveId: objOrphanPut.id, goalId: null, status: 'done'`).
         - Confirmar `objOrphanPut.progressPercent === 100` e `status === 'concluido'`.
         - `PUT /action-plans/${actOrphan1.id}` com `{ objectiveId: null }`.
         - Verificar `GET /bsc`: `objOrphanPut.progressPercent === 0` e `objOrphanPut.status !== 'concluido'`.
       - **Caso 3B (`DELETE /action-plans/:id` arquivando a única ação órfã)**:
         - Criar `objOrphanDel` + única ação órfã `actOrphan2` (`objectiveId: objOrphanDel.id, goalId: null, status: 'done'`).
         - Confirmar `objOrphanDel.progressPercent === 100` e `status === 'concluido'`.
         - `DELETE /action-plans/${actOrphan2.id}` (status `200`).
         - Verificar `GET /bsc`: `objOrphanDel.progressPercent === 0` e `objOrphanDel.status !== 'concluido'`.
       - **Caso 4 (`PUT /action-plans/:id` parcial sem `status` em tarefa `'done'` não gera `audit_logs` espúrio `'MOVE'`)**:
         - Criar `actDone` com `{ title: 'Tarefa Done Auditoria', status: 'done' }` via `POST /action-plans`.
         - Consultar contagem de `audit_logs` para `company_id = ? AND entity = 'action_plan' AND action = 'MOVE'` via `dataAdapter.queryOne<{ c: number }>`.
         - Executar `PUT /action-plans/${actDone.id}` com `{ title: 'Tarefa Done Renomeada' }` (sem `status`).
         - Verificar `status === 200`, `json.status === 'done'`, `json.completionPercent === 100`.
         - Reconsultar contagem de `audit_logs` para `action = 'MOVE'`: deve permanecer igual (`afterCount === beforeCount`).
         - Em seguida, executar `PUT /action-plans/${actDone.id}` com `{ status: 'in_progress' }` e confirmar que aí sim a contagem aumenta em `+1` (`afterExplicitMoveCount === beforeCount + 1`).

---

## 3. Caveats

- **Soft-delete de meta com tarefas filhas (`DELETE /goals/:id`)**: em `server/routes.ts:4686-4698`, `DELETE /goals/:id` arquiva apenas a linha em `goals` (`archived_at = datetime('now')`), sem limpar `action_plans.goal_id` ou `action_plans.objective_id`. Portanto, se uma meta arquivada possuía tarefas filhas não-arquivadas com `objective_id = obj.id`, essas tarefas passarão a ser tratadas como `orphanActions` do objetivo (`okrCascadeEngine.ts:258-260`). No Caso 2B, a meta `gDel` deve ser criada sem ações filhas para testar especificamente a remoção da última meta do objetivo.
- **Investigações realizadas em modo estritamente read-only**: nenhum arquivo de código ou teste foi editado por este agente.
- **Não foi testado contra PostgreSQL em produção** (fora do escopo; o isolamento SQLite em `os.tmpdir()` foi validado).

---

## 4. Conclusion

1. **Cobertura sem regressões**: Todos os 96 testes atuais permanecem compatíveis com a correção F6.2B; nenhum teste existente depende de `objective.progressPercent` legado quando não há KRs nem ações órfãs.
2. **Arquivos-alvo para o implementador de M1 (Iteração 2)**:
   - Correções de código:
     - `src/utils/okrCascadeEngine.ts` (`computeObjectiveProgress`, linhas `272-290`)
     - `server/okrCascadeService.ts` (`recomputeOkrCascadeForCompany`, linhas `170-173`)
     - `server/routes.ts` (`PUT /action-plans/:id`, linha `5049`: `if (hasField('status') && d.status !== undefined && nextStatus !== String(current.status))`)
   - Novos testes de regressão:
     - `src/utils/okrCascadeEngine.test.ts` (novo `test(...)` após a linha `566` cobrindo `computeObjectiveProgress` e `buildOkrCascadeFlowGraph` sem KRs/ações)
     - `server/okrCascadeService.test.ts` (blindar `process.env.DATABASE_URL = ''` e `process.env.VERCEL = ''` no topo próximo à linha `18`, e adicionar novo `test('F6.2B: ...')` após a linha `571` cobrindo Casos 1, 2A, 2B, 3A, 3B e 4)
3. **Isolamento garantido**: `server/okrCascadeService.test.ts` continua rodando integralmente em SQLite temporário em `os.tmpdir()` com cleanup no `after()`, preservando `./data/bph.sqlite`, `./backups/` e o Postgres.

---

## 5. Verification Method

Após aplicar as correções e os novos testes em `src/utils/okrCascadeEngine.ts`, `server/okrCascadeService.ts`, `server/routes.ts`, `src/utils/okrCascadeEngine.test.ts` e `server/okrCascadeService.test.ts`:

1. Executar os checks do projeto:
   - `npm run lint` (`tsc --noEmit`) → esperado exit code `0`.
   - `npm run build` (`vite build`) → esperado exit code `0`.
   - `npm test` → esperado todos os testes passando (incluindo os novos casos em `okrCascadeEngine.test.ts` e o novo bloco `F6.2B` em `okrCascadeService.test.ts`).
2. Verificar isolamento de dados locais:
   - `ls -la data backups` antes e depois de `npm test` → mesmos arquivos, tamanhos e timestamps (`data/bph.sqlite` e `backups/` inalterados).
3. Condição de invalidação: caso `computeObjectiveProgress` mantenha o `else` retornando `objective.progressPercent` ou `server/routes.ts:5049` continue checando `d.status !== current.status` sem `hasField('status')`, os testes `F6.2B` (Casos 1–4) falharão imediatamente.
