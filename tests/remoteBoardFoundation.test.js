/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import {
  BOARD_DOCUMENT_ERROR_CODES, createEmptyBoardDocument,
} from '../src/board/persistence/schema.js'
import { materializeBoardDocument } from '../src/board/persistence/materializeBoardDocument.js'
import { normalizeExplicitPaint } from '../src/board/objects/normalizeExplicitPaint.js'
import { hasPaint } from '../src/board/objects/shapeInk.js'
import { syncObjectAutoInk } from '../src/config/colors.js'
import { BOARD_THEMES } from '../src/config/themes.js'
import { executeDocumentCommand } from '../src/board/agent/document-commands.js'
import { decryptSharedBoard, encryptSharedBoard, encryptWorkingBoard } from '../src/share/boardShareCrypto.js'
import {
  createWorkingBoard, readWorkingBoard, mutateWorkingBoard,
  publishWorkingBoard, checkWorkingBoardPublication,
} from '../worker/workingBoards.js'
import { handleShareRequest } from '../worker/index.js'

if (!globalThis.crypto) globalThis.crypto = webcrypto

const rect = { type: 'rect', width: 80, height: 40, left: 20, top: 30, fill: '#123456' }
const plot = { type: 'plot', syntax: 'latex-v1', latex: 'x^2',
  mathWindow: { xMin: -3, xMax: 3, yMin: -1, yMax: 9 },
  frame: { width: 320, height: 240 }, axes: true, grid: true, left: 20, top: 200 }
const formula = { type: 'formula', latex: 'x^2=4', left: 20, top: 100, fill: '#123456' }
const text = { type: 'text', text: 'Quadratic equation', left: 20, top: 10, fontSize: 24 }

function command(method, params = {}) { return { method, params } }
const create = spec => command('create', { spec })
const update = (id, patch) => command('update', { id, patch })

function fakeBucket() {
  const entries = new Map()
  let sequence = 0
  let writes = 0
  return {
    entries,
    get writes() { return writes },
    async get(path) {
      const stored = entries.get(path)
      if (!stored) return null
      const bytes = stored.bytes.slice()
      return { etag: stored.etag, size: bytes.length, customMetadata: { ...stored.customMetadata },
        body: new Blob([bytes]).stream(), async arrayBuffer() { return bytes.buffer } }
    },
    async put(path, bytes, options) {
      const current = entries.get(path)
      if (options.onlyIf?.etagDoesNotMatch === '*' && current) return null
      if (options.onlyIf?.etagMatches !== undefined && options.onlyIf.etagMatches !== current?.etag) return null
      const etag = 'v' + (++sequence)
      entries.set(path, { bytes: bytes.slice(), etag, customMetadata: { ...options.customMetadata } })
      writes++
      return { etag }
    },
  }
}

test('a lost create acknowledgement returns its capability for mandatory readback', async () => {
  const bucket = fakeBucket()
  const originalPut = bucket.put.bind(bucket)
  bucket.put = async (...args) => {
    await originalPut(...args)
    throw new Error('response lost after write')
  }

  let failure
  try { await createWorkingBoard(bucket, 'Create acknowledgement recovery') }
  catch (error) { failure = error }

  assert.equal(failure?.code, 'execution_unknown')
  const ref = failure?.recovery?.ref
  assert.ok(ref)
  assert.ok(/^[A-Za-z0-9_-]{22}$/.test(ref.id))
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(ref.key))
  const recovered = await readWorkingBoard(bucket, ref)
  assert.equal(recovered.document.title, 'Create acknowledgement recovery')
})

test('working-board mutations stop before a document exceeds the MCP read envelope', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket, 'Bounded response')
  let version = created.version
  let rejected

  for (let batch = 0; batch < 12 && !rejected; batch++) {
    try {
      const result = await mutateWorkingBoard(bucket, created.ref, version, command('createMany', {
        specs: Array.from({ length: 10 }, (_, index) => ({
          type: 'text', text: 'x'.repeat(5000), left: batch * 10 + index, top: 0,
        })),
      }))
      version = result.version
    } catch (error) {
      rejected = error
    }
  }

  assert.equal(rejected?.code, 'board_too_large')
  const readable = await readWorkingBoard(bucket, created.ref)
  assert.equal(readable.version, rejected?.version)
  assert.ok(new TextEncoder().encode(JSON.stringify(readable.document)).byteLength <= 512 * 1024)
})

