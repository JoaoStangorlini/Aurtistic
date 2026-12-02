# Plano V4 Executável — HUB Studio 2.0 & Plataforma de Lançamento (`/enviar`)

> [!CAUTION]
> **REGRA INEGOCIÁVEL DE PARADA OBRIGATÓRIA (*HARD STOP*):**
> O agente executor **NUNCA PODE** iniciar o módulo seguinte automaticamente.
> Ao concluir **qualquer módulo `Mk`**, o agente **DEVE** obrigatoriamente:
> 1. Rodar os testes do módulo `Mk` + `npm run verify:silent` + `npm run server:check` (sempre que tocar em `servidor/server.js`: **M0, M6, M8A**) + `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` (sempre que tocar em UI a partir de **M2**);
> 2. Atualizar `.context/ACTIVE_STATE.md` (**máx. 30 linhas**), marcar as tarefas concluídas em `docs/TASKS_STUDIO_V2_EVOLUTION_V4.md` e rodar `npm run map` sempre que novos arquivos forem criados;
> 3. Entregar na resposta final: **(a) Walkthrough padronizado de `Mk`** (arquivos + saída real dos comandos), **(b) Checklist de Não-Regressão** e **(c) Roteiro de 3–5 passos para teste manual na tela**;
> 4. **PARAR COMPLETAMENTE** e aguardar confirmação explícita do usuário (*"`Mk` validado, pode seguir para o próximo"*).

---

## 0. Contexto Global Cold-Start (Autossuficiente para Nova Conversa)

### 0.1 Princípio Central de Produto & Regras de UX/Tema (`UX1–UX4`)
Integrar a **Plataforma de Lançamento do HUB (`/enviar` no repo `/home/stangorlini/HUB LabDiv`)** com o **Studio do Aurtistic (`/home/stangorlini/Aurtistic`)** para garantir metodologia científica sólida em toda divulgação científica (**`Fluxo`**, **`Arte`** e **`Logs`**) de forma acessível a qualquer usuário leigo.

1. **`UX1` — `Modo Simples` ↔ `Modo Complexo` Persistente:**
   - Alternador visível no topo sem perder estado, projeto aberto, textos digitados ou posição do vídeo.
   - **`Modo Simples` (padrão):** máx. **3 ações principais por tela**, *empty state* guiado para iniciantes e **linguagem 100% humana** (proibido jargão: `sdocx` → *Post interativo do HUB*; `423 Locked`/`P7-A` → *Material finalizado e protegido*; `branch`/`git diff` → *Sua versão em andamento*/*Comparar alterações*; `mp4-muxer`/`OPFS`/`WebCodecs` → *Salvar vídeo (MP4)*; `whisper-tiny` → *Transcrever fala do vídeo*; `ORG_DRIVE_PATHS`/`subteam_id` → *Pasta da organização*/*Pasta da equipe*; `parent_project_id` → *Materiais derivados*).
   - **`Modo Complexo`:** libera Kanban 5 fases, branches/diff/merge, propriedades avançadas e governança.
2. **`UX2` — Hierarquia Visual Plana (Zero Cards Aninhados):**
   - Fundo do tema (`--bg-app`) → lista/seções verticais direto sobre o fundo separadas por espaçamento e `border-b border-border-subtle` → no máximo **1 único nível de superfície (`bg-surface`)** apenas para áreas focais. **Proibido card dentro de card.**
   - Fluxo prioritariamente vertical e acordeões exclusivos (1 item expandido por vez), compatível com desktop e mobile `375px`.
3. **`UX3` — Compatibilidade Total com Temas (Claro & Escuro) + `/embed/studio`:**
   - **Zero cores hexadecimais hardcoded** em componentes Studio/Admin. Usar apenas tokens CSS de `src/app/globals.css` (`bg-app`, `bg-surface`, `bg-elevated`, `border-border-subtle`, `text-fg`, `text-fg-secondary`, `bg-accent-primary text-on-accent-primary`, `bg-accent-secondary text-on-accent-secondary`, e **`var(--accent-primary-text)` / `var(--accent-secondary-text)`** no Modo Claro — nunca amarelo vivo puro como texto sobre branco).
   - **Sincronia ao vivo `HUB_THEME_SYNC`:** `HUB LabDiv` envia `postMessage({ type: 'HUB_THEME_SYNC', mode, orgSlug })` em tempo real ao iframe `/embed/studio`, validado por allowlist `event.origin`.
4. **`UX4` — Proibição Total de Diálogos Nativos:** **Proibido `window.alert`, `window.prompt` e `window.confirm`** em todo o Studio/Admin (quebram em `/embed/studio` e Capacitor). Usar apenas controles e diálogos inline acessíveis.

### 0.2 Decisões Técnicas Fechadas (`V3-Q1`–`V3-Q14` + 6 Correções V4)

