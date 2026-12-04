# Handoff Report — Explorer 3 (M2 Iteração 2)

**Agente:** `teamwork_explorer_m2_r2_3`  
**Caller:** `2720f58a-696e-498f-9a0f-de01a9d100c6`  
**Tipo:** Hard Handoff (Investigação Somente Leitura Concluída)  
**Escopo:** `src/modules/BscModule.tsx`, `src/components/ui/BrNumericInput.tsx`, `src/modules/AppShell.tsx`  

**Resumo Executivo:** Em `BscModule.tsx`, apenas `#quick-kr-form` usa `BrNumericInput` (único componente em `src/` que renderiza `input[inputmode="decimal"]` no DOM quando em edição), permitindo bloquear com segurança a submissão silenciosa em `handleSaveQuickKr` antes das validações de valor; em `focusObjectiveInView` (`BscModule.tsx:310-326`), limpar `bph_bsc_tab` e despachar `CustomEvent('bph:bsc-tab', { detail: targetTab })` corrige a dessincronização da sidebar; e em `AppShell.tsx:374-383`, adicionar `aria-current={sub.active ? 'page' : undefined}` nos botões de `cascadeLinks` completa a paridade de acessibilidade.

---

## 1. Observation

### 1.1 Como `BrNumericInput` renderiza no DOM e onde é usado em `BscModule.tsx`
- Em `src/components/ui/BrNumericInput.tsx:165-235`, quando `isEditing === false`, o componente renderiza apenas um `<button type="button">` (não existe `<input>` no DOM).
- Em `src/components/ui/BrNumericInput.tsx:268-288`, quando `isEditing === true`, ele renderiza:
  ```tsx
  <input
    ref={inputRef}
    type="text"
    inputMode="decimal"
    autoComplete="off"
    spellCheck={false}
    aria-label={ariaLabel || label || 'Campo numérico brasileiro'}
    value={draft}
    ...
  />
  ```
  Em HTML/DOM, `inputMode="decimal"` resulta no atributo `inputmode="decimal"`.
- Em `src/components/ui/BrNumericInput.tsx:86-102`, clicar fora enquanto `isDirty === true` **não** fecha o input nem salva: define `pendingOutsideConfirm = true` e mantém `isEditing = true`. Quando `isDirty === false`, o listener de `mousedown` fecha `isEditing = false` antes do evento `click`/`submit`.
- Em `src/components/ui/BrNumericInput.tsx:134-138`, pressionar `Enter` dentro do `<input>` executa `e.preventDefault()` e `void handleConfirm()`, sem submeter o formulário pai.
- Comando executado `grep -rn -i "inputmode" src/` retornou **apenas 2 ocorrências**, ambas em `src/components/ui/BrNumericInput.tsx` (linhas `33` e `271`). Nenhum outro componente (`SearchableSelect`, `DatePickerCalendar`, `ResponsibleSelect`, inputs padrão) usa `inputMode="decimal"`.
- Comando executado `grep -rn "BrNumericInput\|inputmode\|inputMode" src/modules/BscModule.tsx src/modules/GoalsModule.tsx src/components/ui/BrNumericInput.tsx` confirmou que em `src/modules/BscModule.tsx` há **exatamente 4 instâncias** de `BrNumericInput`, todas dentro de `#quick-kr-form`:
  1. `BscModule.tsx:1592-1600`: `initialValue` (`label="Valor inicial (linha de base)"`, default `0` em `:498`)
  2. `BscModule.tsx:1601-1614`: `targetValue` (`label={quickKrModal.goalType === 'decrease' ? 'Valor alvo reduzido *' : 'Valor alvo desejado *'}`, default `null` em `:499`)
  3. `BscModule.tsx:1621-1628`: `targetTaskCount` (`label="Quantidade alvo de tarefas concluídas (opcional)"`, default `null` em `:501`)
  4. `BscModule.tsx:1638-1645`: `targetPercent` (`label="Porcentagem alvo (X%) *"`, default `80` em `:500`)
