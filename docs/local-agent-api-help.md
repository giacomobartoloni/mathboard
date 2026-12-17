<!--
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
-->

# Local API help for agents

Start Node22 and `npm run dev:agent`, bound to127.0.0.1. Discovery works without a browser:

```bash
curl -s http://127.0.0.1:5173/__mathboard_agent/help
```

The response is deterministic JSON with `schemaVersion:1`, a JSON Schema2020-12 dialect, HTTP `commandEndpoint`/`healthEndpoint`, semantic `methods`, supported `objectTypes`, per-type `patchSchemas`, synthetic examples, limitations and readiness/error guidance. It contains no board contents, selection, history, IDs from a live board or connection-dependent fields. Read `health.browserConnected` separately: it means transport connectivity, not a stable board. Help never calls BoardController.

Each method includes `method`, `summary`, `mutatesBoard`, `requiresStable`, `paramsSchema`, `resultSchema`, `successStatus`, `errors` and `example`. Results describe detached semantic data; the output schemas are partial descriptions (additional fields allowed). Formula nodes preserve LaTeX without exposing internal SVG paths.

This build exposes `observe`, `create`, `createMany`, `update`, `delete`, `deleteMany`, `clear`, `group`, read-only `measure`, mutating `layout`, read-only `screenshot`, plus `boards.list`, `boards.create`, `boards.open`, `boards.rename`, `boards.listArchived`, `boards.archive`, `boards.unarchive` and `boards.delete` for local library management. A create spec can describe rect/circle/ellipse/polygon/arrow/line/path/text/formula/group/plot. The semantic `ellipse` type requires finite nonnegative `rx` and `ry`; `polygon` requires 3–1000 finite `{x,y}` vertex objects; `arrow` requires four finite endpoint coordinates, with optional strictly positive headLength (default 16) and headWidth (default 12). The runtime also rejects coincident arrow endpoints and geometry that overflows to non-finite path coordinates; these cross-field/rendering constraints cannot be fully expressed by the published per-field JSON Schema. Arrow is an atomic vector and does not change the existing toolbar `arrow` line shortcut. After creation, `update` supports history-safe bounded paint, stroke width/dashes/caps/joins and AUTO/FIXED ink on shapes, paths and text; Formula supports canonical paint/opacity/inkMode using retained replacement, and Board Group supports opacity only. Undo/Redo restores style snapshots; AUTO ink uses the current theme. Unsupported geometry and arbitrary Fabric properties remain rejected. Supported methods, shape inventory, schema fields and examples come from the executable local registry. Creating a group tree differs from grouping existing IDs. Other unlisted types/methods are not executable in this build. Discover the running build rather than assuming another branch's features are available.

## Local tool adapter

An LLM host can derive per-method tool declarations from the returned metadata:

```js
const base = 'http://127.0.0.1:5173'
const help = await (await fetch(`${base}/__mathboard_agent/help`)).json()
if (help.schemaVersion !== 1) throw new Error('Unsupported discovery schema')
const tools = help.methods.map(method => ({
  name: method.method,
  description: method.summary,
  parameters: method.paramsSchema,
}))
```

Tool names above are semantic method tokens, not separate HTTP routes. The adapter maps every invocation to the discovered endpoint:

```js
// This approval flag must come from the trusted human/host policy, never the model.
async function invokeTool(name, args, approvedByHuman = false) {
  const method = help.methods.find(item => item.method === name)
  if (!method) throw new Error('Unknown tool')
  if (method.mutatesBoard && !approvedByHuman) throw new Error('Approval required')
  // Validate args against method.paramsSchema in your host's JSON Schema implementation.
  const post = async (method, params) => {
    const response = await fetch(base + help.commandEndpoint.path, {
      method: help.commandEndpoint.method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, params }),
    })
    const body = await response.json()
    if (!response.ok || !body.ok) throw new Error(body.error?.message || 'Command failed')
    return body.result
  }
  if (method.requiresStable && !(await post('observe', {})).stable) {
    throw new Error('Wait for a stable board')
  }
  return post(method.method, args)
}
```

