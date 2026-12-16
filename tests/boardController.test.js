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
import { Path, ActiveSelection } from 'fabric'
import { installFabricDomStub } from './helpers/fabric-dom-stub.js'
import { makeControllerCanvas } from './helpers/controller-canvas.js'
import { BoardObjectPolicy } from '../src/board/BoardObjectPolicy.js'
import { FormulaObject } from '../src/formulas/FormulaObject.js'
import { applySnapshot } from '../src/history/commandLog.js'
import { BoardController, BOARD_CONTROLLER_ERROR_CODES as C } from '../src/board/BoardController.js'

installFabricDomStub()

function setup(overrides = {}) {
  const canvas = makeControllerCanvas()
  const history = []
  const controller = new BoardController({
    getCanvas: () => canvas,
    boardObjectPolicy: new BoardObjectPolicy(),
    buildFormula: async (spec) => new FormulaObject([new Path('M 0 0 L 20 20')], { ...spec, latex: spec.latex }),
    pushHistoryCommand: (command) => history.push(command),
    isMutationStable: () => true,
    ...overrides,
  })
  return { canvas, history, controller }
}
const rect = { type: 'rect', left: 100, top: 150, width: 50, height: 40 }
const formula = { type: 'formula', latex: 'x=1', left: 200, top: 150, scaleX: 1.5, angle: 20, opacity: 0.4 }
const rejectsCode = (operation, code) => assert.rejects(operation, (error) => error.code === code)

test('request commit guard prevents a late formula from mutating the live canvas', async () => {
  let finishFormula
  let expired = false
  const { controller, canvas, history } = setup({
    commitGuard: () => { if (expired) throw Object.assign(new Error('expired'), { code: 'command_timeout' }) },
    buildFormula: () => new Promise(resolve => { finishFormula = resolve }),
  })
  const pending = controller.create(formula)
  await Promise.resolve()
  expired = true
  const rendered = new FormulaObject([new Path('M 0 0 L 20 20')], { latex: formula.latex })
  let disposed = false
  const originalDispose = rendered.dispose.bind(rendered)
  rendered.dispose = (...args) => { disposed = true; return originalDispose(...args) }
  finishFormula(rendered)
  await assert.rejects(pending, { code: 'command_timeout' })
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
  assert.equal(disposed, true)
})

test('controller requires an interaction stability boundary', () => {
  assert.throws(() => new BoardController({
    getCanvas: () => makeControllerCanvas(),
    boardObjectPolicy: new BoardObjectPolicy(),
    buildFormula: async () => null,
    pushHistoryCommand: () => {},
  }), /isMutationStable/)
})

test('create returns detached semantic nodes with fresh recursive IDs and one add command', async () => {
  const { controller, canvas, history } = setup()
  const node = await controller.create({ type: 'group', id: 'old-root', objects: [{ ...rect, id: 'old-child' }] })
  assert.equal(node.type, 'group')
  assert.match(node.id, /^mbobj_/)
  assert.match(node.objects[0].id, /^mbobj_/)
  assert.notEqual(node.objects[0].id, node.id)
  assert.equal(canvas.getObjects().length, 1)
  assert.equal(history.length, 1)
  assert.equal(history[0].type, 'add')
  assert.equal(history[0].index, 0)
  assert.equal(canvas.getActiveObject(), null)
  assert.doesNotThrow(() => JSON.stringify(node))
})

test('create supports every semantic primitive and Formula stays atomic', async () => {
  const { controller } = setup()
  for (const spec of [rect, { type: 'circle', radius: 20 }, { type: 'line', x1: 0, y1: 1, x2: 5, y2: 6 },
    { type: 'path', path: [['M', 0, 0], ['L', 20, 20]] }, { type: 'text', text: 'hello' }, formula]) {
    const node = await controller.create(spec)
    assert.equal(node.type, spec.type)
    assert.match(node.id, /^mbobj_/)
    if (spec.type === 'formula') {
      assert.equal(node.latex, 'x=1')
      assert.equal(node.objects, undefined)
      assert.equal(node.mathboardRenderedInkIsLight, undefined)
    }
  }
})