test('document commands preserve identity, z-order, format and atomic batch semantics', () => {
  const source = createEmptyBoardDocument('Lesson')
  const first = executeDocumentCommand(source, command('createMany', { specs: [rect, text, formula, plot] }))
  assert.equal(first.document.version, 2)
  assert.equal(source.objects.length, 0)
  assert.equal(new Set(first.result.map(node => node.id)).size, 4)
  assert.deepEqual(first.document.objects.map(node => node.type), ['rect', 'text', 'formula', 'plot'])
  const next = executeDocumentCommand(first.document, update(first.result[2].id, { latex: 'x^2=9', stroke: '#ff0000' }))
  assert.equal(next.result.id, first.result[2].id)
  assert.equal(next.result.fill, '#ff0000')
  assert.equal(next.result.stroke, undefined)
  assert.equal(next.document.objects[2].latex, 'x^2=9')
  assert.equal(first.document.objects[2].latex, 'x^2=4')
  assert.equal(executeDocumentCommand(next.document, update(next.result.id, { latex: 'x^2=9' })).changed, false)
  const removed = executeDocumentCommand(next.document, command('delete', { id: first.result[3].id }))
  assert.equal(removed.document.version, 1)
  assert.throws(() => executeDocumentCommand(source, command('createMany', { specs: [rect, { ...rect, width: 0 }] })))
  assert.equal(source.objects.length, 0)
  assert.throws(() => executeDocumentCommand(source, create({ type: 'group', objects: [] })))
  assert.throws(() => executeDocumentCommand(source, create({ ...rect, left: 1e308 })))
  assert.throws(() => executeDocumentCommand(source, command('measure')), { code: 'unsupported_board_method' })
})

test('remote paint rejects invisible text and retains explicit unpainted rectangles', async () => {
  const source = createEmptyBoardDocument('Explicit no-paint')
  const spec = { type: 'text', text: 'No fill', fill: null, mathboardInkMode: 'fixed' }
  const nativeSpec = normalizeExplicitPaint(structuredClone(spec))
  const omitted = executeDocumentCommand(source, create({ type: 'text', text: 'Default fill' }))
  assert.throws(() => executeDocumentCommand(source, create(spec)), { code: 'invalid_ink' })
  assert.throws(() => executeDocumentCommand(source, create({ type: 'text', text: 'Automatic ink', fill: null })),
    { code: 'invalid_ink' })
  const noPaintShape = executeDocumentCommand(source, create({
    type: 'rect', width: 80, height: 40, fill: null, stroke: null, mathboardInkMode: 'fixed',
  }))
  const { objects: materializedShapes } = await materializeBoardDocument(noPaintShape.document, { buildFormula: async () => null })

  assert.equal(nativeSpec.fill, null, 'the local create normalization preserves explicit null')
  assert.equal(omitted.result.fill, '#000000')
  assert.equal(materializedShapes[0].fill, null)
  assert.equal(materializedShapes[0].stroke, null)
})

test('AUTO preserves unpainted rectangle surfaces through materialization', async () => {
  const cases = [
    { type: 'rect', width: 80, height: 40, fill: '#123456', patchKey: 'fill', sentinel: 'transparent' },
    { type: 'rect', width: 80, height: 40, stroke: '#123456', patchKey: 'stroke', sentinel: null },
  ]

  for (const { type, patchKey, sentinel, ...specFields } of cases) {
    const source = createEmptyBoardDocument(`AUTO ${type}`)
    const created = executeDocumentCommand(source, create({
      type, ...specFields, mathboardInkMode: 'auto',
    }))
    const updated = executeDocumentCommand(created.document, update(created.result.id, {
      [patchKey]: sentinel,
      mathboardInkMode: 'auto',
    }))
    assert.equal(updated.result[patchKey], sentinel)
    if (type === 'rect') {
      const { objects } = await materializeBoardDocument(updated.document, { buildFormula: async () => null })
      const object = objects[0]
      syncObjectAutoInk(object, BOARD_THEMES.dark)
      assert.equal(object[patchKey], sentinel)
    } else {
      const object = {
        type: 'IText', fill: sentinel, mathboardInkMode: 'auto',
        set(key, value) { if (typeof key === 'string') this[key] = value; else Object.assign(this, key) },
      }
      syncObjectAutoInk(object, BOARD_THEMES.dark)
      assert.equal(object[patchKey], sentinel)
    }
  }

  assert.equal(hasPaint(' Transparent '), false)
  assert.equal(hasPaint(' NONE '), false)
})

