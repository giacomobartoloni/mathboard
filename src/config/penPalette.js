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

// Persistence and colour helpers for the pen palette (see PenColorPicker.vue).
// Stored shape: { fixedColors: [{ id, value }], customColors: [{ id, value }] }.

import { COLOR_PRESETS, normalizeHexColor } from './colors.js'

export const PALETTE_STORAGE_KEY = 'mathboard:pen-color-palette:v1'
export const MAX_CUSTOM_COLORS = 4

/** Editable built-in swatches (everything except the theme-driven "main" ink). */
export function defaultFixedColors() {
  return COLOR_PRESETS
    .filter((preset) => preset.id !== 'main')
    .map((preset) => ({ ...preset }))
}

/** Merge untrusted stored data over the defaults, dropping anything invalid. */
export function normalizeStoredPalette(value) {
  const storedFixed = new Map(
    (Array.isArray(value?.fixedColors) ? value.fixedColors : [])
      .filter((entry) => entry && typeof entry.id === 'string')
      .map((entry) => [entry.id, entry.value]),
  )

  const fixedColors = defaultFixedColors().map((preset) => ({
    ...preset,
    value: normalizeHexColor(storedFixed.get(preset.id)) || preset.value,
  }))

  const customColors = (Array.isArray(value?.customColors) ? value.customColors : [])
    .filter((entry) => entry && typeof entry.id === 'string' && normalizeHexColor(entry.value))
    .slice(0, MAX_CUSTOM_COLORS)
    .map((entry, index) => ({
      // Custom ids must never collide with the built-in swatch ids.
      id: entry.id.startsWith('custom-') ? entry.id : `custom-${index + 1}`,
      value: normalizeHexColor(entry.value),
    }))

  return { fixedColors, customColors }
}

export function readStoredPalette() {
  try {
    const raw = window.localStorage.getItem(PALETTE_STORAGE_KEY)
    return normalizeStoredPalette(raw ? JSON.parse(raw) : null)
  } catch {
    return normalizeStoredPalette(null)
  }
}

export function writeStoredPalette({ fixedColors, customColors }) {
  const payload = {
    fixedColors: fixedColors.map(({ id, value }) => ({ id, value })),
    customColors: customColors.map(({ id, value }) => ({ id, value })),
  }
  try {
    window.localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(payload))
  } catch (error) {
    console.warn('Unable to save the MathBoard color palette locally.', error)
  }
}

export function createCustomColorId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `custom-${crypto.randomUUID()}`
  }
  return `custom-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function addCustomPaletteColor(palette, color, id = createCustomColorId()) {
  const normalized = normalizeStoredPalette(palette)
  const value = normalizeHexColor(color)
  if (!value || normalized.customColors.length >= MAX_CUSTOM_COLORS) return normalized
  return {
    ...normalized,
    customColors: [...normalized.customColors, { id, value }],
  }
}

export function updatePaletteColor(palette, id, color) {
  const normalized = normalizeStoredPalette(palette)
  const value = normalizeHexColor(color)
  if (!value || typeof id !== 'string') return normalized

  return {
    fixedColors: normalized.fixedColors.map((entry) =>
      entry.id === id ? { ...entry, value } : entry),
    customColors: normalized.customColors.map((entry) =>
      entry.id === id ? { ...entry, value } : entry),
  }
}

export function deleteCustomPaletteColor(palette, id) {
  const normalized = normalizeStoredPalette(palette)
  return {
    ...normalized,
    customColors: normalized.customColors.filter((entry) => entry.id !== id),
  }
}

export function resetPaletteColor(palette, id) {
  const preset = defaultFixedColors().find((entry) => entry.id === id)
  if (!preset) return normalizeStoredPalette(palette)
  return updatePaletteColor(palette, id, preset.value)
}

export function resetAllPaletteColors(palette) {
  return {
    fixedColors: defaultFixedColors(),
    customColors: normalizeStoredPalette(palette).customColors,
  }
}

/** First candidate that is a valid colour, as normalised hex; otherwise black. */
export function firstValidHex(...candidates) {
  for (const candidate of candidates) {
    const hex = normalizeHexColor(candidate)
    if (hex) return hex
  }
  return '#000000'
}

/** True for colours that need a visible outline on a light surface (WCAG relative luminance). */
export function isLightHex(value) {
  const hex = normalizeHexColor(value)
  if (!hex) return false
  const [r, g, b] = hex.slice(1).match(/.{2}/g).map((channel) => {
    const c = parseInt(channel, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.72
}