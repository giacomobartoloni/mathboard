# Authoring a readable lesson with remote MathBoard MCP

This contract applies to the remote working board. The local editor and desktop MCP have their own commands. A published share is immutable. Keep working references private and never put them in feedback, examples or logs.

## Write once, then inspect

1. Call `mathboard_help` and `mathboard_boards_create`. Keep the returned ref and version for subsequent calls.
2. Use `mathboard_create_many` for the whole lesson. Coordinates are board units from the top left. Give long titles their own row. Leave space for fractions, roots and the entire plot frame. Include the latest expectedVersion on every mutation.
3. Call `mathboard_show_board`. A successful write proves that the document was accepted. Only a completed render provides layout evidence.
4. Compare the viewer report version with the committed version before using its measurements. Move or recolor related objects together with `mathboard_update_many`. Show the new version and check again before declaring the layout fixed.
5. On a stale version, call `mathboard_observe`, reconcile IDs and changes, then retry with the current version. After an uncertain write, observe before deciding whether another write is needed.

## Ink

For theme-aware text and formulas omit paint on creation. To restore theme ink on an existing object use `{"mathboardInkMode":"auto"}`. AUTO can store a black source fill. The viewer resolves it at render time for light, dark and chalkboard. Inspect the mode when interpreting a response.

A deliberate fixed color uses `fill` in #RRGGBB form. Formula stroke is a fill alias. New remote writes use six-digit hex for predictable rendering. Text and formulas reject null, transparent, none and default as paint. Rectangles can omit paint on a surface using null, none or transparent. Plots use their separate color enum including auto. Explicit opacity remains independent. Existing stored documents stay readable. Resetting AUTO repairs even a legacy text with null fill.

## One atomic edit

`mathboard_update_many` takes the same ref and expectedVersion as `mathboard_update`, plus an updates array. For example, the array below restores a heading and moves a second column below it. Substitute IDs from the current board.

```json
[
  {"objectId":"heading","patch":{"mathboardInkMode":"auto"}},
  {"objectId":"delta","patch":{"top":140,"mathboardInkMode":"auto"}}
]
```

Supply 1–100 distinct top-level IDs with the same patch rules as a single update. The 64 KiB document command limit still applies. Any invalid edit rejects the batch. One conditional write commits all changes. The response includes objects in request order, version and changed. An unchanged batch keeps the version. There is no remote Undo.

## Reading layout evidence

`mathboard_observe` returns semantic objects and version. The Worker has no browser fonts or canvas. The read-only viewer reports measured top-level bounding boxes in board coordinates via MCP Apps model context on supporting hosts. Each report identifies the rendered version and object IDs, with left, top, width and height. Reports are bounded and indicate truncation. No board keys, lesson strings, URLs or image data are needed. The host may deliver context on a later turn or omit it entirely.

The viewer sends `mathboard_layout` through `updateModelContext`, preferring structured content and falling back to JSON in a text block. An example with illustrative values follows.

```json
{
  "type": "mathboard_layout",
  "version": "rendered-version",
  "objects": [
    {"id": "heading", "left": 40, "top": 30, "width": 640, "height": 34}
  ],
  "truncated": false
}
```

At most 100 measured objects are reported. A skipped object or an incomplete list sets `truncated` to true. A board switch or a failed rollback can invalidate the report with `{"type":"mathboard_layout","available":false}`. Treat missing, invalidated and mismatched reports as unavailable. For two overlapping labels, a second row starting at `first.top + first.height + gap` leaves the chosen vertical gap independent of zoom.

Use intersecting boxes to investigate possible overlaps. A rectangle behind text may be intentional. Geometry cannot prove contrast, legibility or mathematical accuracy. If measurements are missing, stale or incomplete, explain the limitation and avoid claiming visual verification. The viewer must continue working without context support.

## Regression scenario

A quadratic-equations lesson has six text objects, eight formulas and a parabola. A long heading and discriminant label can collide. On chalkboard, forced dark text is difficult to read. A null fill hid the text and the literal default left it fixed. Reproduce with synthetic IDs and no captured credentials. Verify rejection without version changes, repair all six labels together, check the eight formulas and plot are preserved, and compare rendered bounds before and after repositioning. Exercise stale edits, mixed invalid batches, duplicates, no-ops and an unsupported host.
