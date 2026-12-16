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

import { Group, classRegistry } from 'fabric'
import { INK_MODE_AUTO } from '../../config/themes.js'

function hasPaint(value) {
  return value !== null && value !== undefined
    && !['none', 'transparent'].includes(String(value).trim().toLowerCase())
}

/** A selectable semantic text object whose children are renderer output. */
export class TextObject extends Group {
  constructor(children = [], options = {}) {
    const {
      text,
      textDocument,
      textLayoutWidth,
      fontSize,
      fontFamily,
      fontWeight,
      fontStyle,
      textAlign,
      lineHeight,
      charSpacing,
      underline,
      linethrough,
      overline,
      mathboardInkMode,
      ...fabricOptions
    } = options

    super(children, {
      ...fabricOptions,
      subTargetCheck: false,
      interactive: false,
    })

    this.objectKind = 'text'
    this.text = text ?? ''
    this.textDocument = textDocument
    this.textLayoutWidth = textLayoutWidth
    this.fontSize = fontSize ?? 32
    this.fontFamily = fontFamily ?? 'Arial'
    this.fontWeight = fontWeight ?? 400
    this.fontStyle = fontStyle ?? 'normal'
    this.textAlign = textAlign ?? 'left'
    this.lineHeight = lineHeight ?? 1.25
    this.charSpacing = charSpacing ?? 0
    this.underline = underline === true
    this.linethrough = linethrough === true
    this.overline = overline === true
    this.mathboardInkMode = mathboardInkMode ?? INK_MODE_AUTO
  }

  set(key, value) {
    const fill = typeof key === 'string' ? (key === 'fill' ? value : undefined) : key?.fill
    const result = super.set(key, value)
    if (fill !== undefined && this._objects?.length) this.applyInk(fill, { force: true })
    return result
  }

  applyInk(color, { force = false } = {}) {
    if (!force && !hasPaint(this.fill)) return false
    let changed = false
    const walk = object => {
      if (!object || object.mathboardTextErrorIndicator) return
      if (typeof object.applyInk === 'function') {
        changed = object.applyInk(color) || changed
        return
      }
      if (typeof object.getObjects === 'function') {
        object.getObjects().forEach(walk)
        return
      }
      if (hasPaint(object.fill)) {
        object.set('fill', color)
        changed = true
      }
    }
    this.getObjects().forEach(walk)
    super.set('fill', color)
    this.dirty = true
    return changed
  }

  toObject(propertiesToInclude = []) {
    return super.toObject([
      ...propertiesToInclude,
      'objectKind',
      'text',
      'textDocument',
      'textLayoutWidth',
      'fontSize',
      'fontFamily',
      'fontWeight',
      'fontStyle',
      'textAlign',
      'lineHeight',
      'charSpacing',
      'underline',
      'linethrough',
      'overline',
      'mathboardInkMode',
    ])
  }
}

TextObject.type = 'MathBoardText'
classRegistry.setClass(TextObject, TextObject.type)
