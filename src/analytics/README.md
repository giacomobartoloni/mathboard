# MathBoard product analytics

One product-event API with separate web and desktop transports. Call sites must use this module only — never `window.sa_event` or Tauri `invoke` directly. Board operation ownership is shared across runtimes; delivery is best effort and cannot change an editor operation.

## Public API

| Function | Purpose |
| --- | --- |
| `initializeAnalytics()` | Idempotent bootstrap of the selected transport. Never throws. |
| `trackEvent(name, metadata?)` | Fire a custom event with flat primitive metadata. |
| `trackBoardEngaged()` | Once per page load (`board_engaged`). |
| `recordProductAction()` | In-memory action counter; emits `usage_milestone` at 5 / 20 / 50. |
| `isAnalyticsEnabled()` | Whether a production transport was selected. |

Event name and payload constants live in `events.js` (`ANALYTICS_EVENTS`, `ANALYTICS_OBJECT_TYPES`, `ANALYTICS_SHAPES`, `ANALYTICS_FORMULA_MODES`, `ANALYTICS_FORMULA_CLOSE_REASONS`, `ANALYTICS_FORMULA_ASSIST_SOURCES`, `ANALYTICS_FORMULA_PALETTE_GROUPS`, `ANALYTICS_STAMP_SHARE_FAILURE_STAGES`, `ANALYTICS_MILESTONES`).

## Board Library UX signals (PR #149)

The Board Library is the currently implemented library (`library=boards`). These events measure **discrete UI interactions**, not individual people or sessions. The adapter is enabled only on the production website and packaged production desktop app. The desktop Rust transport forwards event names and metadata without an event-specific schema; caller-owned categorization and privacy policy apply to both runtimes.

| Event | When | Allowed metadata |
| --- | --- | --- |
| `library_opened` | Sidebar enters its default overlay mode | `library=boards` |
| `library_closed` | Sidebar is dismissed, including automatic dismissal after a successful board action | `library=boards`, `mode=overlay\|pinned`, `reason=close_button\|escape\|backdrop\|board_action` |
| `library_mode_changed` | User pins/unpins, or viewport width forces automatic unpin | `library=boards`, `mode=overlay\|pinned` (new mode), `reason=user\|viewport` |
| `library_browsed` | Switch between Recent and Archived, or first nonempty search input in one opening | `library=boards`, `action=recent\|archived\|search` |
| `library_action` | User-driven create/open/rename/archive/unarchive/unarchive-open/confirmed delete finishes, including surfaced failures | `library=boards`, `action=create\|open\|rename\|archive\|unarchive\|unarchive_open\|delete`, `outcome=success\|failure`, `mode=overlay\|pinned` (mode when initiated) |

The Board Library helper (`src/analytics/boardLibrary.js`) owns approved metadata categories and never accepts user content. The sidebar sends only categorical browsing intents; `App.vue` owns lifecycle and operation outcomes. Agent-initiated board operations do **not** masquerade as user library actions.

Do not send board titles, document IDs, search queries, Stamp payloads, input length, errors, object contents, timestamps, fine-grained pointer interaction, keyboard input, or identifiers. The search event fires **once per sidebar opening**, at first nonempty input. No search-result contents/counts or personal session IDs are collected.

These aggregate event counts can guide decisions such as whether search or archived navigation is discovered, how often pinning is chosen, and where board management errors occur. **They cannot identify users or reconstruct per-person funnels, durations or conversion paths.** Browser/adblock/DNT and offline conditions may reduce observed event counts; avoid treating missing events as proof that an interaction never happened.

Do not add `stamps` as a library category before F031 actually exists. When that product is implemented, extend the caller-owned event helper and review its categories, as described in `docs/library-sidebar.md`.

## Board operation ownership

`src/board/analytics/BoardOperationAnalytics.js` is the single translator from committed board effects to the existing product-event taxonomy. It receives only categorical root kinds, an approved shape when relevant, and a trusted invocation channel. It never sees Fabric objects, text, LaTeX, coordinates, IDs, or arbitrary metadata. `BoardController` reports an effect only after its injected history recorder accepts the command. Direct UI gestures report to the same translator after their own history boundary. Provider delivery errors cannot change an editor operation.