test('plot updates with equivalent frame keys are no-ops', () => {
  const source = createEmptyBoardDocument('Plot')
  const created = executeDocumentCommand(source, create(plot))
  const id = created.result.id
  const outcome = executeDocumentCommand(created.document, update(id, {
    frame: { height: plot.frame.height, width: plot.frame.width },
  }))

  assert.equal(outcome.changed, false)
  assert.equal(outcome.document.version, created.document.version)
})

test('remote ink accepts six-digit hex and AUTO repairs legacy text and formulas', async () => {
  const source = createEmptyBoardDocument('Ink')
  for (const spec of [text, formula]) {
    for (const fill of [null, 'none', 'transparent', 'default', 'red', '#123', '#12345678', '']) {
      assert.throws(() => executeDocumentCommand(source, create({ ...spec, fill })), { code: 'invalid_ink' })
    }
    const created = executeDocumentCommand(source, create({ ...spec, fill: '#aAbBcC' }))
    assert.equal(created.result.mathboardInkMode, 'fixed')
    assert.throws(() => executeDocumentCommand(created.document, update(created.result.id, { fill: null })),
      { code: 'invalid_ink' })
    const legacy = structuredClone(created.document)
    legacy.objects[0].fill = null
    legacy.objects[0].mathboardInkMode = 'fixed'
    const repaired = executeDocumentCommand(legacy, update(created.result.id, { mathboardInkMode: 'auto' }))
    assert.equal(repaired.result.fill, '#000000')
    assert.equal(repaired.result.mathboardInkMode, 'auto')
    assert.equal(legacy.objects[0].fill, null)
  }
  for (const paint of [null, 'transparent']) {
    const created = executeDocumentCommand(source, create({ ...rect, fill: paint, stroke: paint }))
    const repaired = executeDocumentCommand(created.document, update(created.result.id, { mathboardInkMode: 'auto' }))
    assert.equal(repaired.result.fill, paint)
    assert.equal(repaired.result.stroke, paint)
    const { objects } = await materializeBoardDocument(repaired.document, { buildFormula: async () => null })
    assert.equal(objects[0].fill, paint)
    assert.equal(objects[0].stroke, paint)
  }
  for (const key of ['fill', 'stroke']) {
    assert.throws(() => executeDocumentCommand(source, create({ ...rect, [key]: 'none' })), { code: 'invalid_ink' })
    const created = executeDocumentCommand(source, create(rect))
    assert.throws(() => executeDocumentCommand(created.document, update(created.result.id, { [key]: 'none' })),
      { code: 'invalid_ink' })
    for (const paint of ['none', 'NONE', ' None ', '\tNoNe\n']) {
      const legacy = structuredClone(created.document)
      legacy.objects[0][key] = paint
      const { objects } = await materializeBoardDocument(legacy, { buildFormula: async () => null })
      assert.equal(objects[0][key], null)
      assert.equal(legacy.objects[0][key], paint)
    }
  }
  assert.throws(() => executeDocumentCommand(source, create({ ...rect, fill: ' NONE ' })), { code: 'invalid_ink' })
})

