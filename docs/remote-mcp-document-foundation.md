# MathBoard Remote MCP Apps local implementation

Status: experimental, not publicly enabled. A separate disabled deployment candidate is described in [Remote MCP deployment](remote-mcp-deployment.md); the existing standalone production configuration remains isolated.

This document records the implementation that extends the original document-foundation work. The original source-level decisions and their provenance remain in the file history and in the MathBoard AgentWorklog. MathBoard stays local-first: the remote Worker is a delegated authoring service, and the MCP Apps frontend is a read-only viewer.

## Architecture and boundaries

The local flow is:

```text
AI/MCP host → stateless Worker MCP endpoint → semantic BoardDocument commands
            → encrypted working board in local R2 → MCP Apps viewer
            → immutable encrypted share → existing MathBoard import workflow
```

- `worker/remoteMcpServer.js` registers the official MCP SDK server, typed semantic tools, the `ui://mathboard/board.html` resource and app-only viewer tools. It executes the renderer-independent `executeDocumentCommand` and reuses existing semantic validation, encryption, and share format; it does not import the canvas-bound `BoardDocumentCommandService`.
- `worker/mcpLocal.js` is the local-only `/mcp` route wrapper around Cloudflare's official stateless handler. It bounds request bodies before protocol parsing. It is not imported by the production Worker entry point or enabled by the production Wrangler configuration.
- `worker/workingBoards.js` stores encrypted working documents in the isolated `mcp-boards/` R2 prefix. Each write re-encrypts with the same capability key and a new AES-GCM nonce, uses the committed ETag as the expected version, and reads back after an uncertain write. A no-op keeps the ETag. Snapshot publication checks the requested version and creates an independently keyed immutable share in the existing `boards/` prefix.
- The Worker decrypts documents while processing authorized commands. The AI host receives the working-board capability and can use it. This is not end-to-end encryption against the executing Worker or AI host. R2 stores ciphertext and expiry metadata, not board keys or plaintext.
- `src/mcp/viewer/McpBoardViewer.vue` is a dedicated Vue viewer. It uses Fabric `StaticCanvas`, the existing BoardDocument materializer, MathJax SVG renderer and plot builder. It does not start editor history, local library persistence, analytics, desktop services or normal editing gestures. Zoom, fit and pan only change the view. Refresh replaces the displayed committed version only after successful materialization; a failed refresh retains the last rendered frame. If the host switches board capabilities, a retained prior frame cannot be published with the new reference; publication stays disabled until that board renders successfully. Publication, readback and link opening have a single busy owner scoped to the current capability generation. A same-board refresh preserves uncertain publication recovery, but an earlier version cannot trigger navigation. A capability replacement or teardown invalidates late responses; no automatic replay or cross-instance recovery storage is introduced. The viewer and standalone editor share the same AUTO theme-sync rule: plots follow their semantic theme, only explicitly AUTO formulas/shapes/text recolor, and explicit no-paint surfaces stay unpainted. Its full-area board canvas uses the shared `createBoardGridPattern` presentation helper, while the shared `ZoomPanel` preserves the viewing controls. The host supplies app identity, so the viewer does not render the standalone wordmark or load its Satisfy font. The viewer follows host light/dark context until a local theme choice, and supports Light, Dark and Chalkboard without editing the document. Fit centers board content in the area clear of the header and controls; reset returns to 100% around the viewport center.
- `src/mcp/viewer/bridge.js` is the host bridge boundary. `main.js` connects the official resource-teardown request to an idempotent Vue unmount and awaits canvas disposal before acknowledging it; the transport stays available for the response. Connection failure also unmounts the viewer. Render invalidation aborts active plot computation and prevents subsequent node materialization through the existing materializer hooks; generation fences remain for non-cancellable work. `src/mcp/dev/main.js` is a local MCP Apps host using the official client and bridge. Before creating a replacement viewer it tears down and closes the previous bridge, so its message listener cannot duplicate a later tool call. Its response selector injects only explicitly selected failure/race responses; the normal create, mutate, read, publish and import acceptance path uses the real local Worker and R2.
- The standalone app receives the existing share link and runs its existing import flow. That creates fresh local object IDs in the user's local board library. Later local edits do not modify the remote working board.
- `tests/integration/workingBoardsWorker.js` is a test-only Worker entry point for running the actual application modules in Wrangler's local workerd harness. `tests/integration/wrangler.workerd.json` binds an isolated synthetic R2 bucket; it has no remote binding or Cloudflare credentials.

