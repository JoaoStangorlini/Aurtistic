# Walkthrough Completo — Turno 2 (`M7A` → `M10`)

**Referências do Plano:** [PLANO_STUDIO_V2_EVOLUTION_V4.md](file:///home/stangorlini/Aurtistic/docs/PLANO_STUDIO_V2_EVOLUTION_V4.md) · [TASKS_STUDIO_V2_EVOLUTION_V4.md](file:///home/stangorlini/Aurtistic/docs/TASKS_STUDIO_V2_EVOLUTION_V4.md) · [WALKTHROUGH_STUDIO_V2_M0_TO_M6.md](file:///home/stangorlini/Aurtistic/docs/WALKTHROUGH_STUDIO_V2_M0_TO_M6.md) · [ACTIVE_STATE.md](file:///home/stangorlini/Aurtistic/.context/ACTIVE_STATE.md)  
**Última verificação executada:** `2026-11-28` (após os ajustes finais de pré-deploy no `Aurtistic` e `HUB LabDiv`).

---

## 1. Visão Geral do Turno 2 (`M7A` → `M10`)

| Módulo | Foco | O que Destravou no Produto |
| :--- | :--- | :--- |
| **M7A** | Canvas `1440px`, Poster A3/A4, Panfleto/Trifold & PDF Híbrido | Elevou o teto do Canvas para `1440px`, habilitou formatos impressos (`Poster A3`/`A4`, `Panfleto Frente/Verso`, `Panfleto Trifold 3 colunas` com guias de dobra não exportáveis) e entregou PDF híbrido `jspdf` com fontes IDV no VFS, tokens `[r:]`/`[b:]` vetoriais e fallback raster apenas em `glowIntensity > 0.9`. |
| **M7B** | Integração Real HUB `/enviar` (`Fluxo`/`Arte`/`Logs`), 21 Blocos & Dual-Write | Conectou o Studio ao `/enviar` do `HUB LabDiv` com compositor de 21 blocos (incluindo `glossary`), ponte bidirecional de metodologia (`Sugestões pedagógicas` não destrutivas), upload direto até `250 MB` para Cloudinary + espelho permanente no Edge (`media_storage_mirrors`) e limpeza agendada de órfãos (>14 dias). |
| **M8A** | Motor de Vídeo 60 FPS, Chunked `250 MB`, `mp4-muxer`/OPFS & FFmpeg Desktop | Entregou editor de vídeo isolado fora do `StudioContext` (`VideoPlayheadStore` via `useRef` + `rAF` 60 FPS), upload chunked `≤ 8 MB`/chunk até `250 MB` (`/brutos`), renovação silenciosa de ticket (`V3-Q2`), Banco de Músicas e exportação adaptativa (Electron FFmpeg / WebCodecs+OPFS / WebM / Android Capacitor Share). |
| **M8B** | Transcrição PT-BR Científica (`whisper-tiny`/`.srt`), Diff Fuzzy & Fase 4 | Adicionou transcrição sob demanda em Web Worker (`whisper-tiny` ~55 MB WASM `numThreads=1`, ou `.srt`/`.vtt`/manual), comparador *fuzzy* PT-BR científico ancorado em `roteiro.md` + glossário com correção em 1 clique, timestamps comentáveis e revisão Fase 4 estrita (`P7-A` + override auditado). |
| **M9** | Performance & Estabilidade do Editor de Vídeo | Criou cache LRU IndexedDB de `150 MB` para proxies `480p`/`720p` sob demanda (`OffscreenCanvas` + Web Worker), rastreador estrito de `VideoFrame`/`ImageBitmap`/`ObjectURL`/`Worker`, rebaixamento dinâmico por *dropped frames*, checagem `AudioEncoder.isConfigSupported` (`mp4a.40.2`) para Linux e `StudioEngineErrorBoundary` com recovery cifrado. |
| **M10** | Code Splitting Geral, Resiliência Edge Offline & Hardening Final | Aplicou `next/dynamic` (`ssr: false`) + `StudioEngineErrorBoundary` nos 4 motores pesados (`Canvas`, `LaTeX`, `HUB`, `Vídeo`) e drawers, retry exponencial central (`403` só c/ refresh; `503`/offline), dreno global `online` de `studio_edge_sync_queue`, virtualização Drive/commits (`375px`), proteção WebM quando Linux sem AAC e auditoria final `0` diálogos nativos. |

---

## 2. Mapa Consolidado de Arquivos Criados e Modificados

### 2.1 Repositório `Aurtistic` (`/home/stangorlini/Aurtistic`)
- **M7A:**
  - `src/lib/studio/canvas-formats.ts` (`[NEW]`)
  - `src/lib/studio/canvas-renderer.ts`
  - `src/lib/studio/studio-exporter.ts`
  - `src/components/organizacoes/studio/types.ts`
  - `src/components/organizacoes/studio/StudioContext.tsx`
  - `src/components/organizacoes/studio/StudioCanvasStage.tsx`
  - `src/components/organizacoes/studio/StudioCarouselStrip.tsx`
  - `src/components/organizacoes/studio/StudioImagePanel.tsx`
  - `src/components/organizacoes/studio/StudioWorkspaceView.tsx`
  - `src/components/organizacoes/studio/StudioProjectStagePicker.tsx`
  - `tests/test_studio_m7a_canvas_and_pdf.mjs` (`[NEW]`)
- **M7B:**
  - `src/lib/studio/hub-post-bridge.ts` (`[NEW]`)
  - `src/lib/studio/hub-media-uploader.ts` (`[NEW]`)
  - `src/lib/studio/hub-methodology-kit.ts`
  - `src/app/api/studio/hub-media-signature/route.ts` (`[NEW]`)
  - `src/app/api/studio/publish-authorize/route.ts`
  - `src/app/api/studio/publish-to-hub/route.ts` (`[NEW]`)
  - `src/app/(dashboard)/organizacoes/org-drive-actions.ts`
  - `src/components/organizacoes/studio/StudioHubBlockEditor.tsx` (`[NEW]`)
  - `src/components/organizacoes/studio/StudioHubPostComposer.tsx` (`[NEW]`)
  - `src/components/organizacoes/studio/StudioProjectShellView.tsx`
  - `src/components/organizacoes/studio/StudioPublishModal.tsx`
  - `src/components/organizacoes/studio/StudioProjectIdeaPanel.tsx`
  - `src/components/organizacoes/studio/studio-helpers.ts`
  - `src/types/studio-projects.ts`
  - `tests/test_studio_m7b_hub_composer.mjs` (`[NEW]`)
- **M8A:**
  - `src/lib/studio/video-editor-engine.ts` (`[NEW]`)
  - `src/components/organizacoes/studio/StudioVideoWorkbench.tsx` (`[NEW]`)
  - `src/app/(dashboard)/organizacoes/studio-projects-actions.ts`
  - `src/app/(dashboard)/organizacoes/org-drive-actions.ts`
  - `src/lib/native-bridge.ts` (contratos tipados `checkFfmpegAvailable` / `exportVideoFfmpeg`; `desktop/src/types/electron.d.ts` preservado)
  - `src/lib/edge-client.ts`
  - `package.json` (`mp4-muxer`, `@capacitor/filesystem`, `@capacitor/share`)
  - `desktop/src/main/video-export-ffmpeg.ts` (`[NEW]`)
  - `desktop/src/main/ipc.ts`
  - `desktop/src/preload/index.ts`
  - `servidor/server.js`
- **M8B:**
  - `src/lib/studio/video-transcription-worker.ts` (`[NEW]`)
  - `src/lib/studio/ptbr-scientific-diff.ts` (`[NEW]`)
  - `src/lib/studio/phase-transitions.ts` (`[NEW]`)
  - `src/components/organizacoes/studio/StudioVideoTranscriptionPanel.tsx` (`[NEW]`)
  - `src/components/organizacoes/studio/StudioReviewApprovalView.tsx`
  - `src/app/(dashboard)/organizacoes/studio-docs-actions.ts`
  - `src/app/(dashboard)/organizacoes/studio-projects-actions.ts`
  - `src/app/api/studio/publish-authorize/route.ts`
  - `tests/test_studio_video_timeline.mjs` (`[NEW]`)
- **M9:**
  - `src/lib/studio/video-cache.ts` (`[NEW]`)
  - `src/components/organizacoes/studio/StudioEngineErrorBoundary.tsx` (`[NEW]`)
  - `src/lib/studio/video-editor-engine.ts`
  - `src/components/organizacoes/studio/StudioVideoWorkbench.tsx`
  - `src/components/organizacoes/studio/StudioProjectShellView.tsx`
  - `src/lib/client-cache-cleanup.ts`
  - `tests/test_studio_video_timeline.mjs`
- **M10 (+ Hardening M9):**
  - `src/lib/studio/studio-local-recovery.ts`
  - `src/lib/studio/video-cache.ts`
  - `src/lib/studio/video-editor-engine.ts`
  - `src/components/organizacoes/studio/OrganizationPostStudio.tsx`
  - `src/components/organizacoes/studio/StudioContext.tsx`
  - `src/components/organizacoes/studio/StudioWorkspaceView.tsx`
  - `src/components/organizacoes/studio/StudioScriptWorkbench.tsx`
  - `src/components/organizacoes/studio/StudioProjectShellView.tsx`
  - `src/components/organizacoes/studio/StudioOrgProjectsHub.tsx`
  - `src/components/organizacoes/studio/StudioProjectDriveDrawer.tsx`
  - `src/components/organizacoes/studio/StudioRevisionHistoryDrawer.tsx`
  - `src/components/organizacoes/studio/StudioVideoWorkbench.tsx`
  - `tests/test_studio_local_recovery.mjs`, `tests/test_studio_video_timeline.mjs`, `tests/test_studio_m2_ux_and_sync.mjs`, `tests/test_studio_m3_methodology_panel.mjs`

### 2.2 Repositório `HUB LabDiv` (`/home/stangorlini/HUB LabDiv`)
- **M2 / M7B / Pré-Deploy Cron:**
  - `vercel.json` (`[NEW]` — cron diário `0 4 * * *` em `/api/cron/cleanup-studio-orphan-media`)
  - `src/app/api/iniciativas/publish-studio-post/route.ts`
  - `src/app/api/iniciativas/studio-media-mirror/route.ts` (`[NEW]`)
  - `src/app/api/cron/cleanup-studio-orphan-media/route.ts` (`[NEW]`)
  - `src/app/enviar/page.tsx` (carregamento de rascunho/edição via `?edit=` e tipagem estrita sem `any`)
  - `src/app/enviar/schema.ts` (`blockTypeSchema` já validando `'glossary'` na linha 18)
  - `src/app/enviar/components/BlockRenderer.tsx`
  - `src/app/enviar/components/DiagrammerLayout.tsx`
  - `src/app/enviar/components/InlineAddMenu.tsx`
  - `src/app/enviar/components/blocks/GlossaryBlock.tsx` (`[NEW]`)
  - `src/components/aurtistic/AurtisticOrgEmbedFrame.tsx`
  - `src/components/reading/SdocxArticleRenderer.tsx`
  - `src/lib/studio-pedagogical-suggestions.ts` (`[NEW]`)

---

## 3. Decisões de Arquitetura & Hardening Aplicadas

- **`V3-Q2` (Ticket `<video>` & Proxies):** `VideoTicketRenewalController` nunca troca `video.src` durante playback ativo; na detecção de *dropped frames*, o player apenas consulta cache LRU existente (`getVideoProxyCache`) sem iniciar transcodificação concorrente, enfileirando geração de proxy `480p`/`720p` para o `onPause` e preservando `currentTime` em `pendingResumeSeekRef`.
- **`V3-Q3` & `V3-Q4` (Publicação `/enviar` & Dual-Write):** `publish-authorize` e `publish-to-hub` assinam identidade SSO verificada (`publishToken` HMAC) com 2 fluxos pós-`P7-A` (moderação direta vs. rascunho em `/enviar`), upload direto assinado para Cloudinary (`250 MB`) + cópia permanente no Edge (`media_storage_mirrors`) + cron diário em `HUB LabDiv/vercel.json` (`/api/cron/cleanup-studio-orphan-media`).
- **`V3-Q10` (Transcrição PT-BR):** `whisper-tiny` ONNX (~55 MB) sob demanda em Web Worker WASM single-thread (sem exigir COOP/COEP global), limite anti-OOM (`150 MB` / `600s`), fallback `.srt`/`.vtt`/manual e comparador *fuzzy* PT-BR científico.
- **`V3-Q11 / V3-Q12` (Exportação Adaptativa & Linux sem AAC):** Electron 35 via `video-export-ffmpeg.ts`, Android Capacitor 8 via `@capacitor/filesystem` em slices `384 KB` + `@capacitor/share`, Web via `VideoEncoder` + `mp4-muxer` + OPFS ou WebM; checagem prévia `AudioEncoder.isConfigSupported('mp4a.40.2')` pula mixagem AAC no Linux sem encoder e prioriza WebM quando o projeto tem áudio (padrão no `Modo Simples`), exibindo aviso explícito caso o usuário escolha MP4 sem áudio.
- **`V3-Q13` (PDF Híbrido IDV):** Fontes IDV registradas no VFS do `jspdf`, texto vetorial `[r:]`/`[b:]`, equações KaTeX em alta resolução e rasterização apenas quando `glowIntensity > 0.9`.
- **`V3-Q14` & Resiliência Edge:** `AES-GCM` 256-bit com `CryptoKey` `extractable: false` + `wipeAllStudioLocalRecovery` no logout (`client-cache-cleanup.ts` inclui `aurtistic_studio_video_cache_v1`); `fetchWithExponentialRetry` falha rápido em `403` RBAC definitivo (só repete `403` com `retryOn403`/refresh explícito), listener global `online` em `StudioContext.tsx` drena `studio_edge_sync_queue`, e `putVideoProxyCache` trata `QuotaExceededError`.
- **`UX1–UX4` & Isolamento `M10`:** 4 motores (`StudioCanvasStage`, `StudioLatexDocumentEditor`, `StudioHubPostComposer`, `StudioVideoWorkbench`) e drawers carregados via `next/dynamic` (`ssr: false`) e isolados em `StudioEngineErrorBoundary` com chaves independentes de reset (`workspaceResetKey`, `canvasResetKey`, `hubResetKey`, `previewResetKey`) sem colisão; virtualização `h-[56px]`/`h-[120px]` com `overflow-hidden` e `truncate` segura em `375px`; `0` cards aninhados; `0` diálogos nativos; linguagem 100% humana no `Modo Simples`.

---

## 4. Matriz de Verificações Executadas

| Verificação | Escopo / Resultado Real Observado |
| :--- | :--- |
| `node tests/test_studio_vault_access_regression.mjs` | **PASSOU** — 6 cenários HTTP contra `servidor/server.js` + contratos M0. |
| `node tests/test_studio_methodology_schema.mjs` | **PASSOU** — `ORG_DRIVE_PATHS`, atalhos `V3-Q7`, schema M1B e Kit HUB. |
| `node tests/test_studio_local_recovery.mjs` | **PASSOU** — `AES-GCM`, wipe logout, backoff exponencial (`403` RBAC fast-fail vs `403` refresh + `503`), dreno e virtualização. |
| `node tests/test_studio_drive_provisioning.mjs` | **PASSOU** — Provisionamento 3 Pilares, `mkdir` seguro, `P7-A` e cooldown 20 min. |
| `node tests/test_studio_m7a_canvas_and_pdf.mjs` | **PASSOU** — `1440px`, Poster A3/A4, Panfleto/Trifold e PDF híbrido `jspdf`. |
| `node tests/test_studio_m7b_hub_composer.mjs` | **PASSOU** — Compositor HUB, 21 blocos, Dual-Write e ponte metodológica. |
| `node tests/test_studio_video_timeline.mjs` | **PASSOU** — Whisper/SRT, diff científico, Fase 4/`P7-A`, LRU `150 MB`, proxies, higiene recursos, dropped frames, AAC fallback e isolamento `M10`. |
| `node tests/test_organization_scope_filtering.mjs` | **PASSOU (100%)** — Isolamento Individual vs Organização. |
| `node tests/verify_theme_and_tour.mjs` | **PASSOU (91/91)** — Contraste WCAG AA (Claro/Escuro nas 5 paletas), Coach Marks, READMEs e 448 arquivos AGPLv3. |
| `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` | **PASSOU** — 57 `.tsx` auditados: `0` fundos dark hardcoded, `0` cards aninhados. |
| `grep` diálogos nativos (`studio/`, `app/(dashboard)/admin/`, `components/admin/`) | **PASSOU (`0 ocorrências`)** — Zero `alert`/`prompt`/`confirm`. |
| `npm run server:check` & `npm run map` | **PASSOU** — Sintaxe `servidor/server.js` ok; `CODE_MAP.md` atualizado (367 arquivos). |
| `npm run verify:silent` (`Aurtistic`) | **PASSOU (`0` erros)** — `tsc --noEmit` + `eslint` + `server.js` + `CODE_MAP.md`. |
| `npm --prefix desktop run build` & `node tests/desktop-core.test.mjs` | **PASSOU** — `tsc -p tsconfig.json` (0 erros) e `ALL_DESKTOP_CORE_TESTS_PASSED`. |
| `HUB LabDiv` (`tsc --noEmit` + `eslint` M7B) | **PASSOU (`0` erros)** no `tsc --noEmit` global e nos novos arquivos M7B; 46 erros em `DiagrammerLayout.tsx`, `enviar/page.tsx` (`L143`), `AurtisticOrgEmbedFrame.tsx` (`L202`) e `SdocxArticleRenderer.tsx` são pré-existentes (e o `next build` do `HUB LabDiv` não executa ESLint). |
| `npm run build` / `verify:full` (`Aurtistic` & `HUB LabDiv`) | `npm run build` do `Aurtistic` concluiu com **exit 0** antes dos 7 microajustes; após os microajustes, webpack (`✓ (serwist)` + `✓ Compiled successfully in 6.4s`) e `tsc --noEmit` passaram, mas os workers pós-webpack em `Aurtistic` (`task-364`/`task-403`) e `HUB LabDiv` (`task-350`) receberam `SIGTERM (143)` por pressão de RAM/swap livre do host (`~2.0 GB` RAM / `1.0 GB` swap), assim como `verify:full` sob `--max-old-space-size=2048`. |

---

## 5. Checklist de Não-Regressão Completo (Seção 0.4)

| Item da Seção 0.4 | Status / Evidência |
| :--- | :--- |
| **Cofre Org (`200`) / Cofre Pessoal / Upload Local** | Preservados (`test_studio_vault_access_regression.mjs`, `test_studio_drive_provisioning.mjs`, `test_organization_scope_filtering.mjs`). |
| **Canvas 2D (`1440px`, impressos e PDF híbrido)** | Validado (`test_studio_m7a_canvas_and_pdf.mjs`, `StudioCanvasStage` via `next/dynamic` + `StudioEngineErrorBoundary`). |
| **3 Rascunhos / Supervisão & Branches/Diff/Merge** | Preservados e resilientes (`fetchWithExponentialRetry` sem retry de `403` RBAC, `StudioRevisionHistoryDrawer` virtualizado). |
| **Hierarquia / Owner / `P7-A` (`423`)** | Validado (`test_studio_drive_provisioning.mjs`, `test_studio_video_timeline.mjs`; pendência remota: aplicar Migrations `20`/`21` + `test_studio_v21_rls.sql`). |
| **`/embed/studio` + Temas Claro/Escuro** | Validado (`verify_theme_and_tour.mjs` 91/91, `HUB_THEME_SYNC` preservado em `AurtisticOrgEmbedFrame.tsx` ↔ `EmbedAuthBridge.tsx`). |
| **`0` cards aninhados e `0` `alert`/`prompt`/`confirm`** | Validado (`audit-card-nesting.mjs` = `0`; grep abrangendo `studio/`, `app/(dashboard)/admin/` e `components/admin/` = `0`). |

---

## 6. Checklist de Deploy & Infraestrutura (Pré-Produção)

1. **Banco Supabase (`Aurtistic`):** Aplicar em ordem [20_org_hierarchy_and_studio_projects.sql](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/20_org_hierarchy_and_studio_projects.sql) e [21_studio_formats_methodology_and_org_drive.sql](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/21_studio_formats_methodology_and_org_drive.sql) com `DATABASE_URL`; rodar [test_studio_v21_rls.sql](file:///home/stangorlini/Aurtistic/tests/sql/test_studio_v21_rls.sql); confirmar seed de administradores globais em `public.app_platform_admins`.
2. **Servidor Edge (Fire Stick):** Atualizar e reiniciar `servidor/server.js` (suporte a `POST /api/tenant/mkdir`, `maxChunkSizeBytes ≤ 8 MB`, headers CORS/`206` e proxy anti-FD-leak).
3. **Variáveis de Ambiente (`Aurtistic` + `HUB LabDiv`):**
   - `Aurtistic`: `EMAIL_USER`, `EMAIL_PASS` (alertas `edge-health-alert`), `CLOUDINARY_*`, `HUB_PUBLISH_SECRET` / `EDGE_*`.
   - `HUB LabDiv`: `CRON_SECRET` (usado pelo cron em `HUB LabDiv/vercel.json` para `/api/cron/cleanup-studio-orphan-media`), `CLOUDINARY_*` e `HUB_MEDIA_MIRROR_SECRET`.
4. **Deploy Casado + Desktop Electron:** Publicar `Aurtistic` e `HUB LabDiv` na Vercel (confirmando `HUB LabDiv/vercel.json` ativo na aba *Cron Jobs* do projeto Vercel) e gerar novo instalador Desktop Electron (`npm --prefix desktop run pack:linux` / `win` / `mac`) para habilitar `video-export-ffmpeg.ts` e `printLatexPdf`.

---

## 7. Roteiro Mestre de Teste Manual (Turno 2 — 7 Passos)

1. **`M7A` (Canvas `1440px` / Impressos / PDF Vetorial):** Crie um projeto tipo *Panfleto Trifold* ou *Poster A3*, ative as guias de dobra/sangria, insira `[r:destaque]` e texto IDV, e exporte o PDF vetorial confirmando que as guias ficam ocultas e o texto é selecionável no leitor de PDF.
2. **`M7B` (Compositor HUB `/enviar` + Dual-Write):** Na Fase 3, abra o **Compositor HUB `/enviar`**, preencha blocos (`Fluxo`/`Arte`/`Logs` + `Glossário`), expanda *"Sugestões pedagógicas"* e teste **Salvar rascunho em `/enviar`**, verificando o espelho de mídia e chegada em `/enviar` no `HUB LabDiv`.
3. **`M8A` (Vídeo 60 FPS + Upload `250 MB` + Export):** Em um projeto de vídeo, envie um vídeo para `Vídeos/brutos` (chunked `≤ 8 MB`), corte o clipe (`trimIn < trimOut`), adicione música do `Banco de Músicas`, teste o scrub 60 FPS e exporte (validando alerta/WebM automático no Linux sem AAC ou MP4 no Desktop/Chrome com AAC).
4. **`M8B` (Transcrição PT-BR + Diff Científico + Fase 4/`P7-A`):** Na aba **Legendas**, importe `.srt` ou rode `Transcrever fala do vídeo` (~55 MB sob consentimento), aplique uma correção *fuzzy* do comparador com `roteiro.md`, crie comentário em timestamp e avance até a **Fase 4** testando `Devolver para Ajustes` e a aprovação final (`423` / `P7-A` + override auditado).
5. **`M9` (Proxies `480p`/`720p`, Cache LRU & ErrorBoundary):** Gere um proxy `480p` no Modo Complexo, confira `Cache LRU: X MB / 150 MB`, simule queda de quadros no modo Automático e simule um erro de render no palco via React DevTools validando **"Recuperar rascunho e reiniciar"** sem derrubar o Studio.
6. **`M10` (Code Splitting & Fila Offline Global):** Na aba **Network** (`JS`), confirme carregamento sob demanda dos 4 motores e drawers; desligue a rede no DevTools, crie uma pasta/nota no Drive, feche a gaveta, religue a rede (`online`) e confirme o dreno automático em background.
7. **Temas Claro/Escuro + Mobile `375px` (`/embed/studio`):** Alterne todas as 5 paletas em Claro e Escuro no `HUB LabDiv` (`/embed/studio` via `HUB_THEME_SYNC`) e valide `375px` nas abas do Vídeo e listas virtualizadas (`h-[56px]`/`h-[120px]`) do Drive/Histórico.
