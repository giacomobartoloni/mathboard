/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import assert from 'node:assert/strict'

// Contract for the initial release with remote analytics disabled.
const expected = {
  mathboard_help:              [true, false, true, false, 'model'],
  mathboard_boards_create:     [false, false, false, false, 'model'],
  mathboard_create_many:       [false, false, false, false, 'model'],
  mathboard_update:            [false, true, true, false, 'model'],
  mathboard_update_many:       [false, true, true, false, 'model'],
  mathboard_delete:            [false, true, false, false, 'model'],
  mathboard_observe:           [true, false, true, false, 'model'],
  mathboard_show_board:        [true, false, true, false, 'model'],
  mathboard_get_document:      [true, false, true, false, 'app'],
  mathboard_publish_share:     [false, true, false, true, 'app'],
  mathboard_check_publication: [true, false, true, false, 'app'],
}

export function assertInitialReleaseToolCatalog(tools) {
  assert.deepEqual(tools.map(tool => tool.name).sort(), Object.keys(expected).sort())
  for (const tool of tools) {
    const [readOnlyHint, destructiveHint, idempotentHint, openWorldHint, visibility] = expected[tool.name]
    assert.deepEqual(tool.annotations, { readOnlyHint, destructiveHint, idempotentHint, openWorldHint }, tool.name)
    assert.deepEqual(tool._meta.ui.visibility, [visibility], tool.name)
  }
}
