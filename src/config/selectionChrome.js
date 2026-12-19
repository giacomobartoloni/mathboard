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

import { Control, controlsUtils } from 'fabric'
import { normalizeBoardTheme } from './themes.js'

/**
 * Selection chrome is presentation. It is not document ink: none of these
 * fields are stroke, fill, or mathboardInkMode.
 */
const BOARD_CHROME = {
  light: {
    borderColor: '#1565c0',
    cornerColor: '#ffffff',
    cornerStrokeColor: '#1565c0',
    selectionColor: 'rgba(21, 101, 192, 0.08)',
    selectionBorderColor: '#1565c0',
  },
  dark: {
    borderColor: '#80deea',
    cornerColor: '#ffffff',
    cornerStrokeColor: '#80deea',
    selectionColor: 'rgba(128, 222, 234, 0.10)',
    selectionBorderColor: '#80deea',
  },
  chalkboard: {
    borderColor: '#ffe082',
    cornerColor: '#fffaf0',
    cornerStrokeColor: '#ffe082',
    selectionColor: 'rgba(255, 224, 130, 0.10)',
    selectionBorderColor: '#ffe082',
  },
}

/**
 * Fabric control colors for one board theme, plus handle sizes.
 * cornerSize is the desktop handle. touchCornerSize is the touch hit area
 * and does not grow the painted handle.
 */
export function selectionChromeForBoard(boardTheme) {
  const theme = normalizeBoardTheme(boardTheme)
  return {
    ...BOARD_CHROME[theme],
    cornerSize: 11,
    touchCornerSize: 32,
    transparentCorners: false,
    cornerStyle: 'circle',
    borderScaleFactor: 1.35,
    padding: 4, // default for newly created generic Fabric objects
    selectionLineWidth: 1,
    selectionDashArray: [5, 4], // drag-to-select marquee; object borders remain solid
  }
}

// Fabric control keys at side midpoints. Keep corner scaling and rotation handles.
const HIDDEN_SIDE_CONTROLS = Object.freeze({
  mt: false,
  mr: false,
  mb: false,
  ml: false,
})
const VISIBLE_SIDE_CONTROLS = Object.freeze({
  mt: true,
  mr: true,
  mb: true,
  ml: true,
})

// Rectangles can change their intrinsic dimensions without scaling the stroke.
const RECT_SIDE_CONTROLS = {
  ...controlsUtils.createResizeControls(),
  mt: new Control({
    x: 0,
    y: -0.5,
    actionHandler: controlsUtils.changeHeight,
    cursorStyleHandler: controlsUtils.scaleSkewCursorStyleHandler,
    actionName: 'resizing',
  }),
  mb: new Control({
    x: 0,
    y: 0.5,
    actionHandler: controlsUtils.changeHeight,
    cursorStyleHandler: controlsUtils.scaleSkewCursorStyleHandler,
    actionName: 'resizing',
  }),
}

// Curves retain their native scale transform. Opt into a uniform stroke only
// when a side handle scales the shape, preserving existing board appearance.
const curveControls = controlsUtils.createObjectDefaultControls()
const CURVE_SIDE_CONTROLS = Object.fromEntries(
  Object.keys(VISIBLE_SIDE_CONTROLS).map(key => {
    const control = curveControls[key]
    const scaleWithUniformStroke = controlsUtils.wrapWithFixedAnchor((event, transform, x, y) => {
      const { target } = transform
      target.set('strokeUniform', true)
      const changed = control.actionHandler(event, transform, x, y)
      if (!changed) target.set('strokeUniform', false)
      return changed
    })
    return [key, new Control({
      ...control,
      actionHandler(event, transform, x, y) {
        const action = control.getActionName(event, this, transform.target)
        if (transform.target.strokeUniform || !action.startsWith('scale')) {
          return control.actionHandler(event, transform, x, y)
        }
        return scaleWithUniformStroke(event, transform, x, y)
      },
    })]
  }),
)

const CANVAS_MARQUEE_KEYS = [
  'selectionColor',
  'selectionBorderColor',
  'selectionLineWidth',
  'selectionDashArray',
]

/** Control colors for one object (excludes canvas marquee fields). */
export function selectionObjectChromeForBoard(boardTheme) {
  const objectChrome = { ...selectionChromeForBoard(boardTheme) }
  CANVAS_MARQUEE_KEYS.forEach((key) => {
    delete objectChrome[key]
  })
  return objectChrome
}

/**
 * Apply theme-dependent selection chrome to an object and nested Group members.
 * Preserve object-owned padding: Formula and technical Stamp wrappers may use
 * a larger interaction margin than the generic Fabric default.
 * Group children are not canvas top-level objects, so theme changes must walk in.
 */
export function applySelectionObjectChrome(object, objectChrome) {
  if (!object || typeof object.set !== 'function') return

  const themeChrome = { ...objectChrome }
  delete themeChrome.padding
  object.set(themeChrome)
  // Side handles are meaningful for planar shapes. Keep them hidden on text,
  // lines, paths, formulas, Groups and transient ActiveSelections.
  const isRect = object.isType?.('Rect')
  const isCurve = object.isType?.('Circle', 'Ellipse')
  const sideControls = isRect ? RECT_SIDE_CONTROLS : isCurve ? CURVE_SIDE_CONTROLS : null
  if (sideControls && object.controls?.mt !== sideControls.mt) {
    object.controls = { ...object.controls, ...sideControls }
    // Regenerate the curve cache during scaling so the preview stroke stays uniform.
    if (isCurve) object.set('noScaleCache', false)
  }
  const stretchable = isRect || isCurve
  object.setControlsVisibility?.(stretchable ? VISIBLE_SIDE_CONTROLS : HIDDEN_SIDE_CONTROLS)

  const isGroup = typeof object.isType === 'function' && object.isType('Group')
  if (!isGroup || typeof object.getObjects !== 'function') return
  object.getObjects().forEach((child) => applySelectionObjectChrome(child, objectChrome))
}