- Auditoria de todos os demais modais de `src/modules/BscModule.tsx`:
  - `#bsc-obj-form` (`BscModule.tsx:1240-1382`): usa apenas `<input type="text">`, `SearchableSelect`, `ResponsibleSelect`, `DatePickerCalendar`, `<textarea>`. **0 `BrNumericInput`**.
  - Modal Causa e Efeito (`BscModule.tsx:1385-1448`): usa `SearchableSelect` e `<input type="text">`. **0 `BrNumericInput`**.
  - `#quick-action-form` (`BscModule.tsx:1701-1783`): usa `<input type="text">`, `ResponsibleSelect`, `DatePickerCalendar`, `SearchableSelect`. **0 `BrNumericInput`**.
  - `ParentItemDetailModal` (`BscModule.tsx:1786-1798`): somente leitura, **0 `BrNumericInput`**.
- Em `src/modules/BscModule.tsx:1470-1480`, o botão de envio no rodapé do `Modal` (portal em `document.body`, `src/components/ui/Modal.tsx:43-82`) usa `type="submit" form="quick-kr-form"`, disparando `onSubmit={handleSaveQuickKr}` no `<form id="quick-kr-form">` (`BscModule.tsx:1480`), onde `e.currentTarget` referencia o próprio `<form id="quick-kr-form">`.
- Em `src/modules/BscModule.tsx:535-589`, `handleSaveQuickKr` atualmente valida apenas `cleanName.length < 2`, `targetValue === null`, `targetValue >= initialValue` (em `decrease`), `targetPercent` fora de `1..100` e `targetTaskCount < 1`, sem verificar se algum `BrNumericInput` está em edição aberta.

### 1.2 Sincronização de aba em `focusObjectiveInView` (`BscModule.tsx` ↔ `AppShell.tsx`)
- `src/modules/BscModule.tsx:310-326`:
  ```ts
  const focusObjectiveInView = useCallback(
    (objectiveId: number) => {
      if (activeTab === 'cascade') {
        setActiveTab(company.usarBsc && mode === 'bsc' ? 'map' : 'planning');
      } else if (activeTab === 'map' && !company.usarBsc) {
        setActiveTab('planning');
      }
      setHighlightedObjectiveId(objectiveId);
      ...
    },
    [activeTab, company.usarBsc, mode]
  );
  ```
- `src/modules/BscModule.tsx:685-690` (`handleTabSwitch`) faz:
  ```ts
  const normalized = normalizeBscTab(nextTab, company.usarBsc);
  setActiveTab(normalized);
  clearSessionBscTab();
  window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: normalized }));
  ```
- `src/modules/AppShell.tsx:247-254` escuta `window.addEventListener('bph:bsc-tab', handler)` e atualiza `setActiveBscSubTab(detail)`. O listener não redispara o evento.
- `src/modules/BscModule.tsx:269-279` também escuta `'bph:bsc-tab'` para atualizar `activeTab` e chamar `clearSessionBscTab()`, sem redisparar evento.
- `src/modules/AppShell.tsx:259-277` só lê `window.sessionStorage.getItem('bph_bsc_tab')` quando `prev !== activeModule`; dentro do mesmo módulo (`bsc` ou `strategy`), o destaque em `cascadeLinks` (`AppShell.tsx:302-308`) depende exclusivamente de `activeBscSubTab`, atualizado via evento `'bph:bsc-tab'`.

### 1.3 `aria-current` em `cascadeLinks` (`AppShell.tsx`)
- `src/modules/AppShell.tsx:373-383` renderiza os botões filhos do grupo `Cascata OKR & BSC` / `Cascata OKR & Estratégia` sem `aria-current`:
  ```tsx
  {cascadeLinks.map((sub) => (
    <button
      key={sub.id}
      type="button"
      onClick={sub.onClick}
      className={`w-full ...`}
    >
  ```
