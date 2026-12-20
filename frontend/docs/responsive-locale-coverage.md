# Responsive and locale acceptance notes

Base SHA: `48ba0f17c906b6ebbfdd2c9a387b168f146c33d7`.
Branch: `task/responsive-locale-coverage`.
Checkout: `C:/Users/Slava/AppData/Local/Temp/CoDataForge-worktrees/responsive-locale-coverage`.

## Change

Quality Scan had English-only headings, empty/progress/error feedback, score labels, summaries, and accessible labels while the app supports Russian. Added RU/EN scan copy and focused unit tests. The scan panel header now wraps and the panel uses `min-w-0` for narrow viewports.

## Verified here

- `pnpm test`: 41 files, 713 tests passed.
- `pnpm build`: passed. Vite reports existing chunks above 1500 kB.
- `node --check frontend/scripts/responsive-locale-smoke.mjs`: passed.
- Live browser/PG checks were not run here. No Docker was installed or started.

## Playwright smoke

The script creates a uniquely named synthetic account through registration and a project through the UI, then imports two synthetic conversations through Paste preview. It never reads or uses an existing account. The script refuses non-loopback base URLs. It checks document and body scroll widths against the viewport, a visible main heading and important action buttons, RU/EN labels, and both themes at each width.

Install Playwright and Chromium into a separate temporary tool directory, then run against an already started runtime:

```powershell
$tool = Join-Path $env:TEMP 'cdf-playwright-tool'
npm install --prefix $tool --no-save playwright
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $tool 'browsers'
& (Join-Path $tool 'node_modules\.bin\playwright.cmd') install chromium
$env:CDF_PLAYWRIGHT_MODULE = Join-Path $tool 'node_modules\playwright\index.mjs'
$env:CDF_BASE_URL = 'http://127.0.0.1:8080'
node frontend/scripts/responsive-locale-smoke.mjs
```

`CDF_SMOKE_LOGIN` and `CDF_SMOKE_PASSWORD` are optional overrides for a dedicated synthetic registration. Without them, each run generates a unique synthetic login and password. The login and created project name are printed; the password is never printed. The script does not delete the account or project.

Routes checked for every RU/EN × light/dark × 1440/1024/390/320 CSS-pixel combination:

- `/#/` dashboard and New project action
- `/#/p/:projectId/data` project command palette and navigation option
- `/#/p/:projectId/import` import heading and Paste tab
- `/#/p/:projectId/quality` quality heading and Find duplicates action
- `/#/p/:projectId/export` export heading and Download ZIP action
- `/#/settings` settings heading and appearance switch

The smoke does not cover editor variants. It checks actual CSS viewport sizes and does not emulate 200% zoom. Verify real desktop browser zoom separately by setting Chromium's browser zoom to 200%, then check reflow, focus visibility, clipping, and readable text. Record browser and OS. A doubled viewport or CSS transform does not count.
