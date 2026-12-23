/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { getMathBoardObjectId } from '../../board/ids.js'
import { measureSceneBounds } from '../../board/observe/measureSceneBounds.js'

const MAX_OBJECTS = 100
// Remote commands generate these IDs. Reject arbitrary document strings here.
const OBJECT_ID = /^mbobj_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VERSION = /^[a-z0-9._-]{1,128}$/i

/** Fabric bounding rectangles are in scene coordinates, independent of the viewport. */
export function measureLayout(version, objects) {
  if (typeof version !== 'string' || !VERSION.test(version)) return null
  const boxes = []
  let truncated = false
  for (const object of objects) {
    if (boxes.length === MAX_OBJECTS) {
      truncated = true
      break
    }
    const id = getMathBoardObjectId(object)
    let bounds
    try { bounds = measureSceneBounds(object) } catch { /* Skip unmeasurable objects. */ }
    if (!OBJECT_ID.test(id || '') || !bounds) {
      truncated = true
      continue
    }
    boxes.push({ id, ...bounds })
  }
  return { type: 'mathboard_layout', version, objects: boxes, truncated }
}

/** Send the latest successful frame when the host supports context updates. */
export function createLayoutPublisher(app) {
  let disposed = false
  let sent = false
  let pending = null
  let needsClear = false
  let sending = false

  async function flush() {
    if (sending || disposed) return
    sending = true
    try {
      while ((needsClear || pending) && !disposed) {
        const next = needsClear
          ? { report: { type: 'mathboard_layout', available: false }, isCurrent: () => true }
          : pending
        if (needsClear) needsClear = false
        else pending = null
        const { report, isCurrent } = next
        if (!isCurrent()) continue
        const capabilities = app.getHostCapabilities()?.updateModelContext
        const params = capabilities?.structuredContent
          ? { structuredContent: report }
          : capabilities?.text
            ? { content: [{ type: 'text', text: JSON.stringify(report) }] }
            : null
        if (!params) continue
        sent = true
        try { await app.updateModelContext(params, { timeout: 5000 }) } catch { /* Optional host feature. */ }
      }
    } finally {
      sending = false
    }
  }

  return {
    publish(report, isCurrent) {
      if (!report || disposed) return
      pending = { report, isCurrent }
      void flush()
    },
    clear() {
      pending = null
      if (!sent || disposed) return
      needsClear = true
      void flush()
    },
    dispose() {
      disposed = true
      pending = null
      needsClear = false
    },
  }
}
