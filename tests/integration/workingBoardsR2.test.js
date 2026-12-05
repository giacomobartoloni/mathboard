/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { getPlatformProxy } from 'wrangler'
import { createWorkingBoard, readWorkingBoard, mutateWorkingBoard, publishWorkingBoard } from '../../worker/workingBoards.js'
import { handleShareRequest } from '../../worker/index.js'
import { decryptSharedBoard, encryptSharedBoard } from '../../src/share/boardShareCrypto.js'
import { createEmptyBoardDocument } from '../../src/board/persistence/schema.js'

let platform
let bucket

before(async () => {
  platform = await getPlatformProxy({
    configPath: fileURLToPath(new URL('./wrangler.r2.json', import.meta.url)),
    remoteBindings: false,
    persist: false,
  })
  bucket = platform.env.BOARD_SHARES
})

after(async () => { await platform?.dispose() })

const createFormula = latex => ({
  method: 'create',
  params: { spec: { type: 'formula', latex, left: 20, top: 30 } },
})
const updateFormula = (id, latex) => ({ method: 'update', params: { id, patch: { latex } } })
const workingPath = ref => 'mcp-boards/' + ref.id

test('local R2 binding implements conditional create and atomic conditional put', async () => {
  const path = 'test/conditional'
  const first = await bucket.put(path, 'initial', { onlyIf: { etagDoesNotMatch: '*' } })
  assert.ok(first?.etag)
  assert.equal(await bucket.put(path, 'duplicate', { onlyIf: { etagDoesNotMatch: '*' } }), null)
  const before = await bucket.get(path)
  assert.equal(before.etag, first.etag)
  assert.equal(await before.text(), 'initial')
  const writes = await Promise.all([
    bucket.put(path, 'first writer', { onlyIf: { etagMatches: first.etag } }),
    bucket.put(path, 'second writer', { onlyIf: { etagMatches: first.etag } }),
  ])
  assert.equal(writes.filter(Boolean).length, 1)
  assert.equal(writes.filter(value => value === null).length, 1)
  const current = await bucket.get(path)
  assert.equal(current.etag, writes.find(Boolean).etag)
  assert.notEqual(current.etag, first.etag)
  assert.equal(await current.text(), writes[0] ? 'first writer' : 'second writer')
  assert.equal(await bucket.put(path, 'stale', { onlyIf: { etagMatches: first.etag } }), null)
  await bucket.delete(path)
  assert.equal(await bucket.put(path, 'resurrect', { onlyIf: { etagMatches: current.etag } }), null)
  assert.equal(await bucket.get(path), null)
})

