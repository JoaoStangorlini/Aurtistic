# Walkthrough V3 — Wave 3: Animações Reativas, Botões Magnéticos & Integração Cross-Repo

> Gerado em: 2026-11-29T13:28:55-03:00
> Status: **HARD STOP 3 — aguardando "ok" do usuário para Wave 4 (Final)**

---

## 1. Escopo da Wave 3

| Sub-objetivo | Descrição |
|---|---|
| **3A — Camada de Motion (`framer-motion` leve & GPU-only)** | Primitivos `ReactiveCard`, `SegmentedPillSwitch`, `SplashExpand` em `packages/studio-core/src/components/motion/` usando exclusivamente `m.*` + `<LazyMotion features={domAnimation}>`, respeitando `prefers-reduced-motion` e zero card aninhado. |
| **3B — Botões Magnéticos & CSS Global** | `GlobalButtonEffects.tsx` no `Aurtistic` ignorando `[data-studio-precision="true"]`, `[data-no-magnetic]`, `[data-dnd-zone]`, `[data-vault-select]`, `[data-photo-inspect]` e `[data-context-menu]`. Estilos CSS espelhados em `Aurtistic/src/app/globals.css` e `HUB LabDiv/src/app/globals.css`. |
| **3C — Cross-Repo & Sanitização KaTeX** | `InPlaceFilePreviewModal.tsx` (com `AurtisticFileViewer` + `AurtisticStreamPlayer`), `audit-card-nesting.mjs` no `HUB LabDiv`, `SDOCX_SANITIZE_SCHEMA` + `rehypeSanitize` em `SdocxArticleRenderer.tsx` e `TextBlock.tsx` preservando KaTeX/MathML/tabelas. |

---

## 2. Arquivos Criados / Modificados

### Aurtistic (`packages/studio-core` & `src/`)
- `packages/studio-core/src/components/motion/ReactiveCard.tsx`
- `packages/studio-core/src/components/motion/SegmentedPillSwitch.tsx`
- `packages/studio-core/src/components/motion/SplashExpand.tsx`
- `packages/studio-core/src/components/motion/index.ts`
- `src/components/motion/GlobalButtonEffects.tsx`
- `src/app/layout.tsx` (`<LazyMotion features={domAnimation}>` + `<GlobalButtonEffects />`)
- `src/app/globals.css` (regras GPU-only + `prefers-reduced-motion` + `[data-studio-precision="true"]`)
- `tests/test_studio_wave3_motion_static.mjs`
- `tests/test_hub_sdocx_sanitize.mjs`

### HUB LabDiv
- `src/app/globals.css` (espelho das regras GPU-only + `prefers-reduced-motion`)
- `scripts/audit-card-nesting.mjs` (portado do `Aurtistic`)
- `src/lib/sdocx-sanitize-schema.ts` (schema customizado `SDOCX_SANITIZE_SCHEMA` preservando MathML, `katex-*`, `aria-hidden`, `style`, tabelas e `mark`)
- `src/components/reading/SdocxArticleRenderer.tsx` (`rehypeSanitize` com `SDOCX_SANITIZE_SCHEMA`)
- `src/app/enviar/components/blocks/TextBlock.tsx` (`rehypeSanitize` com `SDOCX_SANITIZE_SCHEMA`)
- `src/components/reading/InPlaceFilePreviewModal.tsx` (preview in-place usando `AurtisticFileViewer` e `AurtisticStreamPlayer`)

---

## 3. Saída Real dos Portões (HARD STOP 3)

| Gate | Resultado |
|---|---|
| `sync-studio-core.mjs && --check` | ✅ 121 arquivos sincronizados, 0 imports `@/` |
| `test_studio_wave3_motion_static.mjs` | ✅ OK |
| `test_hub_sdocx_sanitize.mjs` | ✅ OK |
| Suíte `test_studio_*` (16) + `desktop-core.test.mjs` | ✅ todos passaram |
| `npm run verify:silent` (Aurtistic) | ✅ TSC + Lint + Server.js (0 erros) |
| `audit-card-nesting.mjs --scope=studio --fail-on-error` (Aurtistic) | ✅ 125 arquivos, 0 violações |
| `audit-card-nesting.mjs --scope=studio --fail-on-error` (HUB LabDiv) | ✅ 88 arquivos, 0 violações |
| `tsc --noEmit` — Aurtistic | ✅ exit 0 |
| `tsc --noEmit` — HUB LabDiv | ✅ exit 0 |
| `tsc --noEmit` — desktop/ | ✅ exit 0 |

---

## 4. Checklist de Não-Regressão

- [x] `<LazyMotion features={domAnimation}>` ativo no `Aurtistic` e no `HUB LabDiv`
- [x] Zero imports completos de `motion.` nos primitivos de `packages/studio-core/src/components/motion/`
- [x] `GlobalButtonEffects` ignora `[data-studio-precision="true"]`, `[data-no-magnetic]`, `[data-dnd-zone]`, `[data-vault-select]`, `[data-photo-inspect]`, `[data-context-menu]`
- [x] `SdocxArticleRenderer` e `TextBlock` preservam KaTeX, MathML, `{align:...}` e tabelas via `SDOCX_SANITIZE_SCHEMA`
- [x] 121 arquivos sincronizados Aurtistic → HUB LabDiv sem divergências

---

## 5. Roteiro Curto de Teste Manual

1. **Botões Magnéticos (`Aurtistic`)**: passar o cursor sobre botões da barra de tarefas/dashboard e confirmar atração suave; abrir qualquer editor Studio (`[data-studio-precision="true"]`) ou `PhotoInspectModal` e confirmar que os botões permanecem estáticos.
2. **Reduced Motion**: ativar `prefers-reduced-motion: reduce` no DevTools e confirmar que `ReactiveCard`, `SegmentedPillSwitch`, `SplashExpand` e `GlobalButtonEffects` não animam.
3. **Artigo Científico (`HUB LabDiv`)**: abrir artigo com fórmulas KaTeX (`$$...$$`) e alinhamento `{align:center}` e confirmar renderização intacta com `rehypeSanitize`.
4. **Preview In-Place (`HUB LabDiv`)**: abrir `InPlaceFilePreviewModal` com URL de stream Aurtistic e com arquivo comum para validar `AurtisticStreamPlayer` e `AurtisticFileViewer`.
