# Tasks — HUB Studio 2.0 & `/enviar` (Plano V4 — 14 Módulos Curtos)

Referência autossuficiente: [PLANO_STUDIO_V2_EVOLUTION_V4.md](docs/PLANO_STUDIO_V2_EVOLUTION_V4.md)

> **HARD STOP:** Conclua um módulo por vez, valide todos os gates abaixo, atualize `.context/ACTIVE_STATE.md` (≤ 30 linhas) e **pare aguardando aprovação manual** antes do próximo módulo.

## M0 — Hotfix Prioritário: Causa Raiz do `403` no Cofre do Studio
- [x] **M0.1** Corrigir `listVaultFolderAction` em `src/app/(dashboard)/organizacoes/studio-actions.ts` (`purpose: 'vault'`, `readOnly: true` nos passos 3 e 4).
- [x] **M0.2** Corrigir `req.tenant.orgSlug` em `servidor/server.js` (L7721 usar `cleanOrgSlug` normalizado) e reforçar bloqueio de escrita em `readOnly: true`.
- [x] **M0.3** Atualizar `StudioVaultBrowserModal.tsx` (estados `403`/`503`/vazio, tokens de tema, 0 `alert`/`confirm`), criar `tests/test_studio_vault_access_regression.mjs`, rodar `npm run server:check && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M0)**.

## M1A — Isolamento `ShowDeFisica-2025`, Migration 21 & Testes SQL/RLS
- [x] **M1A.1** Isolar `/public/ShowDeFisica-2025/` em `.gitignore` + `.vercelignore`, mover para `local-seeds/ShowDeFisica-2025/` e documentar importador com whitelist segura.
- [x] **M1A.2** Criar `supabase/migrations/newsqls/21_studio_formats_methodology_and_org_drive.sql` (drop/recriação `CHECK`s, `parent_project_id` + anti-ciclo `WITH RECURSIVE`, `methodology_json`/`version`, `video_timeline_payload`/`version`, `hub_post_metadata`/`hub_channel`, `video_timestamp_sec`, extensão `trg_protect_studio_project_approval` `423`, `studio_methodology_dimensions` com 2 índices parciais e status separados, `app_platform_admins` sem UUID hardcoded, `user_files_index` atalhos virtuais anti-loop + `display_name_snapshot`, `create_studio_material_request_and_task` + trigger `tasks`, `transfer_subteam_assets_and_delete`, `provision_org_drive_folders` com `user_id NOT NULL`, tabela **`edge_health_alert_state`**). *(Sem recriar `media_storage_mirrors`, já existente no HUB).*
- [x] **M1A.3** Criar `tests/sql/test_studio_v21_rls.sql`, rodar `npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M1A)**.

## M1B — Contratos TS (`ORG_DRIVE_PATHS`, Metodologia) & Recovery Cifrado (`AES-GCM`) + Wipe Logout
- [x] **M1B.1** Criar `src/lib/studio/org-drive-paths.ts` (`ORG_DRIVE_PATHS` + `resolveVirtualShortcutPath()` pré-`P7-A`).
- [x] **M1B.2** Criar `src/lib/studio/methodology-schema.ts` e `src/lib/studio/hub-methodology-kit.ts` + atualizar `types.ts`.
- [x] **M1B.3** Criar `src/lib/studio/studio-local-recovery.ts` (IndexedDB `AES-GCM` `extractable: false` persistido via *structured clone* na store `keys` + snapshots + fila offline) e conectar `wipeAllStudioLocalRecovery()` ao logout em `AurtisticNavbar.tsx` (L146) + `SIGNED_OUT`.
- [x] **M1B.4** Criar `tests/test_studio_methodology_schema.mjs` e `tests/test_studio_local_recovery.mjs`, rodar testes + `npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M1B)**.

## M2 — `Modo Simples` ↔ `Modo Complexo`, UI Plana (`audit-card-nesting`), `Sync HUB` & Seletor de Etapas
- [x] **M2.1** Adicionar flags `--scope=studio` e `--fail-on-error` em `scripts/audit-card-nesting.mjs`.
- [x] **M2.2** Criar `StudioModeContext.tsx` (`Modo Simples ≤ 3 ações, zero jargão` ↔ `Modo Complexo`, preservando estado) e refatorar `StudioLauncherView.tsx` (fluxo vertical sem cards aninhados, *empty state* guiado, isolamento estrito `scope="personal"`).
- [x] **M2.3** Criar `StudioProjectStagePicker.tsx` (4 etapas verticais ↔ 5 fases Postgres, trava `aprovado`, derivados + banner `V3-Q8`) e enxugar `StudioProjectShellView.tsx`.
- [x] **M2.4** Implementar `HUB_THEME_SYNC` (`AurtisticOrgEmbedFrame.tsx` ↔ `EmbedAuthBridge.tsx`), rodar `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M2)**.

