/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { getMathBoardObjectId } from '../../board/ids.js'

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
    try { bounds = object.getBoundingRect() } catch { /* Skip unmeasurable objects. */ }
    const { left, top, width, height } = bounds || {}
    if (!OBJECT_ID.test(id || '') || ![left, top, width, height].every(Number.isFinite)
      || width < 0 || height < 0) {
      truncated = true
      continue
    }
    boxes.push({ id, left, top, width, height })
  }
  return { type: 'mathboard_layout', version, objects: boxes, truncated }
}

/** Send the latest successful frame when the host supports context updates. */
export function createLayoutPublisher(app) {
  let disposed = false
  let sent = false
  let pending = null
  let sending = false

  async function flush() {
    if (sending || disposed) return
    sending = true
    try {
      while (pending && !disposed) {
        const { report, isCurrent } = pending
        pending = null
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
      if (!sent || disposed) {
        pending = null
        return
      }
      pending = { report: { type: 'mathboard_layout', available: false }, isCurrent: () => true }
      void flush()
    },
    dispose() {
      disposed = true
      pending = null
    },
  }
}
