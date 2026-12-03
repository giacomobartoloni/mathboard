/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createEmptyBoardDocument, validateBoardDocument } from '../src/board/persistence/schema.js'
import { executeDocumentCommand } from '../src/board/agent/document-commands.js'
import { encryptSharedBoard, encryptWorkingBoard, decryptSharedBoard, SHARE_KEY_PATTERN,
  SHARE_MAX_CIPHERTEXT_BYTES } from '../src/share/boardShareCrypto.js'
import { newShareId, SHARE_ID_PATTERN, SHARE_TTL_MS, storeShareCiphertext } from './shareStorage.js'

const PREFIX = 'mcp-boards/'

class WorkingBoardError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

function fail(code) { throw new WorkingBoardError(code) }

function path(ref) {
  if (!ref || typeof ref.id !== 'string' || !SHARE_ID_PATTERN.test(ref.id)
    || typeof ref.key !== 'string' || !SHARE_KEY_PATTERN.test(ref.key)) fail('invalid_board_ref')
  return PREFIX + ref.id
}

function assertVersion(expectedVersion, etag) {
  if (typeof expectedVersion !== 'string' || !expectedVersion || expectedVersion !== etag) fail('board_conflict')
}

function assertAvailable(stored) {
  if (!stored) fail('board_not_found')
  const expires = Number(stored.customMetadata?.expiresAt)
  if (!Number.isFinite(expires) || Date.now() >= expires) fail('board_expired')
}

async function load(bucket, ref) {
  const key = path(ref)
  let stored
  try { stored = await bucket.get(key) } catch { fail('storage_unavailable') }
  assertAvailable(stored)
  if (!Number.isSafeInteger(stored.size) || stored.size < 29 || stored.size > SHARE_MAX_CIPHERTEXT_BYTES
    || typeof stored.etag !== 'string' || !stored.etag) fail('invalid_board_payload')
  let bytes
  try { bytes = new Uint8Array(await stored.arrayBuffer()) } catch { fail('storage_unavailable') }
  let document
  try { document = await decryptSharedBoard(bytes, ref.key) } catch { fail('invalid_board_key_or_payload') }
  assertAvailable(stored)
  return { document, stored, key }
}

async function put(bucket, key, bytes, options) {
  let committed
  try { committed = await bucket.put(key, bytes, options) } catch { fail('execution_unknown') }
  if (!committed) fail('board_conflict')
  if (typeof committed.etag !== 'string' || !committed.etag) fail('execution_unknown')
  return committed.etag
}

export async function createWorkingBoard(bucket, title) {
  if (title !== undefined && (typeof title !== 'string' || title.length > 200)) fail('invalid_title')
  const document = validateBoardDocument(createEmptyBoardDocument(title))
  const { bytes, key } = await encryptSharedBoard(document)
  const id = newShareId()
  const expiresAt = Date.now() + SHARE_TTL_MS
  const version = await put(bucket, PREFIX + id, bytes, {
    onlyIf: { etagDoesNotMatch: '*' },
    customMetadata: { expiresAt: String(expiresAt) },
    httpMetadata: { contentType: 'application/octet-stream' },
  })
  return { ref: { id, key }, version, expiresAt: new Date(expiresAt).toISOString() }
}

export async function readWorkingBoard(bucket, ref) {
  const { document, stored } = await load(bucket, ref)
  return { document, version: stored.etag }
}

export async function mutateWorkingBoard(bucket, ref, expectedVersion, command) {
  if (command?.method === 'observe') fail('invalid_command')
  const { document, stored, key } = await load(bucket, ref)
  assertVersion(expectedVersion, stored.etag)
  const outcome = executeDocumentCommand(document, command)
  if (!outcome.changed) return { result: outcome.result, version: stored.etag, changed: false }
  const bytes = await encryptWorkingBoard(outcome.document, ref.key)
  assertAvailable(stored)
  const version = await put(bucket, key, bytes, {
    onlyIf: { etagMatches: stored.etag },
    customMetadata: { expiresAt: stored.customMetadata.expiresAt },
    httpMetadata: { contentType: 'application/octet-stream' },
  })
  return { result: outcome.result, version, changed: true }
}

/** Publish exactly the requested committed snapshot, using a fresh independent key. */
export async function publishWorkingBoard(bucket, ref, expectedVersion) {
  const { document, stored } = await load(bucket, ref)
  assertVersion(expectedVersion, stored.etag)
  const { bytes, key } = await encryptSharedBoard(document)
  assertAvailable(stored)
  let share
  try { share = await storeShareCiphertext(bucket, bytes) } catch { fail('execution_unknown') }
  return { ...share, key }
}
