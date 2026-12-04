<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
  <main class="viewer" :class="[`viewer--${displayMode}`, `viewer--${themeName}`]">
    <header class="viewer__header">
      <div class="viewer__title-group">
        <h1>{{ title || 'MathBoard' }}</h1>
      </div>
      <div class="viewer__toolbar" role="toolbar" aria-label="Board viewing controls">
        <button type="button" aria-label="Zoom out" :disabled="!hasBoard" @click="zoomBy(1 / 1.2)">−</button>
        <span class="viewer__zoom" aria-live="polite">{{ Math.round(zoom * 100) }}%</span>
        <button type="button" aria-label="Zoom in" :disabled="!hasBoard" @click="zoomBy(1.2)">+</button>
        <button type="button" :disabled="!hasBoard" @click="fitToBoard">Fit</button>
        <button type="button" :disabled="!boardRef || loading" @click="refresh">Refresh</button>
        <button type="button" class="viewer__primary"
          :disabled="!hasBoard || !boardRef || displayedBoardId !== boardRef.id || loading || publishing
            || (publicationUnknown && !publicationRecovery)"
          @click="openEditableCopy">
          {{ publicationUnknown
            ? (publicationRecovery ? 'Check publication' : 'Publication status unavailable')
            : (pendingShareUrl && pendingShareVersion === displayedVersion ? 'Open editable copy' : 'Open in MathBoard') }}
        </button>
      </div>
    </header>

    <p v-if="status" class="viewer__status" :class="{ 'viewer__status--error': statusIsError }"
      :role="statusIsError ? 'alert' : 'status'" aria-live="polite">
      {{ status }}
    </p>

    <section class="viewer__board-frame" aria-label="Board preview">
      <div ref="viewport" class="viewer__viewport" @pointerdown="startPan" @pointermove="movePan"
        @pointerup="endPan" @pointercancel="endPan" @lostpointercapture="endPan">
        <canvas ref="boardCanvas" role="img" :aria-label="`${title || 'MathBoard'} rendered board`"></canvas>
        <p id="board-description" class="viewer__sr-only" role="note">{{ accessibleSummary }}</p>
        <div v-if="hasBoard && document && document.objects.length === 0" class="viewer__empty">
          <strong>This board is empty.</strong>
          <span>Ask the authoring agent to add a formula or explanation.</span>
        </div>
        <div v-if="loading && !hasBoard" class="viewer__loading" role="status">Loading board…</div>
      </div>
    </section>

    <footer class="viewer__footer">
      <span>{{ displayedVersion ? `Displayed version ${displayedVersion}` : 'No version loaded' }}</span>
      <span v-if="hasBoard">Drag the board to pan · Zoom controls change the view only</span>
    </footer>
  </main>
</template>

<script>
import { StaticCanvas } from 'fabric'
import { BoardObjectPolicy } from '../../board/BoardObjectPolicy.js'
import { materializeBoardDocument } from '../../board/persistence/materializeBoardDocument.js'
import { disposeMaterializedObject } from '../../board/objects/materialize.js'
import { syncObjectAutoInk } from '../../config/colors.js'
import { BOARD_THEMES } from '../../config/themes.js'
import { buildFormulaFromSemanticSpec } from '../../formulas/buildFormulaFromSemanticSpec.js'
import { MathJaxRuntime } from '../../formulas/MathJaxRuntime.js'
import { MathJaxSvgFormulaRenderer } from '../../formulas/MathJaxSvgFormulaRenderer.js'

const boardPolicy = new BoardObjectPolicy()