test('creation rejects invalid recursive specs before changing the canvas', async () => {
  const { controller, canvas, history } = setup()
  for (const spec of [null, [], { type: 'ActiveSelection' }, { ...rect, left: Infinity },
    { type: 'text', text: 7 }, { type: 'formula', latex: ' ' }, { type: 'path', path: 'bad' },
    { type: 'line', x1: 0, y1: 0, x2: NaN, y2: 1 }, { type: 'group', objects: [null] }]) {
    await rejectsCode(() => controller.create(spec), C.INVALID_SPEC)
  }
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
})

test('reject malformed paths before creating objects or history entries', async () => {
  const { controller, canvas, history } = setup()
  const bad = [
    [['M', 64, '532'], ['L', 100, 200]],
    [['M', 0, 0], ['L', 10, null]],
    [['M', 0, 0], ['L', Infinity, 10]],
    [['M', 0, 0], ['C', 1, 2]],
    [['M', 0, 0], ['X', 1, 2]],
    [['M', 0, 0], ['Z', 1]],
    [['M', 0, 0], ['A', 10, 10, 0, 2, 0, 20, 20]],
    [['L', 10, 10]],
    [],
  ]
  for (const path of bad) {
    await rejectsCode(() => controller.create({ type: 'path', path }), C.INVALID_SPEC)
  }
  await rejectsCode(() => controller.createMany([
    { type: 'text', text: 'must not persist' },
    { type: 'path', path: [['M', 64, '532'], ['L', 100, 200]] },
  ]), C.INVALID_SPEC)
  await rejectsCode(() => controller.create({
    type: 'group', objects: [{ type: 'path', path: [['M', 0, false]] }],
  }), C.INVALID_SPEC)
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
})

test('valid curve commands retain finite geometry', async () => {
  const { controller } = setup()
  const node = await controller.create({
    type: 'path',
    path: [['M', 0, 0], ['L', 10, 10], ['Q', 15, 20, 20, 10],
      ['C', 25, 5, 30, 15, 40, 0], ['Z']],
  })
  assert.equal(node.type, 'path')
  assert.ok(Number.isFinite(node.left))
  assert.ok(Number.isFinite(node.top))
})

test('createMany commits independent objects in order with one batch history entry', async () => {
  const { controller, canvas, history } = setup()
  await controller.create(rect)
  const nodes = await controller.createMany([rect, { type: 'text', text: 'title' }, formula])
  assert.deepEqual(nodes.map((n) => n.type), ['rect', 'text', 'formula'])
  assert.equal(new Set(nodes.map((n) => n.id)).size, 3)
  assert.equal(canvas.getObjects().length, 4)
  assert.equal(history.length, 2)
  assert.equal(history[1].type, 'batch-add')
  assert.deepEqual(history[1].entries.map((e) => e.index), [1, 2, 3])
})

test('Formula render failure leaves single and batch creation unchanged', async () => {
  for (const buildFormula of [async () => null, async () => { throw new Error('bad TeX') }]) {
    const { controller, canvas, history } = setup({ buildFormula })
    await rejectsCode(() => controller.create(formula), C.FORMULA_RENDER_FAILED)
    await rejectsCode(() => controller.createMany([rect, formula, { type: 'text', text: 'end' }]), C.FORMULA_RENDER_FAILED)
    assert.equal(canvas.getObjects().length, 0)
    assert.equal(history.length, 0)
  }
})

test('delayed Formula creation cannot commit after a board transition reuses the canvas', async () => {
  let finishFormula
  let epoch = 0
  let ready = true
  const lifecycle = {
    capture: () => ({ epoch }),
    isReady: () => ready,
    assertCurrent: (lease) => ready && lease.epoch === epoch,
  }
  const effects = []
  const { controller, canvas, history } = setup({
    lifecycle,
    buildFormula: () => new Promise(resolve => { finishFormula = resolve }),
    onCommittedOperation: effect => effects.push(effect),
  })
  const pending = controller.create(formula)
  await Promise.resolve()
  ready = false
  epoch += 1
  ready = true
  finishFormula(new FormulaObject([new Path('M 0 0 L 20 20')], { latex: formula.latex }))

  await rejectsCode(() => pending, C.NOT_READY)
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
  assert.deepEqual(effects, [])
})

