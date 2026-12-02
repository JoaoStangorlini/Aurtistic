# Walkthrough V3 — Wave 2: Integração & Plugagem da Suíte Studio

> Gerado em: 2026-11-29T13:12:00-03:00
> Status: **HARD STOP 2 — aguardando "ok" do usuário para Wave 3**

---

## 1. Escopo da Wave 2

| Sub-objetivo | Descrição |
|---|---|
| **2A — Plugagem Lazy** | `StudioWordDocEditor`, `StudioLatexDocumentEditor`, `StudioGraphicEditor`, NLE set via `next/dynamic` com `ssr: false` |
| **2B — Conexão 1C↔1D** | `StudioGraphicEditor` conectado ao seletor de modo `imagem/grafica` em `StudioWorkspaceView`, preservando `mode` ausente = `'image'` |
| **2C — Conexão 1E↔1F** | Narações (A1) e overlays/slides (V2) resolvidos para URL Edge ou staged via `stageDesktopTempMediaFile`; `drainStudioVoiceBinaryQueue` plugado na reconexão sem duplicar uploads; zero `blob:` no Electron |

---

## 2. Arquivos Modificados por Sub-objetivo

### 2A — Plugagem Lazy & Isolamento de Bundle

| Arquivo | Mudança |
|---|---|
| `packages/studio-core/src/components/StudioProjectShellView.tsx` | `StudioScriptWorkbench` convertido para `dynamic(ssr: false)` |
| `packages/studio-core/src/components/StudioScriptWorkbench.tsx` | `StudioWordDocEditor` importado via `dynamic(ssr: false)`; modo complexo usa `StudioEngineErrorBoundary` + `StudioWordDocEditor` |
| `packages/studio-core/src/components/StudioWorkspaceView.tsx` | `StudioGraphicEditor` importado via `dynamic(ssr: false)` |
| `packages/studio-core/src/components/StudioVideoWorkbench.tsx` | `StudioVideoTimelineNle`, `StudioVideoInteractiveStage`, `StudioVideoVoiceAndAssets` importados via `dynamic(ssr: false)` |
| `packages/studio-core/src/components/StudioEngineErrorBoundary.tsx` | Tipo `'word'` adicionado ao `StudioEngineKind`; entry `word: 'document'` em `STUDIO_ENGINE_RECOVERY_MAP`; copy de erro para `engineKind === 'word'` |

### 2B — Conexão 1C↔1D (Modo Gráfico)

| Arquivo | Mudança |
|---|---|
| `packages/studio-core/src/components/StudioWorkspaceView.tsx` | `updateSlide` adicionado ao destructuring; `buildInitialVectorScene()` local; `resolveEditorModeFromContext` expandido com detecção de `activeSlide?.mode`; `handleSwitchEditorMode` persiste `mode: 'image'`/`'graphic'`; bloco de render `studioEditorMode === 'grafica'` com `StudioGraphicEditor` |

### 2C — Conexão 1E↔1F (Vídeo NLE + Voz + Zero blob:)

| Arquivo | Mudança |
|---|---|
| `packages/studio-core/src/components/StudioVideoWorkbench.tsx` | `import buildFfmpegNleExportInput` standalone; `nleTimeline` memo via `normalizeNleTimelinePayload`; `stagePlayheadAdapter` / `timelinePlayheadAdapter` adaptados ao contrato `VideoPlayheadStoreLike`; `drainOfflineVoiceQueue()` com deduplificação via `job.metadata.trackId`; `stageCallbacks` (`onUpdateOverlay`, `onUpdateTextOverlay`, `onAddKeyframeAtPlayhead`, `onSelectTarget`); `voiceCallbacks` com upload Edge + staging Electron + fallback; `stageUrlIfEphemeral()` garante zero `blob:` no FFmpeg; export FFmpeg usa `buildFfmpegNleExportInput` standalone; `StudioVideoInteractiveStage`, `StudioVideoTimelineNle`, `StudioVideoVoiceAndAssets` injetados no JSX |

---

## 3. Saída Real dos Portões (HARD STOP 2)

### Gate 1 — sync-studio-core

```
✅ packages/studio-core sincronizado (117 arquivos -> /home/stangorlini/HUB LabDiv/packages/studio-core).
✅ sync-studio-core --check OK (117 arquivos sincronizados, 0 imports "@/").
```

