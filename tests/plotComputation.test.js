/*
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
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { computePlotAsync } from '../src/plots/PlotComputation.js'
const spec = {
  type: 'plot',
  syntax: 'latex-v1',
  latex: 'x',
  mathWindow: { xMin: -1, xMax: 1, yMin: -1, yMax: 1 },
  frame: { width: 480, height: 320 },
  axes: true,
  grid: true
}

test('aborting an outstanding graph computation terminates its worker', async () => {
  const previous = globalThis.Worker
  let worker
  globalThis.Worker = class {
    constructor() {
      worker = this
      this.terminated = false
    }
    postMessage() {}
    terminate() {
      this.terminated = true
    }
  }
  try {
    const abort = new AbortController(),
      pending = computePlotAsync(spec, { signal: abort.signal })
    abort.abort()
    await assert.rejects(pending, { code: 'cancelled' })
    assert.equal(worker.terminated, true)
  } finally {
    globalThis.Worker = previous
  }
})
test('worker load failures release resources and report a typed recoverable error', async () => {
  const previous = globalThis.Worker
  let worker
  globalThis.Worker = class {
    constructor() {
      worker = this
      this.terminated = false
    }
    postMessage() {}
    terminate() {
      this.terminated = true
    }
  }
  try {
    const pending = computePlotAsync(spec)
    worker.onerror()
    await assert.rejects(pending, { code: 'evaluator_failure' })
    assert.equal(worker.terminated, true)
  } finally {
    globalThis.Worker = previous
  }
})

test('an injected sandbox worker uses the same cancellation and failure lifecycle', async () => {
  const previous = globalThis.Worker
  delete globalThis.Worker
  try {
    let terminated = 0
    const worker = { postMessage() {}, terminate() { terminated++ } }
    const controller = new AbortController()
    const pending = computePlotAsync(spec, { signal: controller.signal, createWorker: () => worker })
    controller.abort()
    await assert.rejects(pending, { code: 'cancelled' })
    assert.equal(terminated, 1)
    await assert.rejects(computePlotAsync(spec, {
      createWorker: () => { throw new Error('worker blocked') },
    }), { code: 'evaluator_failure' })
    assert.equal(terminated, 1)
  } finally {
    if (previous === undefined) delete globalThis.Worker
    else globalThis.Worker = previous
  }
})

test('worker diagnostics are separate from the graph result and best effort', async () => {
  const result = { curves: ['M 0 0 L 1 1'] }
  const measurements = []
  const worker = {
    terminate() {},
    postMessage() {
      this.onmessage({ data: {
        result, timings: { total: 0, plot_parse: 0, plot_sample: 0, plot_geometry: 0, private: 1 },
      } })
    },
  }
  assert.equal(await computePlotAsync(spec, {
    createWorker: () => worker,
    onTiming: (phase, duration) => { measurements.push({ phase, duration }); throw new Error('diagnostics failure') },
  }), result)
  assert.deepEqual(measurements.map(x => x.phase), [
    'plot_worker', 'plot_worker_overhead', 'plot_parse', 'plot_sample', 'plot_geometry',
  ])
  assert.ok(measurements.every(x => Number.isFinite(x.duration) && x.duration >= 0))
})
