/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createApp } from 'vue'
import { library } from '@fortawesome/fontawesome-svg-core'
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import {
  faArrowUpRightFromSquare, faArrowsRotate, faArrowsToDot, faChalkboard, faCompress, faExpand, faMoon, faSun,
} from '@fortawesome/free-solid-svg-icons'
import '../../styles/chromeTokens.css'
import '@fontsource/satisfy/400.css'
import { createMathBoardServices } from '../../core/createMathBoardServices.js'
import { MATHBOARD_SERVICES } from '../../core/serviceKeys.js'
import McpBoardViewer from './McpBoardViewer.vue'
import { createViewerBridge } from './bridge.js'

library.add(faArrowUpRightFromSquare, faArrowsRotate, faArrowsToDot, faChalkboard, faCompress, faExpand, faMoon, faSun)

let disposal
const teardown = () => {
  if (!disposal) {
    disposal = component.dispose().finally(() => viewer.unmount())
  }
  return disposal
}

const host = createViewerBridge(teardown)
const viewer = createApp(McpBoardViewer, { host })
viewer.provide(MATHBOARD_SERVICES, createMathBoardServices())
viewer.component('font-awesome-icon', FontAwesomeIcon)
const component = viewer.mount('#app')
host.connect().catch(async () => {
  if (disposal) return
  await teardown().catch(() => {})
  await host.app.close().catch(() => {})
  const app = document.querySelector('#app')
  if (app) app.textContent = 'The MathBoard viewer could not connect to its host.'
})