| ID | Decisão Fechada & Solução Técnica Exata | Módulo(s) |
| :--- | :--- | :--- |
| **V3-Q1** | **Edge Offline (`503`) vs. `403` (`M0`):** `M0` corrige a causa raiz do `403` com Edge online. Para quedas `503`/timeout: cache via `user_files_index` + fila persistente `studio_edge_sync_queue` em IndexedDB com retry automático + `POST /api/system/edge-health-alert` verificando `<EDGE_URL>/health` server-side e usando tabela **`public.edge_health_alert_state` no Postgres (cooldown anti-spam de 20 min, nunca em memória serverless)** + envio de e-mail via `nodemailer` (`EMAIL_USER`/`EMAIL_PASS`) pedindo reinício na tomada inteligente (e e-mail de retorno online). | **M0, M1A, M6, M10** |
| **V3-Q2** | **Renovação de ticket `<video>`:** **Nunca** trocar `video.src` durante playback ativo. Usar TTL de 2–4h + renovação silenciosa via proxy/cookie ou aplicar URL nova somente em pausa, troca de clipe ou recuperação de `MEDIA_ERR_NETWORK` preservando `currentTime`. | **M8A** |
| **V3-Q3** | **Standalone `post_hub`:** modal pós-`P7-A` dá 2 escolhas (*Enviar direto para moderação/feed* vs. *Salvar rascunho em `/enviar` na minha conta e abrir lá*), assinando identidade SSO verificada (`aurtistic_user_id`, `email`, `org_slug`, `hub_channel`, `nonce`) no `publishToken` HMAC. | **M7B** |
| **V3-Q4** | **Dual-Write Público HUB & Mídias Órfãs:** reutilizar o padrão de `HUB LabDiv/src/app/actions/media.ts` (**Cloudinary primário público + cópia permanente no Edge/Fire Stick + tabela já existente `public.media_storage_mirrors` no Supabase do `HUB LabDiv`**). Vídeos até `250 MB` sobem por **upload direto assinado Browser → Cloudinary** + **chunked direto Browser → Edge** (`POST /api/studio/hub-media-signature`), evitando o limite `4,5 MB` da Vercel. Ativos marcados `studio_draft_pending` > 14 dias não referenciados em `submissions` são limpos pelo cron `HUB LabDiv/src/app/api/cron/cleanup-studio-orphan-media/route.ts` (`CRON_SECRET`). | **M7B** |
| **V3-Q5** | **Ponte Bidirecional Metodologia ↔ `/enviar`:** gerar automaticamente apenas blocos preenchidos (`Fluxo`, `Arte` ou `Logs`), exibir blocos e perguntas restantes em uma gaveta *"Sugestões pedagógicas"* tanto no **Studio** quanto no **`/enviar`** (`hub-methodology-kit.ts`) e mesclar sem apagar edições existentes. | **M1B, M3, M7B** |
| **V3-Q6** | **Exclusão de subequipe:** nunca apagar arquivos; diálogo inline obrigatório pergunta para qual equipe ativa ou pasta da organização transferir arquivos, projetos e tarefas (`transfer_subteam_assets_and_delete`), salvando **`display_name_snapshot` legível** (**zero UUID na UI**). | **M1A, M4** |
| **V3-Q7** | **Legados via Atalhos Virtuais:** `user_files_index` ganha `is_virtual_shortcut`, `shortcut_target_path`, `shortcut_target_org_id`, `display_name_snapshot` com trava SQL anti-loop e **resolução do destino físico real ANTES da trava `P7-A`**. | **M1A, M1B, M6** |
| **V3-Q8** | **Metodologia Pai alterada:** comparar `parent.methodology_version > child.derived_from_methodology_version` e exibir banner discreto não destrutivo nos subprojetos derivados. | **M2, M5** |
| **V3-Q9** | **`Pedir Material` cross-subequipe:** RPC `SECURITY DEFINER` `create_studio_material_request_and_task(...)` + trigger em `tasks` sincronizando status/anexo de volta para `organization_requests`. | **M1A, M3, M6** |
| **V3-Q10** | **Transcrição PT-BR Científica:** alinhada a `LiveMeetingSplitWorkspace.tsx`, executando **`whisper-tiny` (ONNX)** em Web Worker sob demanda (aviso `~55 MB` em cache local, WASM single-thread sem exigir COOP/COEP global) + fallback `.srt`/`.vtt`/manual + **comparador *fuzzy* PT-BR científico** ancorado no `roteiro.md`/`glossary` com correção inline em 1 clique. | **M8B** |
| **V3-Q11 / V3-Q12** | **Exportação Adaptativa de Vídeo:** Desktop Electron 35 usa `VideoExportAdapter` IPC + `ffmpeg` local (`desktop/src/main/video-export-ffmpeg.ts`, `ipc.ts`, `preload/index.ts`); Android Capacitor 8 usa WebCodecs/`MediaRecorder` + `@capacitor/filesystem` e `@capacitor/share` (**plugin nativo Kotlin/Media3 explicitamente fora do escopo V4**); Web checa `VideoEncoder.isConfigSupported` **antes de editar** (`mp4-muxer` + OPFS para H.264 ou escolha clara WebM vs. conversor MP4 no navegador). | **M8A** |
| **V3-Q13** | **PDF Híbrido IDV (`jspdf`):** fontes TTF/WOFF da org registradas no VFS do `jspdf`, reuso do tokenizador `[r:...]`/`[b:...]` de `canvas-renderer.ts` como texto vetorial, equações KaTeX em alta resolução e fallback raster só para brilho neon pesado (`glowIntensity > 0.9`). | **M7A** |
| **V3-Q14** | **Autosave Contínuo + Recovery Seguro (PCs Compartilhados):** `src/lib/studio/studio-local-recovery.ts` nasce em **`M1B`**. Snapshot local `< 300ms` + sync Postgres `~2s` (`409 Conflict`). Criptografia **`AES-GCM` 256-bit com `CryptoKey` `extractable: false` persistida por *structured clone* na store `keys` do IndexedDB** (para sobreviver a crash/reload!) + **limpeza total obrigatória (`wipeAllStudioLocalRecovery`) conectada ao logout** em `AurtisticNavbar.tsx` L146 e `SIGNED_OUT`. | **M1B, M3, M5, M8A, M9, M10** |

