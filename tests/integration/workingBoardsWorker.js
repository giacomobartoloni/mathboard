/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { decryptSharedBoard } from '../../src/share/boardShareCrypto.js'
import { handleShareRequest } from '../../worker/index.js'
import { createWorkingBoard, mutateWorkingBoard, publishWorkingBoard, readWorkingBoard } from '../../worker/workingBoards.js'

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
})

function statusFor(code) {
  if (code === 'board_conflict') return 409
  if (code === 'board_not_found') return 404
  if (code === 'board_expired') return 410
  return 400
}

async function dispatch(request, env) {
  const { action, ...args } = await request.json()
  switch (action) {
    case 'create':
      return createWorkingBoard(env.BOARD_SHARES, args.title)
    case 'read':
      return readWorkingBoard(env.BOARD_SHARES, args.ref)
    case 'mutate':
      return mutateWorkingBoard(env.BOARD_SHARES, args.ref, args.expectedVersion, args.command)
    case 'publish':
      return publishWorkingBoard(env.BOARD_SHARES, args.ref, args.expectedVersion)
    case 'verifyShare': {
      const shareResponse = await handleShareRequest(
        new Request(new URL(`/api/shares/${args.id}`, request.url)), env,
      )
      if (!shareResponse.ok) return { shareStatus: shareResponse.status }
      const ciphertext = new Uint8Array(await shareResponse.arrayBuffer())
      return { shareStatus: shareResponse.status, document: await decryptSharedBoard(ciphertext, args.key) }
    }
    case 'conditionalCreate': {
      const path = 'mcp-boards/runtime-conditional-create-check'
      const first = await env.BOARD_SHARES.put(path, new Uint8Array([1]), {
        onlyIf: { etagDoesNotMatch: '*' },
      })
      const second = await env.BOARD_SHARES.put(path, new Uint8Array([2]), {
        onlyIf: { etagDoesNotMatch: '*' },
      })
      return { firstCreated: Boolean(first?.etag), secondRejected: second === null }
    }
    default:
      return json({ error: 'invalid_request' }, 400)
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/shares/')) return handleShareRequest(request, env)
    if (url.pathname !== '/__test/working-boards' || request.method !== 'POST') {
      return json({ error: 'not_found' }, 404)
    }
    try {
      const result = await dispatch(request, env)
      if (result instanceof Response) return result
      return json(result)
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'invalid_request'
      return json({ error: code }, statusFor(code))
    }
  },
}
