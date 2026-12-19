/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

export const SHARE_TTL_MS = 90 * 24 * 60 * 60 * 1000
export const MAX_CIPHERTEXT_BYTES = 2 * 1024 * 1024
export const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/

export function newShareId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

/** Shared immutable snapshot writer. Callers must enforce admission and size limits. */
export async function storeShareCiphertext(bucket, ciphertext, { id = newShareId(), metadata = {} } = {}) {
  const expiresAt = Date.now() + SHARE_TTL_MS
  const stored = await bucket.put('boards/' + id, ciphertext, {
    onlyIf: { etagDoesNotMatch: '*' },
    customMetadata: { ...metadata, expiresAt: String(expiresAt) },
    httpMetadata: { contentType: 'application/octet-stream' },
  })
  if (stored === null) throw new Error('share_exists')
  return { id, expiresAt: new Date(expiresAt).toISOString() }
}
