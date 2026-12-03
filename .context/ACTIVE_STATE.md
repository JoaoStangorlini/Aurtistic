# Active State — Aurtistic
Atualizado em: 2026-12-03T09:30:00-03:00

## Bloco 1 (Waves 1–4) — CONCLUÍDO ✅
- **Wave 1:** Migration `29_studio_unlimited_drafts_and_org_trash.sql` (rascunhos infinitos por `draft_id` + Lixeira da Org com soft-delete e RBAC admin no `DELETE`), helper `formatSavedTime(ts)` contra `Invalid Date`, correção de key duplicada `resume-1` em `StudioLauncherView.tsx`, remoção do limite de 3 slots em `/api/studio/drafts`, `StudioContext.tsx`, `studio-idb.ts` e `useStudioAutoSave.ts`.
- **Wave 2:** Endpoint `POST /api/vault/copy-to-org` em `servidor/server.js` (cópia de arquivo individual para `.studio-assets/<projectId>/<arquivo>`), integração em `resolvePersonalMediaForOrg` (`studio-transfer-actions.ts`), limite visual de 9 cards + `Ver todos` + menu `...` (`Mover / Copiar`, `Duplicar`, `Mover para Lixeira`) + aba Lixeira com RBAC em `StudioLauncherView.tsx`.
- **Wave 3:** `devIndicators: false` em `next.config.ts`, `Navbar.tsx` sem overflow em `375px`, CTA unificado `Compartilhar` (`share`) inclusive no Modo Projeto, popovers fechando com `pointerdown`/`Escape`, pílula Undo/Redo limpa, painéis laterais `dual-studio` reais + `stageBounds`, pílula `1 / N ▾` acima do canvas, setas `‹`/`›`, swipe/drag horizontal, preview real da tela vizinha, reordenação drag-and-drop + `↑`/`↓` e clique fora desselecionando.
- **Wave 4:** `StudioFanMenu.tsx` fecha com clique/toque fora ou `Escape`, `enableDesktopFanMenu` conectado ao `workspaceLayout`, ferramentas de arquivo abrindo nos painéis laterais em `md+`.

## Portões
- `npm run verify:silent` (TSC + ESLint + `server.js`): ✅
- `wave3_studio.test.mjs`, `wave4_fan_menu.test.mjs`, `test_wave1_unified_save_and_branches.mjs`, `test_wave2_transfer_and_branches.mjs`: ✅
- Nota: `test_studio_stability_and_isolation.mjs` falhou ao compilar `studio-session-keys.ts` isolado no `/tmp` sem `studio-helpers.ts` (será unificado na Wave 7).
