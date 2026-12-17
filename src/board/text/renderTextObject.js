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

import { Text as FabricText } from 'fabric'
import { INK_MODE_AUTO } from '../../config/themes.js'
import {
  RICH_TEXT_DEFAULT_WIDTH,
  textDocumentToPlainText,
  validateTextDocument,
} from './document.js'
import { TextObject } from './TextObject.js'

const BASE_LINE_HEIGHT = 1.25
const PARAGRAPH_GAP = 0.4
const LIST_INDENT = 1.35

function makeText(text, style, position = { x: 0, y: 0 }) {
  return new FabricText(text, {
    left: position.x,
    top: position.y,
    originX: 'left',
    originY: 'top',
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    underline: style.underline,
    linethrough: style.linethrough,
    overline: style.overline,
    textAlign: 'left',
    lineHeight: style.lineHeight ?? 1,
    charSpacing: style.charSpacing ?? 0,
    fill: style.fill,
    selectable: false,
    evented: false,
    objectCaching: false,
  })
}

function withMarks(base, marks = []) {
  const active = new Set(marks.map(mark => mark.type))
  const textStyle = marks.find(mark => mark.type === 'textStyle')?.attrs || {}
  return {
    ...base,
    ...(textStyle.fontFamily ? { fontFamily: textStyle.fontFamily } : {}),
    ...(textStyle.fontSize ? { fontSize: textStyle.fontSize } : {}),
    fontWeight: active.has('bold') ? 700 : base.fontWeight,
    fontStyle: active.has('italic') ? 'italic' : base.fontStyle,
    underline: active.has('underline') || base.underline,
  }
}

function textTokens(text, style) {
  const tokens = []
  const lines = text.split('\n')
  lines.forEach((line, lineIndex) => {
    if (lineIndex) tokens.push({ type: 'break' })
    const words = line.match(/\s+|[^\s]+/gu) || []
    words.forEach(word => tokens.push({ type: 'text', text: word, style }))
  })
  return tokens
}

function measuredText(text, style) {
  const object = makeText(text, style)
  const measured = { width: object.width, height: object.height }
  object.dispose()
  return measured
}

async function tryBuildFormula(buildFormula, spec) {
  try {
    return await buildFormula?.(spec)
  } catch {
    return null
  }
}

function splitLongWord(token, availableWidth) {
  const graphemes = typeof Intl.Segmenter === 'function'
    ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(token.text)].map(item => item.segment)
    : Array.from(token.text)
  const pieces = []
  let current = ''
  graphemes.forEach(grapheme => {
    const candidate = current + grapheme
    if (current && measuredText(candidate, token.style).width > availableWidth) {
      pieces.push({ ...token, text: current })
      current = grapheme
    } else current = candidate
  })
  if (current) pieces.push({ ...token, text: current })
  return pieces
}

function addLinePart(line, part) {
  const previous = line.parts.at(-1)
  if (part.type === 'text' && previous?.type === 'text'
    && previous.style.fontSize === part.style.fontSize
    && previous.style.fontFamily === part.style.fontFamily
    && previous.style.fontWeight === part.style.fontWeight
    && previous.style.fontStyle === part.style.fontStyle
    && previous.style.underline === part.style.underline
    && previous.style.fill === part.style.fill) {
    previous.text += part.text
    const dimensions = measuredText(previous.text, previous.style)
    line.width += dimensions.width - previous.width
    previous.width = dimensions.width
    previous.height = dimensions.height
    line.height = Math.max(line.height, dimensions.height)
  } else {
    line.parts.push(part)
    line.width += part.width
    line.height = Math.max(line.height, part.height)
  }
  if (part.type === 'text' && part.text.trim()) line.hasInk = true
  if (part.type === 'formula') line.hasInk = true
}

function freshLine(style) {
  return {
    parts: [],
    width: 0,
    height: style.fontSize * (style.lineHeight ?? BASE_LINE_HEIGHT),
    hasInk: false,
  }
}

