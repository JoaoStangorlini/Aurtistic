<!-- Este programa é um software livre (Licença AGPLv3) -->
# Walkthrough V4 — Wave 1, Lote 2 (`1D` Prancheta Gráfica + `1E` Motor NLE/FFmpeg + `1F` Timeline, Palco & Voz) — HARD STOP 1

**Data:** 2026-11-29  
**Status:** **HARD STOP 1 aprovado (`exit 0` em todos os portões)** — aguardando `"ok"` para disparar a **Wave 2**.

---

## 1. Arquivos Criados e Modificados (Wave 1 — Lote 2)

### Agente 1D — UI Prancheta Gráfica (`packages/studio-core/src/components/`)
- [StudioGraphicArtboard.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioGraphicArtboard.tsx) *(NEW)* — prancheta vetorial com `data-studio-precision="true"` (`L1467`), zoom/pan (`Space` + arraste), seleção múltipla, Smart Guides em tempo real, edição Bézier, `Shift`/`Alt` constraints, guias de dobra (Trifold) e integração com `VectorSceneEngineApi` sem ferramentas fotográficas (`Original`/`Dividir`/`Pincel` raster).
- [StudioGraphicEditor.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioGraphicEditor.tsx) *(NEW)* — orquestrador do modo Arte Gráfica com Undo/Redo, atalhos de teclado, `runPreflight` + `upscaleLowDpiImages` e exportação SVG/PDF (sangria `3mm` + marcas de corte) / PNG 300 DPI via `VectorExporterApi`.
- [StudioGraphicPanels.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioGraphicPanels.tsx) *(NEW)* — painéis de camadas, propriedades vetoriais, templates, QR Code vetorial, LaTeX SVG, gráficos/diagramas e inserção do Cofre (`StudioGalleryMediaItem`: `streamUrl`/`thumbUrl`/`relativePath`/`fileName`/`label`).
- [test_studio_graphic_ui_static.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_graphic_ui_static.mjs) *(NEW)* — validação estática dos invariantes 1D.

