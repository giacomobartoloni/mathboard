// SPDX-License-Identifier: AGPL-3.0-or-later
import mcpWorker from '../../agent/worker/mcp.js'

// Each isolated fixture has its own budget for the lifetime of the test Worker.
// Keep the real binding in the path, but do not let its wall-clock window
// replenish the synthetic allocation budget halfway through the scenario.
const allocationAttempts = new Map()

export default {
  fetch(request, env) {
    // Wrangler's local proxy preserves the synthetic URL but uses a loopback Host.
    // Restore the synthetic authority in this test-only adapter, not production.
    const headers = new Headers(request.headers)
    headers.set('Host', new URL(request.url).host)
    const limit = Number(env.MCP_TEST_ALLOCATION_BUDGET)
    const limiter = env.MCP_ALLOCATION_RATE_LIMITER
    if (Number.isInteger(limit) && limit > 0 && typeof limiter?.limit === 'function') {
      env = {
        ...env,
        MCP_ALLOCATION_RATE_LIMITER: {
          async limit({ key }) {
            const attempts = (allocationAttempts.get(key) ?? 0) + 1
            allocationAttempts.set(key, attempts)
            const result = await limiter.limit({ key })
            return { success: result.success === true && attempts <= limit }
          },
        },
      }
    }
    return mcpWorker.fetch(new Request(request, { headers }), env)
  },
}
