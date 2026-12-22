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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import { extendedShapeInkPatch, hasPaint, isExtendedShape } from '../board/objects/shapeInk.js'
import { BoardObjectPolicy } from '../board/BoardObjectPolicy.js'
import { INK_MODE_AUTO, INK_MODE_FIXED } from './themes.js'

const boardObjectPolicy = new BoardObjectPolicy()

// Objects whose board ink lives on "stroke" (pencil strokes, shapes).
// Fabric 7 class type is PascalCase; the deprecated instance getter is lowercase.
const STROKE_INK_TYPES = ['path', 'Path', 'rect', 'Rect', 'circle', 'Circle', 'line', 'Line']
// Objects whose board ink lives on "fill".
const FILL_INK_TYPES = ['i-text', 'IText', 'text', 'Text', 'textbox', 'Textbox']

/**
 * Apply the current board theme to AUTO objects without creating paint on an
 * explicitly unpainted surface. This is separate from applyAutoInk(), which
 * represents the user's explicit "restore automatic ink" action.
 */
export function syncObjectAutoInk(object, config, {
  formulaRenderer,
  objectPolicy = boardObjectPolicy,
} = {}) {
  if (!object) return
  if (objectPolicy.isPlot(object)) {
    object.applyTheme(config)
    return
  }
  if (object.mathboardInkMode !== INK_MODE_AUTO) return
  if (objectPolicy.isFormula(object)) {
    formulaRenderer?.syncInk(object, config)
    return
  }

  const extended = extendedShapeInkPatch(object, config.defaultInk)
  if (extended) {
    object.set(extended)
  } else if (isInkType(object, STROKE_INK_TYPES)) {
    const patch = {}
    if (hasPaint(object.stroke)) patch.stroke = config.defaultInk
    if (isInkType(object, ['circle', 'Circle']) && hasPaint(object.fill)) patch.fill = config.defaultInk
    object.set(patch)
  } else if (isInkType(object, FILL_INK_TYPES) && hasPaint(object.fill)) {
    object.set('fill', config.defaultInk)
  }
}

function isInkType(object, types) {
  if (typeof object.isType === 'function') return object.isType(...types)
  return types.includes(object.type)
}

/**
 * Expand Groups / ActiveSelection into leaf objects that can carry board ink.
 * Formulas are a semantic leaf (including a future Formula Group of paths).
 * Formulas and other non-ink types stay in the list; callers skip them.
 */
export function flattenInkTargets(objects) {
  const out = []
  const walk = (object) => {
    if (!object || typeof object !== 'object') return

    if (boardObjectPolicy.isFormula(object)) {
      out.push(object)
      return
    }

    if (
      boardObjectPolicy.isBoardGroup(object)
      || boardObjectPolicy.isActiveSelection(object)
    ) {
      const members = typeof object.getObjects === 'function' ? object.getObjects() : []
      members.forEach(walk)
      return
    }

    out.push(object)
  }
  if (!Array.isArray(objects)) return out
  objects.forEach(walk)
  return out
}

/**
 * Pen palette presets. `main` is automatic board ink (null value): black on
 * the light board, a light ink on dark and chalkboard. The other presets are
 * fixed document colors; their values can be customized locally by the UI.
 */
export const COLOR_PRESETS = [
  { id: 'main', label: 'Main', value: null },
  { id: 'red', label: 'Red', value: '#d32f2f' },
  { id: 'yellow', label: 'Yellow', value: '#ffeb3b' },
  { id: 'blue', label: 'Blue', value: '#1976d2' },
  { id: 'green', label: 'Green', value: '#2e7d32' },
]

/**
 * Normalize palette input to lowercase #rrggbb. Supports six-digit hex and
 * opaque rgb(r, g, b) strings so the palette editor accepts either format.
 */
