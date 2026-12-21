<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
  <main class="viewer" :class="[`viewer--${displayMode}`, `viewer--${themeName}`]" :data-theme="chromeTheme" :style="containerStyle">
    <section ref="viewport" class="viewer__viewport" aria-label="Board preview"
      @pointerdown="startPan" @pointermove="movePan" @pointerup="endPan"
      @pointercancel="endPan" @lostpointercapture="endPan">
      <canvas ref="boardCanvas" role="img" :aria-label="`${title || 'MathBoard'} rendered board`"></canvas>
      <p id="board-description" class="viewer__sr-only" role="note">{{ accessibleSummary }}</p>
      <div v-if="hasBoard && document && document.objects.length === 0" class="viewer__empty">
        <strong>This board is empty.</strong>
        <span>Ask the authoring agent to add a formula or explanation.</span>
      </div>
      <div v-if="loading && !hasBoard" class="viewer__loading" role="status">Loading board…</div>
    </section>

    <header ref="header" class="viewer__header">
      <div v-if="status || (canCopyPublishedLink() && publication.manualCopy)" class="viewer__identity">
        <p v-if="status" class="viewer__status" :class="{ 'viewer__status--error': statusIsError }"
          :role="statusIsError ? 'alert' : 'status'" aria-live="polite">
          {{ status }}
        </p>
        <input v-if="canCopyPublishedLink() && publication.manualCopy" ref="copyLink"
          class="viewer__copy-link" aria-label="Editable copy link" :value="publication.url"
          readonly @focus="$event.target.select()">
      </div>
      <div class="viewer__actions" role="group" aria-label="Board actions">
        <button type="button" class="viewer__refresh" aria-label="Refresh" title="Refresh"
          :disabled="!boardRef || loading" @click="refresh">
          <font-awesome-icon aria-hidden="true" :icon="['fas', 'arrows-rotate']" />
        </button>
        <button type="button" class="viewer__primary" :aria-label="primaryActionLabel" :title="primaryActionLabel"
          :disabled="!canPublishDisplayedVersion() || publishing
            || (publication.status === 'unknown' && !publication.recovery)"
          @click="openEditableCopy">
          <font-awesome-icon aria-hidden="true" :icon="['fas', 'arrow-up-right-from-square']" />
        </button>
        <button v-if="canCopyPublishedLink()" type="button" @click="copyPublishedLink">Copy link</button>
      </div>
    </header>

    <ZoomPanel
      ref="zoomPanel"
      :zoom-level="zoom"
      :board-theme="themeName"
      :show-history="false"
      :show-fit="true"
      :show-shortcuts="false"
      :is-fullscreen="displayMode === 'fullscreen'"
      :fullscreen-supported="fullscreenSupported"
      :disabled="!hasBoard"
      @zoom-out="zoomBy(1 / 1.2)"
      @reset-zoom="resetZoom"
      @zoom-in="zoomBy(1.2)"
      @fit="fitFromControl"
      @cycle-theme="cycleTheme"
      @toggle-fullscreen="toggleFullscreen"
    />

    <footer ref="footer" class="viewer__footer">
      <span v-if="hasBoard" class="viewer__pan-hint">Drag the board to pan · Zoom controls change the view only</span>
    </footer>
  </main>
</template>

<script>
import { markRaw } from 'vue'
import { ANALYTICS_EVENTS as E } from '../../analytics/events.js'
import { StaticCanvas } from 'fabric'
import { MATHBOARD_SERVICES } from '../../core/serviceKeys.js'
import { materializeBoardDocument } from '../../board/persistence/materializeBoardDocument.js'
import { disposeMaterializedObject } from '../../board/objects/materialize.js'
import { createBoardGridPattern } from '../../board/presentation/createBoardGridPattern.js'
import { syncObjectAutoInk } from '../../config/colors.js'
import { BOARD_THEMES, cycleBoardTheme, normalizeBoardTheme, uiThemeForBoardTheme } from '../../config/themes.js'
import ZoomPanel from '../../components/ZoomPanel.vue'
import { buildFormulaFromSemanticSpec } from '../../formulas/buildFormulaFromSemanticSpec.js'
import { createRenderTimings, markViewerEvent } from './renderTimings.js'
import { measureLayout } from './layoutContext.js'

const HOST_FALLBACK_DELAY_MS = 2000
const HOST_RESULT_TIMEOUT_MS = 20000
const RENDER_TIMEOUT_MS = 30000

async function loadPlotBuilder() {
  // Start independent imports together. The sandbox still needs a Blob worker.
  const [{ buildPlotObject }, worker] = await Promise.all([
    import('../../plots/buildPlotObject.js'),
    import.meta.env.MODE === 'mcp' ? import('../../plots/plot.worker.js?worker&inline') : null,
  ])
  return (spec, signal, onTiming) => buildPlotObject(spec, {
    signal,
    onTiming,
    ...(worker ? { createWorker: () => new worker.default() } : {}),
  })
}

function collectRenderTypes(nodes, types = new Set()) {
  for (const node of nodes) {
    types.add(node.type)
    if (node.type === 'group') collectRenderTypes(node.objects, types)
  }
  return types
}