- Em contraste, os links normais (`AppShell.tsx:430`) e o botão de configurações no rodapé (`AppShell.tsx:458`) usam `aria-current={isActive ? 'page' : undefined}`.
- Os 4 itens de `cascadeLinks` (`okr-objectives`, `okr-cascade-map`, `okr-goals`, `okr-actions` em `AppShell.tsx:299-309`) têm condições mutuamente exclusivas para `sub.active`.

---

## 2. Logic Chain

1. **Para R2-F2 (`BscModule.tsx:535-589`)**: Como `BrNumericInput` é o único componente em `src/` que renderiza `<input inputmode="decimal">` e só o mantém no DOM enquanto `isEditing === true`, a consulta `e.currentTarget.querySelector<HTMLInputElement>('input[inputmode="decimal"]')` dentro de `handleSaveQuickKr` identifica com precisão determinística qualquer `BrNumericInput` aberto dentro de `#quick-kr-form` (seja `initialValue`, `targetValue`, `targetTaskCount` ou `targetPercent`).
2. Executar essa verificação logo após `e.preventDefault()` (antes das validações de `targetValue >= initialValue`, `targetPercent`, etc.) evita tanto o `POST` silencioso com valores padrão obsoletos (`initialValue: 0`, `targetPercent: 80`, `targetTaskCount: null`) quanto mensagens de erro enganosas (como comparar `targetValue >= 0` em `decrease` quando `initialValue` ainda está sendo editado).
3. Ler `pendingNumericInput.getAttribute('aria-label')` (que `BrNumericInput` sempre preenche com `ariaLabel || label || 'Campo numérico brasileiro'`) permite exibir um toast específico indicando o campo pendente e devolver o foco via `pendingNumericInput.focus()` para que o usuário confirme com `Enter`/`✓` ou cancele com `Esc`.
4. Nenhum outro modal de `BscModule.tsx` utiliza `BrNumericInput`, portanto a proteção em `handleSaveQuickKr` cobre 100% de `BscModule.tsx`. (Observação fora do escopo M2: `GoalsModule.tsx` será tratado em M3).
5. **Para R1-F3 / R2-F4 (`BscModule.tsx:310-326`)**: Quando `ParentItemDetailModal` aciona `handleModalNavigateToParentTab('bsc', obj.id)` estando na subaba `'cascade'`, `focusObjectiveInView` muda `activeTab` para `'map'` ou `'planning'`. Calcular `targetTab = activeTab === 'cascade' ? (company.usarBsc && mode === 'bsc' ? 'map' : 'planning') : normalizeBscTab(activeTab, company.usarBsc)`, atualizar `setActiveTab(targetTab)` quando necessário, chamar `clearSessionBscTab()` (eliminando qualquer `bph_bsc_tab` residual que pudesse reverter a subaba no `useEffect` de `:249-254`) e despachar `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: targetTab }))` sincroniza imediatamente `activeBscSubTab` no `AppShell` sem risco de loop.
6. **Para R1-F5 (`AppShell.tsx:373-383`)**: Como `renderSidebarLinks` serve tanto a sidebar desktop (`:513`) quanto o drawer mobile (`:590`) e `sub.active` é mutuamente exclusivo entre os itens de `cascadeLinks`, adicionar `aria-current={sub.active ? 'page' : undefined}` no `<button>` da linha `374` garante conformidade WAI-ARIA em ambas as variantes.

---

## 3. Caveats

- Investigação realizada exclusivamente por leitura estática e `grep` (conforme restrição somente leitura do Explorer).
- `src/modules/GoalsModule.tsx` também possui 5 usos de `BrNumericInput` (linhas `1134`, `1422`, `1431`, `1437`, `1445`), porém pertence ao Milestone M3 segundo `PROJECT.md § Code Layout` e não faz parte do escopo de M2.
- Ao testar o fluxo com teclado em `#quick-kr-form`: se o usuário usar `Tab` para sair de um `BrNumericInput` sem alterar o valor (`isDirty === false`) e acionar o submit pelo teclado sem `mousedown`, o `<input inputmode="decimal">` permanecerá aberto e será bloqueado com aviso claro para confirmar (`Enter`) ou cancelar (`Esc`), o que é comportamento seguro e consistente.