### 0.3 Fonte Única `ORG_DRIVE_PATHS` (`src/lib/studio/org-drive-paths.ts`)
- Subequipes usam caminho físico imutável **`Equipes/<subteam_id>/`** (exibindo apenas nome legível na UI).
- Pastas oficiais protegidas por **`P7-A`** em `vault-save/route.ts` (exigem `phase = 'aprovado'` ou override auditado): `3 - Comunicação/Roteiros & Propostas`, `3 - Comunicação/Instagram`, `3 - Comunicação/Posters & Panfletos`, `3 - Comunicação/Vídeos` (raiz; `/brutos` livre) e `studio/prontos`.
- Pastas de trabalho livres: `1 - Equipe`, `2 - Administração`, `2 - Administração/Reposição de Materiais`, `3 - Comunicação/Projetos Studio/<slug>-<shortId>/wip`, `3 - Comunicação/Banco de Músicas & Áudio`, `Equipes/<subteam_id>` e `studio/modelos`.

### 0.4 Template Obrigatório de Walkthrough & Checklist de Não-Regressão (`M0–M10`)
Todo Walkthrough ao fim de `Mk` contém:
1. **Arquivos criados/modificados** e resumo objetivo;
2. **Saída real** dos testes de `Mk` + `npm run verify:silent` (`verify:full` no `M10`) + `npm run server:check` (M0, M6, M8A) + `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` (M2–M10);
3. **Checklist de Não-Regressão:** Cofre Org (`200`), Cofre Pessoal, Upload Local, Canvas 2D, 3 Rascunhos/Supervisão, Branches/Diff/Merge, Hierarquia/Owner/`P7-A` (`423`), `/embed/studio` + Temas Claro/Escuro, `0` cards aninhados e `0` `alert`/`prompt`/`confirm`;
4. **Roteiro de Teste Manual (3–5 passos)** + aviso de **HARD STOP**.

---

## 1. Plano de Execução Fatiado — 14 Módulos Curtos (`M0` a `M10`)

---

### Módulo 0 (`M0`) — Hotfix Prioritário: Causa Raiz do `403` no Cofre do Studio

#### Contexto Cold-Start
- **(a) Pré-requisitos:** Nenhum (módulo inicial).
- **(b) Ler primeiro:**
  1. `src/app/(dashboard)/organizacoes/studio-actions.ts` (L685–720 e L945–985)
  2. `servidor/server.js` (L7645–7740)
  3. `src/components/organizacoes/studio/StudioVaultBrowserModal.tsx` (função principal de listagem e UI de erro)
  4. `src/lib/edge-ticket.ts`
- **(c) Decisões fechadas aplicáveis:** A regressão ativa `403` (`IMAGENS (0)`) com o Edge online ocorre por 3 defeitos: `listVaultFolderAction` emite `purpose: 'share'` sem `allowedPrefix`/`allowedPaths` (passos 3 L691–702 e 4 L956–966), rejeitado em `server.js` L7658; e `server.js` L7721 grava `payload.orgSlug` bruto em vez do `cleanOrgSlug` normalizado (L7676–7691). Na correção, usar `purpose: 'vault'` com `readOnly: true` após validar auth + `organization_members`, diferenciando `403`, `503`/offline e pasta vazia na UI sem `alert`/`confirm`.
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `src/app/(dashboard)/organizacoes/studio-actions.ts`
  - `[MODIFY]` `servidor/server.js`
  - `[MODIFY]` `src/components/organizacoes/studio/StudioVaultBrowserModal.tsx`
  - `[NEW]` `tests/test_studio_vault_access_regression.mjs`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node tests/test_studio_vault_access_regression.mjs && npm run server:check && npm run map && npm run verify:silent`
  - Teste manual: Abrir `/labdiv` → Studio → Selecionar Imagem → validar **Cofre da Organização**, **Cofre Pessoal** e **Upload Local**.
  - **HARD STOP** ao concluir.

---

### Módulo 1A (`M1A`) — Isolamento `ShowDeFisica-2025`, Migration 21 & Testes SQL/RLS

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M0` validado.
- **(b) Ler primeiro:**
  1. `supabase/migrations/newsqls/20_org_hierarchy_and_studio_projects.sql`
  2. `tests/sql/test_studio_rls_and_triggers.sql`
  3. `.gitignore` e `.vercelignore`
- **(c) Decisões fechadas aplicáveis:**
  - Mover `/public/ShowDeFisica-2025/` (`1,2 GB`) para `local-seeds/ShowDeFisica-2025/`, adicionar `/public/ShowDeFisica-2025/` ao `.gitignore` e `.vercelignore` e documentar importador com whitelist bloqueando `.exe/.dll/.bank/.ress/.config`.
  - Migration 21 (`21_studio_formats_methodology_and_org_drive.sql`) com: drop/recriação dinâmica de `CHECK`s (`project_type`, `anchor_type` + `'video_timestamp'`, `target` + `'org_drive_entrega'`, `video_timestamp_sec`); colunas `parent_project_id` (+ trigger anti-ciclo `WITH RECURSIVE` & mesma org), `derived_from_methodology_version`, `methodology_json` (`CHECK object`), `methodology_version`, `drive_folder_path`, `video_timeline_payload`, `video_timeline_version`, `hub_post_metadata`, `hub_channel` (`fluxo|arte|logs`); extensão `trg_protect_studio_project_approval` bloqueando mutação dos JSONs e `parent_project_id` em `aprovado` (`423`); `studio_methodology_dimensions` com **2 índices parciais únicos**, status separados (`org_approval_status` e `global_approval_status`), tabela `app_platform_admins` + `is_platform_global_admin()` (zero UUID hardcoded); `user_files_index` com `is_virtual_shortcut`, `shortcut_target_path`, `shortcut_target_org_id`, `display_name_snapshot` + `CHECK` anti-loop; `organization_requests` + RPC `SECURITY DEFINER` `create_studio_material_request_and_task` + trigger `AFTER UPDATE OF status` em `tasks`; RPC `transfer_subteam_assets_and_delete`; `provision_org_drive_folders` (`user_id NOT NULL`); tabela **`edge_health_alert_state`** para cooldown serverless do alerta Edge (`V3-Q1`). **Nota:** `media_storage_mirrors` já existe no Postgres do `HUB LabDiv` — não recriar nesta migration.
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `.gitignore`, `.vercelignore` (e mover `public/ShowDeFisica-2025/` → `local-seeds/ShowDeFisica-2025/`)
  - `[NEW]` `supabase/migrations/newsqls/21_studio_formats_methodology_and_org_drive.sql`
  - `[NEW]` `tests/sql/test_studio_v21_rls.sql`