export default {
  name: 'McpBoardViewer',
  components: { ZoomPanel },
  inject: { services: { from: MATHBOARD_SERVICES } },
  props: {
    host: { type: Object, required: true },
  },
  data() {
    return {
      canvas: null,
      objects: markRaw([]),
      document: null,
      boardRef: null,
      displayedVersion: '',
      displayedBoardId: '',
      displayedFrameValid: false,
      title: '',
      accessibleSummary: '',
      zoom: 1,
      translateX: 0,
      translateY: 0,
      themeName: 'light',
      themeMode: 'automatic',
      displayMode: 'inline',
      hostDisplayMode: 'inline',
      containerDimensions: null,
      nativeFullscreen: false,
      viewerRequestedHostFullscreen: false,
      pendingHostDisplayMode: '',
      fullscreenGeneration: 0,
      fullscreenSupported: false,
      loading: false,
      publishing: false,
      status: '',
      statusIsError: false,
      publication: { status: 'idle' },
      renderGeneration: 0,
      renderAbortController: null,
      loadingDeadlineTimer: null,
      loadingPhase: '',
      ignoreLateToolResult: false,
      capabilityGeneration: 0,
      resizeObserver: null,
      activePointers: new Map(),
      destroyed: false,
    }
  },
  computed: {
    containerStyle() {
      if (this.displayMode !== 'inline') return {}
      const { height, maxHeight } = this.containerDimensions || {}
      if (Number.isFinite(height) && height > 0) return { minHeight: `${height}px` }
      if (Number.isFinite(maxHeight) && maxHeight > 0) {
        return { minHeight: `min(${maxHeight}px, max(400px, 100vh))` }
      }
      return { minHeight: 'max(400px, 100vh)' }
    },
    hasBoard() {
      return this.displayedVersion !== ''
    },
    primaryActionLabel() {
      if (this.publication.status === 'unknown') {
        return this.publication.recovery ? 'Check publication' : 'Publication status unavailable'
      }
      return this.publishedLinkFor(this.displayedVersion)
        ? 'Open editable copy'
        : 'Open in MathBoard'
    },
    chromeTheme() {
      return uiThemeForBoardTheme(this.themeName)
    },
  },
  mounted() {
    this.canvas = markRaw(new StaticCanvas(this.$refs.boardCanvas, {
      selection: false,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
      backgroundColor: createBoardGridPattern(BOARD_THEMES.light),
    }))
    this.resizeObserver = new ResizeObserver(() => this.resizeCanvas())
    this.resizeObserver.observe(this.$refs.viewport)
    this.nativeFullscreen = document.fullscreenElement === this.$el
    document.addEventListener('fullscreenchange', this.onFullscreenChange)
    this.resizeCanvas()
    this.host.events.addEventListener('toolinput', this.onToolInput)
    this.host.events.addEventListener('toolresult', this.onToolResult)
    this.host.events.addEventListener('toolcancelled', this.onToolCancelled)
    this.host.events.addEventListener('hostcontextchanged', this.onHostContextChanged)
    this.host.events.addEventListener('ready', this.onHostReady)
  },
  beforeUnmount() {
    return this.dispose()
  },
  methods: {
    async dispose() {
      if (this.destroyed) return
      this.destroyed = true
      this.host.layout?.dispose()
      this.host.analytics?.dispose()
      this.invalidateRender()
      this.fullscreenGeneration += 1
      this.pendingHostDisplayMode = ''
      this.activePointers.clear()
      this.resizeObserver?.disconnect()
      if (typeof document !== 'undefined') document.removeEventListener('fullscreenchange', this.onFullscreenChange)
      this.host.events.removeEventListener('toolinput', this.onToolInput)
      this.host.events.removeEventListener('toolresult', this.onToolResult)
      this.host.events.removeEventListener('toolcancelled', this.onToolCancelled)
      this.host.events.removeEventListener('hostcontextchanged', this.onHostContextChanged)
      this.host.events.removeEventListener('ready', this.onHostReady)
      const canvas = this.canvas
      this.canvas = null
      this.displayedFrameValid = false
      this.objects = markRaw([])
      // A hidden iframe may never service a queued animation frame.
      canvas?.cancelRequestedRender()
      await canvas?.dispose()
    },
    clearLoadingDeadline() {
      clearTimeout(this.loadingDeadlineTimer)
      this.loadingDeadlineTimer = null
      this.loadingPhase = ''
    },
    setLoadingPhase(phase, message) {
      this.loadingPhase = phase
      this.setStatus(message)
    },
    watchLoading(generation, kind, timeoutMs, onTimeout) {
      this.clearLoadingDeadline()
      this.loadingPhase = kind
      this.loadingDeadlineTimer = setTimeout(() => {
        if (this.destroyed || generation !== this.renderGeneration || !this.loading) return
        const phase = this.loadingPhase
        onTimeout?.()
        this.invalidateRender()
        this.loading = false
        const message = kind === 'fallback'
          ? 'The automatic board recovery did not respond in time.'
          : kind === 'refresh'
            ? 'The board refresh did not respond in time.'
            : `Board rendering timed out (${phase}).`
        this.setStatus(`${message} ${this.hasBoard ? this.retainedFrameMessage() + ' ' : ''}Refresh to try again.`, true)
      }, timeoutMs)
    },
    invalidateRender() {
      this.clearLoadingDeadline()
      this.renderAbortController?.abort()
      this.renderAbortController = null
      return ++this.renderGeneration
    },
    publicationIsCurrent(generation) {
      return !this.destroyed && generation === this.capabilityGeneration
    },
    canPublishDisplayedVersion() {
      return !this.destroyed && !this.loading && this.displayedFrameValid && Boolean(this.boardRef)
        && Boolean(this.displayedVersion) && this.displayedBoardId === this.boardRef.id
    },
    onHostReady(event) {
      this.applyHostContext(event.detail || {})
    },
    onHostContextChanged(event) {
      this.applyHostContext(event.detail || {})
    },
    applyHostContext(context) {
      if (Object.hasOwn(context, 'containerDimensions')) this.containerDimensions = context.containerDimensions
      if (this.themeMode === 'automatic' && (context.theme === 'dark' || context.theme === 'light')) {
        this.setTheme(context.theme)
      }
      if (Array.isArray(context.availableDisplayModes)) {
        this.fullscreenSupported = context.availableDisplayModes.includes('fullscreen')
      }
      if (['inline', 'fullscreen', 'pip'].includes(context.displayMode)) {
        if (context.displayMode !== this.hostDisplayMode) {
          if (context.displayMode !== this.pendingHostDisplayMode) {
            this.pendingHostDisplayMode = ''
            this.viewerRequestedHostFullscreen = false
            this.fullscreenGeneration += 1
          }
          this.hostDisplayMode = context.displayMode
        }
        this.displayMode = this.nativeFullscreen ? 'fullscreen' : this.hostDisplayMode
      }
    },
    async onFullscreenChange() {
      if (this.destroyed || typeof document === 'undefined') return
      const wasNativeFullscreen = this.nativeFullscreen
      this.nativeFullscreen = document.fullscreenElement === this.$el
      if (this.nativeFullscreen) {
        this.displayMode = 'fullscreen'
        return
      }
      const viewerFullscreenPending = this.pendingHostDisplayMode === 'fullscreen'
      const viewerFullscreenActive = this.viewerRequestedHostFullscreen && this.hostDisplayMode === 'fullscreen'
      if (wasNativeFullscreen && (viewerFullscreenPending || viewerFullscreenActive)
        && typeof this.host.requestDisplayMode === 'function') {
        const generation = ++this.fullscreenGeneration
        this.pendingHostDisplayMode = 'inline'
        this.viewerRequestedHostFullscreen = false
        this.displayMode = 'inline'
        try {
          const result = await this.host.requestDisplayMode('inline')
          if (this.destroyed || generation !== this.fullscreenGeneration) return
          this.pendingHostDisplayMode = ''
          if (['inline', 'fullscreen', 'pip'].includes(result?.mode)) this.hostDisplayMode = result.mode
        } catch {
          if (this.destroyed || generation !== this.fullscreenGeneration) return
          this.pendingHostDisplayMode = ''
        }
      }
      this.displayMode = this.nativeFullscreen ? 'fullscreen' : this.hostDisplayMode
    },
    async toggleFullscreen() {
      if (!this.fullscreenSupported || typeof this.host.requestDisplayMode !== 'function') return
      this.recordAnalytics(E.MCP_VIEWER_ACTION, { action: 'fullscreen' })
      const mode = this.displayMode === 'fullscreen' ? 'inline' : 'fullscreen'
      const generation = ++this.fullscreenGeneration
      this.pendingHostDisplayMode = mode
      try {
        if (mode === 'fullscreen' && document.fullscreenEnabled && this.$el?.requestFullscreen) {
          try {
            await this.$el.requestFullscreen()
          } catch {
            // The host may support its own fullscreen presentation without granting iframe fullscreen.
          }
        } else if (mode === 'inline' && document.fullscreenElement === this.$el) {
          try {
            await document.exitFullscreen()
          } catch {
            // Ask the host to leave fullscreen if the browser API cannot do it here.
          }
        }
        if (this.destroyed || generation !== this.fullscreenGeneration) return
        this.nativeFullscreen = document.fullscreenElement === this.$el
        this.viewerRequestedHostFullscreen = mode === 'fullscreen' && this.nativeFullscreen
        const result = await this.host.requestDisplayMode(mode)
        if (this.destroyed || generation !== this.fullscreenGeneration) return
        const hostMode = ['inline', 'fullscreen', 'pip'].includes(result?.mode) ? result.mode : null
        this.pendingHostDisplayMode = ''
        if (hostMode) {
          this.hostDisplayMode = hostMode
          this.viewerRequestedHostFullscreen = mode === 'fullscreen' && hostMode === 'fullscreen'
          this.displayMode = this.nativeFullscreen ? 'fullscreen' : hostMode
          if (hostMode !== mode) {
            this.setStatus(this.nativeFullscreen
              ? 'The browser is fullscreen, but the host did not change its display mode.'
              : 'The host did not switch to the requested display mode.', true)
          }
        } else {
          this.displayMode = this.nativeFullscreen ? 'fullscreen' : this.hostDisplayMode
        }
      } catch {
        if (this.destroyed || generation !== this.fullscreenGeneration) return
        this.pendingHostDisplayMode = ''
        this.viewerRequestedHostFullscreen = false
        this.displayMode = this.nativeFullscreen ? 'fullscreen' : this.hostDisplayMode
        this.setStatus('The browser or host could not change the viewer display mode. Try again.', true)
      }
    },
    onToolInput(event) {
      if (this.destroyed) return
      const ref = event.detail?.arguments?.ref
      if (!ref || typeof ref.id !== 'string' || typeof ref.key !== 'string') {
        this.setStatus('The host did not provide a valid working-board capability.', true)
        return
      }
      const changedBoard = this.boardRef && (this.boardRef.id !== ref.id || this.boardRef.key !== ref.key)
      if (changedBoard) {
        this.host.layout?.clear()
        this.capabilityGeneration += 1
        this.publishing = false
        this.displayedBoardId = ''
        this.publication = { status: 'idle' }
      }
      // A pending host notification cannot be correlated with a newer input.
      if (changedBoard || this.loadingPhase === 'host') this.ignoreLateToolResult = true
      const generation = this.invalidateRender()
      this.boardRef = { id: ref.id, key: ref.key }
      this.loading = true
      this.loadingPhase = 'host'
      this.loadingDeadlineTimer = setTimeout(() => {
        if (this.destroyed || generation !== this.renderGeneration || !this.loading) return
        // Once recovery begins, use only its capability-scoped read. Uncorrelated
        // late notifications must not replace the recovered document.
        this.ignoreLateToolResult = true
        this.loading = false
        markViewerEvent('fallback')
        void this.readLatestDocument('initial')
      }, HOST_FALLBACK_DELAY_MS)
      this.setStatus('Waiting for the host board result…')
    },
    async onToolResult(event) {
      if (this.destroyed || !this.boardRef || this.ignoreLateToolResult) return
      const result = event.detail
      if (result?.isError) {
        this.invalidateRender()
        this.loading = false
        this.setStatus('The board could not be loaded. Check access and refresh.', true)
        return
      }
      const value = result?.structuredContent
      if (!value?.document || typeof value.version !== 'string') {
        this.invalidateRender()
        this.loading = false
        this.setStatus('The board could not be loaded. Check access and refresh.', true)
        return
      }
      await this.renderDocument(value.document, value.version)
    },
    onToolCancelled() {
      if (this.destroyed || (this.ignoreLateToolResult && this.loadingPhase !== 'host')) return
      this.ignoreLateToolResult = true
      this.invalidateRender()
      this.loading = false
      this.setStatus(this.hasBoard
        ? `The host cancelled loading this board. ${this.retainedFrameMessage()}`
        : 'The host cancelled loading this board. No board is currently displayed.', true)
    },
    recordAnalytics(event, fields = {}) {
      try { this.host.analytics?.record(event, fields) } catch { /* Best effort only. */ }
    },
    fitFromControl() {
      if (!this.hasBoard) return
      this.recordAnalytics(E.MCP_VIEWER_ACTION, { action: 'fit' })
      this.fitToBoard()
    },
    setStatus(message, isError = false) {
      this.status = message
      this.statusIsError = isError
    },
    retainedFrameMessage() {
      return this.displayedFrameValid
        ? 'The last successfully rendered board is still displayed.'
        : 'Previous board data is retained, but a valid canvas frame is unavailable. Refresh to try again.'
    },
    async prepareRenderDependencies(document, signal) {
      signal.throwIfAborted()
      const types = collectRenderTypes(document.objects)
      // Warm only engines needed by the validated document. Materialization
      // remains sequential; no unbounded worker fanout.
      const [, builder] = await Promise.all([
        types.has('formula') ? this.services.formulaRenderer.prepare() : null,
        types.has('plot') ? loadPlotBuilder() : null,
      ])
      signal.throwIfAborted()
      return builder
    },
    async renderDocument(rawDocument, version, phase = 'initial') {
      if (this.destroyed) return
      const generation = this.invalidateRender()
      const controller = new AbortController()
      this.renderAbortController = controller
      const { signal } = controller
      this.loading = true
      let prepared
      let previousState
      let plotBuilder
      const timings = createRenderTimings()
      this.watchLoading(generation, 'render', RENDER_TIMEOUT_MS, () => {
        timings.publish()
        this.recordAnalytics(E.MCP_VIEWER_RENDER_FAILED, { phase })
        if (phase === 'refresh') this.recordAnalytics(E.MCP_VIEWER_REFRESHED, { outcome: 'failure' })
      })
      this.setLoadingPhase('validation', 'Preparing committed board…')
      try {
        prepared = await timings.time('materialize', () => materializeBoardDocument(rawDocument, {
          prepare: document => timings.time('dependencies', async () => {
            this.setLoadingPhase('dependencies', 'Loading rendering dependencies…')
            plotBuilder = await this.prepareRenderDependencies(document, signal)
            signal.throwIfAborted()
            this.setLoadingPhase('materialize', 'Preparing board objects…')
          }),
          beforeNode: () => signal.throwIfAborted(),
          buildPlot: spec => timings.time('plot', () => {
            this.setLoadingPhase('plot', 'Rendering graph…')
            return plotBuilder(spec, signal, (phase, duration) => timings.recordDuration(phase, duration))
          }),
          buildFormula: spec => timings.time('formula', () => {
            this.setLoadingPhase('formula', 'Rendering formula…')
            return buildFormulaFromSemanticSpec(spec, {
              render: input => this.services.formulaRenderer.render(input),
              defaultInk: BOARD_THEMES[this.themeName].defaultInk,
            })
          }),
        }))
        if (generation !== this.renderGeneration || this.destroyed) {
          this.disposeObjects(prepared.objects)
          return
        }
        this.setLoadingPhase('preflight', 'Checking board rendering…')
        await timings.time('preflight', () => this.preflightRender(prepared.objects))
        // Fit the committed frame without reserving space for the transient loading message.
        if (generation === this.renderGeneration && !this.destroyed) this.setStatus('')
        await this.$nextTick()
        if (generation !== this.renderGeneration || this.destroyed) {
          this.disposeObjects(prepared.objects)
          return
        }

        const { document } = prepared
        const title = document.title || 'Untitled board'
        const accessibleSummary = document.objects.map(node => {
          if (node.type === 'text') return node.text
          if (node.type === 'formula') return `Formula: ${node.latex}`
          if (node.type === 'plot') return `Plot: y = ${node.latex}`
          if (node.type === 'rect') return 'Rectangle'
          return node.type
        }).join('. ')
        const boardId = this.boardRef?.id || ''
        const preserveViewport = phase === 'refresh' && this.displayedBoardId === boardId
          && Boolean(this.displayedVersion)
        const commitDone = timings.start('commit')
        previousState = {
          objects: this.objects,
          zoom: this.zoom,
          translateX: this.translateX,
          translateY: this.translateY,
          viewportTransform: this.canvas.viewportTransform.slice(),
          backgroundColor: this.canvas.backgroundColor,
        }
        this.canvas.remove(...previousState.objects)
        this.canvas.add(...prepared.objects)
        if (!preserveViewport) this.fitToBoard(prepared.objects)
        this.applyThemeToObjects(this.canvas, prepared.objects)
        this.canvas.renderAll()

        this.objects = markRaw(prepared.objects)
        this.document = document
        this.title = title
        this.accessibleSummary = accessibleSummary
        this.displayedVersion = version
        this.displayedBoardId = boardId
        this.displayedFrameValid = true
        if (this.publication.status === 'ready' && this.publication.version !== version) {
          this.publication = { status: 'idle' }
        }
        this.disposeObjects(previousState.objects)
        this.loading = false
        this.setStatus(prepared.objects.length ? '' : 'This board has no objects yet.')
        this.reportLayout(generation, boardId, version)
        commitDone()
        this.recordAnalytics(E.MCP_VIEWER_OPENED)
        if (phase === 'refresh') this.recordAnalytics(E.MCP_VIEWER_REFRESHED, { outcome: 'success' })
      } catch (error) {
        if (generation !== this.renderGeneration || this.destroyed) {
          if (prepared && !previousState) this.disposeObjects(prepared.objects)
          return
        }
        let rollbackFailed = false
        if (previousState) {
          this.zoom = previousState.zoom
          this.translateX = previousState.translateX
          this.translateY = previousState.translateY
          try {
            this.canvas.remove(...prepared.objects)
            this.canvas.add(...previousState.objects)
            this.canvas.backgroundColor = previousState.backgroundColor
            this.canvas.setViewportTransform(previousState.viewportTransform)
            this.canvas.renderAll()
          } catch {
            rollbackFailed = true
          }
          if (rollbackFailed) {
            this.displayedFrameValid = false
            this.host.layout?.clear()
          }
          this.disposeObjects(prepared.objects)
        } else if (prepared) {
          this.disposeObjects(prepared.objects)
        }
        this.loading = false
        this.recordAnalytics(E.MCP_VIEWER_RENDER_FAILED, { phase })
        if (phase === 'refresh') this.recordAnalytics(E.MCP_VIEWER_REFRESHED, { outcome: 'failure' })
        const rawCode = error?.cause?.code || error?.cause?.stage || error?.cause?.name || error?.code
        const code = typeof rawCode === 'string' ? rawCode.toLowerCase().replace(/[^a-z0-9_]/g, '_') : ''
        const category = /^[a-z][a-z0-9_]{0,48}$/.test(code) ? ` (${code})` : ''
        this.setStatus(this.hasBoard
          ? rollbackFailed
            ? `Refresh failed. The previous board data is retained, but its canvas could not be redrawn. Try refreshing again.${category}`
            : `Refresh failed. ${this.retainedFrameMessage()}${category}`
          : `This board could not be rendered. Check its formulas and plots, then refresh.${category}`, true)
      } finally {
        if (generation === this.renderGeneration && !this.destroyed) {
          this.clearLoadingDeadline()
          timings.publish()
        }
        if (this.renderAbortController === controller) this.renderAbortController = null
      }
    },
    disposeObjects(objects) {
      objects.forEach(object => disposeMaterializedObject(object))
    },
    reportLayout(generation, boardId, version) {
      if (!this.host.layout) return
      try {
        const report = measureLayout(version, this.objects)
        if (!report) {
          this.host.layout.clear()
          return
        }
        this.host.layout.publish(report, () => !this.destroyed && !this.loading
          && this.displayedFrameValid && this.renderGeneration === generation
          && this.displayedBoardId === boardId && this.boardRef?.id === boardId
          && this.displayedVersion === version)
      } catch {
        // Layout context is optional and must never affect the displayed frame.
        this.host.layout.clear()
      }
    },
    async preflightRender(objects) {
      const stagingCanvas = new StaticCanvas(document.createElement('canvas'), {
        width: this.canvas.getWidth(),
        height: this.canvas.getHeight(),
        selection: false,
        renderOnAddRemove: false,
        enableRetinaScaling: true,
        backgroundColor: createBoardGridPattern(BOARD_THEMES[this.themeName]),
      })
      try {
        stagingCanvas.add(...objects)
        this.applyThemeToObjects(stagingCanvas, objects)
        stagingCanvas.renderAll()
      } finally {
        try {
          stagingCanvas.remove(...objects)
        } finally {
          stagingCanvas.cancelRequestedRender()
          await stagingCanvas.dispose()
        }
      }
    },
    resizeCanvas() {
      if (!this.canvas || !this.$refs.viewport) return
      const bounds = this.$refs.viewport.getBoundingClientRect()
      const width = Math.max(1, Math.floor(bounds.width))
      const height = Math.max(1, Math.floor(bounds.height))
      if (width === this.canvas.getWidth() && height === this.canvas.getHeight()) return
      this.canvas.setDimensions({ width, height })
      this.canvas.renderAll()
      if (this.hasBoard) this.fitToBoard()
    },
    objectBounds(objects = this.objects) {
      const bounds = objects.map(object => object.getBoundingRect())
      if (!bounds.length) return null
      const left = Math.min(...bounds.map(box => box.left))
      const top = Math.min(...bounds.map(box => box.top))
      const right = Math.max(...bounds.map(box => box.left + box.width))
      const bottom = Math.max(...bounds.map(box => box.top + box.height))
      return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }
    },
    applyTransform() {
      if (!this.canvas) return
      this.canvas.setViewportTransform([this.zoom, 0, 0, this.zoom, this.translateX || 0, this.translateY || 0])
      this.canvas.requestRenderAll()
    },
    fitToBoard(objects = this.objects) {
      if (!this.canvas) return
      const bounds = this.objectBounds(objects)
      const width = this.canvas.getWidth()
      const height = this.canvas.getHeight()
      const viewport = this.$refs.viewport?.getBoundingClientRect()
      const scaleY = viewport?.height ? height / viewport.height : 1
      const measureOverlay = element => {
        if (!viewport || !element?.getBoundingClientRect) return null
        const rect = element.getBoundingClientRect()
        const left = Math.max(viewport.left, rect.left)
        const top = Math.max(viewport.top, rect.top)
        const right = Math.min(viewport.right, rect.right)
        const bottom = Math.min(viewport.bottom, rect.bottom)
        return rect.width > 0 && rect.height > 0 && right > left && bottom > top
          ? { left, top, right, bottom }
          : null
      }
      const header = measureOverlay(this.$refs.header)
      const zoomPanel = measureOverlay(this.$refs.zoomPanel?.$el)
      const footer = measureOverlay(this.$refs.footer)
      const safeTop = header ? Math.min(height, Math.max(0, (header.bottom - viewport.top) * scaleY)) : 0
      const bottomOverlayTop = Math.min(
        zoomPanel ? (zoomPanel.top - viewport.top) * scaleY : height,
        footer ? (footer.top - viewport.top) * scaleY : height,
      )
      const safeBottom = Math.max(0, Math.min(height, bottomOverlayTop))
      const availableWidth = width
      const availableHeight = Math.max(1, safeBottom - safeTop)
      if (!bounds) {
        this.zoom = 1
        this.translateX = 0
        this.translateY = 0
      } else {
        this.zoom = Math.min(3,
          availableWidth / bounds.width,
          availableHeight / bounds.height)
        this.translateX = (availableWidth - bounds.width * this.zoom) / 2 - bounds.left * this.zoom
        this.translateY = safeTop + (availableHeight - bounds.height * this.zoom) / 2 - bounds.top * this.zoom
      }
      this.applyTransform()
    },
    zoomBy(factor, origin, destination) {
      if (!this.canvas) return
      const previous = this.zoom
      const next = Math.max(Number.EPSILON, Math.min(4, previous * factor))
      const anchor = origin ?? { x: this.canvas.getWidth() / 2, y: this.canvas.getHeight() / 2 }
      const target = destination ?? anchor
      const worldX = (anchor.x - this.translateX) / previous
      const worldY = (anchor.y - this.translateY) / previous
      this.zoom = next
      this.translateX = target.x - worldX * next
      this.translateY = target.y - worldY * next
      this.applyTransform()
    },
    resetZoom() {
      this.zoomBy(1 / this.zoom)
    },
    pointerPosition(event) {
      const rect = event.currentTarget.getBoundingClientRect()
      return {
        x: (event.clientX - rect.left) * this.canvas.getWidth() / rect.width,
        y: (event.clientY - rect.top) * this.canvas.getHeight() / rect.height,
        type: event.pointerType,
      }
    },
    startPan(event) {
      if (!this.hasBoard || !this.canvas || event.button !== 0 || this.activePointers.size >= 2) return
      if (this.activePointers.size &&
        (event.pointerType !== 'touch' || [...this.activePointers.values()][0].type !== 'touch')) return
      this.activePointers.set(event.pointerId, this.pointerPosition(event))
      event.currentTarget.setPointerCapture?.(event.pointerId)
      event.currentTarget.classList.add('viewer__viewport--panning')
    },
    movePan(event) {
      const previous = this.activePointers.get(event.pointerId)
      if (!previous || !this.canvas) return
      const current = this.pointerPosition(event)
      this.activePointers.set(event.pointerId, current)
      if (this.activePointers.size === 1) {
        this.translateX += current.x - previous.x
        this.translateY += current.y - previous.y
        this.applyTransform()
        return
      }

      const other = [...this.activePointers.entries()].find(([id]) => id !== event.pointerId)[1]
      const before = Math.hypot(previous.x - other.x, previous.y - other.y)
      const after = Math.hypot(current.x - other.x, current.y - other.y)
      const origin = { x: (previous.x + other.x) / 2, y: (previous.y + other.y) / 2 }
      const destination = { x: (current.x + other.x) / 2, y: (current.y + other.y) / 2 }
      this.zoomBy(before && after ? after / before : 1, origin, destination)
    },
    endPan(event) {
      if (!this.activePointers.delete(event.pointerId)) return
      if (!this.activePointers.size) event.currentTarget.classList.remove('viewer__viewport--panning')
    },
    setTheme(themeName) {
      const normalized = normalizeBoardTheme(themeName)
      if (this.themeName === normalized && this.canvas) return
      this.themeName = normalized
      this.applyThemeToObjects()
      this.canvas?.renderAll()
    },
    cycleTheme() {
      this.recordAnalytics(E.MCP_VIEWER_ACTION, { action: 'theme' })
      this.themeMode = 'manual'
      this.setTheme(cycleBoardTheme(this.themeName))
    },
    applyThemeToObjects(canvas = this.canvas, objects = this.objects) {
      if (!canvas) return
      const theme = BOARD_THEMES[this.themeName]
      canvas.backgroundColor = createBoardGridPattern(theme)
      const update = object => {
        syncObjectAutoInk(object, theme, {
          formulaRenderer: this.services.formulaRenderer,
          objectPolicy: this.services.boardObjectPolicy,
        })
        object.getObjects?.().forEach(update)
      }
      objects.forEach(update)
    },
    async refresh() {
      return this.readLatestDocument('refresh')
    },
    async readLatestDocument(phase) {
      if (this.destroyed || !this.boardRef || this.loading) return
      const recovery = phase === 'initial'
      if (!recovery) markViewerEvent('refresh')
      const recordFailure = () => {
        if (recovery) this.recordAnalytics(E.MCP_VIEWER_RENDER_FAILED, { phase: 'initial' })
        else this.recordAnalytics(E.MCP_VIEWER_REFRESHED, { outcome: 'failure' })
      }
      const requestRef = { id: this.boardRef.id, key: this.boardRef.key }
      const requestGeneration = this.invalidateRender()
      const requestIsCurrent = () => !this.destroyed
        && requestGeneration === this.renderGeneration
        && this.boardRef?.id === requestRef.id
        && this.boardRef?.key === requestRef.key
      this.loading = true
      this.watchLoading(requestGeneration, recovery ? 'fallback' : 'refresh', HOST_RESULT_TIMEOUT_MS, recordFailure)
      this.setStatus(recovery ? 'Recovering the board from MathBoard…' : 'Refreshing the latest committed version…')
      try {
        const result = await this.host.app.callServerTool({
          name: 'mathboard_get_document',
          arguments: { ref: requestRef },
        })
        if (!requestIsCurrent()) return
        if (result.isError) {
          this.loading = false
          recordFailure()
          const error = result.structuredContent?.error?.code
          if (error === 'board_expired') this.setStatus('This working board has expired.', true)
          else this.setStatus(this.hasBoard
            ? `Refresh failed. ${this.retainedFrameMessage()}`
            : 'The board could not be loaded. Refresh to try again.', true)
          return
        }
        const value = result.structuredContent
        if (!value?.document || typeof value.version !== 'string') throw new Error('invalid_response')
        await this.renderDocument(value.document, value.version, phase)
      } catch {
        if (!requestIsCurrent()) return
        this.loading = false
        recordFailure()
        this.setStatus(this.hasBoard
          ? `Refresh failed. ${this.retainedFrameMessage()}`
          : 'The board could not be loaded. Refresh to try again.', true)
      } finally {
        if (requestIsCurrent()) this.clearLoadingDeadline()
      }
    },
    publishedLinkFor(version) {
      return this.publication.status === 'ready' && this.publication.version === version
        ? this.publication
        : null
    },
    canCopyPublishedLink() {
      return this.canPublishDisplayedVersion() && !this.publishing
        && Boolean(this.publishedLinkFor(this.displayedVersion)?.openFailed)
    },
    async copyPublishedLink() {
      if (!this.canCopyPublishedLink()) return
      const publication = this.publication
      try {
        await navigator.clipboard.writeText(publication.url)
        if (this.publication === publication && this.canCopyPublishedLink()) {
          this.setStatus('Editable copy link copied.')
        }
      } catch {
        if (this.publication !== publication || !this.canCopyPublishedLink()) return
        publication.manualCopy = true
        this.setStatus('Select and copy the editable link to open it yourself.')
        await this.$nextTick()
        this.$refs.copyLink?.focus()
      }
    },
    async openEditableCopy() {
      if (!this.canPublishDisplayedVersion() || this.publishing) return
      const { status, recovery } = this.publication
      if (status === 'unknown' && !recovery) return
      if (status !== 'unknown') this.recordAnalytics(E.MCP_OPEN_EDITOR_REQUESTED)
      const generation = this.capabilityGeneration
      this.publishing = true
      try {
        if (status === 'unknown') {
          await this.checkPublication(generation, recovery)
        } else if (this.publishedLinkFor(this.displayedVersion)) {
          await this.openPublishedShare(this.displayedVersion, generation)
        } else {
          await this.publishDisplayedVersion(generation)
        }
      } finally {
        if (this.publicationIsCurrent(generation)) this.publishing = false
      }
    },
    async publishDisplayedVersion(generation) {
      if (!this.canPublishDisplayedVersion() || !this.publicationIsCurrent(generation)) return
      const requestRef = { id: this.boardRef.id, key: this.boardRef.key }
      const requestedVersion = this.displayedVersion
      this.setStatus('Publishing the displayed committed version…')
      try {
        const result = await this.host.app.callServerTool({
          name: 'mathboard_publish_share',
          arguments: {
            ref: requestRef,
            expectedVersion: requestedVersion,
          },
        })
        if (!this.publicationIsCurrent(generation)) return
        if (result.isError) {
          const error = result.structuredContent?.error
          if (error?.code === 'stale_version') {
            this.setStatus('The working board changed after this version was displayed. Refresh before publishing.', true)
          } else if (error?.code === 'unknown_execution_outcome') {
            const recovery = error.recovery
            const publication = recovery?.publication
            this.publication = { status: 'unknown' }
            if (recovery?.sourceBoardId === requestRef.id && recovery?.expectedVersion === requestedVersion
              && /^[A-Za-z0-9_-]{22}$/.test(publication?.id || '')
              && /^[A-Za-z0-9_-]{43}$/.test(publication?.key || '')) {
              this.publication = {
                status: 'unknown',
                recovery: {
                  sourceBoardId: recovery.sourceBoardId,
                  expectedVersion: recovery.expectedVersion,
                  publication: { id: publication.id, key: publication.key },
                },
              }
              this.setStatus('The publication outcome is unknown. Check publication before retrying.', true)
            } else {
              this.setStatus('The publication outcome is unknown and no readback reference was provided. Do not retry.', true)
            }
          } else {
            this.setStatus('The editable copy could not be published. Refresh and retry if needed.', true)
          }
          return
        }
        const shareUrl = result.structuredContent?.shareUrl
        if (typeof shareUrl !== 'string') throw new Error('invalid_share_response')
        if (this.displayedVersion !== requestedVersion) {
          this.setStatus('An immutable snapshot for an earlier displayed version was published. It was not opened.', true)
          return
        }
        this.publication = { status: 'ready', version: requestedVersion, url: shareUrl }
        await this.openPublishedShare(requestedVersion, generation)
      } catch {
        if (!this.publicationIsCurrent(generation)) return
        this.publication = { status: 'unknown' }
        this.setStatus('The publication outcome is unknown. Do not retry until its status can be read back.', true)
      }
    },
    async checkPublication(generation, recovery) {
      this.setStatus('Reading back the immutable share before any retry…')
      try {
        const result = await this.host.app.callServerTool({
          name: 'mathboard_check_publication',
          arguments: {
            sourceBoardId: recovery.sourceBoardId,
            expectedVersion: recovery.expectedVersion,
            publication: { id: recovery.publication.id, key: recovery.publication.key },
          },
        })
        if (!this.publicationIsCurrent(generation)) return
        if (result.isError) {
          this.setStatus('Publication status could not be confirmed. Check again before retrying.', true)
          return
        }
        const value = result.structuredContent
        if (value?.published === true && typeof value.shareUrl === 'string') {
          this.publication = { status: 'idle' }
          if (this.displayedVersion === recovery.expectedVersion) {
            this.publication = { status: 'ready', version: recovery.expectedVersion, url: value.shareUrl }
            await this.openPublishedShare(recovery.expectedVersion, generation)
          } else {
            this.setStatus('A share for an earlier displayed version was confirmed. It was not opened.', true)
          }
          return
        }
        if (value?.published === false) {
          this.publication = { status: 'idle' }
          this.setStatus(this.displayedVersion === recovery.expectedVersion
            ? 'No share was found. It is safe to retry this displayed version.'
            : 'No share was found for the earlier version. Publish the currently displayed version if needed.')
          return
        }
        throw new Error('invalid_publication_readback')
      } catch {
        if (!this.publicationIsCurrent(generation)) return
        this.setStatus('Publication status could not be confirmed. Check again before retrying.', true)
      }
    },
    async openPublishedShare(version, generation) {
      const publication = this.publishedLinkFor(version)
      const isCurrent = () => publication && this.publication === publication
        && this.publicationIsCurrent(generation) && this.displayedVersion === version
      if (!isCurrent() || !this.canPublishDisplayedVersion()) return
      let failure
      try {
        const result = await this.host.app.openLink({ url: publication.url })
        if (result?.isError) failure = 'the host blocked opening it'
      } catch {
        failure = 'the host could not open it'
      }
      if (!isCurrent()) return
      publication.openFailed = Boolean(failure)
      if (!failure) publication.manualCopy = false
      this.recordAnalytics(E.MCP_OPEN_EDITOR_RESULT, { outcome: failure ? 'failed' : 'accepted' })
      if (!this.canPublishDisplayedVersion()) return
      this.setStatus(failure
        ? `The share is ready, but ${failure}. Copy the link or try opening it again.`
        : 'Opening the editable MathBoard copy…')
    },
  },
}
</script>

