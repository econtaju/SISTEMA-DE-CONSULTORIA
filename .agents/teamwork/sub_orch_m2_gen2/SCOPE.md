# Scope: M2 — Navegação Sequencial, Modal Superior & Módulo de Objetivos

## Architecture
M2 implementa a camada de navegação sequencial, o componente compartilhado de inspeção do item superior e a evolução do módulo de Objetivos (`BscModule.tsx` + `OkrCascadeMindMap.tsx`), consumindo os tipos e motor já entregues por M1 (`src/types.ts`, `src/utils/okrCascadeEngine.ts`) e preparando contratos limpos e retrocompatíveis para M3 (`src/App.tsx`, `GoalsModule.tsx`, `ActionPlansModule.tsx`).

## Feature Inventory
| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| F7 | Alinhamento operacional sequencial na navegação (`AppShell`, `navigation`) | Fluxo sequencial `Objetivos → Metas (KRs) → Planos de Ação (5W2H)` consistente independente de `usarBsc`, sem duplicidade de `Identidade & Objetivos`, exportando tipos/helpers de `NavigationIntent` e mantendo `navigation.test.ts` verde. | M2 | PROJECT.md |
| F8 | Criação vinculada a partir de Objetivos e melhoria do Mapa BSC/OKR | Em `BscModule.tsx`: modal de criação de Meta/KR vinculada suportando os 4 tipos de meta com `BrNumericInput` + `onDataChanged?.()`; criação/navegação para Tarefa 5W2H vinculada; exibição de objetivos sem perspectiva na aba `map`; suporte a `focusObjectiveId`; acesso consistente à subaba `Mapa de Cascata OKR`. Em `OkrCascadeMindMap.tsx`: exibir metas órfãs e `orphanActions`, tornar nós clicáveis para detalhes/navegação. | M2 | PROJECT.md |
| F9 | Componente compartilhado de detalhes do item superior (`ParentItemDetailModal`) | Modal reutilizável para `type: 'objective' | 'goal'` exibindo detalhes completos + filhos vinculados, com botão funcional para navegar à aba correspondente, `Esc`/backdrop/botão fechar e design consistente. | M2 | PROJECT.md |

## Milestones
| # | Name | Scope | Dependencies | Status |
|---|------|-------|--------------|--------|
| M2 | Navegação Sequencial, Modal Superior & Módulo de Objetivos | F7, F8, F9 (`src/utils/navigation.ts`, `src/utils/navigation.test.ts`, `src/modules/AppShell.tsx`, `src/components/ParentItemDetailModal.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`) | M1 (DONE) | IN_PROGRESS (Iteração 3) |

## Interface Contracts
- `NavigationIntent` (`src/utils/navigation.ts`):
  - `targetModule: NavModule` (`'bsc' | 'strategy' | 'goals' | 'actions' | ...`)
  - `focusObjectiveId?: number`
  - `focusGoalId?: number`
  - `createForObjectiveId?: number`
  - `focusActionId?: number`
  - `createForGoalId?: number`
  - `subTab?: string`
  - Helpers para construir/resolver módulo alvo de Objetivos (`resolveObjectivesModule(usarBsc)`) e intenções sem quebrar assinaturas existentes de `navigation.ts`.
- `AppShell.tsx`:
  - Todas as novas props opcionais, mantendo chamada atual de `src/App.tsx` intacta.
- `BscModule.tsx`:
  - Props opcionais (retrocompatíveis com `src/App.tsx`): `focusObjectiveId?: number | null`, `onFocusObjectiveHandled?: () => void`, `onConsumeFocusObjective?: () => void`, `onDataChanged?: () => void`, `onNavigateToGoals?: (opts?: { objectiveId?: number; createForObjectiveId?: number }) => void`, `onNavigateToActions?: (opts?: { objectiveId?: number; goalId?: number; createForObjectiveId?: number; createForGoalId?: number }) => void`, `onNavigateWithIntent?: (intent: NavigationIntent) => void`, `onNavigateModule?: (mod: 'bsc' | 'goals' | 'actions') => void`, `initialSubTab?: 'planning' | 'map' | 'cascade' | null`, `onConsumeInitialSubTab?: () => void`.
- `ParentItemDetailModal.tsx`:
  - Props reutilizáveis por `BscModule`, `OkrCascadeMindMap`, `GoalsModule` (M3) e `ActionPlansModule` (M3): `open`/`isOpen` / `item` (`{ type: 'objective' | 'goal'; id: number; ... }`), `objectives?`, `goals?`, `actions?`, `responsibles?`, `indicators?`, `companyId?`, `usarBsc?`, `onClose`, `onNavigateToTab?: (targetModule: NavModule, itemId: number) => void` e alias retrocompatível `onNavigateToParentTab?: (targetModule: NavModule, itemId: number) => void`, além de `data-testid`s e labels claros em português.
