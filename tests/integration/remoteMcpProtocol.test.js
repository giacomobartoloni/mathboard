/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { assertInitialReleaseToolCatalog } from './remoteMcpAnnotations.js'

const endpoint = `${process.env.MCP_BASE_URL || 'http://127.0.0.1:8787'}/mcp`
const boardRefPattern = { id: /^[A-Za-z0-9_-]{22}$/, key: /^[A-Za-z0-9_-]{43}$/ }
const plot = {
  type: 'plot', syntax: 'latex-v1', latex: 'x^2-4',
  mathWindow: { xMin: -3, xMax: 3, yMin: -5, yMax: 6 },
  frame: { width: 360, height: 296 }, axes: true, grid: true, left: 410, top: 62,
}

let client

before(async () => {
  client = new Client({ name: 'MathBoard protocol test', version: '1.0.0' }, {
    capabilities: {
      extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
    },
  })
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint)))
})

after(async () => {
  await client?.close()
})

async function call(name, args) {
  return client.callTool({ name, arguments: args })
}

function value(result) {
  assert.equal(result.isError, undefined)
  assert.ok(result.structuredContent)
  return result.structuredContent
}

async function createBoard(title = 'Protocol fixture') {
  const created = value(await call('mathboard_boards_create', { title }))
  assert.match(created.ref.id, boardRefPattern.id)
  assert.ok(boardRefPattern.key.test(created.ref.key))
  assert.equal(typeof created.version, 'string')
  return created
}

test('official Client initializes Streamable HTTP and discovers typed model and app-only tools', async () => {
  assert.ok(client.getServerVersion())
  const { tools } = await client.listTools()
  assertInitialReleaseToolCatalog(tools)

  const create = tools.find(tool => tool.name === 'mathboard_boards_create')
  const publish = tools.find(tool => tool.name === 'mathboard_publish_share')
  const checkPublication = tools.find(tool => tool.name === 'mathboard_check_publication')
  assert.equal(create.annotations.readOnlyHint, false)
  assert.equal(publish.annotations.readOnlyHint, false)
  assert.equal(checkPublication.annotations.readOnlyHint, true)
  assert.deepEqual(publish._meta.ui.visibility, ['app'])
  assert.deepEqual(checkPublication._meta.ui.visibility, ['app'])
  assert.equal(typeof create.inputSchema.properties.title.type, 'string')
  assert.equal(create.inputSchema.properties.title.maxLength, 200)
  const update = tools.find(tool => tool.name === 'mathboard_update')
  const patch = update.inputSchema.properties.patch.properties
  assert.ok(patch.left && patch.top && patch.opacity)
  assert.equal(Object.hasOwn(patch, 'originX'), false)
  assert.equal(Object.hasOwn(patch, 'originY'), false)
  assert.deepEqual(patch.color.enum, ['auto', '#2563eb', '#dc2626', '#16a34a', '#9333ea'])
  const many = tools.find(tool => tool.name === 'mathboard_update_many')
  assert.equal(many.inputSchema.properties.updates.minItems, 1)
  assert.equal(many.inputSchema.properties.updates.maxItems, 100)
  assert.deepEqual(many.inputSchema.properties.updates.items.required.sort(), ['objectId', 'patch'])
  const help = value(await call('mathboard_help', {}))
  assert.ok(help.commands.includes('mathboard_update_many'))
  assert.match(help.inkRule, /mathboardInkMode/)
  assert.match(help.viewerRule, /truncated/)
})

test('official resource discovery and read returns the first-party MCP Apps bundle and exact CSP origin', async () => {
  const listed = await client.listResources()
  const resource = listed.resources.find(item => item.uri === 'ui://mathboard/board.html')
  assert.ok(resource)
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
  const read = await client.readResource({ uri: resource.uri })
  const content = read.contents[0]
  assert.equal(content.mimeType, 'text/html;profile=mcp-app')
  assert.match(content.text, /MathBoard viewer/)
  assert.match(content.text, /type="module"/)
  assert.doesNotMatch(content.text, /<base\b/i)
  assert.deepEqual(content._meta.ui.csp, { resourceDomains: ['http://127.0.0.1:8788'] })
  const refs = [...content.text.matchAll(/\b(?:src|href)="([^"]+)"/g)].map(match => match[1])
  assert.ok(refs.some(url => url.endsWith('.js')))
  assert.ok(refs.some(url => url.endsWith('.css')))
  assert.ok(refs.every(url => url.startsWith('http://127.0.0.1:8788/assets/')))

  const { tools } = await client.listTools()
  const show = tools.find(tool => tool.name === 'mathboard_show_board')
  assert.equal(show._meta.ui.resourceUri, resource.uri)
  assert.deepEqual(show._meta.ui.visibility, ['model'])
})

