# Handoff Report — Explorer 2 (`teamwork_explorer_e2e_r1_2`)

**Resumo Executivo**: Mapeamento completo dos pontos de entrada opacos (UI, labels/roles/seletores, widgets customizados, comportamento de token em memória após reload e contratos HTTP/status codes) para a suíte E2E (Tiers 1–4), distinguindo o estado atual do repositório dos contratos-alvo de M1–M3 descritos em `PROJECT.md` e `ORIGINAL_REQUEST.md`.

---

## 1. Observation

### 1.1 Autenticação, Setup Inicial e Comportamento Pós-Reload
- **Token em memória (`src/services/api.ts:6-10, 48-58`)**: `memoryToken` é armazenado exclusivamente em variável JS em memória (`never in localStorage or sessionStorage`). Ao recarregar a página (`page.reload()`), `memoryToken` torna-se `null`, `MainApp` (`src/App.tsx:82, 304-311`) inicia com `user = null` e renderiza `<AuthScreen />`.
- **Detecção de modo inicial (`src/modules/AuthScreen.tsx:48-67`)**: No mount, executa `GET /api/auth/status`:
  - `initialized: false` → `mode = 'setup'` (primeiro acesso em banco vazio).
  - `initialized: true` → `mode = 'login'` (após setup ou após `page.reload()`).
- **UI Setup (`src/modules/AuthScreen.tsx:336-489`)**:
  - Heading: `Primeiro acesso do consultor`
  - Inputs por `id` e `<label>`:
    - `#setup-name` (`Nome completo`, placeholder `Ex.: Leonardo Arantes`)
    - `#setup-title` (`Cargo / Especialidade`, default `'Consultor Empresarial Sênior'`)
    - `#setup-email` (`E-mail corporativo`, placeholder `consultor@empresa.com.br`)
    - `#setup-password` (`Senha administrativa (mín. 6 caracteres)`, minLength=6)
    - `#setup-recovery` (`Palavra ou frase de recuperação de senha`, minLength=4)
  - Botão submit: `Criar acesso administrativo` (desabilitado / texto `Configurando ambiente...` durante envio).
  - API: `POST /api/auth/setup` → `201 Created` `{ token, user }`.
- **UI Login (`src/modules/AuthScreen.tsx:491-607`)**:
  - Heading: `Acessar plataforma`
  - Inputs por `id` e `<label>`:
    - `#login-email` (`E-mail`, placeholder `consultor@empresa.com.br`)
    - `#login-password` (`Senha`, placeholder `••••••••`)
  - Botão submit: `Entrar no painel` (texto `Autenticando...` durante envio).
  - Link/botão: `Solicitar acesso` (`data-testid="open-request-access-btn"`), `Recuperar senha`.
  - API: `POST /api/auth/login` → `200 OK` `{ token, user }`.
- **UI Portal Login (`src/modules/AuthScreen.tsx:156-257`)**:
  - Ativado quando pathname é `/portal` ou `/portal/*` (`src/App.tsx:87-89`): container `data-testid="portal-login-screen"`, heading `Portal do Cliente`.
  - Inputs: `#portal-login-email` (`E-mail`), `#portal-login-password` (`Senha`), botão `Acessar meu painel`.
- **Logout (`src/modules/AppShell.tsx:913-963`, `src/App.tsx:244-257`)**:
  - Botão no header: `aria-label="Menu do usuário"` → abre menu com item `Encerrar sessão` → chama `POST /api/auth/logout`, limpa token e redireciona para `/` (ou `/portal` se `CLIENT`).

### 1.2 Criação e Seleção de Empresas (`CompaniesModule.tsx` & `AppShell.tsx`)
- **Navegação para Empresas (`src/utils/navigation.ts:44`, `src/modules/AppShell.tsx:388-404`)**:
  - Link na sidebar: botão `Empresas` (rota `/empresas`).
  - Se não houver empresa selecionada em módulos de empresa (`src/App.tsx:321-336`), exibe EmptyState `Nenhuma empresa selecionada` com botão `Ir para Empresas`.
