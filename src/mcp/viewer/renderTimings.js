/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Browser-local User Timing entries for the latest completed render attempt.
// Fixed labels only; never send timings, document data or capability to analytics.
const PREFIX = 'mathboard.viewer.'
const PHASES = ['dependencies', 'formula', 'plot', 'materialize', 'preflight', 'commit', 'total']
const MAX_OBJECT_MEASURES = 100

export function createRenderTimings(clock = globalThis.performance) {
  const started = clock.now()
  const entries = []
  function start(phase) {
    const begin = clock.now()
    return () => {
      if (!PHASES.includes(phase)) return
      if (['formula', 'plot'].includes(phase) &&
        entries.filter(entry => entry.phase === phase).length >= MAX_OBJECT_MEASURES) return
      entries.push({ phase, start: begin, end: clock.now() })
    }
  }
  async function time(phase, fn) {
    const done = start(phase)
    try { return await fn() } finally { done() }
  }
  function publish() {
    try {
      for (const phase of PHASES) clock.clearMeasures(PREFIX + phase)
      for (const entry of [...entries, { phase: 'total', start: started, end: clock.now() }]) {
        clock.measure(PREFIX + entry.phase, { start: entry.start, end: entry.end })
      }
    } catch { /* Diagnostics must not affect rendering or publication. */ }
  }
  return { start, time, publish }
}
