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
  <div class="left-chrome">
    <div class="tools-panel" role="toolbar" aria-label="Drawing tools">
      <button
        v-for="tool in tools"
        :key="tool.id"
        type="button"
        class="tool-button tool-button--shortcut"
        :class="{ selected: selected === tool.id, 'tool-secondary': tool.secondary }"
        :aria-pressed="selected === tool.id"
        :aria-label="tool.label"
        :title="tool.title"
        @click="select(tool.id)"
      >
        <svg
          v-if="tool.svgPath"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        ><path :d="tool.svgPath" /></svg>
        <font-awesome-icon v-else :icon="tool.icon" />
        <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint(tool.id) }}</span>
      </button>

      <div
        class="tool-menu tool-secondary"
        @mouseenter="openMenu = 'shapes'"
        @mouseleave="closeMenu('shapes')"
        @focusout="onMenuFocusOut($event, 'shapes')"
      >
        <button
          type="button"
          class="tool-button tool-button--shortcut"
          :class="{ selected: selected === 'shapes' }"
          :aria-pressed="selected === 'shapes'"
          aria-label="Shapes"
          aria-controls="shape-options"
          :aria-expanded="shapesMenuVisible"
          title="Shapes (S)"
          @click="openShapesMenu"
        >
          <font-awesome-icon :icon="['fas', 'shapes']" />
          <span class="tool-shortcut-hint" aria-hidden="true">{{ getToolShortcutHint('shapes') }}</span>
        </button>

        <transition name="fade">
          <div
            v-if="shapesMenuVisible"
            id="shape-options"
            class="shapes-submenu"
            role="group"
            aria-label="Shape options"
            @click.stop
          >
            <button
              type="button"
              class="submenu-button"
              :class="{ 'selected-shape': selectedShape === 'rectangle' }"
              :aria-pressed="selectedShape === 'rectangle'"
              aria-label="Rectangle"
              title="Rectangle (R)"
              @click="selectShape('rectangle')"
            >
              <font-awesome-icon :icon="['far', 'square']" />
            </button>

            <button
              type="button"
              class="submenu-button"
              :class="{ 'selected-shape': selectedShape === 'ellipse' }"
              :aria-pressed="selectedShape === 'ellipse'"
              aria-label="Ellipse"
              title="Ellipse (C)"
              @click="selectShape('ellipse')"
            >
              <font-awesome-icon :icon="['far', 'circle']" />
            </button>

            <button
              type="button"
              class="submenu-button line-icon"
              :class="{ 'selected-shape': selectedShape === 'arrow' }"
              :aria-pressed="selectedShape === 'arrow'"
              aria-label="Line"
              title="Line (L)"
              @click="selectShape('arrow')"
            >
              |
            </button>

            <button
              type="button"
              class="submenu-button line-icon"
              :class="{ 'selected-shape': selectedShape === 'vector-arrow' }"
              :aria-pressed="selectedShape === 'vector-arrow'"
              aria-label="Arrow"
              title="Arrow"
              @click="selectShape('vector-arrow')"
            >
              <font-awesome-icon :icon="['fas', 'arrow-right']" />
            </button>
          </div>
        </transition>
      </div>

      <div
        class="tool-menu tool-secondary"
        @mouseenter="openMenu = 'stamps'"
        @mouseleave="closeMenu('stamps')"
        @focusout="onMenuFocusOut($event, 'stamps')"
      >
        <button
          type="button"
          class="tool-button"
          aria-label="Stamps"
          aria-controls="stamp-options"
          :aria-expanded="stampsMenuVisible"
          title="Stamps"
          @click="openMenu = 'stamps'"
        >
          <font-awesome-icon :icon="['fas', 'wand-magic-sparkles']" />
        </button>
        <transition name="fade">
          <div
            v-if="stampsMenuVisible"
            id="stamp-options"
            class="shapes-submenu kits-submenu"
            role="group"
            aria-label="Stamp kits"
            @click.stop
          >
            <button
              v-for="kit in stampKits"
              :key="kit.id"
              type="button"
              class="submenu-button"
              :aria-label="kit.label"
              :title="kit.label"
              @click="insertKit(kit.id)"
            >
              <font-awesome-icon :icon="kitIcon(kit)" />
            </button>
          </div>
        </transition>
      </div>
    </div>

    <PenColorPicker
      ref="penColor"
      class="tool-secondary"
      :selected-color="selectedColor"
      :display-color="displayColor"
      :main-color="mainColor"
      :main-ink-is-light="mainInkIsLight"
      @color-selected="$emit('color-selected', $event)"
    />
  </div>
</template>

<script>
import PenColorPicker from './PenColorPicker.vue'
import { getToolShortcutHint } from '../config/shortcuts.js'
import { listKits } from '../stamps/registry.js'