- **UI Empresas (`src/modules/CompaniesModule.tsx:292-984`)**:
  - Heading: `Gestão de empresas`.
  - Botão criar: `Nova empresa` (ou `Cadastrar primeira empresa` no EmptyState).
  - Modal título: `Cadastrar nova empresa cliente` (edição: `Editar cadastro da empresa`).
  - Campos principais por `id` / `<label>`:
    - `#comp-trade` (`Nome fantasia *`, required)
    - `#comp-legal` (`Razão social *`, required)
    - `#comp-cnpj` (`CNPJ`)
    - `#comp-segment` (`Segmento de atuação`)
    - `#comp-contact` (`Responsável pela empresa`), `#comp-phone`, `#comp-email`, `#comp-city`, `#comp-state`, `#comp-start`
    - `#comp-usar-bsc` (`Usar BSC (Balanced Scorecard)` — checkbox)
    - `SearchableSelect`s: `Regime tributário`, `Status do cliente`, `Tipos de consultoria contratados`, `Periodicidade de acompanhamento`, `Aplicar template inicial (...)`
  - Botão submit: `Cadastrar empresa` (edição: `Salvar alterações`).
  - **Comportamento pós-criação (`CompaniesModule.tsx:220-230`)**: `POST /api/companies` → `201 Created`, seleciona a nova empresa (`onRefreshCompanies(created.id)`) e redireciona automaticamente para `initial_analysis` (`/raio-x`).
  - **Ações na lista/tabela (`CompaniesModule.tsx:470-648`)**: botões `Editar` (`aria-label="Editar <tradeName>"`), `Arquivar`/`Restaurar`, `Excluir`, `Portal` (`aria-label="Acesso do cliente <tradeName>"`), `Raio-X`, `Abrir` (ou `Acessar` no modo cards).
- **Seletor Global de Empresa no Topbar (`src/modules/AppShell.tsx:576-594`)**:
  - `<SearchableSelect ariaLabel="Seletor global de empresa" placeholder="Selecionar empresa..." />`
  - Seletor de período no Topbar (`AppShell.tsx:597-619`): `ariaLabel="Mês de referência"` e `ariaLabel="Ano de referência"`.

### 1.3 Navegação Lateral & URLs (`src/utils/navigation.ts` & `src/modules/AppShell.tsx`)
- **Paths canônicos (`src/utils/navigation.ts:20-40`)**:
  - `/`: `portfolio` (`Visão geral`)
  - `/empresas`: `companies` (`Empresas`)
  - `/raio-x`: `initial_analysis` (`Raio-X`)
  - `/lancamentos`: `entries` (`Lançamentos`)
  - `/indicadores`: `indicators` (`Indicadores`)
  - `/dashboard`: `dashboard` (`Dashboard`)
  - `/simulacoes`: `simulations` (`Simulações`)
  - `/estrategia`: `strategy` (`Identidade & Objetivos`)
  - `/metas`: `goals` (`Metas`)
  - `/bsc`: `bsc` (`Mapa BSC`, redireciona para `/estrategia` se `!usarBsc`)
  - `/diagnostico`: `diagnostics` (`Diagnóstico`)
  - `/planos-de-acao`: `actions` (`Planos de ação (5W2H)`)
  - `/acompanhamentos`: `meetings` (`Acompanhamentos`)
  - `/relatorios`: `reports` (`Relatórios`)
  - `/configuracoes`: `settings` (`Configurações`)
- **Estado atual da Sidebar (`src/modules/AppShell.tsx:250-408`)**:
  - **Quando `usarBsc === true` (`hasBscCascade === true`) e sidebar expandida**:
    - Renderiza o grupo `ESTRATÉGIA & OKR` → botão acordeão `Cascata OKR & BSC` com 4 sub-itens (`AppShell.tsx:275-319`):
      1. `Identidade & Objetivos` (badge `BSC`) → seta `activeBscSubTab = 'map'` e muda módulo para `'bsc'` (`/bsc`)
      2. `Key Results (Metas)` (badge `KR`) → módulo `'goals'` (`/metas`)
      3. `Atividades (5W2H)` (badge `Ações`) → módulo `'actions'` (`/planos-de-acao`)
      4. `Mapa de Cascata OKR` (badge `Mapa`) → seta `activeBscSubTab = 'cascade'` e muda módulo para `'bsc'` (`/bsc`)
    - **Nota de bug conhecido (`AppShell.tsx:254, 379-405`)**: `strategy` não está em `cascadeKeys` (`['bsc', 'goals', 'actions']`), então `Identidade & Objetivos` aparece duplicado no estado atual (1x no grupo `Cascata OKR & BSC` como `bsc-map` e 1x fora como `strategy`).
  - **Quando `usarBsc === false`**:
    - `bsc` fica oculto em `getVisibleNavItems(false)` (`navigation.ts:74`); renderiza itens planos: `Identidade & Objetivos` (`/estrategia`), `Metas` (`/metas`), `Planos de ação (5W2H)` (`/planos-de-acao`).
  - **Alinhamento previsto em M2 (F7, `PROJECT.md:35`)**:
    - M2 eliminará a duplicidade de `Identidade & Objetivos` e unificará o fluxo sequencial `Objetivos → Metas (KRs) → Planos de Ação (5W2H)` independente de `usarBsc`. Portanto, testes E2E devem localizar links pela role `button` dentro de `nav[aria-label="Menu principal"]` usando regex/nomes resilientes (ou aguardar o label canônico definido em M2).

