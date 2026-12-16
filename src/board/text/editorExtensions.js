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

import {
  Extension,
  Mark,
  mergeAttributes,
  markInputRule,
  textblockTypeInputRule,
  wrappingInputRule,
} from '@tiptap/core'

function isEscaped(text, index) {
  let backslashes = 0
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) backslashes += 1
  return backslashes % 2 === 1
}

function literalDollarOffsets(editor, text) {
  const selection = editor.state.selection
  if (!selection.$from) return new Set()
  const start = selection.$from.parentOffset - text.length
  const offsets = new Set()
  let position = 0
  selection.$from.parent.forEach(node => {
    if (node.isText && node.marks.some(mark => mark.type.name === 'literalDollar')) {
      for (let index = 0; index < node.text.length; index += 1) {
        if (node.text[index] === '$') offsets.add(position + index - start)
      }
    }
    position += node.nodeSize
  })
  return offsets
}

function hasOpenMath(text, literalDollars = new Set()) {
  let inlineOpen = false
  let blockOpen = false
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '$' || isEscaped(text, index) || literalDollars.has(index)) continue
    if (text[index + 1] === '$') {
      if (blockOpen) blockOpen = false
      else if (!inlineOpen) blockOpen = true
      index += 1
    } else if (!blockOpen) {
      inlineOpen = !inlineOpen
    }
  }
  return inlineOpen || blockOpen
}

function outsideMath(pattern, editor) {
  return (text) => {
    const match = pattern.exec(text)
    const literalDollars = literalDollarOffsets(editor, text)
    if (!match || hasOpenMath(text.slice(0, match.index), literalDollars)) return null
    return { index: match.index, text: match[0], match }
  }
}

/** Keeps stored LaTeX delimiters distinguishable from literal dollar text. */
export const LaTeXSource = Mark.create({
  name: 'latexSource',
  inclusive: false,

  parseHTML() {
    return []
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-latex-source': '' }), 0]
  },
})

/** Preserves escaped literal dollars without exposing the escape in the editor. */
export const LiteralDollar = Mark.create({
  name: 'literalDollar',
  inclusive: false,

  parseHTML() {
    return []
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-literal-dollar': '' }), 0]
  },
})

/** The app supports only these Markdown typing shortcuts, outside LaTeX source. */
export const MathBoardMarkdownShortcuts = Extension.create({
  name: 'mathBoardMarkdownShortcuts',

  addInputRules() {
    const { marks, nodes } = this.editor.schema
    const outside = pattern => outsideMath(pattern, this.editor)
    return [
      markInputRule({ find: outside(/\*\*([^*\n]+)\*\*$/), type: marks.bold }),
      markInputRule({ find: outside(/(^|\s)\*([^*\n]+)\*$/), type: marks.italic }),
      textblockTypeInputRule({
        find: outside(/^#{1,2}\s$/),
        type: nodes.heading,
        getAttributes: match => ({ level: match[0].trim().length }),
      }),
      wrappingInputRule({ find: outside(/^-\s$/), type: nodes.bulletList }),
      wrappingInputRule({ find: outside(/^1\.\s$/), type: nodes.orderedList }),
    ]
  },
})
