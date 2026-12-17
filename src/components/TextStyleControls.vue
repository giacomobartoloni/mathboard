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
  <div class="text-style-controls" data-text-editor-control role="group" aria-label="Text formatting"
    @keydown.space.stop @pointerdown.prevent.stop>
    <div class="text-style-options" role="group" aria-label="Text font family">
      <button v-for="(label, family) in fontFamilies" :key="family" type="button"
        class="font-preview" :style="{ fontFamily: family }"
        :aria-label="label" :title="label"
        :aria-pressed="!formatState.fontFamilyMixed && textStyle.fontFamily === family"
        @click="$emit('text-style', { fontFamily: family })">Aa</button>
      <span v-if="formatState.fontFamilyMixed" class="text-style-current">Mixed</span>
      <span v-else-if="!Object.hasOwn(fontFamilies, textStyle.fontFamily)"
        class="text-style-current" :title="textStyle.fontFamily">{{ textStyle.fontFamily }}</span>
    </div>
    <div class="text-style-options" role="group" aria-label="Text font size">
      <button v-for="(size, label) in fontSizes" :key="label" type="button"
        :aria-label="`${label} (${size} px)`" :title="`${size} px`"
        :aria-pressed="!formatState.fontSizeMixed && textStyle.fontSize === size"
        @click="$emit('text-style', { fontSize: size })">{{ label }}</button>
      <span v-if="formatState.fontSizeMixed" class="text-style-current">Mixed</span>
      <span v-else-if="!Object.values(fontSizes).includes(textStyle.fontSize)"
        class="text-style-current">{{ textStyle.fontSize }} px</span>
    </div>
    <div class="text-style-options text-mark-options" role="group" aria-label="Text styles">
      <button type="button" class="mark-button mark-bold" aria-label="Bold" title="Bold"
        :aria-pressed="formatState.bold" @pointerdown.prevent @click="$emit('format-text', 'bold')">B</button>
      <button type="button" class="mark-button mark-italic" aria-label="Italic" title="Italic"
        :aria-pressed="formatState.italic" @pointerdown.prevent @click="$emit('format-text', 'italic')">I</button>
      <button type="button" class="mark-button mark-underline" aria-label="Underline" title="Underline"
        :aria-pressed="formatState.underline" @pointerdown.prevent @click="$emit('format-text', 'underline')">U</button>
    </div>
    <button v-if="isEditing" class="text-style-finish" type="button" data-text-editor-control
      @pointerdown.prevent @click="$emit('finish')">Done</button>
  </div>
</template>

<script>
export default {
  name: "TextStyleControls",
  props: {
    textStyle: { type: Object, required: true },
    isTyping: { type: Boolean, default: false },
    isEditing: { type: Boolean, default: false },
    formatState: { type: Object, default: () => ({}) },
  },
  emits: ["text-style", "format-text", "finish"],
  computed: {
    fontFamilies() {
      return { Arial: 'Sans', serif: 'Serif', monospace: 'Mono' }
    },
    fontSizes() {
      return { S: 24, M: 32, L: 48, XL: 64 }
    },
  },
}
</script>

<style scoped>
.text-style-controls {
  position: fixed;
  z-index: 1101;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  box-sizing: border-box;
  width: max-content;
  max-width: min(390px, calc(100vw - 24px));
  gap: 8px;
  padding: 6px;
  border-radius: 8px;
  background: var(--surface-primary);
  box-shadow: var(--panel-shadow);
}
.text-style-options {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.text-style-options button,
.text-style-current {
  min-width: 32px;
  min-height: 34px;
  padding: 4px 6px;
  font-size: 13px;
}
.text-style-options button {
  appearance: none;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease, transform 0.2s ease;
}
.text-style-options button:hover {
  background-color: var(--hover-bg);
  transform: translateY(-1px);
}
.text-style-options button:focus-visible {
  outline: 2px solid var(--text-primary);
  outline-offset: -2px;
}
.text-style-options + .text-style-options {
  border-inline-start: 1px solid var(--border-color);
  padding-inline-start: 7px;
}
.text-style-options .font-preview {
  font-size: 17px;
  line-height: 1;
}
.text-style-options [aria-pressed="true"],
.text-style-current {
  background: var(--selected-bg);
  color: var(--selected-text);
  border-radius: 5px;
}
.text-mark-options { gap: 2px; }
.text-mark-options .mark-button { min-width: 30px; font-size: 15px; }
.mark-bold { font-weight: 700; }
.mark-italic { font-style: italic; }
.mark-underline { text-decoration: underline; text-underline-offset: 3px; }
.text-style-finish {
  border: 0;
  border-radius: 5px;
  padding: 4px 8px;
  background: var(--selected-bg);
  color: var(--selected-text);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.text-style-current {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  align-content: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (pointer: coarse) {
  .text-style-options button { min-height: 40px; }
}

@media (max-width: 760px), (pointer: coarse) and (max-width: 1000px) {
  .text-style-controls {
    top: auto;
    /* Reserve the 56px view bar and a gap above its bottom inset. */
    bottom: calc(max(12px, env(safe-area-inset-bottom)) + 64px);
  }
}
@media (max-width: 430px) {
  .text-style-controls {
    bottom: calc(var(--mobile-support-bottom) + 2px);
    left: max(12px, env(safe-area-inset-left));
    right: 72px;
    transform: none;
    width: auto;
    max-width: none;
    flex-wrap: nowrap;
    gap: 4px;
    padding-inline: 4px;
  }
  .text-style-options {
    flex: 0 0 auto;
    min-width: 0;
    gap: 2px;
  }
  .text-style-options + .text-style-options {
    flex: 0 0 auto;
    padding-inline-start: 4px;
  }
  .text-style-options button {
    flex: 0 0 auto;
    min-width: 0;
    padding-inline: 2px;
  }
  .text-style-controls { overflow-x: auto; justify-content: flex-start; }
  .text-style-finish { flex: 0 0 auto; }
  .text-style-current {
    flex-basis: 100%;
    min-height: 20px;
    font-size: 11px;
  }
}
</style>
