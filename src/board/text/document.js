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

export const TEXT_DOCUMENT_VERSION = 1
export const TEXT_DOCUMENT_MAX_LENGTH = 100_000
export const TEXT_LATEX_MAX_LENGTH = 10_000
export const RICH_TEXT_DEFAULT_WIDTH = 480

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'bulletList', 'orderedList', 'blockMath'])
const INLINE_TYPES = new Set(['text', 'hardBreak', 'inlineMath', 'literalDollar'])
const MARK_TYPES = new Set(['bold', 'italic', 'underline'])
const TEXT_STYLE_MARK = 'textStyle'
const TEXT_STYLE_KEYS = ['fontFamily', 'fontSize']

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyKeys(value, keys) {
  return isRecord(value) && Object.keys(value).every(key => keys.includes(key))
}

function invalid(path) {
  throw new Error(`Invalid text document at ${path}.`)
}

export function isValidTextFontFamily(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) return false
  return !Array.from(value).some(character => {
    const code = character.codePointAt(0)
    return code <= 31 || code === 127
  })
}

export function isValidTextFontSize(value) {
  return Number.isFinite(value) && value > 0 && value <= 100_000
}

function validateMarks(marks, path) {
  if (!Array.isArray(marks)) invalid(path)
  marks.forEach((mark, index) => {
    const markPath = `${path}[${index}]`
    if (mark?.type === TEXT_STYLE_MARK) {
      if (!hasOnlyKeys(mark, ['type', 'attrs']) || !isRecord(mark.attrs)
        || !hasOnlyKeys(mark.attrs, TEXT_STYLE_KEYS)
        || Object.keys(mark.attrs).length === 0) invalid(markPath)
      if ('fontFamily' in mark.attrs && !isValidTextFontFamily(mark.attrs.fontFamily)) invalid(`${markPath}.attrs.fontFamily`)
      if ('fontSize' in mark.attrs && !isValidTextFontSize(mark.attrs.fontSize)) invalid(`${markPath}.attrs.fontSize`)
      return
    }
    if (!hasOnlyKeys(mark, ['type']) || !MARK_TYPES.has(mark.type)) invalid(markPath)
  })
}

function validateInline(node, path, state) {
  if (!isRecord(node) || !INLINE_TYPES.has(node.type)) invalid(path)
  state.nodes += 1
  if (state.nodes > 4_000) invalid(path)

  if (node.type === 'text') {
    if (!hasOnlyKeys(node, ['type', 'text', 'marks']) || typeof node.text !== 'string') invalid(path)
    state.length += node.text.length
    if (node.marks !== undefined) {
      validateMarks(node.marks, `${path}.marks`)
    }
    return
  }

  if (node.type === 'literalDollar') {
    if (!hasOnlyKeys(node, ['type', 'marks'])) invalid(path)
    if (node.marks !== undefined) {
      validateMarks(node.marks, `${path}.marks`)
    }
    state.length += 1
    return
  }

  if (node.type === 'hardBreak') {
    if (!hasOnlyKeys(node, ['type'])) invalid(path)
    state.length += 1
    return
  }

  if (!hasOnlyKeys(node, ['type', 'latex']) || typeof node.latex !== 'string'
    || !node.latex.trim() || node.latex.length > TEXT_LATEX_MAX_LENGTH) invalid(path)
  state.length += node.latex.length + 2
}

function validateBlock(node, path, state, depth) {
  if (depth > 8 || !isRecord(node) || !BLOCK_TYPES.has(node.type)) invalid(path)
  state.nodes += 1
  if (state.nodes > 4_000) invalid(path)

  if (node.type === 'paragraph') {
    if (!hasOnlyKeys(node, ['type', 'content']) || !Array.isArray(node.content)) invalid(path)
    node.content.forEach((child, index) => validateInline(child, `${path}.content[${index}]`, state))
    return
  }

  if (node.type === 'heading') {
    if (!hasOnlyKeys(node, ['type', 'attrs', 'content']) || !isRecord(node.attrs)
      || !hasOnlyKeys(node.attrs, ['level']) || ![1, 2].includes(node.attrs.level)
      || !Array.isArray(node.content)) invalid(path)
    node.content.forEach((child, index) => validateInline(child, `${path}.content[${index}]`, state))
    return
  }

  if (node.type === 'blockMath') {
    if (!hasOnlyKeys(node, ['type', 'latex']) || typeof node.latex !== 'string'
      || !node.latex.trim() || node.latex.length > TEXT_LATEX_MAX_LENGTH) invalid(path)
    state.length += node.latex.length + 4
    return
  }

  if (!hasOnlyKeys(node, ['type', 'content']) || !Array.isArray(node.content) || !node.content.length) invalid(path)
  node.content.forEach((item, index) => {
    const itemPath = `${path}.content[${index}]`
    if (!isRecord(item) || item.type !== 'listItem' || !hasOnlyKeys(item, ['type', 'content'])
      || !Array.isArray(item.content) || !item.content.length) invalid(itemPath)
    item.content.forEach((child, childIndex) => {
      if (!isRecord(child) || !['paragraph', 'heading', 'blockMath'].includes(child.type)) invalid(`${itemPath}.content[${childIndex}]`)
      validateBlock(child, `${itemPath}.content[${childIndex}]`, state, depth + 1)
    })
  })
}