export function normalizeHexColor(value) {
  if (typeof value !== 'string') return null
  const input = value.trim()
  const hexMatch = /^#([0-9a-fA-F]{6})$/.exec(input)
  if (hexMatch) return `#${hexMatch[1].toLowerCase()}`

  const rgbMatch = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(input)
  if (!rgbMatch) return null
  const channels = rgbMatch.slice(1).map(Number)
  if (channels.some((channel) => channel < 0 || channel > 255)) return null
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

/**
 * Palette value implied by one board object for the toolbar color state.
 * Returns a lowercase hex when the object carries fixed ink, null when it
 * uses automatic board ink, and undefined when the object has no readable
 * palette ink (formulas, unknown types, invalid color strings).
 */
export function paletteColorFromObject(object) {
  if (!object || typeof object !== 'object') return undefined
  if (boardObjectPolicy.isFormula(object)) return undefined

  let raw
  if (isExtendedShape(object)) raw = hasPaint(object.stroke) ? object.stroke : object.fill
  else if (isInkType(object, STROKE_INK_TYPES)) raw = object.stroke
  else if (isInkType(object, FILL_INK_TYPES)) raw = object.fill
  else return undefined

  if (object.mathboardInkMode !== INK_MODE_FIXED) return null
  const hex = normalizeHexColor(raw)
  return hex === null ? undefined : hex
}

/**
 * Palette value for a multi-object selection. Returns a shared hex or null
 * when every readable member agrees; undefined when the selection is empty,
 * unreadable, or mixed so the toolbar should keep its current color.
 */
export function paletteColorFromSelection(objects) {
  const targets = flattenInkTargets(objects)
  if (targets.length === 0) return undefined

  let agreed
  let hasReadable = false
  for (const object of targets) {
    const color = paletteColorFromObject(object)
    if (color === undefined) continue
    if (!hasReadable) {
      agreed = color
      hasReadable = true
      continue
    }
    if (agreed !== color) return undefined
  }
  return hasReadable ? agreed : undefined
}

function inkPatchForType(object, color, inkMode) {
  const normalized = normalizeHexColor(color)
  if (!object || typeof object !== 'object' || !normalized) return null
  if (boardObjectPolicy.isFormula(object)) return null
  const extended = extendedShapeInkPatch(object, normalized)
  if (extended) return { ...extended, mathboardInkMode: inkMode }
  if (isInkType(object, STROKE_INK_TYPES)) {
    const patch = { stroke: normalized, mathboardInkMode: inkMode }
    // Filled circles (e.g. stamp dots) keep fill in sync with stroke ink.
    if (
      isInkType(object, ['circle', 'Circle'])
      && object.fill
      && object.fill !== 'transparent'
    ) {
      patch.fill = normalized
    }
    return patch
  }
  if (isInkType(object, FILL_INK_TYPES)) {
    return { fill: normalized, mathboardInkMode: inkMode }
  }
  return null
}

function applyInkPatch(object, patch) {
  if (!patch) return false
  const changed = Object.keys(patch).some((key) => object[key] !== patch[key])
  if (!changed) return false
  if (typeof object.set === 'function') object.set(patch)
  else Object.assign(object, patch)
  return true
}

/**
 * Ink change for one selected object. Strokes and shapes keep a transparent
 * fill; text uses fill. Formulas and anything else are left untouched.
 * Returns null when this object cannot take an explicit palette color.
 */
export function explicitInkPatch(object, color) {
  return inkPatchForType(object, color, INK_MODE_FIXED)
}

/**
 * Apply a palette color to one object and lock it as explicit ink.
 * Returns false when nothing changed, so callers can skip a history entry.
 */
export function applyExplicitInk(object, color) {
  return applyInkPatch(object, explicitInkPatch(object, color))
}

/**
 * Restore automatic board ink on one object so it follows theme changes again.
 * Returns false when nothing changed.
 */
export function applyAutoInk(object, defaultInk) {
  return applyInkPatch(object, inkPatchForType(object, defaultInk, INK_MODE_AUTO))
}
