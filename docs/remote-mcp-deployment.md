# Remote MCP deployment candidate

Status: implementation candidate, disabled by default; not deployed. PR [#189](https://github.com/giacomobartoloni/mathboard/pull/189).

## Deployment topology

The existing `wrangler.json` remains the standalone production configuration. The separate `wrangler.mcp.json` serves only the Remote MCP protocol and viewer assets on `https://mcp.mathboard.app`. No local host, sandbox proxy, PWA shell, share API or editor is served by this Worker. The official MCP handler is shared with the existing loopback-only adapter.

The viewer is returned through `resources/read` as `ui://mathboard/board.html`, with first-party resource/base origins. The host loads the browser bundle from `/assets/*`. Credential-free CORS is confined to the public viewer build; the MCP endpoint has no browser CORS grant. The deployment config uses Worker-first routing for every path so disabled ingress cannot be bypassed by Cloudflare's default asset-first routing.

| Variable/binding | Meaning |
| --- | --- |
| `MCP_ENABLED` | Exact string `true` enables the private pilot; defaults to `false`. |
| `MCP_SERVER_ORIGIN` | Exact HTTPS service origin, checked on every request. |
| `MCP_VIEWER_ORIGIN` | Same HTTPS origin for first-party assets and MCP resource CSP. |
| `MATHBOARD_APP_ORIGIN` | Explicit, distinct HTTPS editor origin for publication and recovery links. Blank by default; must be paired with the storage binding. |
| `MCP_PILOT_TOKEN` | Wrangler secret; 32–128 URL-safe characters. Required for MCP requests. Never include it in vars, URLs, viewer assets, screenshots or logs. |
| `BOARD_SHARES` | Private pilot bucket; stores working documents in `mcp-boards/` and independently encrypted immutable shares in `boards/`. |
| `MCP_RATE_LIMITER` | Independent request budget; verify namespace ID uniqueness and tune against measured pilot usage. |
| `MCP_ANALYTICS_ENABLED` | Exact string `true` enables viewer telemetry on the canonical MCP origin, independently of ingress. Default `false`. |
| `MCP_SERVER_ANALYTICS_ENABLED` | Independently enables committed remote mutation events; default `false`. Requires explicit server-side privacy review before activation. |
| `MCP_ANALYTICS_RATE_LIMITER` | Shared per-location analytics budget (120/minute, namespace 24019); verify allocation before activation. |

Disabled requests return 404, incomplete enabled configuration returns 503, wrong host/Origin returns 403, missing or incorrect Bearer token returns 401. The endpoint retains the 128 KiB request bound, 512 KiB response bound, 480 KiB working-document limit, conditional R2 writes, and no-store protocol responses. The viewer assets are intentionally public when the pilot is enabled; they contain no board data or secrets.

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

The candidate integration suite runs in local workerd against synthetic R2 and a fixture-only token. It checks disabled production-candidate routing, build isolation, authorized/unauthorized HTTP admission, asset CORS, resource CSP, exact-version publication and publication readback, and the existing share API reading and decrypting the resulting snapshot from the same bucket. It does not claim public-host browser interoperability or account-level configuration verification. CI contains no deploy step.

## Operator checklist (not executed by this PR)

1. Review the exact-head CI results and dry-run bundle. Confirm that `mathboard.app` is managed by the intended Cloudflare zone/account and that the rate-limit namespace is unallocated.
2. Create the private `mathboard-mcp-pilot` bucket. Set R2 object lifecycle rules for `mcp-boards/` and `boards/` (initial 90-day policy) and verify physical cleanup/overwrite-age semantics. Logical expiry is independent of physical deletion. No public bucket access or `permanent/` promotion.
3. Pair an isolated standalone editor deployment with the same bucket: use the existing `worker/index.js` and normal `dist` build with a separate Worker name, preview URL/custom domain, `BOARD_SHARES=mathboard-mcp-pilot` and its own `SHARE_RATE_LIMITER`. Do not modify the main production Worker or its R2 binding. Set `MATHBOARD_APP_ORIGIN` to that editor's real HTTPS origin. A pilot snapshot cannot be opened at `mathboard.app` if its API reads a different bucket.
4. Only after explicit authorization, deploy the disabled candidate with `npx wrangler deploy --config wrangler.mcp.json`. Wrangler's custom-domain route attaches `mcp.mathboard.app`; Cloudflare manages DNS and TLS. The checked-in configuration does not enable MCP and disables workers.dev and preview URLs. Verify that both protocol and viewer paths return 404.
5. Provision a randomly generated pilot secret with `npx wrangler secret put MCP_PILOT_TOKEN --config wrangler.mcp.json` using an interactive prompt; do not paste it in chat or commit it. Once the paired editor is ready and pilot activation is authorized, deploy with `MCP_ENABLED=true` and `MATHBOARD_APP_ORIGIN` set in operator-controlled configuration. Confirm the endpoint rejects missing/invalid credentials, and use an MCP client that supports an explicit Authorization header to exercise synthetic boards. The deployed token is not browser-visible; the host sends it on its server-to-server calls.
6. Roll back by redeploying the checked-in disabled configuration, or disabling the custom domain in Cloudflare. Do not delete the bucket or published snapshots as a rollback. A future production decision may bind the existing `mathboard-board-shares` bucket and set the editor origin to `https://mathboard.app`; this is intentionally not the pilot default.

## Public host and release gates

The static Bearer gate is only a restricted pilot tool for compatible clients; it is **not** ChatGPT OAuth. OpenAI's current [authentication guidance](https://developers.openai.com/plugins/build/auth) states that ChatGPT cannot present custom API keys, and its [submission guidance](https://developers.openai.com/plugins/deploy/submission) does not offer a bearer-token connection field. Do not claim that ChatGPT can connect to this pilot as configured. Select and verify a supported auth/distribution policy (including OAuth for private data/write actions where required), protected-resource metadata and tool security declarations before public use. No universal end-user account requirement is decided here.

The plot renderer creates a module Web Worker from a first-party URL (`src/plots/PlotComputation.js`). Local tests use a first-party proxy origin, unlike external host sandbox origins. CORS on scripts and fonts does not make cross-origin Worker creation safe or supported. MCP Apps has an open [worker-src proposal](https://github.com/modelcontextprotocol/ext-apps/issues/566); verify actual ChatGPT/Claude sandbox origin, worker CSP, dynamic import, MathJax/font loads, cancellation and open-link handling. Do not weaken the sandbox or move unbounded parsing onto the UI thread to force it to work. A renderer packaging change may be required if the host cannot instantiate the worker.

Verify privacy, logs/observability settings (including provider/host logs), rate limits, R2 expiry and cost abuse, concurrent mutations, exact-version handoff and synthetic end-to-end rendering in external hosts. Keep the PR draft and public ingress disabled until the separate gates are satisfied. The Worker and delegated AI host can access plaintext during tool processing; this is not end-to-end encryption against either.

## Analytics gate (default off)

Remote viewer analytics uses an app-only `mathboard_record_viewer_event` tool over the existing authenticated MCP transport. The Worker advertises it and marks the resource HTML only when collection is enabled, on the exact canonical origin, with a limiter and request execution context. Local harnesses and synthetic deployments cannot send. The tool has an external side effect, not read-only; verify host approval UX and policy before enabling it. App-only visibility is not authorization. The Worker additionally drops requests exposing DNT or GPC; the viewer checks exposed browser DNT/GPC/offline signals. Missing signals are not consent.

The viewer sends only closed event categories and a coarse self-reported host category; no board reference, URL, contents, error text, host version or identity. The Worker stamps `runtime=mcp`, `surface=viewer`, `interaction_channel=mcp` and package version, then uses a fixed Simple Analytics endpoint/dataset with a synthetic path, generic UA and `unique=false`. At most four deliveries per isolate; separate rate budget; three-second provider timeout, no redirects, retries, persistence or payload logs. Delivery is best effort; the tool acknowledgement is not proof of provider ingestion. The separate `MCP_SERVER_ANALYTICS_ENABLED` flag gates the four existing committed-operation events (`object_created`, `object_deleted`, `formula_edited`, `plot_edited`). The document executor produces the same semantic effects as the native controller; the Worker records them through `BoardOperationAnalytics` only after a confirmed R2 conditional write. No events on validation failure, conflict, no-op or uncertain acknowledgement. No generic tool-call counters or server host identity. Both surfaces share one bounded sender and budget.

Native MCP uses the existing desktop transport and retains its existing committed-effect events. New adoption/read/library signals use the trusted accepted broker reply, not HTTP receipt. Share snapshots carry fixed R2 source metadata and an optional categorical download header; successful standalone imports record `share_source=mcp` only after stripping the share key. Native and editor events retain their existing production gates; the remote flag does not disable those independent transports.

Before enabling collection, verify host names, event tool availability and non-disruptive approval behavior, DNT/GPC behavior, lawful basis/ePrivacy, disclosure, provider terms and retention, actual event ingestion and dashboard filters, and rate-limit namespace allocation. Do not send synthetic production analytics. Review live deployment and authentication gates separately. For automatic server events, the host may not forward the end user's DNT/GPC; absent request headers do not establish consent. Keep the server flag off until the lawful basis, notice and applicable opt-out/host privacy behavior are verified. Roll back either surface independently with `MCP_ANALYTICS_ENABLED=false` and/or `MCP_SERVER_ANALYTICS_ENABLED=false`, without disabling MCP ingress.

## References

- [Remote MCP local implementation](remote-mcp-document-foundation.md)
- [Cloudflare static asset routing](https://developers.cloudflare.com/workers/static-assets/binding/)
- [Cloudflare Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)
- [MCP Apps CSP and CORS](https://apps.extensions.modelcontextprotocol.io/api/documents/csp-and-cors.html)
