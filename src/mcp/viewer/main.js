/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createApp } from 'vue'
import McpBoardViewer from './McpBoardViewer.vue'
import { createViewerBridge } from './bridge.js'

const host = createViewerBridge()
createApp(McpBoardViewer, { host }).mount('#app')
host.connect().catch(() => {
  const app = document.querySelector('#app')
  if (app) app.textContent = 'The MathBoard viewer could not connect to its host.'
})