### Agente 1E — Motor NLE & Ponte FFmpeg (Ponta a Ponta)
- [video-nle-engine.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/video-nle-engine.ts) *(NEW)* — implementação completa de `VideoNleEngineApi`: normalização v1→v2, keyframes com easing, transições (`xfade`), Chroma Key, `16:9 ↔ 9:16` com blur-fill, auto-ducking e geração determinística de `filterComplex` FFmpeg.
- [video-editor-engine.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/video-editor-engine.ts) *(MOD)* — `assertNoBlobUrlsForFfmpeg`, `parseVideoTimelinePayload` e preservação do fallback WebM Linux sem AAC.
- [host-adapter.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/host-adapter.tsx) *(MOD)* — tipagem `FfmpegNleExportInput` e método `stageDesktopTempMediaFile` no contrato e fallback.
- [aurtistic-studio-adapter.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/aurtistic-studio-adapter.ts) *(MOD)* — implementação de `stageDesktopTempMediaFile` (`L584`).
- [hub-studio-adapter.ts](file:///home/stangorlini/HUB%20LabDiv/src/lib/studio/hub-studio-adapter.ts) *(MOD)* — stub compatível `stageDesktopTempMediaFile` (`L517`).
- [native-bridge.ts](file:///home/stangorlini/Aurtistic/src/lib/native-bridge.ts) *(MOD)* — método `stageTempMedia` (`L191`, `L788-792`).
- [desktop/src/preload/index.ts](file:///home/stangorlini/Aurtistic/desktop/src/preload/index.ts) *(MOD)* — exposição IPC segura `stageTempMedia` (`L33-36`).
- [desktop/src/main/ipc.ts](file:///home/stangorlini/Aurtistic/desktop/src/main/ipc.ts) *(MOD)* — handler `aurtistic:stageTempMedia` (`L306`) e `validateFfmpegExportIpcPayload` (`L60-76`) validando todos os caminhos de `clips`, `overlays` (`V2`) e `audioTracks` (`A1`) via `AuthorizedPathsRegistry` + rejeição explícita de `blob:`.
- [desktop/src/main/video-export-ffmpeg.ts](file:///home/stangorlini/Aurtistic/desktop/src/main/video-export-ffmpeg.ts) *(MOD)* — suporte completo a `filter_complex` (`xfade`, `chromakey`, `boxblur`, `overlay`, auto-ducking).
- [test_studio_video_nle.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_video_nle.mjs) *(NEW)* — suíte unitária real validando v1→v2, keyframes/easing, transições, Chroma Key, blur `16:9↔9:16`, auto-ducking, filtergraph FFmpeg, rejeição de path inválido/`blob:` e fallback WebM Linux.

### Agente 1F — UI Timeline, Palco & Voz (`packages/studio-core/src/components/`)
- [StudioVideoTimelineNle.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioVideoTimelineNle.tsx) *(NEW)* — timeline multi-faixa (`V1`, `V2`, `A1`, `A2`) com `data-studio-precision="true"` (`L551`), zoom, playhead, trim, split e keyframes sem acoplamento direto aos arquivos de `1E`.
- [StudioVideoInteractiveStage.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioVideoInteractiveStage.tsx) *(NEW)* — palco interativo com `data-studio-precision="true"` (`L257`), seleção/transformação de overlays e preview de proporção.
- [StudioVideoVoiceAndAssets.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioVideoVoiceAndAssets.tsx) *(NEW)* — gravador de voz com `MediaStreamTrack.stop()` garantido em cleanup/stop e fallback offline via `enqueueStudioVoiceBinaryJob`.
- [test_studio_video_ui_static.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_video_ui_static.mjs) *(NEW)* — 29 verificações estáticas dos invariantes 1F.

---

## 2. Saída Real dos Portões Obrigatórios (HARD STOP 1)

| Portão / Teste | Resultado | Exit Code |
| --- | --- | --- |
| `node scripts/sync-studio-core.mjs` | `✅ packages/studio-core sincronizado (117 arquivos -> /home/stangorlini/HUB LabDiv/packages/studio-core)` | `0` |
| `node scripts/sync-studio-core.mjs --check` | `✅ sync-studio-core --check OK (117 arquivos sincronizados, 0 imports "@/")` | `0` |
| `node tests/test_studio_word_doc_serializer.mjs` | `✅ Todos os testes de tokenizer e rich-doc-serializer passaram com sucesso!` | `0` |
| `node tests/test_studio_latex_dual.mjs` | Passou sem falhas | `0` |
| `node tests/test_studio_vector_engine.mjs` | `ALL VECTOR ENGINE TESTS PASSED!` (8/8 suítes) | `0` |
| `node tests/test_studio_graphic_ui_static.mjs` | `✅ test_studio_graphic_ui_static.mjs OK (todos os invariantes 1D validados)` | `0` |
| `node tests/test_studio_video_nle.mjs` | `✅ Todos os testes de 1E (Motor NLE + Chroma + Ducking + Ponte FFmpeg) passaram!` | `0` |
| `node tests/test_studio_video_ui_static.mjs` | `29 verificações passaram.` | `0` |
| `node tests/desktop-core.test.mjs` | `ALL_DESKTOP_CORE_TESTS_PASSED` | `0` |
| `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` | `122` arquivos `.tsx`: `0` fundos dark hardcoded fora de canvas, `0` cards aninhados | `0` |
| Auditoria estática (`AGPLv3`, `0` `@/`, `0` `alert/confirm/prompt`, `0` `TODO/FIXME`, `data-studio-precision="true"`) | `ZERO_VIOLATIONS`, `7/7` AGPLv3, `data-studio-precision="true"` confirmado em `StudioWordDocEditor.tsx:888`, `StudioLatexDocumentEditorInner.tsx:813`, `StudioGraphicArtboard.tsx:1467`, `StudioVideoTimelineNle.tsx:551`, `StudioVideoInteractiveStage.tsx:257` | `0` |
| `NODE_OPTIONS="--max-old-space-size=1024" npx tsc --noEmit` (**Aurtistic**) | 0 erros | `0` |
| `NODE_OPTIONS="--max-old-space-size=1024" npx tsc --noEmit` (**HUB LabDiv**) | `TSC_HUB_OK` (0 erros) | `0` |
| `cd desktop && npx tsc --noEmit -p tsconfig.json` (**Desktop**) | `TSC_DESKTOP_OK` (0 erros) | `0` |

---

## 3. Checklist de Não-Regressão

- [x] `canvas-renderer.ts` e `studio-exporter.ts` fotográficos permanecem intactos; prancheta vetorial isolada sem botões fotográficos.
- [x] `HUB LabDiv/packages/studio-core` 100% sincronizado via `sync-studio-core.mjs` (117 arquivos, 0 `@/`).
- [x] Ponte Electron FFmpeg blindada em `ipc.ts`: todos os paths (`clips`, `overlays`, `audioTracks`) validados em `AuthorizedPathsRegistry` e `blob:` rejeitado explicitamente.
- [x] Gravador de voz garante `MediaStreamTrack.stop()` e fallback offline via `enqueueStudioVoiceBinaryJob`.
- [x] Zero erros de TypeScript em Aurtistic, HUB LabDiv e Desktop.

---

## 4. Roteiro Curto de Verificação Manual

1. **Arte Gráfica (`1D`):** abrir a prancheta, testar zoom/pan (`Space`), Smart Guides ao mover nós, QR Code/LaTeX vetorial, Preflight (`< 150 DPI`) e exportação SVG/PDF.
2. **Vídeo NLE (`1E`/`1F`):** carregar clipe em `V1`, overlay em `V2`, gravar narração em `A1` (verificar liberação do microfone ao parar e fallback offline), alternar `16:9 ↔ 9:16` e validar exportação Electron FFmpeg sem `blob:`.

---
**HARD STOP 1 concluído.** Aguardando seu `"ok"` para iniciar a **Wave 2**.
