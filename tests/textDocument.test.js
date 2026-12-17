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

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  textDocumentFromEditorDocument,
  textDocumentToPlainText,
  textDocumentToEditorDocument,
  validateTextDocument,
} from '../src/board/text/document.js'

test('empty ProseMirror paragraphs convert to an empty text document', () => {
  const document = textDocumentFromEditorDocument({
    type: 'doc',
    content: [{ type: 'paragraph' }],
  })

  assert.deepEqual(document, {
    version: 1,
    document: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [] }],
    },
  })
  assert.equal(textDocumentToPlainText(document), '')
})

test('per-range font family and size marks round-trip through the saved text document', () => {
  const editorDocument = {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Default ' },
        { type: 'text', text: 'large serif', marks: [
          { type: 'bold' },
          { type: 'textStyle', attrs: { fontFamily: 'serif', fontSize: 48 } },
        ] },
      ],
    }],
  }

  const document = textDocumentFromEditorDocument(editorDocument)
  assert.deepEqual(document.document.content[0].content[1].marks, [
    { type: 'bold' },
    { type: 'textStyle', attrs: { fontFamily: 'serif', fontSize: 48 } },
  ])
  assert.deepEqual(textDocumentToEditorDocument(document).content[0].content[1], editorDocument.content[0].content[1])
  assert.equal(textDocumentToPlainText(document), 'Default large serif')
})

test('text style marks only accept bounded font attributes', () => {
  const documentWith = attrs => ({
    version: 1,
    document: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{
        type: 'text', text: 'Styled', marks: [{ type: 'textStyle', attrs }],
      }] }],
    },
  })

  assert.doesNotThrow(() => validateTextDocument(documentWith({ fontFamily: 'serif', fontSize: 48 })))
  assert.throws(() => validateTextDocument(documentWith({ fontFamily: '' })), /Invalid text document/)
  assert.throws(() => validateTextDocument(documentWith({ fontFamily: 'a'.repeat(129) })), /Invalid text document/)
  assert.throws(() => validateTextDocument(documentWith({ fontSize: 0 })), /Invalid text document/)
  assert.throws(() => validateTextDocument(documentWith({ fontSize: 100001 })), /Invalid text document/)
  assert.throws(() => validateTextDocument(documentWith({ color: 'red' })), /Invalid text document/)
})