---

## 4. Conclusion — Correções Exatas Propostas

### Correção 1 — R2-F2 (Major) em `src/modules/BscModule.tsx:535-543`

**Arquivo alvo:** `src/modules/BscModule.tsx` (linhas `535-543`)  
**Rationale:** Impedir submissão silenciosa de valores padrão obsoletos ou validações enganosas sempre que qualquer `BrNumericInput` dentro de `#quick-kr-form` estiver com edição aberta (`input[inputmode="decimal"]`), orientando o usuário com o nome do campo e devolvendo o foco ao input.

**Before (`src/modules/BscModule.tsx:535-543`):**
```tsx
  const handleSaveQuickKr = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = quickKrModal.name.trim();
    if (cleanName.length < 2) {
      notify('Informe um nome com pelo menos 2 caracteres para o Key Result.', 'error');
      return;
    }
    if (!quickKrModal.objectiveId) return;
```

**After (`src/modules/BscModule.tsx:535-556`):**
```tsx
  const handleSaveQuickKr = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const pendingNumericInput = e.currentTarget.querySelector<HTMLInputElement>(
      'input[inputmode="decimal"]'
    );
    if (pendingNumericInput) {
      const fieldLabel = pendingNumericInput.getAttribute('aria-label')?.replace(/\s*\*$/, '').trim();
      notify(
        fieldLabel
          ? `Confirme (Enter ou ✓) ou cancele (Esc) o campo "${fieldLabel}" antes de salvar.`
          : 'Confirme (Enter ou ✓) ou cancele (Esc) os campos numéricos em edição antes de salvar.',
        'error'
      );
      pendingNumericInput.focus();
      return;
    }

    const cleanName = quickKrModal.name.trim();
    if (cleanName.length < 2) {
      notify('Informe um nome com pelo menos 2 caracteres para o Key Result.', 'error');
      return;
    }
    if (!quickKrModal.objectiveId) return;
```

*(Nota adicional verificada: nenhum outro modal em `src/modules/BscModule.tsx` utiliza `BrNumericInput`.)*

---

### Correção 2 — R1-F3 / R2-F4 (Minor) em `src/modules/BscModule.tsx:310-326`

**Arquivo alvo:** `src/modules/BscModule.tsx` (linhas `310-326`)  
**Rationale:** Limpar `bph_bsc_tab` via `clearSessionBscTab()` e despachar `CustomEvent('bph:bsc-tab', { detail: targetTab })` ao focar um objetivo vindo da subaba `'cascade'` (ou de estado dessincronizado), mantendo o destaque ativo na sidebar do `AppShell` alinhado com `BscModule`.

**Before (`src/modules/BscModule.tsx:310-326`):**
```tsx
  // Smooth scroll & temporary highlight for focusObjectiveId
  const focusObjectiveInView = useCallback(
    (objectiveId: number) => {
      if (activeTab === 'cascade') {
        setActiveTab(company.usarBsc && mode === 'bsc' ? 'map' : 'planning');
      } else if (activeTab === 'map' && !company.usarBsc) {
        setActiveTab('planning');
      }
      setHighlightedObjectiveId(objectiveId);
      window.setTimeout(() => {
        const el = document.querySelector(`[data-objective-id="${objectiveId}"]`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 90);
    },
    [activeTab, company.usarBsc, mode]
  );
```