### Exposed semantic tools

See [Remote authoring and layout verification](remote-mcp-authoring.md) for the lesson workflow and regression case.

| Tool | Visibility | Effect |
| --- | --- | --- |
| `mathboard_help` | Model | Reports the supported subset and version rule. |
| `mathboard_boards_create` | Model | Creates an encrypted working board and returns its capability. |
| `mathboard_create_many` | Model | Creates a bounded batch of text, formula, rectangle and plot objects. |
| `mathboard_update` | Model | Updates supported fields on one top-level semantic object. |
| `mathboard_update_many` | Model | Updates up to 100 distinct top-level objects atomically. |
| `mathboard_delete` | Model | Deletes one top-level semantic object. |
| `mathboard_observe` | Model | Reads current semantic content and committed version. |
| `mathboard_show_board` | Model | Loads the viewer resource with a board reference and committed document. |
| `mathboard_get_document` | App | Refreshes the current committed document. |
| `mathboard_publish_share` | App | Publishes exactly the displayed version to an independent immutable share. |
| `mathboard_check_publication` | App | Checks a recovered publication outcome without replaying the write. |

Every mutation requires an explicit board reference and expected version. Tool visibility is a UX convention, not an authorization boundary. The viewer has no editing controls, but a capability holder can invoke model-facing mutation tools.

Document validation does not prove that every LaTeX formula or plot expression is renderable. Materialization errors are surfaced without replacing the last-good frame. Remote authoring intentionally does not expose renderer-dependent editing commands, nested-object mutation, viewport claims, selection or screenshots. Supporting hosts can receive versioned layout measurements from the viewer after a successful render.

Changed documents are capped at 480 KiB of serialized UTF-8 JSON before encryption and conditional storage write. An oversized mutation returns `board_too_large` and the current committed version without writing. The transport's 512 KiB response limit is a separate bound. If a working-board create commits but its acknowledgement is lost, the structured error carries a recovery reference including the newly generated capability; the client must call `mathboard_observe` with that reference before retrying creation. Do not log or persist that recovery capability. An uncertain share publication similarly returns a version-bound recovery reference; the viewer checks it with `mathboard_check_publication` before offering another publication. Delayed publication responses remain tied to the board ID and displayed version captured when the request began, so a response for an older version cannot open or replace a newer displayed version.

### Locally verified package set

The generated npm lockfile currently resolves MCP TypeScript client `2.4.0`, server `2.4.0`, MCP Apps `2.0.4`, Cloudflare Agents `0.34.1`, Zod `4.6.7`, Wrangler `4.154.0`, and Vite `6.4.5`. This is the combination exercised by the local protocol, build and browser suites; it is not a claim of compatibility with every external MCP host. `npm ci` on the local Node `22.16.0` runtime reports non-fatal engine/optional-peer warnings from transitive packages, while the required suites pass.

## Deployment preparation

The remote deployment candidate is separate from the local workflow below. See [Remote MCP deployment](remote-mcp-deployment.md) for the pilot configuration, paired editor/storage requirement, private admission, CI checks and remaining external-host gates. No deployment or public activation is implied.

## Local development

Use Node 22 and install the committed lockfile:

```sh
npm ci
npm run mcp:dev
```

The command builds the local viewer and starts two loopback-only processes. Wrangler uses a temporary persisted local R2 directory created for that run; Ctrl-C or SIGTERM stops both processes and removes the directory. It does not require credentials, contact remote bindings, or use production/preview buckets.

- Development host: <http://127.0.0.1:8787/mcp/dev-host.html>
- Stateless MCP endpoint: <http://127.0.0.1:8787/mcp>
- MCP Apps resource: `ui://mathboard/board.html`
- First-party viewer assets: <http://127.0.0.1:8788/mcp/viewer.html>