/** Validate the deliberately small, versioned subset used by the board. */
export function validateTextDocument(value) {
  if (!hasOnlyKeys(value, ['version', 'document']) || value.version !== TEXT_DOCUMENT_VERSION
    || !isRecord(value.document) || value.document.type !== 'doc'
    || !hasOnlyKeys(value.document, ['type', 'content']) || !Array.isArray(value.document.content)) {
    invalid('root')
  }
  const state = { nodes: 1, length: 0 }
  value.document.content.forEach((node, index) => {
    if (!isRecord(node) || !BLOCK_TYPES.has(node.type)) invalid(`document.content[${index}]`)
    validateBlock(node, `document.content[${index}]`, state, 0)
  })
  if (state.length > TEXT_DOCUMENT_MAX_LENGTH) invalid('document.content')
  return value
}

/** A font chosen for the whole object supersedes inline families only. */
export function withoutInlineFontFamilies(textDocument) {
  const copy = structuredClone(textDocument)
  function visit(node) {
    node.content?.forEach(visit)
    if (!node.marks) return
    node.marks = node.marks.filter(mark => {
      if (mark.type !== TEXT_STYLE_MARK) return true
      delete mark.attrs.fontFamily
      return Object.keys(mark.attrs).length > 0
    })
    if (!node.marks.length) delete node.marks
  }
  visit(copy.document)
  return copy
}

export function emptyEditorDocument() {
  return { type: 'doc', content: [{ type: 'paragraph', content: [] }] }
}

/** Convert old string-only text into the editor's JSON format without losing line breaks. */
export function legacyTextToEditorDocument(text = '') {
  const content = []
  const lines = String(text).split('\n')
  lines.forEach((line, index) => {
    if (index) content.push({ type: 'hardBreak' })
    if (line) content.push({ type: 'text', text: line })
  })
  return { type: 'doc', content: [{ type: 'paragraph', content }] }
}

function isEscaped(text, index) {
  let backslashes = 0
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) backslashes += 1
  return backslashes % 2 === 1
}

function findClosingMath(text, start) {
  for (let index = start; index < text.length && text[index] !== '\n'; index += 1) {
    if (text[index] === '$' && !isEscaped(text, index) && text[index + 1] !== '$') return index
  }
  return -1
}

function parseInlineSource(text, marks = []) {
  const result = []
  let plain = ''
  const flush = () => {
    if (plain) result.push({ type: 'text', text: plain, ...(marks.length ? { marks } : {}) })
    plain = ''
  }

  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\\' && text[index + 1] === '$' && !isEscaped(text, index)) {
      flush()
      result.push({ type: 'literalDollar', ...(marks.length ? { marks } : {}) })
      index += 1
      continue
    }
    if (text[index] !== '$' || text[index + 1] === '$' || isEscaped(text, index)) {
      plain += text[index]
      continue
    }

    const close = findClosingMath(text, index + 1)
    if (close < 0 || close === index + 1) {
      plain += '$'
      continue
    }
    flush()
    result.push({ type: 'inlineMath', latex: text.slice(index + 1, close) })
    index = close
  }
  flush()
  return result
}

function textNodeSource(node) {
  if (node.type === 'text') return node.text
  if (node.type === 'hardBreak') return '\n'
  if (node.type === 'literalDollar') return '$'
  return ''
}

function formattedMarks(node) {
  return (node.marks || []).flatMap((mark) => {
    if (MARK_TYPES.has(mark.type)) return [{ type: mark.type }]
    if (mark.type !== TEXT_STYLE_MARK) return []
    const attrs = Object.fromEntries(TEXT_STYLE_KEYS
      .filter(key => mark.attrs?.[key] !== null && mark.attrs?.[key] !== undefined)
      .map(key => [key, mark.attrs[key]]))
    return Object.keys(attrs).length ? [{ type: TEXT_STYLE_MARK, attrs }] : []
  })
}

function convertInlineNode(node) {
  if (node.type === 'text') {
    const marks = formattedMarks(node)
    const nodeMarks = node.marks || []
    if (nodeMarks.some(mark => mark.type === 'literalDollar') && node.text === '$') {
      return [{ type: 'literalDollar', ...(marks.length ? { marks } : {}) }]
    }
    const isLaTeXSource = nodeMarks.some(mark => mark.type === 'latexSource')
    if (isLaTeXSource) {
      const match = /^\$([^$\n]+)\$$/u.exec(node.text)
      if (match?.[1].trim()) return [{ type: 'inlineMath', latex: match[1] }]
      return [{ type: 'text', text: node.text, ...(marks.length ? { marks } : {}) }]
    }
    return parseInlineSource(node.text, marks)
  }
  if (node.type === 'hardBreak') return [{ type: 'hardBreak' }]
  return []
}