async function inlineTokens(nodes, baseStyle, buildFormula, formulaOptions) {
  const tokens = []
  for (const node of nodes) {
    if (node.type === 'text') {
      tokens.push(...textTokens(node.text, withMarks(baseStyle, node.marks)))
    } else if (node.type === 'literalDollar') {
      tokens.push(...textTokens('$', withMarks(baseStyle, node.marks)))
    } else if (node.type === 'hardBreak') {
      tokens.push({ type: 'break' })
    } else if (node.type === 'inlineMath') {
      const formula = await tryBuildFormula(buildFormula, {
        type: 'formula',
        latex: node.latex,
        left: 0,
        top: 0,
        padding: 0,
        fill: baseStyle.fill,
        mathboardInkMode: formulaOptions.inkMode,
      })
      if (formula && Number.isFinite(formula.width) && formula.width > 0) {
        tokens.push({ type: 'formula', object: formula, width: formula.width, height: formula.height })
      } else {
        const errorStyle = { ...baseStyle }
        const source = makeText(`$${node.latex}$`, errorStyle)
        tokens.push({ type: 'text', text: `$${node.latex}$`, style: errorStyle, width: source.width, height: source.height })
        source.dispose()
        tokens.push({ type: 'error' })
      }
    }
  }
  return tokens
}

function renderLines(tokens, options) {
  const { maxWidth, left, top, baseStyle, children, textAlign = 'left' } = options
  const lines = [freshLine(baseStyle)]
  const pushBreak = () => {
    if (lines.at(-1).parts.at(-1)?.type === 'text') {
      const last = lines.at(-1).parts.at(-1)
      const trimmed = last.text.replace(/\s+$/u, '')
      if (trimmed !== last.text) {
        const before = last.width
        last.text = trimmed
        last.width = measuredText(trimmed, last.style).width
        lines.at(-1).width += last.width - before
      }
    }
    lines.push(freshLine(baseStyle))
  }

  tokens.forEach(token => {
    if (token.type === 'break') {
      pushBreak()
      return
    }
    if (token.type === 'error') {
      const previous = lines.at(-1).parts.at(-1)
      const size = Math.max(12, baseStyle.fontSize * 0.55)
      const style = { ...baseStyle, fontSize: size, fontWeight: 700, fontStyle: 'normal', underline: false, fill: '#c62828' }
      const object = makeText('!', style)
      addLinePart(lines.at(-1), { type: 'object', object, width: object.width, height: object.height })
      void previous
      return
    }

    const tokenWidth = token.type === 'text' ? measuredText(token.text, token.style).width : token.width
    const fragments = token.type === 'text' && !token.text.trim()
      ? [token]
      : token.type === 'text' && tokenWidth > maxWidth
        ? splitLongWord(token, maxWidth)
        : [token]
    fragments.forEach(fragment => {
      const line = lines.at(-1)
      const width = fragment.width ?? measuredText(fragment.text, fragment.style).width
      const isWhitespace = fragment.type === 'text' && !fragment.text.trim()
      if (!isWhitespace && line.hasInk && line.width + width > maxWidth) pushBreak()
      const part = fragment.type === 'formula'
        ? fragment
        : { ...fragment, width, ...measuredText(fragment.text, fragment.style) }
      if (isWhitespace && !lines.at(-1).hasInk) return
      addLinePart(lines.at(-1), part)
    })
  })

  const visibleLines = lines.filter((line, index) => line.parts.length || index === 0)
  let y = top
  visibleLines.forEach((line) => {
    const available = Math.max(0, maxWidth - line.width)
    const alignOffset = textAlign === 'center' ? available / 2 : textAlign === 'right' ? available : 0
    let x = left + alignOffset
    line.parts.forEach((part) => {
      const object = part.type === 'formula' ? part.object
        : part.type === 'object' ? part.object : makeText(part.text, part.style)
      if (part.type === 'object' && object.fill === '#c62828') object.mathboardTextErrorIndicator = true
      object.set({
        left: x,
        top: y + (line.height - part.height) / 2,
        originX: 'left',
        originY: 'top',
        selectable: false,
        evented: false,
      })
      object.setCoords()
      children.push(object)
      x += part.width
    })
    y += line.height
  })
  return y - top
}

async function renderInlineBlock(node, context, styleOverride = {}) {
  const baseStyle = { ...context.style, ...styleOverride }
  const tokens = await inlineTokens(node.content, baseStyle, context.buildFormula, context.formulaOptions)
  return renderLines(tokens, {
    maxWidth: context.width,
    left: context.left,
    top: context.top,
    baseStyle,
    children: context.children,
    textAlign: node.attrs?.textAlign || baseStyle.textAlign,
  })
}

