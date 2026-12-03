/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { createEmptyBoardDocument } from '../src/board/persistence/schema.js'
import { executeDocumentCommand } from '../src/board/agent/document-commands.js'
import { decryptSharedBoard, encryptSharedBoard, encryptWorkingBoard } from '../src/share/boardShareCrypto.js'
import { createWorkingBoard, readWorkingBoard, mutateWorkingBoard, publishWorkingBoard } from '../worker/workingBoards.js'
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
  assert.notEqual(shared.key, created.ref.key)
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
