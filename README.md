# Business Performance Hub

Plataforma completa de consultoria e gestão empresarial (DRE/KPIs, Raio-X, Mapa Mental + Lousa Interativa, Balanced Scorecard, Diagnóstico GUT, Metas, Planos de Ação 5W2H, Acompanhamentos, Relatórios e Portal do Cliente somente leitura), operada por **um consultor administrador** com isolamento total por empresa.

---

## Diretriz Obrigatória para Agentes e Ambientes de Desenvolvimento (Antigravity, IDEs e LLMs)

> **Leia antes de fazer qualquer alteração neste repositório.**

Este projeto já possui uma base funcional, testada e configurada em produção. Ao importar este repositório do GitHub no **Antigravity**, Cursor, VS Code ou qualquer outro sistema/agente:

1. **Preserve integralmente tudo o que já está implementado e configurado** (stack, arquitetura, rotas, layout, tema visual, persistência SQLite, autenticação, backup, módulos e ferramentas do Mapa Mental/Lousa).
2. **Não reescreva nem simplifique funcionalidades existentes** — atue apenas de forma incremental para implementar **novas melhorias futuras** solicitadas pelo usuário.
3. **Respeite os contratos e invariantes abaixo**:
   - **Backend único em `server.ts`**: Express 4 montando `vite.middlewares` em desenvolvimento (`npm run dev`) e servindo `dist/` em produção (`NODE_ENV=production npm start`). Nunca mova rotas Express para dentro de `vite.config.ts`.
   - **Banco de dados SQLite em modo WAL (`node:sqlite`)**: arquivo padrão `data/bph.sqlite` via camada `server/db.ts` + `server/dal/`. Não troque para outro banco nem remova a camada DAL sem solicitação explícita.
   - **Feature flags intencionais em `src/config/features.ts`**: `gamificacao: false`, `comercial: false` e `dashboardCustomBuilder: false` estão desativados propositalmente na navegação principal (os módulos legados permanecem preservados no código). Não reative sem pedido explícito.
   - **Isolamento de dados de teste**: nunca apague nem polua `data/bph.sqlite` ou `backups/` ao rodar testes automatizados — use sempre variáveis de ambiente apontando para arquivos temporários (`BPH_DB_PATH` e `BPH_BACKUP_DIR`).
   - **Idioma e padrões locais**: toda a interface, rótulos, mensagens e formatos numéricos/monetários são em **Português do Brasil (pt-BR)** e padrão **BRL** (`src/utils/brNumber.ts`).
   - **Validação obrigatória após qualquer alteração futura**: rode `npm test`, `npm run lint` e `npm run build` antes de considerar a entrega pronta.

---

## 1. Instalação Rápida (Após Clonar do GitHub)

### Pré-requisitos
- **Node.js 22.6+** (obrigatório para suporte nativo a `node:sqlite` e execução direta de TypeScript em `node server.ts`).
- **npm** (incluso no Node.js).

### Passo a passo para rodar localmente em 1 minuto

```bash
# 1. Clone o repositório
git clone <URL_DO_SEU_REPOSITORIO_GITHUB>
cd <PASTA_DO_PROJETO>

# 2. Instale as dependências
npm install

# 3. Crie o arquivo de ambiente local a partir do modelo
cp .env.example .env

# 4. Inicie o servidor completo (Backend Express + Frontend Vite na porta 3000)
npm run dev
```

Acesse **`http://localhost:3000`**.

### Primeiro acesso em ambiente novo
- Como `data/*.sqlite*` fica fora do Git (por segurança no `.gitignore`), ao subir o projeto pela primeira vez em uma máquina nova o banco `data/bph.sqlite` é criado e migrado automaticamente (`server/db.ts` + `server/migrations.ts` + `server/seed.ts`).
- Na primeira abertura, a tela **"Primeiro acesso do consultor"** solicita Nome, E-mail, Senha administrativa e Palavra/frase de recuperação. Após esse cadastro inicial, o registro público fica bloqueado.
- Se você quiser trazer seus dados existentes de outra instalação, basta copiar o arquivo `bph.sqlite` (ou um backup gerado pelo sistema) para `data/bph.sqlite` antes de iniciar o servidor.

---

## 2. Scripts Disponíveis (`package.json`)

