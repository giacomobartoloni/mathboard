<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# agent/ — AI-assistant (MCP) toolset

Everything that lets an AI assistant drive MathBoard lives here, apart from the
few hooks the app itself must load (listed at the end). Nothing in this folder is
needed to run, build or change the drawing app.

| Folder | What |
|---|---|
| `dev/` | Browser "agent mode" for development: command contract, capture, bridge (`npm run dev:agent`). |
| `mcp-app/` | Remote MCP Apps: board viewer (`viewer/`) and local dev host (`dev/`), served by `mcp/*.html` and built with `npm run build:mcp`. |
| `settings/` | The desktop app's Local MCP settings window. |
| `worker/` | Remote MCP Worker (`wrangler.mcp.json`). |
| `tools/` | Build, discovery, schema, registry publishing and local test runners; `ci/` native smoke; `phase-d-probe/`. |
| `e2e/local/`, `e2e/remote/` | Playwright suites (`agent/playwright.agent.config.js`, `agent/playwright.mcp.config.js`). |

Outside this folder, kept where they are on purpose:

- `src-tauri/src/mcp/` — the desktop Local MCP server (Rust modules must live in the crate).
- `mcp/*.html`, `wrangler.mcp.json`, `remote-mcp-server.json` — public URLs, deployment config and the MCP Registry record.
- `src/board/agent/`, `src/platform/desktopBoardBridge.js`, `src/analytics/mcp.js` —
  app-side hooks the editor and the site Worker import.