test('MCP mutations commit encrypted semantic batches and return stable IDs and versions', async () => {
  const created = await createBoard('Quadratic equations')
  const specs = [
    { type: 'text', text: 'Quadratic equations', left: 30, top: 20, fontSize: 32, width: 350 },
    { type: 'formula', latex: 'x^2-4=0', left: 34, top: 82 },
    { type: 'rect', left: 18, top: 62, width: 356, height: 296, fill: 'transparent', stroke: '#cdd7e1' },
    plot,
  ]
  const committed = value(await call('mathboard_create_many', {
    ref: created.ref, expectedVersion: created.version, specs,
  }))
  assert.equal(committed.changed, true)
  assert.notEqual(committed.version, created.version)
  assert.deepEqual(committed.objects.map(object => object.type), ['text', 'formula', 'rect', 'plot'])
  assert.ok(committed.objects.every(object => typeof object.id === 'string' && object.id.length > 0))

  const observed = value(await call('mathboard_observe', { ref: created.ref }))
  assert.equal(observed.version, committed.version)
  assert.deepEqual(observed.objects.map(object => object.type), ['text', 'formula', 'rect', 'plot'])
  assert.equal(Object.hasOwn(observed, 'viewport'), false)
  assert.equal(observed.objects[3].latex, 'x^2-4')

  const shown = value(await call('mathboard_show_board', { ref: created.ref }))
  assert.equal(shown.version, committed.version)
  assert.equal(shown.document.title, 'Quadratic equations')
  assert.deepEqual(shown.document.objects.map(object => object.type), ['text', 'formula', 'rect', 'plot'])

  const updated = value(await call('mathboard_update', {
    ref: created.ref,
    expectedVersion: committed.version,
    objectId: committed.objects[1].id,
    patch: { latex: 'x^2-9=0' },
  }))
  assert.equal(updated.object.id, committed.objects[1].id)
  assert.notEqual(updated.version, committed.version)
})

test('accepted working-board mutations remain readable within the MCP response limit', async () => {
  const created = await createBoard('Bounded MCP response')
  let version = created.version
  let rejected

  for (let batch = 0; batch < 12 && !rejected; batch++) {
    const result = await call('mathboard_create_many', {
      ref: created.ref,
      expectedVersion: version,
      specs: Array.from({ length: 10 }, (_, index) => ({
        type: 'text', text: 'x'.repeat(5000), left: batch * 10 + index, top: 0,
      })),
    })
    if (result.isError) {
      rejected = result
      break
    }
    version = result.structuredContent.version
  }

  assert.equal(rejected?.structuredContent?.error?.code, 'board_too_large')
  assert.equal(rejected.structuredContent.error.committedVersion, version)
  const observed = value(await call('mathboard_observe', { ref: created.ref }))
  assert.equal(observed.version, version)
  assert.ok(Buffer.byteLength(JSON.stringify(observed)) < 512 * 1024)
})

test('concurrent MCP mutations have one winner and exact-version publication rejects stale snapshots', async () => {
  const created = await createBoard('Conflict fixture')
  const first = value(await call('mathboard_create_many', {
    ref: created.ref, expectedVersion: created.version,
    specs: [{ type: 'formula', latex: 'x^2-4=0' }],
  }))
  const formulaId = first.objects[0].id
  const version = first.version
  const outcomes = await Promise.all([
    call('mathboard_update', { ref: created.ref, expectedVersion: version, objectId: formulaId, patch: { latex: 'x^2-9=0' } }),
    call('mathboard_update', { ref: created.ref, expectedVersion: version, objectId: formulaId, patch: { latex: 'x^2-16=0' } }),
  ])
  assert.equal(outcomes.filter(item => !item.isError).length, 1)
  assert.equal(outcomes.filter(item => item.isError).length, 1)
  assert.equal(outcomes.find(item => item.isError).structuredContent.error.code, 'stale_version')
  const observed = value(await call('mathboard_observe', { ref: created.ref }))
  assert.equal(observed.objects.length, 1)
  assert.ok(['x^2-9=0', 'x^2-16=0'].includes(observed.objects[0].latex))

  const stale = await call('mathboard_publish_share', { ref: created.ref, expectedVersion: version })
  assert.equal(stale.isError, true)
  assert.equal(stale.structuredContent.error.code, 'stale_version')
})

