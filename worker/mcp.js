/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { timingSafeEqual } from 'node:crypto'
import { handleMcpRequest } from './mcpTransport.js'
import { createMcpAnalytics, createMcpOperationAnalytics } from './mcpAnalytics.js'

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/

function httpsOrigin(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (value === url.origin || value === url.origin + '/')
      ? url.origin : null
  } catch {
    return null
  }
}

function response(status, headers = {}) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

function authorized(request, token) {
  const presented = /^Bearer ([A-Za-z0-9_-]{32,128})$/i.exec(request.headers.get('Authorization') || '')?.[1]
  if (!presented || presented.length !== token.length) return false
  const encoder = new TextEncoder()
  return timingSafeEqual(encoder.encode(presented), encoder.encode(token))
}

export default {
  async fetch(request, env, ctx) {
    if (env.MCP_ENABLED !== 'true') return response(404)
    const serverOrigin = httpsOrigin(env.MCP_SERVER_ORIGIN)
    const viewerOrigin = httpsOrigin(env.MCP_VIEWER_ORIGIN)
    const appOrigin = httpsOrigin(env.MATHBOARD_APP_ORIGIN)
    if (!serverOrigin || viewerOrigin !== serverOrigin || !appOrigin || appOrigin === serverOrigin
      || typeof env.MCP_PILOT_TOKEN !== 'string' || !TOKEN.test(env.MCP_PILOT_TOKEN)
      || !env.BOARD_SHARES || !env.MCP_RATE_LIMITER || !env.ASSETS) return response(503)

    const url = new URL(request.url)
    if (url.origin !== serverOrigin) return response(403)

    if (url.pathname === '/mcp') {
      const origin = request.headers.get('Origin')
      if (origin && origin !== serverOrigin) return response(403)
      if (!authorized(request, env.MCP_PILOT_TOKEN)) {
        return response(401, { 'WWW-Authenticate': 'Bearer realm="MathBoard MCP pilot"' })
      }
      const hostname = new URL(serverOrigin).hostname
      return handleMcpRequest(request, env, {
        route: '/mcp',
        allowedHostnames: [hostname],
        allowedOriginHostnames: [hostname],
      }, {
        recordViewerEvent: createMcpAnalytics(env, request, ctx),
        recordCommittedOperation: createMcpOperationAnalytics(env, request, ctx),
      })
    }

    // The host sandbox loads only public, credential-free viewer build assets.
    if (!url.pathname.startsWith('/assets/') && url.pathname !== '/mcp/viewer.html') return response(404)
    if (request.method !== 'GET' && request.method !== 'HEAD') return response(405, { Allow: 'GET, HEAD' })
    const asset = await env.ASSETS.fetch(new Request(url, { method: request.method }))
    const headers = new Headers(asset.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin')
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers })
  },
}