- **(e) Verificação & Teste Manual:**
  - Comandos: validação SQL em bloco `BEGIN ... ROLLBACK` via `psql "$DATABASE_URL"` (ou validação estática estruturada documentando ambiente), `npm run map && npm run verify:silent`
  - Teste manual: conferir via `git status` que `public/ShowDeFisica-2025/` não está mais em `public/`.
  - **HARD STOP** ao concluir.

---

### Módulo 1B (`M1B`) — Contratos TS (`ORG_DRIVE_PATHS`, Metodologia) & Recovery Cifrado (`AES-GCM`) c/ Wipe no Logout

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M1A` validado.
- **(b) Ler primeiro:**
  1. `src/components/organizacoes/studio/types.ts`
  2. `src/lib/studio/studio-projects.ts` (ou equivalente listado no `CODE_MAP.md`)
  3. `src/components/dashboard/AurtisticNavbar.tsx` (entorno de `signOut`, L140–160)
  4. `supabase/migrations/newsqls/21_studio_formats_methodology_and_org_drive.sql`
- **(c) Decisões fechadas aplicáveis:**
  - `src/lib/studio/org-drive-paths.ts`: fonte única `ORG_DRIVE_PATHS` + `resolveVirtualShortcutPath()` pré-`P7-A`.
  - `src/lib/studio/methodology-schema.ts` + `hub-methodology-kit.ts`: 3 Essenciais + 6 Recomendadas + gerador `generatePublicProposalMarkdown()` + sugestões pedagógicas compartilhadas com `/enviar`.
  - `src/lib/studio/studio-local-recovery.ts` (`V3-Q14` movido para `M1B`): IndexedDB `aurtistic_studio_recovery_v1` com stores `keys`, `snapshots` e `edge_sync_queue`. Gera `CryptoKey` `AES-GCM` 256-bit com **`extractable: false` persistido via *structured clone* na store `keys`** (sobrevive a crash/reload!) e grava snapshots cifrados por `(userId, projectId)`. Chamar `wipeAllStudioLocalRecovery()` obrigatoriamente no `signOut` (`AurtisticNavbar.tsx` + listener `SIGNED_OUT`) limpando `keys`, `snapshots` e fila.
- **(d) Arquivos a criar/alterar:**
  - `[NEW]` `src/lib/studio/org-drive-paths.ts`
  - `[NEW]` `src/lib/studio/methodology-schema.ts`
  - `[NEW]` `src/lib/studio/hub-methodology-kit.ts`
  - `[NEW]` `src/lib/studio/studio-local-recovery.ts`
  - `[MODIFY]` `src/components/organizacoes/studio/types.ts`, `src/components/dashboard/AurtisticNavbar.tsx`
  - `[NEW]` `tests/test_studio_methodology_schema.mjs`, `tests/test_studio_local_recovery.mjs`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node tests/test_studio_methodology_schema.mjs && node tests/test_studio_local_recovery.mjs && npm run map && npm run verify:silent`
  - Teste manual: fazer login/logout e verificar no DevTools → Application → IndexedDB que a store `aurtistic_studio_recovery_v1` é esvaziada no logout.
  - **HARD STOP** ao concluir.

---

### Módulo 2 (`M2`) — `Modo Simples` ↔ `Modo Complexo`, UI Plana (`audit-card-nesting`), `Sync HUB` & Seletor de Etapas

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M1B` validado.
- **(b) Ler primeiro:**
  1. `scripts/audit-card-nesting.mjs`
  2. `src/components/organizacoes/studio/StudioLauncherView.tsx`
  3. `src/components/organizacoes/studio/StudioProjectShellView.tsx`
  4. `src/components/embed/EmbedAuthBridge.tsx` e `/home/stangorlini/HUB LabDiv/src/components/aurtistic/AurtisticOrgEmbedFrame.tsx`
- **(c) Decisões fechadas aplicáveis:**
  - Atualizar `scripts/audit-card-nesting.mjs` adicionando flags `--scope=studio` e `--fail-on-error` (`process.exit(1)` em dark hardcoded ou card-in-card).
  - Toggle persistente `Modo Simples` (≤ 3 ações por tela, linguagem humana, *empty state* guiado) ↔ `Modo Complexo` preservando estado na alternância.
  - Zero cards aninhados; fluxo vertical; isolamento total `scope="personal"` (3 rascunhos pessoais separados dos da org; clicar abre edição direta).
  - `StudioProjectStagePicker.tsx`: 4 etapas verticais ↔ 5 fases Postgres, bloqueio em `aprovado`, Árvore de Derivados (`+ Derivar novo formato`) + banner não destrutivo de metodologia pai atualizada (`V3-Q8`).
  - `HUB_THEME_SYNC` via `postMessage` (`AurtisticOrgEmbedFrame.tsx` → `EmbedAuthBridge.tsx` com allowlist `event.origin`).
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `scripts/audit-card-nesting.mjs`
  - `[NEW]` `src/components/organizacoes/studio/StudioModeContext.tsx`, `StudioProjectStagePicker.tsx`
  - `[MODIFY]` `StudioLauncherView.tsx`, `StudioProjectShellView.tsx`, `OrganizationPostStudio.tsx`, `src/components/embed/EmbedAuthBridge.tsx`
  - `[MODIFY]` `/home/stangorlini/HUB LabDiv/src/components/aurtistic/AurtisticOrgEmbedFrame.tsx`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`
  - Teste manual: alternar `Modo Simples` ↔ `Modo Complexo` sem perder texto, testar Studio Pessoal isolado e alternar Claro/Escuro no HUB verificando o iframe `/embed/studio`.
  - **HARD STOP** ao concluir.

