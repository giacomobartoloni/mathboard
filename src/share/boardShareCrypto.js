/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { BOARD_DOCUMENT_MAX_BYTES, validateBoardDocument } from '../board/persistence/schema.js'

export const SHARE_MAX_CIPHERTEXT_BYTES = 2 * 1024 * 1024
export const SHARE_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/

export class BoardShareError extends Error {
  constructor(stage, message) {
    super(message)
    this.name = 'BoardShareError'
    this.stage = stage
  }
}

function toBase64url(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url')
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0))
}

export async function boundedBytes(stream, maxBytes) {
  const reader = stream.getReader()
  const chunks = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        throw new Error('Payload exceeds size limit')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function gzip(bytes) {
  if (typeof CompressionStream === 'undefined') {
    throw new BoardShareError('encrypt', 'This browser does not support compressed sharing.')
  }
  return new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
}

function gunzip(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new BoardShareError('decrypt', 'This browser cannot read compressed shares.')
  }
  return new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
}

async function encryptBoard(document, encodedKey) {
  let raw
  try {
    raw = new TextEncoder().encode(JSON.stringify(validateBoardDocument(document)))
  } catch {
    throw new BoardShareError('snapshot', 'Could not capture a valid board snapshot.')
  }
  if (raw.byteLength > BOARD_DOCUMENT_MAX_BYTES) {
    throw new BoardShareError('snapshot', 'Board exceeds the document size limit.')
  }
  try {
    const compressed = await boundedBytes(gzip(raw), SHARE_MAX_CIPHERTEXT_BYTES)
    const keyBytes = encodedKey === undefined
      ? crypto.getRandomValues(new Uint8Array(32)) : decodeBoardKey(encodedKey)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, compressed))
    const data = new Uint8Array(iv.byteLength + encrypted.byteLength)
    data.set(iv)
    data.set(encrypted, iv.byteLength)
    if (data.length > SHARE_MAX_CIPHERTEXT_BYTES) throw new Error('Encrypted payload too large')
    return { bytes: data, key: toBase64url(keyBytes) }
  } catch (error) {
    if (error instanceof BoardShareError) throw error
    throw new BoardShareError('encrypt', 'Could not encrypt this board. Try exporting a file instead.')
  }
}

export async function decryptSharedBoard(ciphertext, encodedKey) {
  if (!(ciphertext instanceof Uint8Array) || ciphertext.length < 29 || ciphertext.length > SHARE_MAX_CIPHERTEXT_BYTES
    || typeof encodedKey !== 'string' || !SHARE_KEY_PATTERN.test(encodedKey)) {
    throw new BoardShareError('decrypt', 'Shared board payload is invalid.')
  }
  try {
    const keyBytes = fromBase64url(encodedKey)
    if (keyBytes.length !== 32) throw new Error('Invalid key size')
    const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt'])
    const plain = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ciphertext.slice(0, 12) }, key, ciphertext.slice(12),
    ))
    const bytes = await boundedBytes(gunzip(plain), BOARD_DOCUMENT_MAX_BYTES)
    return validateBoardDocument(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch {
    throw new BoardShareError('decrypt', 'This share link is corrupted or cannot be decrypted.')
  }
}

function decodeBoardKey(encodedKey) {
  if (typeof encodedKey !== 'string' || !SHARE_KEY_PATTERN.test(encodedKey)) throw new Error('Invalid key')
  const bytes = fromBase64url(encodedKey)
  if (bytes.length !== 32 || toBase64url(bytes) !== encodedKey) throw new Error('Invalid key')
  return bytes
}

export function encryptSharedBoard(document) {
  return encryptBoard(document)
}

/** Re-encrypt a working document using the existing key and a fresh random IV. */
export async function encryptWorkingBoard(document, encodedKey) {
  if (typeof encodedKey !== 'string' || !SHARE_KEY_PATTERN.test(encodedKey)) {
    throw new BoardShareError('encrypt', 'Invalid working board key.')
  }
  return (await encryptBoard(document, encodedKey)).bytes
}