### 1.4 Primitivos de UI Customizados (Crítico para Interação Playwright)
1. **`SearchableSelect` (`src/components/ui/SearchableSelect.tsx:203-391`)**:
   - **NÃO é `<select>` nativo**.
   - Trigger: `<div role="combobox" aria-expanded={open} aria-haspopup="listbox" aria-label={ariaLabel || label || placeholder}>`.
   - Atenção: quando `label` é passado em prop, o `<label>` NÃO possui atributo `htmlFor`, então `getByLabel(...)` encontra o `<div role="combobox">` via `aria-label` (desde que `aria-label` corresponda a `ariaLabel || label || placeholder`).
   - Ao clicar no combobox, abre um portal em `document.body` contendo:
     - Input de busca (`placeholder={searchPlaceholder}`, default `'Pesquisar...'`)
     - `<div role="listbox">` com `<button role="option" aria-selected={isSelected}>` para cada opção.
     - Botão limpar seleção (`aria-label="Limpar seleção"`) quando `clearable=true` e há valor selecionado.
2. **`BrNumericInput` (`src/components/ui/BrNumericInput.tsx:165-323`)**:
   - **Em modo visualização (`!isEditing`)**: renderiza um `<button type="button" aria-label={ariaLabel || label || "Editar ..."}>` exibindo o valor formatado pt-BR (ex.: `R$ 0,00`, `0%`, `0,00`).
   - **Em modo edição (após clicar no botão)**: renderiza `<input type="text" inputMode="decimal" aria-label={ariaLabel || label || 'Campo numérico brasileiro'}>` junto com botões `aria-label="Confirmar valor"` e `aria-label="Cancelar edição"`.
   - **Regra crítica (`BrNumericInput.tsx:86-102`)**: clicar fora quando `isDirty === true` NÃO salva silenciosamente (mostra aviso `Alteração não salva: confirme (Enter) ou cancele (Esc)`). É obrigatório pressionar `Enter` ou clicar em `aria-label="Confirmar valor"`!
3. **`Modal` (`src/components/ui/Modal.tsx:43-83`)**:
   - Renderizado via `createPortal(..., document.body)`.
   - Container: `<div role="dialog" aria-modal="true" aria-label={title}>`.
   - Botão fechar: `<button aria-label="Fechar janela">`.

### 1.5 Mapeamento Detalhado dos Módulos (Atual vs Alvo M1–M3)

#### A. `BscModule.tsx` & `OkrCascadeMindMap.tsx`
- **Header (`BscModule.tsx:423-476`)**:
  - `h1`: `'Identidade & Objetivos'` (se `mode === 'strategy'`) ou `'Mapa BSC'` (se `mode === 'bsc'`).
  - Tabs (quando `company.usarBsc && mode === 'bsc'`): `'Mapa estratégico'` (`activeTab='map'`), `'Cascata BSC'` (`activeTab='cascade'`).
  - Botões no header: `'Causa e efeito'`, `'Novo objetivo'`.
- **Tab `map` (`BscModule.tsx:480-632`)**:
  - Renderiza seções para `BSC_PERSPECTIVES` (`Financeira`, `Clientes`, `Processos Internos`, `Aprendizado & Crescimento`).
  - Nota atual: objetivos com `perspective === ''` não aparecem nesta tab hoje (M2 F8 vai exibi-los).
  - Botão por perspectiva: `'+ Adicionar objetivo'`.
  - Card de objetivo: título `h3`, botões `aria-label="Editar <nome>"`, `aria-label="Arquivar <nome>"`, texto `'Progresso consolidado'`, botão `'+ Novo Key Result'` (abre `quickKrModal`).
- **Tab `planning` (`BscModule.tsx:648-769`)**:
  - Seção `Identidade estratégica da empresa`: textareas `Missão`, `Visão de futuro`, `Valores e princípios` + botão `Salvar diretrizes`.
  - Tabela `Catálogo de objetivos estratégicos (<N>)`: botões `+ KR` e `Editar` por linha.