test('failed batch history commit leaves the board unchanged', async () => {
  const { canvas, controller, history } = setup({
    pushHistoryCommand: () => { throw new Error('history failed') },
  })
  await rejectsCode(() => controller.createMany([rect, rect]), C.COMMIT_FAILED)
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
  assert.equal(canvas.renderOnAddRemove, true)
})

test('a declined history command rolls back creation without a committed effect', async () => {
  const effects = []
  const { canvas, controller } = setup({
    pushHistoryCommand: () => false,
    onCommittedOperation: (effect) => effects.push(effect),
  })
  await rejectsCode(() => controller.create(rect), C.COMMIT_FAILED)
  assert.equal(canvas.getObjects().length, 0)
  assert.deepEqual(effects, [])
})

test('committed effects fire once after accepted history, including when presentation fails', async () => {
  const effects = []
  const { canvas, controller, history } = setup({
    onCommittedOperation: (effect) => effects.push(effect),
    afterMutation: () => { throw new Error('panel unavailable') },
  })
  canvas.requestRenderAll = () => { throw new Error('paint unavailable') }
  const logged = []
  const original = console.error
  console.error = (message) => logged.push(message)
  try {
    const node = await controller.create(rect)
    assert.equal(history.length, 1)
    assert.equal(node.type, 'rect')
    assert.deepEqual(effects, [{ kind: 'create', objectKinds: ['shape'] }])
    await controller.update(node.id, { left: 100 })
    assert.equal(history.length, 1)
    assert.equal(effects.length, 1)
  } finally {
    console.error = original
  }
  assert.deepEqual(logged, [
    'Board refresh failed.', 'Board mutation committed, but post-commit refresh failed.',
    'Board refresh failed.', 'Board mutation committed, but post-commit refresh failed.',
  ])
})

test('batch creation, Formula edit and batch deletion report categorical committed effects once', async () => {
  const effects = []
  const { controller } = setup({ onCommittedOperation: (effect) => effects.push(effect) })
  const nodes = await controller.createMany([rect, formula])
  await controller.update(nodes[1].id, { latex: 'x=2' })
  await controller.deleteMany(nodes.map((node) => node.id))
  await controller.clear()
  assert.deepEqual(effects, [
    { kind: 'create', objectKinds: ['shape', 'formula'] },
    { kind: 'formula_edit' },
    { kind: 'delete', objectKinds: ['shape', 'formula'] },
  ])
  assert.equal(JSON.stringify(effects).includes('x=2'), false)
})

test('an analytics callback exception does not undo an accepted history command', async () => {
  const { controller, history, canvas } = setup({
    onCommittedOperation: () => { throw new Error('provider unavailable') },
  })
  const original = console.error
  console.error = () => {}
  try {
    await controller.create(rect)
  } finally {
    console.error = original
  }
  assert.equal(history.length, 1)
  assert.equal(canvas.getObjects().length, 1)
})

test('get traverses Group children while mutation rejects nested IDs', async () => {
  const { controller, history } = setup()
  const group = await controller.create({ type: 'group', objects: [rect] })
  const child = group.objects[0]
  assert.equal(controller.get(child.id).type, 'rect')
  assert.equal(controller.get('missing'), null)
  await rejectsCode(() => controller.update(child.id, { left: 2 }), C.NESTED_OBJECT_UNSUPPORTED)
  await rejectsCode(() => controller.delete(child.id), C.NESTED_OBJECT_UNSUPPORTED)
  await rejectsCode(() => controller.update('missing', { left: 2 }), C.OBJECT_NOT_FOUND)
  await rejectsCode(() => controller.delete('missing'), C.OBJECT_NOT_FOUND)
  assert.equal(history.length, 1)
})

test('getObjects returns detached path arrays in z-order', async () => {
  const { controller, canvas } = setup()
  const nodes = await controller.createMany([{ type: 'path', path: [['M', 0, 0], ['L', 20, 20]] }, rect])
  const observed = controller.getObjects()
  observed[0].path[1][1] = 999
  assert.equal(canvas.getObjects()[0].path[1][1], 20)
  assert.deepEqual(controller.getObjects().map((n) => n.id), nodes.map((n) => n.id))
})