test('working board lifecycle uses emulated R2, preserves expiry and publishes an independent ordinary share', async () => {
  const created = await createWorkingBoard(bucket, 'Local R2 lesson')
  const path = workingPath(created.ref)
  const initial = await bucket.get(path)
  assert.equal(initial.etag, created.version)
  assert.deepEqual(initial.customMetadata, { expiresAt: String(Date.parse(created.expiresAt)) })
  assert.equal(initial.httpMetadata.contentType, 'application/octet-stream')
  const originalCiphertext = new Uint8Array(await initial.arrayBuffer())
  assert.ok(!new TextDecoder().decode(originalCiphertext).includes('Local R2 lesson'))
  assert.deepEqual(await decryptSharedBoard(originalCiphertext, created.ref.key),
    createEmptyBoardDocument('Local R2 lesson'))

  const added = await mutateWorkingBoard(bucket, created.ref, created.version, createFormula('x^2=4'))
  assert.equal(added.changed, true)
  assert.notEqual(added.version, created.version)
  const committed = await bucket.get(path)
  assert.equal(committed.etag, added.version)
  assert.deepEqual(committed.customMetadata, initial.customMetadata)
  assert.equal(committed.httpMetadata.contentType, 'application/octet-stream')
  const ciphertext = new Uint8Array(await committed.arrayBuffer())
  assert.notDeepEqual(ciphertext.subarray(0, 12), originalCiphertext.subarray(0, 12))
  const state = await readWorkingBoard(bucket, created.ref)
  assert.equal(state.version, added.version)
  assert.equal(state.document.objects[0].id, added.result.id)
  assert.equal(state.document.objects[0].latex, 'x^2=4')

  const noop = await mutateWorkingBoard(bucket, created.ref, added.version, updateFormula(added.result.id, 'x^2=4'))
  assert.equal(noop.changed, false)
  assert.equal(noop.version, added.version)
  const wrongKey = (await encryptSharedBoard(createEmptyBoardDocument())).key
  await assert.rejects(mutateWorkingBoard(bucket, { ...created.ref, key: wrongKey }, added.version, createFormula('x')),
    { code: 'invalid_board_key_or_payload' })
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, created.version, createFormula('x')),
    { code: 'board_conflict' })
  await assert.rejects(publishWorkingBoard(bucket, created.ref, created.version), { code: 'board_conflict' })
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, added.version, createFormula('')))
  const unchanged = await bucket.get(path)
  assert.equal(unchanged.etag, added.version)
  assert.deepEqual(new Uint8Array(await unchanged.arrayBuffer()), ciphertext)

  const share = await publishWorkingBoard(bucket, created.ref, added.version)
  assert.notEqual(share.key, created.ref.key)
  const next = await mutateWorkingBoard(bucket, created.ref, added.version, updateFormula(added.result.id, 'x^2=9'))
  assert.notEqual(next.version, added.version)
  const updated = await readWorkingBoard(bucket, created.ref)
  assert.equal(updated.document.objects[0].id, added.result.id)
  assert.equal(updated.document.objects[0].latex, 'x^2=9')

  // GET requires a rate-limiter binding to exist but never invokes it.
  const env = { BOARD_SHARES: bucket, SHARE_RATE_LIMITER: {} }
  const getShare = id => handleShareRequest(new Request('https://mathboard.test/api/shares/' + id), env)
  const response = await getShare(share.id)
  assert.equal(response.status, 200)
  const published = new Uint8Array(await response.arrayBuffer())
  assert.deepEqual(await decryptSharedBoard(published, share.key), state.document)
  await assert.rejects(decryptSharedBoard(published, created.ref.key))
  assert.equal((await getShare(created.ref.id)).status, 404)
})

test('working-board concurrent edits and expired or tampered ciphertext are rejected', async () => {
  const created = await createWorkingBoard(bucket, 'Concurrency')
  const outcomes = await Promise.allSettled([
    mutateWorkingBoard(bucket, created.ref, created.version, createFormula('x')),
    mutateWorkingBoard(bucket, created.ref, created.version, createFormula('x^2')),
  ])
  const successes = outcomes.filter(outcome => outcome.status === 'fulfilled')
  const failures = outcomes.filter(outcome => outcome.status === 'rejected')
  assert.equal(successes.length, 1)
  assert.equal(failures.length, 1)
  assert.equal(failures[0].reason.code, 'board_conflict')
  const state = await readWorkingBoard(bucket, created.ref)
  assert.equal(state.version, successes[0].value.version)
  assert.deepEqual(state.document.objects, [successes[0].value.result])

  // Seed invalid storage states through the emulator, not the application API.
  const path = workingPath(created.ref)
  const stored = await bucket.get(path)
  const bytes = new Uint8Array(await stored.arrayBuffer())
  const expired = await bucket.put(path, bytes, {
    customMetadata: { expiresAt: String(Date.now() - 1) },
    httpMetadata: stored.httpMetadata,
  })
  await assert.rejects(readWorkingBoard(bucket, created.ref), { code: 'board_expired' })
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, expired.etag, createFormula('x')),
    { code: 'board_expired' })
  await assert.rejects(publishWorkingBoard(bucket, created.ref, expired.etag), { code: 'board_expired' })
  bytes[bytes.length - 1] ^= 1
  const tampered = await bucket.put(path, bytes, {
    customMetadata: stored.customMetadata,
    httpMetadata: stored.httpMetadata,
  })
  await assert.rejects(readWorkingBoard(bucket, created.ref), { code: 'invalid_board_key_or_payload' })
  await assert.rejects(mutateWorkingBoard(bucket, created.ref, tampered.etag, createFormula('x')),
    { code: 'invalid_board_key_or_payload' })
  assert.equal((await bucket.head(path)).etag, tampered.etag)
})
