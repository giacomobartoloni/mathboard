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
  <div
    ref="root"
    class="color-panel"
    :style="{ '--editor-shift': editorShift }"
    @pointerenter="onPointerEnter"
    @pointerleave="onPointerLeave"
  >
    <span
      class="color-indicator"
      :class="{ white: isLightDisplayColor }"
      :style="{ background: displayColor }"
      role="img"
      aria-label="Pen color"
      title="Pen color"
    ></span>

    <transition name="fade">
      <div
        v-if="popoverOpen"
        class="color-popover"
        :class="{ 'editor-open': editor }"
        role="group"
        aria-label="Pen colors"
        @click.stop
      >
        <div v-for="row in swatchRows" :key="row.id" class="palette-row">
          <div v-for="swatch in row.swatches" :key="swatch.id" class="swatch-slot">
            <button
              type="button"
              class="swatch"
              :class="{
                selected: isSelected(swatch),
                white: isLightSwatch(swatch),
                'edit-target': editMode && swatch.id !== 'main',
              }"
              :style="{ background: swatchColor(swatch) }"
              :aria-label="swatch.label"
              :title="swatchTitle(swatch)"
              :aria-pressed="isSelected(swatch)"
              @click="onSwatchClick(swatch)"
            ></button>
            <button
              v-if="editMode && row.id === 'custom'"
              type="button"
              class="swatch-delete-button"
              :aria-label="`Delete ${swatch.label}`"
              :title="`Delete ${swatch.label}`"
              @click.stop="deleteCustomColor(swatch)"
            >
              <font-awesome-icon :icon="['fas', 'trash']" aria-hidden="true" />
            </button>
          </div>

          <template v-if="row.id === 'custom'">
            <button
              v-if="canAddColor"
              type="button"
              class="swatch palette-action-button"
              aria-label="Add custom color"
              title="Add custom color"
              @click="openAddEditor"
            >
              <font-awesome-icon :icon="['fas', 'plus']" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="swatch palette-action-button"
              :class="{ active: editMode }"
              :aria-pressed="editMode"
              aria-label="Edit palette colors"
              :title="editMode ? 'Finish editing palette' : 'Edit palette colors'"
              @click="toggleEditMode"
            >
              <font-awesome-icon :icon="['fas', 'pencil-alt']" aria-hidden="true" />
            </button>
          </template>
        </div>
      </div>
    </transition>

    <transition name="fade">
      <div
        v-if="editor"
        ref="editorEl"
        class="color-editor"
        role="dialog"
        aria-label="Custom color editor"
        aria-modal="false"
        @click.stop
      >
        <Vue3ColorPicker
          :model-value="editor.color"
          mode="solid"
          type="HEX"
          input-type="RGB"
          :showColorList="false"
          :showEyeDrop="false"
          :showAlpha="false"
          :showInputMenu="true"
          :showInputSet="true"
          :showPickerMode="false"
          :showButtons="false"
          @update:model-value="onEditorColorChange"
        />

        <!-- Rendered inside the picker's own top bar so the editor gains no extra row. -->
        <teleport v-if="menuTarget" :to="menuTarget">
          <div class="editor-actions" role="group" aria-label="Palette color actions" @click.stop>
            <button
              type="button"
              class="editor-action editor-action--primary"
              aria-label="Save color"
              :disabled="!canSave"
              @click="saveEditor"
            >Save</button>
            <button
              type="button"
              class="editor-action"
              aria-label="Cancel color edit"
              title="Cancel"
              @click="cancelEdit"
            >Cancel</button>
            <button
              v-if="editingBuiltIn"
              type="button"
              class="editor-action editor-action--icon"
              aria-label="Restore this built-in color"
              title="Restore default"
              @click="restoreBuiltIn"
            >
              <!-- reset arrow around one swatch -->
              <svg class="editor-icon" viewBox="0 0 24 24" aria-hidden="true">
                <polyline points="1 4 1 10 7 10" />
                <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                <circle cx="12" cy="12" r="2.6" />
              </svg>
            </button>
            <button
              v-if="editor.mode === 'edit'"
              type="button"
              class="editor-action editor-action--icon"
              aria-label="Restore all built-in colors"
              title="Restore all built-in colors"
              @click="restoreAllBuiltIns"
            >
              <!-- reset arrow around the whole swatch grid -->
              <svg class="editor-icon" viewBox="0 0 24 24" aria-hidden="true">
                <polyline points="1 4 1 10 7 10" />
                <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                <circle cx="9" cy="9" r="1.9" />
                <circle cx="15" cy="9" r="1.9" />
                <circle cx="9" cy="15" r="1.9" />
                <circle cx="15" cy="15" r="1.9" />
              </svg>
            </button>
          </div>
        </teleport>
      </div>
    </transition>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Vue3ColorPicker } from '@cyhnkckali/vue3-color-picker'
