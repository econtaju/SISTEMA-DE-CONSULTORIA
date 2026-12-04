## 2026-12-04T01:45:18Z

Você é o Explorer 3 da Iteração 2 do Milestone M2 (Foco: correções em `src/modules/BscModule.tsx` e `src/modules/AppShell.tsx`).

Working directory: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA
State folder: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m2_r2_3

## Leitura Obrigatória
1. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/ORIGINAL_REQUEST.md
2. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/PROJECT.md
3. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_reviewer_m2_r1_1/handoff.md (Findings 3 e 5)
4. /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_reviewer_m2_r1_2/handoff.md (Findings 2 e 4)
5. `src/modules/BscModule.tsx`, `src/components/ui/BrNumericInput.tsx` e `src/modules/AppShell.tsx` (somente leitura!).

## Objetivo (Somente Leitura)
Analise em detalhe e proponha a correção exata para:
1. **R2-F2 (Major) em `src/modules/BscModule.tsx`**: Como impedir submissão silenciosa de valores padrão obsoletos (`initialValue: 0`, `targetPercent: 80`, `targetTaskCount: null`) quando o usuário está editando qualquer `BrNumericInput` dentro de `#quick-kr-form` (`BscModule.tsx:1592-1645`) sem confirmar (`Enter` ou `✓`). Verifique como `BrNumericInput` renderiza o `<input>` aberto no DOM (atributos `inputmode="decimal"`, classes, etc.) para garantir um seletor preciso dentro de `#quick-kr-form` e uma mensagem clara ao usuário (ou também se outros modais de `BscModule.tsx` usam `BrNumericInput` sem proteção).
2. **R1-F3 / R2-F4 (Minor) em `src/modules/BscModule.tsx`**: Em `focusObjectiveInView` (`310-326`), sincronizar `bph_bsc_tab` e despachar `CustomEvent('bph:bsc-tab', { detail: nextTab })` para atualizar o destaque ativo na sidebar do `AppShell`.
3. **R1-F5 (Minor) em `src/modules/AppShell.tsx`**: Adicionar `aria-current={sub.active ? 'page' : undefined}` nos botões filhos de `cascadeLinks` (`373-383`).

Escreva `progress.md` e `handoff.md` em `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA/.agents/teamwork/teamwork_explorer_m2_r2_3/handoff.md` e envie `send_message` para o caller.