---

### Módulo 3 (`M3`) — Fase 1 Guiada: 1 Objetivo por Vez, 3 Essenciais / 6 Recomendadas, Autosave Contínuo & Pedidos → Tasks

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M2` validado.
- **(b) Ler primeiro:**
  1. `src/components/organizacoes/studio/StudioProjectIdeaPanel.tsx`
  2. `src/app/(dashboard)/organizacoes/studio-projects-actions.ts`
  3. `src/lib/studio/methodology-schema.ts` e `src/lib/studio/studio-local-recovery.ts`
- **(c) Decisões fechadas aplicáveis:**
  - Layout vertical plano (0 cards aninhados), acordeão exclusivo (1 objetivo aberto por vez), 3 Essenciais (*Como*, *Formato*, *Recursos*) + meta 6 Recomendadas + sugestões pedagógicas + dimensão personalizada (*"Sugerir para a org"*).
  - `Acessar Drive` e `Pedir Material` (diálogo inline chamando RPC `create_studio_material_request_and_task` — zero `prompt()`).
  - Aviso suave `Q7` se faltar essencial; **todos** os campos e botões da Etapa 1 desabilitados quando `phase === 'aprovado'` (`423`).
  - Autosave contínuo 2 níveis via `studio-local-recovery.ts` (IndexedDB < 300ms + Postgres ~2s com lock `expectedMethodologyVersion` `409 Conflict`).
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `src/components/organizacoes/studio/StudioProjectIdeaPanel.tsx`
  - `[MODIFY]` `src/app/(dashboard)/organizacoes/studio-projects-actions.ts`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run verify:silent`
  - Teste manual: adicionar 2 objetivos, preencher essenciais observando o contador ao vivo, criar um pedido via `Pedir Material`, recarregar a página validando persistência/recovery e verificar bloqueio em projeto `aprovado`.
  - **HARD STOP** ao concluir.

---

### Módulo 4 (`M4`) — Painel Administrativo Unificado (`/admin`) + Transferência de Subequipes (`V3-Q6`)

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M1A`, `M2` e `M3` validados.
- **(b) Ler primeiro:**
  1. `src/components/dashboard/AurtisticNavbar.tsx`
  2. `src/components/organizacoes/OrganizationHierarchyPanel.tsx`
  3. `src/app/(dashboard)/organizacoes/hierarchy-actions.ts`
- **(c) Decisões fechadas aplicáveis:**
  - Entrada `Painel Administrativo` no menu da foto de perfil visível apenas para Org Admins/Owners ou `is_platform_global_admin()`.
  - `/admin` reutiliza `OrganizationHierarchyPanel.tsx` diretamente (zero duplicação), adiciona curadoria `org_approval_status` / `global_approval_status` (sem UUID hardcoded) e diálogo inline obrigatório de **Transferência de Arquivos & Tarefas (`transfer_subteam_assets_and_delete`)** ao excluir subequipe, gravando `display_name_snapshot` legível sem apagar nenhum arquivo e sem jogar silenciosamente para `subteams[0]`.
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `src/components/dashboard/AurtisticNavbar.tsx`
  - `[NEW]` `src/app/(dashboard)/admin/page.tsx`, `src/components/admin/UnifiedAdminPanelClient.tsx`, `src/app/(dashboard)/admin/actions.ts`
  - `[MODIFY]` `src/components/organizacoes/OrganizationHierarchyPanel.tsx`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`
  - Teste manual: abrir menu do avatar → `Painel Administrativo`, aprovar dimensão na Org/Global e simular transferência de subequipe no painel.
  - **HARD STOP** ao concluir.

---

### Módulo 5 (`M5`) — Fase 2: `proposta.md` Unificada, Modo Simples/Complexo & Overleaf LaTeX (`katex`)

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M1B` e `M3` validados.
- **(b) Ler primeiro:**
  1. `src/components/organizacoes/studio/StudioScriptWorkbench.tsx`
  2. `src/app/(dashboard)/organizacoes/studio-docs-actions.ts`
  3. `package.json` (`fflate` já instalado)
- **(c) Decisões fechadas aplicáveis:**
  - Unificar `proposta.md` sem sobrescrever edições manuais (diff / branch `sync/proposta`).
  - No `Modo Simples`: ocultar jargão de branches mantendo salvamento contínuo (`studio-local-recovery.ts`). **Nunca exibir sintaxe LaTeX (`\section{}`/`$$`) em projetos não-`latex`.**
  - Instalar `katex` (MIT) carregado via `next/dynamic` (`ssr: false`, `trust: false`, `throwOnError: false`) para `StudioLatexDocumentEditor.tsx`: botões guiados para iniciantes, preview A4 ao vivo (abas no `375px`), exportação PDF A4 (`@media print` / Electron `printToPDF`) e `.zip` Overleaf via `fflate`.
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `package.json` (`katex` + `@types/katex`), `StudioScriptWorkbench.tsx`, `studio-docs-actions.ts`
  - `[NEW]` `src/components/organizacoes/studio/StudioLatexDocumentEditor.tsx`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`
  - Teste manual: abrir projeto comum (confirmar ausência de LaTeX), abrir projeto `latex`, digitar equação vendo prévia A4 ao vivo e baixar `.zip`.
  - **HARD STOP** ao concluir.