test('updateMany shares single-update validation and rejects the whole batch', () => {
  const created = executeDocumentCommand(createEmptyBoardDocument('Batch'), command('createMany', {
    specs: [text, formula, plot],
  }))
  const [t, f, p] = created.result
  const batch = updates => command('updateMany', { updates })
  const original = structuredClone(created.document)
  for (const updates of [
    [], Array.from({ length: 101 }, () => ({ id: t.id, patch: {} })),
    [{ id: t.id, patch: { top: 50 } }, { id: t.id, patch: {} }],
    [{ id: t.id, patch: { top: 50 } }, { id: f.id, patch: { fill: null } }],
    [{ id: t.id, patch: { top: 50 } }, { id: 'missing', patch: {} }],
    [{ id: t.id, patch: { top: 50 } }, { id: f.id, patch: { unexpected: true } }],
  ]) {
    assert.throws(() => executeDocumentCommand(created.document, batch(updates)))
    assert.deepEqual(created.document, original)
  }
  const updates = [{ id: p.id, patch: { latex: 'x^3' } }, { id: t.id, patch: { top: 50 } },
    { id: f.id, patch: { latex: 'x=2' } }]
  const result = executeDocumentCommand(created.document, batch(updates))
  assert.equal(result.changed, true)
  assert.deepEqual(result.result.map(node => node.id), [p.id, t.id, f.id])
  assert.deepEqual(result.document.objects.map(node => node.id), [t.id, f.id, p.id])
  assert.deepEqual(result.effects, [{ kind: 'plot_edit' }, { kind: 'formula_edit' }])
  const noOp = executeDocumentCommand(result.document, batch(updates))
  assert.equal(noOp.changed, false)
  assert.deepEqual(noOp.effects, [])
})

test('BoardDocument materialization failures preserve a safe typed cause for the viewer', async () => {
  const document = executeDocumentCommand(createEmptyBoardDocument('Render failure'), create({
    type: 'formula', latex: 'x^2=4',
  })).document
  const rendererFailure = Object.assign(new Error('renderer detail'), { code: 'renderer_failure' })

  await assert.rejects(materializeBoardDocument(document, {
    buildFormula: async () => { throw rendererFailure },
  }), error => {
    assert.equal(error.code, BOARD_DOCUMENT_ERROR_CODES.MATERIALIZE_FAILED)
    assert.equal(error.cause, rendererFailure)
    return true
  })
})

test('same key encrypts fresh ciphertext; public share roundtrip remains compatible', async () => {
  const source = createEmptyBoardDocument('Private working board')
  const initial = await encryptSharedBoard(source)
  const bytes = await encryptWorkingBoard(source, initial.key)
  assert.notDeepEqual(bytes.subarray(0, 12), initial.bytes.subarray(0, 12))
  assert.deepEqual(await decryptSharedBoard(bytes, initial.key), source)
  await assert.rejects(encryptWorkingBoard(source, undefined))
  const wrong = await encryptSharedBoard(source)
  await assert.rejects(decryptSharedBoard(bytes, wrong.key))
})

test('encrypted working board commits by ETag and publishes an independent ordinary share', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket, 'Private lesson')
  const path = 'mcp-boards/' + created.ref.id
  const entry = bucket.entries.get(path)
  assert.equal(Object.keys(entry.customMetadata).join(','), 'expiresAt')
  assert.ok(!new TextDecoder().decode(entry.bytes).includes('Private lesson'))
  const written = await mutateWorkingBoard(bucket, created.ref, created.version, create(formula))
  assert.notEqual(written.version, created.version)
  assert.equal((await readWorkingBoard(bucket, created.ref)).document.objects[0].id, written.result.id)
  assert.notDeepEqual(bucket.entries.get(path).bytes.subarray(0, 12), entry.bytes.subarray(0, 12))
  assert.equal(bucket.entries.get(path).customMetadata.expiresAt, entry.customMetadata.expiresAt)
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, created.version, create(rect)), { code: 'board_conflict' })
  const before = bucket.writes
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, written.version, create({ ...rect, width: 0 })))
  const same = await mutateWorkingBoard(bucket, created.ref, written.version, update(written.result.id, { latex: formula.latex }))
  assert.equal(same.version, written.version)
  assert.equal(bucket.writes, before)
  const wrong = await encryptSharedBoard(createEmptyBoardDocument())
  await assert.rejects(mutateWorkingBoard(bucket, { ...created.ref, key: wrong.key }, written.version, create(rect)), { code: 'invalid_board_key_or_payload' })
  assert.equal(bucket.writes, before)
  const shared = await publishWorkingBoard(bucket, created.ref, written.version)
  assert.ok(shared.key !== created.ref.key, 'published shares use an independent encryption key')
  await mutateWorkingBoard(bucket, created.ref, written.version, update(written.result.id, { latex: 'x^2=9' }))
  const response = await handleShareRequest(new Request('https://mathboard.app/api/shares/' + shared.id),
    { BOARD_SHARES: bucket, SHARE_RATE_LIMITER: {} })
  assert.equal(response.status, 200)
  const snapshot = await decryptSharedBoard(new Uint8Array(await response.arrayBuffer()), shared.key)
  assert.equal(snapshot.objects[0].latex, formula.latex)
  const privateResponse = await handleShareRequest(new Request('https://mathboard.app/api/shares/' + created.ref.id),
    { BOARD_SHARES: bucket, SHARE_RATE_LIMITER: {} })
  assert.equal(privateResponse.status, 404)
})

