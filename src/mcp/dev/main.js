/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  AppBridge,
  PostMessageTransport,
  getToolUiResourceUri,
  isToolVisibilityAppOnly,
} from '@modelcontextprotocol/ext-apps/app-bridge'
import './host.css'

const VIEWER_ORIGIN = 'http://127.0.0.1:8788'
const RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app'
const AVAILABLE_DISPLAY_MODES = document.fullscreenEnabled ? ['inline', 'fullscreen'] : ['inline']
const host = document.querySelector('#mcp-dev-host')
host.innerHTML = `
  <main class="host-page">
    <header class="host-heading">
      <div>
        <h1>MathBoard Remote MCP</h1>
        <p>Local integration environment using the official MCP client, stateless Worker endpoint, local R2, and MCP Apps sandbox.</p>
      </div>
      <span id="connection-state" class="host-connection" role="status">Connecting…</span>
    </header>

    <section class="host-panel" aria-labelledby="authoring-title">
      <div class="host-panel__heading">
        <div>
          <h2 id="authoring-title">Create and inspect a board</h2>
          <p>These controls call the local MCP endpoint with the official SDK.</p>
        </div>
        <button id="create-board" class="host-primary" type="button" disabled>Create quadratic board</button>
      </div>
      <div class="host-controls">
        <button id="modify-board" type="button" disabled>Change equation through MCP</button>
        <label>Theme
          <select id="theme-choice" disabled>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label>Display mode
          <select id="display-choice" disabled>
            <option value="inline">Compact inline</option>
            <option value="fullscreen">Fullscreen</option>
          </select>
        </label>
        <label>Viewer response (local test only)
          <select id="viewer-response-choice">
            <option value="real">Real MCP response</option>
            <option value="cancel-initial-result">Cancel initial board result (local test only)</option>
            <option value="failed-refresh">Simulate failed refresh</option>
            <option value="invalid-plot">Simulate invalid plot on refresh</option>
            <option value="unknown-publish-result">Lose publication response (local test only)</option>
            <option value="delay-publish-result">Delay publication response (local test only)</option>
          </select>
        </label>
        <button id="release-publication-result" type="button" hidden>Release delayed publication result</button>
        <label class="host-check"><input id="block-navigation" type="checkbox" /> Block external navigation</label>
      </div>
      <p id="host-status" class="host-status" role="status" aria-live="polite">Connecting to the local MCP server.</p>
    </section>

    <section id="viewer-shell" class="host-viewer" aria-label="Embedded MathBoard viewer" hidden>
      <iframe id="mcp-proxy" title="MathBoard MCP sandbox" sandbox="allow-scripts allow-same-origin" allow="fullscreen"></iframe>
    </section>
  </main>
`

const state = document.querySelector('#connection-state')
const status = document.querySelector('#host-status')
const createButton = document.querySelector('#create-board')
const modifyButton = document.querySelector('#modify-board')
const themeChoice = document.querySelector('#theme-choice')
const displayChoice = document.querySelector('#display-choice')
const viewerResponseChoice = document.querySelector('#viewer-response-choice')
let proxyFrame = document.querySelector('#mcp-proxy')
const viewerShell = document.querySelector('#viewer-shell')
const releasePublicationButton = document.querySelector('#release-publication-result')

const client = new Client(
  { name: 'MathBoard local MCP Apps host', version: '1.0.0' },
  {
    capabilities: {
      extensions: {
        'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] },
      },
    },
  },
)

const transport = new StreamableHTTPClientTransport(new URL('/mcp', window.location.origin))
let serverTools = new Set()
let appTools = new Set()
let currentBoardRef = null
let currentFormulaId = null
let bridge = null
let opening = false
let requestInFlight = false
let releaseDelayedPublicationResult = null

// Local-only diagnostic checkpoints. Never pass tool arguments, results or errors.
function traceLifecycle(stage) {
  console.info(`MathBoard local MCP lifecycle: ${stage}`)
}

function showStatus(message, failed = false) {
  status.textContent = message
  status.classList.toggle('host-status--error', failed)
}

function syncDisplayMode() {
  const mode = document.fullscreenElement && viewerShell.contains(document.fullscreenElement) ? 'fullscreen' : 'inline'
  displayChoice.value = mode
  bridge?.setHostContext({ displayMode: mode })
  return mode
}

async function applyDisplayMode(mode) {
  if (mode === 'fullscreen') {
    if (!AVAILABLE_DISPLAY_MODES.includes(mode) || viewerShell.hidden) return syncDisplayMode()
    if (!document.fullscreenElement) await viewerShell.requestFullscreen()
  } else if (document.fullscreenElement && viewerShell.contains(document.fullscreenElement)) {
    await document.exitFullscreen()
  }
  return syncDisplayMode()
}