- **Modal Criar/Editar Objetivo (`BscModule.tsx:772-914`)**:
  - Título: `'Novo objetivo estratégico (BSC)'` ou `'Editar objetivo estratégico'`.
  - Campos: `Nome do objetivo estratégico *`, `Perspectiva BSC (opcional)` (`SearchableSelect`), `Departamento / Área`, `ResponsibleSelect`, `Status`, `Início`, `Prazo final`, `Indicadores associados`, `Justificativa e descrição`, `Iniciativas estratégicas (uma por linha)`.
  - Submit: `'Salvar objetivo'`.
- **Modal Quick KR (`BscModule.tsx:983-1071`)**:
  - Título: `'Novo Key Result vinculado ao Objetivo'`.
  - Campos atuais: `Nome do Key Result *`, `Cálculo de progresso do KR` (`'Automático pela conclusão das atividades (5W2H)'` / `'Meta numérica / indicador vinculado'`), `Valor alvo` (input `type="number"` atual — M2 F8 migrará para `BrNumericInput` + 4 tipos de meta), `ResponsibleSelect`, `Prazo do KR`.
  - Submit: `'Salvar Key Result'`.
- **Tab `cascade` — `OkrCascadeMindMap.tsx` (`src/components/OkrCascadeMindMap.tsx:83-396`)**:
  - Toolbar filtros: `'Todas Perspectivas'`, `'Financeira'`, `'Clientes'`, `'Processos'`, `'Aprendizado'`, `SearchableSelect` (`placeholder="Filtrar por responsável..."`), botões `'Expandir tudo'`, `'Recolher'`, `'Ver Key Results'`, `'Ver Atividades'`.
  - Nós ReactFlow (`nodeTypes.okrNode`): níveis `'Perspectiva BSC'`, `'Objetivo Estratégico'`, `'Key Result (Meta)'`, `'Atividade (5W2H)'`.
  - Botões inline nos nós: `+ KR` (em Objetivo, `title="Adicionar Key Result neste objetivo"`), `+ Ação` (em KR, `title="Adicionar atividade neste Key Result"`), collapse (`title="Expandir filhos"` / `"Recolher filhos"`).

#### B. `GoalsModule.tsx`
- **Header (`GoalsModule.tsx:401-447`)**:
  - `h1`: `'Gestão de metas e evolução mensal'`.
  - Atalhos inline: `'Lançamentos'`, `'Planos 5W2H'`, `'Dashboard'`.
  - Botão criar: `'Nova meta'` (ou `'Cadastrar primeira meta'` no EmptyState).
- **Strip de período (`GoalsModule.tsx:450-479`)**: botões `'Jan'..'Dez'`.
- **Cards de resumo (`GoalsModule.tsx:499-538`)**: `'Metas ativas'`, `'Atingidas no período'`, `'Em evolução positiva'`, `'Queda ou atraso'`.
- **Card de Meta (`GoalsModule.tsx:606-865`)**:
  - Botão título: abre Drawer de evolução (`openGoalDrawer(g.id, 'evolution')`).
  - Exibe `Objetivo: <nome>` (atualmente texto estático `span` em `GoalsModule.tsx:769`; M3 F10 tornará clicável para abrir `ParentItemDetailModal`).
  - Exibe contagem de atividades: `Atividades: X/Y concluídas (Z%)` ou `'Nenhuma atividade 5W2H vinculada'`.
  - Botão `'+ Nova atividade'` (abre modal `'Nova Atividade (5W2H) para este Key Result'`, submit `'Salvar atividade'`).
  - Footer do card: `'Lançar evolução'`, `'Histórico (<N>)'`, `aria-label="Editar meta <nome>"`, `aria-label="Arquivar meta <nome>"`.
- **Drawer Lateral (`GoalsModule.tsx:872-1297`)**:
  - `role="dialog" aria-modal="true" aria-label="Evolução e histórico — <nome>"`.
  - Tabs: `'Andamento mês a mês (X/Y)'`, `'Histórico completo (<N>)'`.
  - Células mensais usam `<BrNumericInput variant="cell" ariaLabel="Valor <label> da meta <nome>" />`.
  - Botão fechar: `aria-label="Fechar painel da meta"`.