test('publication reads back an immutable snapshot when R2 loses the successful write response', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket, 'Publication readback')
  const added = await mutateWorkingBoard(bucket, created.ref, created.version, create(formula))
  const originalPut = bucket.put.bind(bucket)
  let loseShareResponse = false
  bucket.put = async (path, bytes, options) => {
    const stored = await originalPut(path, bytes, options)
    if (path.startsWith('boards/') && loseShareResponse) {
      loseShareResponse = false
      throw new Error('response lost after write')
    }
    return stored
  }
  loseShareResponse = true

  const share = await publishWorkingBoard(bucket, created.ref, added.version)
  const recovery = await checkWorkingBoardPublication(bucket, created.ref.id, added.version, share)

  assert.equal(recovery.published, true)
  assert.equal(recovery.id, share.id)
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(share.key))
  const wrongKey = await encryptSharedBoard(createEmptyBoardDocument())
  await assert.rejects(checkWorkingBoardPublication(
    bucket, created.ref.id, added.version, { id: share.id, key: wrongKey.key },
  ), { code: 'invalid_publication_reference' })
  assert.equal(bucket.writes, 3)
  const published = bucket.entries.get('boards/' + share.id)
  assert.deepEqual(Object.keys(published.customMetadata).sort(), ['expiresAt', 'shareSource', 'sourceBoardId', 'sourceVersion'])
  assert.equal(published.customMetadata.shareSource, 'mcp')
  assert.equal(published.customMetadata.sourceBoardId, created.ref.id)
  assert.equal(published.customMetadata.sourceVersion, added.version)
})

test('ambiguous publication returns an app-only readback reference without replaying the share write', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket, 'Ambiguous publication')
  const added = await mutateWorkingBoard(bucket, created.ref, created.version, create(formula))
  const originalPut = bucket.put.bind(bucket)
  const originalGet = bucket.get.bind(bucket)
  let failPublicationReadback = false
  bucket.put = async (path, bytes, options) => {
    const stored = await originalPut(path, bytes, options)
    if (path.startsWith('boards/')) {
      failPublicationReadback = true
      throw new Error('response lost after write')
    }
    return stored
  }
  bucket.get = async path => {
    if (path.startsWith('boards/') && failPublicationReadback) throw new Error('temporary read failure')
    return originalGet(path)
  }

  let unknown
  try { await publishWorkingBoard(bucket, created.ref, added.version) }
  catch (error) { unknown = error }

  assert.equal(unknown?.code, 'execution_unknown')
  assert.ok(/^[A-Za-z0-9_-]{22}$/.test(unknown.recovery.publication.id))
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(unknown.recovery.publication.key))
  const writes = bucket.writes
  failPublicationReadback = false
  const recovered = await checkWorkingBoardPublication(
    bucket, created.ref.id, added.version, unknown.recovery.publication,
  )

  assert.equal(recovered.published, true)
  assert.equal(recovered.id, unknown.recovery.publication.id)
  assert.equal(bucket.writes, writes)
})

test('equivalent plot updates preserve the encrypted working board version', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket)
  const plotted = await mutateWorkingBoard(bucket, created.ref, created.version, create(plot))
  const writes = bucket.writes
  const unchanged = await mutateWorkingBoard(bucket, created.ref, plotted.version, update(plotted.result.id, {
    frame: { height: plot.frame.height, width: plot.frame.width },
  }))

  assert.equal(unchanged.changed, false)
  assert.equal(unchanged.version, plotted.version)
  assert.equal(bucket.writes, writes)
})

