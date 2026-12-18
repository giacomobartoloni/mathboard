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

import packageInfo from '../../package.json' with { type: 'json' }
import { validateViewerEvent } from '../../src/analytics/mcp.js'
import { createBoardOperationAnalytics } from '../../src/board/analytics/BoardOperationAnalytics.js'

const ENDPOINT = 'https://queue.simpleanalyticscdn.com/events'
const MAX_ACTIVE = 4
let active = 0

function buildPayload(event, fields, surface) {
  return {
    type: 'event', hostname: 'mathboard.app', path: '/mcp',
    event, ua: 'MathBoardMCP/1.0 (+https://mathboard.app/)', unique: false,
    metadata: {
      ...fields, runtime: 'mcp', interaction_channel: 'mcp',
      surface, app_version: packageInfo.version,
    },
  }
}

export function buildMcpAnalyticsPayload(input) {
  const validated = validateViewerEvent(input)
  if (!validated) return null
  const { event, ...fields } = validated
  return buildPayload(event, fields, 'viewer')
}

function createSender(env, request, ctx, enabled, fetchEvent) {
  // Only the admitted remote production origin can opt in. Local fixtures remain dark.
  if (!enabled || env.MCP_ENABLED !== 'true'
    || new URL(request.url).origin !== 'https://mcp.mathboard.app'
    || !env.MCP_ANALYTICS_RATE_LIMITER || typeof ctx?.waitUntil !== 'function'
    || request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1') return null

  return payload => {
    if (!payload || active >= MAX_ACTIVE) return
    active += 1
    const deliver = async () => {
      try {
        // Global per-location telemetry budget; no user or board key.
        const { success } = await env.MCP_ANALYTICS_RATE_LIMITER.limit({ key: 'events' })
        if (!success) return
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 3000)
        try {
          const response = await fetchEvent(ENDPOINT, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload), redirect: 'error', signal: controller.signal,
          })
          await response.body?.cancel()
        } finally { clearTimeout(timeout) }
      } catch { /* No logs, retries, or impact on MCP requests. */ }
      finally { active -= 1 }
    }
    const delivery = deliver()
    try { ctx.waitUntil(delivery) } catch { /* Delivery is best effort. */ }
  }
}

export function createMcpAnalytics(env, request, ctx, { fetchEvent = fetch } = {}) {
  const send = createSender(env, request, ctx, env.MCP_ANALYTICS_ENABLED === 'true', fetchEvent)
  return send ? input => send(buildMcpAnalyticsPayload(input)) : null
}

// Server events come exclusively from the trusted post-commit domain callback.
// Reuse the same effect-to-event mapping as the native/editor runtime.
export function createMcpOperationAnalytics(env, request, ctx, { fetchEvent = fetch } = {}) {
  const send = createSender(env, request, ctx, env.MCP_SERVER_ANALYTICS_ENABLED === 'true', fetchEvent)
  if (!send) return null
  const analytics = createBoardOperationAnalytics({
    trackEvent: (event, metadata) => send(buildPayload(event, metadata, 'server')),
  })
  return effect => analytics.record(effect, { interactionChannel: 'mcp' })
}