In the development host, select **Create quadratic board**. The host calls the real endpoint to create an encrypted board and add a semantic text heading, `x^2-4=0`, explanation, `(x-2)(x+2)=0`, `x=\pm2`, a rectangle and the semantic plot `y=x^2-4`. The formula uses explicit red FIXED ink so theme changes exercise the editor's ink rule. **Change equation through MCP** updates the original formula object to the equivalent `x^2=4`. The viewer remains on the prior version until **Refresh**. **Open in MathBoard** publishes the displayed version and opens the existing standalone import workflow. The viewer omits the MathBoard wordmark to avoid duplicating the host's app identity; the board title remains in the rendered content. Actions stay at the top right, and status/copy-link content appears only when needed. The standalone editor retains its wordmark. Refresh and Open in MathBoard keep their accessible action names behind compact native refresh and external-open icons. The bottom viewing panel provides zoom, reset to 100%, fit and the Light → Dark → Chalkboard theme cycle. The local demo's **Viewer response (local test only)** selector offers failed-refresh, invalid-plot, lost-publication-response and delayed-publication-response checks; select **Real MCP response** for the normal end-to-end path. These injected responses exist only in the local host.

Select **Cancel initial board result** to have the local MCP Apps host send `tool-input` followed by the official `tool-cancelled` notification instead of the tool result. The viewer reports cancellation, re-enables **Refresh**, and can load the committed document from the real local MCP endpoint.

The development host uses the local MathBoard origin for share links, so the standalone import reads the same emulated R2 share storage. Do not copy a local share fragment into logs, screenshots or persistent settings.

The viewer's bottom toolbar presents **Fit to board** as an icon with that accessible name. It shows a fullscreen toggle only when the host advertises fullscreen support. On activation, the viewer requests the browser Fullscreen API for its board root when the sandbox grants iframe fullscreen, then requests the host display-mode change so host context stays synchronized. The local development harness grants fullscreen permission to both iframe levels and also supports host-driven fullscreen; external hosts control iframe permission and presentation. The committed ETag remains part of version-bound publication but is not exposed as a version disclosure in viewer chrome.

### MCP Inspector

Leave `npm run mcp:dev` running in one terminal. In another terminal, use the official Inspector CLI to check initialization and tool discovery:

```sh
npx --yes @modelcontextprotocol/inspector@latest --cli http://127.0.0.1:8787/mcp --method initialize
npx --yes @modelcontextprotocol/inspector@latest --cli http://127.0.0.1:8787/mcp --method tools/list
npx --yes @modelcontextprotocol/inspector@latest --cli http://127.0.0.1:8787/mcp --method resources/list
```

Use the explicit `@latest` tag: the local npm configuration otherwise selected the deprecated v1 Inspector line. Inspector `2.17.0` completed initialization and listed all 10 tools and the `ui://mathboard/board.html` resource against the local endpoint. The installed Node `22.16.0` is below Inspector's declared engine range; it emitted an `EBADENGINE` warning but these commands completed. The URL ends in `/mcp`, so Inspector infers Streamable HTTP. Do not add a capability to Inspector configuration. The sample end-to-end workflow is also exercised by the official JavaScript MCP client in the automated tests.

## Verification commands

```sh
npm ci
npm run lint
npm run test:unit
npm run test:integration:r2
npm run test:integration:workerd
npm run test:integration:mcp
npm run build
npm run assert:no-e2e-hook
npm run test:e2e
npm run test:agent-bridge
npm run test:e2e:mcp
```

