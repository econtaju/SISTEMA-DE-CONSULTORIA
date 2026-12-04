Verdict: REQUEST_CHANGES

# Relatório de Revisão e Desafio Adversarial — Reviewer 1 (`teamwork_reviewer_e2e_r2_1`)

- **Handoff Type**: Hard
- **Data (UTC)**: 2026-12-04T01:56:22Z
- **Escopo**: Suíte E2E remediada na Iteração 2 — Cobertura de Requisitos (`F1`–`F14`, `ORIGINAL_REQUEST.md` AC1–AC7), Tiers 1 & 2 (`tests/e2e/tier1-feature-coverage.test.ts`, `tests/e2e/tier2-boundary-corner.test.ts`), `tests/e2e/helpers/api.ts` e `TEST_INFRA.md`.

---

## 1. Observation

1. **Integridade do Banco `./data/bph.sqlite` e Limpeza Pós-Execução**:
   - SHA-256 antes dos testes: `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`
   - SHA-256 após os testes: `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2` (idêntico)
   - `lsof -i :3199` → `PORT_3199_FREE`
   - `ls -la /tmp/bph_e2e_*.sqlite*` → `TMP_SQLITE_CLEAN`
   - `git status --short tests/e2e TEST_INFRA.md TEST_READY.md data/bph.sqlite`: apenas `?? TEST_INFRA.md` e `?? tests/e2e/` (`TEST_READY.md` não publicado, `./data/bph.sqlite` intacto).

2. **Checagens Estáticas e TypeScript**:
   - `./node_modules/.bin/tsc --noEmit` → **`TSC_EXIT=0`** (0 erros em todo o repositório, incluindo `tests/e2e/**`).
   - Verificação opaque-box (`grep -rnE "from ['\"](\.\./|\.\./\.\./)*(src|server)/|better-sqlite3|sqlite3|bph\.sqlite" tests/e2e/`) → **`NO_INTERNAL_IMPORTS`**.
   - Verificação de pipe em seletores CSS (`grep -nE "locator\([^)]*['\"][^'\"]*\|[^'\"]*['\"]" tests/e2e/*.ts`) → **`NO_PIPE_IN_CSS_LOCATOR`**.
   - Contagem exata de `test(...)` (`grep -cE "^\s*test\(" tests/e2e/tier*.ts`):
     - `tests/e2e/tier1-feature-coverage.test.ts`: **33**
     - `tests/e2e/tier2-boundary-corner.test.ts`: **32**
     - `tests/e2e/tier3-pairwise-combinations.test.ts`: **10**
     - `tests/e2e/tier4-real-world-scenarios.test.ts`: **6**
     - Total: **81** testes (conforme `TEST_INFRA.md`).

3. **Execuções Ao Vivo Direcionadas (`E2E_SERVER_MODE=dev`)**:
   - Comando 1 (`baseline` + testes remediados que já possuem UI/API implementadas):
     ```sh
     E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T[12]-A1-0[1-5]:|T1-A2-01:|T1-A2-02:|T1-A2-03:|T1-A2-06:|T1-A4-05:|T1-A4-06:|T2-A2-05:|T2-A4-05:" tests/e2e/tier1-feature-coverage.test.ts tests/e2e/tier2-boundary-corner.test.ts
     ```
     Resultado: **18 / 18 PASS** (`exit 0`, `17759ms`):
     - Tier 1 (11/11): `T1-A1-01..05`, `T1-A2-01`, `T1-A2-02`, `T1-A2-03`, `T1-A2-06`, `T1-A4-05`, `T1-A4-06`.
     - Tier 2 (7/7): `T2-A1-01..05`, `T2-A2-05`, `T2-A4-05`.
   - Comando 2 (verificação dos 2 defeitos reais de backend capturados pelo Tier 2):
     ```sh
     E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T2-A2-04:|T2-A3-06:" tests/e2e/tier2-boundary-corner.test.ts
     ```
     Resultado: **0 / 2 PASS** (`exit 1`, conforme esperado para bugs reais de backend para M4):
     - `T2-A2-04` (`tier2-boundary-corner.test.ts:386`): `POST /api/companies/1/goals` com `objectiveId: 999999` retornou **`HTTP 500 {"error":"FOREIGN KEY constraint failed"}`**.
     - `T2-A3-06` (`tier2-boundary-corner.test.ts:716`): `POST /api/companies/1/goals` com `goalType: 'target_percent', targetPercent: 0` retornou **`201`** em vez de **`400`**.