Before use, check health, connect one browser tab, and observe `stable:true`. After each mutation observe and verify. On disconnect/timeout, reconnect and observe before deciding whether to retry: the original mutation may have committed. Discovery grants no authorization and the bridge itself adds no permission system.

`agent/e2e/local/local-agent-help.spec.js` is the executable synthetic adapter proof: discovered schemas produce tool declarations, missing required parameters and unapproved mutations are rejected locally, and an approved create plus the remaining methods operate on the real browser. It verifies formulas remain editable, repeated help leaves scene/selection unchanged and preserves Redo. The read-only screenshot command returns a bounded base64 PNG using the existing command endpoint, not a new REST route. An image-capable adapter must decode and supply the bytes as image input; base64 text by itself is not visual inspection. No LLM SDK is required.

## Schemas and compatibility

Create schemas have type-specific required fields, reject unknown fields and describe recursive groups using local `$defs` references. Path contents are intentionally permissive, matching the existing validator; materialization may still reject malformed Fabric path commands. Creation ignores supplied IDs and assigns fresh identities. New programmable `create` and `createMany` objects default omitted `originX`/`originY` to `left`/`top`, recursively within newly created groups. The create schemas annotate these defaults; update patches do not default origins. Explicit named and finite numeric origins remain supported. Positions use scene units, not viewport pixels. Existing BoardDocuments, Stamps and UI-created objects retain their previous placement semantics; line/path coordinates remain intrinsic when `left`/`top` are omitted. See [Semantic Positioning](semantic-positioning.md).

Update accepts a type-dependent union: transforms and bounded styles for shapes/text, transforms and opacity for Board Groups, and transforms/LaTeX/canonical paint/ink mode/opacity for formulas. Consult `patchSchemas` using the observed object's semantic type. The union does not authorize LaTeX on rectangles. F015 adds atomic `deleteMany({ ids })` and `clear({})`, both mutating operations requiring a stable board and caller authorization. `deleteMany` requires unique nonempty top-level object IDs; duplicate/unknown/nested IDs fail the whole command without partial deletion. Both operations return removed semantic nodes in original canvas order, and empty requests are history-preserving no-ops. Nonempty calls require only one UI Undo/Redo. See [Atomic Board Deletion](atomic-board-delete.md). F016 additionally exposes `group({ ids, options })` for at least two distinct existing top-level groupable IDs. Existing Board Groups and nested children cannot be regrouped directly. The new composite receives a fresh ID, preserves child IDs and geometry, moves to the front of the canvas stack, and records one retained group history command. `options.select` optionally selects it; UI Undo restores original roots. See [Programmable Grouping](programmatic-group.md). F018 adds read-only `measure({ id })` and atomic `layout({ ids, direction, gap, margin, left, top })` via the canonical registry. Measurement returns detached scene AABB. Layout aligns stack/row bounds, with gap (default 24) and positions in scene units, margin (default 16) in CSS pixels, and a DOM-safe viewport area provided by DrawBoard. Overflow rejects atomically; effective moves use one Undo and no-ops preserve Redo. See [Measured Semantic Layout](semantic-auto-layout.md). Bounded post-creation style and ink updates are supported; see [History-safe style updates](history-safe-styles.md). Unsupported intrinsic geometry, nested edits and arbitrary Fabric patches still reject. Selection options document the supported boolean usage; other adapter parameters/options are ignored. Runtime controller validation remains authoritative. Examples using `mbobj_example` require substitution with an existing observed ID.

One dev-only registry, `agent/dev/command-contract.js`, owns descriptions and explicit handler closures. The screenshot descriptor is supplied by `agent/dev/capture/discovery.js` so its geometry, media and byte limits match the existing capture contract. F015's deletion methods and F016's grouping method use explicit closures and shared schema descriptors from this same registry; no duplicate browser switch or Vite allowlist is maintained. Both relay validation and browser execution consume it. There is no arbitrary controller-property invocation. When integrating a new command, register its description/schema/example and explicit handler together; do not resurrect an independent switch/allowlist. For new types or patch fields update schemas and validator parity cases in the same change. The executable registry and validators in the checked-out build remain the source of truth; future branches must not advertise operations before they are integrated.

