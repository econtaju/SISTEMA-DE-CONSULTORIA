## 2026-12-04T11:12:30Z

Sender: `01ceb853-1b19-4467-a48e-af76cb5fdb9c`

Você é o Explorer 3 (Foco F9 — `ParentItemDetailModal.tsx` e contratos M2↔M3) da Iteração 3 do Milestone M2 no Projeto SISTEMA-DE-CONSULTORIA.

Working directory: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA
State folder: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m2_r3_3

LEITURA OBRIGATÓRIA ANTES DE COMEÇAR:
- /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/ORIGINAL_REQUEST.md
- /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/PROJECT.md
- /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_m2/SCOPE.md
- /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/sub_orch_m1_gen2/handoff.md

MISSÃO (somente leitura — NÃO edite código):
Investigue o estado ATUAL no workspace de:
- `src/components/ParentItemDetailModal.tsx`
- (somente leitura para contratos futuros M3) `src/modules/GoalsModule.tsx`, `src/modules/ActionPlansModule.tsx`, `src/App.tsx`

Verifique linha por linha contra os requisitos explícitos de F9 para M2:
1. Suporta exibir **Objetivo Estratégico pai (`objective`)** (nome, perspectiva, prioridade, status, progresso consolidado %, responsável, prazo, descrição/justificativa, lista de Metas/KRs vinculadas e ações diretas) com botão funcional **"Ir para aba de Objetivos"**?
2. Suporta exibir **Meta / KR pai (`goal`)** (nome, tipo da meta em PT-BR, fonte de progresso, Objetivo pai se houver, indicador numérico se houver, valor inicial/atual/alvo, progresso %, status, contribuição das tarefas vinculadas `done/total` e lista das tarefas vinculadas, responsável, prazo) com botão funcional **"Ir para aba de Metas"**?
3. Contratos de props para M3:
   - Verifica se aceita `onNavigateToTab` (exigido no dispatch M2) além de `onNavigateToParentTab` (para compatibilidade com BscModule/OkrCascadeMindMap, ou padronizar suporte a ambos!)?
   - Verifica se aceita tanto `open` quanto `isOpen` (ou qual usa)?
   - Verifica se possui botão explícito para fechar (`Fechar`), acessível por teclado (`Escape`), clique no backdrop, e **`data-testid`s / labels claros em português** (para M3 e E2E)?
4. Há qualquer bug residual no fallback fetch, loading/error states ou compatibilidade com `GoalsModule`/`ActionPlansModule`?

Liste EXATAMENTE quais requisitos já estão prontos e quais deltas pontuais precisam ser ajustados pelo Worker nesta Iteração 3.
Escreva seu relatório em `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m2_r3_3/handoff.md` (e `progress.md` na mesma pasta) e avise via `send_message`.
