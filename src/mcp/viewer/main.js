/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createApp } from 'vue'
import McpBoardViewer from './McpBoardViewer.vue'
import { createViewerBridge } from './bridge.js'

let disposal
const teardown = () => {
  if (!disposal) {
    disposal = component.dispose().finally(() => viewer.unmount())
  }
  return disposal
}

const host = createViewerBridge(teardown)
const viewer = createApp(McpBoardViewer, { host })
const component = viewer.mount('#app')
host.connect().catch(async () => {
  if (disposal) return
  await teardown().catch(() => {})
  await host.app.close().catch(() => {})
  const app = document.querySelector('#app')
  if (app) app.textContent = 'The MathBoard viewer could not connect to its host.'
})
