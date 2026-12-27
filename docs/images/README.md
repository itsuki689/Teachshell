# Product screenshots

## Workspace navigation

[Navigation and material filters](navigation-filters.png) shows the current sidebar, toolbar bell and material filters. The [browser test](../../desktop/tests/browser-navigation.mjs) captures the Vue interface at 1260 × 800 with a temporary sample library, a fixed clock and the sidebar at its widest setting. Run `npm run test:browser` from `desktop/` to reproduce it.

## Calendar and library

Captured on 2026-12-07 from the Teachshell 0.3.24 development build on macOS, using the real Electron UI and a disposable fictional library. The sample includes eight courses, nested lecture folders, study tasks, deadlines and campus activities. No account or user library data is included.

- `week.png`: weekly timetable and personal plans, light theme.
- `library.png`: nested course materials, light theme.
- `month-dark.png`: monthly plans, dark theme.

Viewport: 1440 × 876 CSS pixels (Retina capture). Captures are unretouched; only synthetic library contents and normal UI controls were used. Browser plugin was not available; Electron / Playwright verified the window identity, rendered content, theme changes, navigation and absence of renderer errors.

## Plugin management

Captured on 2026-12-11 from a packaged macOS build of [`42dee7d`](https://github.com/itsuki689/Teachshell/commit/42dee7de5349728d3f1ead56439cead2cc793cc5) at 1260 × 800 CSS pixels (Retina). The [Electron example suite](../../desktop/tests/plugin-examples.e2e.mjs) used a disposable library, sample courses and signed test plugins. These unedited screenshots show the development build. The listed test plugins are installed by the suite.

- [Plugin catalog](plugin-catalog.png) shows the optional fourth sidebar shortcut and the two plugin groups.
- [Shortcut settings](plugin-shortcut-settings.png) shows the gear icon selected and the navigation permission enabled.