Board lifecycle commands use the same executable registry and shared workspace service as the UI, without additional endpoints. All successful local saves are retained automatically; no separate Save action or scratch expiration applies. Archive is reversible and preserves semantic identities. `boards.listArchived`, `boards.archive`, and `boards.unarchive` operate on the local archive. `boards.delete({ boardId, confirm: true })` irreversibly deletes a local record; requests without explicit true confirmation reject. Archiving or deleting the active board creates a blank replacement before changing the previous record. Legacy trash entries are recognized as archived; existing drafts are preserved. IndexedDB is not a cross-device backup, and concurrent cross-tab edits are not conflict-safe. See [Local Agent Dev Bridge](local-agent-dev-bridge.md#local-board-library-workflow).

Unknown names (including prototype properties) return HTTP400 `invalid_command` before browser connectivity checks. Known commands preserve existing409 domain errors,503 disconnected/unavailable behavior and504 timeout guidance. Only explicit agent mode installs the help handler; normal dev/production do not expose it. Internal browser relay routes are intentionally absent from tool discovery. Optional OpenAPI generation is deferred rather than introducing a second manually maintained contract.

## Verify

Run sequentially, with no separate dev server occupying5173/4173:

```bash
npm run lint
npm run test:unit
npm run build
npm run assert:no-e2e-hook
npm run test:e2e
npm run test:agent-bridge
```

The unit tests cover disconnected help over real HTTP, unknown-name rejection, schema/validator agreement, screenshot registry parity and normal development-mode exclusion. For actual PNG region/ID/viewport behavior, run the existing capture bridge tests and consult [Local Agent Visual Capture](local-agent-visual-capture.md). Existing production instrumentation scanning checks the built bundle; production preview must not return discovery JSON. The live bridge suite covers unchanged commands and the local adapter workflow.

## Semantic Plot authoring (F039 G4)

`plot` is an atomic mathematical object accepted by the existing `create`, `createMany`, `update` and `observe` commands. Discover the actual running build's schema; older clients without Plot support will not accept a Plot-containing BoardDocument v2.

A public Plot creation uses `type:"plot"`, `syntax:"latex-v1"`, nonblank `latex`, complete `mathWindow:{xMin,xMax,yMin,yMax}`, complete `frame:{width,height}`, and boolean `axes` and `grid`. Optional `axisNumbers` and `border` default to true; `transparentBackground` defaults to `false`, keeping the theme-aware opaque surface. Set it to `true` to reveal the board beneath the graph (including its board grid), independently of plot axes, mathematical grid and border. Curve `color` defaults to `auto` or one of the advertised colors. Coordinates are scene-space, frame dimensions are intrinsic. Generic `fill`, `stroke`, runtime ink, paths and sampled points are not public Plot creation fields.

```json
{"method":"create","params":{"spec":{"type":"plot","syntax":"latex-v1","latex":"1/x","mathWindow":{"xMin":-6,"xMax":6,"yMin":-4,"yMax":4},"frame":{"width":480,"height":320},"axes":true,"grid":true,"transparentBackground":true,"left":240,"top":180}}}
```

Edit using the returned ID and `update({id,patch})`. `mathWindow` and `frame` are **whole-object replacements**: a patch containing only one nested coordinate is invalid. Full observation contains the source, flags (including `transparentBackground`), color, frame and bounds; summary omits most options. Optional `plotStatus` is derived sampling quality (`ok` or `partial`), not a persisted or writable property. This is a bounded real-valued scalar grammar in radians, not arbitrary symbolic evaluation. A plot outside the visible Y interval may be valid even if no curve is drawn; lack of real samples is a distinct error.

API Plot computations are bounded by the trusted request deadline; a timeout or disconnect does not justify blindly replaying `create`. Always re-observe before retry after an unknown outcome. BoardDocument remains conditionally v2 and Stamp v1 still rejects plots. The development relay keeps its existing non-durable-by-default acknowledgement; native MCP writes have their separate awaited-persistence policy.
