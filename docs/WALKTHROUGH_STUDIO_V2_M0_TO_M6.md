# Walkthrough Completo — HUB Studio 2.0 (`M0` até `M6`)

**Referências do Plano:** [PLANO_STUDIO_V2_EVOLUTION_V4.md](file:///home/stangorlini/Aurtistic/docs/PLANO_STUDIO_V2_EVOLUTION_V4.md) · [TASKS_STUDIO_V2_EVOLUTION_V4.md](file:///home/stangorlini/Aurtistic/docs/TASKS_STUDIO_V2_EVOLUTION_V4.md) · [ACTIVE_STATE.md](file:///home/stangorlini/Aurtistic/.context/ACTIVE_STATE.md)  
**Última verificação executada:** `2026-11-27` (`verify:silent`, `server:check`, `audit-card-nesting --scope=studio`, e as 8 suítes Node `M0–M6` executadas após todas as alterações).

> [!NOTE]
> Este documento cobre **exclusivamente** as alterações e entregáveis dos módulos **`M0` a `M6`** do Plano V4 (nos repositórios `Aurtistic` e `HUB LabDiv`). Alterações anteriores de V1 (Migration 20 / Workspace colaborativo inicial) e infraestrutura geral do aplicativo desktop/PWA fora de `M0–M6` não pertencem a este escopo.

---

## 1. Visão Geral & Matriz de Progresso (`M0` → `M6`)

| Módulo | Título | Status | Principais Entregas Verificadas |
| :--- | :--- | :---: | :--- |
| **M0** | Hotfix `403` no Cofre do Studio | ✅ Concluído | `purpose: 'vault'` + `readOnly: true` em `listVaultFolderAction`, `cleanOrgSlug` normalizado em `server.js`, UI diferenciando `403`/`503`/vazio sem `alert`/`confirm`. |
| **M1A** | Isolamento `ShowDeFisica-2025`, Migration 21 & Testes SQL | ✅ Concluído | Acervo legado movido para `local-seeds/ShowDeFisica-2025/` (fora do Git/Vercel), política de whitelist segura, Migration 21 (`1549L`) + `tests/sql/test_studio_v21_rls.sql` (`685L`). |
| **M1B** | Contratos TS & Recovery Local Cifrado (`AES-GCM`) | ✅ Concluído | `org-drive-paths.ts` (`ORG_DRIVE_PATHS`), `methodology-schema.ts`, `hub-methodology-kit.ts`, `studio-local-recovery.ts` (`AES-GCM` `extractable: false`) e wipe no logout (`AurtisticNavbar.tsx`, `client-cache-cleanup.ts`, `EmbedAuthBridge.tsx`). |
| **M2** | `Modo Simples` ↔ `Modo Complexo`, UI Plana & `HUB_THEME_SYNC` | ✅ Concluído | Flags `--scope=studio --fail-on-error` no auditor, `StudioModeContext.tsx`, `StudioLauncherView.tsx` + `StudioImagePanel.tsx` + `StudioElementsGallery.tsx` (isolamento `scope="personal"`), `StudioProjectStagePicker.tsx`, `StudioProjectShellView.tsx`, `OrganizationPostStudio.tsx` e `HUB_THEME_SYNC` (`AurtisticOrgEmbedFrame.tsx` ↔ `EmbedAuthBridge.tsx`). |
| **M3** | Fase 1 Guiada, Autosave Contínuo & Pedidos → Tasks | ✅ Concluído | `StudioProjectIdeaPanel.tsx` plano (1 objetivo por vez, 3 Essenciais + 6 Recomendadas, sugestões org), `studio-projects-actions.ts` (`createStudioMaterialRequestAction`, `suggestOrgMethodologyDimensionAction`, lock `409`), trava `aprovado`. |
| **M4** | Painel Administrativo Unificado (`/admin`) + Transferência `V3-Q6` | ✅ Concluído | Entrada condicional em `AurtisticNavbar.tsx`, `/admin` em `Navbar.tsx` (`PRIVATE_PREFIXES`), rota `/admin` (`UnifiedAdminPanelClient.tsx` + `admin/actions.ts`), reuso de `OrganizationHierarchyPanel.tsx` + `hierarchy-actions.ts`, curadoria Org/Global e transferência segura de subequipe (`display_name_snapshot`). |
| **M5** | Fase 2: `proposta.md` Unificada, Modo Simples & Overleaf LaTeX | ✅ Concluído | `proposta-sync.ts` (`T9` anti-sobrescrita + branch única), `studio-docs-actions.ts`, `StudioScriptWorkbench.tsx` + modais/drawers adaptados a `isSimple` e `enableLatex=false`, `StudioLatexDocumentEditor.tsx` (`katex` `trust: false`, `next/dynamic`), CSS `@media print` A4 (`globals.css`) e IPC `printLatexPdf` no Electron (`ipc.ts`, `preload/index.ts`, `native-bridge.ts`). |
| **M6** | Drive Pré-Montado, `server.js` Seguro, Alerta Edge & Trava `P7-A` | ✅ Concluído *(Hard Stop)* | `org-drive-actions.ts` + `org-drive-tree.ts` (3 Pilares + `Equipes/<id>` sem UUID na UI + atalhos `V3-Q7`), `POST /api/tenant/mkdir` anti-traversal/anti-symlink, `POST /api/system/edge-health-alert` (cooldown 20 min + e-mail), `StudioProjectDriveDrawer.tsx` integrado ao `StudioOrgProjectsHub.tsx` e `StudioProjectShellView.tsx`, `saveToOrgVaultAction` (`studio-exporter.ts`) e trava `P7-A` unificada em `vault-save/route.ts`. |

> [!IMPORTANT]
> **Pendência Operacional Remota (Supabase):** Conforme registrado em [ACTIVE_STATE.md](file:///home/stangorlini/Aurtistic/.context/ACTIVE_STATE.md), as Migrations `20_org_hierarchy_and_studio_projects.sql` e `21_studio_formats_methodology_and_org_drive.sql` ainda precisam ser aplicadas no Postgres remoto do Supabase com `DATABASE_URL` (junto com a execução de `tests/sql/test_studio_v21_rls.sql`).

---

## 2. Arquitetura Consolidada (`M0`–`M6`)

```mermaid
flowchart TD
    HUB["HUB LabDiv iframe<br/>(AurtisticOrgEmbedFrame)"] -->|"HUB_THEME_SYNC postMessage<br/>(origin allowlist)"| BRIDGE["EmbedAuthBridge.tsx"]
    BRIDGE --> STUDIO["OrganizationPostStudio / Modo Simples & Complexo"]
    STUDIO -->|"Fase 1: 3 Essenciais + 6 Rec."| IDEA["StudioProjectIdeaPanel.tsx"]
    STUDIO -->|"Fase 2: proposta.md / LaTeX"| WORK["StudioScriptWorkbench + StudioLatexDocumentEditor"]
    STUDIO -->|"Drive & Cofre"| DRAWER["StudioProjectDriveDrawer + StudioVaultBrowserModal"]
    WORK -->|"Exportar PDF A4 (Desktop)"| IPC["Electron IPC aurtistic:printLatexPdf"]
    NAV["AurtisticNavbar.tsx<br/>(/admin + Logout Wipe)"] --> ADMIN["/admin UnifiedAdminPanelClient"]

    IDEA -->|"Snapshot <300ms (AES-GCM)"| IDB["IndexedDB aurtistic_studio_recovery_v1<br/>(keys / snapshots / edge_sync_queue)"]
    WORK -->|"Snapshot <300ms (AES-GCM)"| IDB
    DRAWER -->|"Fila offline cifrada"| IDB
    NAV -->|"SIGNED_OUT / signOut"| IDB

    IDEA -->|"Sync ~2s (409 lock) / Pedir Material"| SUPA[("Supabase Postgres<br/>(Migration 20 + 21 + RLS)")]
    ADMIN -->|"Hierarquia, Curadoria & V3-Q6"| SUPA
    DRAWER -->|"vault-save (Atalhos V3-Q7 + P7-A)"| SAVE["/api/studio/vault-save"]
    SAVE -->|"Valida phase & audit log"| SUPA
    SAVE -->|"Ticket HMAC"| EDGE["servidor/server.js<br/>(POST /api/tenant/mkdir + list + upload)"]
    DRAWER -->|"Fallback 503"| ALERT["/api/system/edge-health-alert<br/>(probe /health + cooldown 20m + Nodemailer)"]
    ALERT --> SUPA
```

---

## 3. Walkthrough Detalhado por Módulo

### 3.1 Módulo `M0` — Hotfix Prioritário: Causa Raiz do `403` no Cofre do Studio

- **Problema raiz:** Ao abrir o seletor de mídias do Cofre da Organização no Studio com o daemon Edge online, ocorria erro `403` (`IMAGENS (0)`) por duas falhas combinadas:
  1. `listVaultFolderAction` emitia tickets com `purpose: 'share'` sem `allowedPrefix`/`allowedPaths`, rejeitados pela validação em `servidor/server.js`.
  2. Em `servidor/server.js`, `req.tenant.orgSlug` precisava receber `cleanOrgSlug` normalizado (incluindo normalização `showdefisica`/`show-de-fisica` → `show-da-fisica` e lookup `KNOWN_ORGS`), mantendo bloqueio estrito de escrita quando `readOnly: true`.
- **Alterações exatas por arquivo:**
  - [studio-actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/organizacoes/studio-actions.ts#L646-L1020) — `listVaultFolderAction`: valida sessão e vínculo em `organization_members`, emite tickets assinados com `purpose: 'vault'` e `readOnly: true` nos fluxos de atalho e listagem da org, e preserva fallback seguro para `user_files_index` quando o Edge retorna `404`.
  - [server.js](file:///home/stangorlini/Aurtistic/servidor/server.js#L7653-L7745) — `verifyTenantTicket`: mantém bloqueio `403` para `public_media`/`share` sem prefixo, normaliza `cleanOrgSlug`, grava `req.tenant.orgSlug: scopeType === 'org' ? cleanOrgSlug : null` e aplica `isReadOnlyTicket = Boolean(payload.readOnly || purpose === 'public_media')`.
  - [StudioVaultBrowserModal.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioVaultBrowserModal.tsx) — Estados explícitos de erro `403` (acesso negado), `503`/offline e pasta vazia; uso exclusivo de tokens de tema (`bg-surface`, `text-fg`, `border-border-subtle`) e zero `window.alert`/`window.confirm`.
  - [test_studio_vault_access_regression.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_vault_access_regression.mjs) — Validação estática dos contratos e teste de integração HTTP real contra `servidor/server.js` (6 cenários).

---

### 3.2 Módulo `M1A` — Isolamento `ShowDeFisica-2025`, Migration 21 & Testes SQL/RLS

- **Alterações de isolamento e build:**
  - Diretório de acervo bruto (~1,2 GB) movido de `/public/ShowDeFisica-2025/` para `local-seeds/ShowDeFisica-2025/`.
  - [.gitignore](file:///home/stangorlini/Aurtistic/.gitignore) e [.vercelignore](file:///home/stangorlini/Aurtistic/.vercelignore) atualizados para ignorar `/public/ShowDeFisica-2025/` e `/local-seeds/` (mantendo `local-seeds/README.md` versionado).
  - [local-seeds/README.md](file:///home/stangorlini/Aurtistic/local-seeds/README.md) — Documenta a política de importação com **whitelist estrita** por extensão/MIME mapeada para `ORG_DRIVE_PATHS` e rejeição obrigatória de executáveis e runtimes do SoundShow/Unity (`.exe`, `.dll`, `.bank`, `.ress`, `.config`, `.assets`, `.resource`, `SoundShow_Data/`, `MonoBleedingEdge/`, `Programa usado/`).
- **Schema, Triggers, RPCs e RLS (`Migration 21`):**
  - [21_studio_formats_methodology_and_org_drive.sql](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/21_studio_formats_methodology_and_org_drive.sql) (`1549` linhas):
    - **`app_platform_admins` + `is_platform_global_admin()`**: governança global sem nenhum UUID hardcoded (política `SELECT` apenas para o próprio usuário ou admin global; escrita restrita a `service_role`/SQL operacional).
    - **Drop e recriação dinâmica de `CHECK`s da Migration 20**: expande `studio_projects.project_type` (`post`, `roteiro`, `campanha`, `proposta`, `insta_imagem`, `insta_carrossel`, `poster`, `panfleto`, `post_hub`, `video`, `latex`), `studio_project_comments.anchor_type` (adiciona `'video_timestamp'` + coluna `video_timestamp_sec`), e `studio_publish_audit_log.target` (adiciona `'org_drive_entrega'`).
    - **Colunas Studio 2.0 em `studio_projects`**: `parent_project_id` (trigger anti-ciclo `WITH RECURSIVE` + mesma organização), `derived_from_methodology_version`, `methodology_json` (`CHECK` objeto), `methodology_version`, `drive_folder_path`, `video_timeline_payload`, `video_timeline_version`, `hub_post_metadata`, `hub_channel` (`fluxo|arte|logs`).
    - **Extensão da trava `trg_protect_studio_project_approval` (`423`)**: bloqueia mutação de `methodology_json`, `video_timeline_payload`, `hub_post_metadata` e `parent_project_id` quando `phase = 'aprovado'`.
    - **`studio_methodology_dimensions`**: catálogo extensível com 2 índices parciais únicos e status separados (`org_approval_status` e `global_approval_status`).
    - **Atalhos Virtuais Anti-Loop (`V3-Q7`) em `user_files_index`**: `is_virtual_shortcut`, `shortcut_target_path`, `shortcut_target_org_id`, `display_name_snapshot` + `CHECK` anti-loop.
    - **Pedidos Cross-Subequipe (`V3-Q9`)**: `organization_requests`, RPC `SECURITY DEFINER` `create_studio_material_request_and_task(...)` e trigger `AFTER UPDATE OF status` em `tasks` sincronizando conclusão/anexo de volta ao pedido.
    - **Transferência Segura de Subequipes (`V3-Q6`)**: RPC `transfer_subteam_assets_and_delete` preservando arquivos e gravando `display_name_snapshot` legível.
    - **Provisionamento & Cooldown Edge (`V3-Q1`)**: `provision_org_drive_folders` (`user_id NOT NULL`) e tabela `edge_health_alert_state` (sem recriar `media_storage_mirrors`, que já existe no `HUB LabDiv`).
  - [test_studio_v21_rls.sql](file:///home/stangorlini/Aurtistic/tests/sql/test_studio_v21_rls.sql) (`685` linhas) — Suíte de integridade estrutural, triggers e RLS executável dentro de `BEGIN ... ROLLBACK`.

---

### 3.3 Módulo `M1B` — Contratos TypeScript & Recovery Local Cifrado (`AES-GCM`)

- **Contratos & Modelos:**
  - [org-drive-paths.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/org-drive-paths.ts) (`439` linhas) — Fonte única `ORG_DRIVE_PATHS` e `ORG_DRIVE_CANONICAL_FOLDERS` alinhada à Migration 21; separa `ORG_DRIVE_P7A_PROTECTED_FOLDERS` e `ORG_DRIVE_P7A_EXEMPT_SUBPATHS` (`Vídeos/brutos` livre) de `ORG_DRIVE_FREE_WORK_FOLDERS`; implementa `isSafeOrgDrivePath()`, `buildSubteamDrivePath()`, `buildStudioProjectDrivePath()`, `isP7AProtectedDrivePath()` e `resolveVirtualShortcutPath()` (profundidade máx. 1, detecção de loop/cadeia antes da `P7-A`).
  - [methodology-schema.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/methodology-schema.ts) (`896` linhas) — Define as **3 Essenciais** (*Como*, *Formato*, *Recursos*) e **6 Recomendadas**, `parseProjectMethodology()` (retrocompatível com projetos da Migration 20), `computeMethodologyCompleteness()` e `generatePublicProposalMarkdown()`.
  - [hub-methodology-kit.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/hub-methodology-kit.ts) (`877` linhas) — Define os canais `Fluxo`, `Arte`, `Logs` e os **21 blocos reais** do `/enviar`, além de `buildHubBlocksFromMethodology()`, `mergeMethodologyIntoHubBlocks()` (não destrutivo) e `buildPedagogicalSuggestions()`.
  - [types.ts](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/types.ts) e [studio-projects.ts](file:///home/stangorlini/Aurtistic/src/types/studio-projects.ts) — Atualizados com `StudioProjectType`, `StudioHubChannel`, `StudioMethodologyDimensionRow`, `StudioVirtualShortcutEntry` e contratos do Studio 2.0.
- **Recovery Local Cifrado & Wipe no Logout (`V3-Q14`):**
  - [studio-local-recovery.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/studio-local-recovery.ts) (`825` linhas) — IndexedDB `aurtistic_studio_recovery_v1` com 3 stores (`keys`, `snapshots`, `edge_sync_queue`), `CryptoKey` **`AES-GCM` 256-bit** com `extractable: false` persistida via *structured clone* em `keys` (sobrevive a crash/reload), AAD vinculado a `(userId, projectId)`, leitura/gravação de snapshots, fila offline cifrada e funções `wipeUserStudioLocalRecovery()` / `wipeAllStudioLocalRecovery()` com fechamento prévio de conexões abertas (`activeDatabases`).
  - [AurtisticNavbar.tsx](file:///home/stangorlini/Aurtistic/src/components/dashboard/AurtisticNavbar.tsx#L139-L195) — Executa `wipeUserStudioLocalRecovery()` ao trocar de conta e `wipeAllStudioLocalRecovery()` tanto no `handleLogout` quanto no evento `SIGNED_OUT`.
  - [client-cache-cleanup.ts](file:///home/stangorlini/Aurtistic/src/lib/client-cache-cleanup.ts#L16-L35) — `clearAllUserClientCaches()` chama `wipeAllStudioLocalRecovery()` no passo 0 e inclui `STUDIO_RECOVERY_DB_NAME` na lista de IndexedDBs removidos.
  - [EmbedAuthBridge.tsx](file:///home/stangorlini/Aurtistic/src/components/embed/EmbedAuthBridge.tsx#L11-L15) — Executa `wipeUserStudioLocalRecovery()` / `wipeAllStudioLocalRecovery()` também dentro do fluxo de sessão do iframe `/embed/studio`.
- **Testes:** [test_studio_methodology_schema.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_methodology_schema.mjs) e [test_studio_local_recovery.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_local_recovery.mjs).

---

### 3.4 Módulo `M2` — `Modo Simples` ↔ `Modo Complexo`, UI Plana, `HUB_THEME_SYNC` & Seletor de Etapas

- **Auditoria Automatizada (`UX2`/`UX3`):**
  - [audit-card-nesting.mjs](file:///home/stangorlini/Aurtistic/scripts/audit-card-nesting.mjs#L22-L60) — Adicionadas flags `--scope=studio` (incluindo `studio`, `embed/studio`, `embed`, `admin`, `OrganizationHierarchyPanel.tsx`) e `--fail-on-error`.
- **Alternância `Modo Simples` ↔ `Modo Complexo` (`UX1`):**
  - [StudioModeContext.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioModeContext.tsx) (`180` linhas) — `StudioModeProvider` (padrão `'simple'`, persistido em `localStorage` sem resetar o estado do projeto em tela), `StudioModeToggle`, `STUDIO_PROJECT_TYPE_LABELS` e `STUDIO_PHASE_HUMAN_COPY` com linguagem 100% humana.
  - [OrganizationPostStudio.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/OrganizationPostStudio.tsx#L70-L115) — Envolve a árvore do Studio com `<StudioModeProvider>` e adiciona o estágio `'project'` apontando para `StudioProjectShellView`.
- **UI Plana & Isolamento do Studio Pessoal:**
  - [StudioLauncherView.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioLauncherView.tsx) (`1146` linhas) — Refatorado em fluxo vertical plano (0 cards aninhados), *empty state* guiado para iniciantes no Modo Simples (máx. 3 ações principais) e isolamento estrito quando `scope === 'personal'` (mantendo os 3 rascunhos pessoais separados da organização).
  - [StudioImagePanel.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioImagePanel.tsx#L16-L330) e [StudioElementsGallery.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioElementsGallery.tsx#L27-L508) — Passam `scope` para `StudioVaultBrowserModal` e omitem `orgSlug`/`organizationId` quando `isPersonal` (`scope === 'personal' || !organizationId`), garantindo que o Studio Pessoal abra sempre o **Cofre Pessoal**.
- **Seletor de Etapas & Árvore de Derivados (`V3-Q8`):**
  - [StudioProjectStagePicker.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioProjectStagePicker.tsx) (`571` linhas) — 4 etapas verticais mapeadas às 5 fases Postgres, trava visual em `aprovado`, painel de derivados (`+ Derivar novo formato`) e banner não destrutivo quando `parent.methodology_version > child.derived_from_methodology_version`.
  - [StudioProjectShellView.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioProjectShellView.tsx) (`306` linhas) — Shell enxuto integrando `StudioProjectStagePicker` e `StudioModeToggle`.
- **Sincronia ao Vivo `HUB_THEME_SYNC` (Cross-Repo):**
  - [`HUB LabDiv` — AurtisticOrgEmbedFrame.tsx](file:///home/stangorlini/HUB%20LabDiv/src/components/aurtistic/AurtisticOrgEmbedFrame.tsx#L78-L185) — Observa a classe `dark` de `document.documentElement` via `MutationObserver` + evento `storage`, valida `expectedAurtisticOrigin`, responde a `AURTISTIC_EMBED_READY` / `onLoad` enviando `postMessage({ type: 'HUB_THEME_SYNC', mode, orgSlug }, expectedAurtisticOrigin)` e altera o fundo do iframe de `bg-[#07090e]` para `bg-transparent`.
  - [EmbedAuthBridge.tsx](file:///home/stangorlini/Aurtistic/src/components/embed/EmbedAuthBridge.tsx#L23-L90) — `isAllowedHubOrigin()` valida `event.origin` contra allowlist (`hub-lab-div.vercel.app`, `hublabdiv.com.br`, `NEXT_PUBLIC_HUB_URL`, `localhost`) e aplica `setThemeMode` + `setActiveOrgPalette` ao receber `HUB_THEME_SYNC`.
- **Testes:** [test_studio_m2_ux_and_sync.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_m2_ux_and_sync.mjs).

---

### 3.5 Módulo `M3` — Fase 1 Guiada, Autosave Contínuo & Pedidos → Tasks

- **Painel Guiado de Metodologia:**
  - [StudioProjectIdeaPanel.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioProjectIdeaPanel.tsx) (`2202` linhas) — Layout vertical plano (0 cards aninhados), acordeão exclusivo (1 objetivo aberto por vez), **3 Essenciais** (*Como*, *Formato*, *Recursos*) + meta **6 Recomendadas**, sugestões pedagógicas (`buildPedagogicalSuggestions`), criação de dimensão personalizada (*"Sugerir para a org"*), aviso suave `Q7` se faltar essencial e desabilitação integral quando `phase === 'aprovado'`.
- **Ações Server-Side, Autosave `409` & Pedidos → Tasks (`V3-Q9`):**
  - [studio-projects-actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/organizacoes/studio-projects-actions.ts#L860-L1180) — `updateStudioProjectMetaAction` (salva `methodology_json`/`methodology_version` com trava otimista `expectedMethodologyVersion` retornando `409 Conflict` em colisão concorrente), `suggestOrgMethodologyDimensionAction` e `createStudioMaterialRequestAction` (chama RPC `create_studio_material_request_and_task`).
  - Integração em `StudioProjectIdeaPanel.tsx`: snapshot cifrado via `saveStudioRecoverySnapshot` (< 300ms) + sync Postgres (~2s), botão `Acessar Drive` (`StudioVaultBrowserModal`) e diálogo inline `Pedir Material` (zero `window.prompt`).
- **Testes:** [test_studio_m3_methodology_panel.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_m3_methodology_panel.mjs).

---

### 3.6 Módulo `M4` — Painel Administrativo Unificado (`/admin`) & Transferência de Subequipes (`V3-Q6`)

- **Navegação & Rota Privada:**
  - [AurtisticNavbar.tsx](file:///home/stangorlini/Aurtistic/src/components/dashboard/AurtisticNavbar.tsx#L48-L102) e [L526-L542](file:///home/stangorlini/Aurtistic/src/components/dashboard/AurtisticNavbar.tsx#L526-L542) — Consulta `getAdminPanelAccessAction()` e exibe `Painel Administrativo` (`/admin`) no dropdown de perfil somente para Org Admins/Owners ou `is_platform_global_admin()`.
  - [Navbar.tsx](file:///home/stangorlini/Aurtistic/src/components/Navbar.tsx#L68-L73) — Adiciona `/admin` em `PRIVATE_PREFIXES` para ocultar a barra pública nessa rota.
- **Painel `/admin`, Curadoria & Transferência Segura (`V3-Q6`):**
  - [admin/page.tsx](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/admin/page.tsx) (`63` linhas) — Server Component protegido via `getAdminPanelBootstrapAction()`.
  - [admin/actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/admin/actions.ts) (`1004` linhas) — Verificação de permissão via `organization_members` / `owner_user_id` / `is_platform_global_admin()` (zero UUID hardcoded), `resolveReadableNames` (zero UUID exposto na UI), curadoria Org (`createOrgMethodologyDimensionAction`, `reviewOrgMethodologyDimensionAction`, `requestGlobalPromotionAction`, `toggleOrgMethodologyDimensionActiveAction`) e Global (`promoteDimensionToGlobalAction`, `reviewGlobalDimensionDecisionAction`, `createGlobalMethodologyDimensionAction`, `toggleGlobalMethodologyDimensionActiveAction`).
  - [UnifiedAdminPanelClient.tsx](file:///home/stangorlini/Aurtistic/src/components/admin/UnifiedAdminPanelClient.tsx) (`1078` linhas) — Aba **Organização** reutilizando diretamente `OrganizationHierarchyPanel` + curadoria de dimensões da org; Aba **Global** para fila de promoção e catálogo global.
  - [OrganizationHierarchyPanel.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/OrganizationHierarchyPanel.tsx#L25-L73) + [hierarchy-actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/organizacoes/hierarchy-actions.ts#L433) — Diálogo inline obrigatório ao excluir subequipe: exige escolher destino explícito (outra subequipe ou pasta em `ORG_DRIVE_PATHS`) e executa `transferSubteamAssetsAndDeleteAction` → RPC `transfer_subteam_assets_and_delete` com `display_name_snapshot` legível e zero perda de arquivos.
- **Testes:** [test_studio_m4_admin_panel.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_m4_admin_panel.mjs).

---

### 3.7 Módulo `M5` — Fase 2: `proposta.md` Unificada, Modo Simples/Complexo & Overleaf LaTeX (`katex`)

- **Unificação Anti-Sobrescrita (`T9`) & Modo Simples na Fase 2:**
  - [proposta-sync.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/proposta-sync.ts) (`334` linhas) — `evaluateProposalSync()` (protege edições manuais, comentários, `main` protegida e projetos aprovados criando branch `sync/proposta-*`), `buildSimpleAutoBranchName()`, `getPendingDecisionsSummary()` e `isLatexProject()` / `isLatexFilePath()`.
  - [studio-docs-actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/organizacoes/studio-docs-actions.ts#L841-L1050) — `ensureSimpleModeBranchAction()` (reutiliza 1 única branch automática por usuário/documento no Modo Simples) e `syncProposalDocumentAction()`.
  - [StudioScriptWorkbench.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioScriptWorkbench.tsx) (`1352` linhas) — Oculta jargão de branches no `Modo Simples`, exibe pendências críticas de forma humana, integra recovery cifrado `studio-local-recovery.ts` e só habilita o motor LaTeX quando `project.project_type === 'latex'`.
  - [StudioBranchCompareModal.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioBranchCompareModal.tsx), [StudioPostApprovalCommitCard.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioPostApprovalCommitCard.tsx), [StudioRevisionHistoryDrawer.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioRevisionHistoryDrawer.tsx) e [StudioSafeMarkdownView.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioSafeMarkdownView.tsx) — Adaptados para respeitar `isSimple` (terminologia humana em diffs/histórico/revisão pós-aprovação) e `enableLatex = false` por padrão em projetos não-`latex`.
- **Editor Overleaf LaTeX (`katex`) & Exportação A4 / `.zip`:**
  - [package.json](file:///home/stangorlini/Aurtistic/package.json) / [package-lock.json](file:///home/stangorlini/Aurtistic/package-lock.json) — Adição de `katex` (MIT) e `@types/katex`.
  - [latex-document.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/latex-document.ts) (`503` linhas) — `LATEX_BEGINNER_SNIPPETS`, `buildDefaultLatexTemplate()`, `parseLatexDocumentToBlocks()`, `tokenizeLatexInline()` e `buildOverleafZipBytes()` (`fflate` + `sanitizeArchiveRelativePath` anti-traversal).
  - [StudioLatexDocumentEditor.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioLatexDocumentEditor.tsx) (`21` linhas) + [StudioLatexDocumentEditorInner.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioLatexDocumentEditorInner.tsx) (`711` linhas) — Carregado via `next/dynamic` (`ssr: false`), `katex.render` com `trust: false` e `throwOnError: false`, snippets guiados, preview A4 ao vivo (abas responsivas em `375px`) e download `.zip` Overleaf.
  - **Exportação PDF A4 (Web + Desktop Electron):**
    - [globals.css](file:///home/stangorlini/Aurtistic/src/app/globals.css#L965-L993) — Regras `@media print` (`@page { size: A4; margin: 16mm; }`) isolando `.studio-latex-a4-sheet` quando `body[data-studio-latex-print="true"]`.
    - [desktop/src/main/ipc.ts](file:///home/stangorlini/Aurtistic/desktop/src/main/ipc.ts#L188-L214), [desktop/src/preload/index.ts](file:///home/stangorlini/Aurtistic/desktop/src/preload/index.ts#L29-L30) e [native-bridge.ts](file:///home/stangorlini/Aurtistic/src/lib/native-bridge.ts#L586-L614) — Canal IPC `aurtistic:printLatexPdf` (`assertTrustedIpcSender` + `event.sender.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true })` + `dialog.showSaveDialog`), exposto como `window.aurtisticDesktop.printLatexPdf` e consumido via `exportDesktopPdfA4()`.
- **Testes:** [test_studio_m5_workbench_and_latex.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_m5_workbench_and_latex.mjs).

---

### 3.8 Módulo `M6` — Drive Pré-Montado, `server.js` Seguro, Alerta Edge (`V3-Q1`) & Trava `P7-A`

- **Provisionamento & Árvore Legível do Drive:**
  - [org-drive-actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/organizacoes/org-drive-actions.ts) (`522` linhas) — `provisionOrgDriveAction()`, `listOrgDriveTreeAction()` e `createOrgDriveFolderAction()`: provisiona os 3 Pilares (`1 - Equipe`, `2 - Administração`, `3 - Comunicação`), `Equipes/<subteam_id>/` e pastas de projeto, combinando Edge online + cache em `user_files_index`.
  - [org-drive-tree.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/org-drive-tree.ts) (`394` linhas) — `assembleOrgDriveEntries()`, `buildOrgDriveBreadcrumbs()` e `resolveHumanDisplayName()` garantindo **zero UUID na UI** (usa `display_name_snapshot` ou nome da subequipe) e resolução de atalhos virtuais (`V3-Q7`).
- **Hardening de `servidor/server.js` (`POST /api/tenant/mkdir`):**
  - [server.js](file:///home/stangorlini/Aurtistic/servidor/server.js#L9013-L9203) — `assertNoSymlinkEscape()`, `validateMkdirSegments()` e `handleTenantCreateFolderRequest()` nas rotas `POST /api/tenant/folder` e `POST /api/tenant/mkdir`: idempotente (`recursive: true`, `created: !alreadyExisted`), bloqueio `400` anti-traversal (`..`, `.`, `\`, `\0`, `\r`, `\n`), bloqueio `403` contra escape por symlink fora da jaula do tenant e bloqueio `403` quando `readOnly: true`, `purpose === 'public_media'` ou `quotaLimitBytes <= 0`.
- **Trava `P7-A` Unificada & Fluxo de Gravação (`V3-Q7`):**
  - [vault-save/route.ts](file:///home/stangorlini/Aurtistic/src/app/api/studio/vault-save/route.ts#L60-L185) — Valida caminho com `isSafeOrgDrivePath`, resolve atalhos virtuais (`resolveVirtualShortcutPath`, `maxDepth: 1`) **antes** da trava `P7-A`, bloqueia gravação cruzada entre organizações (`403`), exige `phase === 'aprovado'` para pastas protegidas (ou override com justificativa ≥ 5 chars auditado em `studio_publish_audit_log`), mantendo `PROJETOS_WIP`, `Vídeos/brutos`, `studio/modelos`, `1 - Equipe`, `2 - Administração` e `Equipes/*` livres.
  - [studio-exporter.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/studio-exporter.ts#L215-L258) — `saveToOrgVaultAction()` atualizado para aceitar `options?: { projectId?: string | null; isOverride?: boolean; overrideReason?: string }` e retornar `{ resolvedPath, edgeOffline, status }` (mapeando falhas de rede para `status: 503, edgeOffline: true`).
- **Resiliência `503` + Alerta Edge + Fila Offline (`V3-Q1`):**
  - [edge-health-alert.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/edge-health-alert.ts) (`80` linhas) — `evaluateEdgeHealthTransition()` com regra pura de cooldown (`20 min` padrão) e detecção de retorno online após queda alertada.
  - [edge-health-alert/route.ts](file:///home/stangorlini/Aurtistic/src/app/api/system/edge-health-alert/route.ts) (`277` linhas) — `POST /api/system/edge-health-alert`: autentica usuário, executa `probeEdgeHealthServerSide()` em `<EDGE_URL>/health` (timeout 5s), lê/atualiza `public.edge_health_alert_state` via `createAdminClient()` e dispara e-mails via `nodemailer` (`EMAIL_USER`/`EMAIL_PASS`) na queda (instruindo reiniciar tomada inteligente) e no retorno.
  - [StudioProjectDriveDrawer.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioProjectDriveDrawer.tsx) (`749` linhas) — Drawer do Drive do projeto com navegação nos 3 Pilares e `Equipes`, criação de pastas, alerta de modo offline (`503`) com listagem cacheada e fila cifrada `studio_edge_sync_queue` (`studio-local-recovery.ts`).
  - [StudioOrgProjectsHub.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioOrgProjectsHub.tsx#L414-L419) e [StudioProjectShellView.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioProjectShellView.tsx#L294-L303) — Conectam e renderizam `<StudioProjectDriveDrawer />` tanto no hub da organização quanto dentro de cada projeto.
- **Testes:** [test_studio_drive_provisioning.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_drive_provisioning.mjs).

---

## 4. Resultados de Verificação Executados (`2026-11-27`)

Todos os comandos abaixo foram executados após as alterações de `M6` e encerraram com código de saída `0`:

| Suíte / Gate | Resultado Observado |
| :--- | :--- |
| `node tests/test_studio_vault_access_regression.mjs` | **PASSOU** — Contratos estáticos M0 + integração HTTP real contra `servidor/server.js` (6 cenários). |
| `node tests/test_studio_methodology_schema.mjs` | **PASSOU** — `ORG_DRIVE_PATHS` vs Migration 21, `resolveVirtualShortcutPath()`, `methodology-schema.ts` e `hub-methodology-kit.ts` (21 blocos). |
| `node tests/test_studio_local_recovery.mjs` | **PASSOU** — `CryptoKey` `AES-GCM` 256-bit (`extractable: false`), reload, isolamento por escopo, adulteração, `edge_sync_queue` e wipe no logout. |
| `node tests/test_studio_m2_ux_and_sync.mjs` | **PASSOU** — `Modo Simples`/`Complexo`, UI plana, isolamento `scope="personal"` e `HUB_THEME_SYNC`. |
| `node tests/test_studio_m3_methodology_panel.mjs` | **PASSOU** — Fase 1 guiada, 3 Essenciais / 6 Recomendadas, `Pedir Material` inline, trava `aprovado` e autosave. |
| `node tests/test_studio_m4_admin_panel.mjs` | **PASSOU** — `/admin` condicional, reuso `OrganizationHierarchyPanel`, diálogo `V3-Q6`, curadoria Org/Global, zero UUID/hex/diálogos nativos. |
| `node tests/test_studio_m5_workbench_and_latex.mjs` | **PASSOU** — `T9` anti-sobrescrita, branch única no Modo Simples, pendências D3, parser LaTeX + `.zip` `fflate`, `next/dynamic` + `katex` `trust: false`. |
| `node tests/test_studio_drive_provisioning.mjs` | **PASSOU** — 3 Pilares, zero UUID na UI, atalhos pré-`P7-A`, cooldown 20 min, `POST /api/tenant/mkdir` idempotente/anti-traversal/anti-symlink/`readOnly=403`. |
| `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` | **PASSOU** — `52` arquivos `.tsx` auditados, `0` fundos dark hardcoded fora de canvas/darkroom, `0` cards aninhados. |
| `npm run server:check` | **PASSOU** — `node --check servidor/server.js` sem erros de sintaxe. |
| `npm run verify:silent` | **PASSOU** — `✅ OK RÁPIDO: TSC + Lint + Server.js (0 erros) | Mapa CODE_MAP.md atualizado`. |

> [!NOTE]
> `tests/sql/test_studio_v21_rls.sql` exige conexão ativa com o Postgres (`psql "$DATABASE_URL"`) após aplicação das Migrations `20` e `21`; não foi executado neste ambiente local sem `DATABASE_URL` remoto ativo.

---

## 5. Checklist Consolidado de Não-Regressão (`M0`–`M6`)

- [x] **Cofre da Organização (`200`) & Cofre Pessoal:** listagem autenticada funcional em `StudioVaultBrowserModal`, `StudioImagePanel` e `StudioElementsGallery` sem regressão de `403`.
- [x] **Isolamento de Build:** `/public/ShowDeFisica-2025/` removido de `public/` e ignorado no Git e na Vercel.
- [x] **Recovery Seguro em PCs Compartilhados:** IndexedDB cifrado (`AES-GCM`, `extractable: false`) com wipe garantido em `AurtisticNavbar`, `clearAllUserClientCaches` e `EmbedAuthBridge`.
- [x] **Modo Simples ↔ Modo Complexo:** alternância sem perda de dados em edição; zero jargão técnico no Modo Simples; isolamento estrito do Studio Pessoal.
- [x] **UI Plana & Temas (`UX2`/`UX3`):** `0` cards aninhados e `0` cores dark hardcoded nos `52` arquivos `.tsx` do escopo Studio/Admin; `HUB_THEME_SYNC` validado por allowlist de origem entre `AurtisticOrgEmbedFrame` e `EmbedAuthBridge`.
- [x] **Zero Diálogos Nativos (`UX4`):** `0` chamadas a `window.alert`, `window.prompt` ou `window.confirm` nos módulos `M0–M6`.
- [x] **Governança & `P7-A`:** trava `423` preservada em `aprovado`, resolução de atalhos virtuais antes da `P7-A`, override auditado em `vault-save/route.ts` e hardening contra path traversal/symlink em `servidor/server.js`.

---

## 6. Roteiro Único de Teste Manual End-to-End (`M0` → `M6`)

1. **Cofre, Modo Simples e Studio Pessoal (`M0`, `M2`):** Acesse `/labdiv` → Studio, verifique a alternância `Modo Simples` ↔ `Modo Complexo` preservando dados, abra **Selecionar Imagem** confirmando o Cofre da Organização (`200`), Cofre Pessoal e Upload Local, e valide a separação dos 3 rascunhos no Studio Pessoal.
2. **Fase 1, Pedidos & Recovery no Logout (`M1B`, `M3`):** Crie/abra um projeto, preencha 2 objetivos e as 3 dimensões Essenciais observando o contador e o autosave, abra `Pedir Material` (diálogo inline) e recarregue a página; depois faça logout e confirme no DevTools → Application → IndexedDB que `aurtistic_studio_recovery_v1` foi esvaziado.
3. **Painel `/admin` & Transferência `V3-Q6` (`M4`):** Pelo menu do avatar acesse `Painel Administrativo` (`/admin`), aprove/rejeite uma dimensão na organização (e na aba Global se aplicável) e teste o fluxo de exclusão de subequipe exigindo transferência explícita de ativos.
4. **Fase 2: `proposta.md` & LaTeX (`M5`):** Em um projeto comum (`post`/`roteiro`), confirme ausência total de sintaxe LaTeX e teste `Sincronizar proposta` com edição manual prévia (proteção sem sobrescrever). Em um projeto `latex`, edite equações vendo o preview A4 ao vivo, teste `Exportar PDF A4` (no Electron ou `@media print` na web) e baixe o `.zip` Overleaf.
5. **Drive Pré-Montado & Resiliência `503` (`M6`):** Abra o Drive do projeto (`StudioProjectDriveDrawer`), navegue pelos 3 Pilares e `Equipes/<subequipe>` (verificando nomes legíveis sem UUID), crie uma pasta e simule o Edge offline para validar fallback cacheado, enfileiramento em `studio_edge_sync_queue` e disparo controlado de `/api/system/edge-health-alert`.
6. **Sincronia no HUB (`/embed/studio`):** No `HUB LabDiv`, alterne o tema Claro ↔ Escuro e confirme atualização ao vivo dentro do iframe `/embed/studio`.

---

**Próximo passo planejado:** `M7A` — Canvas (`1440px`, Poster A3/A4, Panfleto/Trifold) e PDF Híbrido `jspdf` com Fontes IDV *(aguardando liberação explícita após validação do `M6`)*.
