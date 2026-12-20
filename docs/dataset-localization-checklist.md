# RU/EN UI check: dataset filters and inspector

1. Set the interface language to English, open a dataset with examples, and verify FilterBar labels, split/type options, and clear action are English.
2. Open an example and verify InspectorPanel buttons, tooltips, tag controls, save/revert labels, confirmation text, and changed-state labels are English.
3. In the message editor, verify role selection, move/delete controls, training-loss switch, reasoning and tool-call labels, and validation message are English.
4. Change the interface language to Russian and repeat. Check button `aria-label` values and dynamic inspector states (flagged/unflagged, reviewed/unreviewed, unsaved/saved) match the visible language.
5. Confirm filtering, selection, editing, save, and delete still behave as before.

Automated: `pnpm typecheck`; `pnpm exec vitest run src/lib/locale.test.ts`.