import '@cyhnkckali/vue3-color-picker/dist/style.css'
import { COLOR_PRESETS, normalizeHexColor } from '../config/colors.js'
import {
  addCustomPaletteColor,
  deleteCustomPaletteColor,
  PALETTE_STORAGE_KEY,
  MAX_CUSTOM_COLORS,
  firstValidHex,
  isLightHex,
  normalizeStoredPalette,
  readStoredPalette,
  resetAllPaletteColors,
  resetPaletteColor,
  updatePaletteColor,
  writeStoredPalette,
} from '../config/penPalette.js'

const props = defineProps({
  /** Hex ink chosen from the palette, or null while the theme-driven main ink is active. */
  selectedColor: { type: String, default: null },
  displayColor: { type: String, default: '#000000' },
  mainColor: { type: String, default: '#000000' },
  mainInkIsLight: { type: Boolean, default: false },
})

const emit = defineEmits(['color-selected'])

// Grace period so the pointer can cross the gaps between the circle, the swatch
// popover and the editor without everything closing underneath it.
const CLOSE_DELAY_MS = 180
const VIEWPORT_MARGIN = 8

const MAIN_SWATCH = COLOR_PRESETS.find((preset) => preset.id === 'main')
  ?? { id: 'main', label: 'Main', value: null }

// ---------------------------------------------------------------- palette state

const stored = readStoredPalette()
const fixedColors = ref(stored.fixedColors)
const customColors = ref(stored.customColors)

const builtInSwatches = computed(() => [MAIN_SWATCH, ...fixedColors.value])
const customSwatches = computed(() => (
  customColors.value.map((entry, index) => ({ ...entry, label: `Custom ${index + 1}` }))
))
const allSwatches = computed(() => [...builtInSwatches.value, ...customSwatches.value])
const swatchRows = computed(() => [
  { id: 'built-in', swatches: builtInSwatches.value },
  { id: 'custom', swatches: customSwatches.value },
])
const canAddColor = computed(() => customColors.value.length < MAX_CUSTOM_COLORS)
const isLightDisplayColor = computed(() => props.selectedColor === null && props.mainInkIsLight)

function persistPalette() {
  writeStoredPalette({ fixedColors: fixedColors.value, customColors: customColors.value })
}

// ------------------------------------------------------------------ swatch view

const swatchColor = (swatch) => (swatch.id === 'main' ? props.mainColor : swatch.value)
const isLightSwatch = (swatch) => (swatch.id === 'main' ? props.mainInkIsLight : isLightHex(swatch.value))

function isSelected(swatch) {
  if (swatch.id === 'main') return props.selectedColor === null
  return normalizeHexColor(props.selectedColor) === normalizeHexColor(swatch.value)
}

/** Digit key that picks this swatch (1-9), or '' when it has none. */
function shortcutKey(swatch) {
  const index = allSwatches.value.findIndex((entry) => entry.id === swatch.id)
  return index >= 0 && index < 9 ? String(index + 1) : ''
}

function swatchTitle(swatch) {
  const key = shortcutKey(swatch)
  const base = key ? `${swatch.label} (${key})` : swatch.label
  return editMode.value && swatch.id !== 'main' ? `${base} · Click to edit` : base
}

function chooseSwatch(swatch) {
  emit('color-selected', swatch.id === 'main' ? null : swatch.value)
}

function onSwatchClick(swatch) {
  if (swatch.id === 'main') {
    // The main ink follows the theme, so it is only ever selectable, never editable.
    editMode.value = false
    cancelEdit()
    chooseSwatch(swatch)
  } else if (editMode.value) {
    openEditor({ mode: 'edit', id: swatch.id, color: firstValidHex(swatch.value) })
  } else {
    chooseSwatch(swatch)
  }
}

// ----------------------------------------------------------------------- editor

const editMode = ref(false)
/** { mode: 'add' | 'edit', id: string | null, color: string } while the editor is open. */
const editor = ref(null)
const editorEl = ref(null)
const menuTarget = shallowRef(null)

