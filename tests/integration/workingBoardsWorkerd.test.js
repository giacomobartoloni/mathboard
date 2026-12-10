/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { createTestHarness } from 'wrangler'
import { createEmptyBoardDocument } from '../../src/board/persistence/schema.js'
import { encryptSharedBoard } from '../../src/share/boardShareCrypto.js'

const workerUrl = 'http://mathboard-workerd.test'
const shareKeyPattern = /^[A-Za-z0-9_-]{43}$/
const plot = {
  type: 'plot', syntax: 'latex-v1', latex: 'x^2-4',
  mathWindow: { xMin: -3, xMax: 3, yMin: -2, yMax: 8 },
  frame: { width: 320, height: 240 }, axes: true, grid: true, left: 20, top: 200,
}

let harness

before(async () => {
  harness = createTestHarness({
    root: process.cwd(),
    workers: [{ configPath: new URL('./wrangler.workerd.json', import.meta.url) }],
  })
  await harness.listen()
})

after(async () => {
  await harness?.close()
})

async function request(action) {
  const response = await harness.getWorker().fetch(`${workerUrl}/__test/working-boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(action),
  })
  return { status: response.status, body: await response.json() }
}

async function expectError(action, code, status) {
  const response = await request(action)
  assert.equal(response.status, status)
  assert.equal(response.body.error, code)
}

async function stored(ref) {
  const env = await harness.getWorker().getEnv()
  return env.BOARD_SHARES.get(`mcp-boards/${ref.id}`)
}

test('workerd encrypts and reads a working BoardDocument using fresh nonces and expiry metadata', async () => {
  const created = (await request({ action: 'create', title: 'Synthetic runtime board' })).body
  assert.equal(created.ref.id.length, 22)
  assert.equal(shareKeyPattern.test(created.ref.key), true)
  assert.equal(typeof created.version, 'string')

  const initialObject = await stored(created.ref)
  assert.ok(initialObject)
  assert.equal(Number(initialObject.customMetadata.expiresAt), Date.parse(created.expiresAt))
  const initialBytes = new Uint8Array(await initialObject.arrayBuffer())
  assert.equal(new TextDecoder().decode(initialBytes).includes('Synthetic runtime board'), false)

  const committed = await request({
    action: 'mutate', ref: created.ref, expectedVersion: created.version,
    command: { method: 'createMany', params: { specs: [
      { type: 'text', text: 'Quadratic equations', left: 24, top: 20, fontSize: 26 },
      { type: 'formula', latex: 'x^2-4=0', left: 24, top: 80 },
      plot,
    ] } },
  })
  assert.equal(committed.status, 200)
  assert.equal(committed.body.changed, true)
  assert.notEqual(committed.body.version, created.version)

  const updatedObject = await stored(created.ref)
  const updatedBytes = new Uint8Array(await updatedObject.arrayBuffer())
  assert.notDeepEqual(updatedBytes.subarray(0, 12), initialBytes.subarray(0, 12))
  assert.equal(updatedObject.customMetadata.expiresAt, initialObject.customMetadata.expiresAt)

  const read = await request({ action: 'read', ref: created.ref })
  assert.equal(read.status, 200)
  assert.equal(read.body.version, committed.body.version)
  assert.deepEqual(read.body.document.objects.map(object => object.type), ['text', 'formula', 'plot'])
  assert.equal(read.body.document.version, 2)
})

test('workerd R2 enforces conditional create and exactly one concurrent mutation', async () => {
  const condition = await request({ action: 'conditionalCreate' })
  assert.deepEqual(condition.body, { firstCreated: true, secondRejected: true })

  const created = (await request({ action: 'create' })).body
  const expectedVersion = created.version
  const outcomes = await Promise.all([
    request({ action: 'mutate', ref: created.ref, expectedVersion,
      command: { method: 'create', params: { spec: { type: 'rect', width: 80, height: 40 } } } }),
    request({ action: 'mutate', ref: created.ref, expectedVersion,
      command: { method: 'create', params: { spec: { type: 'formula', latex: 'x=2' } } } }),
  ])

  assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), [200, 409])
  const winner = outcomes.find(outcome => outcome.status === 200).body
  assert.equal(outcomes.find(outcome => outcome.status === 409).body.error, 'board_conflict')
  await expectError({ action: 'mutate', ref: created.ref, expectedVersion,
    command: { method: 'create', params: { spec: { type: 'rect', width: 80, height: 40 } } } },
  'board_conflict', 409)
  const read = await request({ action: 'read', ref: created.ref })
  assert.equal(read.status, 200)
  assert.equal(read.body.version, winner.version)
  assert.deepEqual(read.body.document.objects, [winner.result])
})

test('semantically equivalent plot updates do not advance the encrypted ETag', async () => {
  const created = (await request({ action: 'create' })).body
  const plotted = await request({ action: 'mutate', ref: created.ref, expectedVersion: created.version,
    command: { method: 'create', params: { spec: plot } } })
  const before = await stored(created.ref)
  const unchanged = await request({ action: 'mutate', ref: created.ref, expectedVersion: plotted.body.version,
    command: { method: 'update', params: { id: plotted.body.result.id,
      patch: { frame: { height: plot.frame.height, width: plot.frame.width } } } } })
  const afterObject = await stored(created.ref)

  assert.equal(unchanged.body.changed, false)
  assert.equal(unchanged.body.version, plotted.body.version)
  assert.equal(afterObject.etag, before.etag)
})

test('wrong keys, tampering, expiration, missing boards, invalid commands, and oversized commands fail safely', async () => {
  const target = (await request({ action: 'create', title: 'Synthetic secretless fixture' })).body
  const other = (await request({ action: 'create' })).body
  await expectError({ action: 'read', ref: { ...target.ref, key: other.ref.key } },
    'invalid_board_key_or_payload', 400)

  const entry = await stored(target.ref)
  const env = await harness.getWorker().getEnv()
  await env.BOARD_SHARES.put(`mcp-boards/${target.ref.id}`, new Uint8Array(32), {
    customMetadata: { expiresAt: entry.customMetadata.expiresAt },
  })
  await expectError({ action: 'read', ref: target.ref }, 'invalid_board_key_or_payload', 400)

  const invalid = (await request({ action: 'create' })).body
  await expectError({ action: 'mutate', ref: invalid.ref, expectedVersion: invalid.version,
    command: { method: 'create', params: { spec: { type: 'rect', width: 0, height: 40 } } } },
  'invalid_object_spec', 400)
  await expectError({ action: 'mutate', ref: invalid.ref, expectedVersion: invalid.version,
    command: { method: 'create', params: { spec: { type: 'text', text: 'x'.repeat(70 * 1024) } } } },
  'invalid_command', 400)

  const expired = (await request({ action: 'create' })).body
  const expiredObject = await stored(expired.ref)
  await env.BOARD_SHARES.put(`mcp-boards/${expired.ref.id}`, new Uint8Array(await expiredObject.arrayBuffer()), {
    customMetadata: { expiresAt: String(Date.now() - 1) },
  })
  await expectError({ action: 'read', ref: expired.ref }, 'board_expired', 410)

  const missing = (await request({ action: 'create' })).body
  await env.BOARD_SHARES.delete(`mcp-boards/${missing.ref.id}`)
  await expectError({ action: 'read', ref: missing.ref }, 'board_not_found', 404)
})

test('snapshot publication is exact, immutable, independently encrypted, and served by the existing share route', async () => {
  const created = (await request({ action: 'create', title: 'Quadratic equations' })).body
  const formula = await request({ action: 'mutate', ref: created.ref, expectedVersion: created.version,
    command: { method: 'create', params: { spec: { type: 'formula', latex: 'x^2-4=0', left: 20, top: 80 } } } })
  const staleBefore = await (await harness.getWorker().getEnv()).BOARD_SHARES.list({ prefix: 'boards/' })
  await expectError({ action: 'publish', ref: created.ref, expectedVersion: created.version }, 'board_conflict', 409)
  const staleAfter = await (await harness.getWorker().getEnv()).BOARD_SHARES.list({ prefix: 'boards/' })
  assert.equal(staleAfter.objects.length, staleBefore.objects.length)

  const published = (await request({ action: 'publish', ref: created.ref, expectedVersion: formula.body.version })).body
  assert.equal(published.id.length, 22)
  assert.equal(shareKeyPattern.test(published.key), true)
  assert.ok(published.key !== created.ref.key, 'published shares use an independent encryption key')

  const env = await harness.getWorker().getEnv()
  const workingObject = await env.BOARD_SHARES.get(`mcp-boards/${created.ref.id}`)
  const sharedObject = await env.BOARD_SHARES.get(`boards/${published.id}`)
  assert.ok(sharedObject)
  assert.equal(workingObject.etag, (await request({ action: 'read', ref: created.ref })).body.version)
  assert.equal(Number(sharedObject.customMetadata.expiresAt), Date.parse(published.expiresAt))

  const publicResponse = await harness.getWorker().fetch(`${workerUrl}/api/shares/${published.id}`)
  assert.equal(publicResponse.status, 200)
  const verified = await request({ action: 'verifyShare', id: published.id, key: published.key })
  assert.equal(verified.body.shareStatus, 200)
  assert.equal(verified.body.document.objects[0].latex, 'x^2-4=0')

  const changed = await request({ action: 'mutate', ref: created.ref, expectedVersion: formula.body.version,
    command: { method: 'update', params: { id: formula.body.result.id, patch: { latex: 'x^2-9=0' } } } })
  assert.equal(changed.status, 200)
  const immutable = await request({ action: 'verifyShare', id: published.id, key: published.key })
  assert.equal(immutable.body.document.objects[0].latex, 'x^2-4=0')
  const latest = await request({ action: 'read', ref: created.ref })
  assert.equal(latest.body.document.objects[0].latex, 'x^2-9=0')

  const privateRoute = await harness.getWorker().fetch(`${workerUrl}/api/shares/${created.ref.id}`)
  assert.equal(privateRoute.status, 404)
})

test('workerd decrypts ciphertext produced by the existing MathBoard share codec', async () => {
  const document = createEmptyBoardDocument('Existing codec fixture')
  const encrypted = await encryptSharedBoard(document)
  const id = '1234567890123456789012'
  const env = await harness.getWorker().getEnv()
  await env.BOARD_SHARES.put(`boards/${id}`, encrypted.bytes, {
    customMetadata: { expiresAt: String(Date.now() + 60_000) },
    httpMetadata: { contentType: 'application/octet-stream' },
  })

  const verified = await request({ action: 'verifyShare', id, key: encrypted.key })
  assert.equal(verified.body.shareStatus, 200)
  assert.equal(verified.body.document.title, 'Existing codec fixture')
  assert.equal(verified.body.document.objects.length, 0)
})

test('expected errors do not place board text or capabilities in workerd logs', async () => {
  const created = (await request({ action: 'create', title: 'Synthetic no-log-check' })).body
  await expectError({ action: 'read', ref: { ...created.ref, key: 'A'.repeat(43) } },
    'invalid_board_key_or_payload', 400)

  const logs = JSON.stringify(harness.getLogs())
  assert.equal(logs.includes(created.ref.key), false)
  assert.equal(logs.includes('Synthetic no-log-check'), false)
})
