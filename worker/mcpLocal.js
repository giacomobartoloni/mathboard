/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createMcpHandler } from 'agents/mcp/server'
import mathBoardWorker from './index.js'
import { createRemoteMcpServer, MAX_MCP_REQUEST_BYTES } from './remoteMcpServer.js'

const LOCAL_MCP_OPTIONS = {
  route: '/mcp',
  allowedHostnames: ['localhost', '127.0.0.1'],
  allowedOriginHostnames: ['localhost', '127.0.0.1'],
}

function limited() {
  return new Response(JSON.stringify({ error: 'rate_limited' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

async function boundedRequest(request) {
  if (!request.body) return request
  const declaredLength = Number(request.headers.get('Content-Length'))
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MCP_REQUEST_BYTES) return null

  const reader = request.body.getReader()
  const chunks = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_MCP_REQUEST_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new Request(request, { body })
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.pathname !== '/mcp') return mathBoardWorker.fetch(request, env, ctx)

    const limiter = env.MCP_RATE_LIMITER
    if (!limiter) return new Response('Unavailable', { status: 503 })
    const { success } = await limiter.limit({ key: request.headers.get('CF-Connecting-IP') || 'local' })
    if (!success) return limited()

    const bounded = await boundedRequest(request)
    if (!bounded) {
      return new Response(JSON.stringify({ error: 'request_too_large' }), {
        status: 413,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }

    const handler = createMcpHandler(
      () => createRemoteMcpServer(env, request.url),
      LOCAL_MCP_OPTIONS,
    )
    return handler.fetch(bounded)
  },
}
