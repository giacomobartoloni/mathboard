/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { createRenderTimings, markViewerEvent } from '../agent/mcp-app/viewer/renderTimings.js'

test('latest render publishes only bounded local timing labels', async () => {
  let now = 0
  const entries = []
  const clock = {
    now: () => now,
    clearMeasures: name => {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].name === name) entries.splice(i, 1)
      }
    },
    measure: (name, interval) => entries.push({ name, duration: interval.end - interval.start }),
  }
  const first = createRenderTimings(clock)
  await first.time('dependencies', async () => { now += 20 })
  for (let i = 0; i < 120; i++) await first.time('formula', async () => { now += 1 })
  await assert.rejects(first.time('plot', async () => {
    now += 3
    throw new Error('test failure')
  }))
  first.publish()
  assert.equal(entries.filter(entry => entry.name === 'mathboard.viewer.formula').length, 100)
  assert.deepEqual(entries.find(entry => entry.name === 'mathboard.viewer.plot'), {
    name: 'mathboard.viewer.plot', duration: 3,
  })
  assert.equal(entries.find(entry => entry.name === 'mathboard.viewer.total').duration, 143)
  const second = createRenderTimings(clock)
  await second.time('commit', async () => { now += 5 })
  second.publish()
  assert.deepEqual(entries, [
    { name: 'mathboard.viewer.commit', duration: 5 },
    { name: 'mathboard.viewer.total', duration: 5 },
  ])
})

test('timing publication failure cannot fail rendering', () => {
  const timings = createRenderTimings({
    now: () => 0,
    clearMeasures() { throw new Error('unsupported') },
  })
  assert.doesNotThrow(() => timings.publish())
})

test('local protocol marks retain only fixed names and no payload', () => {
  const marks = new Set()
  const clock = { clearMarks: name => marks.delete(name), mark: name => marks.add(name) }
  markViewerEvent('toolinput', clock)
  markViewerEvent('toolinput', clock)
  markViewerEvent('fallback', clock)
  markViewerEvent('private-data', clock)
  assert.deepEqual([...marks], ['mathboard.viewer.event.toolinput', 'mathboard.viewer.event.fallback'])
})

test('plot subphase durations are bounded and reject invalid values', () => {
  const entries = []
  const clock = { now: () => 1000, clearMeasures() {}, measure: (name, interval) => entries.push({ name, duration: interval.end - interval.start }) }
  const timings = createRenderTimings(clock)
  for (let i = 0; i < 120; i++) timings.recordDuration('plot_parse', 12)
  timings.recordDuration('plot_worker_overhead', 15)
  timings.recordDuration('plot_sample', -1)
  timings.recordDuration('plot_geometry', NaN)
  timings.recordDuration('unknown', 12)
  timings.publish()
  assert.equal(entries.filter(x => x.name === 'mathboard.viewer.plot_parse').length, 100)
  assert.deepEqual(entries.slice(-2), [
    { name: 'mathboard.viewer.plot_worker_overhead', duration: 15 },
    { name: 'mathboard.viewer.total', duration: 0 },
  ])
})
