/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { McpServer } from '@modelcontextprotocol/server'
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server'
import { z } from 'zod'
import packageInfo from '../package.json' with { type: 'json' }
import { validateViewerEvent } from '../src/analytics/mcp.js'
import { BOARD_CONTROLLER_ERROR_CODES as C } from '../src/board/BoardControllerError.js'
import { PLOT_COLORS } from '../src/plots/plotSpec.js'
import {
  createWorkingBoard,
  mutateWorkingBoard,
  checkWorkingBoardPublication,
  publishWorkingBoard,
  readWorkingBoard,
} from './workingBoards.js'

export const MCP_UI_RESOURCE_URI = 'ui://mathboard/board.html'
export const MAX_MCP_REQUEST_BYTES = 128 * 1024
export const MAX_MCP_RESPONSE_BYTES = 512 * 1024

const id = z.string().regex(/^[A-Za-z0-9_-]{22}$/)
const key = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const boardRef = z.object({ id, key }).strict()
const expectedVersion = z.string().min(1).max(128)
const position = {
  left: z.number().finite().min(-100000).max(100000).optional(),
  top: z.number().finite().min(-100000).max(100000).optional(),
  opacity: z.number().min(0).max(1).optional(),
}
const createPosition = {
  ...position,
  originX: z.literal('left').optional(),
  originY: z.literal('top').optional(),
}
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const paint = z.union([color, z.enum(['none', 'transparent']), z.null()])
  .describe('Use #RRGGBB for fixed ink. Only rectangles accept none, transparent or null. Omit for AUTO ink.')
const inkMode = z.enum(['auto', 'fixed'])
  .describe('Use auto to restore theme ink even when the stored source fill is black. Fixed preserves an explicit color.')

const rectSpec = z.object({
  type: z.literal('rect'), ...createPosition,
  width: z.number().finite().gt(0).max(100000),
  height: z.number().finite().gt(0).max(100000),
  rx: z.number().finite().min(0).max(100000).optional(),
  ry: z.number().finite().min(0).max(100000).optional(),
  fill: paint.optional(), stroke: paint.optional(),
  strokeWidth: z.number().finite().min(0).max(100000).optional(),
  mathboardInkMode: inkMode.optional(),
}).strict()

const textSpec = z.object({
  type: z.literal('text'), ...createPosition,
  text: z.string().max(5000),
  fontSize: z.number().finite().gt(0).max(100000).optional(),
  fontFamily: z.string().max(128).optional(),
  width: z.number().finite().gt(0).max(100000).optional(),
  fill: color.optional().describe('Omit for AUTO ink, or use #RRGGBB for fixed ink.'),
  mathboardInkMode: inkMode.optional(),
}).strict()

const formulaSpec = z.object({
  type: z.literal('formula'), ...createPosition,
  latex: z.string().min(1).max(2048),
  fill: color.optional(), stroke: color.optional().describe('Formula stroke is a fill alias.'),
  mathboardInkMode: inkMode.optional(),
}).strict()

const plotWindow = z.object({
  xMin: z.number().finite().min(-1e12).max(1e12),
  xMax: z.number().finite().min(-1e12).max(1e12),
  yMin: z.number().finite().min(-1e12).max(1e12),
  yMax: z.number().finite().min(-1e12).max(1e12),
}).strict()
const plotSpec = z.object({
  type: z.literal('plot'), ...createPosition,
  syntax: z.literal('latex-v1'),
  latex: z.string().min(1).max(2048),
  mathWindow: plotWindow,
  frame: z.object({
    width: z.number().finite().min(80).max(2048),
    height: z.number().finite().min(80).max(2048),
  }).strict(),
  axes: z.boolean(), grid: z.boolean(),
  axisNumbers: z.boolean().optional(), border: z.boolean().optional(),
  transparentBackground: z.boolean().optional(), color: z.enum(PLOT_COLORS).optional(),
}).strict()