test('transform and text updates preserve identity and produce undoable history', async () => {
  const { controller, canvas, history } = setup()
  const text = await controller.create({ type: 'text', text: 'before', left: 20 })
  const updated = await controller.update(text.id, { text: 'after', left: 80 })
  assert.equal(updated.id, text.id)
  assert.equal(updated.text, 'after')
  assert.equal(updated.left, 80)
  const command = history.at(-1)
  assert.equal(command.type, 'replace')
  assert.equal(history.length, 2)
  canvas.remove(command.added)
  canvas.insertAt(command.index, command.removed)
  assert.equal(controller.get(text.id).text, 'before')
  assert.equal(controller.get(text.id).left, 20)
  canvas.remove(command.removed)
  canvas.insertAt(command.index, command.added)
  await controller.update(text.id, { text: 'after', left: 80 })
  assert.equal(history.length, 2)
})

test('patch allowlist rejects unsupported fields, identity, wrong types, and nonfinite values', async () => {
  const { controller, history } = setup()
  const node = await controller.create(rect)
  for (const patch of [{ shadow: 'red' }, { id: 'other' }, { text: 'bad' }, { left: NaN },
    { flipX: 1 }, { originX: 'bad' }, { latex: 'x' }, null, []]) {
    await rejectsCode(() => controller.update(node.id, patch), C.INVALID_PATCH)
  }
  assert.equal(controller.get(node.id).left, 100)
  assert.equal(history.length, 1)
})

test('Formula update replaces at the same index and preserves identity and presentation', async () => {
  const { controller, canvas, history } = setup()
  const nodes = await controller.createMany([rect, formula, rect])
  const before = canvas.getObjects()[1]
  canvas.setActiveObject(before)
  const updated = await controller.update(nodes[1].id, { latex: 'x=2' })
  assert.equal(updated.id, nodes[1].id)
  assert.equal(updated.latex, 'x=2')
  assert.equal(updated.left, 200)
  assert.equal(updated.scaleX, 1.5)
  assert.equal(updated.angle, 20)
  assert.equal(updated.opacity, 0.4)
  assert.notEqual(canvas.getObjects()[1], before)
  assert.equal(canvas.getActiveObject(), canvas.getObjects()[1])
  assert.equal(history.at(-1).type, 'replace')
  assert.equal(history.at(-1).index, 1)
})

test('failed Formula rerender leaves the original runtime and history untouched', async () => {
  let fail = false
  const { controller, canvas, history } = setup({
    buildFormula: async (spec) => fail ? null : new FormulaObject([new Path('M 0 0 L 20 20')], { ...spec, latex: spec.latex }),
  })
  const node = await controller.create(formula)
  const original = canvas.getObjects()[0]
  fail = true
  await rejectsCode(() => controller.update(node.id, { latex: 'bad' }), C.FORMULA_RENDER_FAILED)
  assert.equal(canvas.getObjects()[0], original)
  assert.equal(history.length, 1)
})

test('update and delete roll back when history rejects the commit', async () => {
  let fail = false
  const history = []
  const { controller, canvas } = setup({ pushHistoryCommand: (command) => {
    if (fail) throw new Error('history failure')
    history.push(command)
  } })
  const node = await controller.create(rect)
  fail = true
  await rejectsCode(() => controller.update(node.id, { left: 500 }), C.COMMIT_FAILED)
  assert.equal(controller.get(node.id).left, 100)
  await rejectsCode(() => controller.delete(node.id), C.COMMIT_FAILED)
  assert.equal(canvas.getObjects().length, 1)
  assert.equal(history.length, 1)
})

test('delete returns the semantic object and retains its original history index', async () => {
  const { controller, canvas, history } = setup()
  const nodes = await controller.createMany([rect, formula])
  const removed = await controller.delete(nodes[0].id)
  assert.equal(removed.id, nodes[0].id)
  assert.deepEqual(controller.getObjects().map((n) => n.id), [nodes[1].id])
  const command = history.at(-1)
  assert.equal(command.type, 'delete')
  assert.equal(command.entries[0].index, 0)
  canvas.insertAt(0, command.entries[0].object)
  assert.equal(controller.getObjects()[0].id, nodes[0].id)
})