document.addEventListener('fullscreenchange', syncDisplayMode)

function toolData(result) {
  if (result?.isError) throw new Error('tool_failed')
  if (!result?.structuredContent) throw new Error('invalid_tool_result')
  return result.structuredContent
}

async function callModelTool(name, args) {
  if (!serverTools.has(name)) throw new Error('tool_unavailable')
  return client.callTool({ name, arguments: args })
}

function validateLocalShareLink(value) {
  const url = new URL(value)
  if (url.origin !== window.location.origin || url.pathname !== '/' || url.search
    || !/^#b=[A-Za-z0-9_-]{22},[A-Za-z0-9_-]{43}$/.test(url.hash)) {
    throw new Error('invalid_share_link')
  }
  return url
}

async function closeSandbox() {
  const previousBridge = bridge
  bridge = null
  if (!previousBridge) return
  traceLifecycle('teardown-start')
  try {
    await previousBridge.teardownResource({})
    traceLifecycle('teardown-done')
  } catch (error) {
    traceLifecycle('teardown-failed')
    throw error
  } finally {
    traceLifecycle('close-start')
    try {
      await previousBridge.close()
      traceLifecycle('close-done')
    } catch (error) {
      traceLifecycle('close-failed')
      throw error
    }
  }
}

async function startSandbox(showResult, ref) {
  traceLifecycle('resource-discovery-start')
  const tools = await client.listTools()
  const showTool = tools.tools.find(tool => tool.name === 'mathboard_show_board')
  const resourceUri = showTool && getToolUiResourceUri(showTool)
  if (!resourceUri) throw new Error('viewer_resource_missing')

  const resources = await client.listResources()
  if (!resources.resources.some(resource => resource.uri === resourceUri)) {
    throw new Error('viewer_resource_missing')
  }
  traceLifecycle('resource-read-start')
  const resource = await client.readResource({ uri: resourceUri })
  const content = resource.contents?.find(item => item.mimeType === RESOURCE_MIME_TYPE && typeof item.text === 'string')
  const resourceCsp = content?._meta?.ui?.csp
  if (!content || JSON.stringify(resourceCsp?.resourceDomains) !== JSON.stringify([VIEWER_ORIGIN])) {
    throw new Error('viewer_resource_invalid')
  }

  traceLifecycle('resource-validated')
  appTools = new Set(tools.tools.filter(isToolVisibilityAppOnly).map(tool => tool.name))
  const nextBridge = new AppBridge(null, { name: 'MathBoard local host', version: '1.0.0' }, {
    openLinks: {}, serverTools: {},
  }, {
    hostContext: {
      theme: themeChoice.value,
      displayMode: displayChoice.value,
      availableDisplayModes: AVAILABLE_DISPLAY_MODES,
      containerDimensions: { maxWidth: 1120, maxHeight: 760 },
      platform: 'web',
      userAgent: 'MathBoard local MCP Apps host',
    },
  })
  bridge = nextBridge
  nextBridge.onrequestdisplaymode = async ({ mode }) => {
    const actualMode = AVAILABLE_DISPLAY_MODES.includes(mode) ? mode : displayChoice.value
    try {
      return { mode: await applyDisplayMode(actualMode) }
    } catch {
      showStatus('The browser could not change the viewer display mode.', true)
      return { mode: syncDisplayMode() }
    }
  }

  nextBridge.oncalltool = async params => {
    if (!appTools.has(params.name)) {
      return { isError: true, content: [{ type: 'text', text: 'This server tool is not available to the viewer.' }] }
    }
    const result = await client.callTool({ name: params.name, arguments: params.arguments || {} })
    if (params.name === 'mathboard_publish_share' && !result.isError) {
      if (viewerResponseChoice.value === 'unknown-publish-result') {
        const shareUrl = result.structuredContent?.shareUrl
        const hash = typeof shareUrl === 'string' ? new URL(shareUrl).hash : ''
        const [, id, key] = /^#b=([A-Za-z0-9_-]{22}),([A-Za-z0-9_-]{43})$/.exec(hash) || []
        if (id && key) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'The publication response was lost. Read back before retrying.' }],
            structuredContent: {
              error: {
                code: 'unknown_execution_outcome',
                recovery: {
                  sourceBoardId: params.arguments.ref.id,
                  expectedVersion: params.arguments.expectedVersion,
                  publication: { id, key },
                },
              },
            },
          }
        }
      }
      if (viewerResponseChoice.value === 'delay-publish-result') {
        showStatus('Holding a committed publication response for the local viewer race check.')
        releasePublicationButton.hidden = false
        return new Promise(resolve => {
          releaseDelayedPublicationResult = () => resolve(result)
        })
      }
    }
    if (params.name !== 'mathboard_get_document') return result
    if (viewerResponseChoice.value === 'failed-refresh') {
      return { isError: true, structuredContent: { error: { code: 'storage_failure' } } }
    }
    if (viewerResponseChoice.value === 'invalid-plot' && result.structuredContent?.document) {
      const document = result.structuredContent.document
      return {
        ...result,
        structuredContent: {
          ...result.structuredContent,
          document: {
            ...document,
            objects: document.objects.map(object => object.type === 'plot'
              ? { ...object, latex: 'x+' }
              : object),
          },
        },
      }
    }
    return result
  }
  nextBridge.onreadresource = async params => {
    if (params.uri !== resourceUri) {
      return { contents: [] }
    }
    return client.readResource({ uri: params.uri })
  }
  nextBridge.onopenlink = async ({ url }) => {
    let shareUrl
    try { shareUrl = validateLocalShareLink(url) }
    catch { return { isError: true } }
    if (document.querySelector('#block-navigation').checked || opening) return { isError: true }
    opening = true
    window.location.assign(shareUrl.href)
    return {}
  }
  nextBridge.onsandboxready = async () => {
    if (bridge !== nextBridge) return
    traceLifecycle('sandbox-ready-received')
    try {
      await nextBridge.sendSandboxResourceReady({
        html: content.text,
        sandbox: 'allow-scripts allow-same-origin',
        csp: resourceCsp,
      })
      traceLifecycle('resource-sent')
    } catch (error) {
      traceLifecycle('resource-send-failed')
      throw error
    }
  }
  nextBridge.oninitialized = async () => {
    if (bridge !== nextBridge) return
    traceLifecycle('initialized-received')
    try {
      await nextBridge.sendToolInput({ arguments: { ref } })
      traceLifecycle('tool-input-sent')
      if (bridge !== nextBridge) return
      if (viewerResponseChoice.value === 'cancel-initial-result') {
        await nextBridge.sendToolCancelled({ reason: 'local test' })
        if (bridge === nextBridge) showStatus('The local host cancelled the initial viewer result.')
        traceLifecycle('tool-cancelled-sent')
        return
      }
      await nextBridge.sendToolResult(showResult)
      if (bridge === nextBridge) showStatus('The committed board is displayed in the sandboxed viewer.')
      traceLifecycle('tool-result-sent')
    } catch (error) {
      traceLifecycle('initial-delivery-failed')
      throw error
    }
  }

  // A new bridge owns a new browsing context. The previous bridge has already
  // completed teardown; queued messages from that frame cannot reach this one.
  const nextFrame = proxyFrame.cloneNode(false)
  nextFrame.removeAttribute('src')
  proxyFrame.replaceWith(nextFrame)
  proxyFrame = nextFrame

  // The proxy announces readiness from its module, before iframe load is
  // guaranteed to fire. Install the SDK transport before starting navigation.
  const proxyTransport = new PostMessageTransport(nextFrame.contentWindow, nextFrame.contentWindow)
  traceLifecycle('bridge-connect-start')
  await nextBridge.connect(proxyTransport)
  traceLifecycle('bridge-connected')
  viewerShell.hidden = false
  const cspQuery = encodeURIComponent(JSON.stringify(resourceCsp.resourceDomains))
  const loaded = new Promise((resolve, reject) => {
    nextFrame.addEventListener('load', resolve, { once: true })
    nextFrame.addEventListener('error', reject, { once: true })
  })
  traceLifecycle('proxy-navigation-start')
  nextFrame.src = `${VIEWER_ORIGIN}/mcp/proxy.html?domains=${cspQuery}`
  await loaded
  traceLifecycle('proxy-loaded')
}

