# Original User Request

## Initial Request — 2026-12-03T20:39:26Z

Alinhar e tornar funcional a vinculação sequencial em produção entre Objetivos estratégicos (Identidade & Objetivos), Metas/KRs (Metas) e Tarefas (Planos de Ação 5W2H) no sistema de consultoria existente, com opções de metas (aumentar/adição, diminuir/redução, alcançar indicador de tarefa específico e alcançar porcentagem específica), propagação justificada de progresso entre os níveis e abertura do item superior ao clicar no vínculo.

Working directory: /Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA
Integrity mode: development

Referência do repositório (implementação inicial já presente):
- `src/modules/BscModule.tsx`: Identidade & Objetivos (BSC) + Mapa de Cascata OKR (`src/components/OkrCascadeMindMap.tsx`)
- `src/modules/GoalsModule.tsx`: Key Results (Metas)
- `src/modules/ActionPlansModule.tsx`: Planos de Ação 5W2H (Tarefas)
- `src/modules/AppShell.tsx`: Menu lateral com grupo `Cascata OKR & BSC`
- `src/utils/okrCascadeEngine.ts`, `server/okrCascadeService.ts`, `server/okrRoutes.ts`, `server/routes.ts`: cálculo bottom-up e vinculação `objectiveId` -> `goalId` -> `action_plans`.

## Requirements

### R1. Alinhamento operacional sequencial (Objetivo -> Metas/KRs -> Tarefas)
Conectar operacionalmente as três abas na sequência Objetivo -> Metas (KRs) -> Planos de Ação (Tarefas). Manter o vínculo opcional na criação para preservar registros existentes, facilitando a criação já vinculada diretamente a partir do nível superior (por exemplo, criar Meta a partir de um Objetivo e Tarefa a partir de uma Meta). A organização entre manter as três abas alinhadas ou também oferecer uma visão sequencial unificada dentro de Estratégia fica a critério da equipe.

### R2. Opções de metas (KRs) e propagação justificada entre níveis
Disponibilizar nas Metas (KRs) as opções de aumentar (adição), diminuir (redução), alcançar um indicador de tarefa específico e alcançar uma porcentagem específica (objetivo X). Garantir a vinculação entre Tarefa -> Meta -> Objetivo para que o avanço de um nível justifique e atualize o superior: em metas baseadas em tarefas/porcentagem, o avanço das tarefas vinculadas calcula automaticamente a porcentagem da meta; em metas vinculadas a indicador numérico, exibir o avanço/contribuição das tarefas relacionadas sem alterar o valor lançado do indicador; e consolidar o avanço das metas no objetivo pai.

### R3. Acompanhamento e abertura do item superior ao clicar no vínculo
Exibir os vínculos hierárquicos (Objetivo pai, Meta/KR pai e itens vinculados) para acompanhamento contínuo e, ao clicar no campo/vínculo do item superior em uma Meta ou Tarefa, abrir os detalhes do item superior correspondente em um painel/modal na própria tela, com opção de navegar para a aba desse item.

### R4. Preservação dos dados e funcionamento atual em produção
Garantir que todas as alterações preservem os dados existentes no banco, a autenticação/login, os usuários e o funcionamento dos demais módulos da aplicação.

## Acceptance Criteria

### Tipos de meta e cálculo em cascata
- [ ] Criação e edição de Metas (KRs) suportam aumentar (adição), diminuir (redução), alcançar indicador de tarefa específico e alcançar porcentagem específica, persistindo corretamente no backend e após recarregamento da página.
- [ ] Ao concluir ou atualizar o percentual de uma tarefa vinculada a uma meta baseada em tarefas/porcentagem, a porcentagem da meta e do objetivo pai é recalculada e atualizada automaticamente.
- [ ] Em uma meta vinculada a indicador numérico, o avanço das tarefas vinculadas é exibido como contribuição/acompanhamento junto à meta sem sobrescrever o valor numérico lançado para o indicador.

### Criação vinculada e compatibilidade
- [ ] É possível criar uma Meta vinculada a um Objetivo e uma Tarefa vinculada a uma Meta (preservando a cadeia `objectiveId` -> `goalId`), bem como criar ou editar itens sem vínculo sem falhas nem perda de registros existentes.

### Navegação pelo vínculo superior
- [ ] Clicar no vínculo do item superior (Objetivo pai em uma Meta, ou Meta/Objetivo pai em uma Tarefa) abre um painel/modal na mesma tela exibindo os detalhes do item superior e oferecendo um botão funcional para ir para a aba correspondente.

### Verificação técnica e ponta a ponta
- [ ] Testes automatizados cobrindo o motor de cálculo de cascata (incluindo os tipos de meta e propagação) e o build/verificação de tipos do projeto executam sem erros.
- [ ] Verificação ponta a ponta (UI -> API -> banco -> recarregamento) confirma login, preservação de dados existentes e execução completa do fluxo Objetivo -> Meta -> Tarefa sem erros no console.