test('updating an ActiveSelection member uses canvas-plane coordinates', async () => {
  const { controller, canvas } = setup()
  const nodes = await controller.createMany([rect, { ...rect, left: 200 }])
  const members = canvas.getObjects()
  const selection = new ActiveSelection(members)
  selection.set({ left: selection.left + 60, top: selection.top + 40 })
  selection.setCoords()
  canvas.setActiveObject(selection)
  assert.equal(controller.get(nodes[0].id).left, 160)
  const updated = await controller.update(nodes[0].id, { left: 300 })
  assert.equal(updated.left, 300)
  assert.equal(updated.top, 190)
  assert.equal(controller.get(nodes[1].id).left, 260)
  assert.equal(canvas.getActiveObject(), null)
})

test('missing canvas rejects every public operation with the readiness code', async () => {
  const { controller } = setup({ getCanvas: () => null })
  for (const call of [() => controller.create(rect), () => controller.createMany([rect]),
    () => controller.update('id', {}), () => controller.delete('id')]) {
    await rejectsCode(call, C.NOT_READY)
  }
  for (const call of [() => controller.get('id'), () => controller.getObjects(), () => controller.observe()]) {
    assert.throws(call, (error) => error.code === C.NOT_READY)
  }
})

test('async Formula update rejects a removed target without resurrecting it', async () => {
  let finish
  let delay = false
  let replacementDisposed = false
  const { controller, canvas, history } = setup({
    buildFormula: async (spec) => {
      if (delay) await new Promise((resolve) => { finish = resolve })
      const next = new FormulaObject([new Path('M 0 0 L 20 20')], { ...spec, latex: spec.latex })
      if (delay) {
        const dispose = next.dispose.bind(next)
        next.dispose = (...args) => { replacementDisposed = true; return dispose(...args) }
      }
      return next
    },
  })
  const node = await controller.create(formula)
  delay = true
  const pending = controller.update(node.id, { latex: 'x=2' })
  canvas.remove(canvas.getObjects()[0])
  finish()
  await rejectsCode(() => pending, C.COMMIT_FAILED)
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 1)
  assert.equal(replacementDisposed, true)
})

test('async Formula update keeps a human transform completed during rendering', async () => {
  let finish
  let delay = false
  let stable = true
  const { controller, canvas } = setup({
    isMutationStable: () => stable,
    buildFormula: async (spec) => {
      if (delay) await new Promise((resolve) => { finish = resolve })
      return new FormulaObject([new Path('M 0 0 L 20 20')], { ...spec, latex: spec.latex })
    },
  })
  const node = await controller.create(formula)
  delay = true
  const pending = controller.update(node.id, { latex: 'x=2' })
  stable = false
  canvas.getObjects()[0].set({ left: 400, angle: 45 })
  stable = true
  finish()
  const result = await pending
  assert.equal(result.left, 400)
  assert.equal(result.angle, 45)
})

test('unstable gesture rejects every mutation and marks observations transient', async () => {
  let stable = true
  const { controller, canvas, history } = setup({ isMutationStable: () => stable })
  const node = await controller.create(rect)
  stable = false
  for (const operation of [() => controller.create(rect), () => controller.createMany([rect]),
    () => controller.update(node.id, { left: 400 }), () => controller.delete(node.id)]) {
    await rejectsCode(operation, C.COMMIT_FAILED)
  }
  assert.equal(canvas.getObjects().length, 1)
  assert.equal(canvas.getObjects()[0].left, 100)
  assert.equal(history.length, 1)
  assert.equal(controller.observe().stable, false)
  stable = true
  assert.equal(controller.observe().stable, true)
})

test('async Formula replacement rechecks stability before touching live selection', async () => {
  let stable = true
  let release
  const { controller, canvas, history } = setup({ isMutationStable: () => stable })
  const node = await controller.create(formula)
  const original = canvas.getObjects()[0]
  await controller.create(rect)
  const selection = new ActiveSelection(canvas.getObjects())
  canvas.setActiveObject(selection)
  controller._buildFormula = () => new Promise((resolve) => { release = resolve })
  const pending = controller.update(node.id, { latex: 'x=2' })
  stable = false
  release(new FormulaObject([new Path('M 0 0 L 20 20')], { latex: 'x=2' }))
  await rejectsCode(() => pending, C.COMMIT_FAILED)
  assert.equal(canvas.getObjects()[0], original)
  assert.equal(canvas.getActiveObject(), selection)
  assert.equal(history.length, 2)
})

