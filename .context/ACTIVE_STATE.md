# Active State — Aurtistic
Atualizado em: 2026-12-02T17:04:30-03:00

## Evolução de Formas e Elementos do Studio — CONCLUÍDA ✅
- **Borda Arredondada & Opacidade:** `borderRadius` (slider + numérico + presets `0/8/16/32/Máx`) em retângulos, cards e balões; `opacity` (`0%–100%`) universal no menu de contexto e painel `Elementos`, refletindo no canvas, miniaturas, Undo/Redo, Cofre e exportação (`canvas-renderer.ts`).
- **Cards Lousa Branca (IDV + Degradê):** `whiteboard-card` com bordas dinâmicas da IDV ativa + variação degradê tricolor (`#FF1E56 → #00D4FF → #00FF66`) respeitando `borderRadius` via `LinearGradient` + `roundRect`, sombra externa e duplo clique para escrever dentro.
- **Encaixar, Agrupar e Mesclar:** Seleção múltipla e menu de contexto oferecem `Encaixar Foto na Forma`, `Encaixar Texto na Forma`, `Agrupar (Ctrl+G)` / `Desagrupar (Ctrl+Shift+G)`, `Mesclar Seleção` (rasterização PNG com Undo), além de `Encaixar Foto`, `Adicionar Texto Dentro`, `Ajustar Enquadramento` e `Desencaixar` em formas individuais.
- **Nova Biblioteca de Elementos:** Setas vetoriais redesenhadas (fina, grossa, redonda, curva, dupla, tracejada), ícones do Instagram, indicadores de Carrossel e destaques; removidos rótulos internos `Submenus 16–17`.
- **Camadas & Cor Rápida IDV:** Ligadura quebrada `layers_spark` substituída por SVG inline em `StudioLayersPanel.tsx`; `getOrgQuickSwatches` (`org-brand-tokens.ts`) unifica `Cor Rápida` em palco, pincel, elementos, picker e paleta.

## Portões
- `npm run verify:silent` (TSC + ESLint + `server.js`): ✅
- `tests/wave3_studio.test.mjs` + `tests/test_studio_stability_and_isolation.mjs`: ✅