const editingBuiltIn = computed(() => (
  editor.value?.mode === 'edit' && fixedColors.value.some((entry) => entry.id === editor.value.id)
))
const canSave = computed(() => (
  Boolean(editor.value)
  && normalizeHexColor(editor.value.color) !== null
  && (editor.value.mode === 'edit' || canAddColor.value)
))

async function openEditor(next) {
  editor.value = next
  await nextTick()
  // The picker renders its top bar itself; our actions are teleported into it.
  menuTarget.value = editorEl.value?.querySelector('.ck-cp-menu') ?? null
}

function openAddEditor() {
  if (!canAddColor.value) return
  openEditor({
    mode: 'add',
    id: null,
    color: firstValidHex(props.selectedColor, props.displayColor, props.mainColor),
  })
}

function cancelEdit() {
  editor.value = null
  menuTarget.value = null
}

function toggleEditMode() {
  editMode.value = !editMode.value
  cancelEdit()
}

function onEditorColorChange(value) {
  // Keep exactly what the picker emitted: it re-parses its model whenever that differs.
  if (normalizeHexColor(value)) editor.value.color = value
}

function saveEditor() {
  if (!canSave.value) return
  const color = normalizeHexColor(editor.value.color)
  const { mode, id } = editor.value

  if (mode === 'add') {
    customColors.value = addCustomPaletteColor(
      { fixedColors: fixedColors.value, customColors: customColors.value },
      color,
    ).customColors
  } else {
    const updated = updatePaletteColor(
      { fixedColors: fixedColors.value, customColors: customColors.value },
      id,
      color,
    )
    fixedColors.value = updated.fixedColors
    customColors.value = updated.customColors
  }
  persistPalette()
  cancelEdit()
}

function deleteCustomColor(swatch) {
  const updated = deleteCustomPaletteColor(
    { fixedColors: fixedColors.value, customColors: customColors.value },
    swatch.id,
  )
  customColors.value = updated.customColors
  if (editor.value?.id === swatch.id) cancelEdit()
  persistPalette()
}

function restoreBuiltIn() {
  if (!editor.value?.id) return
  const updated = resetPaletteColor(
    { fixedColors: fixedColors.value, customColors: customColors.value },
    editor.value.id,
  )
  fixedColors.value = updated.fixedColors
  persistPalette()
  cancelEdit()
}

function restoreAllBuiltIns() {
  fixedColors.value = resetAllPaletteColors(
    { fixedColors: fixedColors.value, customColors: customColors.value },
  ).fixedColors
  persistPalette()
  cancelEdit()
}

const editorShift = ref('0px')

/** Slide the editor up if it would run off the bottom of the viewport. */
function fitEditorInViewport() {
  const el = editorEl.value
  if (!el) return
  editorShift.value = '0px'
  const { top, bottom } = el.getBoundingClientRect()
  const overflow = bottom - (window.innerHeight - VIEWPORT_MARGIN)
  const shift = Math.max(0, Math.min(overflow, top - VIEWPORT_MARGIN))
  editorShift.value = `${-shift}px`
}

// The picker finishes laying itself out a tick after mounting, so watch its size.
const editorResizeObserver = typeof ResizeObserver === 'undefined'
  ? null
  : new ResizeObserver(fitEditorInViewport)

watch(editorEl, (el, previous) => {
  if (previous) editorResizeObserver?.unobserve(previous)
  if (el) editorResizeObserver?.observe(el)
})

// ---------------------------------------------------- hover / tap-away dismissal

const root = ref(null)
const popoverOpen = ref(false)
let pointerInside = false
let closeTimer = 0

function onPointerEnter() {
  pointerInside = true
  clearTimeout(closeTimer)
  popoverOpen.value = true
}

function onPointerLeave(event) {
  // Touch and pen have no hover; they are dismissed by tapping elsewhere instead.
  if (event.pointerType !== 'mouse') return
  pointerInside = false
  if (event.buttons) {
    // Mid-drag (colour area, hue slider): decide once the button is released.
    window.addEventListener('pointerup', scheduleHide, { once: true })
  } else {
    scheduleHide()
  }
}

function scheduleHide() {
  if (pointerInside) return
  clearTimeout(closeTimer)
  closeTimer = setTimeout(hide, CLOSE_DELAY_MS)
}

/** Close the popover and discard any unsaved editor draft. */
function hide() {
  clearTimeout(closeTimer)
  popoverOpen.value = false
  cancelEdit()
}

