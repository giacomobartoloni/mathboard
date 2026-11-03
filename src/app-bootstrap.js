/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { createApp } from 'vue'
import App from './App.vue'
import './styles/chromeTokens.css'
import { initializeAnalytics } from './analytics/index.js'
import { createMathBoardServices } from './core/createMathBoardServices.js'
import { MATHBOARD_SERVICES } from './core/serviceKeys.js'

import { library } from '@fortawesome/fontawesome-svg-core'
import { faMousePointer } from '@fortawesome/free-solid-svg-icons'
import { faPencilAlt } from '@fortawesome/free-solid-svg-icons'
import { faUndo } from '@fortawesome/free-solid-svg-icons'
import { faRedo } from '@fortawesome/free-solid-svg-icons'
import { faFont } from '@fortawesome/free-solid-svg-icons'
import { faSearch } from '@fortawesome/free-solid-svg-icons'
import { faSquareRootAlt } from '@fortawesome/free-solid-svg-icons'
import { faShapes } from '@fortawesome/free-solid-svg-icons'
import { faArrowRight } from '@fortawesome/free-solid-svg-icons'
import { faInfoCircle } from '@fortawesome/free-solid-svg-icons'
import { faHeart } from '@fortawesome/free-solid-svg-icons'
import { faCodeBranch } from '@fortawesome/free-solid-svg-icons'
import { faMoon } from '@fortawesome/free-solid-svg-icons'
import { faSun } from '@fortawesome/free-solid-svg-icons'
import { faChalkboard } from '@fortawesome/free-solid-svg-icons'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { faBoxArchive } from '@fortawesome/free-solid-svg-icons'
import { faXmark } from '@fortawesome/free-solid-svg-icons'
import { faExpand } from '@fortawesome/free-solid-svg-icons'
import { faCompress } from '@fortawesome/free-solid-svg-icons'
import { faCopy } from '@fortawesome/free-solid-svg-icons'
import { faTrash } from '@fortawesome/free-solid-svg-icons'
import { faEllipsis } from '@fortawesome/free-solid-svg-icons'
import { faDownload } from '@fortawesome/free-solid-svg-icons'
import { faFileArrowUp } from '@fortawesome/free-solid-svg-icons'
import { faPenToSquare } from '@fortawesome/free-solid-svg-icons'
import { faObjectGroup } from '@fortawesome/free-solid-svg-icons'
import { faObjectUngroup } from '@fortawesome/free-solid-svg-icons'
import { faBorderAll } from '@fortawesome/free-solid-svg-icons'
import { faArrowsToDot } from '@fortawesome/free-solid-svg-icons'
import { faMagnet } from '@fortawesome/free-solid-svg-icons'
import { faCircleNotch } from '@fortawesome/free-solid-svg-icons'
import { faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons'
import { faHandPaper } from '@fortawesome/free-regular-svg-icons'
import { faSquare } from '@fortawesome/free-regular-svg-icons'
import { faCircle } from '@fortawesome/free-regular-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { faGithub } from '@fortawesome/free-brands-svg-icons'

library.add(faMousePointer)
library.add(faFont)
library.add(faSearch)
library.add(faSquareRootAlt)
library.add(faShapes)
library.add(faArrowRight)
library.add(faInfoCircle)
library.add(faHeart)
library.add(faHandPaper)
library.add(faSquare)
library.add(faCircle)
library.add(faPencilAlt)
library.add(faUndo)
library.add(faRedo)
library.add(faCodeBranch)
library.add(faMoon)
library.add(faSun)
library.add(faChalkboard)
library.add(faChevronDown)
library.add(faPlus)
library.add(faBoxArchive)
library.add(faXmark)
library.add(faExpand)
library.add(faCompress)
library.add(faCopy)
library.add(faTrash)
library.add(faEllipsis)
library.add(faDownload)
library.add(faFileArrowUp)
library.add(faPenToSquare)
library.add(faObjectGroup)
library.add(faObjectUngroup)
library.add(faBorderAll)
library.add(faArrowsToDot)
library.add(faMagnet)
library.add(faCircleNotch)
library.add(faWandMagicSparkles)
library.add(faGithub)

/**
 * Mount the production Vue app. Shared by the production entry and the E2E entry.
 * Must stay free of Playwright / E2E awareness.
 *
 * @param {{ services?: ReturnType<typeof createMathBoardServices> }} [options]
 */
export function mountMathBoard(options = {}) {
  // Never expose a share decryption key to the third-party pageview script.
  // Shared links initialize analytics only after their URL fragment is removed.
  const incomingShare = new URLSearchParams(window.location.hash.slice(1)).has('b')
  if (!incomingShare) initializeAnalytics()

  const services = options.services ?? createMathBoardServices()

  const app = createApp(App)
  app.provide(MATHBOARD_SERVICES, services)
  app.component('font-awesome-icon', FontAwesomeIcon)
  return app.mount('#app')
}
