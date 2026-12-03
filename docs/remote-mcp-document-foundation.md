# Remote MCP document foundation (experimental, internal)

This increment is a source-level foundation, not a remote MCP endpoint or a shipped feature. It follows the existing C3 inactive-board guarantees: stable IDs, atomic document mutations, conditional persistence and readback after an unknown outcome. Excalidraw MCP is a design reference, not a code dependency. No renderer, headless browser, new package, database, or public network route is introduced.

- `src/board/agent/document-commands.js`: limited renderer-independent create/createMany/update/delete/observe operations on BoardDocument. Reuses existing validators, origin/paint normalization, identity generation and conditional format version. No fabricated geometry, selection, viewport or history; no group authoring, layout, measure or screenshots. Text, rect, formula and plot have bounded explicit semantic fields. Schema validation does not prove LaTeX or plot renderability. Formula/plot/typography and theme parity remain a G0 browser gate; do not advertise this subset as native parity.
- `src/share/boardShareCrypto.js`: existing gzip/AES-256-GCM wire format, shared by browser shares and working documents. Each working write uses a fresh IV with the same key. New immutable share uses a new independent key.
- `worker/workingBoards.js`: internal R2 functions. Only ciphertext + expiry metadata in `mcp-boards/`; require key authentication by decryption, expected ETag and conditional put for writes. A no-op keeps the version. An uncertain put is `execution_unknown`; read before retrying. No list, no access to local library, no arbitrary ciphertext mutation endpoint.
- `worker/shareStorage.js`: share creation primitive reused without changing existing POST/GET, permanent fallback or share import. Publication accepts exactly the requested committed version and produces the existing share ID/key format; later updates do not change the snapshot.

The working-board prefix is not exposed by the share GET route. No production or preview lifecycle changes are included. Before enabling network ingress, verify R2 conditional puts and stream/crypto support in workerd, configure prefix-specific cleanup (90-day fixed expiry is proposed), rate limits, authentication/capability transport and redaction. Select a supported official MCP SDK and commit its npm lockfile normally. Then implement the read-only Vue viewer with existing renderer and a dev mock; do not hand-roll JSON-RPC, add a browser to the backend or change the native Rust MCP server. Verify browser materialization/parity and host compatibility before public access. No automatic upload or deployment.

Verification commands: `npm run lint`, `npm run test:unit`, `npm run build`, `npm run test:agent-bridge`, `npm run test:e2e`. The new unit tests use fake R2, not Cloudflare production.

## Local R2 integration

Run `npm ci` (Node 22), then:

```sh
npm run test:integration:r2
```

The test uses Wrangler's official [getPlatformProxy](https://developers.cloudflare.com/workers/wrangler/api/#getplatformproxy) with a dedicated test-only configuration (`tests/integration/wrangler.r2.json`), `remoteBindings: false`, and `persist: false`. No Cloudflare account, credentials, production bucket, running Vite server, deployed Worker, or built assets are required. The ephemeral local binding is disposed after the suite.

The test covers the binding's actual conditional-create and conditional-update behavior (including two competing conditional writes and failure to recreate a deleted object with a stale ETag), application-level encrypted round trips, committed version and expiry metadata, unchanged ciphertext on failed/no-op commands, wrong keys and tampering, concurrent commands, expired objects, and immutable publication through the existing share GET handler. CI runs this separate suite after the fast Node unit suite. No package or lockfile change beyond the npm script, and no production configuration change.

This is a binding integration test: R2 is emulated in local workerd, while the application modules execute in Node. It is not proof of Worker-side crypto/stream compatibility, real Cloudflare R2 behavior, deployed lifecycle policies or MCP Apps host compatibility. Those remain separate gates.

For interactive testing of the existing share feature (not the unexposed remote MCP service), use `npm run build` then `npx wrangler dev --local --persist-to .wrangler/remote-mcp-dev` from the repository root. This uses a separate local on-disk development state, not the ephemeral test bucket. Do not use remote mode for local tests.