test('schema and handler errors are structured and do not echo a capability', async () => {
  const created = await createBoard('Safe errors')
  const invalid = await call('mathboard_create_many', { ref: created.ref, specs: [{ type: 'rect', width: 10, height: 10 }] })
  assert.equal(invalid.isError, true)
  assert.equal(invalid.content.some(block => block.text?.includes(created.ref.key)), false)

  const wrongKey = `${created.ref.key[0] === 'A' ? 'B' : 'A'}${created.ref.key.slice(1)}`
  const denied = await call('mathboard_observe', { ref: { id: created.ref.id, key: wrongKey } })
  assert.equal(denied.isError, true)
  assert.equal(denied.structuredContent.error.code, 'invalid_capability')
  assert.equal(denied.content.some(block => block.text?.includes(wrongKey)), false)

  const missing = await call('mathboard_observe', {
    ref: { id: '0000000000000000000000', key: created.ref.key },
  })
  assert.equal(missing.isError, true)
  assert.equal(missing.structuredContent.error.code, 'board_not_found')
  assert.equal(missing.content.some(block => block.text?.includes(created.ref.key)), false)

  const oversized = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { padding: 'x'.repeat(140 * 1024) } }),
  })
  assert.equal(oversized.status, 413)
})

test('app-only publish returns a local immutable MathBoard link using the existing share route', async () => {
  const created = await createBoard('Local share handoff')
  const committed = value(await call('mathboard_create_many', {
    ref: created.ref,
    expectedVersion: created.version,
    specs: [{ type: 'formula', latex: 'x^2-4=0' }],
  }))
  const published = value(await call('mathboard_publish_share', {
    ref: created.ref, expectedVersion: committed.version,
  }))
  const link = new URL(published.shareUrl)
  assert.equal(link.origin, 'http://127.0.0.1:8787')
  assert.equal(link.pathname, '/')
  assert.ok(/^#b=[A-Za-z0-9_-]{22},[A-Za-z0-9_-]{43}$/.test(link.hash))
  const shareId = link.hash.slice(3).split(',')[0]
  const shareKey = link.hash.slice(3).split(',')[1]
  const response = await fetch(`${link.origin}/api/shares/${shareId}`)
  assert.equal(response.status, 200)
  const recovery = value(await call('mathboard_check_publication', {
    sourceBoardId: created.ref.id,
    expectedVersion: committed.version,
    publication: { id: shareId, key: shareKey },
  }))
  assert.equal(recovery.published, true)
  assert.ok(recovery.shareUrl === published.shareUrl, 'readback uses the original published share')

  const { tools } = await client.listTools()
  const publishTool = tools.find(tool => tool.name === 'mathboard_publish_share')
  assert.deepEqual(publishTool._meta.ui.visibility, ['app'])
})


test('creation origins remain supported and invalid semantic patches do not commit', async () => {
  const created = await createBoard('Semantic contract fixture')
  const committed = value(await call('mathboard_create_many', {
    ref: created.ref,
    expectedVersion: created.version,
    specs: [{ type: 'formula', latex: 'x=2', originX: 'left', originY: 'top' }],
  }))
  const args = { ref: created.ref, expectedVersion: committed.version, objectId: committed.objects[0].id }
  const invalid = await call('mathboard_update', { ...args, patch: { fill: null } })
  assert.equal(invalid.isError, true)
  assert.equal(invalid.structuredContent.error.code, 'invalid_arguments')
  assert.equal(invalid.content.some(block => block.text?.includes(created.ref.key)), false)

  const invalidOrigin = await call('mathboard_update', { ...args, patch: { originX: 'left' } })
  assert.equal(invalidOrigin.isError, true)
  const invalidColor = await call('mathboard_update', { ...args, patch: { color: 'not-a-plot-color' } })
  assert.equal(invalidColor.isError, true)
  const observed = value(await call('mathboard_observe', { ref: created.ref }))
  assert.equal(observed.version, committed.version)
  assert.deepEqual(observed.objects, committed.objects)
})

test('quadratic lesson repairs all labels atomically and preserves formulas and plot', async () => {
  const created = await createBoard('Quadratic lesson regression')
  const labels = ['Equazioni di secondo grado', 'Caso b = 0', 'Il discriminante', 'Esempio risolto',
    'Controllo per fattorizzazione', 'La parabola incontra l’asse x in 2 e 3']
  const formulas = ['x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}', 'x^2=-c/a', '\\Delta=b^2-4ac',
    '\\Delta>0', '\\Delta=0', '\\Delta<0', '\\Delta=25-24=1', 'x=\\frac{5\\pm1}{2}']
  const committed = value(await call('mathboard_create_many', {
    ref: created.ref, expectedVersion: created.version,
    specs: [
      ...labels.map((text, i) => ({ type: 'text', text, left: 20, top: i * 40, fill: '#111827' })),
      ...formulas.map((latex, i) => ({ type: 'formula', latex, left: 200, top: i * 40 })),
      { ...plot, latex: 'x^2-5x+6', mathWindow: { xMin: -1, xMax: 6, yMin: -1, yMax: 6 } },
    ],
  }))
  const ref = created.ref
  const expectedVersion = committed.version
  const ids = committed.objects.slice(0, 6).map(object => object.id)
  const observe = async () => value(await call('mathboard_observe', { ref }))
  const update = async (version, updates) => call('mathboard_update_many', { ref, expectedVersion: version, updates })
  const updates = ids.map((objectId, i) => ({
    objectId, patch: { mathboardInkMode: 'auto', ...(i === 2 ? { top: 140 } : {}) },
  }))

  for (const fill of [null, 'default']) {
    const rejected = await call('mathboard_update', { ref, expectedVersion, objectId: ids[0], patch: { fill } })
    assert.equal(rejected.isError, true)
    if (fill === null) assert.match(rejected.structuredContent.error.message, /mathboardInkMode/)
    assert.equal((await observe()).version, expectedVersion)
  }
  for (const bad of [null, 'none', 'transparent', 'default']) {
    const rejected = await update(expectedVersion, [
      updates[0], { objectId: ids[1], patch: { fill: bad } },
    ])
    assert.equal(rejected.isError, true)
    assert.equal((await observe()).version, expectedVersion)
  }
  const duplicate = await update(expectedVersion, [updates[0], updates[0]])
  assert.equal(duplicate.isError, true)
  const unknown = await update(expectedVersion, [updates[0], { objectId: 'missing', patch: { top: 5 } }])
  assert.equal(unknown.isError, true)
  assert.deepEqual((await observe()).objects, committed.objects)

  const repaired = value(await update(expectedVersion, updates))
  assert.equal(repaired.changed, true)
  assert.notEqual(repaired.version, expectedVersion)
  assert.deepEqual(repaired.objects.map(object => object.id), ids)
  assert.ok(repaired.objects.every(object => object.mathboardInkMode === 'auto'))
  assert.equal(repaired.objects[2].top, 140)
  const observed = await observe()
  assert.equal(observed.version, repaired.version)
  assert.deepEqual(observed.objects.slice(6), committed.objects.slice(6))
  assert.deepEqual(observed.objects.slice(6, 14).map(object => object.latex), formulas)
  assert.equal(observed.objects[14].type, 'plot')

  const stale = await update(expectedVersion, updates)
  assert.equal(stale.structuredContent.error.code, 'stale_version')
  const noOp = value(await update(repaired.version, updates))
  assert.equal(noOp.changed, false)
  assert.equal(noOp.version, repaired.version)
  const shown = value(await call('mathboard_show_board', { ref }))
  assert.equal(shown.version, repaired.version)
  assert.equal(Object.hasOwn(observed, 'bounds'), false)
})

test('rectangle rejects none on create and update without committing a partial batch', async () => {
  const created = await createBoard('Rectangle paint')
  const rect = { type: 'rect', width: 80, height: 40, fill: 'transparent', stroke: null }
  for (const key of ['fill', 'stroke']) {
    const rejected = await call('mathboard_create_many', {
      ref: created.ref, expectedVersion: created.version, specs: [{ ...rect, [key]: 'none' }],
    })
    assert.equal(rejected.isError, true)
  }
  const committed = value(await call('mathboard_create_many', {
    ref: created.ref, expectedVersion: created.version, specs: [rect, rect],
  }))
  const [first, second] = committed.objects
  const rejected = await call('mathboard_update_many', {
    ref: created.ref, expectedVersion: committed.version,
    updates: [
      { objectId: first.id, patch: { top: 50 } },
      { objectId: second.id, patch: { stroke: 'none' } },
    ],
  })
  assert.equal(rejected.isError, true)
  const observed = value(await call('mathboard_observe', { ref: created.ref }))
  assert.equal(observed.version, committed.version)
  assert.deepEqual(observed.objects, committed.objects)
})
