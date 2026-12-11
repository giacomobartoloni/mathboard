/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

// Browser-local User Timing entries for the latest completed render attempt.
// Fixed labels only; never send timings, document data or capability to analytics.
const PREFIX = 'mathboard.viewer.'
const PLOT_PHASES = ['plot_worker', 'plot_worker_overhead', 'plot_parse', 'plot_sample', 'plot_geometry', 'plot_fabric']
const PHASES = ['dependencies', 'formula', 'plot', ...PLOT_PHASES, 'materialize', 'preflight', 'commit', 'total']
const EVENTS = ['ready', 'toolinput', 'toolresult', 'toolcancelled', 'fallback', 'refresh']
const MAX_OBJECT_MEASURES = 100

// Keep only the latest local mark per fixed event; no message payloads.
export function markViewerEvent(event, clock = globalThis.performance) {
  if (!EVENTS.includes(event)) return
  try {
    const name = PREFIX + 'event.' + event
    clock.clearMarks(name)
    clock.mark(name)
  } catch { /* Diagnostics must not affect host communication. */ }
}

export function createRenderTimings(clock = globalThis.performance) {
  const started = clock.now()
  const entries = []
  function add(phase, begin, end) {
    if (!PHASES.includes(phase)) return
    if (['formula', 'plot', ...PLOT_PHASES].includes(phase) &&
      entries.filter(entry => entry.phase === phase).length >= MAX_OBJECT_MEASURES) return
    entries.push({ phase, start: begin, end })
  }
  function start(phase) {
    const begin = clock.now()
    return () => add(phase, begin, clock.now())
  }
  function recordDuration(phase, duration) {
    if (!PLOT_PHASES.includes(phase) || !Number.isFinite(duration) || duration < 0) return
    const end = clock.now()
    // Worker durations are relative to its own clock. The synthetic interval
    // is for duration display only, not a cross-realm timeline.
    if (duration > end) return
    add(phase, end - duration, end)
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
  return { start, time, recordDuration, publish }
}
