/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { BoardShareError, SHARE_MAX_CIPHERTEXT_BYTES, SHARE_KEY_PATTERN, boundedBytes,
  encryptSharedBoard, decryptSharedBoard } from './boardShareCrypto.js'
export { BoardShareError, SHARE_MAX_CIPHERTEXT_BYTES, encryptSharedBoard, decryptSharedBoard } from './boardShareCrypto.js'

const API_PATH = '/api/shares'
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/
const KEY_PATTERN = SHARE_KEY_PATTERN

export function readBoardShareFromLocation(location = window.location) {
  const hash = location.hash?.startsWith('#') ? location.hash.slice(1) : location.hash
  if (!hash) return null
  const params = new URLSearchParams(hash)
  if (!params.has('b')) return null
  const [id, key, extra] = (params.get('b') || '').split(',')
  if (!ID_PATTERN.test(id || '') || !KEY_PATTERN.test(key || '') || extra !== undefined) {
    throw new BoardShareError('download', 'This board share link is invalid.')
  }
  return { id, key }
}

export function clearBoardShareFromLocation(location = window.location) {
  const url = new URL(location.href)
  const params = new URLSearchParams(url.hash.slice(1))
  params.delete('b')
  url.hash = params.toString()
  window.history.replaceState(null, '', url.pathname + url.search + url.hash)
}

export async function createBoardShare(document, { desktop = false } = {}) {
  const { bytes, key } = await encryptSharedBoard(document)
  const origin = desktop ? 'https://mathboard.app' : window.location.origin
  let response
  try {
    response = await fetch(origin + API_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes,
    })
  } catch {
    throw new BoardShareError('upload', 'Could not connect. Check your internet connection and try again.')
  }
  if (!response.ok) {
    const messages = {
      403: 'Could not create a share link right now. Please try again later.',
      404: 'Sharing is not available right now. Please try again later.',
      413: 'This board is too large to share as a link. Export a file instead.',
      415: 'Could not create a share link. Refresh MathBoard and try again.',
      429: 'Too many sharing attempts. Please try again in a moment.',
      503: 'Sharing is temporarily unavailable. Please try again later.',
    }
    const message = messages[response.status]
      || (response.status >= 500
        ? 'Sharing is temporarily unavailable. Please try again later.'
        : 'Could not create a share link. Please try again.')
    throw new BoardShareError('upload', message)
  }
  let body
  try { body = await response.json() }
  catch {
    throw new BoardShareError('upload',
      'Could not create a share link right now. Please try again later.')
  }
  if (!ID_PATTERN.test(body?.id || '')) {
    throw new BoardShareError('upload', 'Could not create a share link right now. Please try again later.')
  }
  const pathname = desktop ? '/' : window.location.pathname
  return { url: `${origin}${pathname}#b=${body.id},${key}`, expiresAt: body.expiresAt }
}

export async function downloadBoardShare({ id, key }, { desktop = false, includeSource = false } = {}) {
  const origin = desktop ? 'https://mathboard.app' : window.location.origin
  let response
  try { response = await fetch(origin + API_PATH + '/' + id, { cache: 'no-store' }) }
  catch { throw new BoardShareError('download', 'Could not connect. Check your internet connection and try again.') }
  if (response.status === 410) throw new BoardShareError('expired', 'This share link expired after 90 days.')
  if (!response.ok) throw new BoardShareError('download', 'This shared board was not found.')
  let bytes
  try { bytes = await boundedBytes(response.body, SHARE_MAX_CIPHERTEXT_BYTES) }
  catch { throw new BoardShareError('download', 'Shared board exceeds the size limit.') }
  const document = await decryptSharedBoard(bytes, key)
  if (!includeSource) return document
  return { document, source: response.headers.get('X-MathBoard-Share-Source') === 'mcp' ? 'mcp' : null }
}