| Comando | O que faz |
| :--- | :--- |
| `npm run dev` | Sobe `tsx server.ts` (Express + Vite em modo desenvolvimento na porta `3000`). |
| `npm run build` | Compila o frontend React/Vite para `./dist` (preservando assets de `src/assets`). |
| `npm start` | Executa `node server.ts` (use com `NODE_ENV=production` após `npm run build`). |
| `npm run lint` | Verifica tipagem estrita TypeScript (`tsc --noEmit`). |
| `npm test` | Executa toda a suíte de testes unitários (`tsx --test`, 49 testes nas engines puras). |
| `npm run clean` | Remove artefatos de build (`dist/` e `server.js`). |

Verificação rápida de saúde da API com o servidor rodando:

```bash
curl -s http://127.0.0.1:3000/api/health
# Esperado: {"status":"ok","database":"ok","engine":"sqlite"}
```

---

## 3. Stack e Estrutura do Projeto

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), `@xyflow/react` v13, Recharts, Lucide React, Motion, `html-to-image`, `xlsx`.
- **Backend:** Node.js 22+, Express 4, Zod 4, autenticação `scrypt` + token HMAC-SHA256 (`Authorization: Bearer` em memória).
- **Persistência:** SQLite nativo (`node:sqlite`) em modo WAL + backups diários automáticos via `VACUUM INTO`.

```text
.
├── server.ts                      # Ponto de entrada único (Express + Vite dev / static prod)
├── server/
│   ├── env.ts                     # Validação de variáveis de ambiente (Zod) e readiness
│   ├── db.ts                      # Conexão SQLite WAL e inicialização
│   ├── migrations.ts              # Migrações versionadas de schema
│   ├── seed.ts                    # Seed inicial (empresa demonstrativa isolada)
│   ├── auth.ts                    # Senhas scrypt, sessões HMAC e middlewares de acesso
│   ├── routes.ts                  # API principal da plataforma
│   ├── clientPortalRoutes.ts      # API do Portal do Cliente (somente leitura)
│   ├── backupRoutes.ts            # Endpoints de status e download de backup
│   ├── backupService.ts           # Agendador de snapshots diários (VACUUM INTO + retenção)
│   ├── dal/                       # Camada DataAdapter + repositórios (preparada p/ Postgres)
│   ├── gamificationRoutes.ts      # Rotas preservadas (feature flag desativada)
│   └── phase3Routes.ts            # Rotas preservadas (feature flag desativada)
├── src/
│   ├── App.tsx                    # Bootstrap de autenticação e shell principal
│   ├── types.ts                   # Contratos TypeScript de domínio (incl. MindMap/Whiteboard)
│   ├── config/features.ts         # Feature flags ativas/desativadas
│   ├── services/                  # Cliente HTTP (apiFetch) e camada de requisições
│   ├── modules/                   # Módulos principais da aplicação (20 módulos)
│   ├── components/
│   │   ├── mindmap/               # Componentes do Mapa Mental + Lousa + Planilha + Imagem
│   │   ├── dashboard/             # Widgets e visualizações de indicadores
│   │   ├── initial-analysis/      # Componentes do Raio-X inicial
│   │   ├── portal/                # Componentes do Portal do Cliente
│   │   ├── simulations/           # Componentes de simulações financeiras
│   │   ├── shared/ & ui/          # Design system, toasts, modais e controles compartilhados
│   └── utils/                     # Engines puras e testes unitários (*.test.ts)
├── data/                          # Banco SQLite local (ignorado no Git)
├── backups/                       # Snapshots automáticos SQLite (ignorado no Git)
└── .env.example                   # Modelo documentado de variáveis de ambiente
```

---

## 4. Funcionalidades Já Implementadas (O Que Deve Ser Mantido)

### Navegação Principal (`src/utils/navigation.ts`)
O menu lateral ativo expõe 6 áreas operacionais + rodapé de Configurações:
- **CARTEIRA:** Visão geral (`/`) com alertas automáticos da carteira e Empresas (`/empresas`).
- **RAIO-X:** Raio-X (`/raio-x`) e Mapa mental (`/mapa-mental`).
- **NÚMEROS:** Lançamentos (`/lancamentos`), Indicadores (`/indicadores` com fórmulas dinâmicas e padrão BRL), Dashboard (`/dashboard` + gestão do Portal do Cliente) e Simulações (`/simulacoes`).
- **ESTRATÉGIA:** Identidade & Objetivos (`/estrategia`), Metas (`/metas` com resolução unificada de metas) e Mapa BSC (`/bsc`, exibido conforme configuração `usarBsc` da empresa).
- **EXECUÇÃO:** Diagnóstico GUT (`/diagnostico` com sugestão automática após 2 meses fora da meta) e Planos de ação 5W2H (`/planos-de-acao` em Kanban/lista).
- **REUNIÕES:** Acompanhamentos (`/acompanhamentos` com geração automática de pauta e atas) e Relatórios (`/relatorios`).
- **CONFIGURAÇÕES:** Configurações (`/configuracoes`, incluindo painel **Backup e produção**).