async function createQuadraticBoard() {
  if (requestInFlight) return
  requestInFlight = true
  createButton.disabled = true
  modifyButton.disabled = true
  viewerShell.hidden = true
  showStatus('Creating an encrypted board and semantic content with MCP…')
  traceLifecycle('workflow-start')
  try {
    await closeSandbox()
    traceLifecycle('board-create-start')
    const created = toolData(await callModelTool('mathboard_boards_create', { title: 'Quadratic equations' }))
    currentBoardRef = created.ref
    traceLifecycle('board-created')
    const specs = [
      { type: 'rect', left: 98, top: 58, width: 356, height: 442, fill: 'transparent', stroke: '#cdd7e1', strokeWidth: 1 },
      { type: 'text', text: 'Quadratic equations', left: 110, top: 70, fontSize: 32, width: 350 },
      { type: 'formula', latex: 'x^2-4=0', left: 114, top: 118, fill: '#c62828', mathboardInkMode: 'fixed' },
      { type: 'text', text: 'Roots lie where the curve crosses the x-axis.', left: 114, top: 168, fontSize: 22, width: 320 },
      { type: 'formula', latex: '(x-2)(x+2)=0', left: 114, top: 232 },
      { type: 'formula', latex: 'x=\\pm2', left: 114, top: 278 },
      {
        type: 'plot', syntax: 'latex-v1', latex: 'x^2-4',
        mathWindow: { xMin: -3, xMax: 3, yMin: -5, yMax: 6 },
        frame: { width: 256, height: 172 }, axes: true, grid: true,
        axisNumbers: true, border: true, color: 'auto', left: 148, top: 328,
      },
    ]
    traceLifecycle('board-mutation-start')
    const committed = toolData(await callModelTool('mathboard_create_many', {
      ref: created.ref, expectedVersion: created.version, specs,
    }))
    currentFormulaId = committed.objects.find(object => object.type === 'formula')?.id
    traceLifecycle('board-committed')
    const shown = await callModelTool('mathboard_show_board', { ref: created.ref })
    if (shown.isError || !shown.structuredContent?.document || !shown.structuredContent?.version) {
      throw new Error('show_failed')
    }
    traceLifecycle('board-shown')
    // Only the initialization callback owns the final viewer status.
    showStatus(`Quadratic board created at committed version ${committed.version}. Loading the viewer…`)
    await startSandbox(shown, created.ref)
    themeChoice.disabled = false
    displayChoice.disabled = false
    modifyButton.disabled = !currentFormulaId
  } catch {
    traceLifecycle('workflow-failed')
    showStatus('The local MCP workflow failed. Check that the local Worker and viewer proxy are running.', true)
    viewerShell.hidden = true
  } finally {
    requestInFlight = false
    createButton.disabled = false
  }
}