- `test:integration:r2` preserves the earlier Wrangler binding integration suite, where application modules execute in Node and R2 is emulated by workerd.
- `test:integration:workerd` executes the actual application modules inside local workerd and exercises Web Crypto AES-GCM, compression streams, encoding, BoardDocument validation, fresh-nonce re-encryption, conditional create/update, concurrent writes, stale versions, no-ops, wrong keys, tampering, expiry, immutable publication and compatibility with the existing share codec.
- The MCP Worker's dependency boundary was also checked with a local Wrangler dry run: `./node_modules/.bin/wrangler deploy --dry-run --config tests/integration/wrangler.mcp-local.json --outdir /tmp/mathboard-worker-bundle`. Wrangler reported a 1,330.51 KiB Worker bundle (234.85 KiB gzip) and read the 158 local first-party asset files. The generated Worker JavaScript contains no Fabric, MathJax renderer, `@tauri-apps`, or DOM API implementation; the strings `document` and `window` that remain come from an MCP schema property and a terminal adapter, and `tauri` from the existing CORS origin allowlist. MathJax and plot code remain in the static viewer assets where browser rendering belongs. The command ended at `--dry-run`; it did not upload or deploy.
- `test:integration:mcp` starts the local Worker and R2, then uses the official MCP client to check initialization, tool schemas/annotations, app-only visibility, resource reads/CSP, mutations, concurrency, stale publication, structured errors, request bounds and share-route compatibility.
- `test:e2e:mcp` runs six Playwright browser scenarios through the real local Worker, local R2, official MCP client, development host, Apps sandbox, actual viewer and existing standalone app. The main scenario covers authoring, rendering, versioned refresh, stale publication rejection, immutable share import, local ID regeneration, local persistence, remote-board independence, read-only interactions, zoom/reset/fit, theme-only presentation behavior, and compact-layout overflow. It checks that the viewer omits the wordmark and does not request the Satisfy font, that header actions fit the wide and compact layouts, and that the standalone editor retains its wordmark and font; captures the same synthetic quadratic in Light, Dark and Chalkboard at wide and compact widths; verifies first-party board/grid colors and FIXED formula ink; and confirms view/theme interactions preserve the observed document and ETag without mutation or publication calls. Other scenarios cover publication readback after an unknown outcome, a delayed publication response after the viewer advances, canvas failure rollback with a pixel-level check that the prior frame is retained, the official tool-cancelled notification followed by Refresh recovery through the real MCP endpoint, and repeated viewer creation followed by one publish request to verify that prior bridges were closed, including observation of the previous Vue view being unmounted before replacement. Focused Node lifecycle regressions cover late publication success/error/rejection, capability replacement (including A -> B -> A), same-board uncertain publication recovery, stale readback, concurrent link-open suppression and disposal. Protocol discovery and invalid semantic patch regressions check that creation-only origins are not advertised for updates, plot colors use the canonical enum, and rejected patches do not commit. The CI artifact allowlist contains only the approved synthetic theme screenshots plus the existing editable-copy screenshot.
- `test:e2e` remains the existing standalone MathBoard suite; it is separate from the MCP Apps acceptance test.

The browser suite accepts exactly one HTTP 405 response: the official Streamable HTTP client probes `GET /mcp` for a server-initiated stream during initialization, and the stateless endpoint does not expose that stream. The SDK treats this 405 as normal and continues with MCP requests over POST. The test still fails on any other HTTP error, JavaScript/page error, failed first-party asset, CSP violation or secret-bearing browser console entry.

The MCP-local build currently reports large existing MathJax/plot-related chunks. Assets are first-party and local, with no external CDN imports. Local browser verification checks the standalone wordmark font, absence of the viewer wordmark font request, and plot-worker requests, but production asset-size optimization is outside this PR's objective.

## Security boundaries and remaining gates

- The local wrapper enforces a 128 KiB request-body bound and a 512 KiB MCP response bound. Changed documents are limited to 480 KiB serialized UTF-8 JSON before storage writes. The loopback-only development/integration configuration (`tests/integration/wrangler.mcp-local.json`) has a separate finite MCP budget of 1,000 requests per 60 seconds. All browser scenarios share one local Worker and source address; discovery, initialization, tool calls and transport probes count against that budget. This prevents a functional acceptance suite from exhausting the deployment-sized 120-request budget. The remote deployment candidate and synthetic pilot retain their own 120-request budgets; this is not a change to public admission policy. No public ingress is enabled. Production authentication/distribution policy, rate limiting, privacy review, lifecycle cleanup and deployment configuration require separate operational approval.
- The Worker may decrypt documents while processing delegated commands. The AI host knows the working-board capability. The app-only viewer actions do not cryptographically restrict holders of that capability.
- Share keys remain in the existing URL fragment format and are not sent as query parameters. The local Vite build removes console calls only from the two official MCP Apps transport modules that log full protocol messages; application error states remain observable. Test artifacts and screenshots use synthetic data and avoid URL fragments.
- Working boards are not exposed through the public `/api/shares/:id` route; only immutable shares use that route. Existing permanent-share fallback, static/PWA paths, Native MCP and production Worker configuration remain separate.
- Local workerd verification is not proof of actual Cloudflare infrastructure behavior. Public host interoperability with ChatGPT/Claude, production deployment, account-level R2 lifecycle behavior, authentication and operational readiness remain unverified gates. Keep PR #189 draft until those reviews are complete.