// Frozen so Vue does not wrap these constants in reactive proxies.
const TOOLS = Object.freeze([
  { id: 'select', label: 'Select', title: 'Select (V)', icon: ['fas', 'mouse-pointer'] },
  { id: 'pan', label: 'Pan', title: 'Pan (H · hold Space)', icon: ['far', 'hand-paper'] },
  { id: 'pencil', label: 'Pen', title: 'Pen (P)', icon: ['fas', 'pencil-alt'] },
  { id: 'font', label: 'Text', title: 'Text (T)', icon: ['fas', 'font'], secondary: true },
  { id: 'formula', label: 'Formula', title: 'Formula (F)', icon: ['fas', 'square-root-alt'], secondary: true },
  {
    id: 'graph',
    label: 'Graph',
    title: 'Graph (G)',
    svgPath: 'M3 3v18h18M5 8c3 0 3 9 7 9s4-12 9-12',
    secondary: true,
  },
])

const SHAPES = Object.freeze([
  { id: 'rectangle', label: 'Rectangle', title: 'Rectangle (R)', icon: ['far', 'square'] },
  { id: 'circle', label: 'Circle', title: 'Circle (C)', icon: ['far', 'circle'] },
  { id: 'arrow', label: 'Line', title: 'Line (L)', glyph: '|', lineIcon: true },
  { id: 'vector-arrow', label: 'Arrow', title: 'Arrow', icon: ['fas', 'arrow-right'], lineIcon: true },
])

const KIT_ICONS = { unitCircle: ['fas', 'circle-notch'] }
const DEFAULT_KIT_ICON = ['fas', 'border-all']

export default {
  name: 'ToolsPanel',

  components: { PenColorPicker },

  props: {
    selectedTool: {
      type: String,
      default: 'select',
    },
    selectedShape: {
      type: String,
      default: 'rectangle',
    },
    selectedColor: {
      type: String,
      default: null,
    },
    displayColor: {
      type: String,
      default: '#000000',
    },
    mainColor: {
      type: String,
      default: '#000000',
    },
    mainInkIsLight: {
      type: Boolean,
      default: false,
    },
  },

  emits: [
    'tool-selected',
    'shape-selected',
    'color-selected',
    'insert-kit',
  ],

  data() {
    return {
      selected: this.selectedTool,
      /** The flyout currently open: 'shapes', 'stamps' or null. */
      openMenu: null,
      tools: TOOLS,
      shapes: SHAPES,
      stampKits: listKits(),
    }
  },

  computed: {
    shapesMenuVisible() {
      return this.openMenu === 'shapes' && this.selected === 'shapes'
    },
    stampsMenuVisible() {
      return this.openMenu === 'stamps'
    },
  },

  watch: {
    selectedTool(newTool) {
      this.selected = newTool
    },
  },

  mounted() {
    window.addEventListener('resize', this.syncToolLayout)
    window.visualViewport?.addEventListener('resize', this.syncToolLayout)

    // The rail also has to react to the zoom controls it must not overlap.
    this.layoutObserver = new ResizeObserver(this.syncToolLayout)
    this.layoutObserver.observe(this.$el)
    this.$nextTick(() => {
      const viewControls = document.querySelector('.zoom-panel')
      if (viewControls) this.layoutObserver.observe(viewControls)
      this.syncToolLayout()
    })
    document.fonts?.ready.then(() => {
      if (this.$el?.isConnected) this.syncToolLayout()
    })
  },

  beforeUnmount() {
    window.removeEventListener('resize', this.syncToolLayout)
    window.visualViewport?.removeEventListener('resize', this.syncToolLayout)
    this.layoutObserver?.disconnect()
  },

  methods: {
    getToolShortcutHint,

    /**
     * Fit the rail above the zoom controls: first try a denser desktop layout,
     * then fall back to Select / Pan / Pen only.
     */
    syncToolLayout() {
      const rail = this.$el
      if (!rail?.isConnected) return

      rail.classList.remove('tools-compact', 'tools-dense')
      const viewControlsTop = document.querySelector('.zoom-panel')?.getBoundingClientRect().top
      const limit = (viewControlsTop ?? window.innerHeight - 12) - 8
      const overflows = () => rail.getBoundingClientRect().bottom > limit

      if (overflows() && window.matchMedia('(pointer: fine)').matches) {
        rail.classList.add('tools-dense')
      }
      const compact = overflows()
      rail.classList.toggle('tools-compact', compact)
      if (compact) {
        this.openMenu = null
        this.$refs.penColor?.reset()
      }
    },

    select(tool) {
      this.selected = tool
      this.$refs.penColor?.reset()
      this.$emit('tool-selected', tool)
      if (tool === 'shapes') this.$emit('shape-selected', this.selectedShape)
    },

    openShapesMenu() {
      this.select('shapes')
      this.openMenu = 'shapes'
    },

    selectShape(shape) {
      this.$emit('shape-selected', shape)
    },

    insertKit(kitId) {
      this.$emit('insert-kit', kitId)
      this.openMenu = null
    },

    kitIcon(kit) {
      return KIT_ICONS[kit.id] ?? DEFAULT_KIT_ICON
    },

    closeMenu(menu) {
      if (this.openMenu === menu) this.openMenu = null
    },

    onMenuFocusOut(event, menu) {
      if (!event.currentTarget.contains(event.relatedTarget)) this.closeMenu(menu)
    },
  },
}
</script>

