# Responsive and locale acceptance notes

Base SHA: `48ba0f17c906b6ebbfdd2c9a387b168f146c33d7`.
Branch: `task/responsive-locale-coverage`.
Checkout: `C:/Users/Slava/AppData/Local/Temp/CoDataForge-worktrees/responsive-locale-coverage`.

## Changes

Quality Scan copy has RU/EN title, state, summary, result, score bucket, toast, and accessible labels. The panel header wraps and its panel uses `min-w-0` for narrow widths. RU unit assertions use actual Cyrillic source strings.

The Playwright smoke opens `/app.html#/` and registers two independent synthetic owners, one initially in English and one initially in Russian. It confirms each saved locale through `/auth/me`, creates an owner project through the API, stages synthetic JSONL with the normal upload endpoint, and polls the normal import job endpoint until it succeeds with exactly 2 imported records and no errors. This exercises the server project UX and real Russian labels without depending on locale switching or an existing account. A separate English-to-Russian UI switch check waits for the preferences PATCH response and verifies the saved profile and Russian settings heading; any non-2xx response (including 403) fails the smoke explicitly. Because registration uses a same-origin API fetch outside React, each fixture performs a full app reload and waits for the authenticated dashboard heading before hash-route checks; this ensures AuthGate sees the new session.

## Verification

- `pnpm test`: 41 files, 713 tests passed on the previous commit. After adding two RU assertions, rerun the command below before merging.
- `pnpm build`: passed for the Quality Scan implementation. Vite reports existing chunks above 1500 kB.
- `node --check frontend/scripts/responsive-locale-smoke.mjs`: rerun for the current helper before commit.
- A live run in this attached environment was attempted at `http://127.0.0.1:5173`; it stopped before any assertion with `ERR_CONNECTION_REFUSED` at `/app.html`. No test account/project was created in that attempt. The target machine's running app is not reachable from this executor.

## Commands

Install Playwright and Chromium only in a separate temporary directory. Set BASE URL to the local loopback frontend whose `/app.html` is served and whose `/api/v1` proxy reaches the already running API/worker/PostgreSQL stack. No Docker is used.

```powershell
$tool = Join-Path $env:TEMP 'cdf-playwright-tool'
npm install --prefix $tool --no-save playwright
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $tool 'browsers'
& (Join-Path $tool 'node_modules\.bin\playwright.cmd') install chromium
$env:CDF_PLAYWRIGHT_MODULE = Join-Path $tool 'node_modules\playwright\index.mjs'
$env:CDF_BASE_URL = 'http://127.0.0.1:5173'
node frontend/scripts/responsive-locale-smoke.mjs
```

The script generates separate unique logins for its English and Russian synthetic registrations, plus a unique password. Password is not printed. Account and project remain in the test database after the run; the smoke does not delete them.

## Coverage

For RU/EN × light/dark × 1440/1024/390/320 CSS-pixel viewport combinations:

- `/app.html#/`: dashboard heading, visible New project action, open/close create dialog
- `/app.html#/p/:projectId/data`: open command palette and choose Quality, confirming actual navigation
- `/app.html#/p/:projectId/quality`: server Quality heading and duplicate scan action; one real scan is run against the two synthetic records and must show no duplicates
- `/app.html#/p/:projectId/import`: import heading, Paste tab, and text input
- `/app.html#/p/:projectId/export`: server project heading and Server export section; one real export is started with drafts included and must reach Ready to download
- `/app.html#/settings`: localized settings heading and appearance switch

At each route the script compares both `document.documentElement.scrollWidth` and `document.body.scrollWidth` to the actual viewport. It checks rendered locale-specific headings/actions and verifies theme from the settings switch and root `light` class. Editor variants are excluded. Each locale session runs one real server scan and one real server export, while controls/routes are checked in every combination. Playwright trial clicks wait for hydrated actionable controls without fixed sleeps. Theme PATCH results are checked when a theme change is needed. The separate locale switch assertion is not counted as matrix coverage and cannot mask a failed PATCH.

Real 200% desktop browser zoom remains separate. Set Chromium browser zoom to 200% and check text readability, clipping, reflow, and focus visibility. The script does not substitute viewport scaling or CSS transforms for browser zoom.
