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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import { ANALYTICS_EVENTS as E } from './events.js'

const LOCAL_ACTIONS = Object.freeze({
  observe: 'observe', measure: 'measure', screenshot: 'screenshot',
  'boards.list': 'library_list', 'boards.listArchived': 'library_list',
  'boards.create': 'library_create', 'boards.open': 'library_open',
  'boards.rename': 'library_rename', 'boards.archive': 'library_archive',
  'boards.unarchive': 'library_unarchive', 'boards.delete': 'library_delete',
})

export function analyticsPrivacyBlocked(navigator = globalThis.navigator, window = globalThis.window) {
  return navigator?.onLine === false || navigator?.globalPrivacyControl === true
    || [navigator?.doNotTrack, window?.doNotTrack].some(value => value === '1' || value === 'yes')
}

// Only trusted native bridge acknowledgement calls this helper. No command payload is accepted.
export function createLocalMcpAnalytics(trackEvent, blocked = analyticsPrivacyBlocked) {
  let used = false
  return method => {
    try {
      if (blocked()) return
      const metadata = { interaction_channel: 'mcp', surface: 'native' }
      if (!used) {
        used = true
        trackEvent(E.MCP_LOCAL_USED, metadata)
      }
      if (Object.hasOwn(LOCAL_ACTIONS, method)) {
        trackEvent(E.MCP_LOCAL_ACTION, { ...metadata, action: LOCAL_ACTIONS[method] })
      }
    } catch { /* Analytics cannot affect a completed command. */ }
  }
}

const VIEWER_FIELDS = Object.freeze({
  [E.MCP_VIEWER_OPENED]: {},
  [E.MCP_VIEWER_RENDER_FAILED]: { phase: ['initial', 'refresh'] },
  [E.MCP_VIEWER_REFRESHED]: { outcome: ['success', 'failure'] },
  [E.MCP_VIEWER_ACTION]: { action: ['fit', 'theme', 'fullscreen'] },
  [E.MCP_OPEN_EDITOR_REQUESTED]: {},
  [E.MCP_OPEN_EDITOR_RESULT]: { outcome: ['accepted', 'failed'] },
})
const HOSTS = ['chatgpt', 'claude', 'other', 'unknown']

export function classifyMcpHost(name) {
  if (typeof name !== 'string' || !name.trim()) return 'unknown'
  switch (name.trim().toLowerCase()) {
    case 'chatgpt': return 'chatgpt'
    case 'claude': case 'claude desktop': case 'claude.ai': return 'claude'
    default: return 'other'
  }
}

// Shared strict projection; no arbitrary metadata, identifiers or raw host information.
export function validateViewerEvent(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !Object.hasOwn(VIEWER_FIELDS, value.event) || !HOSTS.includes(value.host)) return null
  const fields = VIEWER_FIELDS[value.event]
  const keys = ['event', 'host', ...Object.keys(fields)]
  if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) return null
  const event = { event: value.event, host: value.host }
  for (const [key, choices] of Object.entries(fields)) {
    if (!choices.includes(value[key])) return null
    event[key] = value[key]
  }
  return event
}

// A bounded, volatile, single-flight queue. No retries; failures drop pending events.
export function createViewerAnalytics({ enabled, send, host, blocked = analyticsPrivacyBlocked }) {
  const queue = []
  let active = false
  let disposed = false
  let opened = false
  const canSend = () => {
    try { return !disposed && enabled() && !blocked() } catch { return false }
  }
  async function drain() {
    if (active || !canSend()) return
    active = true
    try {
      while (queue.length && canSend()) await send(queue.shift())
    } catch { /* Drop on transport failure. */ }
    finally {
      active = false
      queue.length = 0
    }
  }
  return {
    record(event, fields = {}) {
      try {
        if (!canSend() || queue.length >= 16) return
        if (event === E.MCP_VIEWER_OPENED && opened) return
        const value = validateViewerEvent({ ...fields, event, host: host() })
        if (!value) return
        if (event === E.MCP_VIEWER_OPENED) opened = true
        queue.push(value)
        void drain()
      } catch { /* Never block or break rendering. */ }
    },
    dispose() { disposed = true; queue.length = 0 },
  }
}