const createSpec = z.discriminatedUnion('type', [rectSpec, textSpec, formulaSpec, plotSpec])
const boardPatch = z.object({
  ...position,
  text: z.string().max(5000).optional(),
  fontSize: z.number().finite().gt(0).max(100000).optional(),
  fontFamily: z.string().max(128).optional(),
  latex: z.string().min(1).max(2048).optional(),
  fill: paint.optional(), stroke: paint.optional(),
  strokeWidth: z.number().finite().min(0).max(100000).optional(),
  mathboardInkMode: inkMode.optional().describe('Use auto to restore theme-aware text or formula ink.'),
  syntax: z.literal('latex-v1').optional(),
  mathWindow: plotWindow.optional(),
  frame: plotSpec.shape.frame.optional(),
  axes: z.boolean().optional(), grid: z.boolean().optional(),
  axisNumbers: z.boolean().optional(), border: z.boolean().optional(),
  transparentBackground: z.boolean().optional(), color: z.enum(PLOT_COLORS).optional(),
}).strict().describe('Use fields for the observed type. Text accepts text, fontSize, fontFamily and fill. Formula accepts latex, fill and stroke. Rectangle accepts fill, stroke and strokeWidth. Plot uses syntax, latex, mathWindow, frame, axes, grid, axisNumbers, border, transparentBackground and color. All support left, top and opacity.')

const createBoardInput = z.object({ title: z.string().max(200).optional() }).strict()
const boardMutationBase = { ref: boardRef, expectedVersion }
const createManyInput = z.object({
  ...boardMutationBase,
  specs: z.array(createSpec).min(1).max(100),
}).strict()
const updateInput = z.object({
  ...boardMutationBase,
  objectId: z.string().min(1).max(128),
  patch: boardPatch,
}).strict()
const updateManyInput = z.object({
  ...boardMutationBase,
  updates: z.array(z.object({
    objectId: z.string().min(1).max(128),
    patch: boardPatch,
  }).strict()).min(1).max(100).describe('Distinct top-level IDs and type-appropriate patches, committed atomically.'),
}).strict()
const deleteInput = z.object({
  ...boardMutationBase,
  objectId: z.string().min(1).max(128),
}).strict()
const readInput = z.object({ ref: boardRef }).strict()
const publishInput = z.object({ ...boardMutationBase }).strict()
const checkPublicationInput = z.object({
  sourceBoardId: id,
  expectedVersion,
  publication: z.object({ id, key }).strict(),
}).strict()

const TOOL_ERROR_MESSAGES = {
  invalid_board_ref: ['invalid_capability', 'The working board capability is invalid.'],
  board_not_found: ['board_not_found', 'The working board does not exist.'],
  board_expired: ['board_expired', 'The working board has expired.'],
  board_conflict: ['stale_version', 'The board changed. Read the latest version before retrying.'],
  invalid_board_payload: ['invalid_payload', 'The stored board payload is invalid.'],
  invalid_board_key_or_payload: ['invalid_capability', 'The working board capability is invalid.'],
  invalid_command: ['invalid_arguments', 'The document command is invalid.'],
  unsupported_board_method: ['unsupported_command', 'This document command is not supported.'],
  unsupported_object_type: ['unsupported_object_type', 'This object type is not supported remotely.'],
  [C.NESTED_OBJECT_UNSUPPORTED]: ['unsupported_object_operation', 'Nested objects cannot be changed remotely.'],
  [C.INVALID_SPEC]: ['invalid_arguments', 'The semantic object specification is invalid.'],
  [C.INVALID_PATCH]: ['invalid_arguments', 'The semantic object patch is invalid.'],
  invalid_ink: ['invalid_arguments', 'Use #RRGGBB for fixed ink, or {"mathboardInkMode":"auto"} to restore theme ink. Only rectangles accept unpainted surfaces.'],
  [C.OBJECT_NOT_FOUND]: ['object_not_found', 'The semantic object no longer exists.'],
  invalid_title: ['invalid_arguments', 'The board title is invalid.'],
  storage_unavailable: ['storage_failure', 'Board storage is temporarily unavailable.'],
  execution_unknown: ['unknown_execution_outcome', 'The write outcome is unknown. Read the board before retrying.'],
  board_too_large: ['board_too_large', 'This update would exceed the MCP read limit and was not committed. Remove objects before retrying.'],
  invalid_publication_reference: ['invalid_capability', 'The publication recovery reference is invalid.'],
}

function toolSuccess(value, message, oversizedError = {}, includeTextData = false) {
  const encoded = JSON.stringify(value)
  if (new TextEncoder().encode(encoded).byteLength > MAX_MCP_RESPONSE_BYTES) {
    return toolError('response_too_large',
      'The board response exceeds the MCP response limit. Reduce the board before opening it.', false, oversizedError)
  }
  const content = [{ type: 'text', text: message }]
  // MCP structured-content compatibility for model-facing semantic results.
  // Keep viewer documents, app-only share links and recovery data out of this fallback.
  if (includeTextData) content.push({ type: 'text', text: encoded })
  return { content, structuredContent: value }
}

function modelSuccess(value, message, oversizedError = {}) {
  return toolSuccess(value, message, oversizedError, true)
}