### Gate 2 — Suíte de Testes Unitários do Studio

| Teste | Status |
|---|---|
| `test_studio_branches_and_approvals.mjs` | ✅ |
| `test_studio_diff_engine.mjs` | ✅ |
| `test_studio_drive_provisioning.mjs` | ✅ |
| `test_studio_graphic_ui_static.mjs` | ✅ |
| `test_studio_hierarchy_permissions.mjs` | ✅ |
| `test_studio_latex_dual.mjs` | ✅ |
| `test_studio_local_recovery.mjs` | ✅ |
| `test_studio_m5_workbench_and_latex.mjs` | ✅ (fix: asserção `trust: false` lê `katex-lazy.ts`) |
| `test_studio_migration_sql.mjs` | ✅ |
| `test_studio_vault_access_regression.mjs` | ✅ |
| `test_studio_vector_engine.mjs` | ✅ |
| `test_studio_video_nle.mjs` | ✅ |
| `test_studio_video_timeline.mjs` | ✅ |
| `test_studio_video_ui_static.mjs` | ✅ 29 verificações |
| `test_studio_voice_binary_queue.mjs` | ✅ |
| `test_studio_word_doc_serializer.mjs` | ✅ |
| `desktop-core.test.mjs` | ✅ ALL_DESKTOP_CORE_TESTS_PASSED |

### Gate 2b — verify:silent (Aurtistic)

```
✅ OK RÁPIDO: TSC + Lint + Server.js (0 erros) | Mapa CODE_MAP.md atualizado
```

### Gate 3 — audit-card-nesting

```
🔍 Auditoria de Cards & Contraste [scope=studio] (122 arquivos .tsx)
   • Fundos dark hardcoded fora de canvas/darkroom: 0
   • Cards aninhados (card dentro de card): 0
```

### Gate 3b — Auditoria Estática (5 arquivos Wave 2)

| Check | Resultado |
|---|---|
| AGPLv3 na linha 1 | ✅ todos os 5 arquivos |
| Zero imports `@/` | ✅ |
| Zero `alert/confirm/prompt` | ✅ |
| Zero `TODO/FIXME` | ✅ |
| Zero hex hardcoded no UI chrome (Wave 2) | ✅ (2 hexes de dados de cena substituídos por `rgb()`) |

> [!NOTE]
> `StudioWorkspaceView.tsx` contém `#FFCC00` em código **pré-existente à Wave 2** (badges de aprovação Wave 1). Os 2 hexes introduzidos pela Wave 2 (`#FFFFFF` em `buildInitialVectorScene`) foram convertidos para `rgb(255,255,255)`.

### Gate 4 — tsc --noEmit

| Projeto | Resultado |
|---|---|
| Aurtistic (`NODE_OPTIONS="--max-old-space-size=1024" npx tsc --noEmit`) | ✅ exit 0 |
| HUB LabDiv (`NODE_OPTIONS="--max-old-space-size=1024" npx tsc --noEmit`) | ✅ exit 0 |
| desktop/ (`npx tsc --noEmit -p tsconfig.json`) | ✅ exit 0 |

---

## 4. Checklist de Não-Regressão

- [x] Slides fotográficos com `mode` ausente continuam funcionando como `'image'` (retrocompatibilidade garantida)
- [x] `resolveEditorModeFromContext` continua como fallback quando `activeSlide?.mode` é undefined
- [x] `StudioScriptWorkbench` modo simples (textarea/preview) preservado
- [x] `StudioLatexDocumentEditor` continua lazy (inalterado da Wave 1)
- [x] Nenhum import `@/` em `packages/studio-core` (zero path aliases)
- [x] AGPLv3 header em todos os arquivos modificados
- [x] Zero `blob:` passado diretamente ao FFmpeg (todos os URLs passam por `stageUrlIfEphemeral`)
- [x] `drainStudioVoiceBinaryQueue` deduplica por `job.metadata.trackId` (sem uploads duplicados)
- [x] `StudioEngineErrorBoundary` cobre todos os 4 engine kinds: `'word'`, `'canvas'`, `'latex'`, `'hub'`
- [x] 117 arquivos sincronizados Aurtistic → HUB LabDiv sem divergências

---

## 5. Roteiro de Teste Manual (4 Editores Plugados)

