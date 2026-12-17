/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { ANALYTICS_EVENTS as E } from '../src/analytics/events.js'
import { analyticsPrivacyBlocked, classifyMcpHost, createLocalMcpAnalytics,
  createViewerAnalytics, validateViewerEvent } from '../src/analytics/mcp.js'
import { buildMcpAnalyticsPayload, createMcpAnalytics, createMcpOperationAnalytics } from '../agent/worker/mcpAnalytics.js'

const tick = () => new Promise(resolve => setImmediate(resolve))
const opened = { event: E.MCP_VIEWER_OPENED, host: 'chatgpt' }

test('MCP metadata is categorical, with exact fields and no caller runtime or identifiers', () => {
  assert.deepEqual(validateViewerEvent(opened), opened)
  for (const invalid of [
    { ...opened, boardId: 'private' }, { ...opened, host: 'private-client-name' },
    { ...opened, runtime: 'desktop' }, { ...opened, action: 'fit' },
    { event: E.MCP_VIEWER_RENDER_FAILED, host: 'unknown' },
    { event: E.MCP_VIEWER_REFRESHED, host: 'claude', outcome: 'accepted' },
    { event: 'object_created', host: 'chatgpt' },
  ]) assert.equal(buildMcpAnalyticsPayload(invalid), null)
  const payload = buildMcpAnalyticsPayload(opened)
  assert.equal(payload.hostname, 'mathboard.app')
  assert.equal(payload.path, '/mcp')
  assert.equal(payload.unique, false)
  assert.deepEqual(payload.metadata, {
    host: 'chatgpt', runtime: 'mcp', interaction_channel: 'mcp', surface: 'viewer',
    app_version: payload.metadata.app_version,
  })
  assert.match(payload.metadata.app_version, /^\d+\.\d+\.\d+/)
  assert.equal(classifyMcpHost('ChatGPT'), 'chatgpt')
  assert.equal(classifyMcpHost('Claude Desktop'), 'claude')
  assert.equal(classifyMcpHost('unknown-private-host'), 'other')
  assert.equal(classifyMcpHost(undefined), 'unknown')
})

test('native first use is once and read/library events use fixed names, not mutations', () => {
  const events = []
  let blocked = true
  const record = createLocalMcpAnalytics((name, metadata) => events.push({ name, metadata }), () => blocked)
  record('observe')
  assert.equal(events.length, 0)
  blocked = false
  record('observe')
  record('boards.listArchived')
  record('createMany')
  assert.deepEqual(events, [
    { name: E.MCP_LOCAL_USED, metadata: { interaction_channel: 'mcp', surface: 'native' } },
    { name: E.MCP_LOCAL_ACTION, metadata: { interaction_channel: 'mcp', surface: 'native', action: 'observe' } },
    { name: E.MCP_LOCAL_ACTION, metadata: { interaction_channel: 'mcp', surface: 'native', action: 'library_list' } },
  ])
  assert.equal(analyticsPrivacyBlocked({ globalPrivacyControl: true }, {}), true)
  assert.equal(analyticsPrivacyBlocked({ doNotTrack: '1' }, {}), true)
  assert.equal(analyticsPrivacyBlocked({ onLine: false }, {}), true)
  assert.equal(analyticsPrivacyBlocked({ onLine: true }, {}), false)
})

test('viewer deduplicates opened, never sends when disabled or blocked, and drops on disposal', async () => {
  const sent = []
  let enabled = false
  let blocked = false
  const viewer = createViewerAnalytics({ enabled: () => enabled, blocked: () => blocked,
    host: () => 'chatgpt', send: async event => { sent.push(event) } })
  viewer.record(E.MCP_VIEWER_OPENED)
  enabled = true
  blocked = true
  viewer.record(E.MCP_VIEWER_OPENED)
  blocked = false
  viewer.record(E.MCP_VIEWER_OPENED)
  viewer.record(E.MCP_VIEWER_OPENED)
  viewer.record(E.MCP_VIEWER_ACTION, { action: 'fit' })
  viewer.record(E.MCP_VIEWER_ACTION, { action: 'fit', key: 'secret' })
  await tick()
  assert.deepEqual(sent, [opened, { event: E.MCP_VIEWER_ACTION, host: 'chatgpt', action: 'fit' }])
  viewer.dispose()
  viewer.record(E.MCP_VIEWER_REFRESHED, { outcome: 'success' })
  await tick()
  assert.equal(sent.length, 2)
})

test('viewer bounds the pending queue and drops it on transport failure', async () => {
  let reject
  let calls = 0
  const viewer = createViewerAnalytics({ enabled: () => true, blocked: () => false,
    host: () => 'unknown', send: () => {
      calls += 1
      return new Promise((_resolve, fail) => { reject = fail })
    } })
  for (let i = 0; i < 50; i++) viewer.record(E.MCP_VIEWER_ACTION, { action: 'fit' })
  assert.equal(calls, 1)
  reject(new Error('offline'))
  await tick()
  assert.equal(calls, 1)
  viewer.dispose()
})