- **Modal Criar/Editar Meta (`GoalsModule.tsx:1300-1483`)**:
  - Título: `'Nova meta gerencial'` ou `'Editar meta (histórico preservado)'`.
  - Campos atuais:
    - `Nome da meta *` (input text, placeholder `Ex.: Atingir R$ 500.000...`)
    - `Indicador relacionado (opcional)` (`SearchableSelect`)
    - `Objetivo estratégico vinculado` (`SearchableSelect`)
    - `Fonte de cálculo do Key Result (OKR)` (`SearchableSelect`: `'metric'` / `'activities'`)
    - `Como acompanhar a evolução mensal desta meta` (`SearchableSelect`: `cumulative` / `snapshot` / `average`)
    - `Direção de desempenho` (`SearchableSelect`: `higher_better` / `lower_better` / `target_range`)
    - `ResponsibleSelect`
    - `Valor inicial (linha de base)` (`BrNumericInput`)
    - `Valor desejado (meta final)` (`BrNumericInput`) — ou `Faixa ideal — mínimo` / `Faixa ideal — máximo`
    - `Data de início da meta` / `Prazo final (vencimento)` (`DatePickerCalendar`)
    - `Motivo da revisão (registrado no histórico da meta)` (somente edição)
  - **Alinhamento previsto em M3 (F10, `PROJECT.md:38`)**:
    - Seletor explícito dos 4 tipos de meta (`increase`, `decrease`, `task_indicator`, `target_percent`, + legado `target_range`) com campos contextuais (`targetPercent`, `targetTaskCount`, `targetActionId`), filtro por `objectiveId`, lista detalhada de tarefas vinculadas no Drawer (inclusive em metas numéricas), vínculo clicável abrindo `ParentItemDetailModal`.

#### C. `ActionPlansModule.tsx`
- **Header (`ActionPlansModule.tsx:480-524`)**:
  - `h1`: `'Planos de Ação 5W2H'`.
  - Links inline: `'Diagnóstico'`, `'Metas'`, `'Relatórios'`.
  - Botão criar: `'Novo plano de ação'` (ou `'Criar primeiro plano de ação'` no EmptyState).
- **Controles & Switch de Views (`ActionPlansModule.tsx:561-632`)**:
  - Busca: input placeholder `'Buscar ação ou responsável...'`.
  - Filtros (`SearchableSelect`): `'Prioridade'`, `'Objetivo estratégico'` (M3 F11 adicionará filtro por Meta/KR `goalFilter`).
  - Tabs de visualização (`role="tablist" aria-label="Modos de visualização dos planos de ação"`):
    - `role="tab"`: `'Kanban'`, `'Tabela'`, `'Lista'`, `'Calendário'`, `'Cronograma'`.
- **Views (`ActionPlansModule.tsx:657-1141`)**:
  - `kanban`: colunas `data-kanban-col="<status>"` (`backlog`, `todo`, `in_progress`, `waiting`, `done`), cards `data-action-id="<id>"`, botão `aria-label="Adicionar ação em <label>"`, `aria-label="Editar plano"`.
  - `table`: colunas `O quê (Ação)`, `Quem`, `Onde`, `Prazo`, `Quanto custa`, `Status` (dropdown `SearchableSelect` inline para mudar status!), `Avanço`, `Ações` (`aria-label="Editar"`, `aria-label="Arquivar"`).
  - `list`: cards com checklists clicáveis (`handleToggleChecklistItem`), botões `'Editar 5W2H'`, `'Arquivar'`.
  - Note: Hoje apenas `BSC: <obj.name>` aparece nos cards (em `kanban` e `list`), ainda sem exibir `Meta/KR pai` (`goalId`) e sem ser clicável — M3 F11 adicionará `Meta/KR pai` e `Objetivo pai` clicáveis em todas as views principais abrindo `ParentItemDetailModal`.
- **Modal Criar/Editar 5W2H (`ActionPlansModule.tsx:1146-1457`)**:
  - Título: `'Novo Plano de Ação 5W2H'` ou `'Editar Plano de Ação 5W2H'`.
  - Campos principais:
    - `Título da ação (O quê) *`
    - `Status no Kanban` (`SearchableSelect` — sem label associado via `htmlFor`, label visual acima)
    - `Por quê (Justificativa estratégica)`, `Como (Método de execução)`
    - `Quem (Responsável)` (`ResponsibleSelect`), `Onde (Área / Local)`, `Quanto custa (R$)` (`BrNumericInput`), `Prioridade` (`SearchableSelect`)
    - `Data de início`, `Quando (Prazo final)`, `Percentual concluído (%)` (`BrNumericInput`, `unit="percent"`)
    - Vínculos estratégicos: `Objetivo estratégico`, `Indicador que esta ação deve melhorar`, `Key Result (Meta relacionada)` (ao selecionar um `goalId`, auto-preenche `objectiveId` se o KR possuir objetivo), `Diagnóstico de origem`.
    - Checklist: input placeholder `'Adicionar tarefa ao checklist...'` + botão `'Adicionar'`.
  - Submit: `'Criar plano de ação'` (edição: `'Salvar alterações'`).

