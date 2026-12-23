/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { App, PostMessageTransport } from '@modelcontextprotocol/ext-apps'
import { classifyMcpHost, createViewerAnalytics } from '../../analytics/mcp.js'
import { markViewerEvent } from './renderTimings.js'
import { createLayoutPublisher } from './layoutContext.js'

/** MCP Apps protocol boundary kept outside the Vue viewer. */
export function createViewerBridge(onTeardown) {
  const app = new App(
    { name: 'MathBoard read-only viewer', version: '1.0.0' },
    { availableDisplayModes: ['inline', 'fullscreen'] },
    { autoResize: true },
  )
  const events = new EventTarget()
  const layout = createLayoutPublisher(app)
  const dispatch = (name, detail) => {
    markViewerEvent(name)
    events.dispatchEvent(new CustomEvent(name, { detail }))
  }

  app.ontoolinput = params => dispatch('toolinput', params)
  app.ontoolresult = params => dispatch('toolresult', params)
  app.ontoolcancelled = params => dispatch('toolcancelled', params)
  app.onhostcontextchanged = params => dispatch('hostcontextchanged', params)
  const analytics = createViewerAnalytics({
    enabled: () => connected && document.querySelector('meta[name="mathboard-mcp-analytics"]')?.content === 'enabled',
    host: () => classifyMcpHost(app.getHostVersion?.()?.name),
    send: async args => {
      const result = await app.callServerTool({ name: 'mathboard_record_viewer_event', arguments: args })
      if (result?.isError) throw new Error('Analytics unavailable')
    },
  })
  let connected = false
  app.onteardown = async () => {
    connected = false
    layout.dispose()
    analytics.dispose()
    await onTeardown()
    return {}
  }

  const transport = new PostMessageTransport(window.parent, window.parent)
  return {
    app,
    events,
    analytics,
    layout,
    async connect() {
      await app.connect(transport)
      connected = true
      dispatch('ready', app.getHostContext())
    },
    requestDisplayMode(mode) {
      return app.requestDisplayMode({ mode })
    },
  }
}