test('Worker sender is default-off, production-only, bounded and never forwards request data', async () => {
  const deliveries = []
  const pending = []
  const env = { MCP_ENABLED: 'true', MCP_ANALYTICS_ENABLED: 'true',
    MCP_ANALYTICS_RATE_LIMITER: { limit: async ({ key }) => { assert.equal(key, 'events'); return { success: true } } } }
  const ctx = { waitUntil: promise => pending.push(promise) }
  const options = { fetchEvent: async (url, init) => {
    deliveries.push({ url, init })
    return new Response(null, { status: 204 })
  } }
  const request = new Request('https://mcp.mathboard.app/mcp', { headers: {
    Authorization: 'Bearer fixture-only', 'User-Agent': 'private client', 'CF-Connecting-IP': '192.0.2.1',
  } })
  assert.equal(createMcpAnalytics({ ...env, MCP_ANALYTICS_ENABLED: 'false' }, request, ctx, options), null)
  assert.equal(createMcpAnalytics(env, new Request('https://mcp.mathboard.test/mcp'), ctx, options), null)
  assert.equal(createMcpAnalytics(env, new Request(request.url, { headers: { DNT: '1' } }), ctx, options), null)
  assert.equal(createMcpAnalytics(env, new Request(request.url, { headers: { 'Sec-GPC': '1' } }), ctx, options), null)
  const send = createMcpAnalytics(env, request, ctx, options)
  send({ ...opened, key: 'private' })
  for (let i = 0; i < 10; i++) send(opened)
  await Promise.all(pending)
  assert.equal(deliveries.length, 4)
  assert.equal(deliveries[0].url, 'https://queue.simpleanalyticscdn.com/events')
  assert.deepEqual(deliveries[0].init.headers, { 'Content-Type': 'application/json' })
  assert.deepEqual(JSON.parse(deliveries[0].init.body), buildMcpAnalyticsPayload(opened))
  assert.equal(deliveries[0].init.redirect, 'error')
  const blocked = createMcpAnalytics({ ...env,
    MCP_ANALYTICS_RATE_LIMITER: { limit: async () => ({ success: false }) } }, request, ctx, options)
  blocked(opened)
  await Promise.all(pending)
  assert.equal(deliveries.length, 4)
})


test('server mutations reuse semantic taxonomy and have an independent default-off gate', async () => {
  const events = []
  const pending = []
  const request = new Request('https://mcp.mathboard.app/mcp', { headers: {
    'User-Agent': 'private host', Authorization: 'Bearer fixture-only',
  } })
  const env = { MCP_ENABLED: 'true', MCP_ANALYTICS_ENABLED: 'true',
    MCP_ANALYTICS_RATE_LIMITER: { limit: async ({ key }) => {
      assert.equal(key, 'events')
      return { success: true }
    } } }
  const ctx = { waitUntil: promise => pending.push(promise) }
  const options = { fetchEvent: async (_url, init) => {
    events.push(JSON.parse(init.body))
    return new Response(null, { status: 204 })
  } }
  assert.equal(createMcpOperationAnalytics(env, request, ctx, options), null)
  const enabled = { ...env, MCP_ANALYTICS_ENABLED: 'false', MCP_SERVER_ANALYTICS_ENABLED: 'true' }
  assert.equal(createMcpAnalytics(enabled, request, ctx, options), null)
  assert.equal(createMcpOperationAnalytics(enabled, new Request(request.url, { headers: { DNT: '1' } }), ctx, options), null)
  assert.equal(createMcpOperationAnalytics(enabled, new Request(request.url, { headers: { 'Sec-GPC': '1' } }), ctx, options), null)
  assert.equal(createMcpOperationAnalytics(enabled, new Request('https://mcp.mathboard.test/mcp'), ctx, options), null)
  const record = createMcpOperationAnalytics(enabled, request, ctx, options)
  record({ kind: 'create', objectKinds: ['formula', 'plot'], title: 'private' })
  record({ kind: 'delete', objectKinds: ['plot'] })
  record({ kind: 'formula_edit', latex: 'private' })
  record({ kind: 'plot_edit', boardId: 'private' })
  record({ kind: 'update' })
  await Promise.all(pending)
  assert.deepEqual(events.map(event => event.event), [E.OBJECT_CREATED, E.OBJECT_DELETED, E.FORMULA_EDITED, E.PLOT_EDITED])
  const common = { runtime: 'mcp', interaction_channel: 'mcp', surface: 'server', app_version: events[0].metadata.app_version }
  assert.deepEqual(events[0].metadata, { ...common, object_type: 'mixed' })
  assert.deepEqual(events[1].metadata, { ...common, selection_count: 1, object_type: 'plot',
    path_count: 0, shape_count: 0, text_count: 0, formula_count: 0, plot_count: 1, group_count: 0, unknown_count: 0 })
  assert.deepEqual(events[2].metadata, common)
  assert.deepEqual(events[3].metadata, common)
  assert.doesNotMatch(JSON.stringify(events), /private|fixture-only|boardId|latex/)
})