**After (`src/modules/BscModule.tsx:310-333`):**
```tsx
  // Smooth scroll & temporary highlight for focusObjectiveId
  const focusObjectiveInView = useCallback(
    (objectiveId: number) => {
      const targetTab: BscSubTab =
        activeTab === 'cascade'
          ? company.usarBsc && mode === 'bsc'
            ? 'map'
            : 'planning'
          : normalizeBscTab(activeTab, company.usarBsc);

      if (targetTab !== activeTab) {
        setActiveTab(targetTab);
      }
      clearSessionBscTab();
      window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: targetTab }));

      setHighlightedObjectiveId(objectiveId);
      window.setTimeout(() => {
        const el = document.querySelector(`[data-objective-id="${objectiveId}"]`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 90);
    },
    [activeTab, company.usarBsc, mode]
  );
```

---

### Correção 3 — R1-F5 (Minor) em `src/modules/AppShell.tsx:373-383`

**Arquivo alvo:** `src/modules/AppShell.tsx` (linhas `373-383`)  
**Rationale:** Adicionar `aria-current={sub.active ? 'page' : undefined}` nos botões filhos de `cascadeLinks`, igualando a acessibilidade dos demais itens de navegação da sidebar e do drawer mobile.

**Before (`src/modules/AppShell.tsx:373-383`):**
```tsx
                      {cascadeLinks.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={sub.onClick}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-all cursor-pointer ${
                            sub.active
                              ? 'bg-[#D4AF37]/15 text-[#75530B] dark:text-[#F0D078] font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/70 dark:hover:bg-white/[0.04]'
                          }`}
                        >
```

**After (`src/modules/AppShell.tsx:373-384`):**
```tsx
                      {cascadeLinks.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={sub.onClick}
                          aria-current={sub.active ? 'page' : undefined}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-all cursor-pointer ${
                            sub.active
                              ? 'bg-[#D4AF37]/15 text-[#75530B] dark:text-[#F0D078] font-semibold'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/70 dark:hover:bg-white/[0.04]'
                          }`}
                        >
```

---

## 5. Verification Method

Após a aplicação das alterações pelo worker de M2:

1. **Inspeção estática**:
   - Confirmar em `src/modules/BscModule.tsx` que `handleSaveQuickKr` verifica `e.currentTarget.querySelector<HTMLInputElement>('input[inputmode="decimal"]')` antes das validações de valores e do `apiFetch`, exibe toast claro com o nome do campo e chama `pendingNumericInput.focus()`.
   - Confirmar em `src/modules/BscModule.tsx` que `focusObjectiveInView` chama `clearSessionBscTab()` e despacha `window.dispatchEvent(new CustomEvent('bph:bsc-tab', { detail: targetTab }))`.
   - Confirmar em `src/modules/AppShell.tsx` que os botões de `cascadeLinks` possuem `aria-current={sub.active ? 'page' : undefined}`.
2. **Build, tipagem e testes automatizados** na raiz `/Users/leonardoricardoarantes/Documents/NOVOS APPS/SISTEMA-DE-CONSULTORIA`:
   ```bash
   npm run lint && npm run build && npm test
   ```
   Esperado: exit code `0` em todos os comandos (`102+ pass, 0 fail`).
3. **Verificação funcional manual/E2E (M4)**:
   - Abrir `Novo Key Result` no `BscModule`, digitar um valor em `Porcentagem alvo (X%)` ou `Valor inicial` sem confirmar (`Enter`/`✓`) e clicar em `Salvar Key Result` → verificar que o `POST /goals` **não** é disparado, o toast de erro indica o campo pendente e o foco retorna ao input; após confirmar com `Enter`/`✓`, o envio persiste o novo valor.
   - Na aba `Mapa de Cascata OKR`, abrir um objetivo no `ParentItemDetailModal` e clicar em `Ir para aba de Objetivos` → verificar mudança de tela para `Mapa estratégico`/`Identidade & Objetivos`, atualização imediata do destaque na sidebar (`AppShell`) e presença de `aria-current="page"` exclusivamente no item ativo.
4. **Condição de invalidação**: qualquer erro de compilação/build/teste, disparo de `POST /goals` com `BrNumericInput` aberto em `#quick-kr-form`, ou dessincronização entre a aba ativa de `BscModule` e o destaque da sidebar em `AppShell`.
