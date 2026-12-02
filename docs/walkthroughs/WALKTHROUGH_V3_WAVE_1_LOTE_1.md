<!-- Este programa é um software livre (Licença AGPLv3) -->
# Walkthrough V4 — Wave 1, Lote 1 (`1A` Word/Docs + `1B` LaTeX Dual + `1C` Motor Vetorial)

**Data:** 2026-11-29  
**Status:** **Mini-Gate 1 aprovado (`exit 0`)** — aguardando `"ok"` para disparar o **Lote 2 (`1D` + `1E` + `1F`)**.

---

## 1. Arquivos Criados e Modificados por Subagente

### Agente 1A — Editor de Texto Word/Docs
- [md-latex-tokenizer.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/md-latex-tokenizer.ts) *(MOD)* — scanner em duas passagens imune a `R$ 20`, `R$20`, `US$50`, `$10 e $20`, preservando `\$` escapado e `$$...$$` multilinha, além de `==marca-texto==`, `{align:...}`, checklists e callouts `> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`.
- [rich-doc-serializer.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/rich-doc-serializer.ts) *(NEW)* — `markdownToRichHtml`, `richHtmlToMarkdown`, `sanitizePastedHtmlToMarkdown` (remoção de `docs-internal-guid*`, `script`, `style`, `on*`, bloqueio `javascript:`/`data:`), `extractRichDocOutline` (`H1–H3`), `countCleanWords` e `hydrateMathChipsInRoot` (via `renderKatexInto`, zero `createRoot`).
- [StudioSafeMarkdownView.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioSafeMarkdownView.tsx) *(MOD)* — renderização JSX pura usando `StudioKaTeXSpan` lazy, tabelas GFM, checklists, `<mark>`, `{align:...}` e callouts científicos em tokens semânticos.
- [StudioWordDocEditor.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioWordDocEditor.tsx) *(NEW)* — raiz com `data-studio-precision="true"` e `.studio-doc-sheet`, foco/seleção preservados (`savedRangeRef` + `onMouseDown.preventDefault()`), bloqueio IME, exclusão atômica de chips, Undo/Redo (50 estados), toolbar desktop/mobile (1 linha + `+ Inserir`), tabela `5×5` + `Tab`/`Shift+Tab`/`Enter`, Slash Commands (`/`), Sumário `H1–H3`, `Ctrl+F`/`Ctrl+H`, Modo Foco e trava `readOnly`/`isApproved`.
- [test_studio_word_doc_serializer.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_word_doc_serializer.mjs) *(NEW)* — suíte unitária completa.