/** Full reset, used when the user switches tool. */
function reset() {
  hide()
  editMode.value = false
}

function onDocumentPointerDown(event) {
  if (!root.value?.contains(event.target)) hide()
}

defineExpose({ reset })

// --------------------------------------------------------- shortcuts and syncing

function isTextEntryTarget(target) {
  if (!target || typeof target.closest !== 'function') return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'))
}

function onShortcut(event) {
  // Digits must not switch ink while the user is typing a colour or editing the palette.
  if (editMode.value || editor.value) return
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (!/^[1-9]$/.test(event.key) || isTextEntryTarget(event.target)) return
  const swatch = allSwatches.value[Number(event.key) - 1]
  if (!swatch) return
  event.preventDefault()
  event.stopImmediatePropagation()
  chooseSwatch(swatch)
}

/** Keep several open tabs in step. */
function onStorage(event) {
  if (event.key !== PALETTE_STORAGE_KEY) return
  try {
    const palette = normalizeStoredPalette(event.newValue ? JSON.parse(event.newValue) : null)
    fixedColors.value = palette.fixedColors
    customColors.value = palette.customColors
    cancelEdit()
  } catch {
    // Ignore malformed storage updates; the in-memory palette remains usable.
  }
}

onMounted(() => {
  window.addEventListener('keydown', onShortcut, true)
  window.addEventListener('storage', onStorage)
  window.addEventListener('resize', fitEditorInViewport)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
})

onBeforeUnmount(() => {
  clearTimeout(closeTimer)
  window.removeEventListener('keydown', onShortcut, true)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('resize', fitEditorInViewport)
  window.removeEventListener('pointerup', scheduleHide)
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  editorResizeObserver?.disconnect()
})
</script>

<style scoped>
.color-panel {
  --flyout-gap: 10px;
  position: relative;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: var(--surface-primary);
  box-shadow: var(--panel-shadow);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.color-indicator {
  display: block;
  width: 22px;
  height: 22px;
  border-radius: 50%;
}

/* Light inks would vanish on a light surface, so they get an outline. */
.color-indicator.white,
.swatch.white {
  border: 1px solid var(--border-color);
  box-sizing: border-box;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* ------------------------------------------------------------ swatch popover */

.color-popover {
  position: absolute;
  left: 100%;
  top: -2px;
  margin-left: var(--flyout-gap);
  width: 188px;
  box-sizing: border-box;
  background: var(--surface-primary);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 4px;
  box-shadow: var(--panel-shadow);
}

.color-popover.editor-open {
  top: auto;
  /* 40px is the editor top; 16px leaves a 10px gap and moves with the viewport shift. */
  bottom: calc(16px - var(--editor-shift));
}

.palette-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  grid-auto-rows: 34px;
  align-items: center;
  justify-items: center;
  width: 100%;
  min-height: 34px;
}

.swatch-slot {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
}

.swatch {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: none;
  padding: 0;
  cursor: pointer;
  flex-shrink: 0;
}

.swatch.selected {
  outline: 2px solid var(--text-primary);
  outline-offset: 2px;
}

.swatch.edit-target {
  outline: 1px dashed var(--text-secondary);
  outline-offset: 2px;
}

.palette-action-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--icon-color);
  background: var(--surface-secondary);
  border: 1px solid var(--border-color);
  transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease;
}

.palette-action-button:hover {
  color: var(--text-primary);
  background: var(--hover-bg);
}

.palette-action-button.active {
  color: var(--selected-text);
  background: var(--selected-bg);
  border-color: transparent;
}

.swatch:focus-visible,
.swatch-delete-button:focus-visible,
.editor-action:focus-visible {
  outline: 2px solid var(--text-primary);
  outline-offset: 2px;
}

