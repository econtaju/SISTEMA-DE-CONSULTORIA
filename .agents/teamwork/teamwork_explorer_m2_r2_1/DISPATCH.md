## 2026-12-04T01:45:16Z

Você é o Explorer 1 da Iteração 2 do Milestone M2 (Foco: correção de `src/components/ParentItemDetailModal.tsx`).

Working directory: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA
State folder: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m2_r2_1

## Leitura Obrigatória
1. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/ORIGINAL_REQUEST.md
2. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/PROJECT.md
3. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_reviewer_m2_r1_1/handoff.md (Findings 1 e 2)
4. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_reviewer_m2_r1_2/handoff.md (Finding 3)
5. `src/components/ParentItemDetailModal.tsx` (somente leitura!)

## Objetivo (Somente Leitura)
Analise em detalhe `src/components/ParentItemDetailModal.tsx` (especialmente linhas 240–420) e desenhe a correção exata e à prova de falhas para:
1. **R1-F1 (Crítico)**: Loop infinito de `apiFetch` quando `objectives`, `goals`, `actions`, `responsibles` ou `indicators` são `undefined` ou parciais. Verifique todos os 5 arrays (`needBsc`, `needGoals`, `needActions`, `needResponsibles`, `needIndicators`), inclusive quando `item` muda (`historyStack`, `onInspectItem`), quando `open` muda de `false -> true`, e quando ocorre erro de fetch (`fetchError`) para garantir ZERO loops e exatamente 1 tentativa por abertura/item (ou retry explícito pelo usuário).
2. **R1-F2 / R2-F3 (Crítico)**: Descarte silencioso de `fetchedObjectives` / `fetchedGoals` (e verifique também `actions`/`responsibles`/`indicators`) quando o consumidor passa um array parcial (ex.: filtrado) sem `activeItem.id`. Descreva a estratégia exata de resolução/merge (ex.: `fetchedObjectives ?? objectives ?? []` ou merge por `id` mantendo ordem/novidade).
3. Verifique se há qualquer outro edge case em `ParentItemDetailModal.tsx` (ex.: `historyStack` ao fechar e reabrir o modal, foco, escape).

Escreva `progress.md` e `handoff.md` em `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m2_r2_1/handoff.md` e envie `send_message` para o caller.