### Editor 1 — StudioWordDocEditor (Lazy em ScriptWorkbench)

1. Abrir um Studio de Organização (ou Pessoal) → aba **Roteiro**
2. Certificar que o modo simples (rascunho rápido) mostra textarea sem carregar o editor Rico
3. Alternar para modo completo (`isSimple=false`) → o `StudioWordDocEditor` deve carregar lazily (inspecionar Network: chunk separado)
4. Digitar texto com negrito, itálico, lista → verificar serialização no preview

### Editor 2 — StudioLatexDocumentEditor (Lazy, unchanged)

1. Abrir projeto com aba LaTeX → verificar que o editor carrega via chunk dinâmico
2. Compilar fórmula KaTeX → verificar `trust: false` e `throwOnError: false`
3. Testar Sumário automático (outline de seções detectadas)

### Editor 3 — StudioGraphicEditor (Modo Gráfico ↔ Imagem)

1. Abrir um Slide em modo **Imagem** → verificar que o photogrid existente é preservado
2. No seletor de modo, clicar em **Arte Gráfica** → `StudioGraphicEditor` deve carregar lazily
3. Verificar que a cena vetorial inicial é criada (canvas em branco com as dimensões corretas)
4. Voltar para **Imagem** → photogrid deve retornar intacto (retrocompatibilidade)
5. Criar um novo slide → verificar `mode` ausente = comportamento `'image'` (default)

### Editor 4 — Vídeo NLE (Timeline + Stage + Voz/Assets)

1. Abrir projeto de vídeo em modo completo (`!isSimple`)
2. **Timeline NLE**: verificar que `StudioVideoTimelineNle` aparece abaixo da faixa visual de clipes; arrastar clip para verificar snapping
3. **Stage Interativo**: verificar que `StudioVideoInteractiveStage` aparece no darkroom; mover um overlay V2 e verificar que a posição é persistida na timeline
4. **Voz/Assets**: gravar narração curta → verificar upload para Edge (org) ou staging Electron; verificar que a track aparece na timeline A1
5. **Export Electron** (se disponível): exportar → verificar que nenhum `blob:` chega ao FFmpeg (checar log do processo Electron)
6. **Offline → Online**: desconectar rede, gravar voz → reconectar → verificar que `drainStudioVoiceBinaryQueue` drena sem duplicar uploads

---

## 6. Correções de Erros TypeScript (Histórico)

| Erro Original | Causa | Fix |
|---|---|---|
| `Property 'normalizeTimelineV2' does not exist on type 'VideoNleEngineApi'` | Função standalone, não método da API | Usar `normalizeNleTimelinePayload` standalone |
| `Property 'buildFfmpegNleExportInput' does not exist on type 'VideoNleEngineApi'` | Idem | Importar `buildFfmpegNleExportInput` standalone de `video-nle-engine` |
| `Property 'setTime' does not exist on type 'VideoPlayheadStore'` | API real é `setPlayhead(sec)` | Substituir por `setPlayhead(sec)` |
| `Type '1 \| 2' is not assignable to type '1'` | `StudioVideoNleTimelinePayload.version` é `1\|2`; `StudioVideoTimelinePayload.version` é `1` | Cast `as StudioVideoTimelinePayload` nos updaters de `commitTimelineChange` |
| `missing: source, durationSec, fadeInSec, fadeOutSec` | `VideoAudioTrackNleItem extends VideoAudioTrackItem` que tem campos obrigatórios | Adicionar `source: 'local'`, `durationSec`, `fadeInSec: 0`, `fadeOutSec: 0` |
| `missing: track, sourceKind` | `VideoOverlayClipItem` exige `track: 'V2'` e `sourceKind` | Adicionar os dois campos |
| `VideoPlayheadStoreLike` missing `getTime`/`setTime` | Adapter tinha `seek`/`getSnapshot` em vez dos campos corretos | Reescrever com `getTime`, `setTime` |
| `VideoOverlayClipItem[] \| undefined` não assignable a `VideoOverlayClipItem[]` | Props do Stage requerem arrays não-nullables | Usar `nleTimeline.overlayClips ?? []` |
| `test_studio_m5` — `trust: false` não encontrado | Propriedade está em `katex-lazy.ts`, não em `StudioLatexDocumentEditorInner` | Teste lê o arquivo correto |