#### D. `ReportsModule.tsx` & `ClientPortalShell.tsx`
- **Reports (`src/modules/ReportsModule.tsx:351-910`)**:
  - `h1`: `'Relatórios Executivos'`.
  - Botões: `'Salvar modelo'`, `'Exportar Excel'`, `'Exportar PDF'`, `'Modo apresentação'`.
  - Seções: `Desempenho dos Indicadores-Chave`, `Mapa de Objetivos Estratégicos (BSC)`, `Acompanhamento de Metas`, `Planos de Ação Prioritários (5W2H)`.
  - **Gap atual (D7 / M3 F12, `ReportsModule.tsx:814-821`)**: atualmente usa `calculateGoalProgress(...)` diretamente, ignorando `progressSource === 'activities'` / `target_percent` / `task_indicator` — M3 F12 migrará para `computeKeyResultProgress`.
- **Client Portal (`src/modules/ClientPortalShell.tsx`, `server/clientPortalRoutes.ts`, `src/utils/clientPortalEngine.ts`)**:
  - Rota exclusiva `/portal` para `user.role === 'CLIENT'`.
  - API: `GET /api/portal/dashboard?year=YYYY&month=MM` (`server/clientPortalRoutes.ts:420-442`).
  - **Gap atual (M3 F12, `clientPortalEngine.ts:438-445`)**: atualmente usa `calculateGoalProgress` diretamente; M3 F12 atualizará para suportar os 4 tipos de meta / `computeKeyResultProgress`.

### 1.6 Contratos HTTP API (`server/routes.ts` & `server/okrRoutes.ts`)

| Rota | Auth / Middleware | Request Schema / Campos | Responses & Status Codes |
|---|---|---|---|
| `GET /api/health` | Público | — | `200` `{ status: 'ok', database: 'ok', engine }` (ou `503`) |
| `GET /api/auth/status` | Público | — | `200` `{ initialized, envPasscodeActive, singleUserMode, restrictedEmailSetup }` |
| `POST /api/auth/setup` | Público (somente se 0 usuários) | `{ name (min 2), email, password (min 6), recoveryPhrase (min 4), title? }` | `201` `{ token, user }`; `400` validação; `403` `ADMIN_ALLOWED_EMAIL` mismatch; `409` já inicializado |
| `POST /api/auth/login` | Público | `{ email, password }` | `200` `{ token, user }`; `400` validação; `401` senha errada (ou e-mail desconhecido se `!singleUserMode`); `403` e-mail não autorizado / inativo / bloqueado em `singleUserMode` |
| `GET /api/auth/me` | `requireAuth` | Header `Authorization: Bearer <token>` | `200` `{ user }`; `401` sem token/expirado/inválido |
| `POST /api/auth/logout` | `requireAuth` | Header `Authorization: Bearer <token>` | `200` `{ ok: true }` |
| `GET /api/companies` | `requireAuth + requireConsultant` | `?includeArchived=1` | `200` `Company[]`; `401` unauth; `403` se `CLIENT` |
| `POST /api/companies` | `requireAuth + requireConsultant` | `{ legalName (min 2), tradeName (min 2), usarBsc?, ... }` | `201` `Company`; `400` validação |
| `PUT /api/companies/:companyId` | `requireAuth + requireConsultant + ownership` | Partial `companySchema` | `200` `Company`; `400` ID/dados inválidos; `403` não pertence ao usuário |
| `POST /api/companies/:companyId/indicators` | `requireAuth + requireConsultant + ownership` | `{ name (min 2), code?, unit?, direction?, targetValue?, objectiveId?, ... }` | `201` `Indicator`; `400`/`403` |
| `PUT /api/companies/:companyId/indicators/:indicatorId` | idem | Partial `indicatorSchema` | `200` `Indicator`; `400`/`403`/`404` |
| `POST /api/companies/:companyId/entries/batch` | idem | `{ entries: [{ indicatorId, year, month, value, source?, notes? }] }` | `200` `{ savedCount, entries }`; `400`/`403` |
| `GET /api/companies/:companyId/bsc` | idem | — | `200` `{ objectives: StrategicObjective[], relations: ObjectiveRelation[] }`; `400`/`403` |
| `POST /api/companies/:companyId/bsc/objectives` | idem | `{ name (min 2), perspective?, linkedIndicatorIds?, createGoal?, createActionTitle?, ... }` | `201` `StrategicObjective`; `400`/`403` |
| `PUT /api/companies/:companyId/bsc/objectives/:id` | idem | Partial `objectiveSchema` | `200` `StrategicObjective`; `400`/`403`/`404` |
| `DELETE /api/companies/:companyId/bsc/objectives/:id` | idem | — | `200` `{ ok: true }` (soft-archive); `400`/`403` |
| `GET /api/companies/:companyId/goals` | idem | — | `200` `{ goals: Goal[], history, progress }` (M1 adicionará `goalType`, `targetPercent`, `targetTaskCount`, `targetActionId`, `linkedActionsSummary`) |
| `POST /api/companies/:companyId/goals` | idem | `{ name (min 2), objectiveId?, indicatorId?, initialValue=0, currentValue?=null, targetValue, direction?, progressSource?, ... }` (+ M1: `goalType?`, `targetPercent?`, `targetTaskCount?`, `targetActionId?`) | `201` `Goal`; `400`/`403` |
| `PUT /api/companies/:companyId/goals/:id` | idem | Partial `goalSchema` | `200` `Goal`; `400`/`403`/`404` |
| `PUT /api/companies/:companyId/goals/:id/progress` | idem | `{ year, month, value (number \| null), notes? }` | `200` `{ goal, progress, history }`; `400`/`403`/`404` |
| `DELETE /api/companies/:companyId/goals/:id` | idem | — | `200` `{ ok: true }`; `400`/`403` |
| `GET /api/companies/:companyId/action-plans` | idem | `?year=&month=` | `200` `ActionPlan[]`; `400`/`403` |
| `POST /api/companies/:companyId/action-plans` | idem | `{ title (min 2), goalId?, objectiveId?, indicatorId?, completionPercent?, status?, checklist?, ... }` | `201` `ActionPlan`; `400`/`403` |
| `PUT /api/companies/:companyId/action-plans/:id` | idem | Partial `actionSchema` | `200` `ActionPlan`; `400`/`403`/`404` |
| `DELETE /api/companies/:companyId/action-plans/:id` | idem | — | `200` `{ ok: true }`; `400`/`403` |
| `GET/POST/PUT/DELETE /api/companies/:companyId/responsibles` | `okrRouter` (`requireAuth + requireConsultant + ownership`) | `{ name (min 2), roleTitle?, department?, email?, phone? }` | `200`/`201`/`400`/`403`/`404` |
| `POST /api/companies/:companyId/okr-cascade/recompute` | `okrRouter` | — | `200` `{ ok: true }`; `400`/`403` |
| `GET /api/portal/dashboard` | `requireAuth + requireClientPortal` | `?year=&month=` | `200` `ClientPortalPayload`; `401`/`403`/`404` |