.swatch-delete-button {
  position: absolute;
  top: -4px;
  right: -5px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
  padding: 0;
  border: 1px solid var(--border-color);
  border-radius: 50%;
  background: var(--surface-primary);
  color: var(--text-danger, #c62828);
  font-size: 9px;
  line-height: 1;
  cursor: pointer;
  box-shadow: var(--panel-shadow);
}

.swatch-delete-button:hover {
  background: var(--hover-bg);
  color: var(--text-primary);
}

/* ------------------------------------------------------------- custom editor */

.color-editor {
  --editor-gutter: 8px;
  --editor-area-height: 124px;

  /* Library layout tokens: one gutter for every row, and a tighter vertical
     rhythm that pays for the bottom padding below. */
  --padding: 0 var(--editor-gutter);
  --margin-top: 8px;

  /* Map the library palette onto the app theme. */
  --cp-container-bg: var(--surface-primary);
  --cp-container-shadow: var(--panel-shadow);
  --cp-gray-100: var(--surface-secondary);
  --cp-gray-200: var(--border-primary);
  --cp-gray-300: var(--border-secondary);
  --cp-gray-400: var(--text-tertiary);
  --cp-gray-500: var(--text-secondary);
  --cp-gray-600: var(--text-secondary);
  --cp-gray-700: var(--text-primary);
  --cp-gray-800: var(--text-primary);
  --cp-gray-900: var(--text-primary);
  /* Slider thumb: theme ink with a surface-coloured ring (readable on any hue). */
  --cp-primary: var(--text-primary);
  --cp-range-border: var(--surface-primary);
  --cp-range-shadow: rgba(0, 0, 0, 0.4);

  position: absolute;
  left: calc(100% + var(--flyout-gap));
  top: calc(40px + var(--editor-shift)); /* starts exactly below the built-in swatch row */
  z-index: 100;
  width: 280px;
  max-width: min(280px, calc(100vw - 90px));
  box-sizing: border-box;
  padding-bottom: var(--editor-gutter);
  cursor: default;
  background: var(--surface-primary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  box-shadow: var(--panel-shadow);
}

.color-editor :deep(.ck-cp-container) {
  width: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  background: transparent;
  color: var(--text-primary);
  box-shadow: none;
}

/* Top bar as a grid: input-type switch | spacer | our actions (teleported in). */
.color-editor :deep(.ck-cp-menu) {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 6px;
  box-sizing: border-box;
  height: 26px;
  padding: 0 var(--editor-gutter);
}

.color-editor :deep(.ck-cp-controller-bar) {
  grid-column: 1;
  justify-content: flex-start;
  flex-grow: 0;
}

/* The library nudges its buttons up with an inline margin-bottom. */
.color-editor :deep(.ck-cp-menu .cp-btn) {
  height: 22px !important; /* the library forces 30px with !important */
  margin: 0 !important;
  padding: 0 6px;
  gap: 2px;
  line-height: 1;
  border: 1px solid var(--border-color);
}

.color-editor :deep(.ck-cp-menu .cp-btn:hover) {
  background: var(--hover-bg);
  cursor: pointer;
}

.color-editor :deep(.cp-picker-wrap) {
  height: var(--editor-area-height);
  /* Dragging the colour area must never scroll or zoom the page. This replaces
     the preventDefault() the library used to call from a passive touchmove
     listener (see library-fix/ColorPicker.vue). */
  touch-action: none;
}

/* The pointer sits on arbitrary colours, so it stays white-on-dark in both themes. */
.color-editor :deep(.colour-area-point-circle) {
  display: block !important;
  visibility: visible !important;
  opacity: 1 !important;
  border: 2px solid #fff !important;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65);
  z-index: 5;
}

.color-editor :deep(.picker-hue-range-slider::-webkit-slider-thumb) {
  box-sizing: border-box;
  border-width: 2px;
}

.color-editor :deep(.picker-hue-range-slider::-moz-range-thumb) {
  box-sizing: border-box;
  border-width: 2px;
}

/* Fingers need a bigger handle; it overflows the 8px track, so no extra height. */
@media (pointer: coarse) {
  .color-editor :deep(.picker-hue-range-slider::-webkit-slider-thumb) {
    width: 20px;
    height: 20px;
  }

  .color-editor :deep(.picker-hue-range-slider::-moz-range-thumb) {
    width: 20px;
    height: 20px;
  }
}

/* Teleported into .ck-cp-menu, where it takes the last grid column. */
.editor-actions {
  grid-column: 3;
  display: grid;
  grid-auto-flow: column;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.editor-action {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--surface-secondary);
  color: var(--text-primary);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}

.editor-action:hover:not(:disabled) {
  background: var(--hover-bg);
}

.editor-action--primary {
  border-color: transparent;
  background: var(--selected-bg);
  color: var(--selected-text);
  font-weight: 700;
}

.editor-action--primary:hover:not(:disabled) {
  background: var(--selected-bg);
  filter: brightness(1.15);
}

.editor-action--icon {
  width: 22px;
  padding: 0;
}


.editor-icon {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.editor-icon circle {
  fill: currentColor;
  stroke: none;
}

.editor-action:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>