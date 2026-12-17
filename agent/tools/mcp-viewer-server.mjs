/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../dist-mcp-local', import.meta.url)))
const hostOrigin = 'http://127.0.0.1:8787'
const viewerOrigin = 'http://127.0.0.1:8788'
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function sendFile(request, response, pathname, securityHeaders = {}) {
  let decoded
  try { decoded = decodeURIComponent(pathname) }
  catch { response.writeHead(400).end(); return }
  const file = resolve(root, `.${decoded}`)
  const fromRoot = relative(root, file)
  if (!fromRoot || fromRoot.startsWith(`..${sep}`) || fromRoot === '..') {
    response.writeHead(404).end()
    return
  }
  let info
  try { info = statSync(file) }
  catch { response.writeHead(404).end(); return }
  if (!info.isFile()) { response.writeHead(404).end(); return }
  response.writeHead(200, {
    'Content-Type': mimeTypes[extname(file)] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': securityHeaders['Content-Security-Policy'] ? 'no-store' : 'public, max-age=300',
    ...securityHeaders,
  })
  if (request.method === 'HEAD') response.end()
  else createReadStream(file).pipe(response)
}

const server = createServer((request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
  const url = new URL(request.url, viewerOrigin)
  if (url.pathname !== '/mcp/proxy.html') {
    sendFile(request, response, url.pathname)
    return
  }

  let domains
  try { domains = JSON.parse(url.searchParams.get('domains') || 'null') }
  catch { response.writeHead(400).end(); return }
  if (!Array.isArray(domains) || domains.length !== 1 || domains[0] !== viewerOrigin) {
    response.writeHead(403).end()
    return
  }

  const csp = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "media-src 'self'",
    "connect-src 'none'",
    "worker-src 'self'",
    "frame-src 'self'",
    "base-uri 'self'",
    "form-action 'none'",
    "object-src 'none'",
    `frame-ancestors ${hostOrigin}`,
  ].join('; ')
  sendFile(request, response, url.pathname, { 'Content-Security-Policy': csp })
})

server.listen(8788, '127.0.0.1')
server.on('error', () => {
  process.stderr.write('MathBoard MCP viewer server could not start on 127.0.0.1:8788.\n')
  process.exitCode = 1
})

function close() {
  server.close(() => process.exit())
  setTimeout(() => process.exit(1), 2000).unref()
}
process.on('SIGINT', close)
process.on('SIGTERM', close)