---

### Módulo 6 (`M6`) — Drive Pré-Montado, `server.js` Seguro, Fila Offline + E-mail Admin (`V3-Q1`) & Trava `P7-A`

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M0`, `M1A` e `M1B` validados.
- **(b) Ler primeiro:**
  1. `src/lib/studio/org-drive-paths.ts`
  2. `servidor/server.js` (rotas `/api/tenant/mkdir` / upload / list)
  3. `src/app/api/studio/vault-save/route.ts`
  4. `src/app/api/feedback/route.ts` (padrão `nodemailer`)
- **(c) Decisões fechadas aplicáveis:**
  - `org-drive-actions.ts`: provisiona os 3 pilares + `Equipes/<subteam_id>/` + atalhos virtuais (`V3-Q7`).
  - `servidor/server.js`: `POST /api/tenant/mkdir` idempotente com guarda anti-traversal (`normalizeTenantRelPath` + `resolveSafeChildPath`).
  - `POST /api/system/edge-health-alert`: valida `<EDGE_URL>/health` server-side, usa tabela **`edge_health_alert_state` no Postgres** para cooldown anti-spam de 20 min e envia e-mail via `nodemailer` (`EMAIL_USER`/`EMAIL_PASS`) alertando tomada inteligente + retorno online.
  - `vault-save/route.ts`: resolve atalhos virtuais antes da trava `P7-A` usando `ORG_DRIVE_PATHS` e drena fila `studio_edge_sync_queue` quando online.
- **(d) Arquivos a criar/alterar:**
  - `[NEW]` `src/app/(dashboard)/organizacoes/org-drive-actions.ts`, `src/app/api/system/edge-health-alert/route.ts`, `src/components/organizacoes/studio/StudioProjectDriveDrawer.tsx`, `tests/test_studio_drive_provisioning.mjs`
  - `[MODIFY]` `servidor/server.js`, `src/app/api/studio/vault-save/route.ts`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node tests/test_studio_drive_provisioning.mjs && npm run server:check && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`
  - Teste manual: navegar pelas pastas pré-montadas no Studio e simular falha offline verificando listagem cacheada/fila.
  - **HARD STOP** ao concluir.

---

### Módulo 7A (`M7A`) — Canvas (`1440px`, Poster A3/A4, Panfleto/Trifold) & PDF Híbrido `jspdf` com Fontes IDV

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M2` e `M6` validados.
- **(b) Ler primeiro:**
  1. `src/components/organizacoes/studio/StudioCanvasStage.tsx` (remover `1080` hardcoded em L552, L797, L983–984)
  2. `src/lib/studio/canvas-renderer.ts`
  3. `src/lib/studio/studio-exporter.ts`
  4. `src/lib/org-brand-tokens.ts`
- **(c) Decisões fechadas aplicáveis:**
  - Substituir `1080` hardcoded por `canonicalWidth`/`canonicalHeight` com **teto seguro `1440px`** no maior lado durante edição (protege `canvasRef` + `brushOverlayRef`).
  - Suportar Retrato/Paisagem, tamanho customizado (`mm`/`cm`/`px`), Poster A3/A4, Panfleto Frente/Verso + Dobra Trifold com **ocultação obrigatória de guias de sangria/dobra** no export.
  - **PDF Híbrido `jspdf` (`V3-Q13`):** registrar fontes TTF/WOFF da org no VFS (`addFileToVFS`/`addFont`), reusar tokenizador `[r:...]`/`[b:...]` de `canvas-renderer.ts` como texto vetorial colorido, KaTeX nítido e rasterizar só brilho neon pesado (`glowIntensity > 0.9`). Desabilitar Slide 2 em formatos de página única (`insta_imagem`, `poster`).
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `StudioCanvasStage.tsx`, `StudioWorkspaceView.tsx`, `src/lib/studio/studio-exporter.ts`, `src/lib/studio/canvas-renderer.ts`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run verify:silent`
  - Teste manual: abrir Canvas em formato `panfleto` e `poster`, alternar Retrato/Paisagem, Trifold, tamanho customizado e exportar PDF selecionável verificando ausência das linhas-guia.
  - **HARD STOP** ao concluir.

---