function toolError(code, message, retryable = false, details = {}) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    structuredContent: { error: { code, message, retryable, ...details } },
  }
}

function runTool(handler) {
  return async args => {
    try { return await handler(args) }
    catch (error) {
      const [code, message] = TOOL_ERROR_MESSAGES[error?.code]
        || ['request_failed', 'The request could not be completed.']
      const result = toolError(code, message, code === 'storage_failure')
      if (error?.recovery) result.structuredContent.error.recovery = error.recovery
      if (typeof error?.version === 'string') result.structuredContent.error.committedVersion = error.version
      return result
    }
  }
}

async function loadViewerHtml(env, origin, viewerOrigin, analyticsEnabled) {
  const response = await env.ASSETS.fetch(new Request(`${origin}/mcp/viewer.html`))
  if (!response.ok) throw Object.assign(new Error('viewer_unavailable'), { code: 'storage_unavailable' })
  const html = await response.text()
  // Only rewrite generated HTML asset attributes; never depend on the sandbox's base-uri CSP.
  const absoluteHtml = html.replace(/(\b(?:src|href)=["'])(?:\.\.\/|\/)assets\//g, '$1' + viewerOrigin + '/assets/')
  return analyticsEnabled
    ? absoluteHtml.replace(/<head([^>]*)>/i, '<head$1><meta name="mathboard-mcp-analytics" content="enabled">')
    : absoluteHtml
}

/** Create the official SDK server used by each stateless Worker request. */
export function createRemoteMcpServer(env, requestUrl, {
  recordViewerEvent, recordCommittedOperation, anonymous = false, reserveAllocation,
} = {}) {
  // No account authentication does not remove capability authorization.
  const toolMeta = visibility => ({
    ui: { visibility: [visibility] },
    ...(anonymous ? { securitySchemes: [{ type: 'noauth' }] } : {}),
  })
  const appOnly = () => toolMeta('app')
  const modelTool = () => toolMeta('model')

  async function allocationError() {
    if (!anonymous) return null
    try {
      if (await reserveAllocation?.()) return null
      return toolError('rate_limited', 'New board or share allocation is temporarily limited. Try again later.', true)
    } catch {
      return toolError('storage_failure', 'Board allocation is temporarily unavailable.', true)
    }
  }
  const server = new McpServer({ name: 'MathBoard Remote MCP', version: packageInfo.version })
  const origin = new URL(requestUrl).origin
  const viewerOrigin = env.MCP_VIEWER_ORIGIN ? new URL(env.MCP_VIEWER_ORIGIN).origin : origin
  const appOrigin = env.MATHBOARD_APP_ORIGIN ? new URL(env.MATHBOARD_APP_ORIGIN).origin : origin

  // A deployment-specific URI avoids reusing cached HTML with obsolete asset hashes.
  // Local MCP retains its stable resource URI; missing metadata is harmless.
  const deploymentId = env.MCP_VERSION_METADATA?.id
  const resourceUri = typeof deploymentId === 'string' && /^[a-f0-9-]{36}$/i.test(deploymentId)
    ? `ui://mathboard/board-${deploymentId}.html`
    : MCP_UI_RESOURCE_URI
  registerAppResource(server, 'MathBoard board viewer', resourceUri, {
    description: 'Read-only semantic board viewer.',
    _meta: { ui: { csp: { resourceDomains: [viewerOrigin] } } },
  }, async uri => ({
    contents: [{
      uri: uri.href,
      mimeType: RESOURCE_MIME_TYPE,
      text: await loadViewerHtml(env, origin, viewerOrigin, Boolean(recordViewerEvent)),
      _meta: { ui: { csp: { resourceDomains: [viewerOrigin] } } },
    }],
  }))

  if (recordViewerEvent) {
    registerAppTool(server, 'mathboard_record_viewer_event', {
      title: 'Record a MathBoard usage event',
      description: 'Send a categorical product usage event to MathBoard analytics. No board data or user identifiers.',
      inputSchema: z.object({
        event: z.enum(['mcp_viewer_opened', 'mcp_viewer_render_failed', 'mcp_viewer_refreshed',
          'mcp_viewer_action', 'mcp_open_editor_requested', 'mcp_open_editor_result']),
        host: z.enum(['chatgpt', 'claude', 'other', 'unknown']),
        phase: z.enum(['initial', 'refresh']).optional(),
        outcome: z.enum(['success', 'failure', 'accepted', 'failed']).optional(),
        action: z.enum(['fit', 'theme', 'fullscreen']).optional(),
      }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      _meta: appOnly(),
    }, async input => {
      const event = validateViewerEvent(input)
      if (!event) return toolError('invalid_arguments', 'Invalid usage event.')
      try { recordViewerEvent(event) } catch { /* Best effort only. */ }
      return toolSuccess({ accepted: true }, 'Usage event accepted for best-effort delivery.')
    })
  }

  registerAppTool(server, 'mathboard_help', {
    title: 'MathBoard help',
    description: 'Explain the supported semantic board commands and encrypted working-board workflow.',
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: modelTool(),
  }, async () => modelSuccess({
    supportedTypes: ['text', 'formula', 'rect', 'plot'],
    commands: ['mathboard_boards_create', 'mathboard_create_many', 'mathboard_update', 'mathboard_update_many',
      'mathboard_delete', 'mathboard_observe', 'mathboard_show_board'],
    mutationRule: 'Every mutation requires the working-board capability and the expected committed version.',
    authoringRule: 'Use create_many for a lesson. Give long headings their own row and leave room for fractions and plot frames. Coordinates start at the top left. Show the board after writing and compare the rendered version with the committed version before using bounds.',
    inkRule: 'Omit paint for theme-aware text and formulas. Restore it with {"mathboardInkMode":"auto"}. Fixed ink uses #RRGGBB. Only rectangles accept null, none or transparent paint. Plots use their color enum.',
    updateRule: 'Use mathboard_update_many with 1–100 distinct top-level {objectId,patch} entries for one atomic edit. All patches must be valid. The command limit is 64 KiB. There is no remote Undo.',
    recoveryRule: 'On stale_version or an uncertain write, observe before retrying. Reconcile IDs and use the latest version.',
    viewerRule: 'The embedded viewer is read-only. After show_board, supporting hosts may provide mathboard_layout in a later turn. Check version and truncated before using measured object bounds. Never claim a visual check from observe alone. Geometry alone cannot verify contrast or mathematical accuracy.',
    publicationRule: 'The viewer can publish an independent immutable share when the user requests Open in MathBoard.',
  }, 'MathBoard supports bounded semantic text, formula, rectangle and plot authoring.'))

  registerAppTool(server, 'mathboard_boards_create', {
    title: 'Create a MathBoard working board',
    description: 'Create an encrypted remote working board. Store the returned capability securely; it is required for later access.',
    inputSchema: createBoardInput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: modelTool(),
  }, runTool(async ({ title }) => {
    const denied = await allocationError()
    if (denied) return denied
    const created = await createWorkingBoard(env.BOARD_SHARES, title)
    return modelSuccess(created, 'Encrypted working board created. Use the returned capability only for authorized follow-up calls; do not repeat it in user-facing prose.')
  }))

  registerAppTool(server, 'mathboard_create_many', {
    title: 'Create semantic board objects',
    description: 'Append 1–100 text, formula, rectangle or plot objects atomically. Omit fill and stroke for theme-aware text and formulas. Leave space for long headings and fractions.',
    inputSchema: createManyInput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: modelTool(),
  }, runTool(async ({ ref, expectedVersion: version, specs }) => {
    const outcome = await mutateWorkingBoard(env.BOARD_SHARES, ref, version,
      { method: 'createMany', params: { specs } }, recordCommittedOperation)
    return modelSuccess({ objects: outcome.result, version: outcome.version, changed: outcome.changed },
      `Created ${outcome.result.length} semantic objects at committed version ${outcome.version}.`)
  }))

  registerAppTool(server, 'mathboard_update', {
    title: 'Update a semantic board object',
    description: 'Update one top-level object. Restore theme ink with {"mathboardInkMode":"auto"}. Use mathboard_update_many for related edits. No remote Undo is available.',
    inputSchema: updateInput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    _meta: modelTool(),
  }, runTool(async ({ ref, expectedVersion: version, objectId, patch }) => {
    const outcome = await mutateWorkingBoard(env.BOARD_SHARES, ref, version,
      { method: 'update', params: { id: objectId, patch } }, recordCommittedOperation)
    return modelSuccess({ object: outcome.result, version: outcome.version, changed: outcome.changed },
      `Updated semantic object ${objectId} at committed version ${outcome.version}.`)
  }))

  registerAppTool(server, 'mathboard_update_many', {
    title: 'Update semantic board objects together',
    description: 'Atomically update 1–100 distinct top-level objects at an expected committed version. Use type-appropriate patches. Restore theme ink with {"mathboardInkMode":"auto"}. No remote Undo is available.',
    inputSchema: updateManyInput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    _meta: modelTool(),
  }, runTool(async ({ ref, expectedVersion: version, updates }) => {
    const outcome = await mutateWorkingBoard(env.BOARD_SHARES, ref, version,
      { method: 'updateMany', params: { updates: updates.map(({ objectId: id, patch }) => ({ id, patch })) } },
      recordCommittedOperation)
    return modelSuccess({ objects: outcome.result, version: outcome.version, changed: outcome.changed },
      `Updated ${outcome.result.length} semantic objects at committed version ${outcome.version}.`)
  }))

  registerAppTool(server, 'mathboard_delete', {
    title: 'Delete a semantic board object',
    description: 'Delete one top-level object from the specified working-board version.',
    inputSchema: deleteInput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    _meta: modelTool(),
  }, runTool(async ({ ref, expectedVersion: version, objectId }) => {
    const outcome = await mutateWorkingBoard(env.BOARD_SHARES, ref, version,
      { method: 'delete', params: { id: objectId } }, recordCommittedOperation)
    return modelSuccess({ deletedId: outcome.result.id, version: outcome.version, changed: outcome.changed },
      `Deleted semantic object ${objectId} at committed version ${outcome.version}.`)
  }))

  registerAppTool(server, 'mathboard_observe', {
    title: 'Observe semantic board content',
    description: 'Read the current semantic objects and committed version. For measured bounds, show the board in a host that supports viewer model context.',
    inputSchema: readInput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: modelTool(),
  }, runTool(async ({ ref }) => {
    const board = await readWorkingBoard(env.BOARD_SHARES, ref)
    return modelSuccess({ objects: board.document.objects, version: board.version },
      `Read ${board.document.objects.length} semantic objects at committed version ${board.version}.`,
      { committedVersion: board.version })
  }))

  registerAppTool(server, 'mathboard_show_board', {
    title: 'Show MathBoard board',
    description: 'Open the read-only viewer. After rendering, supporting hosts can receive mathboard_layout with the version and measured object bounds in board units.',
    inputSchema: readInput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: {
      ...modelTool(),
      ui: { ...modelTool().ui, resourceUri },
    },
  }, runTool(async ({ ref }) => {
    const board = await readWorkingBoard(env.BOARD_SHARES, ref)
    return toolSuccess({ document: board.document, version: board.version },
      `Sent committed version ${board.version} to the viewer. Check for matching layout context before assessing overlaps.`,
      { committedVersion: board.version })
  }))

  registerAppTool(server, 'mathboard_get_document', {
    title: 'Refresh MathBoard board',
    description: 'Read the latest committed semantic document for the viewer.',
    inputSchema: readInput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: appOnly(),
  }, runTool(async ({ ref }) => {
    const board = await readWorkingBoard(env.BOARD_SHARES, ref)
    return toolSuccess({ document: board.document, version: board.version },
      `Loaded committed version ${board.version}.`,
      { committedVersion: board.version })
  }))

  registerAppTool(server, 'mathboard_publish_share', {
    title: 'Open an editable MathBoard copy',
    description: 'Publish an independent encrypted snapshot of exactly the displayed committed version when the user requests Open in MathBoard. Anyone with the full link can import a copy; self-service revocation is unavailable.',
    inputSchema: publishInput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    _meta: appOnly(),
  }, runTool(async ({ ref, expectedVersion: version }) => {
    const denied = await allocationError()
    if (denied) return denied
    const share = await publishWorkingBoard(env.BOARD_SHARES, ref, version)
    const shareUrl = new URL('/', appOrigin)
    shareUrl.hash = `b=${share.id},${share.key}`
    return toolSuccess({ shareUrl: shareUrl.href, expiresAt: share.expiresAt },
      'Created an independent immutable share. Open it in MathBoard to import an editable local copy.')
  }))

  registerAppTool(server, 'mathboard_check_publication', {
    title: 'Check publication status',
    description: 'Read back an uncertain immutable-share write before allowing it to be retried.',
    inputSchema: checkPublicationInput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: appOnly(),
  }, runTool(async ({ sourceBoardId, expectedVersion: version, publication }) => {
    const result = await checkWorkingBoardPublication(env.BOARD_SHARES, sourceBoardId, version, publication)
    if (!result.published) return toolSuccess(result, 'R2 confirms that this publication attempt did not produce an available share.')
    const shareUrl = new URL('/', appOrigin)
    shareUrl.hash = `b=${result.id},${publication.key}`
    return toolSuccess({ ...result, shareUrl: shareUrl.href },
      'R2 confirms that the immutable share was published. Open it in MathBoard to import an editable copy.')
  }))

  return server
}