test('two concurrent writers cannot both commit; expired working documents cannot be modified', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket)
  const outcomes = await Promise.allSettled([
    mutateWorkingBoard(bucket, created.ref, created.version, create(rect)),
    mutateWorkingBoard(bucket, created.ref, created.version, create(formula)),
  ])
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
  assert.equal(outcomes.find(item => item.status === 'rejected').reason.code, 'board_conflict')
  const state = await readWorkingBoard(bucket, created.ref)
  assert.equal(state.document.objects.length, 1)
  bucket.entries.get('mcp-boards/' + created.ref.id).customMetadata.expiresAt = String(Date.now() - 1)
  await assert.rejects(readWorkingBoard(bucket, created.ref), { code: 'board_expired' })
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, state.version, create(rect)), { code: 'board_expired' })
  await assert.rejects(publishWorkingBoard(bucket, created.ref, state.version), { code: 'board_expired' })
})


test('working-board semantic effects are reported only after confirmed writes', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket, 'Synthetic board')
  const effects = []
  const record = effect => effects.push({ effect, writes: bucket.writes })
  const mutate = (version, cmd, observer = record) => mutateWorkingBoard(bucket, created.ref, version, cmd, observer)
  const first = await mutate(created.version, command('createMany', { specs: [rect, formula, plot] }))
  const [, f, p] = first.result
  assert.deepEqual(effects, [{ effect: { kind: 'create', objectKinds: ['shape', 'formula', 'plot'] }, writes: 2 }])
  await assert.rejects(mutate(created.version, create(rect)), { code: 'board_conflict' })
  await assert.rejects(mutate(first.version, create({ ...rect, width: 0 })))
  const same = await mutate(first.version, update(f.id, { latex: f.latex }))
  assert.equal(same.changed, false)
  const moved = await mutate(first.version, update(f.id, { left: f.left + 10 }))
  const edited = await mutate(moved.version, update(f.id, { latex: 'x=9' }))
  const plotted = await mutate(edited.version, update(p.id, { latex: 'x^3' }))
  const deleted = await mutate(plotted.version, command('delete', { id: p.id }))
  assert.deepEqual(effects, [
    { effect: { kind: 'create', objectKinds: ['shape', 'formula', 'plot'] }, writes: 2 },
    { effect: { kind: 'formula_edit' }, writes: 4 },
    { effect: { kind: 'plot_edit' }, writes: 5 },
    { effect: { kind: 'delete', objectKinds: ['plot'] }, writes: 6 },
  ])
  const after = await mutate(deleted.version, create(rect), () => { throw new Error('analytics failure') })
  assert.equal(after.changed, true)
  assert.equal((await readWorkingBoard(bucket, created.ref)).version, after.version)
  const put = bucket.put.bind(bucket)
  bucket.put = async (...args) => { await put(...args); throw new Error('lost acknowledgement') }
  await assert.rejects(mutate(after.version, create(formula)), { code: 'execution_unknown' })
  assert.equal(effects.length, 4)
})

test('working-board updateMany commits once and reports effects only after success', async () => {
  const bucket = fakeBucket()
  const created = await createWorkingBoard(bucket)
  const first = await mutateWorkingBoard(bucket, created.ref, created.version,
    command('createMany', { specs: [text, formula, plot] }))
  const [t, f, p] = first.result
  const effects = []
  const record = effect => effects.push({ effect, writes: bucket.writes })
  const batch = updates => command('updateMany', { updates })
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, first.version, batch([
    { id: t.id, patch: { top: 50 } }, { id: f.id, patch: { fill: null } },
  ]), record), { code: 'invalid_ink' })
  assert.equal(bucket.writes, 2)
  const updates = [{ id: f.id, patch: { latex: 'x=3' } }, { id: p.id, patch: { latex: 'x^3' } }]
  const result = await mutateWorkingBoard(bucket, created.ref, first.version, batch(updates), record)
  assert.equal(bucket.writes, 3)
  assert.deepEqual(effects, [
    { effect: { kind: 'formula_edit' }, writes: 3 },
    { effect: { kind: 'plot_edit' }, writes: 3 },
  ])
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, first.version, batch(updates), record),
    { code: 'board_conflict' })
  const noOp = await mutateWorkingBoard(bucket, created.ref, result.version, batch(updates), record)
  assert.equal(noOp.version, result.version)
  assert.equal(noOp.changed, false)
  assert.equal(bucket.writes, 3)
  assert.equal(effects.length, 2)
})
