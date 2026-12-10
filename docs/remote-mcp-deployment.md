# Remote MCP deployment candidate

Status: implementation candidate, disabled by default; not deployed. PR [#189](https://github.com/giacomobartoloni/mathboard/pull/189).

## Deployment topology

The existing `wrangler.json` remains the standalone production configuration. The separate `wrangler.mcp.json` serves only the Remote MCP protocol and viewer assets on `https://mcp.mathboard.app`. No local host, sandbox proxy, PWA shell, share API or editor is served by this Worker. The official MCP handler is shared with the existing loopback-only adapter.

The viewer is returned through `resources/read` at the resource URI advertised by `mathboard_show_board`, with the exact first-party resource origin. The returned HTML uses absolute asset URLs and no `<base>` element, so it remains loadable in a sandbox that rejects external base URLs. The remote Vite build uses a relative base so dynamically imported chunks and their preload dependencies resolve against the module URL. Credential-free CORS is confined to the public viewer build; the MCP endpoint has no browser CORS grant. The deployment config uses Worker-first routing for every path so disabled ingress cannot be bypassed by Cloudflare's default asset-first routing.

| Variable/binding | Meaning |
| --- | --- |
| `MCP_ENABLED` | Exact string `true` enables remote admission; production defaults to `false`. |
| `MCP_SERVER_ORIGIN` | Exact HTTPS service origin, checked on every request. |
| `MCP_VIEWER_ORIGIN` | Same HTTPS origin for first-party assets and MCP resource CSP. |
| `MATHBOARD_APP_ORIGIN` | Explicit, distinct HTTPS editor origin for publication and recovery links. Blank by default; must be paired with the storage binding. |
| `MCP_AUTH_MODE` | `anonymous` (checked-in production candidate) or `pilot` (private test access). An unset Preview mode defaults to `pilot`; any other value, or missing mode outside Preview, fails closed. |
| `MCP_PILOT_TOKEN` | Required only in `pilot` mode; 32–128 URL-safe characters. Never include it in vars, URLs, viewer assets, screenshots or logs. |
| `BOARD_SHARES` | Private pilot bucket; stores working documents in `mcp-boards/` and independently encrypted immutable shares in `boards/`. |
| `MCP_RATE_LIMITER` | Independent request budget; verify namespace ID uniqueness and tune against measured pilot usage. |
| `MCP_ALLOCATION_RATE_LIMITER` | Required in anonymous mode. Shared per-location allowance of 20 new-board/share attempts per 60 seconds; namespaces 24021 (candidate), 24022 (Preview). Verify allocation before activation. |
| `MCP_ANALYTICS_ENABLED` | Exact string `true` enables viewer telemetry on the canonical MCP origin, independently of ingress. Default `false`. |
| `MCP_SERVER_ANALYTICS_ENABLED` | Independently enables committed remote mutation events; default `false`. Requires explicit server-side privacy review before activation. |
| `MCP_ANALYTICS_RATE_LIMITER` | Shared per-location analytics budget (120/minute, namespace 24019); verify allocation before activation. |

Disabled requests return 404, incomplete enabled configuration returns 503, wrong host/Origin returns 403, missing or incorrect Bearer token returns 401 only in pilot mode. In anonymous mode, no account credential or Bearer challenge is required; existing board operations still require the appropriate cryptographic capability. Tool metadata advertises `_meta.securitySchemes: [{ type: 'noauth' }]` only in anonymous mode. The endpoint retains the 128 KiB request bound, 512 KiB response bound, 480 KiB working-document limit, conditional R2 writes, and no-store protocol responses. The viewer assets are intentionally public when the pilot is enabled; they contain no board data or secrets.

## Local verification (no Cloudflare credentials)

```sh
npm ci
npm run build:mcp
npm run test:integration:mcp-pilot
npm run test:integration:mcp
npm run test:e2e:mcp -- --skip-build
npm run build
node --test tests/integration/productionMcpIsolation.test.js
npx wrangler deploy --dry-run --config wrangler.mcp.json
```

The candidate integration suite runs in local workerd against synthetic R2 with separate private and anonymous fixtures for both candidate and Preview origins. It checks disabled/misconfigured routing, build isolation, mode-specific admission and tool metadata, asset CORS, resource CSP, missing and invalid capabilities, stale versions, cross-board isolation, allocation exhaustion without additional R2 objects, exact-version publication/recovery, and the existing share API reading and decrypting the resulting snapshot from the same bucket. It does not claim public-host browser interoperability or account-level configuration verification. CI contains no deploy step.

## Cloudflare branch Previews (private by default)

Use native Worker Previews, not `wrangler versions upload` (which uses production-version bindings). Wrangler 4.135.0 or later is required; the repository pins a compatible version. The `previews` block in `wrangler.mcp.json` uses the existing editor Preview bucket `mathboard-board-shares-preview`, a separate MCP rate-limit namespace, and disabled observability and analytics. The main standalone configuration is unchanged. Preview branches share this bucket; this is production isolation, not per-branch storage isolation. Use synthetic boards only; verify retention with the existing preview bucket owner before enabling tests.

In Cloudflare Workers & Pages, connect the separate `mathboard-mcp` Worker to this repository. Configure Settings > Builds:

| Setting | Value |
| --- | --- |
| Production branch | `main` (do not deploy it until MCP is merged) |
| Root directory | repository root |
| Build command | `npm run build:mcp` |
| Deploy command | `npx wrangler deploy --config wrangler.mcp.json` |
| Enable Preview Builds | Enabled |
| Preview command | `npx wrangler preview --config wrangler.mcp.json` |

Before the MCP changes reach main, a production-branch build fails because its package.json has no build:mcp script. Build the feature branch as a Preview, not as production. The editor must also use native Worker Previews on the same branch (not Version URLs with production resources). In Domains & Routes, enable the workers.dev Preview URL for both Workers. The MCP config sets preview_urls=true for future deployment configuration, while workers_dev=false and top-level MCP_ENABLED=false still prevent enabling production ingress. Enabling the Preview URL on the dashboard does not require deploying main. Do not switch an existing Worker from legacy version URLs without reviewing the one-way migration in the Cloudflare dashboard.

For manual deployment from the feature branch, after authenticating Wrangler and checking account/binding configuration:

```sh
npm ci
npm run build:mcp
npx wrangler preview --config wrangler.mcp.json
```

Open the matching editor and MCP Previews in Cloudflare. Use their **stable Preview URLs**, not immutable deployment URLs. Cloudflare's workers.dev naming convention is <preview-name>-<worker-name>.<account>.workers.dev. For example, if the MCP URL is https://example-branch-mathboard-mcp.example-account.workers.dev then its paired editor must be https://example-branch-mathboard.example-account.workers.dev. These are illustrative values, not live URLs. Verify both actual URLs have the same prefix and account and both use the same Preview R2 bucket; do not assume the names from the Git branch.

For the default private mode, in the individual MCP Preview (not Production or Previews Base), set two runtime secrets using the actual Preview name from Cloudflare. The origin is not confidential, but using a per-Preview secret keeps it operator-managed across branch builds without putting account-specific settings in source. Never commit or share the bearer token.

```sh
npx wrangler preview secret put MCP_PREVIEW_ORIGIN --config wrangler.mcp.json --name "<actual-preview-name>"
npx wrangler preview secret put MCP_PILOT_TOKEN --config wrangler.mcp.json --name "<actual-preview-name>"
```

At the first prompt enter the exact stable MCP HTTPS origin (without /mcp); at the second enter a fresh random URL-safe token of 32–128 characters (for example 32 random bytes encoded in hex). Do not reuse the production token or a global Previews Base token. Without both values the preview returns 503; once configured, unauthenticated /mcp returns 401. The configured origin must match the exact workers.dev shape for mathboard-mcp. The viewer resource CSP and absolute entry asset URLs use that origin; publication and recovery use the corresponding mathboard editor Preview on the same account. Other branches, accounts, immutable deployment URLs and production origins are rejected. The Worker does not discover or verify the editor's deployed bindings automatically; that remains an operator check.

If unauthenticated GET /mcp still returns 503 after both secrets are present, inspect the `X-MathBoard-Preview-Config` response header. The Preview-only header lists fixed configuration categories: `origin` (missing or invalid stable HTTPS origin), `token` (missing or invalid token format), `storage` (missing BOARD_SHARES), `rate-limit` (missing MCP_RATE_LIMITER), `auth-mode` (unsupported admission mode), `allocation-rate-limit` (missing anonymous allocation limiter), or `assets` (missing ASSETS). Multiple failures are listed together. No secret values, board data or request details are returned. The body remains empty, production errors remain opaque, and authorization is unchanged. If the header is absent on a 503, verify the deployed revision and MCP_PREVIEW_MODE first. Do not send credentials or raw configuration dumps in troubleshooting reports.

Some LLM hosts forward only the `content` field of MCP tool results to the model. The six model-facing semantic tools (help, create board, create many, update, delete and observe) therefore return their bounded structured result as an additional JSON TextContent block, following the [MCP structured-content compatibility recommendation](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content). The 512 KiB logical structured-payload limit and 480 KiB working-document limit remain unchanged; duplicating JSON increases the bounded wire response and can consume additional host context. The show-board result retains its concise textual summary and structured viewer document; refresh, publish, recovery, analytics and error results retain their existing contract. The model must use the creation capability only for authorized follow-up calls, not repeat it in user-facing prose. This is hygiene, not a secrecy guarantee: hosts can retain either representation in tool traces. Do not copy real capabilities, share fragments or raw tool transcripts into troubleshooting logs. If a creation response was lost to the model, do not automatically retry or guess its capability; the old board can remain orphaned until expiry. Use a fresh synthetic test board for the next acceptance run.

Test using a compatible MCP client with an Authorization: Bearer header and Streamable HTTP at the stable MCP URL plus /mcp. Verify unauthorized requests, tool discovery, board create/mutation/show, refresh, rendering, publication, readback and opening the encrypted copy at the paired editor. The existing MCP Inspector can exercise protocol tools with a custom Authorization header; an Apps-capable host is needed to verify the actual interactive viewer. Keep analytics off and use synthetic data. To suspend a private Preview, remove its MCP_PILOT_TOKEN using `wrangler preview secret delete` with the same config and name; for either mode disable the Preview URL, remove the required MCP_PREVIEW_ORIGIN secret or delete the individual Preview after review. Do not delete the shared R2 bucket. Cloudflare Access may block sandbox asset requests or host transport unless the client is configured appropriately; the bearer gate protects MCP requests while static viewer assets are intentionally public after configuration.

### Explicit account-free Preview acceptance

The product owner's D047 decision permits an account-free initial service and defers OAuth until user accounts exist. Existing branch Previews stay in private pilot mode by default; the checked-in config does not publish an anonymous Preview automatically. After the new build and bindings are verified, the operator can opt in to anonymous admission on the individual synthetic-data Preview:

```sh
printf '%s' anonymous | npx wrangler preview secret put MCP_AUTH_MODE --config wrangler.mcp.json --name "<actual-preview-name>"
```

This is a non-confidential mode selector stored as a per-Preview secret to persist across branch deployments. Keep the existing pinned MCP_PREVIEW_ORIGIN; the token is not needed in anonymous mode and may be left in place for rollback. Configure the host with No authentication and the same stable /mcp URL. Use only synthetic boards; the endpoint is now publicly callable, not limited to ChatGPT or Claude. Verify real no-token discovery, create/update/show, refresh and editor handoff. To return to private mode, delete the per-Preview MCP_AUTH_MODE secret (ensure a valid pilot token exists), or set its value to pilot. To stop ingress regardless of token state, disable the Preview URL or remove the required origin secret. No OAuth or identity-provider infrastructure is introduced.

References: [Worker Previews](https://developers.cloudflare.com/workers/previews/), [Preview configuration and secrets](https://developers.cloudflare.com/workers/previews/configuration/), [Preview URLs](https://developers.cloudflare.com/workers/previews/custom-domains/), [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [Resource isolation](https://developers.cloudflare.com/workers/previews/resources/).

## Operator checklist (not executed by this PR)

1. Review the exact-head CI results and dry-run bundle. Confirm that `mathboard.app` is managed by the intended Cloudflare zone/account and that the rate-limit namespace is unallocated.
2. Create the private `mathboard-mcp-pilot` bucket. Set R2 object lifecycle rules for `mcp-boards/` and `boards/` (initial 90-day policy) and verify physical cleanup/overwrite-age semantics. Logical expiry is independent of physical deletion. No public bucket access or `permanent/` promotion.
3. Pair an isolated standalone editor deployment with the same bucket: use the existing `worker/index.js` and normal `dist` build with a separate Worker name, preview URL/custom domain, `BOARD_SHARES=mathboard-mcp-pilot` and its own `SHARE_RATE_LIMITER`. Do not modify the main production Worker or its R2 binding. Set `MATHBOARD_APP_ORIGIN` to that editor's real HTTPS origin. A pilot snapshot cannot be opened at `mathboard.app` if its API reads a different bucket.
4. Only after explicit authorization, deploy the disabled candidate with `npx wrangler deploy --config wrangler.mcp.json`. Wrangler's custom-domain route attaches `mcp.mathboard.app`; Cloudflare manages DNS and TLS. The checked-in configuration does not enable MCP and disables production workers.dev and enables native Preview URL routing. Top-level MCP_ENABLED=false keeps production protocol and viewer paths at 404.
5. Only after explicit authorization and review of the public gates, set `MCP_ENABLED=true`, `MCP_AUTH_MODE=anonymous` and the paired `MATHBOARD_APP_ORIGIN` in operator-controlled configuration. No pilot token is required. Confirm anonymous discovery and capability enforcement, allocation budgets, no browser MCP CORS, and exact-origin routing before public use. If a separate private pilot is needed, explicitly select pilot mode and provision its private token; do not require it of public users.
6. Roll back by redeploying the checked-in disabled configuration, or disabling the custom domain in Cloudflare. Do not delete the bucket or published snapshots as a rollback. A future production decision may bind the existing `mathboard-board-shares` bucket and set the editor origin to `https://mathboard.app`; this is intentionally not the pilot default.

## Public host and release gates

Account-free admission is the selected initial product policy (D047); individual board ID/key capabilities remain required for reads, mutations and publication. There is no board directory, identity lookup or session ownership. OAuth and migration of anonymous boards are deferred to a future account-management decision. OpenAI's [authentication guidance](https://developers.openai.com/plugins/build/auth) documents noauth tools, while its [MCP guidance](https://developers.openai.com/plugins/build/mcp-server) calls for authentication when accessing private data or taking actions for a user. Developer-mode acceptance and public directory approval are separate gates; neither is established by synthetic tests. Do not mislabel write tools as read-only to bypass host review.

Anonymous admission retains the existing 120 requests/minute per source-IP ingress budget and adds a shared allocation limiter before new working-board creation and immutable publication. Both operations consume one attempt even if subsequent capability validation or storage fails; denied attempts do not perform allocation writes. Existing reads, updates and recovery remain under the ordinary ingress budget and capability/version validation. A missing allocation binding prevents anonymous ingress; a rejected reservation returns a typed rate_limited tool error, and a limiter exception fails closed. No client-supplied rate-limit keys, capability keys or persistent tracking are introduced. A single shared allocation counter per Cloudflare location is deliberately simple but can be saturated by a noisy client; shared host egress can also cause contention on the IP budget. Cloudflare's [rate limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) is approximate, location-local and not a global quota or spending cap. The 20/minute and 120/minute values are initial unmeasured operator choices, not an assurance of affordability. Before public activation, verify namespace isolation, R2 physical lifecycle deletion, account usage/cost monitoring and alerts, available edge abuse controls, load behavior, and the operational disable switch. If a hard worldwide quota is required, review a coordinated quota design separately; do not claim one from the current limiter. Keep telemetry off until its independent gates pass.

Claude's live browser console confirmed an external `base-uri` refusal followed by 404s for the viewer CSS and JavaScript. Absolute entry asset URLs and module-relative build dependencies address that specific failure without weakening host CSP. Retest the actual viewer after deployment; passing resource discovery and local workerd asset checks does not prove external browser initialization, dynamic imports, or plotting.

The owner subsequently confirmed that the corrected viewer boots in Claude and renders the formula in fullscreen. Inline initially showed a very short frame and a 5% fit. The viewer now requests a usable 400 px minimum inline height through the SDK's existing automatic size notifications, honors host fixed height or maximum height, and sizes the canvas to the measured viewport. Fullscreen follows the viewport. Fit no longer reserves space for the transient preparing message. The local fixed-size test host reports its actual dimensions. Hosts may still decline a resize; verify real inline and fullscreen transitions.

A subsequent plot caused `evaluator_failure` in Claude. Cross-origin Worker construction is a strong hypothesis because the existing worker URL is relative to the external asset module rather than the sandbox origin; the screenshot alone does not establish a browser SecurityError. The remote viewer lazily imports Vite's inline worker constructor (`?worker&inline`) and supplies it to the existing computation lifecycle. Vite uses a Blob worker; the supplied Claude CSP permits `blob:` in worker-src. Keep computation off the UI thread, retain cancellation, deadlines and typed failures, and preserve the ordinary web, desktop and local MCP Worker path. The inline worker increases the lazy plot chunk size but avoids a cross-origin Worker constructor. Verify actual host Blob policy, evaluator behavior, dynamic import, font loads and open-link handling. The browser regression runs the remote build against synthetic local workerd with distinct host, sandbox and asset origins, a 150 px initial iframe and a restrictive CSP permitting Blob workers; it checks actual formula/plot canvas ink and a Blob worker. Run `npm run test:e2e:mcp` to build both local and remote viewer bundles and exercise this regression.

The live Cloudflare build, static viewer HTML and Inspector resource read agreed on new asset hashes while Claude requested obsolete hashes. A later owner screenshot confirmed viewer boot; the specific cache layer is not proven. The remote Worker and native Previews now declare the built-in `MCP_VERSION_METADATA` binding. Resource discovery and show-board tool metadata use `ui://mathboard/board-<worker-version-id>.html` when valid metadata is available; local MCP and environments without metadata retain the stable URI. Clients must discover the current URI, not hardcode it. This is deployment identity, not a document identifier, and requires no extra storage. A secret-only version update can also change the URI. It mitigates cached HTML reuse when hosts refresh tool discovery; it does not keep old asset versions or guarantee that old chats keep working after deployment. Do not bypass pinned Preview origins or retain obsolete bundles indefinitely just to satisfy a stale host cache. Retest on a fresh chat after refreshing the connector if needed.

Verify privacy, logs/observability settings (including provider/host logs), rate limits, R2 expiry and cost abuse, concurrent mutations, exact-version handoff and synthetic end-to-end rendering in external hosts. Keep the PR draft and public ingress disabled until the separate gates are satisfied. The Worker and delegated AI host can access plaintext during tool processing; this is not end-to-end encryption against either.

## Viewer performance acceptance

The owner observed correct inline formula and plot rendering in ChatGPT (78% fit) but reported a perceptible delay before objects became visible. The host's displayed agent processing time is not the viewer render duration. Baseline remote build at ac503e11: viewer 721.34 kB (219.39 kB gzip), MathJax engine 1392.43 kB (481.77 kB gzip), inline plot worker wrapper 5525.91 kB (1653.18 kB gzip), plot builder 4.74 kB (2.01 kB gzip). These are build sizes, not measured browser transfer or CPU time.

After semantic validation, prepare only dependencies required by the document, concurrently for formula and plot, with the plot builder and inline worker imports started together. Keep actual formula/plot materialization sequential, cancellation/generation checks, the staging preflight, commit/rollback, semantic document format, theme behavior and Blob worker isolation. No worker pool or persistent geometry cache. The standalone Cortex LaTeX syntax candidate failed seven unit tests on f91c482e (unsupported numeric representation, including domain and sampler regressions). Restore the previously verified noncanonical ComputeEngine parser; retain the expanded numerical/domain tests, dependency preparation and timing instrumentation. Keep the pinned dependency, grammar validation, finite-domain guards and sampler limits unchanged. The second candidate uses the official Cortex `core` and `latex-syntax` entry points together, explicitly providing `LatexSyntax` to the same `ComputeEngine` constructor and retaining `parse(..., { canonical: false }).json`. The pinned 0.173.0 source confirms that the raw parser emits `{ num: '0' }` and decimal number objects; its full entry also installs unused GLSL, WGSL and Python compilation targets and global registration. See [pinned upstream parser](https://github.com/cortex-js/compute-engine/blob/50fc0fe57d31e4d7c2d2e630bb2c1ee25baeaa13/src/compute-engine/latex-syntax/parse-number.ts) and [full entry](https://github.com/cortex-js/compute-engine/blob/50fc0fe57d31e4d7c2d2e630bb2c1ee25baeaa13/src/compute-engine.ts). Do not coerce raw numeric objects, expand the grammar, or bypass boxing. The full import is retained in tests as the noncanonical AST reference. Measure the actual bundle after CI; the modular entry may still include substantial symbolic machinery and is not guaranteed to reduce it. Full parser/sampler parity, isolated Worker rendering and desktop packaged smoke remain gates.

For local diagnosis in the viewer iframe's browser console (select the actual sandbox frame):

```js
performance.getEntriesByType('measure')
  .filter(entry => entry.name.startsWith('mathboard.viewer.'))
  .map(({ name, duration }) => ({ name, ms: Math.round(duration) }))
```

Measures cover dependency preparation, individual formula/plot materialization (up to 100 each), total materialization, preflight, synchronous commit and total render attempt from receipt of the document. Phases overlap/nest; do not sum them all. The latest completed current attempt replaces prior measures; obsolete renders cannot publish them. No board ID, capability, content, user/host identity, URLs or outbound timing telemetry. A failed attempt can have a subset of phases. These entries do not include initial viewer bundle download, host scheduling, tool execution, network latency before the document arrives or browser compositor presentation; use DevTools Network/Performance separately. The synthetic external-sandbox test captures numeric timing evidence after actual chromatic paint without a hard wall-clock gate on shared CI runners.

Compare cold (new iframe, browser cache disabled if feasible) and warm refresh on the same small synthetic formula + plot board, with identical host/browser/network conditions. Proposed initial targets: warm formula <200 ms, warm plot <500 ms, cold document-to-commit <2 s, unchanged refresh <100 ms (the latter is not implemented as a fast path in this increment). These are hypotheses, not a guarantee. Keep real host manual acceptance and exact-head CI separate; inspect phase timings and asset transfer before further optimization. Do not remove atomicity or use UI-thread plot evaluation merely to improve latency.

### Stalled loading recovery

Real ChatGPT/Safari owner evidence on the modular-parser Preview: formula-only render completed in 154 ms (137 ms dependencies, 14 ms formula, 152 ms materialization, 1 ms each preflight and commit). A separate plot-only board remained on Loading board for more than ten minutes. The actual inner viewer had one canvas, Worker API available, no status or completed timings, and only the viewer JS/CSS resource timing entries. This points to a missing/unprocessed host result before render entry, not proven plot computation failure. The exact host notification sequence is not established.

Bound the wait for the host result and a manual read-only Refresh to 20 seconds each, and a document render attempt to 30 seconds from entry (including dependency preparation). These are initial conservative UX deadlines, not performance targets; unusually large boards may need to retry or be simplified. The viewer reports the current fixed phase, invalidates the expired render generation, aborts the plot worker when applicable, enables Refresh using the existing board capability, and retains the last valid committed frame. Late host results/cancellation after an expired initial wait are ignored until new tool input; late refresh/render completion cannot replace a newer generation. Dynamic imports and other non-abortable browser promises cannot be forcibly cancelled; stale completions are discarded and materialized objects disposed. The watchdog is subject to browser timer scheduling and cannot interrupt synchronous JavaScript. Publish partial local timings on render timeout without sending data. Do not change host CSP, retry automatically, bypass board authorization or introduce UI-thread plot fallback. Verify recovery and actual plot rendering on the external host after Preview redeployment; green synthetic Chromium tests alone do not prove live acceptance.

## Analytics gate (default off)

Remote viewer analytics uses an app-only `mathboard_record_viewer_event` tool over the existing MCP transport. The Worker advertises it and marks the resource HTML only when collection is enabled, on the exact canonical origin, with a limiter and request execution context. Local harnesses and synthetic deployments cannot send. The tool has an external side effect, not read-only; verify host approval UX and policy before enabling it. App-only visibility is not authorization. The Worker additionally drops requests exposing DNT or GPC; the viewer checks exposed browser DNT/GPC/offline signals. Missing signals are not consent.

The viewer sends only closed event categories and a coarse self-reported host category; no board reference, URL, contents, error text, host version or identity. The Worker stamps `runtime=mcp`, `surface=viewer`, `interaction_channel=mcp` and package version, then uses a fixed Simple Analytics endpoint/dataset with a synthetic path, generic UA and `unique=false`. At most four deliveries per isolate; separate rate budget; three-second provider timeout, no redirects, retries, persistence or payload logs. Delivery is best effort; the tool acknowledgement is not proof of provider ingestion. The separate `MCP_SERVER_ANALYTICS_ENABLED` flag gates the four existing committed-operation events (`object_created`, `object_deleted`, `formula_edited`, `plot_edited`). The document executor produces the same semantic effects as the native controller; the Worker records them through `BoardOperationAnalytics` only after a confirmed R2 conditional write. No events on validation failure, conflict, no-op or uncertain acknowledgement. No generic tool-call counters or server host identity. Both surfaces share one bounded sender and budget.

Native MCP uses the existing desktop transport and retains its existing committed-effect events. New adoption/read/library signals use the trusted accepted broker reply, not HTTP receipt. Share snapshots carry fixed R2 source metadata and an optional categorical download header; successful standalone imports record `share_source=mcp` only after stripping the share key. Native and editor events retain their existing production gates; the remote flag does not disable those independent transports.

Before enabling collection, verify host names, event tool availability and non-disruptive approval behavior, DNT/GPC behavior, lawful basis/ePrivacy, disclosure, provider terms and retention, actual event ingestion and dashboard filters, and rate-limit namespace allocation. Do not send synthetic production analytics. Review live deployment and authentication gates separately. For automatic server events, the host may not forward the end user's DNT/GPC; absent request headers do not establish consent. Keep the server flag off until the lawful basis, notice and applicable opt-out/host privacy behavior are verified. Roll back either surface independently with `MCP_ANALYTICS_ENABLED=false` and/or `MCP_SERVER_ANALYTICS_ENABLED=false`, without disabling MCP ingress.

## References

- [Remote MCP local implementation](remote-mcp-document-foundation.md)
- [Cloudflare static asset routing](https://developers.cloudflare.com/workers/static-assets/binding/)
- [Cloudflare Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
- [MCP Apps CSP and CORS](https://apps.extensions.modelcontextprotocol.io/api/documents/csp-and-cors.html)
