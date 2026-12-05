/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { App, PostMessageTransport } from '@modelcontextprotocol/ext-apps'

/** MCP Apps protocol boundary kept outside the Vue viewer. */
export function createViewerBridge(onTeardown) {
  const app = new App(
    { name: 'MathBoard read-only viewer', version: '1.0.0' },
    { availableDisplayModes: ['inline', 'fullscreen'] },
    { autoResize: true },
  )
  const events = new EventTarget()
  const dispatch = (name, detail) => events.dispatchEvent(new CustomEvent(name, { detail }))

  app.ontoolinput = params => dispatch('toolinput', params)
  app.ontoolresult = params => dispatch('toolresult', params)
  app.ontoolcancelled = params => dispatch('toolcancelled', params)
  app.onhostcontextchanged = params => dispatch('hostcontextchanged', params)
  app.onteardown = async () => {
    await onTeardown()
    return {}
  }

  const transport = new PostMessageTransport(window.parent, window.parent)
  return {
    app,
    events,
    async connect() {
      await app.connect(transport)
      dispatch('ready', app.getHostContext())
    },
    requestDisplayMode(mode) {
      return app.requestDisplayMode({ mode })
    },
  }
}
