import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyAutoInk,
  applyExplicitInk,
  COLOR_PRESETS,
  flattenInkTargets,
  normalizeHexColor,
  paletteColorFromObject,
  paletteColorFromSelection,
} from '../src/config/colors.js'
import {
  PALETTE_STORAGE_KEY,
  MAX_CUSTOM_COLORS,
  addCustomPaletteColor,
  deleteCustomPaletteColor,
  defaultFixedColors,
  normalizeStoredPalette,
  readStoredPalette,
  resetAllPaletteColors,
  resetPaletteColor,
  updatePaletteColor,
  writeStoredPalette,
} from '../src/config/penPalette.js'

const EXPECTED = [
  ['main', 'Main', null],
  ['red', 'Red', '#d32f2f'],
  ['yellow', 'Yellow', '#ffeb3b'],
  ['blue', 'Blue', '#1976d2'],
  ['green', 'Green', '#2e7d32'],
]

test('COLOR_PRESETS lists main plus four teaching colors in order', () => {
  assert.equal(COLOR_PRESETS.length, 5)
  EXPECTED.forEach(([id, label, value], index) => {
    assert.deepEqual(COLOR_PRESETS[index], { id, label, value })
  })
})

test('normalizeHexColor accepts only six-digit hex', () => {
  assert.equal(normalizeHexColor('#ABCDEF'), '#abcdef')
  assert.equal(normalizeHexColor('  #00ff00  '), '#00ff00')
  assert.equal(normalizeHexColor(null), null)
  assert.equal(normalizeHexColor(123), null)
  assert.equal(normalizeHexColor('#fff'), null)
  assert.equal(normalizeHexColor('#ffffffff'), null)
  assert.equal(normalizeHexColor('red'), null)
})

test('custom hex colors normalize and apply as fixed board ink', () => {
  const path = { type: 'path', stroke: '#000000', mathboardInkMode: 'auto' }
  const customColor = normalizeHexColor('#1A2B3C')

  assert.equal(customColor, '#1a2b3c')
  assert.equal(applyExplicitInk(path, customColor), true)
  assert.equal(path.stroke, '#1a2b3c')
  assert.equal(paletteColorFromObject(path), '#1a2b3c')
})

test('applyExplicitInk accepts Fabric class types and isType', () => {
  const byClassName = { type: 'Rect', stroke: '#000000', fill: 'transparent', mathboardInkMode: 'auto' }
  assert.equal(applyExplicitInk(byClassName, '#1976d2'), true)
  assert.equal(byClassName.stroke, '#1976d2')
  assert.equal(byClassName.mathboardInkMode, 'fixed')

  const byIsType = {
    type: 'deprecated',
    isType: (...types) => types.includes('IText'),
    fill: '#000000',
    mathboardInkMode: 'auto',
  }
  assert.equal(applyExplicitInk(byIsType, '#d32f2f'), true)
  assert.equal(byIsType.fill, '#d32f2f')
})

test('wrapped text uses fill for palette and theme ink', () => {
  const text = { type: 'Textbox', fill: '#010101', mathboardInkMode: 'fixed' }
  assert.equal(paletteColorFromObject(text), '#010101')
  assert.equal(applyExplicitInk(text, '#aa0000'), true)
  assert.equal(text.fill, '#aa0000')
  assert.equal(applyAutoInk(text, '#eeeeee'), true)
  assert.equal(text.fill, '#eeeeee')
  assert.equal(text.mathboardInkMode, 'auto')
})