async function renderBlockMath(node, context) {
  const formula = await tryBuildFormula(context.buildFormula, {
    type: 'formula',
    latex: node.latex,
    left: 0,
    top: 0,
    padding: 0,
    fill: context.style.fill,
    mathboardInkMode: context.formulaOptions.inkMode,
  })
  const y = context.top + context.style.fontSize * 0.35
  if (formula && Number.isFinite(formula.width) && formula.width > 0) {
    const x = context.left + Math.max(0, (context.width - formula.width) / 2)
    formula.set({ left: x, top: y, originX: 'left', originY: 'top', selectable: false, evented: false })
    formula.setCoords()
    context.children.push(formula)
    return formula.height + context.style.fontSize * 0.7
  }
  const fallback = makeText(`$$${node.latex}$$ !`, {
    ...context.style,
    fill: '#c62828',
    fontStyle: 'normal',
    underline: false,
  }, { x: context.left, y })
  fallback.mathboardTextErrorIndicator = true
  context.children.push(fallback)
  return fallback.height + context.style.fontSize * 0.7
}

async function renderList(node, context) {
  const indent = context.style.fontSize * LIST_INDENT
  let y = context.top
  for (const [index, item] of node.content.entries()) {
    const marker = node.type === 'bulletList' ? '•' : `${index + 1}.`
    const markerStyle = { ...context.style, fontWeight: node.type === 'bulletList' ? 700 : context.style.fontWeight }
    context.children.push(makeText(marker, markerStyle, { x: context.left, y: y + context.style.fontSize * 0.08 }))
    for (const [blockIndex, block] of item.content.entries()) {
      const top = y + (blockIndex ? context.style.fontSize * PARAGRAPH_GAP : 0)
      const blockContext = {
        ...context,
        left: context.left + indent,
        top,
        width: Math.max(1, context.width - indent),
      }
      const height = block.type === 'blockMath'
        ? await renderBlockMath(block, blockContext)
        : await renderInlineBlock(block, blockContext,
          block.type === 'heading'
            ? { fontSize: context.style.fontSize * (block.attrs.level === 1 ? 1.5 : 1.25), fontWeight: 700 }
            : {})
      y = top + height
    }
    y += context.style.fontSize * PARAGRAPH_GAP
  }
  return y - context.top
}

/** Build the Fabric renderer tree for one semantic rich text object. */
export async function renderTextObject(node, { buildFormula } = {}) {
  const textDocument = validateTextDocument(node.textDocument)
  const style = {
    fontSize: node.fontSize ?? 32,
    fontFamily: node.fontFamily || 'Arial',
    fontWeight: node.fontWeight ?? 400,
    fontStyle: node.fontStyle || 'normal',
    underline: node.underline === true,
    linethrough: node.linethrough === true,
    overline: node.overline === true,
    lineHeight: node.lineHeight ?? BASE_LINE_HEIGHT,
    charSpacing: node.charSpacing ?? 0,
    fill: node.fill || '#000000',
    textAlign: node.textAlign || 'left',
  }
  const width = node.width ?? RICH_TEXT_DEFAULT_WIDTH
  const children = []
  const context = {
    children,
    style,
    width,
    left: node.left ?? 0,
    top: node.top ?? 0,
    buildFormula,
    formulaOptions: { inkMode: node.mathboardInkMode ?? INK_MODE_AUTO },
  }

  let y = context.top
  for (const block of textDocument.document.content) {
    if (block.type === 'blockMath') {
      y += await renderBlockMath(block, { ...context, top: y })
    } else if (block.type === 'bulletList' || block.type === 'orderedList') {
      y += await renderList(block, { ...context, top: y })
    } else {
      const isHeading = block.type === 'heading'
      const scale = isHeading ? (block.attrs.level === 1 ? 1.5 : 1.25) : 1
      if (isHeading) y += style.fontSize * 0.25
      const height = await renderInlineBlock(block, { ...context, top: y }, isHeading
        ? { fontSize: style.fontSize * scale, fontWeight: 700 }
        : {})
      y += height + style.fontSize * (isHeading ? 0.35 : PARAGRAPH_GAP)
    }
  }

  if (!children.length) return null
  const object = new TextObject(children, {
    ...node,
    left: node.left ?? 0,
    top: node.top ?? 0,
    originX: node.originX || 'left',
    originY: node.originY || 'top',
    text: textDocumentToPlainText(textDocument),
    textDocument,
    textLayoutWidth: width,
    fontSize: style.fontSize,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    textAlign: style.textAlign,
    lineHeight: style.lineHeight,
    charSpacing: style.charSpacing,
    underline: style.underline,
    linethrough: style.linethrough,
    overline: style.overline,
    mathboardInkMode: node.mathboardInkMode ?? INK_MODE_AUTO,
  })
  object.setCoords()
  return object
}