The `ui` channel retains `board_engaged` and the 5/20/50 action milestones. `local_agent` and future `mcp` operations do not count as human engagement or human product actions. These channels are internal in this phase and are not sent to Simple Analytics metadata. UI intent and failure funnels remain with their interaction owners.

The deliberate behavior correction is a same-value Formula edit: `formula_submitted` still records the user's submit, but no `formula_edited`, engagement, or product-action increment follows when the controller commits no history command. Ordinary update, layout, and grouping remain without new provider event names; a future taxonomy change requires its own privacy review.

## Runtime selection and delivery

`src/analytics/index.js` selects a transport once at startup:

- Production website on `mathboard.app`: the existing Simple Analytics browser script, pageviews and semantic events.
- Packaged Tauri production app: semantic events through `track_desktop_analytics`, with `runtime=desktop` and the package version added by Rust. No desktop pageviews or provider script.
- Development, preview, other hosts and server rendering: no transport.

Desktop JavaScript keeps four active native invocations and at most 100 waiting events in memory. It drops events while offline, when `navigator.doNotTrack` or `window.doNotTrack` exposes `1` or `yes`, on queue overflow, and after a delivery error. The signal is checked again before each send. Some WebViews do not expose the operating-system DNT setting; this is an exposed-WebView-signal check, not a guarantee about OS settings. There is no retry or persistent queue.

The native command is restricted to the main WebView, disables delivery in development, and admits no more than four concurrent HTTP requests. It forwards the supplied event and metadata as JSON to a fixed Simple Analytics HTTPS endpoint, with a three-second timeout and no redirects. The WebView has no direct provider network permission. The provider necessarily receives technical connection data, even though MathBoard adds no persistent identity or board content to metadata. Installed builds and provider Events Explorer/export must be checked before distribution; source tests and HTTP success alone do not prove ingestion.

## Event naming

Use **snake_case** event names from `ANALYTICS_EVENTS` (for example `object_created`, `theme_changed`). Do not invent ad-hoc names at call sites.

## Metadata rules

### What the transports enforce

`trackEvent` keeps only **flat primitives**: `string`, `boolean`, or finite `number`. Nested objects, arrays, `null`, `undefined`, and functions are dropped. This shared shape check is not a content filter: on the web, a string primitive can still be sent. Desktop Rust does **not** validate event names, keys, categories or values. Direct native command callers can bypass the JavaScript primitive filter. Rust overrides any supplied `runtime` and `app_version` with native values; this is not a metadata privacy filter.

### What call sites should never send

Product policy for every runtime: do not pass board or user content as metadata. Prefer taxonomy enums and aggregate counts from `events.js` (for example `object_type`, `shape`, `selection_count`, `command_type`, `theme`, `actions`).

Avoid in particular:

- LaTeX source or formula HTML
- Free text from the board (including Text tool content, selected text, text length, word count, or character count)
- Coordinates, path/stroke data, canvas JSON, or bitmaps
- Emails, user IDs, fingerprints, or other persistent identifiers
- Full error stacks or messages that may contain user input

If a future event needs metadata, choose a small set of controlled values; do not rely on the adapter to strip sensitive strings.

## Frequency

Do **not** emit high-frequency events (pointer moves, pan/zoom ticks, per-frame updates, keystrokes). Prefer discrete product actions and milestones.

## Text funnel

Measure Text intent → create start → commit or cancel, and edit start → real change. Events carry **no metadata**. Do **not** send text content, length, word/character counts, selection content, coordinates, or canvas data.

| User action | Event | Metadata |
| --- | --- | --- |
| Select Text tool (toolbar or `T`) | `text_tool_selected` | none |
| Click empty board; placeholder IText added | `text_creation_started` | none |
| Exit initial editing with real text | `object_created` | `object_type=text` |
| Exit initial editing empty/default placeholder | `text_creation_cancelled` | none |
| Enter editing on committed text | `text_edit_started` | none |
| Exit editing with a real snapshot change | `text_edited` | none |