## M3 — Fase 1 Guiada: 1 Objetivo por Vez, 3 Essenciais / 6 Recomendadas, Autosave Contínuo & Pedidos → Tasks
- [x] **M3.1** Refatorar `StudioProjectIdeaPanel.tsx` (fluxo vertical sem cards aninhados, 1 objetivo por vez, 3 Essenciais + meta 6 Recomendadas + sugestões pedagógicas + dimensão personalizada *"Sugerir para a org"*).
- [x] **M3.2** Integrar `Acessar Drive`, `Pedir Material` (diálogo inline + RPC, zero `prompt`), aviso suave `Q7`, bloqueio total em `aprovado` e autosave via `studio-local-recovery.ts` + Postgres (`409 Conflict`).
- [x] **M3.3** Rodar `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M3)**.

## M4 — Painel Administrativo Unificado (`/admin`) + Transferência de Subequipes (`V3-Q6`)
- [x] **M4.1** Adicionar entrada `Painel Administrativo` no menu de perfil em `AurtisticNavbar.tsx` (só Org Admins/Owners ou `is_platform_global_admin()`).
- [x] **M4.2** Criar `/admin` (`page.tsx`, `UnifiedAdminPanelClient.tsx`, `actions.ts`) reusando `OrganizationHierarchyPanel.tsx`, diálogo de transferência (`transfer_subteam_assets_and_delete` com `display_name_snapshot`), curadoria Org e Aba Global (`app_platform_admins`).
- [x] **M4.3** Rodar `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M4)**.

## M5 — Fase 2: `proposta.md` Unificada, Modo Simples/Complexo & Overleaf LaTeX (`katex`)
- [x] **M5.1** Unificar `proposta.md` anti-sobrescrita em `studio-docs-actions.ts`/`StudioScriptWorkbench.tsx`, ocultar jargão de branches no `Modo Simples`, usar `studio-local-recovery.ts` e ocultar 100% da sintaxe LaTeX em projetos não-`latex`.
- [x] **M5.2** Instalar `katex` (MIT) e criar `StudioLatexDocumentEditor.tsx` (`next/dynamic`, `trust: false`, `throwOnError: false`, snippets guiados, Preview A4 / abas `375px`, PDF A4 `@media print` / Electron `printToPDF`, `.zip` `fflate`).
- [x] **M5.3** Rodar `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M5)**.

## M6 — Drive Pré-Montado, `server.js` Seguro, Fila Offline + E-mail Admin (`V3-Q1`) & Trava `P7-A`
- [x] **M6.1** Criar `org-drive-actions.ts` e implementar `POST /api/tenant/mkdir` anti-traversal em `servidor/server.js`.
- [x] **M6.2** Criar `POST /api/system/edge-health-alert` (check `<EDGE_URL>/health` server-side, cooldown via `edge_health_alert_state` no Postgres, e-mail queda/retorno via `nodemailer`).
- [x] **M6.3** Criar `StudioProjectDriveDrawer.tsx`, conectar fila `studio_edge_sync_queue` (`studio-local-recovery.ts`) e unificar trava `P7-A` em `vault-save/route.ts` resolvendo atalhos virtuais.
- [x] **M6.4** Criar `tests/test_studio_drive_provisioning.mjs`, rodar `npm run server:check && node tests/test_studio_drive_provisioning.mjs && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M6)**.