async function modifyEquation() {
  if (!currentBoardRef || !currentFormulaId || requestInFlight) return
  requestInFlight = true
  modifyButton.disabled = true
  showStatus('Committing x² = 4 through the semantic update tool…')
  try {
    const observed = toolData(await callModelTool('mathboard_observe', { ref: currentBoardRef }))
    const updated = toolData(await callModelTool('mathboard_update', {
      ref: currentBoardRef,
      expectedVersion: observed.version,
      objectId: currentFormulaId,
      patch: { latex: 'x^2=4' },
    }))
    showStatus(`Remote version ${updated.version} is committed. The viewer stays on its displayed version until Refresh.`)
  } catch {
    showStatus('The remote equation could not be changed.', true)
  } finally {
    requestInFlight = false
    modifyButton.disabled = false
  }
}

async function connect() {
  try {
    await client.connect(transport)
    const [tools, resources] = await Promise.all([client.listTools(), client.listResources()])
    serverTools = new Set(tools.tools.map(tool => tool.name))
    const showTool = tools.tools.find(tool => tool.name === 'mathboard_show_board')
    if (!showTool || !getToolUiResourceUri(showTool) || resources.resources.length === 0) {
      throw new Error('mcp_ui_not_discovered')
    }
    state.textContent = 'Connected to local MCP'
    state.classList.add('host-connection--ready')
    createButton.disabled = false
    showStatus(`${tools.tools.length} tools and ${resources.resources.length} UI resource discovered.`)
  } catch {
    state.textContent = 'Not connected'
    state.classList.add('host-connection--error')
    showStatus('The local MCP server is unavailable. Restart npm run mcp:dev and reload this page.', true)
  }
}

createButton.addEventListener('click', createQuadraticBoard)
modifyButton.addEventListener('click', modifyEquation)
themeChoice.addEventListener('change', () => bridge?.setHostContext({ theme: themeChoice.value }))
displayChoice.addEventListener('change', () => {
  applyDisplayMode(displayChoice.value).catch(() => {
    showStatus('The browser could not change the viewer display mode.', true)
    syncDisplayMode()
  })
})
releasePublicationButton.addEventListener('click', () => {
  const release = releaseDelayedPublicationResult
  if (!release) return
  releaseDelayedPublicationResult = null
  releasePublicationButton.hidden = true
  viewerResponseChoice.value = 'real'
  release()
})
connect()