test('applyExplicitInk recolors a selected stroke, shape, or text and locks it', () => {
  const path = { type: 'path', stroke: '#000000', fill: null, mathboardInkMode: 'auto' }
  assert.equal(applyExplicitInk(path, '#D32F2F'), true)
  assert.equal(path.stroke, '#d32f2f')
  assert.equal(path.fill, null)
  assert.equal(path.mathboardInkMode, 'fixed')

  for (const type of ['rect', 'circle', 'line']) {
    const shape = { type, stroke: '#000000', fill: 'transparent', mathboardInkMode: 'auto' }
    assert.equal(applyExplicitInk(shape, '#2e7d32'), true)
    assert.equal(shape.stroke, '#2e7d32')
    assert.equal(shape.fill, 'transparent')
    assert.equal(shape.mathboardInkMode, 'fixed')
  }

  const text = { type: 'i-text', fill: '#000000', mathboardInkMode: 'auto' }
  assert.equal(applyExplicitInk(text, '#1976d2'), true)
  assert.equal(text.fill, '#1976d2')
  assert.equal(text.mathboardInkMode, 'fixed')

  const plainText = { type: 'text', fill: '#000000', mathboardInkMode: 'auto' }
  assert.equal(applyExplicitInk(plainText, '#ffeb3b'), true)
  assert.equal(plainText.fill, '#ffeb3b')
})

test('applyExplicitInk leaves formulas and unselected-style objects alone', () => {
  const formula = { type: 'image', formulaType: 'katex-formula', stroke: '#000000' }
  assert.equal(applyExplicitInk(formula, '#d32f2f'), false)
  assert.equal(formula.stroke, '#000000')

  const group = { type: 'group', stroke: '#000000' }
  assert.equal(applyExplicitInk(group, '#d32f2f'), false)
  assert.equal(group.stroke, '#000000')

  const already = { type: 'path', stroke: '#d32f2f', mathboardInkMode: 'fixed' }
  assert.equal(applyExplicitInk(already, '#d32f2f'), false)

  const automaticBlack = { type: 'path', stroke: '#000000', mathboardInkMode: 'auto' }
  assert.equal(applyExplicitInk(automaticBlack, '#000000'), true)
  assert.equal(automaticBlack.stroke, '#000000')
  assert.equal(automaticBlack.mathboardInkMode, 'fixed')

  assert.equal(applyExplicitInk({ type: 'path', stroke: '#000000' }, 'red'), false)
  assert.equal(applyExplicitInk(null, '#000000'), false)
})

test('applyExplicitInk prefers the object set method', () => {
  const calls = []
  const path = {
    type: 'rect',
    stroke: '#000000',
    mathboardInkMode: 'auto',
    set(patch) {
      calls.push(patch)
      Object.assign(this, patch)
    },
  }
  assert.equal(applyExplicitInk(path, '#ffffff'), true)
  assert.deepEqual(calls, [{ stroke: '#ffffff', mathboardInkMode: 'fixed' }])
})

test('applyAutoInk restores board default ink and unlocks theme follow', () => {
  const path = { type: 'path', stroke: '#d32f2f', mathboardInkMode: 'fixed' }
  assert.equal(applyAutoInk(path, '#000000'), true)
  assert.equal(path.stroke, '#000000')
  assert.equal(path.mathboardInkMode, 'auto')

  assert.equal(applyAutoInk(path, '#000000'), false)

  const text = { type: 'i-text', fill: '#1976d2', mathboardInkMode: 'fixed' }
  assert.equal(applyAutoInk(text, '#f5f5f5'), true)
  assert.equal(text.fill, '#f5f5f5')
  assert.equal(text.mathboardInkMode, 'auto')

  assert.equal(applyAutoInk({ type: 'image', formulaType: 'katex-formula' }, '#000000'), false)
})

test('paletteColorFromObject maps fixed stroke/fill to hex and auto to null', () => {
  assert.equal(
    paletteColorFromObject({ type: 'path', stroke: '#D32F2F', mathboardInkMode: 'fixed' }),
    '#d32f2f',
  )
  assert.equal(
    paletteColorFromObject({ type: 'rect', stroke: '#1976d2', mathboardInkMode: 'fixed' }),
    '#1976d2',
  )
  assert.equal(
    paletteColorFromObject({ type: 'i-text', fill: '#2e7d32', mathboardInkMode: 'fixed' }),
    '#2e7d32',
  )
  assert.equal(
    paletteColorFromObject({ type: 'path', stroke: '#000000', mathboardInkMode: 'auto' }),
    null,
  )
  assert.equal(
    paletteColorFromObject({ type: 'path', stroke: '#000000' }),
    null,
  )
  assert.equal(
    paletteColorFromObject({ type: 'image', formulaType: 'katex-formula', stroke: '#d32f2f' }),
    undefined,
  )
  assert.equal(paletteColorFromObject({ type: 'group', stroke: '#d32f2f' }), undefined)
  assert.equal(paletteColorFromObject(null), undefined)
})