<!-- Add "scoped" attribute to limit CSS to this component only -->
<style scoped>
.left-chrome {
  position: absolute;
  z-index: 10;
  left: 12px;
  top: max(15vh, 100px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

@media (max-width: 600px) {
  .left-chrome { top: 154px; }
}

.tools-panel {
  background: var(--surface-primary);
  color: var(--text-primary);
  border-radius: 8px;
  padding: 8px 6px;
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tool-menu {
  position: relative;
}

.tool-button,
.submenu-button {
  appearance: none;
  box-sizing: border-box;
  border: 0;
  background: transparent;
  color: var(--icon-color);
  font: inherit;
  cursor: pointer;
  padding: 8px 12px;
  border-radius: 6px;
  transition: background-color 0.2s ease, color 0.2s ease, transform 0.2s ease;
}

.tool-button--shortcut {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 100%;
  min-height: 44px;
  padding: 5px 12px;
}

.tool-shortcut-hint {
  position: absolute;
  right: 4px;
  bottom: 4px;
  color: var(--text-placeholder);
  font-size: 11px;
  line-height: 1;
  font-weight: 300;
  pointer-events: none;
}

/* Preserve selected-tool contrast while keeping idle hints subdued. */
.tool-button.selected .tool-shortcut-hint {
  color: inherit;
}

#app[data-theme="dark"] .tool-button:not(.selected) .tool-shortcut-hint {
  color: var(--text-muted);
}

/* Selected hints stay dimmer than their icons but legible on the dark highlight. */
#app[data-theme="dark"] .tool-button.selected .tool-shortcut-hint {
  color: var(--text-secondary);
}

/* A desktop density step fits the extra Graph action before hiding tools.
   Coarse pointers keep their incumbent hit targets. */
@media (pointer: fine) and (max-height: 700px) {
  .left-chrome.tools-dense .tools-panel { gap: 2px; padding-block: 6px; }
  .left-chrome.tools-dense .tool-button { padding-block: 6px; }
}

/* Keep the original compact targets when hints would crowd the rail. */
@media (max-height: 700px), (max-width: 600px), (pointer: coarse) {
  .tool-button--shortcut {
    display: inline-block;
    min-height: 0;
    padding: 8px 12px;
  }

  .tool-shortcut-hint {
    display: none;
  }
}

.tool-button:hover,
.submenu-button:hover {
  background-color: var(--hover-bg);
  transform: translateY(-1px);
}

.tool-button:focus-visible,
.submenu-button:focus-visible {
  outline: 2px solid var(--text-primary);
  outline-offset: 2px;
}

.tool-button.selected {
  background-color: var(--selected-bg);
  color: var(--selected-text);
  box-shadow: var(--selected-shadow);
}

.shapes-submenu {
  position: absolute;
  left: 100%;
  top: -2px;
  margin-left: 10px;
  background: var(--surface-primary);
  border-radius: 8px;
  display: flex;
  flex-direction: row;
  padding: 6px 4px;
  white-space: nowrap;
  box-shadow: var(--panel-shadow);
}

.submenu-button {
  padding: 6px 10px;
  border-radius: 5px;
}

/* Normalize the Shapes targets while preserving Stamp kit sizing. */
.shapes-submenu:not(.kits-submenu) .submenu-button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 32px;
  padding: 6px;
}

.submenu-button.selected-shape {
  background-color: var(--selected-bg);
  color: var(--selected-text);
  box-shadow: var(--selected-shadow);
}

.submenu-button.line-icon {
  font-size: 15px;
  font-weight: bold;
  line-height: 1;
}

.fade-enter-active, .fade-leave-active {
  transition: opacity 0.2s;
}

.fade-enter-from, .fade-leave-to {
  opacity: 0;
}

/* Constrained layout: keep the rail vertical with Select, Pan and Pen. */
.left-chrome.tools-compact .tool-secondary {
  display: none;
}

/* Allow the three-tool fallback to move nearer the header on short screens. */
.left-chrome.tools-compact {
  top: min(100px, max(76px, 15vh));
}
</style>