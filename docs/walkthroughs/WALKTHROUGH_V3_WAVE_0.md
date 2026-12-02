<!-- Este programa é um software livre (Licença AGPLv3) -->
# Walkthrough V4 — Wave 0 (Fundação, Contratos Congelados, KaTeX Lazy & Fila Binária IDB)

**Data:** 2026-11-29  
**Status:** `HARD STOP 0` atingido — todos os gates da Wave 0 aprovados (`exit 0`).

---

## 1. Arquivos Criados e Modificados por Subagente

### Agente 0 (Fundação — Wave 0)

**Dependências (`package.json`):**
- [Aurtistic/package.json](file:///home/stangorlini/Aurtistic/package.json) *(MOD)* — instalados `framer-motion@^12.34.3`, `qrcode@^1.5.4`, `mammoth@^1.13.0`, `react-hot-toast@^2.6.0`, `driver.js@^1.8.0` e `@types/qrcode` (`devDependencies`).
- [HUB LabDiv/package.json](file:///home/stangorlini/HUB%20LabDiv/package.json) *(MOD)* — instalados `remark-gfm` e `@types/qrcode` + `@types/katex` (`devDependencies`).

**Contratos Congelados & Tipos (`packages/studio-core`):**
- [studio-suite-contracts.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/types/studio-suite-contracts.ts) *(NEW)* — contratos congelados `1C↔1D` (`VectorSceneEngineApi`, `VectorExporterApi`, `StudioVectorScene`, `VectorNode`, `BezierAnchor`, `VectorChartSpec`, `VectorPreflightReport`, `VectorExportOptions`), `1E↔1F` (`VideoNleEngineApi`, `VideoStageCallbacks`, `VideoVoiceRecorderCallbacks`, `StudioVideoNleTimelinePayload`, `FfmpegNleExportInput`, `VideoOverlayClipItem`, `VideoTextOverlayItem`, `VideoChromaKeyConfig`, `VideoAutoDuckingConfig`), e `RichDocOutlineItem` / `LatexDocSyntax` / `LatexBibEntry`.
- [motion-contracts.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/motion/motion-contracts.ts) *(NEW)* — interfaces congeladas `ReactiveCardProps`, `SegmentedPillSwitchProps`, `SplashExpandProps` e `MotionHapticKind`.
- [types.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/types.ts) *(MOD)* — adicionados `mode?: 'image' | 'graphic'` e `vectorScene?: StudioVectorScene` opcionais em `StudioSlide` (100% retrocompatível).
- [index.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/index.ts) *(MOD)* — exportação pública dos novos contratos, utilitários KaTeX e componentes.

**KaTeX Lazy & Catálogo Unificado:**
- [katex-lazy.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/katex-lazy.ts) *(NEW)* — singleton `loadKatex()` 100% lazy + `renderKatexInto()` com `{ trust: false, throwOnError: false, strict: 'ignore' }` e zero `dangerouslySetInnerHTML`.
- [latex-formula-catalog.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/latex-formula-catalog.ts) *(NEW)* — catálogo mínimo completo das 17 fórmulas do `TextBlock.tsx` do HUB, 24 símbolos/gregas/operadores, `formatFormulaSnippetForSyntax`, `markdownToCompilableTex` e persistência de fórmulas recentes por projeto em `sessionStorage`.
- [StudioKaTeXSpan.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioKaTeXSpan.tsx) *(NEW)* — componente compartilhado de renderização KaTeX sem `dangerouslySetInnerHTML`.
- [StudioLatexFormulaBox.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioLatexFormulaBox.tsx) *(NEW)* — quadradinho compartilhado com `fixed inset-x-2 top-2` + `100dvh` + `visualViewport` no mobile, prévia KaTeX acima do campo, catálogo 17 fórmulas HUB, gregas, `"Usadas neste projeto"` e `"Copiar código"`.

**Fila Binária de Voz (IndexedDB AES-GCM) & Estilos Globais:**
- [studio-local-recovery.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/studio-local-recovery.ts) *(MOD)* — adicionados `enqueueStudioVoiceBinaryJob`, `listStudioVoiceBinaryJobs`, `rehydrateVoiceJobBlob`, `drainStudioVoiceBinaryQueue`, `StudioRecoveryQuotaError` e `isStudioRecoveryQuotaError` operando com `Blob`/`ArrayBuffer` cifrados em AES-GCM (zero `base64`), escopo estrito por `userId` e tratamento de `QuotaExceededError`.
- [test_studio_voice_binary_queue.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_voice_binary_queue.mjs) *(NEW)* — teste unitário da fila binária de voz.
- [Aurtistic/src/app/globals.css](file:///home/stangorlini/Aurtistic/src/app/globals.css) *(MOD)* — `@import "katex/dist/katex.min.css";`, `.studio-doc-sheet` e `.studio-math-chip` em tokens semânticos.
- [HUB LabDiv/src/app/globals.css](file:///home/stangorlini/HUB%20LabDiv/src/app/globals.css) *(MOD)* — `.studio-doc-sheet` e `.studio-math-chip` espelhados (`@import "katex/dist/katex.min.css";` já presente em L13).

---

## 2. Saída Real dos Gates e Testes Executados (Wave 0)

| Gate / Comando | Resultado | Exit Code |
| --- | --- | --- |
| `node scripts/sync-studio-core.mjs && node scripts/sync-studio-core.mjs --check` | `104` arquivos sincronizados entre `Aurtistic` e `HUB LabDiv/packages/studio-core`, `0` imports `@/`. | `0` |
| `node tests/test_studio_voice_binary_queue.mjs` | `Blob`/`ArrayBuffer` cifrados em `edge_sync_queue` (`binary_voice_v1`), zero `base64`, isolamento `userId`, `rehydrateVoiceJobBlob`, backoff `503` + dreno, `StudioRecoveryQuotaError` (`QUOTA_EXCEEDED`) e wipe OK. | `0` |
| `node tests/test_studio_local_recovery.mjs` | Todos os testes M1B de recovery local AES-GCM + wipe no logout passaram. | `0` |
| `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` | `115` arquivos `.tsx` auditados: `0` fundos dark hardcoded, `0` cards aninhados. | `0` |
| Checagem AGPLv3 + `@import "katex/dist/katex.min.css"` + `0` `alert/confirm/prompt` + `0` hex nos novos módulos | Todos os arquivos novos/modificados com `// Este programa é um software livre (Licença AGPLv3)`, `katex.min.css` presente nos 2 `globals.css`, `CLEAN_ZERO_MATCHES`. | `0` |
| `NODE_OPTIONS="--max-old-space-size=1024" npx tsc --noEmit` (**Aurtistic**) | `TSC_AURTISTIC_OK` (0 erros). | `0` |
| `NODE_OPTIONS="--max-old-space-size=1024" npx tsc --noEmit` (**HUB LabDiv**) | `TSC_HUB_OK` (0 erros). | `0` |
| `npm run verify:silent` (**Aurtistic**) | `✅ OK RÁPIDO: TSC + Lint + Server.js (0 erros) \| Mapa CODE_MAP.md atualizado`. | `0` |

---

## 3. Checklist de Não-Regressão

- [x] **Payloads antigos preservados:** `StudioSlide` manteve todas as propriedades existentes intactas (`mode` e `vectorScene` são opcionais).
- [x] **Recovery JSON existente preservado:** `listStudioEdgeSyncJobs` ignora registros `binary_voice_v1` sem quebrar snapshots ou jobs JSON atuais (`test_studio_local_recovery.mjs` verde).
- [x] **Wipe no logout preservado:** jobs binários gravam na mesma store `edge_sync_queue` com índice `by_user`, sendo limpos automaticamente por `wipeUserStudioLocalRecovery` e `wipeAllStudioLocalRecovery`.
- [x] **Isolamento `packages/studio-core`:** `0` imports `@/` e sincronização binária verificada no `HUB LabDiv` (`104` arquivos).
- [x] **CSS sem colisão de tema:** `.studio-doc-sheet` e `.studio-math-chip` usam exclusivamente CSS custom properties semânticas (`--bg-surface`, `--text-primary`, `--accent-primary`, `--accent-secondary`).

---

## 4. Roteiro Curto de Teste Manual (Pré-Wave 1)

1. Confirmar que não houve impacto visual na navegação atual do Aurtistic e do Studio (Etapas 1, 2 e 3 existentes continuam abrindo normalmente nos modos Claro e Escuro).
2. Confirmar que `HUB LabDiv` também abre `/studio` e `/enviar` sem erros de CSS ou import após a sincronização de `packages/studio-core` (`104` arquivos).
3. Validar que não há nenhum bloqueio de ambiente antes de disparar a **Wave 1 — Lote 1 (`1A` Word/Docs + `1B` LaTeX Dual + `1C` Motor Vetorial)**.

---

## 5. Confirmação de `HARD STOP 0`

**`HARD STOP 0` concluído e validado.**  
Aguardando o seu **"ok"** para iniciar a **Wave 1 — Lote 1 (`1A` + `1B` + `1C` em paralelo)**.