export default {
  name: 'McpBoardViewer',
  props: {
    host: { type: Object, required: true },
  },
  data() {
    return {
      canvas: null,
      objects: [],
      document: null,
      boardRef: null,
      displayedVersion: '',
      displayedBoardId: '',
      title: '',
      accessibleSummary: '',
      zoom: 1,
      translateX: 0,
      translateY: 0,
      themeName: 'light',
      displayMode: 'inline',
      loading: false,
      publishing: false,
      status: '',
      statusIsError: false,
      pendingShareUrl: '',
      pendingShareVersion: '',
      publicationRecovery: null,
      publicationUnknown: false,
      renderGeneration: 0,
      renderAbortController: null,
      capabilityGeneration: 0,
      resizeObserver: null,
      panState: null,
      destroyed: false,
      formulaRenderer: null,
    }
  },
  computed: {
    hasBoard() {
      return this.displayedVersion !== ''
    },
  },
  mounted() {
    this.formulaRenderer = new MathJaxSvgFormulaRenderer(new MathJaxRuntime())
    this.canvas = new StaticCanvas(this.$refs.boardCanvas, {
      selection: false,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
      backgroundColor: BOARD_THEMES.light.background,
    })
    this.resizeObserver = new ResizeObserver(() => this.resizeCanvas())
    this.resizeObserver.observe(this.$refs.viewport)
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
      this.invalidateRender()
      this.resizeObserver?.disconnect()
      this.host.events.removeEventListener('toolinput', this.onToolInput)
      this.host.events.removeEventListener('toolresult', this.onToolResult)
      this.host.events.removeEventListener('toolcancelled', this.onToolCancelled)
      this.host.events.removeEventListener('hostcontextchanged', this.onHostContextChanged)
      this.host.events.removeEventListener('ready', this.onHostReady)
      const canvas = this.canvas
      this.canvas = null
      this.objects = []
      // A hidden iframe may never service a queued animation frame.
      canvas?.cancelRequestedRender()
      await canvas?.dispose()
    },
    invalidateRender() {
      this.renderAbortController?.abort()
      this.renderAbortController = null
      return ++this.renderGeneration
    },
    publicationIsCurrent(generation) {
      return !this.destroyed && generation === this.capabilityGeneration
    },
    onHostReady(event) {
      this.applyHostContext(event.detail || {})
    },
    onHostContextChanged(event) {
      this.applyHostContext(event.detail || {})
    },
    applyHostContext(context) {
      if (context.theme === 'dark' || context.theme === 'light') this.setTheme(context.theme)
      if (['inline', 'fullscreen', 'pip'].includes(context.displayMode)) this.displayMode = context.displayMode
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
        this.capabilityGeneration += 1
        this.publishing = false
        this.displayedBoardId = ''
        this.pendingShareUrl = ''
        this.pendingShareVersion = ''
        this.publicationRecovery = null
        this.publicationUnknown = false
        this.setStatus('Loading the selected working board…')
      }
      this.invalidateRender()
      this.loading = true
      this.boardRef = { id: ref.id, key: ref.key }
    },
    async onToolResult(event) {
      if (this.destroyed || !this.boardRef) return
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
      if (this.destroyed) return
      this.invalidateRender()
      this.loading = false
      this.setStatus('The host cancelled loading this board. The last displayed version is unchanged.', true)
    },
    setStatus(message, isError = false) {
      this.status = message
      this.statusIsError = isError
    },
    async renderDocument(rawDocument, version) {
      if (this.destroyed) return
      const generation = this.invalidateRender()
      const controller = new AbortController()
      this.renderAbortController = controller
      const { signal } = controller
      this.loading = true
      this.setStatus('Preparing committed board…')
      let prepared
      let previousState
      let swapped = false
      try {
        prepared = await materializeBoardDocument(rawDocument, {
          beforeNode: () => signal.throwIfAborted(),
          buildPlot: async spec => {
            const { buildPlotObject } = await import('../../plots/buildPlotObject.js')
            return buildPlotObject(spec, { signal })
          },
          buildFormula: spec => buildFormulaFromSemanticSpec(spec, {
            render: input => this.formulaRenderer.render(input),
            defaultInk: BOARD_THEMES[this.themeName].defaultInk,
          }),
        })
        if (generation !== this.renderGeneration || this.destroyed) {
          this.disposeObjects(prepared.objects)
          return
        }
        await this.preflightRender(prepared.objects)
        await this.$nextTick()
        if (generation !== this.renderGeneration || this.destroyed) {
          this.disposeObjects(prepared.objects)
          return
        }

        previousState = {
          objects: this.objects,
          document: this.document,
          title: this.title,
          accessibleSummary: this.accessibleSummary,
          displayedVersion: this.displayedVersion,
          displayedBoardId: this.displayedBoardId,
          pendingShareUrl: this.pendingShareUrl,
          pendingShareVersion: this.pendingShareVersion,
          zoom: this.zoom,
          translateX: this.translateX,
          translateY: this.translateY,
          viewportTransform: this.canvas.viewportTransform.slice(),
          backgroundColor: this.canvas.backgroundColor,
        }
        swapped = true
        this.canvas.remove(...previousState.objects)
        this.canvas.add(...prepared.objects)
        this.objects = prepared.objects
        this.applyThemeToObjects()
        this.resizeCanvas()
        this.fitToBoard()
        this.canvas.renderAll()

        this.document = prepared.document
        if (previousState.displayedVersion !== version && previousState.pendingShareVersion !== version) {
          this.pendingShareUrl = ''
          this.pendingShareVersion = ''
        }
        this.title = prepared.document.title || 'Untitled board'
        this.accessibleSummary = prepared.document.objects.map(node => {
          if (node.type === 'text') return node.text
          if (node.type === 'formula') return `Formula: ${node.latex}`
          if (node.type === 'plot') return `Plot: y = ${node.latex}`
          if (node.type === 'rect') return 'Rectangle'
          return node.type
        }).join('. ')
        this.displayedVersion = version
        this.displayedBoardId = this.boardRef?.id || ''
        this.disposeObjects(previousState.objects)
        this.loading = false
        this.setStatus(prepared.objects.length ? '' : 'This board has no objects yet.')
      } catch (error) {
        if (generation !== this.renderGeneration || this.destroyed) {
          if (prepared && !swapped) this.disposeObjects(prepared.objects)
          return
        }
        let rollbackFailed = false
        if (swapped && previousState) {
          this.objects = previousState.objects
          this.document = previousState.document
          this.title = previousState.title
          this.accessibleSummary = previousState.accessibleSummary
          this.displayedVersion = previousState.displayedVersion
          this.displayedBoardId = previousState.displayedBoardId
          this.pendingShareUrl = previousState.pendingShareUrl
          this.pendingShareVersion = previousState.pendingShareVersion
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
          this.disposeObjects(prepared.objects)
        } else if (prepared) {
          this.disposeObjects(prepared.objects)
        }
        this.loading = false
        const rawCode = error?.cause?.code || error?.cause?.stage || error?.cause?.name || error?.code
        const code = typeof rawCode === 'string' ? rawCode.toLowerCase().replace(/[^a-z0-9_]/g, '_') : ''
        const category = /^[a-z][a-z0-9_]{0,48}$/.test(code) ? ` (${code})` : ''
        this.setStatus(this.hasBoard
          ? rollbackFailed
            ? `Refresh failed. The previous board data is retained, but its canvas could not be redrawn. Try refreshing again.${category}`
            : `Refresh failed. The last successfully rendered board is still displayed.${category}`
          : `This board could not be rendered. Check its formulas and plots, then refresh.${category}`, true)
      } finally {
        if (this.renderAbortController === controller) this.renderAbortController = null
      }
    },
    disposeObjects(objects) {
      objects.forEach(object => disposeMaterializedObject(object))
    },
    async preflightRender(objects) {
      const stagingCanvas = new StaticCanvas(document.createElement('canvas'), {
        width: this.canvas.getWidth(),
        height: this.canvas.getHeight(),
        selection: false,
        renderOnAddRemove: false,
        enableRetinaScaling: true,
        backgroundColor: BOARD_THEMES[this.themeName].background,
      })
      try {
        stagingCanvas.add(...objects)
        this.applyThemeToObjects(stagingCanvas, objects)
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
      const width = Math.max(240, Math.floor(bounds.width))
      const height = Math.max(300, Math.floor(bounds.height))
      if (width === this.canvas.getWidth() && height === this.canvas.getHeight()) return
      this.canvas.setDimensions({ width, height })
      this.canvas.renderAll()
      if (this.hasBoard) this.fitToBoard()
    },
    objectBounds() {
      const bounds = this.objects.map(object => object.getBoundingRect())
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
    fitToBoard() {
      if (!this.canvas) return
      const bounds = this.objectBounds()
      const padding = 28
      if (!bounds) {
        this.zoom = 1
        this.translateX = Math.max(0, (this.canvas.getWidth() - padding * 2) / 2)
        this.translateY = Math.max(0, (this.canvas.getHeight() - padding * 2) / 2)
      } else {
        this.zoom = Math.max(0.1, Math.min(3,
          (this.canvas.getWidth() - padding * 2) / bounds.width,
          (this.canvas.getHeight() - padding * 2) / bounds.height))
        this.translateX = (this.canvas.getWidth() - bounds.width * this.zoom) / 2 - bounds.left * this.zoom
        this.translateY = (this.canvas.getHeight() - bounds.height * this.zoom) / 2 - bounds.top * this.zoom
      }
      this.applyTransform()
    },
    zoomBy(factor) {
      if (!this.canvas) return
      const previous = this.zoom
      const next = Math.max(0.1, Math.min(4, previous * factor))
      const centerX = this.canvas.getWidth() / 2
      const centerY = this.canvas.getHeight() / 2
      const worldX = (centerX - (this.translateX || 0)) / previous
      const worldY = (centerY - (this.translateY || 0)) / previous
      this.zoom = next
      this.translateX = centerX - worldX * next
      this.translateY = centerY - worldY * next
      this.applyTransform()
    },
    startPan(event) {
      if (!this.hasBoard || event.button !== 0) return
      this.panState = { x: event.clientX, y: event.clientY, tx: this.translateX || 0, ty: this.translateY || 0 }
      event.currentTarget.setPointerCapture?.(event.pointerId)
      event.currentTarget.classList.add('viewer__viewport--panning')
    },
    movePan(event) {
      if (!this.panState) return
      this.translateX = this.panState.tx + event.clientX - this.panState.x
      this.translateY = this.panState.ty + event.clientY - this.panState.y
      this.applyTransform()
    },
    endPan(event) {
      if (!this.panState) return
      this.panState = null
      event.currentTarget.classList.remove('viewer__viewport--panning')
    },
    setTheme(themeName) {
      if (this.themeName === themeName && this.canvas) return
      this.themeName = themeName
      this.applyThemeToObjects()
    },
    applyThemeToObjects(canvas = this.canvas, objects = this.objects) {
      if (!canvas) return
      const theme = BOARD_THEMES[this.themeName]
      canvas.backgroundColor = theme.background
      const update = object => {
        syncObjectAutoInk(object, theme, {
          formulaRenderer: this.formulaRenderer,
          objectPolicy: boardPolicy,
        })
        object.getObjects?.().forEach(update)
      }
      objects.forEach(update)
      canvas.renderAll()
    },
    async refresh() {
      if (this.destroyed || !this.boardRef || this.loading) return
      const requestRef = { id: this.boardRef.id, key: this.boardRef.key }
      const requestGeneration = this.renderGeneration
      const requestIsCurrent = () => !this.destroyed
        && requestGeneration === this.renderGeneration
        && this.boardRef?.id === requestRef.id
        && this.boardRef?.key === requestRef.key
      this.loading = true
      this.setStatus('Refreshing the latest committed version…')
      try {
        const result = await this.host.app.callServerTool({
          name: 'mathboard_get_document',
          arguments: { ref: requestRef },
        })
        if (!requestIsCurrent()) return
        if (result.isError) {
          this.loading = false
          const error = result.structuredContent?.error?.code
          if (error === 'board_expired') this.setStatus('This working board has expired.', true)
          else this.setStatus('Refresh failed. The last successfully rendered board is still displayed.', true)
          return
        }
        const value = result.structuredContent
        if (!value?.document || typeof value.version !== 'string') throw new Error('invalid_response')
        await this.renderDocument(value.document, value.version)
      } catch {
        if (!requestIsCurrent()) return
        this.loading = false
        this.setStatus(this.hasBoard
          ? 'Refresh failed. The last successfully rendered board is still displayed.'
          : 'The board could not be refreshed.', true)
      }
    },
    async openEditableCopy() {
      if (this.destroyed || this.loading || this.publishing || !this.boardRef || !this.displayedVersion
        || this.displayedBoardId !== this.boardRef.id) return
      if (this.publicationUnknown && !this.publicationRecovery) return
      const generation = this.capabilityGeneration
      this.publishing = true
      try {
        if (this.publicationUnknown) {
          await this.checkPublication(generation)
        } else if (this.pendingShareUrl && this.pendingShareVersion === this.displayedVersion) {
          await this.openPublishedShare(this.displayedVersion, generation)
        } else {
          await this.publishDisplayedVersion(generation)
        }
      } finally {
        if (this.publicationIsCurrent(generation)) this.publishing = false
      }
    },
    async publishDisplayedVersion(generation) {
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
            this.publicationUnknown = true
            if (recovery?.sourceBoardId === requestRef.id && recovery?.expectedVersion === requestedVersion
              && /^[A-Za-z0-9_-]{22}$/.test(publication?.id || '')
              && /^[A-Za-z0-9_-]{43}$/.test(publication?.key || '')) {
              this.publicationRecovery = {
                sourceBoardId: recovery.sourceBoardId,
                expectedVersion: recovery.expectedVersion,
                publication: { id: publication.id, key: publication.key },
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
        this.pendingShareUrl = shareUrl
        this.pendingShareVersion = requestedVersion
        await this.openPublishedShare(requestedVersion, generation)
      } catch {
        if (!this.publicationIsCurrent(generation)) return
        this.publicationUnknown = true
        this.setStatus('The publication outcome is unknown. Do not retry until its status can be read back.', true)
      }
    },
    async checkPublication(generation) {
      const recovery = this.publicationRecovery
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
          this.publicationRecovery = null
          this.publicationUnknown = false
          if (this.displayedVersion === recovery.expectedVersion) {
            this.pendingShareUrl = value.shareUrl
            this.pendingShareVersion = recovery.expectedVersion
            await this.openPublishedShare(recovery.expectedVersion, generation)
          } else {
            this.setStatus('A share for an earlier displayed version was confirmed. It was not opened.', true)
          }
          return
        }
        if (value?.published === false) {
          this.publicationRecovery = null
          this.publicationUnknown = false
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
      const canOpen = () => this.publicationIsCurrent(generation) && !this.loading
        && this.displayedVersion === version && this.pendingShareVersion === version
        && Boolean(this.pendingShareUrl)
      if (!canOpen()) return
      try {
        const result = await this.host.app.openLink({ url: this.pendingShareUrl })
        if (!canOpen()) return
        if (result?.isError) this.setStatus('The share is ready, but the host blocked opening it. Activate Open editable copy to try again.')
        else this.setStatus('Opening the editable MathBoard copy…')
      } catch {
        if (!canOpen()) return
        this.setStatus('The share is ready, but the host could not open it. Activate Open editable copy to try again.')
      }
    },
  },
}
</script>

<style>
:root {
  font-family: Avenir, Helvetica, Arial, sans-serif;
  color: #17212b;
  background: #f3f6f9;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
}

* { box-sizing: border-box; }
body { margin: 0; min-width: 280px; min-height: 100vh; background: #f3f6f9; }
button { font: inherit; }

.viewer {
  --surface: #ffffff;
  --text: #17212b;
  --muted: #596777;
  --border: #d7e0e8;
  --accent: #145ac7;
  display: flex;
  min-height: 100vh;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  color: var(--text);
  background: #f3f6f9;
}
.viewer--dark { --surface: #1e1e22; --text: #f5f5f5; --muted: #c1c6ce; --border: #42444b; --accent: #8db9ff; background: #17181b; }
.viewer__header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.viewer__title-group { min-width: 0; }
.viewer h1 { margin: 0; overflow-wrap: anywhere; font-size: clamp(1.05rem, 3vw, 1.45rem); line-height: 1.25; }
.viewer__toolbar { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
.viewer__toolbar button { min-height: 36px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; color: var(--text); background: var(--surface); cursor: pointer; }
.viewer__toolbar button:hover:not(:disabled) { border-color: var(--accent); }
.viewer__toolbar button:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 45%, transparent); outline-offset: 2px; }
.viewer__toolbar button:disabled { cursor: not-allowed; opacity: 0.55; }
.viewer__toolbar .viewer__primary { border-color: var(--accent); color: #fff; background: #145ac7; font-weight: 650; }
.viewer--dark .viewer__toolbar .viewer__primary { color: #15191e; background: #8db9ff; }
.viewer__zoom { min-width: 3.2em; color: var(--muted); text-align: center; font-size: 0.78rem; font-variant-numeric: tabular-nums; }
.viewer__status { margin: 0; padding: 8px 10px; border-radius: 7px; color: var(--muted); background: var(--surface); font-size: 0.85rem; }
.viewer__status--error { color: #9c2525; background: #fff1f0; }
.viewer--dark .viewer__status--error { color: #ffb4ad; background: #3a2020; }
.viewer__board-frame { min-height: 320px; flex: 1; overflow: hidden; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.viewer__viewport { position: relative; width: 100%; height: max(320px, min(70vh, 680px)); overflow: hidden; cursor: grab; touch-action: none; }
.viewer__viewport--panning { cursor: grabbing; }
.viewer__viewport .canvas-container { position: absolute !important; inset: 0; }
.viewer__viewport canvas { display: block; }
.viewer__empty, .viewer__loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 8px; padding: 20px; color: var(--muted); text-align: center; pointer-events: none; }
.viewer__sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.viewer__empty strong { color: var(--text); }
.viewer__footer { display: flex; justify-content: space-between; gap: 10px; color: var(--muted); font-size: 0.75rem; overflow-wrap: anywhere; }
.viewer--fullscreen .viewer__viewport { height: max(420px, 78vh); }
.viewer--pip { padding: 10px; gap: 8px; }
.viewer--pip .viewer__footer span:last-child { display: none; }
@media (max-width: 720px) {
  .viewer { padding: 12px; gap: 9px; }
  .viewer__header { align-items: flex-start; flex-direction: column; }
  .viewer__toolbar { width: 100%; justify-content: flex-start; }
  .viewer__toolbar button { min-height: 40px; }
  .viewer__board-frame { min-height: 300px; }
  .viewer__viewport { height: min(58vh, 520px); min-height: 300px; }
  .viewer__footer { flex-direction: column; }
}
</style>