4. **Inspeção Direta de Código (Remediações R1 + Confronto com M2 Integrado)**:
   - **Remediações da Iteração 1 verificadas**:
     - `T1-A1-03` (`tier1-feature-coverage.test.ts:178-195`) e `T1-A2-01` (`lines 309-400`): verificam ordem sequencial exata no DOM (`idxObj < idxGoals < idxActions < idxCascadeMap`), unicidade (`identityCount === 1`) e distinção `usarBsc=true` vs `usarBsc=false` alinhadas a `src/utils/navigation.ts:49-79` e `src/modules/AppShell.tsx:362`.
     - `T1-A2-02` (`lines 402-478`): removido `\+\s*`, escopado em `'Expandir Receita Recorrente'`, combobox rotulado (`Tipo de meta|Cálculo de progresso|Fonte de cálculo`), valida `goalType === 'target_percent'`, `progressSource === 'activities'` e renderização em Objetivos + `/metas`.
     - `T1-A2-03` (`lines 480-530`): removido `\+\s*`, escopado em `'KR Funil Vendas'`, valida vínculo `goalId`/`objectiveId` e reflexão em `krCard` e `/planos-de-acao`.
     - `T1-A2-06` (`lines 641-701`): valida `'Acao Mapa Ligada'` e `'KR Orfao Mapa'` visíveis no Mapa de Cascata OKR.
     - `T1-A3-02..05` (`lines 768-1149`): criação via UI em `/metas` para `decrease`, `task_indicator` (`targetActionId` e `targetTaskCount`) e `target_percent`; edição via UI em `T1-A3-02`, `T1-A3-03` e `T1-A3-05` + recarregamento (`reloadAndReenterMetas`) + remoção da máscara `?? found.currentValue` em `T1-A3-03:930`.
     - `T1-A4-05` (`lines 1351-1398`): removida a chamada mascaradora `api.updateGoal`; valida `PUT /indicators/:id` sincronizando `krAfter.targetValue === 160` e `O1.progressPercent === 50`.
     - `T1-A4-06` (`lines 1400-1487`): usa entrada prévia `60` (`2026-06`) + `startDate: '2026-01-01'` em `obj1` (`progressPercent === 60`, `em_andamento`) e `obj2` concluído (`100%`, `concluido`) antes do `DELETE /bsc/objectives/:id`.
     - `T2-A2-04` (`tier2-boundary-corner.test.ts:386-412`), `T2-A2-05` (`line 474` `objectiveId === null`), `T2-A3-06` (`line 716` `400` estrito), `T2-A4-05` (`lines 922-952` `kr2` `50 -> 100 -> 0`), `T2-A6-01` (`lines 1185-1220` 0 Goals via `orphanAction` em `/planos-de-acao` + estado vazio no modal).
   - **Novo defeito encontrado em `T1-A6-05`, `T2-A6-03`, `T3-04` e `helpers/browser.ts` contra `ParentItemDetailModal.tsx` (M2 já integrado)**:
     - `src/components/ParentItemDetailModal.tsx:1002`:
       `<button ref={closeBtnRef} type="button" onClick={onClose} aria-label="Fechar detalhes" ...>`
     - `src/components/ParentItemDetailModal.tsx:1630-1636`:
       `<button type="button" onClick={onClose} ...>Fechar</button>`
     - `src/components/ParentItemDetailModal.tsx` **NÃO** utiliza `Modal.tsx` (`aria-label="Fechar janela"`).
     - Entretanto, os seguintes testes de fechamento do `ParentItemDetailModal` ainda buscam exclusivamente `button[aria-label="Fechar janela"]`:
       - `tests/e2e/tier1-feature-coverage.test.ts:1886` (`T1-A6-05`): `await modal.locator('button[aria-label="Fechar janela"]').click();`
       - `tests/e2e/tier2-boundary-corner.test.ts:1290` (`T2-A6-03`): `await modal.locator('button[aria-label="Fechar janela"]').click();`
       - `tests/e2e/tier3-pairwise-combinations.test.ts:324` (`T3-04`): `await modal.locator('button[aria-label="Fechar janela"]').click();`
       - `tests/e2e/helpers/browser.ts:553` (`closeModalIfOpen`): `page.locator('[role="dialog"] button[aria-label="Fechar janela"]').last()`

