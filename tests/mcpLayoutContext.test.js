/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { createLayoutPublisher, measureLayout } from '../src/mcp/viewer/layoutContext.js'

const id = index => `mbobj_00000000-0000-0000-0000-${String(index).padStart(12, '0')}`
const object = index => ({
  mathboardId: id(index),
  text: 'private lesson text',
  getBoundingRect: () => ({ left: -12, top: 3, width: 40, height: 7 }),
})
const tick = () => new Promise(resolve => setImmediate(resolve))

test('reports only bounded, measured top-level geometry and the rendered version', () => {
  const report = measureLayout('version-1', [object(1), { ...object(2), mathboardId: 'private/key' },
    { ...object(3), getBoundingRect: () => ({ left: NaN }) },
    { ...object(4), getBoundingRect: () => { throw new Error('unmeasurable') } }])
  assert.deepEqual(report, {
    type: 'mathboard_layout', version: 'version-1', truncated: true,
    objects: [{ id: id(1), left: -12, top: 3, width: 40, height: 7 }],
  })
  assert.equal(measureLayout('https://private', [object(1)]), null)
  assert.equal(measureLayout('v1', Array.from({ length: 101 }, (_, i) => object(i))).objects.length, 100)
  assert.equal(measureLayout('v1', Array.from({ length: 101 }, (_, i) => object(i))).truncated, true)
  assert.equal(measureLayout('v1', []).truncated, false)
})

test('publishes in the host-supported format and ignores unsupported hosts or rejections', async () => {
  const report = measureLayout('v1', [object(1)])
  for (const [capabilities, expected] of [
    [{ structuredContent: {}, text: {} }, { structuredContent: report }],
    [{ text: {} }, { content: [{ type: 'text', text: JSON.stringify(report) }] }],
    [undefined, null],
  ]) {
    const calls = []
    const publisher = createLayoutPublisher({
      getHostCapabilities: () => ({ updateModelContext: capabilities }),
      updateModelContext: async params => { calls.push(params); throw new Error('host rejected') },
    })
    publisher.publish(report, () => true)
    await tick()
    assert.deepEqual(calls, expected ? [expected] : [])
    publisher.dispose()
  }
})

test('drops stale queued reports and stops sending after teardown', async () => {
  let release
  const calls = []
  const publisher = createLayoutPublisher({
    getHostCapabilities: () => ({ updateModelContext: { structuredContent: {} } }),
    updateModelContext: params => {
      calls.push(params)
      return new Promise(resolve => { release = resolve })
    },
  })
  publisher.publish(measureLayout('v1', []), () => true)
  publisher.publish(measureLayout('v2', []), () => false)
  release()
  await tick()
  assert.equal(calls.length, 1)
  publisher.publish(measureLayout('v3', []), () => true)
  publisher.publish(measureLayout('v4', []), () => true)
  publisher.dispose()
  release()
  await tick()
  assert.equal(calls.length, 2)
})

test('clears previously sent context when switching boards', async () => {
  const calls = []
  const publisher = createLayoutPublisher({
    getHostCapabilities: () => ({ updateModelContext: { structuredContent: {} } }),
    updateModelContext: async params => { calls.push(params) },
  })
  publisher.publish(measureLayout('v1', []), () => true)
  await tick()
  publisher.clear()
  await tick()
  assert.deepEqual(calls[1], { structuredContent: { type: 'mathboard_layout', available: false } })
  publisher.dispose()
})

test('preserves a clear when a queued replacement becomes stale during a send', async () => {
  let release
  let current = true
  const calls = []
  const publisher = createLayoutPublisher({
    getHostCapabilities: () => ({ updateModelContext: { structuredContent: {} } }),
    updateModelContext: params => {
      calls.push(params)
      if (calls.length === 1) return new Promise(resolve => { release = resolve })
      return Promise.resolve()
    },
  })
  publisher.publish(measureLayout('v1', []), () => true)
  publisher.clear()
  publisher.publish(measureLayout('v2', []), () => current)
  current = false
  release()
  await tick()
  assert.deepEqual(calls, [
    { structuredContent: measureLayout('v1', []) },
    { structuredContent: { type: 'mathboard_layout', available: false } },
  ])
  publisher.dispose()
})

test('sends a clear before a current replacement queued during a send', async () => {
  let release
  const calls = []
  const publisher = createLayoutPublisher({
    getHostCapabilities: () => ({ updateModelContext: { structuredContent: {} } }),
    updateModelContext: params => {
      calls.push(params)
      if (calls.length === 1) return new Promise(resolve => { release = resolve })
      return Promise.resolve()
    },
  })
  publisher.publish(measureLayout('v1', []), () => true)
  publisher.clear()
  publisher.publish(measureLayout('v2', []), () => true)
  release()
  await tick()
  assert.deepEqual(calls, [
    { structuredContent: measureLayout('v1', []) },
    { structuredContent: { type: 'mathboard_layout', available: false } },
    { structuredContent: measureLayout('v2', []) },
  ])
  publisher.dispose()
})
