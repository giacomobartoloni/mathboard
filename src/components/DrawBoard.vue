<!--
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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
-->

<template>
  <div id="boardcontainer" ref="boardRoot">
    <canvas :id="id"></canvas>
    <RichTextEditor
      v-if="textEditor.visible"
      ref="richTextEditor"
      :key="textEditor.session"
      :content="textEditor.content"
      :base-style="textEditor.style"
      :position="textEditor.position"
      :initial-marks="textEditor.initialMarks"
      :busy="textEditor.busy"
      @confirm="confirmTextEditing"
      @format-state="onTextFormatState"
    />
    <div ref="selectionOverlay" class="selection-overlay">
      <SelectionActionsPanel
        :visible="selectionPanel.visible"
        :x="selectionPanel.x"
        :y="selectionPanel.y"
        :placement="selectionPanel.placement"
        :selection-type="selectionPanel.selectionType"
        :selection-count="selectionPanel.selectionCount"
        :actions="selectionPanel.actions"
        @action="onSelectionAction"
      />
    </div>
  </div>
</template>

<script>
import { workspaceSafeArea } from "../board/layout/workspaceSafeArea.js";
import { markRaw, toRaw } from "vue";
import { plotSemanticProps } from '../plots/plotSpec.js';
import { Canvas, PencilBrush, Shadow, InteractiveFabricObject, ActiveSelection, Group } from "fabric";
import { wheelZoomLevel } from "../board/viewport/wheelZoom.js";
import * as fabric from "fabric";
import fabricStaticCanvas from "./fabricStaticCanvas";
import { paletteColorFromSelection, syncObjectAutoInk } from "../config/colors";
import { BOARD_THEMES, INK_MODE_AUTO, INK_MODE_FIXED, normalizeBoardTheme } from "../config/themes";
import { extendedShapeInkPatch } from '../board/objects/shapeInk.js';
import { createBoardGridPattern } from '../board/presentation/createBoardGridPattern.js';
import { buildFormulaFromSemanticSpec } from "../formulas/buildFormulaFromSemanticSpec.js";
import { BoardController, BOARD_CONTROLLER_ERROR_CODES } from "../board/BoardController.js";
import { BoardLifecycle } from "../board/BoardLifecycle.js";
import { BoardDocumentCommandService } from "../board/BoardDocumentCommandService.js";
import { MATHBOARD_SERVICES } from "../core/serviceKeys.js";
import {
  ensureMathBoardObjectId,
  getMathBoardObjectId,
  regenerateMathBoardObjectIds,
} from "../board/ids.js";
import { BoardPersistenceService } from "../board/persistence/BoardPersistenceService.js";
import { BoardWorkspaceService } from "../board/BoardWorkspaceService.js";
import { IndexedDbBoardRepository } from "../storage/local/IndexedDbBoardRepository.js";
import {
  applySelectionObjectChrome,
  selectionChromeForBoard,
  selectionObjectChromeForBoard,
} from "../config/selectionChrome";
import {
  ACTION_DELETE,
  ACTION_DUPLICATE,
  ACTION_EDIT,
  ACTION_GROUP,
  ACTION_UNGROUP,
  panelSize,
  sceneBoxToViewport,
  selectionMeta,
  selectionPanelPosition,
} from "../config/selectionActions";
import SelectionActionsPanel from "./SelectionActionsPanel.vue";
import {
  snapshotObject,
  applySnapshot,
  snapshotsEqual,
  gestureObjects,
} from "../history/commandLog";
import { BoardHistory } from "../history/BoardHistory.js";
import { SelectionMutations } from "../board/interactions/SelectionMutations.js";
import { ShapeGesture } from "../board/interactions/ShapeGesture.js";
import { PanGesture } from "../board/interactions/PanGesture.js";
import { createBoardOperationAnalytics } from "../board/analytics/BoardOperationAnalytics.js";
import {
  trackEvent,
  trackBoardEngaged,
  recordProductAction,
} from "../analytics";
import {
  ANALYTICS_EVENTS,
  ANALYTICS_FORMULA_MODES,
} from "../analytics/events.js";
import {
  StampError,
  STAMP_ERROR_CODES,
  decodeStampString,
  materializeStampDocument,
  encodeObjectsAsStamp,
} from "../stamps/index.js";
import { resolveStampRoot } from "../stamps/resolveStampRoot.js";
import { geometryControls, lineGeometryAdapter, isGeometryHandleTransform } from "../board/geometry/geometryHandles.js";
import { arrowGeometryAdapter } from "../board/geometry/arrowGeometryAdapter.js";
import RichTextEditor from "./RichTextEditor.vue";
import { DEFAULT_TEXT_STYLE } from "../board/text/defaults.js";
import {
  emptyEditorDocument,
  isStructuredTextDocument,
  legacyTextToEditorDocument,
  RICH_TEXT_DEFAULT_WIDTH,
  textDocumentFromEditorDocument,
  textDocumentToPlainText,
  textDocumentToEditorDocument,
  withoutInlineFontFamilies,
} from "../board/text/document.js";
import { readSemanticBoardObject } from "../board/objects/serialize.js";

// Objects whose board ink lives on "stroke" (pencil strokes, shapes).
// Prefer Fabric class names; isType() also accepts legacy lowercase aliases.
const STROKE_INK_TYPES = ["Path", "Rect", "Circle", "Line"];
// Objects whose board ink lives on "fill".
const FILL_INK_TYPES = ["IText", "Text", "Textbox"];

// Constants
const CANVAS_EVENTS = [
  "before:render", "after:render", "canvas:cleared", "object:added", "object:removed",
  "object:modified", "object:rotated", "object:scaled", "object:moved", "object:skewed",
  "object:rotating", "object:scaling", "object:moving", "object:skewing", "before:transform",
  "before:selection:cleared", "selection:cleared", "selection:updated", "selection:created",
  "path:created", "mouse:down", "mouse:move", "mouse:up", "mouse:down:before",
  "mouse:move:before", "mouse:up:before", "mouse:over", "mouse:out", "mouse:dblclick",
  "dragover", "dragenter", "dragleave", "drop"
];

// Ink colors deliberately omitted: the default ink follows the active board theme
// for objects created afterwards (see boardThemeConfig().defaultInk).
const DEFAULT_BRUSH_CONFIG = {
  width: 2,
  shadowBlur: 0,
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  shadowColor: "#000000"
};

const CURSOR_TYPES = {
  grab: 'grab',
  grabbing: 'grabbing',
  default: 'default',
  move: 'move',
  crosshair: 'crosshair',
  text: 'text'
};