### Agente 1B — Modo LaTeX Dual (Overleaf Desktop & Mobile Guiado)
- [latex-bib-utils.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/latex-bib-utils.ts) *(NEW)* — `parseBibEntries`, `extractLatexSectionOutline` (`.tex` e `.md`) e `indentSelectedLines` (`Tab`/`Shift+Tab`).
- [StudioLatexDocumentEditorInner.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioLatexDocumentEditorInner.tsx) *(MOD)* — raiz `data-studio-precision="true"`, KaTeX 100% lazy (`StudioKaTeXSpan` + `StudioLatexFormulaBox`), Desktop 2 telas Overleaf (gutter 1:1 `whitespace-pre` + `Tab` + autocomplete `@chave`/`.bib` + sumário clicável), Mobile folha A4 sempre visível + ponto de inserção + barrinha horizontal + `"Ver código completo"`, coerência `.md` vs `.tex`/`.bib` e trava `isReadOnly`/`isApproved`.
- [StudioLatexDocumentEditor.tsx](file:///home/stangorlini/Aurtistic/packages/studio-core/src/components/StudioLatexDocumentEditor.tsx) *(MOD)* — wrapper `next/dynamic` (`ssr: false`) preservado.
- [test_studio_latex_dual.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_latex_dual.mjs) *(NEW)* — suíte unitária + validações estáticas.

### Agente 1C — Motor Vetorial & AST LaTeX SVG/PDF
- [latex-canvas-renderer.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/latex-canvas-renderer.ts) *(MOD)* — fallback limpo no AST para `\begin{aligned}`, `\begin{align}`, `\cancel{}`, `\boxed{}`, `\text{}`, `\mathbf{}`, `\mathrm{}` + `renderLatexFormulaToSvgFragment` emitindo SVG puro (`<text>`, `<line>`, `<path>`, `<rect>`, `<g>`, zero `<foreignObject>`).
- [vector-qrcode.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/vector-qrcode.ts) *(NEW)* — `generateVectorQrPath` com `import('qrcode')` 100% lazy.
- [vector-scene-engine.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/vector-scene-engine.ts) *(NEW)* — implementação completa de `VectorSceneEngineApi` (CRUD de nós, grupos, alinhamento/distribuição, Smart Guides, Bézier, Clipping Mask, import SVG sanitizado, gráficos/diagramas, 6 templates incluindo Trifold com guias de dobra, `inspectSceneDpi` `< 150 DPI` e `runPreflight`).
- [vector-exporter.ts](file:///home/stangorlini/Aurtistic/packages/studio-core/src/lib/vector-exporter.ts) *(NEW)* — `VectorExporterApi` completo (`.svg` puro, PDF vetorial via `jspdf` lazy com sangria `3mm` + marcas de corte, PNG 300 DPI + opção `upscaleLowDpiImages`).
- [test_studio_vector_engine.mjs](file:///home/stangorlini/Aurtistic/tests/test_studio_vector_engine.mjs) *(NEW)* — 8/8 suítes unitárias passando.

*(Intocáveis preservados: `canvas-renderer.ts` e `studio-exporter.ts`.)*

### Conferências Pré-Lote 1 (Solicitadas pelo Usuário)
- `HUB LabDiv/package.json`: `qrcode@^1.5.4` (L68) e `rehype-sanitize@^6.0.0` (L79) já presentes.
- [Aurtistic/package.json](file:///home/stangorlini/Aurtistic/package.json): `dompurify` e `@types/dompurify` instalados.
- `--text-primary`: confirmado em `:root`, `.dark` e temas org de `Aurtistic/src/app/globals.css` e `HUB LabDiv/src/app/globals.css`.

---

## 2. Saída Real dos Gates e Testes Executados (Mini-Gate 1)

| Gate / Teste | Resultado | Exit Code |
| --- | --- | --- |
| `node tests/test_studio_word_doc_serializer.mjs` | `✅ Todos os testes de tokenizer e rich-doc-serializer passaram com sucesso!` | `0` |
| `node tests/test_studio_latex_dual.mjs` | `Todos os testes do Agente 1B (LaTeX Dual) passaram com sucesso!` | `0` |
| `node tests/test_studio_vector_engine.mjs` | `ALL VECTOR ENGINE TESTS PASSED!` (8/8 suítes) | `0` |
| `node scripts/audit-card-nesting.mjs --scope=studio --fail-on-error` | `116` arquivos `.tsx` auditados: `0` fundos dark hardcoded, `0` cards aninhados | `0` |
| Auditoria estática (`AGPLv3`, `0` `@/`, `0` `alert/confirm/prompt`, `0` `TODO/FIXME`, `0` hex no UI chrome, `data-studio-precision="true"`) | `ZERO_HEX_UI`, `data-studio-precision="true"` em `StudioWordDocEditor.tsx:888` e `StudioLatexDocumentEditorInner.tsx:813`, zero violações | `0` |
| `NODE_OPTIONS="--max-old-space-size=1024" npx tsc --noEmit` (**Aurtistic**) | `TSC_AURTISTIC_OK` (0 erros) | `0` |

---

## 3. Checklist de Não-Regressão

- [x] `canvas-renderer.ts` e `studio-exporter.ts` fotográficos permanecem 100% intactos.
- [x] `StudioLatexDocumentEditor.tsx` mantém interface de props compatível com `StudioScriptWorkbench.tsx`.
- [x] `StudioSafeMarkdownView.tsx` mantém compatibilidade de renderização sem `dangerouslySetInnerHTML`.
- [x] Zero imports `@/` em `packages/studio-core/src` (pronto para `sync-studio-core.mjs` no `HARD STOP 1`).

---

## 4. Roteiro Curto de Teste Manual (Após Wave 2 plugar os workbenches)

1. No `StudioWordDocEditor` (quando plugado na Wave 2): digitar `"R$ 20 e R$50 com $E=mc^2$"` e testar `/tabela`, `/callout`, `Ctrl+F` e Sumário.
2. No `StudioLatexDocumentEditorInner` (Desktop `1280px` e Mobile `375px`): validar gutter 1:1 + `@chave` `.bib` no Desktop e folha + quadradinho + `"Ver código completo"` no Mobile.
3. No motor vetorial (`vector-scene-engine` / `vector-exporter`): validar na Wave 2 junto à UI `1D` a criação de Trifold, QR Code, fórmula `\begin{aligned}` e exportação SVG/PDF com sangria `3mm`.

---

## 5. Confirmação de Parada (Mini-Gate 1)

**Wave 1 — Lote 1 (`1A` + `1B` + `1C`) concluído e validado.**  
Aguardando o seu **"ok"** para disparar a **Wave 1 — Lote 2 (`1D` UI Prancheta Gráfica + `1E` Motor NLE & Ponte FFmpeg + `1F` UI Timeline, Palco & Voz)**.
