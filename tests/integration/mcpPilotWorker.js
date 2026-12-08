// SPDX-License-Identifier: AGPL-3.0-or-later
import mcpWorker from '../../worker/mcp.js'

export default {
  fetch(request, env) {
    // Wrangler's local proxy preserves the synthetic URL but uses a loopback Host.
    // Restore the synthetic authority in this test-only adapter, not production.
    const headers = new Headers(request.headers)
    headers.set('Host', new URL(request.url).host)
    return mcpWorker.fetch(new Request(request, { headers }), env)
  },
}