### Módulo 7B (`M7B`) — Integração Real HUB `/enviar` (`Fluxo`/`Arte`/`Logs`), 21 Blocos & Dual-Write Cloudinary/Edge

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M1B`, `M3` e `M7A` validados.
- **(b) Ler primeiro:**
  1. `/home/stangorlini/HUB LabDiv/src/app/enviar/schema.ts`
  2. `/home/stangorlini/HUB LabDiv/src/app/actions/media.ts` e `src/app/enviar/components/DiagrammerLayout.tsx`
  3. `/home/stangorlini/HUB LabDiv/src/app/api/iniciativas/publish-studio-post/route.ts` e `src/components/aurtistic/AurtisticOrgEmbedFrame.tsx`
  4. `src/lib/studio/hub-methodology-kit.ts`
- **(c) Decisões fechadas aplicáveis:**
  - `StudioHubPostComposer.tsx`: seletor **`Fluxo | Arte | Logs`**, 1 único botão `+ Adicionar Bloco` em 2 grupos (13 Mídia + 8 Pedagógico = 21 blocos reais editáveis), `⚡ Puxar da Metodologia` não destrutivo e gaveta de sugestões pedagógicas compartilhada com o `/enviar` do HUB.
  - Dual-Write sem bater no limite `4,5 MB` da Vercel (`V3-Q4`): `POST /api/studio/hub-media-signature` emite assinatura para upload direto Browser → Cloudinary (`tag: studio_draft_pending`) + cópia chunked direta no Edge, registrando na tabela **já existente** `public.media_storage_mirrors` do HUB. Limpeza de órfãs (>14 dias) via novo cron `/home/stangorlini/HUB LabDiv/src/app/api/cron/cleanup-studio-orphan-media/route.ts` (`CRON_SECRET`).
  - Publicação híbrida (`V3-Q3`): iframe `/embed/studio` via `postMessage` validado por `event.origin` e standalone via `POST /api/studio/publish-to-hub`, assinando identidade SSO do autor (`email` → `user_id`) no `publishToken` HMAC para feed/moderação ou `/enviar?edit=<id>`.
- **(d) Arquivos a criar/alterar:**
  - `[NEW]` `StudioHubPostComposer.tsx`, `src/app/api/studio/hub-media-signature/route.ts`, `src/app/api/studio/publish-to-hub/route.ts`
  - `[MODIFY]` `/home/stangorlini/HUB LabDiv/src/app/api/iniciativas/publish-studio-post/route.ts`, `AurtisticOrgEmbedFrame.tsx`, `/enviar/components/DiagrammerLayout.tsx`
  - `[NEW]` `/home/stangorlini/HUB LabDiv/src/app/api/cron/cleanup-studio-orphan-media/route.ts`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent` (e `npm run lint` no `HUB LabDiv`)
  - Teste manual: montar post no Studio com `Quiz`, puxar da Metodologia sem apagar o Quiz e testar salvamento como rascunho em `/enviar` na própria conta.
  - **HARD STOP** ao concluir.

---

### Módulo 8A (`M8A`) — Motor de Vídeo 60 FPS, Chunked Upload `250 MB`, `mp4-muxer`/OPFS & Electron FFmpeg

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M1B`, `M6` e `M7A` validados.
- **(b) Ler primeiro:**
  1. `src/components/organizacoes/studio/StudioContext.tsx`
  2. `servidor/server.js` (upload / streaming / CORS)
  3. `desktop/src/main/ipc.ts` e `desktop/src/preload/index.ts`
- **(c) Decisões fechadas aplicáveis:**
  - Isolar playhead/scrub/60 FPS em `useRef` + `requestAnimationFrame` + store local **fora do `StudioContext`**.
  - Edge (`server.js`): upload chunked direto Browser → Edge até `250 MB` / 3 min, CORS `crossOrigin="anonymous"`, HTTP `206` e renovação silenciosa de ticket sem trocar `video.src` durante playback ativo (`V3-Q2`).
  - Timeline (`trimIn < trimOut`, split, áudio de `3 - Comunicação/Banco de Músicas & Áudio`, filtros, legendas) + `studio-local-recovery.ts`.
  - **Exportação (`V3-Q11`/`V3-Q12`):** Electron 35 adiciona **`desktop/src/main/video-export-ffmpeg.ts`** + canal IPC em `desktop/src/main/ipc.ts` e `desktop/src/preload/index.ts`; Android Capacitor 8 usa WebCodecs/`MediaRecorder` + `@capacitor/filesystem` e `@capacitor/share` (**plugin Kotlin/Media3 fora do escopo V4**); Web checa `VideoEncoder.isConfigSupported` **antes de editar** (`mp4-muxer` + OPFS ou escolha WebM / conversor MP4 sob demanda).
- **(d) Arquivos a criar/alterar:**
  - `[NEW]` `src/lib/studio/video-editor-engine.ts`, `src/components/organizacoes/studio/StudioVideoWorkbench.tsx`, `desktop/src/main/video-export-ffmpeg.ts`
  - `[MODIFY]` `package.json` (`mp4-muxer`, `@capacitor/filesystem`, `@capacitor/share`), `servidor/server.js`, `desktop/src/main/ipc.ts`, `desktop/src/preload/index.ts`, `desktop/src/types/`
- **(e) Verificação & Teste Manual:**
  - Comandos: `npm run server:check && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent` (e build de `desktop/`)
  - Teste manual: importar vídeo curto, ajustar `trimIn`/`trimOut`, selecionar trilha do Banco de Músicas, testar preview sem engasgos e exportar vídeo.
  - **HARD STOP** ao concluir.

---

### Módulo 8B (`M8B`) — Transcrição PT-BR Científica (`whisper-tiny`/`.srt`), Comparador Fuzzy & Revisão Fase 4

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M8A` validado.
- **(b) Ler primeiro:**
  1. `src/components/organizacoes/studio/StudioVideoWorkbench.tsx`
  2. `src/components/organizacoes/LiveMeetingSplitWorkspace.tsx` e `src/hooks/useBackgroundSpeechTranscription.ts`
  3. `src/components/organizacoes/studio/StudioReviewApprovalView.tsx`
- **(c) Decisões fechadas aplicáveis:**
  - UX alinhada às atas: Worker `whisper-tiny` ONNX sob demanda (aviso `~55 MB` em cache local, WASM single-thread sem COOP/COEP) + fallback permanente `.srt`/`.vtt`/manual + **comparador *fuzzy* PT-BR científico** ancorado no `roteiro.md`/`glossary` com correção inline em 1 clique.
  - Fase 4 (`StudioReviewApprovalView.tsx`): transição sequencial estrita (`sugestao → elaboracao → criacao → revisao → aprovado`), restringir `elaboracao → criacao`, `revisao → aprovado` e `Devolver para Ajustes` a papéis revisores (`leader`/`admin`), parecer obrigatório + escolha de destino na devolução, comentários por `video_timestamp_sec`, Override Auditado `P7-A` no Modo Complexo e checklist pedagógico automático.