- **Observações de Status Codes & Erros**:
  - ID inválido de empresa (`companyId <= 0` ou NaN) retorna **`400`**.
  - Empresa inexistente ou pertencente a outro usuário retorna **`403`** (`assertCompanyOwnership` falha antes de checar 404).
  - Usuário `CLIENT` tentando acessar qualquer rota fora de `/api/portal/*` e `/api/auth/*` recebe **`403`** (`requireConsultant`).
  - Endpoints sem `Authorization: Bearer ...` recebem **`401`**.
  - `POST /api/companies/:companyId/goals` atualmente exige `targetValue` obrigatório no `goalSchema` (`server/routes.ts:3963`); atenção ao contrato de M1 que pode tornar `targetValue` opcional/default quando `goalType` for `target_percent` ou `task_indicator` (a confirmar após M1, ou enviar `targetValue: 100` nos testes para compatibilidade).

---

## 2. Logic Chain

1. **Persistência após reload em E2E**: Porque `src/services/api.ts:6` mantém o token apenas em memória (`memoryToken`), um `page.reload()` do navegador intencionalmente retorna para `<AuthScreen mode="login" />`. Logo, testes E2E de persistência após reload devem:
   - Executar ações na UI → chamar `page.reload()` → autenticar novamente na UI de Login (`#login-email`, `#login-password`, `Entrar no painel`) → selecionar a empresa (se houver mais de uma) → verificar que Objetivos, Metas, Tarefas e progressos calculados permanecem persistidos no SQLite.