<style>
:root {
  font-family: Avenir, Helvetica, Arial, sans-serif;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
}

* { box-sizing: border-box; }
body { margin: 0; min-width: 280px; min-height: 100vh; background: var(--surface-muted); }
button { font: inherit; }

.viewer {
  position: relative;
  width: 100%;
  min-height: 100vh;
  overflow: hidden;
  color: var(--text-primary);
  background: var(--surface-muted);
}
.viewer__header { position: absolute; z-index: 20; top: max(12px, env(safe-area-inset-top)); left: max(12px, env(safe-area-inset-left)); right: max(12px, env(safe-area-inset-right)); display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; pointer-events: none; }
.viewer__identity { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; pointer-events: none; }

.viewer__status { max-width: min(520px, 90vw); margin: 0; padding: 8px 10px; border: 1px solid var(--border-color); border-radius: 8px; color: var(--text-secondary); background: var(--surface-secondary); font-size: 0.85rem; }
.viewer__status--error { color: var(--danger); background: var(--danger-hover); }
.viewer__viewport { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; overflow: hidden; background: var(--surface-secondary); cursor: grab; touch-action: none; }
.viewer__viewport--panning { cursor: grabbing; }
.viewer__viewport .canvas-container { position: absolute !important; inset: 0; }
.viewer__viewport canvas { display: block; }
.viewer .zoom-panel { width: max-content; }
.viewer__empty, .viewer__loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 8px; padding: 20px; color: var(--text-secondary); text-align: center; pointer-events: none; }
.viewer__sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.viewer__empty strong { color: var(--text-primary); }
.viewer__actions { display: flex; flex: 0 0 auto; margin-left: auto; align-items: stretch; justify-content: flex-end; gap: 8px; pointer-events: auto; }
.viewer__copy-link { width: min(28rem, 75vw); max-width: 100%; box-sizing: border-box; margin-top: 8px; padding: 8px; border: 1px solid var(--border-color); border-radius: 8px; color: var(--text-primary); background: var(--surface-secondary); pointer-events: auto; }
.viewer__actions button { min-height: 44px; padding: 8px 14px; border: 1px solid var(--border-color); border-radius: 8px; color: var(--text-primary); background: var(--surface-secondary); box-shadow: var(--panel-shadow); cursor: pointer; }
.viewer__actions button:hover:not(:disabled) { box-shadow: var(--panel-shadow), inset 0 0 0 1px var(--border-color); }
.viewer__actions button:focus-visible { outline: 2px solid var(--selected-bg); outline-offset: 2px; }
.viewer__actions button:disabled { cursor: not-allowed; opacity: 0.55; }
.viewer__actions .viewer__primary { border-color: var(--selected-bg); color: var(--selected-text); background: var(--selected-bg); font-weight: 650; }
.viewer__actions .viewer__primary:hover:not(:disabled) { filter: brightness(1.08); }
.viewer__footer { position: absolute; z-index: 20; right: max(12px, env(safe-area-inset-right)); bottom: max(12px, env(safe-area-inset-bottom)); display: flex; align-items: center; justify-content: flex-end; gap: 10px; color: var(--text-muted); font-size: 0.75rem; overflow-wrap: anywhere; pointer-events: auto; }
.viewer--pip .viewer__header { top: 8px; left: 8px; right: 8px; }
.viewer--pip .viewer__pan-hint { display: none; }
@media (max-width: 720px) {
  .viewer__header { flex-direction: row; gap: 8px; }
  .viewer__actions { width: max-content; max-width: 100%; flex-wrap: wrap; justify-content: flex-start; gap: 6px; }
  .viewer__footer { right: 12px; bottom: max(68px, calc(env(safe-area-inset-bottom) + 60px)); }
  .viewer__pan-hint { display: none; }
}
@media (max-width: 460px) {
  .viewer__header { flex-direction: column; align-items: flex-end; }
  .viewer__identity { width: 100%; }
}
@media (max-width: 600px) {
  .viewer .zoom-panel { right: auto; justify-content: flex-start; }
}
</style>