### Create funnel

```text
text_tool_selected
    ↓
text_creation_started
    ↓
object_created { object_type: text }
```

Cancellation:

```text
text_creation_started
    ↓
text_creation_cancelled
```

### Edit funnel

```text
text_edit_started
    ↓
text_edited
```

### Semantics

- `text_tool_selected` counts explicit selections (including shortcut `T`), not unique users. Auto-switch to Select after create must **not** emit it.
- `object_created` with `object_type=text` means first commit of a new text object only. Later edits must not re-emit it.
- `text_edit_started` is for committed text only (skips the initial create editing session).
- `text_edited` requires a real snapshot change; transform/recolor/duplicate are not text edits.
- Do not emit keystrokes, cursor, or selection events.

## Plot (Graph tool) funnel

The Graph tool uses the existing product-event adapter and committed board-operation owner. These are **aggregate event counts**, not unique users or session-linked conversions.

| Interaction | Event | Allowed metadata |
| --- | --- | --- |
| Explicit Graph tool selection (button or G) | `plot_tool_selected` | none |
| Open Graph editor for insertion or edit | `plot_modal_opened` | `mode=create\|edit` |
| Valid Insert graph / Update graph submit | `plot_submitted` | `mode=create\|edit` |
| Accepted Plot create (including homogeneous createMany) | `object_created` | `object_type=plot`; trusted `interaction_channel=mcp` only for native MCP |
| Accepted, changed Plot replacement | `plot_edited` | none; trusted `interaction_channel=mcp` only for native MCP |
| Close the editor without a successful save | `plot_modal_cancelled` | `mode=create\|edit` |
| A valid submitted save rejects | `plot_save_failed` | `mode=create\|edit` |
| Accepted Plot root deletion | `object_deleted` | Existing fixed root counts plus `plot_count` |

`plot_submitted` is intent, not a successful mutation. `BoardController` and direct UI mutation owners report successful changes only after an accepted history command; `BoardOperationAnalytics` translates those effects centrally. A no-op edit, failed operation, or Undo replay never emits `plot_edited`. A rejected save leaves the editor available for retry or cancellation. Closing after a failed attempt can legitimately produce both a failure and a cancellation; a successful save never emits cancellation.

`object_created` remains **one event per accepted create command**, not one per individual root. Mixed-root batches remain `object_type=mixed`; no recursive Plot counting is added. `object_deleted` counts only top-level roots. A Plot inside a Group is counted as the Group root, not a nested Plot. The JavaScript deletion schema retains a zero-valued `plot_count`, although Simple Analytics may omit zero fields.

UI committed Plot creations, real edits, and deletions retain the existing engagement/action milestones; local-agent and MCP operations do not become human actions. No LaTeX, board content, object/board IDs, error messages, coordinates, parameter symbols, numeric values, or slider previews are transmitted. The native desktop transport uses the same event taxonomy; its post-2026-11-06 forwarding behavior relies on caller-owned metadata minimization rather than a Rust event allowlist.

## Formula funnel

Measure Formula intent → open → assist interaction → submit → success/failure, separately from create/edit cancellation. Do **not** send LaTeX, formula HTML, coordinates, error messages, or user identifiers.

| User action | Event | Metadata |
| --- | --- | --- |
| Select Formula tool | `formula_tool_selected` | none |
| Click board to create formula | `formula_modal_opened` | `mode=create` |
| Double-click existing formula | `formula_modal_opened` | `mode=edit` |
| Click Quick insert | `formula_assist_used` | `mode`, `source=quick_insert` |
| Click palette item | `formula_assist_used` | `mode`, `source=palette`, `group` |
| Valid Insert / Cmd+Enter | `formula_submitted` | `mode` |
| Formula added to board | `object_created` | `object_type=formula` |
| Formula edit replaced on board | `formula_edited` | none |
| Close without submit | `formula_modal_cancelled` | `mode`, `reason` |
| Post-submit bitmap conversion fails | `formula_render_failed` | `mode` |