function convertEditorInlineNodes(nodes) {
  const result = []
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]
    const isLaTeXSource = node.type === 'text'
      && (node.marks || []).some(mark => mark.type === 'latexSource')
    if (!isLaTeXSource) {
      result.push(...convertInlineNode(node))
      continue
    }

    const sourceNodes = [node]
    while (nodes[index + 1]?.type === 'text'
      && (nodes[index + 1].marks || []).some(mark => mark.type === 'latexSource')) {
      sourceNodes.push(nodes[index + 1])
      index += 1
    }
    const source = sourceNodes.map(child => child.text).join('')
    const match = /^\$([^$\n]+)\$$/u.exec(source)
    if (match?.[1].trim()) {
      result.push({ type: 'inlineMath', latex: match[1] })
    } else {
      sourceNodes.forEach(child => result.push(...parseInlineSource(child.text, formattedMarks(child))))
    }
  }
  return result
}

function convertEditorBlock(node) {
  if (node.type === 'paragraph' || node.type === 'heading') {
    // ProseMirror omits `content` when serializing an empty paragraph.
    const content = node.content ?? []
    const source = content.map(textNodeSource).join('')
    const isPlainSource = content.every(child => child.type === 'text' && !(child.marks || []).length)
    const isMarkedFormulaSource = content.length > 0
      && content.every(child => child.type === 'text'
        && (child.marks || []).some(mark => mark.type === 'latexSource'))
    const blockFormula = node.type === 'paragraph'
      && (isPlainSource || isMarkedFormulaSource)
      ? /^\$\$([\s\S]+)\$\$$/.exec(source)
      : null
    if (blockFormula?.[1].trim()) return [{ type: 'blockMath', latex: blockFormula[1] }]
    const block = {
      type: node.type,
      ...(node.type === 'heading' ? { attrs: { level: node.attrs?.level === 2 ? 2 : 1 } } : {}),
      content: convertEditorInlineNodes(content),
    }
    return [block]
  }

  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return [{
      type: node.type,
      content: node.content.map(item => ({
        type: 'listItem',
        content: item.content.flatMap(convertEditorBlock),
      })),
    }]
  }
  return []
}

export function textDocumentFromEditorDocument(editorDocument) {
  const document = {
    type: 'doc',
    content: (editorDocument?.content || []).flatMap(convertEditorBlock),
  }
  return validateTextDocument({ version: TEXT_DOCUMENT_VERSION, document })
}

function editorInline(node) {
  const marks = (node.marks || []).map(mark => ({
    type: mark.type,
    ...(mark.type === TEXT_STYLE_MARK ? { attrs: { ...mark.attrs } } : {}),
  }))
  if (node.type === 'inlineMath') {
    return { type: 'text', text: `$${node.latex}$`, marks: [{ type: 'latexSource' }] }
  }
  if (node.type === 'literalDollar') {
    return {
      type: 'text',
      text: '$',
      marks: [{ type: 'literalDollar' }, ...marks],
    }
  }
  if (node.type === 'text') {
    return { type: 'text', text: node.text, ...(marks.length ? { marks } : {}) }
  }
  if (node.type === 'hardBreak') return { type: 'hardBreak' }
  return null
}

function editorBlock(node) {
  if (node.type === 'blockMath') {
    return {
      type: 'paragraph',
      content: [{ type: 'text', text: `$$${node.latex}$$`, marks: [{ type: 'latexSource' }] }],
    }
  }
  if (node.type === 'paragraph' || node.type === 'heading') {
    return {
      type: node.type,
      ...(node.type === 'heading' ? { attrs: { level: node.attrs.level } } : {}),
      content: node.content.map(editorInline).filter(Boolean),
    }
  }
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return {
      type: node.type,
      content: node.content.map(item => ({ type: 'listItem', content: item.content.map(editorBlock) })),
    }
  }
  return null
}

/** Open math as editable source while retaining surrounding rich-text marks. */
export function textDocumentToEditorDocument(value) {
  validateTextDocument(value)
  return {
    type: 'doc',
    content: value.document.content.map(editorBlock).filter(Boolean),
  }
}

function inlinePlainText(nodes) {
  return nodes.map((node) => {
    if (node.type === 'text') return node.text
    if (node.type === 'inlineMath') return `$${node.latex}$`
    if (node.type === 'hardBreak') return '\n'
    if (node.type === 'literalDollar') return '$'
    return ''
  }).join('')
}

function blockPlainText(node) {
  if (node.type === 'blockMath') return `$$${node.latex}$$`
  if (node.type === 'paragraph' || node.type === 'heading') return inlinePlainText(node.content)
  if (node.type === 'bulletList') return node.content.map(item => `• ${item.content.map(blockPlainText).join('\n')}`).join('\n')
  if (node.type === 'orderedList') return node.content.map((item, index) => `${index + 1}. ${item.content.map(blockPlainText).join('\n')}`).join('\n')
  return ''
}

/** Plain projection for older readers and string-based agent commands. */
export function textDocumentToPlainText(value) {
  validateTextDocument(value)
  return value.document.content.map(blockPlainText).join('\n')
}

export function isStructuredTextDocument(value) {
  return Boolean(value && value.version === TEXT_DOCUMENT_VERSION && value.document?.type === 'doc')
}
