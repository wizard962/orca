# Vetta Themes

Run `orca plugin install ./plugins/vetta-themes` from the repository root. In **Settings → Appearance**, choose a Vetta theme for each light and dark app theme slot. Start with **Vetta Mono Light** and **Vetta Mono Dark**.

Mono, Classic, Rosé Pine and Sakura include both modes. Paper is light only. This data plugin changes colors only.

The palettes come from OpenVetta revision `d4e70c6be` in `apps/desktop/src/renderer/shared/theme/themes/{mono,default}.ts` and the classic and seasons color theme packages under `packages/plugins/externals`. The sidebar uses muted, the tab bar uses panel, user messages use secondary, and code blocks use the canvas color. Links use the focus ring color. Deleted lines and files use the destructive color.

To clear Orca’s 4.5∶1 contrast threshold while preserving every primary color, Mono Dark uses `#818181` for muted and chat captions, Rosé Pine Light uses `#6a6682` for muted captions, and Classic Dark uses black text on primary buttons.
