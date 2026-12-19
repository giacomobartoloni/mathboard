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

// A Preview is pinned to its operator-configured stable workers.dev origin.
// The sibling editor must use the same Preview name and account subdomain.
function deploymentOrigins(env) {
  if (env.MCP_PREVIEW_MODE === 'true') {
    const serverOrigin = httpsOrigin(env.MCP_PREVIEW_ORIGIN)
    const match = /^https:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-mathboard-mcp\.([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.workers\.dev$/.exec(serverOrigin || '')
    if (!match) return null
    const [, previewName, account] = match
    return {
      serverOrigin,
      viewerOrigin: serverOrigin,
      appOrigin: `https://${previewName}-mathboard.${account}.workers.dev`,
      preview: true,
    }
  }

  const serverOrigin = httpsOrigin(env.MCP_SERVER_ORIGIN)
  const viewerOrigin = httpsOrigin(env.MCP_VIEWER_ORIGIN)
  const appOrigin = httpsOrigin(env.MATHBOARD_APP_ORIGIN)
  if (!serverOrigin || viewerOrigin !== serverOrigin || !appOrigin || appOrigin === serverOrigin) return null
  return { serverOrigin, viewerOrigin, appOrigin, preview: false }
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
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/mcp/.well-known/glama.json') {
      return new Response(JSON.stringify({
        $schema: 'https://glama.ai/mcp/schemas/connector.json',
        claim: 'glama_claim_frXqH-WYpb-xTAud4wHtoHj3UkTKNkX4',
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }

    if (env.MCP_ENABLED !== 'true') return response(404)
    const origins = deploymentOrigins(env)
    // Existing private Previews remain private unless explicitly switched by the operator.
    const authMode = env.MCP_AUTH_MODE ?? (env.MCP_PREVIEW_MODE === 'true' ? 'pilot' : null)
    const anonymous = authMode === 'anonymous'
    const issues = []
    if (!origins) issues.push('origin')
    if (!anonymous && authMode !== 'pilot') issues.push('auth-mode')
    if (authMode === 'pilot' && (typeof env.MCP_PILOT_TOKEN !== 'string' || !TOKEN.test(env.MCP_PILOT_TOKEN))) issues.push('token')
    if (anonymous && typeof env.MCP_ALLOCATION_RATE_LIMITER?.limit !== 'function') issues.push('allocation-rate-limit')
    if (!env.BOARD_SHARES) issues.push('storage')
    if (!env.MCP_RATE_LIMITER) issues.push('rate-limit')
    if (!env.ASSETS) issues.push('assets')
    if (issues.length) {
      // Only fixed configuration categories, never binding or secret values.
      const headers = env.MCP_PREVIEW_MODE === 'true' && url.pathname === '/mcp'
        ? { 'X-MathBoard-Preview-Config': issues.join(', ') }
        : {}
      return response(503, headers)
    }

    const { serverOrigin, viewerOrigin, appOrigin, preview } = origins
    if (url.origin !== serverOrigin) return response(403)

    if (url.pathname === '/mcp') {
      const origin = request.headers.get('Origin')
      if (origin && origin !== serverOrigin) return response(403)
      if (!anonymous && !authorized(request, env.MCP_PILOT_TOKEN)) {
        return response(401, { 'WWW-Authenticate': 'Bearer realm="MathBoard MCP pilot"' })
      }
      const hostname = new URL(serverOrigin).hostname
      // Propagate only validated origins to resource CSP and share publication.
      const serverEnv = { ...env, MCP_VIEWER_ORIGIN: viewerOrigin, MATHBOARD_APP_ORIGIN: appOrigin }
      return handleMcpRequest(request, serverEnv, {
        route: '/mcp',
        corsOptions: false,
        allowedHostnames: [hostname],
        allowedOriginHostnames: [hostname],
      }, {
        anonymous,
        // A shared key bounds new-object attempts per Cloudflare location, even
        // across different source IPs. The ordinary per-IP ingress budget still applies.
        reserveAllocation: anonymous ? async () => {
          const { success } = await env.MCP_ALLOCATION_RATE_LIMITER.limit({ key: 'allocation' })
          return success === true
        } : undefined,
        ...(preview ? {} : {
          recordViewerEvent: createMcpAnalytics(env, request, ctx),
          recordCommittedOperation: createMcpOperationAnalytics(env, request, ctx),
        }),
      })
    }

    // The host sandbox loads only public, credential-free viewer build assets.
    if (!url.pathname.startsWith('/assets/') && url.pathname !== '/mcp/viewer.html') return response(404)
    if (request.method !== 'GET' && request.method !== 'HEAD') return response(405, { Allow: 'GET, HEAD' })
    const assetHeaders = new Headers()
    const etag = request.headers.get('If-None-Match')
    if (etag !== null) assetHeaders.set('If-None-Match', etag)
    const asset = await env.ASSETS.fetch(new Request(url, { method: request.method, headers: assetHeaders }))
    const headers = new Headers(asset.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin')
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers })
  },
}
