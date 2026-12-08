/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

const PROXY_READY = 'ui/notifications/sandbox-proxy-ready'
const RESOURCE_READY = 'ui/notifications/sandbox-resource-ready'
const HOST_ORIGIN = new URL(document.referrer).origin
const SANDBOX_ORIGIN = window.location.origin

if (window.self === window.top || !['http://127.0.0.1:8787', 'http://localhost:8787'].includes(HOST_ORIGIN)) {
  throw new Error('MathBoard local sandbox origin check failed.')
}

try {
  void window.top.document
  throw new Error('The sandbox proxy must not share the host origin.')
} catch (error) {
  if (error?.name !== 'SecurityError') throw error
}

const inner = document.createElement('iframe')
inner.title = 'MathBoard board viewer'
inner.style.cssText = 'width:100%;height:100%;border:0;'
inner.setAttribute('sandbox', 'allow-scripts allow-same-origin')
inner.setAttribute('allow', 'fullscreen')
document.body.style.cssText = 'margin:0;width:100%;height:100%;overflow:hidden;'
document.documentElement.style.cssText = 'width:100%;height:100%;overflow:hidden;'
document.body.append(inner)

// Local-only checkpoints; do not log message payloads or origins.
function traceLifecycle(stage) {
  console.info(`MathBoard local MCP lifecycle: ${stage}`)
}

let loaded = false
window.addEventListener('message', event => {
  if (event.source === window.parent) {
    if (event.origin !== HOST_ORIGIN) return
    if (event.data?.method === RESOURCE_READY) {
      const { html, sandbox } = event.data.params || {}
      traceLifecycle('proxy-resource-received')
      if (typeof html !== 'string' || html.length > 2 * 1024 * 1024 || loaded
        || sandbox !== 'allow-scripts allow-same-origin') {
        traceLifecycle('proxy-resource-rejected')
        return
      }
      loaded = true
      inner.setAttribute('sandbox', sandbox)
      const target = inner.contentDocument || inner.contentWindow?.document
      if (!target) {
        traceLifecycle('proxy-document-missing')
        return
      }
      target.open()
      target.write(html)
      target.close()
      traceLifecycle('proxy-resource-written')
      return
    }
    inner.contentWindow?.postMessage(event.data, SANDBOX_ORIGIN)
    return
  }

  if (event.source === inner.contentWindow && event.origin === SANDBOX_ORIGIN) {
    if (event.data?.method === 'ui/initialize') traceLifecycle('proxy-initialize-forwarded')
    if (event.data?.method === 'ui/notifications/initialized') traceLifecycle('proxy-initialized-forwarded')
    window.parent.postMessage(event.data, HOST_ORIGIN)
  }
})

traceLifecycle('proxy-ready-sent')
window.parent.postMessage({ jsonrpc: '2.0', method: PROXY_READY, params: {} }, HOST_ORIGIN)