- **(d) Arquivos a criar/alterar:**
  - `[NEW]` `src/lib/studio/video-transcription-worker.ts`, `src/lib/studio/ptbr-scientific-diff.ts`, `tests/test_studio_video_timeline.mjs`
  - `[MODIFY]` `StudioVideoWorkbench.tsx`, `StudioReviewApprovalView.tsx`, `studio-projects-actions.ts`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node tests/test_studio_video_timeline.mjs && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`
  - Teste manual: acionar `Transcrever fala` (ou `.srt`), revisar termos científicos corrigidos, adicionar comentário por timestamp e testar `Devolver para Ajustes` + aprovação.
  - **HARD STOP** ao concluir.

---

### Módulo 9 (`M9`) — Performance & Estabilidade do Editor de Vídeo

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M8B` validado.
- **(b) Ler primeiro:**
  1. `src/lib/studio/video-editor-engine.ts`
  2. `src/components/organizacoes/studio/StudioVideoWorkbench.tsx`
  3. `src/lib/studio/studio-local-recovery.ts`
- **(c) Decisões fechadas aplicáveis:** Proxies `480p`/`720p` sob demanda + Cache LRU IndexedDB (`150 MB`, `video-cache.ts`), liberação estrita de `VideoFrame`/`ImageBitmap`/`ObjectURL`, Web Workers/`OffscreenCanvas`, **Error Boundary isolado para o Vídeo** + recuperação automática via `studio-local-recovery.ts` + rebaixamento dinâmico de preview quando houver *dropped frames*.
- **(d) Arquivos a criar/alterar:**
  - `[NEW]` `src/lib/studio/video-cache.ts`, `src/components/organizacoes/studio/StudioEngineErrorBoundary.tsx`
  - `[MODIFY]` `StudioVideoWorkbench.tsx`, `video-editor-engine.ts`
- **(e) Verificação & Teste Manual:**
  - Comandos: `node tests/test_studio_video_timeline.mjs && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`
  - Teste manual: simular crash no preview de vídeo e verificar recovery da timeline sem derrubar o Studio.
  - **HARD STOP** ao concluir.

---

### Módulo 10 (`M10`) — Code Splitting Geral, Resiliência Edge Offline & Verificação Final

#### Contexto Cold-Start
- **(a) Pré-requisitos:** `M9` validado (todos os anteriores concluídos).
- **(b) Ler primeiro:**
  1. `src/components/organizacoes/studio/OrganizationPostStudio.tsx`
  2. `src/components/organizacoes/studio/StudioEngineErrorBoundary.tsx`
  3. `src/lib/studio/studio-local-recovery.ts` e `tests/verify_theme_and_tour.mjs`
- **(c) Decisões fechadas aplicáveis:**
  - `next/dynamic` (`ssr: false`) nos 4 motores pesados (`Canvas`, `LaTeX`, `HUB Composer`, `Vídeo`) + `StudioEngineErrorBoundary` isolado em cada motor.
  - Retry exponencial central para `403`/`503`/offline + dreno automático da fila IndexedDB + virtualização de pastas extensas do Drive e histórico.
  - Validação completa em todos os temas Claro/Escuro, zero cards aninhados e zero `alert`/`prompt`/`confirm`.
- **(d) Arquivos a criar/alterar:**
  - `[MODIFY]` `OrganizationPostStudio.tsx`, `StudioContext.tsx`, `StudioProjectDriveDrawer.tsx`, `.context/ACTIVE_STATE.md`
- **(e) Verificação Final & Entrega:**
  - Comandos: `node tests/test_studio_vault_access_regression.mjs && node tests/test_studio_methodology_schema.mjs && node tests/test_studio_local_recovery.mjs && node tests/test_studio_drive_provisioning.mjs && node tests/test_studio_video_timeline.mjs && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run verify:full`
  - Conferir 0 ocorrências de `window.alert`/`prompt`/`confirm` em `src/components/organizacoes/studio/` e `src/app/(dashboard)/admin/`.
  - **HARD STOP** ao concluir e entregar Walkthrough Final `M10`.

---

## 2. Prompt Curto de Arranque (Copiar e Colar em Nova Conversa Limpa)

```text
Leia `.context/ACTIVE_STATE.md`, `docs/PLANO_STUDIO_V2_EVOLUTION_V4.md` (apenas o módulo `<Mk>` atual e a Seção 0) e `docs/TASKS_STUDIO_V2_EVOLUTION_V4.md`.

Execute EXCLUSIVAMENTE o módulo `<Mk>`.

Regras obrigatórias ao finalizar `<Mk>`:
1. Rode os testes de `<Mk>`, `npm run verify:silent` (`verify:full` no M10), `npm run server:check` (se tocar em `servidor/server.js`), `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` (em UI a partir de M2) e `npm run map` (se criar arquivos).
2. Atualize `.context/ACTIVE_STATE.md` (máx. 30 linhas) e marque as tarefas de `<Mk>` em `docs/TASKS_STUDIO_V2_EVOLUTION_V4.md`.
3. Entregue o Walkthrough de `<Mk>`, o Checklist de Não-Regressão e 3–5 passos de teste manual.
4. HARD STOP: pare completamente após entregar `<Mk>` e aguarde minha validação explícita antes de iniciar o próximo módulo.
```
