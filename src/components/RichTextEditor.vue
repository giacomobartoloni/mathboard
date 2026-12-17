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
along with this program.  If not, see <https://www.gnu.org/licenses/>.
-->

<template>
  <Teleport to="body">
    <div class="rich-text-editor" :style="wrapperStyle" @pointerdown.stop>
      <editor-content :editor="editor" />
    </div>
  </Teleport>
</template>

<script>
import { markRaw } from 'vue'
import { Editor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import { LaTeXSource, LiteralDollar, MathBoardMarkdownShortcuts, TextStyle } from '../board/text/editorExtensions.js'

export default {
  name: 'RichTextEditor',
  components: { EditorContent },
  props: {
    content: { type: Object, required: true },
    baseStyle: { type: Object, required: true },
    position: { type: Object, required: true },
    initialMarks: { type: Object, default: () => ({}) },
    busy: { type: Boolean, default: false },
  },
  emits: ['confirm', 'format-state'],
  data() {
    return { editor: null }
  },
  computed: {
    wrapperStyle() {
      return {
        ...this.position,
        position: 'fixed',
        zIndex: 1099,
        '--text-font-family': this.baseStyle.fontFamily || 'Arial',
        '--text-font-size': `${this.baseStyle.fontSize || 32}px`,
        '--text-fill': this.baseStyle.fill || '#000000',
        fontWeight: this.baseStyle.fontWeight || 400,
        fontStyle: this.baseStyle.fontStyle || 'normal',
        lineHeight: this.baseStyle.lineHeight || 1.25,
        letterSpacing: `${(this.baseStyle.fontSize || 32) * (this.baseStyle.charSpacing || 0) / 1000}px`,
        textDecoration: [
          this.baseStyle.underline && 'underline',
          this.baseStyle.linethrough && 'line-through',
          this.baseStyle.overline && 'overline',
        ].filter(Boolean).join(' ') || 'none',
      }
    },
  },
  mounted() {
    this.editor = markRaw(new Editor({
      content: this.content,
      extensions: [StarterKit.configure({
        blockquote: false,
        code: false,
        codeBlock: false,
        heading: { levels: [1, 2] },
        horizontalRule: false,
        link: false,
        listKeymap: false,
        strike: false,
        trailingNode: false,
      }), LaTeXSource, LiteralDollar, TextStyle, MathBoardMarkdownShortcuts],
      enableInputRules: [MathBoardMarkdownShortcuts],
      enablePasteRules: false,
      editorProps: {
        attributes: {
          'aria-label': 'Text on the board',
          spellcheck: 'true',
        },
      },
      onSelectionUpdate: () => this.emitFormatState(),
      onTransaction: () => this.emitFormatState(),
    }))
    this.$nextTick(() => {
      if (!this.editor) return
      for (const [name, active] of Object.entries(this.initialMarks)) {
        if (active) this.editor.commands.setMark(name)
      }
      this.editor.commands.focus('end')
    })
    document.addEventListener('pointerdown', this.onOutsidePointerDown, true)
    this.emitFormatState()
  },
  beforeUnmount() {
    document.removeEventListener('pointerdown', this.onOutsidePointerDown, true)
    this.editor?.destroy()
  },
  methods: {
    onOutsidePointerDown(event) {
      if (this.busy) return
      const target = event.target
      if (target?.closest?.('.rich-text-editor') || target?.closest?.('[data-text-editor-control]')) return
      if (target?.closest?.('#boardcontainer canvas')) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      this.$emit('confirm', this.editor?.getJSON())
    },
    emitFormatState() {
      if (!this.editor) return
      const styleState = this.textStyleSelectionState()
      this.$emit('format-state', {
        bold: this.editor.isActive('bold'),
        italic: this.editor.isActive('italic'),
        underline: this.editor.isActive('underline'),
        ...styleState,
      })
    },
    textStyleSelectionState() {
      if (!this.editor) return { hasTextSelection: false }
      const { state } = this.editor
      const { from, to, empty } = state.selection
      const selectedValues = { fontFamily: new Set(), fontSize: new Set() }
      let hasTextSelection = false
      if (!empty) {
        state.doc.nodesBetween(from, to, (node) => {
          if (!node.isText) return
          hasTextSelection = true
          const mark = node.marks.find(item => item.type.name === 'textStyle')
          selectedValues.fontFamily.add(mark?.attrs.fontFamily || this.baseStyle.fontFamily || 'Arial')
          selectedValues.fontSize.add(mark?.attrs.fontSize || this.baseStyle.fontSize || 32)
        })
      }
      if (!hasTextSelection) {
        const mark = (state.storedMarks || state.selection.$from.marks())
          .find(item => item.type.name === 'textStyle')
        selectedValues.fontFamily.add(mark?.attrs.fontFamily || this.baseStyle.fontFamily || 'Arial')
        selectedValues.fontSize.add(mark?.attrs.fontSize || this.baseStyle.fontSize || 32)
      }
      const fontFamily = selectedValues.fontFamily.size === 1 ? [...selectedValues.fontFamily][0] : null
      const fontSize = selectedValues.fontSize.size === 1 ? [...selectedValues.fontSize][0] : null
      return {
        hasTextSelection,
        fontFamily,
        fontSize,
        fontFamilyMixed: selectedValues.fontFamily.size > 1,
        fontSizeMixed: selectedValues.fontSize.size > 1,
      }
    },
    hasTextSelection() {
      return this.textStyleSelectionState().hasTextSelection
    },
    clearInlineFontFamilies() {
      const { state, view } = this.editor
      const { tr } = state
      const type = state.schema.marks.textStyle
      state.doc.descendants((node, from) => {
        const mark = type.isInSet(node.marks)
        if (!mark?.attrs.fontFamily) return
        const to = from + node.nodeSize
        tr.removeMark(from, to, type)
        if (mark.attrs.fontSize) tr.addMark(from, to, type.create({ fontSize: mark.attrs.fontSize }))
      })
      if (tr.docChanged) view.dispatch(tr)
    },
    setTextStyle(patch) {
      if (!this.editor || !this.hasTextSelection()) return false
      return this.editor.chain().focus().setTextStyle(patch).run()
    },
    toggleMark(name) {
      if (!this.editor) return false
      const commands = { bold: 'toggleBold', italic: 'toggleItalic', underline: 'toggleUnderline' }
      const command = commands[name]
      if (!command) return false
      return this.editor.chain().focus()[command]().run()
    },
    confirm() {
      if (this.busy) return
      this.$emit('confirm', this.editor?.getJSON())
    },
    getJSON() {
      return this.editor?.getJSON() || null
    },
    focus() {
      this.editor?.commands.focus('end')
    },
  },
}
</script>

<style>
.rich-text-editor {
  box-sizing: border-box;
  min-height: 1.25em;
  color: var(--text-fill);
  font-family: var(--text-font-family);
  font-size: var(--text-font-size);
  line-height: 1.25;
  touch-action: manipulation;
}

.rich-text-editor .tiptap {
  min-height: 1.25em;
  outline: none;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  caret-color: currentColor;
}

.rich-text-editor .tiptap > :first-child { margin-top: 0; }
.rich-text-editor .tiptap > :last-child { margin-bottom: 0; }
.rich-text-editor .tiptap p { margin: 0 0 0.4em; }
.rich-text-editor .tiptap h1 { margin: 0.35em 0; font-size: 1.5em; line-height: 1.15; }
.rich-text-editor .tiptap h2 { margin: 0.3em 0; font-size: 1.25em; line-height: 1.2; }
.rich-text-editor .tiptap ul,
.rich-text-editor .tiptap ol { margin: 0.35em 0; padding-inline-start: 1.3em; }
.rich-text-editor .tiptap li > p { margin: 0.15em 0; }

</style>