## M7A — Canvas (`1440px`, Poster A3/A4, Panfleto/Trifold) & PDF Híbrido `jspdf` c/ Fontes IDV
- [x] **M7A.1** Remover `1080` hardcoded em `StudioCanvasStage.tsx`, aplicar teto `1440px`, Retrato/Paisagem, tamanho custom, Poster A3/A4, Panfleto Frente/Verso + Trifold (guias ocultas no export) e desabilitar Slide 2 em página única.
- [x] **M7A.2** Implementar **PDF Híbrido `jspdf`** em `studio-exporter.ts` (fontes IDV no VFS, tokenizador `[r:...]`/`[b:...]` de `canvas-renderer.ts` como vetor, KaTeX nítido, raster apenas em `glowIntensity > 0.9`).
- [x] **M7A.3** Rodar `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M7A)**.

## M7B — Integração Real HUB `/enviar` (`Fluxo`/`Arte`/`Logs`), 21 Blocos & Dual-Write Cloudinary/Edge
- [x] **M7B.1** Criar `StudioHubPostComposer.tsx` (`Fluxo | Arte | Logs`, `+ Adicionar Bloco` em 2 grupos / 21 blocos reais, `⚡ Puxar da Metodologia` não destrutivo e sugestões pedagógicas espelhadas no `/enviar` do HUB).
- [x] **M7B.2** Criar `POST /api/studio/hub-media-signature` (upload direto Browser → Cloudinary `studio_draft_pending` + chunked Edge + registro em `media_storage_mirrors` do HUB) e `POST /api/studio/publish-to-hub`.
- [x] **M7B.3** Atualizar `HUB LabDiv` (`publish-studio-post/route.ts`, `AurtisticOrgEmbedFrame.tsx`, `/enviar/components/DiagrammerLayout.tsx` + HMAC SSO `email → user_id`) e criar cron `/home/stangorlini/HUB LabDiv/src/app/api/cron/cleanup-studio-orphan-media/route.ts` (`CRON_SECRET`).
- [x] **M7B.4** Rodar `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent` (+ `npm run lint` no HUB), atualizar estado e **PARAR (Hard Stop M7B)**.

## M8A — Motor de Vídeo 60 FPS, Chunked Upload `250 MB`, `mp4-muxer`/OPFS & Electron FFmpeg
- [x] **M8A.1** Isolar 60 FPS (`useRef` + `rAF` + store local) fora do `StudioContext`, validar CORS/`206`/chunked direto `250 MB` em `servidor/server.js` e renovação silenciosa sem trocar `video.src` durante playback (`V3-Q2`).
- [x] **M8A.2** Instalar `mp4-muxer`, `@capacitor/filesystem`, `@capacitor/share`, criar `video-editor-engine.ts` e `StudioVideoWorkbench.tsx` (validação `trimIn < trimOut`, seletor `Banco de Músicas`, check prévio `isConfigSupported`, abas `375px` + `studio-local-recovery.ts`).
- [x] **M8A.3** Criar `desktop/src/main/video-export-ffmpeg.ts` e ligar IPC em `desktop/src/main/ipc.ts` + `desktop/src/preload/index.ts` (Android Capacitor 8 via WebCodecs/`MediaRecorder` + Share; plugin nativo Kotlin/Media3 fora do escopo V4).
- [x] **M8A.4** Rodar `npm run server:check && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M8A)**.

## M8B — Transcrição PT-BR Científica (`whisper-tiny`/`.srt`), Comparador Fuzzy & Revisão Fase 4
- [x] **M8B.1** Implementar `video-transcription-worker.ts` (`whisper-tiny` ONNX `~55 MB` transparente + `.srt`/manual) e `ptbr-scientific-diff.ts` (comparador *fuzzy* PT-BR científico ancorado no `roteiro.md`/`glossary` com correção em 1 clique).
- [x] **M8B.2** Atualizar `StudioReviewApprovalView.tsx` (transição sequencial estrita, restrição por papel em `elaboracao → criacao`, `revisao → aprovado` e `Devolver para Ajustes` c/ destino + parecer obrigatório, `video_timestamp_sec` e Override Auditado `P7-A`).
- [x] **M8B.3** Criar `tests/test_studio_video_timeline.mjs`, rodar `node tests/test_studio_video_timeline.mjs && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M8B)**.

## M9 — Performance & Estabilidade do Editor de Vídeo
- [x] **M9.1** Criar `video-cache.ts` (Proxies `480p`/`720p` + LRU IndexedDB `150 MB` + higiene `VideoFrame`/`ImageBitmap`/`ObjectURL` + Workers/`OffscreenCanvas`).
- [x] **M9.2** Criar `StudioEngineErrorBoundary.tsx` para o Vídeo + recovery via `studio-local-recovery.ts` + rebaixamento automático por *dropped frames*.
- [x] **M9.3** Rodar `node tests/test_studio_video_timeline.mjs && node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error && npm run map && npm run verify:silent`, atualizar estado e **PARAR (Hard Stop M9)**.

## M10 — Code Splitting Geral, Resiliência Edge Offline & Verificação Final
- [x] **M10.1** Aplicar `next/dynamic` (`ssr: false`) nos 4 motores pesados e drawers + isolar `StudioEngineErrorBoundary` por motor (Canvas, LaTeX, HUB, Vídeo).
- [x] **M10.2** Consolidar retry exponencial Edge (`403`/`503`/offline) + dreno automático de fila + virtualização Drive/commits + conferência `0` `alert`/`prompt`/`confirm`.
- [x] **M10.3** Rodar toda a suíte (`tests/test_studio_*.mjs`, `test_organization_scope_filtering.mjs`, `test_studio_v21_rls.sql`, `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error`, auditoria temas Claro/Escuro, **`npm run verify:full`**), atualizar `.context/ACTIVE_STATE.md` e **entregar Walkthrough Final M10 (Hard Stop M10)**.