export default {
  name: "DrawBoard",
  components: { SelectionActionsPanel, RichTextEditor },
  mixins: [fabricStaticCanvas],
  inject: {
    mathBoardServices: {
      from: MATHBOARD_SERVICES,
    },
  },
  props: {
    id: { type: String, required: false, default: "c" },
    selectedTool: { type: String, default: "pencil" },
    selectedShape: { type: String, default: "rectangle" },
    boardTheme: { type: String, default: "light" },
    selectedColor: { type: String, default: null },
    newTextStyle: { type: Object, default: () => DEFAULT_TEXT_STYLE },
    newTextMarks: { type: Object, default: () => ({}) },
    sessionReady: { type: Boolean, default: true },
    sidebarPinned: { type: Boolean, default: false },
    selectionPanelSuspended: { type: Boolean, default: false },
  },
  data() {
    return {
      canvas: null,
      type: "canvas",
      windowWidth: 0,
      windowHeight: 0,
      selectionPanel: {
        visible: false,
        x: 0,
        y: 0,
        placement: "top",
        selectionType: null,
        selectionCount: 0,
        actions: [],
        textStyle: null,
      },
      textEditor: {
        visible: false,
        session: 0,
        content: null,
        initialContent: null,
        style: null,
        initialStyle: null,
        position: null,
        width: RICH_TEXT_DEFAULT_WIDTH,
        inkMode: INK_MODE_AUTO,
        initialInkMode: INK_MODE_AUTO,
        initialMarks: null,
        formatState: { bold: false, italic: false, underline: false },
        creating: false,
        busy: false,
      },
    };
  },
  provide() {
    return {
      $canvas: () => this.canvas,
      $group: () => null,
      fabric,
    };
  },
  created() {
    // History retains Fabric instances outside reactive Vue data.
    this._boardHistory = new BoardHistory({
      getCanvas: () => this.canvas,
      onDocumentChanged: () => this._notifyDocumentChanged(),
      syncAutoInk: () => this.syncAutoInk(this.boardThemeConfig),
    });
    this._pendingTransform = null;
    this._pencilGesture = false;
    this._selectionGesture = false;
    this._geometryEditing = null;
    this._shapeGesture = null;
    this._panGesture = null;
    this._textEditorTarget = null;
    this._textEditorTargetVisibility = null;
    this._textEditorAnchor = null;
    this._wasSidebarPinned = false;
    // Services stay off data() so they are not reactive proxies.
    this._formulaRenderer = this.mathBoardServices.formulaRenderer;
    this._pendingFormulaRenders = 0;
    this._boardObjectPolicy = this.mathBoardServices.boardObjectPolicy;
    this._plotRenderCoordinator = this.mathBoardServices.plotRenderCoordinator;
    this._boardLifecycle = new BoardLifecycle({
      onReadyChanged: (ready) => {
        if (this.canvas?.upperCanvasEl) {
          this.canvas.upperCanvasEl.style.pointerEvents = ready ? '' : 'none';
        }
      },
    });
    this._selectionMutations = new SelectionMutations({
      getCanvas: () => this.canvas,
      history: this._boardHistory,
      boardObjectPolicy: this._boardObjectPolicy,
      getDefaultInk: () => this.boardThemeConfig.defaultInk,
      onCommittedOperation: (effect) => this._recordUiOperation(effect),
      lifecycle: this._boardLifecycle,
    });
    this._persistence = null;
    this._boardRepository = null;
    this._documentCommands = null;
    this._boardWorkspace = null;
    this._boardControllers = new Map();
    this._boardAnalytics = createBoardOperationAnalytics({
      trackEvent, trackBoardEngaged, recordProductAction,
    });
    this._persistenceBootstrapped = false;
  },
  methods: {
    _notifyDocumentChanged() {
      this._persistence?.notifyDocumentChanged();
    },
    _ensureObjectId(object) {
      if (!object) return null;
      return ensureMathBoardObjectId(object);
    },
    getPersistenceStatus() {
      return this._persistence?.status || null;
    },
    recoverConflictedBoardAsCopy() {
      return this._ensurePersistenceService().recoverConflictAsCopy();
    },
    getBoardId() {
      return this._persistence?.boardId || null;
    },
    _ensurePersistenceService() {
      if (this._persistence) return this._persistence;
      this._persistence = new BoardPersistenceService({
        repository: this._boardRepository = new IndexedDbBoardRepository(),
        boardObjectPolicy: this._boardObjectPolicy,
        getCanvas: () => this.canvas,
        buildFormula: (spec) => this._buildFormulaFromSemanticSpec(spec),
        resetHistory: () => {
          this._resetHistory();
          // Loaded AUTO ink and graph surfaces belong to the destination board theme.
          this.syncAutoInk(this.boardThemeConfig);
        },
        suspendHistory: (flag) => this._boardHistory.setSuspended(flag),
        isDocumentStable: () => this._isBoardInteractionStable(),
        onActiveBoardChanged: (board) => this.$emit('active-board-changed', board),
        onStatusChanged: (status) => this.$emit('persistence-status', status),
        lifecycle: this._boardLifecycle,
      });
      return this._persistence;
    },
    getBoardController(context) {
      if (!context) return this._ensureBoardController('local_agent');
      const guard = context.guard || (() => {
        if (context.signal?.aborted || Date.now() >= context.expiresAtMs)
          throw Object.assign(new Error('Plot request expired.'), { code: 'command_timeout' });
      });
      const buildPlot = this._plotRenderCoordinator.forRequest({ ...context, guard });
      return this._ensureBoardController('local_agent', guard, undefined, buildPlot);
    },
    getBoardDocumentCommands() {
      if (this._documentCommands) return this._documentCommands;
      this._ensurePersistenceService();
      this._documentCommands = new BoardDocumentCommandService({
        repository: this._boardRepository,
        boardObjectPolicy: this._boardObjectPolicy,
        lifecycle: this._boardLifecycle,
        getActiveBoardId: () => this.getBoardId(),
        getActiveRevision: () => this._persistence?.revision ?? null,
        getActiveChangeVersion: () => this._persistence?.changeVersion ?? null,
        getActiveCommitSequence: () => this._boardHistory.committedSequence(),
        flushActiveThrough: version => this._ensurePersistenceService().flushThrough(version),
        getActiveController: (guard, buildFormula, interactionChannel, buildPlot) =>
          this._ensureBoardController(interactionChannel, guard, buildFormula, buildPlot),
        plotRenderCoordinator: this._plotRenderCoordinator,
        buildFormula: (spec) => buildFormulaFromSemanticSpec(spec, {
          defaultInk: this.boardThemeConfig.defaultInk,
          render: (args) => this._formulaRenderer.render(args),
        }),
        prepareCreatedObject: (object) => this._applyBoardDefaultInkToObjectTree(object),
        prepareUpdatedObject: (object) => this._syncObjectAutoInk(object, this.boardThemeConfig),
        onCommittedOperation: (effect, interactionChannel) =>
          this._boardAnalytics.record(effect, { interactionChannel }),
      });
      return this._documentCommands;
    },
    getBoardWorkspace() {
      if (!this._boardWorkspace) {
        this._boardWorkspace = new BoardWorkspaceService(this._ensurePersistenceService());
      }
      return this._boardWorkspace;
    },
    _ensureBoardController(interactionChannel = 'local_agent', commitGuard, boundedBuildFormula, boundedBuildPlot) {
      if (!commitGuard && this._boardControllers.has(interactionChannel)) return this._boardControllers.get(interactionChannel);
      const controller = new BoardController({
        getCanvas: () => this.canvas,
        boardObjectPolicy: this._boardObjectPolicy,
        buildFormula: boundedBuildFormula || ((spec) => this._buildFormulaFromSemanticSpec(spec)),
        buildPlot: boundedBuildPlot,
        pushHistoryCommand: (command) => this._boardHistory.record(command),
        runWithoutHistory: (callback) => this._boardHistory.runSuspended(callback),
        prepareCreatedObject: (object) => {
          this._applyBoardDefaultInkToObjectTree(object);
          applySelectionObjectChrome(object, selectionObjectChromeForBoard(this.boardTheme));
        },
        afterMutation: () => this.refreshSelectionPanel(),
        prepareUpdatedObject: (object) => this._syncObjectAutoInk(object, this.boardThemeConfig),
        isMutationStable: () => this.sessionReady && this._isBoardInteractionStable(),
        getBoardId: () => this.getBoardId(),
        getLayoutSafeArea: () => workspaceSafeArea(this.canvas, this.$el.closest("#app")),
        onCommittedOperation: (effect) => this._boardAnalytics.record(effect, { interactionChannel }),
        lifecycle: this._boardLifecycle,
        commitGuard,
      });
      if (!commitGuard) this._boardControllers.set(interactionChannel, controller);
      return controller;
    },
    _recordUiOperation(effect) {
      this._boardAnalytics.record(effect, { interactionChannel: 'ui' });
    },
    _presentAfterUiCommit(present) {
      try { present(); } catch (error) {
        console.error('Board presentation failed after commit.', error);
      }
    },
    /** Immutable, read-only interaction flags for the local visual capture bridge. */
    readInteractionState() {
      return {
        pan: Boolean(this._panGesture?.isActive()),
        shape: Boolean(this._shapeGesture?.isActive()),
        pencil: Boolean(this._pencilGesture),
        transform: Boolean(this._pendingTransform),
        textEdit: this.textEditor.visible,
        formulaRender: this._pendingFormulaRenders > 0,
      };
    },
    _isBoardInteractionStable() {
      if (!this.canvas) return false;
      if (this._shapeGesture?.isActive() || this._pencilGesture) return false;
      if (this.textEditor.visible || this._pendingTransform) return false;
      return !this.canvas.getActiveObject()?.isEditing;
    },

    async bootstrapPersistence({ adoptCurrent = false } = {}) {
      if (this._persistenceBootstrapped || !this.canvas) return null;
      const persistence = this._ensurePersistenceService();
      const record = adoptCurrent
        ? await persistence.adoptCurrentCanvasAsNewBoard()
        : await persistence.bootstrap();
      this._persistenceBootstrapped = true;
      this.refreshSelectionPanel();
      return record;
    },
    /** A consistent, non-mutating snapshot of the current saved board. */
    captureBoardDocument() {
      if (!this._persistenceBootstrapped || !this._isBoardInteractionStable()) {
        throw new Error('Finish editing before sharing this board.');
      }
      return this._ensurePersistenceService().serializeCurrent();
    },
    /** Open a complete shared board as a new local saved document. */
    async bootstrapSharedBoard(document) {
      if (this._persistenceBootstrapped || !this.canvas) throw new Error('Board is already loaded.');
      const record = await this._ensurePersistenceService().importSharedBoard(document);
      this._persistenceBootstrapped = true;
      this.refreshSelectionPanel();
      return record;
    },
    async flushPersistence() {
      return this._persistence?.flush();
    },
    fitToContainer(canvas) {
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
    },
    setBackgroundPattern() {
      this.canvas.backgroundColor = createBoardGridPattern(this.boardThemeConfig);
      this.canvas.renderAll();
    },
    /**
     * Recolor every object authored with the board default ink to the given board
     * theme. Objects without the AUTO ink mode (explicit user colors, imported
     * documents) are left untouched, and no history entry is pushed.
     * Walks into permanent Groups (and ActiveSelection) so stamp kits follow theme.
     */
    _syncObjectAutoInk(object, config) {
      syncObjectAutoInk(object, config, {
        formulaRenderer: this._formulaRenderer,
        objectPolicy: this._boardObjectPolicy,
      });
    },
    syncAutoInk(config) {
      const apply = (object) => {
        if (!object) return;
        if (this._boardObjectPolicy.isBoardGroup(object)
          || this._boardObjectPolicy.isActiveSelection(object)) {
          object.getObjects().forEach(apply);
          return;
        }
        this._syncObjectAutoInk(object, config);
      };
      this.canvas.forEachObject(apply);
    },
    markPathInk({ path }) {
      if (!path) return;
      path.mathboardInkMode = this.inkMode;
    },
    configureObjectHitTesting({ target }) {
      // Formulas, plots and text retain their bounding-box editing behavior.
      if (this._boardObjectPolicy.isPath(target)
        || this._boardObjectPolicy.isShape(target)
        || this._boardObjectPolicy.isBoardGroup(target)) {
        target.perPixelTargetFind = true;
      }
    },
    applyBrushColor() {
      if (this.canvas?.freeDrawingBrush) {
        this.canvas.freeDrawingBrush.color = this.activeInk;
      }
    },
    createEvents() {
      CANVAS_EVENTS.forEach((event) => {
        const vueEvent = event.replace(/:/g, '-');
        this.canvas.on(event, (e) => this.$emit(vueEvent, e));
      });
    },
    updateCanvasSize() {
      if (!this.canvas || !this.$refs.boardRoot) return;
      // Measure the actual drawing viewport; pinning may resize it without window.resize.
      const { width, height } = this.$refs.boardRoot.getBoundingClientRect();
      const nextWidth = Math.max(1, Math.round(width));
      const nextHeight = Math.max(1, Math.round(height));
      const previousWidth = this.canvas.getWidth();
      if (previousWidth === nextWidth && this.canvas.getHeight() === nextHeight) {
        this._repositionTextEditor();
        return;
      }
      this.windowWidth = nextWidth;
      this.windowHeight = nextHeight;
      // Fabric 7 removed setWidth/setHeight; use setDimensions.
      this.canvas.setDimensions({ width: nextWidth, height: nextHeight });
      if (nextWidth !== previousWidth && (this.sidebarPinned || this._wasSidebarPinned)) {
        // Keep the same scene point at the horizontal center as the usable
        // viewport grows/shrinks. Scene objects, zoom and history stay intact.
        const vpt = this.canvas.viewportTransform.slice();
        vpt[4] += (nextWidth - previousWidth) / 2;
        this.canvas.setViewportTransform(vpt);
      }
      this._wasSidebarPinned = this.sidebarPinned;
      this.canvas.renderAll();
      this.canvas.calcOffset();
      this._repositionTextEditor();
      this.refreshSelectionPanel();
    },
    getWindowWidth() {
      this.updateCanvasSize();
    },
    getWindowHeight() {
      this.updateCanvasSize();
    },
    setObjectsSelectable(selectable) {
      this.canvas.forEachObject((obj) => {
        obj.selectable = selectable;
      });
    },
    setCursor(cursor, hover = cursor) {
      this.canvas.defaultCursor = cursor;
      this.canvas.hoverCursor = hover;
      if (cursor === CURSOR_TYPES.grabbing) {
        this.canvas.setCursor(cursor);
      }
    },
    applyToolCursor(tool) {
      if (!this.canvas) return;
      if (tool === 'pan') {
        if (!this._panGesture?.isActive()) this.setCursor(CURSOR_TYPES.grab);
        return;
      }
      if (tool === 'pencil' || tool === 'shapes') {
        this.canvas.freeDrawingCursor = CURSOR_TYPES.crosshair;
        this.setCursor(CURSOR_TYPES.crosshair);
        return;
      }
      if (tool === 'font') {
        this.setCursor(CURSOR_TYPES.text);
        return;
      }
      if (tool === 'formula' || tool === 'graph') {
        this.setCursor(CURSOR_TYPES.crosshair);
        return;
      }
      this.setCursor(CURSOR_TYPES.default, CURSOR_TYPES.move);
    },
    /**
     * Selection outline and handles follow the board theme. Object ink is not
     * part of this patch, and the command log is not touched.
     */
    applySelectionChrome() {
      if (!this.canvas) return;
      const chrome = selectionChromeForBoard(this.boardTheme);
      const {
        selectionColor,
        selectionBorderColor,
        selectionLineWidth,
        selectionDashArray,
      } = chrome;
      const objectChrome = selectionObjectChromeForBoard(this.boardTheme);
      Object.assign(InteractiveFabricObject.ownDefaults, objectChrome);
      this.canvas.selectionColor = selectionColor;
      this.canvas.selectionBorderColor = selectionBorderColor;
      this.canvas.selectionLineWidth = selectionLineWidth;
      this.canvas.selectionDashArray = selectionDashArray;

      this._boardHistory.setSuspended(true);
      try {
        this.canvas.forEachObject((obj) => applySelectionObjectChrome(obj, objectChrome));
        const active = this.canvas.getActiveObject();
        if (active?.isType?.("ActiveSelection")) {
          applySelectionObjectChrome(active, objectChrome);
        }
      } finally {
        this._boardHistory.setSuspended(false);
      }
      this.canvas.requestRenderAll();
    },
    _panelAllowed() {
      if (this.selectionPanelSuspended || this._selectionGesture || this._panGesture?.isActive()) return false;
      return this.selectedTool === "select" || this.selectedTool === "pan";
    },
    _hideSelectionPanel() {
      if (!this.selectionPanel.visible) return;
      this.selectionPanel = {
        ...this.selectionPanel,
        visible: false,
        actions: [],
        textStyle: null,
      };
    },
    _selectionClientBox(active) {
      const canvasEl = this.canvas?.upperCanvasEl;
      if (!active || !canvasEl) return null;
      const scene = sceneBoxToViewport(active.getBoundingRect(), this.canvas.viewportTransform);
      if (!scene) return null;
      const bounds = canvasEl.getBoundingClientRect();
      const logicalW = this.canvas.getWidth() || bounds.width;
      const logicalH = this.canvas.getHeight() || bounds.height;
      const scaleX = logicalW ? bounds.width / logicalW : 1;
      const scaleY = logicalH ? bounds.height / logicalH : 1;
      return {
        left: bounds.left + scene.left * scaleX,
        top: bounds.top + scene.top * scaleY,
        width: scene.width * scaleX,
        height: scene.height * scaleY,
      };
    },
    refreshSelectionPanel() {
      if (!this.canvas || !this._panelAllowed()) {
        this._hideSelectionPanel();
        return;
      }
      const active = this.canvas.getActiveObject();
      if (!active || active.isEditing) {
        this._hideSelectionPanel();
        return;
      }
      const meta = selectionMeta(active);
      const overlay = this.$refs.selectionOverlay;
      const client = this._selectionClientBox(active);
      if (!meta.hasSelection || !overlay || !client) {
        this._hideSelectionPanel();
        return;
      }
      const overlayBounds = overlay.getBoundingClientRect();
      const position = selectionPanelPosition({
        frame: {
          left: client.left - overlayBounds.left,
          top: client.top - overlayBounds.top,
          width: client.width,
          height: client.height,
        },
        viewport: { left: 0, top: 0, width: overlayBounds.width, height: overlayBounds.height },
        panel: panelSize(meta.actions.length),
      });
      if (!position) {
        this._hideSelectionPanel();
        return;
      }
      const next = {
        visible: true,
        x: position.x,
        y: position.y,
        placement: position.placement,
        selectionType: meta.selectionType,
        selectionCount: meta.selectionCount,
        actions: meta.actions,
        textStyle: meta.selectionType === 'text'
          ? { fontFamily: active.fontFamily || 'Arial', fontSize: active.fontSize || 32 }
          : null,
      };
      const prev = this.selectionPanel;
      const same = prev.visible === next.visible
        && prev.x === next.x
        && prev.y === next.y
        && prev.placement === next.placement
        && prev.selectionType === next.selectionType
        && prev.selectionCount === next.selectionCount
        && prev.actions.join() === next.actions.join()
        && prev.textStyle?.fontFamily === next.textStyle?.fontFamily
        && prev.textStyle?.fontSize === next.textStyle?.fontSize;
      if (!same) this.selectionPanel = next;
    },
    _clearGeometryEditing() {
      const previous = this._geometryEditing;
      if (!previous) return;
      const { object, controls, hadOwnControls, hasBorders } = previous;
      if (hadOwnControls) object.controls = controls;
      else delete object.controls;
      object.hasBorders = hasBorders;
      // Fabric keeps cached hit regions (oCoords) keyed by the control names.
      // Restore those regions together with the original controls.
      object.setCoords();
      this._geometryEditing = null;
      // The old endpoint controls may still be painted on the upper canvas.
      // Keep visual controls and hit regions in sync immediately.
      this.canvas?.requestRenderAll();
    },
    _syncGeometryEditing() {
      const active = this.canvas?.getActiveObject();
      // Line and Arrow share the controls; only their intrinsic geometry differs.
      const adapter = active?.isType?.('Line') ? lineGeometryAdapter
        : active?.mathboardShapeType === 'arrow' ? arrowGeometryAdapter : null;
      const editable = this.selectedTool === 'select'
        && adapter
        && this.canvas.getObjects().includes(active)
        && this.canvas.getActiveObjects().length === 1 ? active : null;
      if (this._geometryEditing?.object === editable) return;
      this._clearGeometryEditing();
      if (!editable) return;
      this._geometryEditing = {
        object: editable,
        controls: editable.controls,
        hadOwnControls: Object.prototype.hasOwnProperty.call(editable, 'controls'),
        hasBorders: editable.hasBorders,
      };
      editable.controls = geometryControls(adapter);
      editable.hasBorders = false;
      // Rebuild oCoords before the next hit test: stale native keys crash findControl.
      editable.setCoords();
      this.canvas.requestRenderAll();
    },
    onSelectionChanged() {
      // Preserve PR #85: ActiveSelection is a transient wrapper, not a canvas object.
      // Apply native selection chrome (including side-control visibility) on selection.
      const active = this.canvas?.getActiveObject();
      if (active) {
        applySelectionObjectChrome(active, selectionObjectChromeForBoard(this.boardTheme));
      }
      this._syncGeometryEditing();
      this.emitSelectionColor();
      this.refreshSelectionPanel();
    },
    onSelectionCleared() {
      this._syncGeometryEditing();
      this.refreshSelectionPanel();
    },
    onPencilPointerDown() {
      if (this.canvas.isDrawingMode) this._pencilGesture = true;
    },
    onSelectionPointerUp() {
      this._pencilGesture = false;
      // Fabric starts a transform before it knows whether the pointer will move.
      // A click (including Formula double-click) has no object:modified event.
      this._pendingTransform = null;
      if (!this._selectionGesture) return;
      this._selectionGesture = false;
      this.refreshSelectionPanel();
    },
    onSelectionAction(actionId) {
      if (!this._boardLifecycle.isReady()) return;
      if (actionId === ACTION_DELETE) {
        this.deleteSelection();
        this.$nextTick(() => this._focusBoard());
        return;
      }
      if (actionId === ACTION_DUPLICATE) {
        this.duplicateSelection();
        return;
      }
      if (actionId === ACTION_GROUP) {
        this.groupSelection();
        return;
      }
      if (actionId === ACTION_UNGROUP) {
        this.ungroupSelection();
        return;
      }
      if (actionId === ACTION_EDIT) this.editSelection();
    },
    async onTextStyle(patch) {
      if (this.textEditor.visible) {
        const editor = this.$refs.richTextEditor;
        const inlineStyleKeys = Object.keys(patch);
        if (inlineStyleKeys.length > 0
          && inlineStyleKeys.every(key => ['fontFamily', 'fontSize'].includes(key))
          && editor?.hasTextSelection()) {
          return editor.setTextStyle(patch);
        }
        if ('fontFamily' in patch) editor?.clearInlineFontFamilies();
        const style = { ...this.textEditor.style, ...patch };
        if ('fill' in patch && !patch.fill) style.fill = this.boardThemeConfig.defaultInk;
        this.textEditor.style = style;
        this.textEditor.inkMode = patch.mathboardInkMode || this.textEditor.inkMode;
        this._emitTextEditorState();
        return true;
      }
      const active = this.canvas?.getActiveObject();
      if (!this._boardLifecycle.isReady() || !active || active.isEditing
        || !this.canvas.getObjects().includes(active)
        || this._boardObjectPolicy.kindOf(active) !== 'text') return false;
      try {
        if ('fontFamily' in patch && active.textDocument) {
          patch = { ...patch, textDocument: withoutInlineFontFamilies(toRaw(active.textDocument)) };
        }
        await this._ensureBoardController('ui').update(getMathBoardObjectId(active), patch);
        this.refreshSelectionPanel();
        return true;
      } catch (error) {
        console.error('Text formatting failed', error);
        return false;
      }
    },
    _focusBoard() {
      const root = this.$refs.boardRoot;
      if (!root || typeof root.focus !== "function") return;
      if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1");
      root.focus({ preventScroll: true });
    },
    selectAll() {
      if (!this.canvas) return false;
      // toRaw: shapes assigned through data() may be Vue proxies; Fabric's
      // ActiveSelection layout uses === on group membership and mis-transforms
      // proxied objects (visible jump on Cmd/Ctrl+A).
      const objects = this.canvas.getObjects().map((object) => toRaw(object));
      if (!objects.length) return false;

      this.canvas.discardActiveObject();
      if (objects.length === 1) {
        this.canvas.setActiveObject(objects[0]);
      } else {
        this.canvas.setActiveObject(new ActiveSelection(objects, { canvas: this.canvas }));
      }
      this.canvas.requestRenderAll();
      this.refreshSelectionPanel();
      return true;
    },
    async duplicateSelection() {
      const changed = await this._selectionMutations.duplicate();
      if (changed) this.refreshSelectionPanel();
      return changed;
    },
    editSelection() {
      const active = this.canvas?.getActiveObject();
      if (this._boardObjectPolicy.isPlot(active)) { this.requestPlotEdit(active); return; }
      if (this._boardObjectPolicy.isText(active)) { this.openTextEditor(active); return; }
      if (!active || active.isEditing || !this._boardObjectPolicy.isFormula(active)) return;
      this.$emit("edit-formula", {
        latex: active.latex,
        position: { x: active.left, y: active.top },
        fabricObject: active,
      });
    },
    _textEditorPosition({ point, object, width }) {
      const element = this.canvas?.upperCanvasEl;
      if (!element || !this.canvas) return null;
      const bounds = element.getBoundingClientRect();
      const scaleX = bounds.width / (this.canvas.getWidth() || bounds.width || 1);
      const scaleY = bounds.height / (this.canvas.getHeight() || bounds.height || 1);
      const [va, vb, vc, vd, ve, vf] = this.canvas.viewportTransform;
      const matrix = object?.calcTransformMatrix?.() || [1, 0, 0, 1, point.x, point.y];
      const [a, b, c, d, e, f] = matrix;
      const localX = object ? -object.width / 2 : 0;
      const localY = object ? -object.height / 2 : 0;
      const sceneX = a * localX + c * localY + e;
      const sceneY = b * localX + d * localY + f;
      const cssMatrix = [
        (va * a + vc * b) * scaleX,
        (vb * a + vd * b) * scaleY,
        (va * c + vc * d) * scaleX,
        (vb * c + vd * d) * scaleY,
        bounds.left + (va * sceneX + vc * sceneY + ve) * scaleX,
        bounds.top + (vb * sceneX + vd * sceneY + vf) * scaleY,
      ];
      return {
        left: 0,
        top: 0,
        width: `${width}px`,
        transform: `matrix(${cssMatrix.join(',')})`,
        transformOrigin: 'top left',
      };
    },
    _repositionTextEditor() {
      if (!this.textEditor.visible) return;
      const object = this._textEditorTarget
        && this.canvas?.getObjects().includes(this._textEditorTarget)
        ? this._textEditorTarget : null;
      const point = this._textEditorAnchor || { x: 0, y: 0 };
      const position = this._textEditorPosition({ point, object, width: this.textEditor.width });
      if (position) this.textEditor.position = position;
    },
    _suppressTextEditorTarget() {
      const object = this._textEditorTarget;
      if (!object || !this.canvas?.getObjects().includes(object)) return;
      this._textEditorTargetVisibility = {
        object,
        visible: object.visible,
        hasBorders: object.hasBorders,
        hasControls: object.hasControls,
      };
      object.set({ visible: false, hasBorders: false, hasControls: false });
      object.dirty = true;
      this.canvas.requestRenderAll();
    },
    _restoreTextEditorTarget() {
      const target = this._textEditorTargetVisibility;
      this._textEditorTargetVisibility = null;
      if (!target || !this.canvas?.getObjects().includes(target.object)) return;
      target.object.set({
        visible: target.visible,
        hasBorders: target.hasBorders,
        hasControls: target.hasControls,
      });
      target.object.dirty = true;
      this.canvas.requestRenderAll();
    },
    _emitTextEditorState() {
      this.$emit('text-editor-state', {
        open: this.textEditor.visible,
        creating: this.textEditor.creating,
        style: this.textEditor.visible ? { ...this.textEditor.style } : null,
        formatState: { ...this.textEditor.formatState },
      });
    },
    _openTextEditor({ point = null, object = null } = {}) {
      if (!this._boardLifecycle.isReady() || this.textEditor.visible) return false;
      const creating = !object;
      if (creating && (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y))) return false;
      let document = emptyEditorDocument();
      let style = {
        ...DEFAULT_TEXT_STYLE,
        ...(creating ? this.newTextStyle : {}),
        fontWeight: 400,
        fontStyle: 'normal',
        underline: false,
        linethrough: false,
        overline: false,
        lineHeight: 1.25,
        charSpacing: 0,
        textAlign: 'left',
        fill: this.activeInk,
      };
      let width = RICH_TEXT_DEFAULT_WIDTH;
      let inkMode = this.inkMode;

      if (!creating) {
        if (!this._boardObjectPolicy.isText(object) || !this.canvas.getObjects().includes(object)) return false;
        let semantic;
        try {
          semantic = readSemanticBoardObject(object, { boardObjectPolicy: this._boardObjectPolicy });
        } catch (error) {
          console.error('Text could not be opened for editing.', error);
          return false;
        }
        document = isStructuredTextDocument(semantic.textDocument)
          ? textDocumentToEditorDocument(semantic.textDocument)
          : legacyTextToEditorDocument(semantic.text);
        style = {
          fontSize: semantic.fontSize ?? DEFAULT_TEXT_STYLE.fontSize,
          fontFamily: semantic.fontFamily || DEFAULT_TEXT_STYLE.fontFamily,
          fontWeight: semantic.fontWeight ?? 400,
          fontStyle: semantic.fontStyle || 'normal',
          underline: semantic.underline === true,
          linethrough: semantic.linethrough === true,
          overline: semantic.overline === true,
          lineHeight: semantic.lineHeight ?? 1.25,
          charSpacing: semantic.charSpacing ?? 0,
          textAlign: semantic.textAlign || 'left',
          fill: semantic.fill || this.boardThemeConfig.defaultInk,
        };
        const existingWidth = semantic.width ?? (object.isType?.('Textbox') ? object.width : RICH_TEXT_DEFAULT_WIDTH);
        width = Number.isFinite(existingWidth) && existingWidth > 0 ? existingWidth : RICH_TEXT_DEFAULT_WIDTH;
        inkMode = semantic.mathboardInkMode || INK_MODE_AUTO;
        point = { x: object.left, y: object.top };
      }

      const position = this._textEditorPosition({ point, object, width });
      if (!position) return false;
      const initialMarks = creating
        ? { bold: Boolean(this.newTextMarks.bold), italic: Boolean(this.newTextMarks.italic), underline: Boolean(this.newTextMarks.underline) }
        : { bold: false, italic: false, underline: false };
      this._textEditorTarget = object ? toRaw(object) : null;
      this._textEditorAnchor = point ? { x: point.x, y: point.y } : null;
      this.textEditor = {
        ...this.textEditor,
        visible: true,
        session: this.textEditor.session + 1,
        content: document,
        initialContent: structuredClone(document),
        style,
        initialStyle: { ...style },
        position,
        width,
        inkMode,
        initialInkMode: inkMode,
        initialMarks,
        formatState: { ...initialMarks },
        creating,
        busy: false,
      };
      if (creating) {
        this.canvas.discardActiveObject();
        trackEvent(ANALYTICS_EVENTS.TEXT_CREATION_STARTED);
        this.$emit('text-creation-started');
      } else {
        this._suppressTextEditorTarget();
        this._hideSelectionPanel();
        trackEvent(ANALYTICS_EVENTS.TEXT_EDIT_STARTED);
      }
      this._emitTextEditorState();
      return true;
    },
    openTextEditor(object) {
      return this._openTextEditor({ object: toRaw(object) });
    },
    openTextEditorAt(point) {
      return this._openTextEditor({ point });
    },
    onTextFormatState(formatState) {
      this.textEditor.formatState = { ...formatState };
      this._emitTextEditorState();
    },
    toggleTextFormat(name) {
      return this.$refs.richTextEditor?.toggleMark(name) || false;
    },
    finishTextEditing() {
      this.$refs.richTextEditor?.confirm();
    },
    async confirmTextEditing(editorDocument) {
      if (!this.textEditor.visible || this.textEditor.busy) return false;
      this.textEditor.busy = true;
      const creating = this.textEditor.creating;
      const target = this._textEditorTarget;
      const anchor = this._textEditorAnchor;
      const width = this.textEditor.width;
      const style = { ...this.textEditor.style };
      const inkMode = this.textEditor.inkMode;
      const reopen = async () => {
        this.textEditor.visible = true;
        this.textEditor.busy = false;
        this._emitTextEditorState();
        await this.$nextTick();
        this.$refs.richTextEditor?.focus();
      };

      let textDocument;
      let text;
      let currentEditorDocument;
      try {
        currentEditorDocument = editorDocument
          || this.$refs.richTextEditor?.getJSON()
          || emptyEditorDocument();
        this.textEditor.content = currentEditorDocument;
        textDocument = textDocumentFromEditorDocument(
          currentEditorDocument,
        );
        text = textDocumentToPlainText(textDocument);
      } catch (error) {
        console.error('Text content is invalid.', error);
        await reopen();
        return false;
      }

      const contentUnchanged = JSON.stringify(currentEditorDocument)
        === JSON.stringify(this.textEditor.initialContent);
      const styleUnchanged = JSON.stringify(style) === JSON.stringify(this.textEditor.initialStyle);
      const inkUnchanged = inkMode === this.textEditor.initialInkMode;
      if (!creating && target && contentUnchanged && styleUnchanged && inkUnchanged) {
        this.textEditor.visible = false;
        this.textEditor.busy = false;
        await this.$nextTick();
        this._restoreTextEditorTarget();
        this._textEditorTarget = null;
        this._textEditorAnchor = null;
        this._emitTextEditorState();
        this.refreshSelectionPanel();
        this.$emit('text-editing-completed', { created: false });
        return true;
      }

      this.textEditor.visible = false;
      this._emitTextEditorState();
      try {
        const controller = this._ensureBoardController('ui');
        if (!text.trim()) {
          if (creating) {
            trackEvent(ANALYTICS_EVENTS.TEXT_CREATION_CANCELLED);
          } else if (target && this.canvas.getObjects().includes(target)) {
            await controller.delete(getMathBoardObjectId(target));
          }
        } else {
          const content = {
            text,
            textDocument,
            width,
            ...style,
            mathboardInkMode: inkMode,
          };
          if (creating) {
            await controller.create({
              type: 'text',
              ...content,
              left: anchor.x,
              top: anchor.y,
              originX: 'left',
              originY: 'top',
            }, { select: true });
          } else {
            await controller.update(getMathBoardObjectId(target), content, { select: true });
          }
        }
      } catch (error) {
        console.error('Text could not be saved.', error);
        await reopen();
        return false;
      }

      this._textEditorTarget = null;
      this._restoreTextEditorTarget();
      this._textEditorAnchor = null;
      this.textEditor.busy = false;
      this.canvas.requestRenderAll();
      this.refreshSelectionPanel();
      this.$emit('text-editing-completed', { created: creating });
      return true;
    },
    isBoardEmpty() {
      return !this.canvas || this.canvas.getObjects().length === 0;
    },
    _viewportCenterScenePoint() {
      const vpt = this.canvas.viewportTransform;
      const width = this.canvas.getWidth();
      const height = this.canvas.getHeight();
      return {
        x: (width / 2 - vpt[4]) / vpt[0],
        y: (height / 2 - vpt[5]) / vpt[3],
      };
    },
    async _buildFormulaFromSemanticSpec(spec) {
      return buildFormulaFromSemanticSpec(spec, {
        defaultInk: this.boardThemeConfig.defaultInk,
        render: ({ latex, position, ink, padding }) => this._buildFormulaObject({ latex, ink, padding }, position),
      });
    },
    async _materializeStamp(encoded) {
      const doc = decodeStampString(encoded);
      return materializeStampDocument(doc, {
        buildFormula: (spec) => this._buildFormulaFromSemanticSpec(spec),
      });
    },
    _wrapAsStampGroup(objects) {
      // A Formula may be implemented as a Fabric Group; only semantic Board Groups
      // count as an existing Stamp wrapper.
      const root = resolveStampRoot(objects, {
        isBoardGroup: (object) => this._boardObjectPolicy.isBoardGroup(object),
        wrap: (members) => new Group(members, {
          subTargetCheck: false,
          interactive: false,
        }),
      });

      // A formula-only Stamp has a technical wrapper Group. Fabric does not include
      // child padding in the parent's selection box, so mirror the Formula runtime
      // padding onto the root without persisting it in the Stamp payload.
      if (this._boardObjectPolicy.isBoardGroup(root)) {
        const members =
          typeof root.getObjects === "function" ? root.getObjects() : [];
        if (
          members.length === 1
          && this._boardObjectPolicy.isFormula(members[0])
        ) {
          root.set("padding", members[0].padding ?? 0);
        }
      }

      return root;
    },
    _placeGroupAtViewportCenter(group) {
      const center = this._viewportCenterScenePoint();
      group.set({
        left: center.x,
        top: center.y,
        originX: "center",
        originY: "center",
      });
      group.setCoords();
    },
    /**
     * Native kits mark ink as AUTO. Apply the board default ink so stamps
     * follow the theme Main color instead of baked placeholder hex values.
     * Explicit FIXED colors from imported stamps are left alone.
     */
    _applyBoardDefaultInkToObjectTree(root) {
      if (!root) return;
      const ink = this.boardThemeConfig.defaultInk;
      const walk = (object) => {
        if (!object) return;

        if (this._boardObjectPolicy.isPlot(object)) {
          object.applyTheme(this.boardThemeConfig);
          return;
        }
        if (this._boardObjectPolicy.isFormula(object)) {
          if (object.mathboardInkMode !== INK_MODE_FIXED) {
            object.mathboardInkMode = INK_MODE_AUTO;
            this._formulaRenderer.syncInk(object, this.boardThemeConfig);
          }
          return;
        }

        if (this._boardObjectPolicy.isText(object)) {
          if (object.mathboardInkMode !== INK_MODE_FIXED && typeof object.applyInk === 'function') {
            object.mathboardInkMode = INK_MODE_AUTO;
            object.applyInk(ink);
          }
          return;
        }

        if (this._boardObjectPolicy.isBoardGroup(object)) {
          const members = typeof object.getObjects === "function" ? object.getObjects() : [];
          members.forEach(walk);
          return;
        }

        if (object.mathboardInkMode === INK_MODE_FIXED) return;

        const extended = extendedShapeInkPatch(object, ink);
        if (extended) {
          object.set({ ...extended, mathboardInkMode: INK_MODE_AUTO });
          return;
        }
        if (object.isType?.(...STROKE_INK_TYPES)) {
          const patch = { stroke: ink, mathboardInkMode: INK_MODE_AUTO };
          if (
            object.isType("Circle")
            && object.fill
            && object.fill !== "transparent"
          ) {
            patch.fill = ink;
          }
          object.set(patch);
          return;
        }
        if (object.isType?.(...FILL_INK_TYPES)) {
          object.set({ fill: ink, mathboardInkMode: INK_MODE_AUTO });
        }
      };
      walk(root);
    },
    /**
     * Insert a stamp without clearing the board. One history `add` for the group.
     * @returns {Promise<{ ok: true, group: object } | { ok: false, message: string }>}
     */
    async insertStamp(encoded) {
      if (!this.canvas || !this._boardLifecycle.isReady()) {
        return { ok: false, message: "Board is not ready." };
      }
      const canvas = this.canvas;
      const lease = this._boardLifecycle.capture();
      let objects;
      try {
        objects = await this._materializeStamp(encoded);
      } catch (error) {
        const message = error instanceof StampError
          ? error.message
          : "Could not recreate stamp objects.";
        console.error("insertStamp failed", error);
        return { ok: false, message };
      }
      if (this.canvas !== canvas || !this._boardLifecycle.assertCurrent(lease)) {
        return { ok: false, message: "Board is not ready." };
      }

      const group = this._wrapAsStampGroup(objects);
      regenerateMathBoardObjectIds(group);
      this._applyBoardDefaultInkToObjectTree(group);
      this._placeGroupAtViewportCenter(group);
      this.canvas.add(group);
      this.canvas.setActiveObject(group);
      if (!this._recordAdd(group)) return { ok: false, message: "Stamp could not be committed." };
      this._recordUiOperation({ kind: 'create', objectKinds: ['stamp'] });
      this._presentAfterUiCommit(() => {
        this.canvas.requestRenderAll();
        this.refreshSelectionPanel();
      });
      return { ok: true, group };
    },
    _resetHistory() {
      this._boardHistory.reset();
      this._pendingTransform = null;
    },
    _clearBoardContents() {
      if (!this.canvas) return;
      this.canvas.discardActiveObject();
      const objects = this.canvas.getObjects().slice();
      this._boardHistory.setSuspended(true);
      try {
        objects.forEach((object) => this.canvas.remove(object));
      } finally {
        this._boardHistory.setSuspended(false);
      }
      this._resetHistory();
      this.refreshSelectionPanel();
    },
    /**
     * Clear the board, reset history, then insert a stamp (template / URL).
     * Materializes before clearing so a failed stamp leaves the board intact.
     */
    async bootstrapFromStamp(encoded) {
      if (!this.canvas || !this._boardLifecycle.isReady()) {
        return { ok: false, message: "Board is not ready." };
      }
      return this._boardLifecycle.transition(async (token) => {
        const canvas = this.canvas;
        let objects;
        try {
          objects = await this._materializeStamp(encoded);
        } catch (error) {
          const message = error instanceof StampError
            ? error.message
            : "Could not recreate stamp objects.";
          console.error("bootstrapFromStamp failed", error);
          return { ok: false, message };
        }
        if (this.canvas !== canvas || !this._boardLifecycle.assertTransition(token)) {
          return { ok: false, message: "Board is not ready." };
        }

        this._clearBoardContents();
        const group = this._wrapAsStampGroup(objects);
        regenerateMathBoardObjectIds(group);
        this._applyBoardDefaultInkToObjectTree(group);
        this._placeGroupAtViewportCenter(group);
        this.canvas.add(group);
        this.canvas.setActiveObject(group);
        if (!this._recordAdd(group, { transitionToken: token })) {
          return { ok: false, message: "Stamp could not be committed." };
        }
        this._recordUiOperation({ kind: 'create', objectKinds: ['stamp_template'] });
        this._presentAfterUiCommit(() => {
          this.canvas.requestRenderAll();
          this.refreshSelectionPanel();
        });
        return { ok: true, group };
      });
    },
    exportSelectionToStamp() {
      if (!this.canvas) {
        throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, "Board is not ready.");
      }
      const active = this.canvas.getActiveObject();
      if (!active) {
        throw new StampError(STAMP_ERROR_CODES.INVALID_SHAPE, "Nothing is selected.");
      }
      const sources = active.isType("ActiveSelection")
        ? active.getObjects().slice()
        : [active];
      return encodeObjectsAsStamp(sources);
    },
    groupSelection() {
      const changed = this._selectionMutations.group();
      if (changed) {
        this._presentAfterUiCommit(() => this.refreshSelectionPanel());
      }
      return changed;
    },
    ungroupSelection() {
      const changed = this._selectionMutations.ungroup();
      if (changed) {
        this._presentAfterUiCommit(() => {
          const objects = this.canvas.getActiveObjects();
          const chrome = selectionObjectChromeForBoard(this.boardTheme);
          objects.forEach((object) => applySelectionObjectChrome(object, chrome));
          this.refreshSelectionPanel();
        });
      }
      return changed;
    },
    enablePanning() {
      this.canvas.isDrawingMode = false;
      this.canvas.selection = false;
      this.setObjectsSelectable(false);
      this.setCursor(CURSOR_TYPES.grab);
      this.canvas.allowTouchScrolling = false;
      this._panGesture.activate();
    },
    disablePanning() {
      this._panGesture.deactivate();
      this.canvas.selection = true;
      this.setObjectsSelectable(true);
      this.canvas.allowTouchScrolling = false;
    },
    enableTextInsertion() {
      this.canvas.isDrawingMode = false;
      this.canvas.selection = true;
      this.setObjectsSelectable(true);
      this.canvas.on('mouse:down', this.requestTextEditor);
    },
    disableTextInsertion() {
      this.canvas.off('mouse:down', this.requestTextEditor);
    },
    requestTextEditor(opt) {
      if (this.selectedTool !== 'font' || opt.target || this.textEditor.visible) return false;
      const point = opt.scenePoint || this.canvas.getScenePoint(opt.e);
      return this.openTextEditorAt(point);
    },
    enableFormulaInsertion() {
      this.canvas.isDrawingMode = false;
      this.canvas.selection = true;
      this.setObjectsSelectable(true);
      this.canvas.on('mouse:down', this.requestFormulaInput);
    },
    disableFormulaInsertion() {
      this.canvas.off('mouse:down', this.requestFormulaInput);
    },
    requestFormulaInput(opt) {
      if (this.selectedTool !== 'formula' || opt.target) return;
      
      const pointer = opt.scenePoint || this.canvas.getScenePoint(opt.e);
      this.$emit('request-formula', { x: pointer.x, y: pointer.y });
    },
    enablePlotInsertion() {
      this.canvas.isDrawingMode = false;
      this.canvas.selection = false;
      this.canvas.discardActiveObject();
      this.setObjectsSelectable(false);
      this.canvas.on('mouse:down', this.requestPlotInput);
      this.canvas.requestRenderAll();
    },
    disablePlotInsertion() {
      this.canvas.off('mouse:down', this.requestPlotInput);
    },
    requestPlotInput(opt) {
      if (this.selectedTool !== 'graph' || (opt.e?.button !== undefined && opt.e.button !== 0)) return;
      const point = opt.scenePoint || this.canvas.getScenePoint(opt.e);
      this.$emit('request-plot', { x: point.x, y: point.y });
    },
    async _buildFormulaObject(formulaData, position) {
      this._pendingFormulaRenders += 1;
      try {
        return await this._formulaRenderer.render({
          latex: formulaData.latex,
          html: formulaData.html,
          position,
          ink: formulaData.ink || this.boardThemeConfig.defaultInk,
          inkIsLight: this.boardThemeConfig.inkIsLight,
          padding: formulaData.padding,
        });
      } catch (error) {
        console.error("Formula rendering failed", error);
        return null;
      } finally {
        this._pendingFormulaRenders -= 1;
      }
    },
    requestPlotEdit(object) {
      this.$emit('edit-plot', { spec: plotSemanticProps(object.plotSpec), id: getMathBoardObjectId(object) });
    },
    async savePlot(spec, id, position) {
      const controller = this._ensureBoardController('ui');
      const props = plotSemanticProps(spec);
      if (id) return controller.update(id, props, { select: true });
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
        throw new Error('Choose a point on the board before inserting a graph.');
      }
      const safe = workspaceSafeArea(this.canvas, this.$el.closest('#app'));
      const zoom = this.canvas.getZoom();
      const scale = Math.min(1, Math.max(0.05, (safe.width - 32) / (spec.frame.width * zoom)),
        Math.max(0.05, (safe.height - 32) / (spec.frame.height * zoom)));
      return controller.create({ type: 'plot', ...props, scaleX: scale, scaleY: scale,
        left: position.x, top: position.y }, { select: true });
    },
    async addFormulaToCanvas(formulaData, position) {
      try {
        await this._ensureBoardController('ui').create({
          type: 'formula',
          latex: formulaData.latex,
          left: position.x,
          top: position.y,
        }, { select: true });
      } catch (error) {
        if (error.code === BOARD_CONTROLLER_ERROR_CODES.FORMULA_RENDER_FAILED) {
          trackEvent(ANALYTICS_EVENTS.FORMULA_RENDER_FAILED, {
            mode: ANALYTICS_FORMULA_MODES.CREATE,
          });
        }
        return false;
      }
      return true;
    },
    async replaceFormula(existing, formulaData) {
      existing = toRaw(existing);
      if (!existing || !this.canvas) return false;
      try {
        await this._ensureBoardController('ui').update(getMathBoardObjectId(existing), {
          latex: formulaData.latex,
        });
      } catch (error) {
        if (error.code === BOARD_CONTROLLER_ERROR_CODES.FORMULA_RENDER_FAILED) {
          trackEvent(ANALYTICS_EVENTS.FORMULA_RENDER_FAILED, {
            mode: ANALYTICS_FORMULA_MODES.EDIT,
          });
        }
        return false;
      }
      return true;
    },
    enableShapeDrawing() {
      this.canvas.isDrawingMode = false;
      this.canvas.selection = false;
      this.setObjectsSelectable(false);
      this._shapeGesture.activate();
    },
    disableShapeDrawing() {
      // Complete the current gesture before dropping mouse subscriptions.
      this._shapeGesture.deactivate();
      this.canvas.selection = true;
      this.setObjectsSelectable(true);
    },
    // Keep public adapter entry points for existing integrations.
    startDrawingShape(opt) { this._shapeGesture?.start(opt); },
    continueDrawingShape(opt) { this._shapeGesture?.move(opt); },
    finishDrawingShape() { return this._shapeGesture?.finish(this.selectedTool === 'shapes') || false; },
    createShape(x, y) { return this._shapeGesture?.createShape(x, y) || null; },
    addText(opt) {
      return this.requestTextEditor(opt);
    },
    /**
     * Mirror the active selection into the toolbar palette. Automatic ink
     * emits null; fixed ink emits its hex. Mixed or unreadable selections
     * leave the palette alone. Does not recolor or push history.
     */
    emitSelectionColor() {
      if (!this.canvas) return;
      const active = this.canvas.getActiveObject();
      if (!active) return;

      const targets = active.isType("ActiveSelection")
        ? active.getObjects()
        : [active];
      const color = paletteColorFromSelection(targets);
      if (color === undefined) return;
      this.$emit("selection-color", color);
    },

    /**
     * Recolor the active selection. A hex locks explicit ink; null restores
     * automatic board ink. Unselected objects are not visited. A custom-color
     * drag coalesces into one history entry; a swatch click is its own undo step.
     */
    recolorSelection(color, options = {}) {
      return this._selectionMutations.recolor(color, options);
    },

    deleteSelection() {
      const removed = this._selectionMutations.delete();
      if (!removed.length) return;
      this._presentAfterUiCommit(() => {
        this.refreshSelectionPanel();
        this._focusBoard();
      });
    },
    isTextEditing() {
      const active = this.canvas?.getActiveObject();
      return this.textEditor.visible || Boolean(active && active.isEditing);
    },
    exitTextEditing() {
      if (this.textEditor.visible) {
        this.finishTextEditing();
        return true;
      }
      const active = this.canvas?.getActiveObject();
      if (!active?.isEditing) return false;
      active.exitEditing();
      return true;
    },
    cancelInProgressShape() {
      return this._shapeGesture?.cancel() || false;
    },
    clearSelection() {
      if (!this.canvas?.getActiveObject()) return false;
      this.canvas.discardActiveObject();
      this.canvas.requestRenderAll();
      return true;
    },
    _cancelGeometryTransform() {
      const transform = this.canvas?._currentTransform;
      if (!transform || !isGeometryHandleTransform(transform)) return false;

      // A tool switch or Escape cancels the entire in-flight gesture, not just
      // subsequent pointer moves. Restore the original object without history.
      transform.mathboardCancelled = true;
      const pending = this._pendingTransform?.find(({ object }) => object === transform.target);
      if (pending) applySnapshot(pending.object, pending.before);
      this._pendingTransform = null;
      this._selectionGesture = false;

      // Fabric's public interruption API finalizes the pointer transform.
      // Clear its modified flag first to suppress a spurious object:modified
      // event (and accidental history/persistence writes) after the rollback.
      transform.actionPerformed = false;
      this.canvas.endCurrentTransform();
      this.canvas.requestRenderAll();
      this.refreshSelectionPanel();
      return true;
    },
    cancelTransientAction() {
      if (this.cancelInProgressShape()) return true;
      if (this._cancelGeometryTransform()) return true;
      return this.clearSelection();
    },
    _recordAdd(object, { transitionToken = null } = {}) {
      if (!object || !this.canvas) return false;
      this._ensureObjectId(object);
      const index = this.canvas.getObjects().indexOf(object);
      if (index < 0) return false;
      let committed = false;
      if (this._boardLifecycle.isReady() || this._boardLifecycle.assertTransition(transitionToken)) {
        try {
          committed = this._boardHistory.record({ type: 'add', object, index }) === true;
        } catch (error) {
          console.error('Board object could not be recorded.', error);
        }
      }
      if (committed) return true;
      if (this.canvas.getActiveObjects().includes(object)) this.canvas.discardActiveObject();
      this.canvas.remove(object);
      this.canvas.requestRenderAll();
      return false;
    },
    _runHistory(direction) {
      if (!this.canvas) return null;
      this._pendingTransform = null;
      const command = direction === "undo" ? this._boardHistory.undo() : this._boardHistory.redo();
      return command;
    },
    undo() {
      if (!this._boardLifecycle.isReady()) return;
      const command = this._runHistory('undo');
      if (!command) return;
      this._recordUiOperation({ kind: 'undo', commandType: command.type });
      try { this._notifyDocumentChanged(); } finally {
        this._presentAfterUiCommit(() => this.refreshSelectionPanel());
      }
    },
    redo() {
      if (!this._boardLifecycle.isReady()) return;
      const command = this._runHistory('redo');
      if (!command) return;
      this._recordUiOperation({ kind: 'redo', commandType: command.type });
      try { this._notifyDocumentChanged(); } finally {
        this._presentAfterUiCommit(() => this.refreshSelectionPanel());
      }
    },
    onPathCreated({ path }) {
      this._pencilGesture = false;
      if (this._recordAdd(path)) {
        this._recordUiOperation({ kind: 'create', objectKinds: ['path'] });
      }
    },
    onBeforeTransform({ transform }) {
      if (!this._selectionGesture) {
        this._selectionGesture = true;
        this._hideSelectionPanel();
      }
      if (this._boardHistory.isSuspended() || !transform || !transform.target) return;
      if (transform.target.isEditing) return;
      const includeGeometry = isGeometryHandleTransform(transform);
      this._pendingTransform = gestureObjects(transform.target).map((object) => ({
        object,
        includeGeometry,
        before: snapshotObject(object, { includeGeometry })
      }));
    },
    onObjectModified(opt) {
      this._selectionGesture = false;
      try {
        if (this._boardHistory.isSuspended() || !opt) return;

        if (opt.transform) {
          const pending = this._pendingTransform;
          this._pendingTransform = null;
          if (!pending) return;
          const entries = pending
            .map(({ object, before, includeGeometry }) => ({
              object,
              before,
              after: snapshotObject(object, { includeGeometry })
            }))
            .filter((entry) => !snapshotsEqual(entry.before, entry.after));
          if (entries.length) this._boardHistory.record({ type: 'modify', entries });
          return;
        }

      } finally {
        this.refreshSelectionPanel();
      }
    },
    onWheelZoom(event) {
      if (!this.sessionReady || !this.canvas) return;
      // Capture native wheel events on the board root, preventing page scroll
      // while zooming. Fabric owns the canvas viewport transform.
      event.preventDefault();
      event.stopPropagation();
      const currentZoom = this.canvas.getZoom();
      const nextZoom = wheelZoomLevel(currentZoom, event.deltaY, event.deltaMode);
      if (nextZoom === currentZoom) return;
      this.canvas.zoomToPoint(this.canvas.getViewportPoint(event), nextZoom);
      this.canvas.requestRenderAll();
      this._repositionTextEditor();
      this.refreshSelectionPanel();
      this.$emit('zoom-changed', nextZoom);
    },
    zoomIn() {
      const currentZoom = this.canvas.getZoom();
      const newZoom = currentZoom * 1.1;
      if (newZoom > 5) return; // Limite massimo di zoom
      this.canvas.setZoom(newZoom);
      this.canvas.requestRenderAll();
      this._repositionTextEditor();
      this.refreshSelectionPanel();
    },
    zoomOut() {
      const currentZoom = this.canvas.getZoom();
      const newZoom = currentZoom / 1.1;
      if (newZoom < 0.1) return; // Limite minimo di zoom
      this.canvas.setZoom(newZoom);
      this.canvas.requestRenderAll();
      this._repositionTextEditor();
      this.refreshSelectionPanel();
    },
    resetZoom() {
      this.canvas.setZoom(1);
      this.canvas.viewportTransform[4] = 0; // Reset pan X
      this.canvas.viewportTransform[5] = 0; // Reset pan Y
      this.canvas.requestRenderAll();
      this._repositionTextEditor();
      this.refreshSelectionPanel();
    },
    getZoom() {
      return this.canvas.getZoom();
    },
    initializeBrush() {
      const brush = new PencilBrush(this.canvas);
      // Explicit palette ink wins; otherwise new strokes follow the board theme.
      brush.color = this.activeInk;
      brush.width = DEFAULT_BRUSH_CONFIG.width;
      brush.shadow = new Shadow({
        blur: DEFAULT_BRUSH_CONFIG.shadowBlur,
        offsetX: DEFAULT_BRUSH_CONFIG.shadowOffsetX,
        offsetY: DEFAULT_BRUSH_CONFIG.shadowOffsetY,
        affectStroke: true,
        color: DEFAULT_BRUSH_CONFIG.shadowColor,
      });
      this.canvas.freeDrawingBrush = brush;
    },
    setupEventListeners() {
      // Pencil strokes are Path objects built by the brush. "before:path:created"
      // fires before the path is added, so the ink mode is set on that instance.
      // The command is the finished path, recorded once "path:created" fires.
      this.canvas.on('before:path:created', this.markPathInk);
      this.canvas.on('path:created', this.onPathCreated);
      this.canvas.on('object:added', this.configureObjectHitTesting);
      this.canvas.on('before:transform', this.onBeforeTransform);
      this.canvas.on('object:modified', this.onObjectModified);

      this.canvas.on('selection:created', this.onSelectionChanged);
      this.canvas.on('selection:updated', this.onSelectionChanged);
      this.canvas.on('selection:cleared', this.onSelectionCleared);
      this.canvas.on('mouse:down', this.onPencilPointerDown);
      this.canvas.on('mouse:up', this.onSelectionPointerUp);

      // Enable double-click editing for text objects and formulas
      this.canvas.on('mouse:dblclick', (opt) => {
        if (this.selectedTool === 'graph') return;
        const target = opt.target;
        if (this._boardObjectPolicy.isText(target)) {
          this.openTextEditor(target);
        } else if (this._boardObjectPolicy.isPlot(target)) {
          this.requestPlotEdit(target);
        } else if (target && this._boardObjectPolicy.isFormula(target)) {
          // Edit formula
          this.$emit('edit-formula', { 
            latex: target.latex, 
            position: { x: target.left, y: target.top },
            fabricObject: target
          });
        }
      });
      
      window.addEventListener('resize', this.updateCanvasSize);
    },
    initializeCanvas() {
      const canvasElement = document.querySelector('canvas');
      this.fitToContainer(canvasElement);
      
      // data() would deep-proxy the canvas and wrap every added object. indexOf
      // on the raw instance then misses, and the add command is dropped.
      this.canvas = markRaw(new Canvas(this.id, {
        ...this.definedProps,
        // Select only fully enclosed objects; clicks should follow visible ink.
        selectionFullyContained: true,
        targetFindTolerance: 4,
      }));
      
      this._ensureBoardController();
      this._shapeGesture = new ShapeGesture({
        canvas: this.canvas,
        getShape: () => this.selectedShape,
        getInk: () => this.activeInk,
        getInkMode: () => this.inkMode,
        onCommitted: (shape, shapeType) => {
          if (this._recordAdd(shape)) {
            this._recordUiOperation({ kind: 'create', objectKinds: ['shape'], shape: shapeType });
          }
        },
        onComplete: () => this.$emit('shape-drawing-completed'),
      });
      this._panGesture = new PanGesture({
        canvas: this.canvas,
        canStartMiddle: () => this.sessionReady,
        onStart: () => {
          this._hideSelectionPanel();
          this.setCursor(CURSOR_TYPES.grabbing);
        },
        onFinish: () => {
          this.applyToolCursor(this.selectedTool);
          this.refreshSelectionPanel();
        },
      });
      this._panGesture.enableMiddleMouse();
      this.initializeBrush();
      this.setBackgroundPattern();
      this.applySelectionChrome();
      this.createEvents();
      this.setupEventListeners();
      this.canvas.forEachObject((target) => this.configureObjectHitTesting({ target }));
      this.applyToolCursor(this.selectedTool);
    },
  },
  computed: {
    boardThemeConfig() {
      return BOARD_THEMES[normalizeBoardTheme(this.boardTheme)];
    },
    activeInk() {
      return this.selectedColor || this.boardThemeConfig.defaultInk;
    },
    inkMode() {
      return this.selectedColor ? INK_MODE_FIXED : INK_MODE_AUTO;
    },
    definedProps() {
      const obj = { ...this.$props };
      // boardTheme is a presentation-only prop; it must never reach the Fabric
      // Canvas constructor options.
      delete obj.boardTheme;
      delete obj.selectedColor;
      delete obj.newTextStyle;
      delete obj.selectionPanelSuspended;
      delete obj.sidebarPinned;
      Object.keys(obj).forEach((key) => {
        if (obj[key] === undefined) {
          delete obj[key];
        }
      });
      return obj;
    },
  },
  mounted() {
    this.initializeCanvas();
    // Layout changes from pin/unpin do not emit a window resize.
    if (typeof ResizeObserver !== 'undefined') {
      this._boardResizeObserver = new ResizeObserver(() => this.updateCanvasSize());
      this._boardResizeObserver.observe(this.$refs.boardRoot);
    }
    this.$refs.boardRoot.addEventListener('wheel', this.onWheelZoom, { passive: false });
    
    this.$nextTick(() => {
      this.updateCanvasSize();
      
      if (this.selectedTool === 'select') {
        this.canvas.isDrawingMode = false;
        this.canvas.selection = true;
      }
    });
  },
  beforeUnmount() {
    this._restoreTextEditorTarget();
    this._boardLifecycle.dispose();
    this.disablePlotInsertion();
    this._clearGeometryEditing();
    this._shapeGesture?.dispose();
    this._panGesture?.dispose();
    this.$refs.boardRoot.removeEventListener('wheel', this.onWheelZoom);
    this._boardResizeObserver?.disconnect();
    this._persistence?.dispose();
    CANVAS_EVENTS.forEach((event) => {
      this.canvas.off(event);
    });
    
    this.canvas.off('before:path:created', this.markPathInk);
    this.canvas.off('object:added', this.configureObjectHitTesting);
    this.canvas.off('path:created', this.onPathCreated);
    this.canvas.off('before:transform', this.onBeforeTransform);
    this.canvas.off('object:modified', this.onObjectModified);
    this.canvas.off('selection:created', this.onSelectionChanged);
    this.canvas.off('selection:updated', this.onSelectionChanged);
    this.canvas.off('selection:cleared', this.onSelectionCleared);
    this.canvas.off('mouse:down', this.onPencilPointerDown);
    this.canvas.off('mouse:up', this.onSelectionPointerUp);
    
    window.removeEventListener('resize', this.updateCanvasSize);
  },
  watch: {
    // Shallow on purpose. A deep watch traverses the whole Fabric graph and
    // re-runs on pan, undo, and every proxied mutation. Nothing consumes the
    // nested fields; canvas-updated only signals that the instance changed.
    canvas() {
      this.$emit('canvas-updated', this.canvas);
    },
    height(newValue) {
      this.canvas.setDimensions({ height: newValue });
      this.canvas.renderAll();
      this.canvas.calcOffset();
    },
    width(newValue) {
      this.canvas.setDimensions({ width: newValue });
      this.canvas.renderAll();
      this.canvas.calcOffset();
    },
    selectedColor() {
      // Brush only. The current selection is recolored from the palette event,
      // including a second click on the color that is already active.
      this.applyBrushColor();
    },
    boardTheme() {
      if (!this.canvas) return;
      
      // Presentation-only update: repaint the grid/background, refresh the brush
      // ink for FUTURE strokes and recolor the objects authored with the board
      // default ink. Explicitly colored objects are never touched and no history
      // entry is pushed.
      this.setBackgroundPattern();
      this.applyBrushColor();
      this.applySelectionChrome();
      this.syncAutoInk(this.boardThemeConfig);
      this.canvas.requestRenderAll();
    },
    selectedTool(newTool) {
      if (!this.canvas) return;

      // Switching tools during endpoint editing must roll back the whole drag
      // before the native controls are restored, even while the mouse is down.
      this._cancelGeometryTransform();
      this.disablePanning();
      this.disableTextInsertion();
      this.disableShapeDrawing();
      this.disableFormulaInsertion();
      this.disablePlotInsertion();
      
      switch(newTool) {
        case 'select':
          this.canvas.isDrawingMode = false;
          this.canvas.selection = true;
          this.setObjectsSelectable(true);
          break;
        case 'pan':
          this.enablePanning();
          break;
        case 'pencil':
          this.canvas.isDrawingMode = true;
          this.canvas.selection = false;
          break;
        case 'font':
          this.canvas.isDrawingMode = false;
          this.enableTextInsertion();
          break;
        case 'formula':
          this.canvas.isDrawingMode = false;
          this.enableFormulaInsertion();
          break;
        case 'graph':
          this.enablePlotInsertion();
          break;
        case 'shapes':
          this.enableShapeDrawing();
          break;
      }
      this.applyToolCursor(newTool);
      this._syncGeometryEditing();
      this.refreshSelectionPanel();
    },
    'selectionPanel.textStyle'(style) {
      this.$emit('selection-text-style', style);
    },
    selectionPanelSuspended() {
      this.refreshSelectionPanel();
    },
  },
};
</script>

<!-- Fabric creates canvas wrappers dynamically, so keep the descendant canvas selector global but anchored to this board. -->
<style>
div#boardcontainer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: -1000;
}
div#boardcontainer:focus {
  outline: none;
}
.selection-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
}
#boardcontainer canvas {
  width: 100%;
  height: 100%;
}
</style>