---

## 2. Logic Chain

1. Todas as pendências da Iteração 1 (Findings 1–6 do Reviewer 1 e Challenges 1–5 do Challenger 1) foram corrigidas com fidelidade aos contratos de `PROJECT.md` e `ORIGINAL_REQUEST.md`, comprovado tanto pela leitura estática quanto pelos **18/18** testes passando ao vivo.
2. Os testes que ainda falham na suíte completa dividem-se em duas categorias esperadas:
   - Pendência de M3 (`GoalsModule.tsx` / `ActionPlansModule.tsx`, confirmados ainda sem F10/F11 no código-fonte);
   - Dois defeitos reais de validação no backend (`T2-A2-04` retornando `500` em FK `999999`; `T2-A3-06` retornando `201` em `targetPercent: 0`), corretamente expostos pelos testes para correção em M4.
3. **Porém**, o componente `ParentItemDetailModal.tsx` (M2) **já está implementado e integrado** no repositório, e o contrato real do seu botão de fechar no cabeçalho é `aria-label="Fechar detalhes"` (linha 1002) ou o botão de rodapé `"Fechar"` (linha 1635).
4. Como `T1-A6-05:1886`, `T2-A6-03:1290` (e `T3-04:324`) clicam especificamente em `modal.locator('button[aria-label="Fechar janela"]')`, esses testes **falharão por timeout de forma determinística** mesmo quando M3 estiver 100% conforme — tratando-se de um falso negativo de seletor do lado do teste, idêntico em natureza ao bug anterior do `Fechar painel da meta` (já corrigido em `tier4-real-world-scenarios.test.ts:444, 483`).

---

## 3. Review Findings & Adversarial Challenges

### [Major] Finding 1 — Seletor inexistente `button[aria-label="Fechar janela"]` ao fechar `ParentItemDetailModal`
- **O quê**: `T1-A6-05` e `T2-A6-03` (além de `T3-04` e `closeModalIfOpen`) tentam fechar `ParentItemDetailModal` clicando em `button[aria-label="Fechar janela"]`.
- **Onde**:
  - `tests/e2e/tier1-feature-coverage.test.ts:1886` (`T1-A6-05`)
  - `tests/e2e/tier2-boundary-corner.test.ts:1290` (`T2-A6-03`)
  - `tests/e2e/tier3-pairwise-combinations.test.ts:324` (`T3-04` — fora de Tiers 1–2, registrado para correção conjunta)
  - `tests/e2e/helpers/browser.ts:553` (`closeModalIfOpen`)
- **Por quê**: `src/components/ParentItemDetailModal.tsx:1002` define `aria-label="Fechar detalhes"` (e botão de rodapé `"Fechar"` na linha 1635). Quando M3 integrar `ParentItemDetailModal` em `GoalsModule` e `ActionPlansModule`, esses testes vão expirar por timeout tentando localizar `button[aria-label="Fechar janela"]`.
- **Sugestão**: Alterar para `await modal.locator('button[aria-label="Fechar detalhes"], button[aria-label="Fechar janela"]').first().click()` (ou `modal.getByRole('button', { name: /Fechar detalhes|Fechar janela|^Fechar$/i }).first().click()`), e incluir `button[aria-label="Fechar detalhes"]` em `closeModalIfOpen` (`helpers/browser.ts:553`).