2. **Interação opaca com widgets customizados**: Porque `SearchableSelect` usa `role="combobox"` + React Portal (`role="listbox"` / `role="option"`) e `BrNumericInput` exige clique para abrir `<input inputMode="decimal">` seguido de `Enter` ou clique em `Confirmar valor`, scripts E2E devem encapsular helpers reutilizáveis para esses dois componentes em vez de usar `.selectOption()` ou `.fill()` direto.
3. **Alinhamento entre Baseline e M1–M3**: As rotas `/api/auth/*`, `/api/companies`, `/api/companies/:id/bsc*`, `/api/companies/:id/goals*`, `/api/companies/:id/action-plans*` e `/api/companies/:id/entries/batch` já existem e operam end-to-end. Os gaps conhecidos (4 tipos de meta `goalType`, criação pré-vinculada entre abas, `ParentItemDetailModal` ao clicar no vínculo superior, exibição de `Meta/KR pai` em `ActionPlansModule`, atualização de `ReportsModule`/`clientPortalEngine` e deduplicação da sidebar) estão especificados nos contratos de M1–M3 em `PROJECT.md § Interface Contracts`.

---

## 3. Caveats

- O sistema está com M1 em andamento e M2/M3 planejados (`PROJECT.md:50-54`). Os novos rótulos exatos dos 4 tipos de meta no UI e o texto exato dos botões de vínculo clicável (`ParentItemDetailModal`) serão definidos em M2/M3; os testes E2E Tiers 1–4 devem usar locators semânticos resilientes (ex.: regex case-insensitive por função/label) e alinhar com `PROJECT.md § Interface Contracts`, sendo executados integralmente no Gate M4.
- `SearchableSelect` no modal de `ActionPlansModule` (`Status no Kanban`) e alguns campos em `BscModule`/`GoalsModule` colocam `<label>` irmão acima do componente sem `htmlFor`; para `SearchableSelect`, o `aria-label` interno é `ariaLabel || label || placeholder`, logo quando `label` não é passado para `SearchableSelect` (ex.: `ActionPlansModule.tsx:1188-1196`), o `aria-label` cai para `placeholder` (`"Selecionar..."`). Nesses casos, é mais estável localizar pelo container do campo (`.locator('..')` a partir do texto do `<label>`) + `[role="combobox"]`.

---

## 4. Conclusion

1. **Auth & Setup**: Testes devem iniciar verificando se `GET /api/auth/status` retorna `initialized: false` no SQLite isolado em `/tmp`, preencher `#setup-name`, `#setup-email`, `#setup-password`, `#setup-recovery` e clicar `Criar acesso administrativo`; em reloads subsequentes, fazer re-login via `#login-email`, `#login-password` e `Entrar no painel`.
2. **Empresas & Isolamento**: Criar empresas com `usarBsc: true` (via UI `#comp-usar-bsc` ou API `POST /api/companies`) e também testar com `usarBsc: false` para validar F7; lembrar que a criação pela UI redireciona para `/raio-x` (`initial_analysis`), exigindo navegação explícita pela sidebar para Estratégia/Metas/Planos.
3. **Estratégia E2E Opaque-Box**: Usar helpers dedicados para `SearchableSelect` (clicar `[role="combobox"]` → digitar no input `Pesquisar...` ou clicar `[role="option"]`) e `BrNumericInput` (clicar botão → preencher `input[inputMode="decimal"]` → pressionar `Enter`), além de verificar `console.error`, `pageerror` e respostas HTTP `>= 500` durante todo o fluxo.

---

## 5. Verification Method

1. Inspecionar os arquivos citados para confirmar linhas, IDs, `aria-label` e schemas:
   - `src/modules/AuthScreen.tsx`, `src/services/api.ts`, `src/modules/AppShell.tsx`, `src/utils/navigation.ts`, `src/App.tsx`
   - `src/components/ui/SearchableSelect.tsx`, `src/components/ui/BrNumericInput.tsx`, `src/components/ui/Modal.tsx`
   - `src/modules/CompaniesModule.tsx`, `src/modules/BscModule.tsx`, `src/components/OkrCascadeMindMap.tsx`, `src/modules/GoalsModule.tsx`, `src/modules/ActionPlansModule.tsx`, `src/modules/ReportsModule.tsx`
   - `server/routes.ts`, `server/okrRoutes.ts`, `server/okrCascadeService.ts`, `server/clientPortalRoutes.ts`
2. Validar o startup isolado em `/tmp` descrito em `sub_orch_e2e/SCOPE.md` verificando `GET /api/health` (`200`) e `GET /api/auth/status` (`200`, `initialized: false` em banco novo).
3. **Condição de invalidação**: Alterações futuras de M2/M3 que mudem rótulos de menu, nomes dos 4 tipos de meta no `SearchableSelect`, ou estrutura de botões do `ParentItemDetailModal` exigirão atualização dos locators correspondentes antes da aprovação final em M4.