test('paletteColorFromSelection agrees on one palette value or abstains', () => {
  assert.equal(
    paletteColorFromSelection([
      { type: 'path', stroke: '#d32f2f', mathboardInkMode: 'fixed' },
      { type: 'rect', stroke: '#D32F2F', mathboardInkMode: 'fixed' },
    ]),
    '#d32f2f',
  )
  assert.equal(
    paletteColorFromSelection([
      { type: 'path', stroke: '#000000', mathboardInkMode: 'auto' },
      { type: 'i-text', fill: '#ffffff', mathboardInkMode: 'auto' },
    ]),
    null,
  )
  assert.equal(
    paletteColorFromSelection([
      { type: 'path', stroke: '#d32f2f', mathboardInkMode: 'fixed' },
      { type: 'path', stroke: '#1976d2', mathboardInkMode: 'fixed' },
    ]),
    undefined,
  )
  assert.equal(
    paletteColorFromSelection([
      { type: 'path', stroke: '#d32f2f', mathboardInkMode: 'fixed' },
      { type: 'image', formulaType: 'katex-formula' },
    ]),
    '#d32f2f',
  )
  assert.equal(paletteColorFromSelection([]), undefined)
  assert.equal(paletteColorFromSelection(null), undefined)
})

test('flattenInkTargets walks Groups and ActiveSelection', () => {
  const line = { type: 'line', stroke: '#000000', mathboardInkMode: 'auto' }
  const text = { type: 'text', fill: '#000000', mathboardInkMode: 'auto' }
  const nested = {
    type: 'group',
    getObjects: () => [text],
  }
  const stamp = {
    type: 'Group',
    isType: (...types) => types.includes('Group'),
    getObjects: () => [line, nested],
  }
  assert.deepEqual(flattenInkTargets([stamp]), [line, text])
  assert.deepEqual(flattenInkTargets([line]), [line])
})

test('flattenInkTargets keeps Formula Group as a leaf', () => {
  const child = {
    type: 'Path',
    isType: (...types) => types.includes('Path'),
    stroke: '#000000',
  }
  const formulaGroup = {
    type: 'Group',
    isType: (...types) => types.includes('Group'),
    formulaType: 'katex-formula',
    latex: 'x',
    getObjects: () => [child],
  }
  assert.deepEqual(flattenInkTargets([formulaGroup]), [formulaGroup])
})

test('paletteColorFromSelection reads Group members', () => {
  const group = {
    type: 'group',
    getObjects: () => [
      { type: 'line', stroke: '#d32f2f', mathboardInkMode: 'fixed' },
      { type: 'text', fill: '#d32f2f', mathboardInkMode: 'fixed' },
    ],
  }
  assert.equal(paletteColorFromSelection([group]), '#d32f2f')
})

test('applyExplicitInk updates solid circle fill with stroke', () => {
  const dot = { type: 'circle', stroke: '#000000', fill: '#000000', mathboardInkMode: 'auto' }
  assert.equal(applyExplicitInk(dot, '#1976d2'), true)
  assert.equal(dot.stroke, '#1976d2')
  assert.equal(dot.fill, '#1976d2')
})

test('default palette contains a theme main swatch and four editable built-in colors', () => {
  assert.deepEqual(COLOR_PRESETS.map((preset) => preset.id), ['main', 'red', 'yellow', 'blue', 'green'])
  assert.deepEqual(
    defaultFixedColors().map((entry) => entry.id),
    ['red', 'yellow', 'blue', 'green'],
  )
  assert.equal(COLOR_PRESETS[0].value, null)
})