### Mapa Mental & Lousa Interativa Híbrida (`/mapa-mental`)
Ambiente unificado que combina **Mapa Mental estruturado** e **Lousa livre estilo Excalidraw/Miro** na mesma tela infinita (`src/modules/MindMapModule.tsx`, `src/components/mindmap/*`, `src/utils/whiteboardEngine.ts`, `src/utils/calcEngine.ts`, `src/utils/imageAnnotationEngine.ts`, `src/utils/mindMapLlmBridge.ts`):

- **Estrutura híbrida e navegação:** arrastar a tela permite usar Mapa Mental e Lousa no mesmo espaço, com múltiplos mapas por empresa, grade alinhável (`20px`), snap opcional, desfazer/refazer, minimapa, foco, tela cheia e exportação PNG.
- **Menu otimizado:** barra superior limpa + dock flutuante de ferramentas (atalhos numéricos estilo Excalidraw) + painel lateral direito contextual (**Editar elemento / Seta / Estúdio da lousa**).
- **Elementos visuais personalizáveis:** cards, textos livres, notas adesivas, sequências numeradas conectadas, ramificações de mapa mental, fontes (Moderna, Lousa, Executiva, Editorial, Mono), tamanhos, alinhamentos, bordas e cores.
- **Formas geométricas:** retângulo, elipse, losango e triângulo com opção de **lados iguais (1:1)** ou **tamanho personalizado** tanto ao desenhar arrastando quanto ao redimensionar.
- **Caneta laser:** ponteiro laser de apresentação em 60fps (`LaserPointerOverlay.tsx`) que acompanha o movimento do mouse/circulações com rastro luminoso temporário.
- **Cálculos visuais na lousa:**
  - **Mini-planilha em tabela (`SheetNodeView.tsx`)** com células clicáveis, fórmulas (`SUM`, `AVG`, `MIN`, `MAX`, `%`, `+`, `-`, `*`, `/`), botões rápidos e botão opcional para **puxar indicador real** da empresa.
  - **Cards de cálculo conectados (`CalcCardNodeView.tsx`)** ligados por setas com cálculo automático em cadeia.
- **Imagens editáveis e referenciáveis (`ImageNodeView.tsx`):** upload, URL ou `Ctrl+V` / arrastar na lousa; recorte, rotação, espelhamento, ajustes, textos/pins numerados/traços desenhados em cima da imagem e criação de cards referenciados (`IMG-N`).
- **Setas de ligação com traçado linear selecionável:** escolha entre **Reta** (`straight`), **Curva** (`bezier`), **Ortogonal** (`step`) e **Ziguezague** (`zigzag`) antes de conectar (na barra da ferramenta Seta) ou depois (no inspetor da seta, incluindo botão **"Aplicar este traçado a todas as setas do mapa"**), com ancoragem linear automática lado-a-lado.
- **Quadros / Seções com camada de fundo e cadeado real:** envio da seção para trás (`layerOrder: 'back'`) e bloqueio (`locked: true`) com **clique-através real** (`pointer-events: none` no corpo da seção trancada para não capturar cliques destinados aos cards da frente), mantendo o **botão de cadeado na borda superior** e a lista **"Seções trancadas"** no inspetor lateral sempre acessíveis para destrancar e redimensionar quando necessário.
- **Integração com LLMs externas (`Guia LLM`):** gera um documento Markdown com o contrato JSON e os IDs reais do planejamento da empresa para criar mapas em qualquer LLM externa e importar de volta já estruturado e vinculado.

---

## 5. Boas Práticas de Git ao Enviar / Importar o Repositório

O arquivo `.gitignore` já está configurado para proteger dados sensíveis e evitar conflitos:
- Ignorados: `node_modules/`, `dist/`, `build/`, `coverage/`, `.env*` (exceto `.env.example`), `data/*.sqlite*`, `backups/*.sqlite*`, `*.log`, `.DS_Store`.
- **Nunca commite `.env`, nem arquivos `.sqlite`.**
- Ao abrir em um novo ambiente (como o Antigravity), garanta apenas:
  1. Node.js `22.6+` ativo (`node -v`).
  2. `npm install` executado.
  3. `.env` criado a partir de `.env.example` (em dev local os padrões já funcionam direto).
  4. `npm test && npm run lint && npm run build` passando antes de começar novas alterações.