`mode` is `create` or `edit`. `reason` is one of `cancel_button`, `close_button`, `backdrop`, `escape`. Palette `group` is one of `symbols`, `greek`, `relations`.

### Create funnel

```text
formula_tool_selected
    ↓
formula_modal_opened { mode: create }
    ↓
formula_submitted { mode: create }
    ↓
object_created { object_type: formula }
```

Failure after submit:

```text
formula_submitted { mode: create }
    ↓
formula_render_failed { mode: create }
```

Cancellation:

```text
formula_modal_opened { mode: create }
    ↓
formula_modal_cancelled { mode: create, reason }
```

### Edit funnel

```text
formula_modal_opened { mode: edit }
    ↓
formula_submitted { mode: edit }
    ↓
formula_edited
```

### Semantics

- `formula_submitted` is intent after a valid Insert; it is **not** board success. Create success remains `object_created` with `object_type=formula`; edit success remains `formula_edited`.
- Submit must **not** emit `formula_modal_cancelled`. `insert-formula` and `close` are separate modal outcomes.
- `formula_assist_used` counts assisted **clicks**, not assisted formula sessions. Do not treat assist count / submit count as a per-session conversion rate.
- Do not emit live KaTeX preview errors, keystrokes, hover, or palette-tab browsing events.
- Interpret counts as aggregates (Simple Analytics). Do not stitch events with user or session IDs.

## Stamp share funnel

Measure share-link generation → Copy button → shared-link open, plus technical failures by workflow stage. Do **not** send share URLs, Stamp payloads, board content, coordinates, error messages, or share/session IDs. There is no causal stitching between sender `created`/`copied` and receiver `opened`.

| User action | Event | Metadata |
| --- | --- | --- |
| Share link generated and modal opened | `stamp_share_created` | none |
| Copy button succeeds | `stamp_share_copied` | none |
| Incoming `#s=` / `?s=` materializes successfully | `stamp_share_opened` | none |
| Export/serialize selection fails | `stamp_share_failed` | `stage=export_selection` |
| Payload → URL build fails | `stamp_share_failed` | `stage=build_url` |
| Copy button fails | `stamp_share_failed` | `stage=copy` |
| Incoming payload fails to materialize | `stamp_share_failed` | `stage=open` |

`stage` values come from `ANALYTICS_STAMP_SHARE_FAILURE_STAGES`: `export_selection`, `build_url`, `copy`, `open`.

### Share generation funnel

```text
export selection
    ↓
build share URL
    ↓
stamp_share_created
    ↓
Copy button
    ↓
stamp_share_copied
```

### Shared open funnel

```text
incoming #s= / ?s=
    ↓
bootstrapFromStamp
    ↓
stamp_share_opened
    ↓
object_created { object_type: stamp_template }
```

### Semantics

- `stamp_share_created` means a share URL was generated and shown in the modal, not that the link was externally shared.
- `stamp_share_copied` means the modal **Copy** button succeeded. Manual selection / Cmd+C / context-menu copies are not tracked.
- `stamp_share_opened` means successful materialization of an incoming Stamp deep link. Presence of `#s=` alone is not enough.
- `stamp_share_failed` is a technical reliability signal for the named stage. `Nothing is selected` remains a silent precondition no-op and is **not** counted as failure.
- Keep `object_created` with `object_type=stamp_template` on successful open; do not replace it with `stamp_share_opened`.
- Do not emit modal open/close, hover, or share-attempted events in this funnel.

## Object deletion

`object_deleted` counts one delete gesture, not one event per object.

MathBoard builds the following metadata for every delete gesture:

- `selection_count`
- `object_type`
- `path_count`
- `shape_count`
- `text_count`
- `formula_count`
- `plot_count`
- `group_count`
- `unknown_count`

At the MathBoard adapter boundary all `*_count` fields are numeric and included, including zero values.

Simple Analytics does not retain falsy metadata values, so numeric zero counts may be absent from stored/exported event metadata.

