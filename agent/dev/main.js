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

import { watch } from 'vue'
import '@fontsource/satisfy/400.css'
import { createVisualCaptureAdapter } from './capture/visual-capture.js'
import { mountMathBoard } from '../../src/app-bootstrap.js'
import { installLocalAgentBrowserBridge } from './local-agent-browser-bridge.js'

const root = mountMathBoard()
const capture=createVisualCaptureAdapter(()=>root.drawBoardRef)
const stopWatching=watch(()=>root.drawBoardRef,()=>capture.attach(),{immediate:true,flush:'sync'})
const uninstall=installLocalAgentBrowserBridge(()=>root.drawBoardRef,capture)

if (import.meta.hot) {
  import.meta.hot.dispose(()=>{uninstall();stopWatching();capture.dispose()})
}