---

## 6. Variáveis de Ambiente (`.env`)

Consulte `.env.example` para todos os parâmetros suportados por `server/env.ts`.

### Desenvolvimento local
Os padrões de `.env.example` já funcionam imediatamente em `http://localhost:3000`.

### Produção (exemplo mínimo recomendado)

```env
NODE_ENV="production"
PORT="3000"
APP_URL="https://hub.suaconsultoria.com.br"
TRUST_PROXY="true"
FORCE_HTTPS="true"

# Obrigatório em produção (mínimo 32 caracteres — gere com: openssl rand -hex 32)
SESSION_SECRET="SUBSTITUA_POR_64_CARACTERES_HEX_ALEATORIOS"
SESSION_TTL_HOURS="24"

# Opcional: se preenchido, sobrescreve a senha de login do consultor no banco
ADMIN_PASSCODE=""

# Opcional: apenas se front e API rodarem em domínios diferentes (nunca use "*")
CORS_ALLOWED_ORIGINS=""

# Banco SQLite e política de backups
BPH_DB_CLIENT="sqlite"
BPH_DB_PATH="/var/lib/bph/data/bph.sqlite"
BPH_BACKUP_DIR="/var/lib/bph/backups"
BPH_BACKUP_RETENTION_COUNT="30"
BPH_DAILY_BACKUP_HOUR="3"
```

> Em servidores Linux, restrinja as permissões do arquivo com `chmod 600 .env`.

---

## 7. Build, Deploy em Produção, HTTPS e Backup

### Build e inicialização em produção

```bash
npm ci
npm run build
NODE_ENV=production npm start
```

### HTTPS (obrigatório para o Portal do Cliente)
Nunca exponha a porta `3000` diretamente em HTTP puro. Coloque um proxy reverso com TLS na frente:

- **VPS Ubuntu/Debian + Caddy (HTTPS automático via Let's Encrypt):**
  ```caddyfile
  hub.suaconsultoria.com.br {
      encode zstd gzip
      reverse_proxy 127.0.0.1:3000 {
          header_up X-Forwarded-Proto {scheme}
      }
  }
  ```
  Mantenha o Node em execução contínua com `systemd` apontando `ExecStart=/usr/bin/node /opt/bph/server.ts` e `EnvironmentFile=/opt/bph/.env`.
- **VPS + Nginx + Certbot:** faça `proxy_pass http://127.0.0.1:3000` preservando `Host`, `X-Real-IP`, `X-Forwarded-For` e `X-Forwarded-Proto`, e emita o certificado com `certbot --nginx`.
- **PaaS (Railway, Render ou Fly.io):**
  - Build: `npm ci && npm run build`
  - Start: `npm start`
  - Healthcheck: `/api/health`
  - Monte um **Volume Persistente** em `/data` com `BPH_DB_PATH=/data/bph.sqlite` e `BPH_BACKUP_DIR=/data/backups`.

### Rotina de Backup e Restauração
- Ao iniciar e diariamente a partir de `BPH_DAILY_BACKUP_HOUR` (padrão `03:00`), o servidor gera um snapshot consistente `backups/daily_AAAA-MM-DD.sqlite` via `VACUUM INTO` mantendo os últimos `30` backups diários (`BPH_BACKUP_RETENTION_COUNT`).
- Em **Configurações → Backup e produção**, o consultor pode baixar um backup consistente `.sqlite` a qualquer momento.
- Para restaurar um backup: pare o serviço, faça uma cópia do arquivo atual, remova `bph.sqlite-wal` e `bph.sqlite-shm`, copie o snapshot escolhido para `data/bph.sqlite` e reinicie validando `/api/health`.

---

## 8. Evoluções Futuras (Fora do Escopo Atual)

Estes pontos **ainda não estão ativados** e ficam documentados para futuras etapas solicitadas pelo usuário:
- **Reativação gradual de módulos legados:** flags `gamificacao`, `comercial` e `dashboardCustomBuilder` em `src/config/features.ts`.
- **Migração futura para PostgreSQL (opcional):** quando houver necessidade de múltiplos consultores gravando simultaneamente ou escala multi-instância, implementar `PostgresDataAdapter` seguindo `server/dal/types.ts` e ativar via `BPH_DB_CLIENT="postgres"` + `DATABASE_URL`.
- **Recursos futuros de IA no servidor:** `GEMINI_API_KEY` já está prevista em `.env.example` (atualmente reservada para etapas futuras; o módulo de Mapa Mental opera hoje via fluxo de exportação/importação com Guia LLM).