### [Minor] Finding 2 — Resiliência de regex de rótulo em `T1-A3-02` e `T1-A3-03` para M3
- **O quê**:
  - `T1-A3-02` (`tier1-feature-coverage.test.ts:793, 819`) usa `/Valor desejado/i`, enquanto `BscModule.tsx:1630` (M2) adota `'Valor alvo reduzido *'` / `'Valor alvo desejado *'`.
  - `T1-A3-03` (`tier1-feature-coverage.test.ts:905`) usa `/Tarefa alvo|Tarefa específica|Indicador de tarefa|Atividade alvo/i` (sem hífen opcional), enquanto `ParentItemDetailModal.tsx:1480` usa `'Tarefa-alvo'` com hífen.
- **Onde**: `tests/e2e/tier1-feature-coverage.test.ts:793, 819, 905`.
- **Sugestão**: Ampliar para `/Valor desejado|Valor alvo/i` e `/Tarefa-?alvo|Tarefa específica|Indicador de tarefa|Atividade alvo/i` ao aplicar o ajuste do Finding 1.

### Resumo dos Pontos Fortes Verificados
- Remediações da Iteração 1 em `T1-A1-03`, `T1-A2-01..03`, `T1-A2-06`, `T1-A3-02..05`, `T1-A4-05..06`, `T2-A2-04..05`, `T2-A3-06`, `T2-A4-05`, `T2-A6-01` são genuínas, precisas e livres de máscaras.
- `TEST_INFRA.md` e `tests/e2e/helpers/api.ts` estão alinhados aos contratos de `PROJECT.md` (`GoalType`, `targetPercent`, `targetTaskCount`, `targetActionId`, `linkedActionsSummary`).
- Isolamento total em `/tmp` e `./data/bph.sqlite` preservado bit a bit.

---

## 4. Caveats

- `E2E_SERVER_MODE=production` (`npm run build` + `dist/`) não foi executado neste turno (gate reservado ao M4 após conclusão de M3).
- A execução completa de `tier3-pairwise-combinations.test.ts` e `tier4-real-world-scenarios.test.ts` não faz parte do escopo principal do Reviewer 1 (coberta pelo Reviewer/Challenger 2); o defeito na linha 324 de `tier3` foi identificado via `grep` cruzado por compartilhar o mesmo seletor `Fechar janela`.

---

## 5. Conclusion

**Verdict: REQUEST_CHANGES**

Embora todas as pendências da Iteração 1 tenham sido devidamente resolvidas e os 18 testes direcionados executados tenham passado `18/18` sem erros, a inspeção cruzada contra `src/components/ParentItemDetailModal.tsx` (M2 já integrado) detectou um defeito bloqueante de seletor em `T1-A6-05` (`tier1-feature-coverage.test.ts:1886`), `T2-A6-03` (`tier2-boundary-corner.test.ts:1290`), `T3-04` (`tier3-pairwise-combinations.test.ts:324`) e `closeModalIfOpen` (`helpers/browser.ts:553`), que buscam `button[aria-label="Fechar janela"]` em vez de `button[aria-label="Fechar detalhes"]`. Esse seletor precisa ser corrigido antes de aprovar a suíte para o gate de M4.

---

## 6. Verification Method

Após o Test Writer corrigir o seletor de fechamento do `ParentItemDetailModal` (e opcionalmente o Finding 2):
1. `grep -rnE "Fechar janela" tests/e2e/` — confirmar que todo uso em `ParentItemDetailModal` inclui `Fechar detalhes`.
2. `./node_modules/.bin/tsc --noEmit` — saída `0`.
3. `E2E_SERVER_MODE=dev ./node_modules/.bin/tsx --test --test-name-pattern="T[12]-A1-0[1-5]:|T1-A2-0[1236]:|T1-A4-0[56]:|T2-A2-05:|T2-A4-05:" tests/e2e/tier1-feature-coverage.test.ts tests/e2e/tier2-boundary-corner.test.ts` — `18/18` PASS.
4. Verificar `lsof -i :3199` livre, `/tmp/bph_e2e_*.sqlite*` limpo e `shasum -a 256 ./data/bph.sqlite` igual a `03dfea8ea051dfcb65d53dd53500017e0af99922a2bdf5032fcbbafd32a66df2`.

**Condição de invalidação**: Qualquer modificação em `tests/e2e/**` ou `src/components/ParentItemDetailModal.tsx` requer reexecução dos passos 1–4.