test('new plain-text creations use structured text, including nested Group text', async () => {
  const { controller, canvas } = setup()
  const text = await controller.create({ type: 'text', text: 'Created from a plain string' })
  assert.equal(text.textDocument.document.content[0].content[0].text, 'Created from a plain string')
  assert.equal(canvas.getObjects()[0].objectKind, 'text')

  const group = await controller.create({ type: 'group', objects: [{ type: 'text', text: 'Nested plain string' }] })
  assert.equal(group.objects[0].textDocument.document.content[0].content[0].text, 'Nested plain string')
})

test('afterMutation failure preserves successful committed response', async (t) => {
  const logged = t.mock.method(console, 'error', () => {})
  const { controller, canvas, history } = setup({ afterMutation: () => { throw new Error('refresh failed') } })
  const node = await controller.create(rect)
  assert.equal(canvas.getObjects()[0].mathboardId, node.id)
  assert.equal(history.length, 1)
  assert.equal(logged.mock.callCount(), 1)
})

test('strict create validation normalizes unknown fields, invalid styles and uncloneable values', async () => {
  const { controller, canvas, history } = setup()
  for (const spec of [{ ...rect, unexpected: 1 }, { ...rect, callback: () => {} },
    { ...rect, fill: {} }, { ...rect, strokeDashArray: [Infinity] }, { ...rect, opacity: NaN },
    { ...rect, mathboardInkMode: 'other' }, { type: 'group', objects: [{ ...rect, callback: () => {} }] },
    { ...rect, id: () => {} }]) {
    await rejectsCode(() => controller.create(spec), C.INVALID_SPEC)
  }
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
})

test('async batch creation rejects a gesture started during materialization', async () => {
  let stable = true
  let release
  const { controller, canvas, history } = setup({ isMutationStable: () => stable,
    buildFormula: () => new Promise((resolve) => { release = resolve }) })
  const pending = controller.createMany([rect, formula])
  await Promise.resolve()
  stable = false
  release(new FormulaObject([new Path('M 0 0 L 20 20')], { latex: 'x=1' }))
  await rejectsCode(() => pending, C.COMMIT_FAILED)
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
})

test('explicit create ink and update ink use the same fixed-mode rule', async () => {
  const { controller } = setup()
  const created = await controller.create({
    type: 'text', text: 'Colors', fill: '#9CA3AF',
  })
  assert.equal(created.fill, '#9CA3AF')
  assert.equal(created.mathboardInkMode, 'fixed')
  const updated = await controller.update(created.id, { fill: '#FF0000' })
  assert.equal(updated.fill, '#FF0000')
  assert.equal(updated.mathboardInkMode, 'fixed')
  const explicitAuto = await controller.create({
    type: 'text', text: 'Theme', fill: '#9CA3AF', mathboardInkMode: 'auto',
  })
  assert.equal(explicitAuto.mathboardInkMode, 'auto')
})

test('zero-size new geometry is rejected before writing history', async () => {
  const { controller, canvas, history } = setup()
  const invalid = [
    { type: 'rect' }, { type: 'rect', width: 0, height: 20 },
    { type: 'rect', width: 20, height: -1 }, { type: 'circle', radius: 0 },
    { type: 'ellipse', rx: 12, ry: 0 },
    { type: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 20 }] },
    { type: 'text', text: 'bad width', width: 0 },
  ]
  for (const spec of invalid) await rejectsCode(() => controller.create(spec), C.INVALID_SPEC)
  assert.equal(canvas.getObjects().length, 0)
  assert.equal(history.length, 0)
  const wrapped = await controller.create({ type: 'text', text: 'a word to wrap', width: 100 })
  assert.equal(wrapped.width, 100)
  assert.equal(history.length, 1)
})

test('self-intersecting polygon with painted lobes is accepted', async () => {
  const { controller } = setup()
  const points = [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }, { x: 20, y: 0 }]
  const node = await controller.create({ type: 'polygon', points, fill: '#aa0000' })
  assert.deepEqual(node.points, points)
  assert.ok(controller.observe().objects[0].bounds.width > 0)
  assert.ok(controller.observe().objects[0].bounds.height > 0)
})