For `object_deleted` events carrying `object_type`, interpret a missing `*_count` field as zero. Older `object_deleted` events without `object_type` predate this schema and their missing count fields mean "not collected", not zero.

Before provider-side metadata filtering, MathBoard guarantees:

```text
selection_count
=
path_count + shape_count + text_count
+ formula_count + plot_count + group_count + unknown_count
```

`object_type` is the sole type for homogeneous selections and `mixed` for heterogeneous selections. Allowed values: `path`, `shape`, `text`, `formula`, `plot`, `group`, `unknown`, `mixed`.

Classification uses `BoardObjectPolicy.kindOf()` only. Groups are counted atomically; members are not recursively counted. Stamps deleted as board groups count as `group`. Non-allowlisted kinds fall into `unknown_count`.

Homogeneous example (3 pencil strokes) as built by MathBoard:

```js
{
  selection_count: 3,
  object_type: 'path',
  path_count: 3,
  shape_count: 0,
  text_count: 0,
  formula_count: 0,
  plot_count: 0,
  group_count: 0,
  unknown_count: 0,
}
```

The homogeneous example above may appear in Simple Analytics with only:

```text
selection_count = 3
object_type = path
path_count = 3
```

The absent `shape_count`, `text_count`, `formula_count`, `plot_count`, `group_count`, and `unknown_count` values are zero for this post-schema event.

Mixed example:

```js
{
  selection_count: 5,
  object_type: 'mixed',
  path_count: 3,
  shape_count: 0,
  text_count: 1,
  formula_count: 1,
  plot_count: 0,
  group_count: 0,
  unknown_count: 0,
}
```

Undo/redo continue as `undo_used` / `redo_used` only — they must not re-emit `object_deleted`. Board clear during Stamp bootstrap must not emit `object_deleted`.

## Ownership

All Simple Analytics interaction goes through this module. Do not call `window.sa_event` or inject the CDN script elsewhere in the app.


## MCP product analytics (Native and Remote Apps)

Native MCP retains existing committed `object_created`, `object_deleted`,
`formula_edited`, and `plot_edited` events with
`runtime=desktop` and `interaction_channel=mcp`. The bridge adds
`mcp_local_used` once per live main-WebView bridge, after an actual bounded
success reply is accepted by the native broker for an MCP-granted request.
It also records `mcp_local_action` for successful observe, measure, screenshot
and library commands using closed action categories. This measures accepted
executions, not changed state, client delivery, unique people or connections.
No discovery, denied, expired, oversized, revoked, generic native or failed
requests count. Existing human engagement/milestones are unchanged.
The existing desktop transport now also honors exposed GPC.

Remote MCP Apps uses `src/analytics/mcp.js` and the viewer bridge; no browser
provider script. A first successful render (once per mounted view), terminal
render failure, explicit refresh outcome, fit/theme/fullscreen intent and
open-editor intent/host-link outcome are the new signals. Automatic fits,
pan streams, zoom streams and cancelled/stale renders do not emit events.
A dedicated app-only tool is registered only for the enabled canonical
remote deployment. See [deployment runbook](../../docs/remote-mcp-deployment.md).
Host category is best effort, not authenticated identity.

Remote authoring reuses the four existing semantic operation events through
`BoardOperationAnalytics`, with `runtime=mcp`, `interaction_channel=mcp` and
`surface=server`. The document executor returns categorical effects only;
the R2 storage adapter reports them after confirmed conditional writes. No
new mutation events, counters, host identity or human engagement metrics.
No-op, rejected and uncertain writes are not counted. Viewer and server
collection share the same bounded delivery budget but have separate default-off
flags because server requests may not carry the end user's privacy preferences.

Newly published remote snapshots have fixed server-owned `shareSource=mcp`
metadata. After successful independent editor import and removal of the key
from the URL, the existing `board_share_opened` event may include
`share_source=mcp`. A forwarded share still has its original provenance;
these aggregate counts are not individual conversion paths. Ordinary share
payloads remain unchanged. No new persistent analytics identifiers.