test('custom colors can be added, normalized, and limited to four', () => {
  let palette = normalizeStoredPalette(null)

  palette = addCustomPaletteColor(palette, '  #A1B2C3  ', 'custom-one')
  palette = addCustomPaletteColor(palette, 'rgb(10, 20, 30)', 'custom-two')
  assert.deepEqual(palette.customColors, [
    { id: 'custom-one', value: '#a1b2c3' },
    { id: 'custom-two', value: '#0a141e' },
  ])

  palette = addCustomPaletteColor(palette, '#111111', 'custom-three')
  palette = addCustomPaletteColor(palette, '#222222', 'custom-four')
  palette = addCustomPaletteColor(palette, '#333333', 'custom-five')
  assert.equal(palette.customColors.length, MAX_CUSTOM_COLORS)
  assert.equal(palette.customColors.at(-1).id, 'custom-four')
})

test('custom colors are rejected unless valid and can be deleted', () => {
  let palette = addCustomPaletteColor(normalizeStoredPalette(null), '#123456', 'custom-one')
  palette = addCustomPaletteColor(palette, 'red', 'invalid')
  assert.equal(palette.customColors.length, 1)

  palette = deleteCustomPaletteColor(palette, 'custom-one')
  assert.deepEqual(palette.customColors, [])
  assert.deepEqual(deleteCustomPaletteColor(palette, 'missing'), palette)
})

test('custom colors can be edited', () => {
  let palette = addCustomPaletteColor(normalizeStoredPalette(null), '#123456', 'custom-one')
  palette = updatePaletteColor(palette, 'custom-one', '#ABCDEF')

  assert.deepEqual(palette.customColors, [
    { id: 'custom-one', value: '#abcdef' },
  ])
})

test('all four editable default colors can be edited', () => {
  let palette = normalizeStoredPalette(null)
  const edits = [
    ['red', '#010101'],
    ['yellow', '#020202'],
    ['blue', '#030303'],
    ['green', '#040404'],
  ]

  for (const [id, value] of edits) {
    palette = updatePaletteColor(palette, id, value)
  }

  assert.deepEqual(
    Object.fromEntries(palette.fixedColors.map((entry) => [entry.id, entry.value])),
    {
      red: '#010101',
      yellow: '#020202',
      blue: '#030303',
      green: '#040404',
    },
  )
})

test('resetting one built-in color restores only that default', () => {
  let palette = normalizeStoredPalette({
    fixedColors: [
      { id: 'red', value: '#111111' },
      { id: 'yellow', value: '#222222' },
      { id: 'blue', value: '#333333' },
      { id: 'green', value: '#444444' },
    ],
  })

  palette = resetPaletteColor(palette, 'blue')
  assert.deepEqual(
    Object.fromEntries(palette.fixedColors.map((entry) => [entry.id, entry.value])),
    {
      red: '#111111',
      yellow: '#222222',
      blue: '#1976d2',
      green: '#444444',
    },
  )
})

test('resetting all built-in colors preserves custom colors', () => {
  let palette = normalizeStoredPalette({
    fixedColors: [
      { id: 'red', value: '#111111' },
      { id: 'yellow', value: '#222222' },
      { id: 'blue', value: '#333333' },
      { id: 'green', value: '#444444' },
    ],
    customColors: [{ id: 'custom-one', value: '#abcdef' }],
  })

  palette = resetAllPaletteColors(palette)
  assert.deepEqual(palette.fixedColors, defaultFixedColors())
  assert.deepEqual(palette.customColors, [
    { id: 'custom-one', value: '#abcdef' },
  ])
})

test('palette persistence writes and reads custom and edited built-in colors', () => {
  const previousWindow = globalThis.window
  const values = new Map()
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  }

  try {
    let palette = normalizeStoredPalette(null)
    palette = updatePaletteColor(palette, 'red', '#112233')
    palette = addCustomPaletteColor(palette, '#445566', 'custom-one')

    writeStoredPalette(palette)
    assert.equal(values.has(PALETTE_STORAGE_KEY), true)

    const restored = readStoredPalette()
    assert.equal(restored.fixedColors.find((entry) => entry.id === 'red').value, '#112233')
    assert.deepEqual(restored.customColors, [
      { id: 'custom-one', value: '#445566' },
    ])
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})
