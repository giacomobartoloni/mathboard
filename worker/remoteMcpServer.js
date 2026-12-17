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
import { validateViewerEvent } from '../src/analytics/mcp.js'
import { BOARD_CONTROLLER_ERROR_CODES as C } from '../src/board/BoardControllerError.js'
import { PLOT_COLORS } from '../src/plots/plotSpec.js'
import { isValidTextFontFamily } from '../src/board/text/document.js'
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
const paint = z.union([z.string().max(128), z.null()])
const inkMode = z.enum(['auto', 'fixed'])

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

const textStyleAttrs = z.object({
  fontFamily: z.string().max(128).refine(isValidTextFontFamily).optional(),
  fontSize: z.number().finite().gt(0).max(100_000).optional(),
}).strict().refine(attrs => Object.keys(attrs).length > 0)
const textMark = z.discriminatedUnion('type', [
  z.object({ type: z.literal('bold') }).strict(),
  z.object({ type: z.literal('italic') }).strict(),
  z.object({ type: z.literal('underline') }).strict(),
  z.object({ type: z.literal('textStyle'), attrs: textStyleAttrs }).strict(),
])
const textMarks = z.array(textMark).max(8)
const inlineTextNode = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string().max(100_000), marks: textMarks.optional() }).strict(),
  z.object({ type: z.literal('hardBreak') }).strict(),
  z.object({ type: z.literal('inlineMath'), latex: z.string().min(1).max(10_000) }).strict(),
  z.object({ type: z.literal('literalDollar'), marks: textMarks.optional() }).strict(),
])
const textParagraph = z.object({ type: z.literal('paragraph'), content: z.array(inlineTextNode).max(4_000) }).strict()
const textHeading = z.object({
  type: z.literal('heading'),
  attrs: z.object({ level: z.union([z.literal(1), z.literal(2)]) }).strict(),
  content: z.array(inlineTextNode).max(4_000),
}).strict()
const textBlockMath = z.object({ type: z.literal('blockMath'), latex: z.string().min(1).max(10_000) }).strict()
const textListItem = z.object({
  type: z.literal('listItem'),
  content: z.array(z.discriminatedUnion('type', [textParagraph, textHeading, textBlockMath])).min(1).max(1000),
}).strict()
const textBlock = z.discriminatedUnion('type', [
  textParagraph,
  textHeading,
  textBlockMath,
  z.object({ type: z.literal('bulletList'), content: z.array(textListItem).min(1).max(1000) }).strict(),
  z.object({ type: z.literal('orderedList'), content: z.array(textListItem).min(1).max(1000) }).strict(),
])
const textDocument = z.object({
  version: z.literal(1),
  document: z.object({ type: z.literal('doc'), content: z.array(textBlock).max(4_000) }).strict(),
}).strict()
const textSpec = z.object({
  type: z.literal('text'), ...createPosition,
  text: z.string().max(5000).optional(),
  textDocument: textDocument.optional(),
  fontSize: z.number().finite().gt(0).max(100000).optional(),
  fontFamily: z.string().max(128).optional(),
  width: z.number().finite().gt(0).max(100000).optional(),
  fill: paint.optional(), mathboardInkMode: inkMode.optional(),
}).strict().refine(spec => spec.text !== undefined || spec.textDocument !== undefined)

const formulaSpec = z.object({
  type: z.literal('formula'), ...createPosition,
  latex: z.string().min(1).max(2048),
  fill: paint.optional(), stroke: paint.optional(), mathboardInkMode: inkMode.optional(),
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
  textDocument: textDocument.optional(),
  fontSize: z.number().finite().gt(0).max(100000).optional(),
  fontFamily: z.string().max(128).optional(),
  latex: z.string().min(1).max(2048).optional(),
  fill: paint.optional(), stroke: paint.optional(),
  strokeWidth: z.number().finite().min(0).max(100000).optional(),
  mathboardInkMode: inkMode.optional(),
  syntax: z.literal('latex-v1').optional(),
  mathWindow: plotWindow.optional(),
  frame: plotSpec.shape.frame.optional(),
  axes: z.boolean().optional(), grid: z.boolean().optional(),
  axisNumbers: z.boolean().optional(), border: z.boolean().optional(),
  transparentBackground: z.boolean().optional(), color: z.enum(PLOT_COLORS).optional(),
}).strict()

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
  const server = new McpServer({ name: 'MathBoard Remote MCP', version: '1.15.0' })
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
    richTextFormat: {
      version: 1,
      styleMark: { type: 'textStyle', attrs: { fontFamily: 'serif', fontSize: 48 } },
      example: {
        type: 'text',
        fontFamily: 'Arial',
        fontSize: 32,
        textDocument: { version: 1, document: { type: 'doc', content: [{ type: 'paragraph', content: [
          { type: 'text', text: 'Default ' },
          { type: 'text', text: 'styled', marks: [{ type: 'textStyle', attrs: { fontFamily: 'serif', fontSize: 48 } }] },
        ] }] } },
      },
      note: 'Text style marks apply fontFamily and fontSize to individual text runs. textDocument is the saved source. The plain text field is a compatibility projection.',
    },
    commands: ['create working board', 'create many', 'update', 'delete', 'observe', 'show board', 'publish share'],
    mutationRule: 'Every mutation requires the working-board capability and the expected committed version.',
    viewerRule: 'The embedded viewer is read-only. Refresh before publishing a changed working board.',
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
    description: 'Atomically append a bounded batch of semantic text, formula, rectangle and plot objects to the specified working-board version.',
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
    description: 'Replace supported semantic fields on a top-level object using an expected committed version. Previous field values are not recoverable through remote Undo.',
    inputSchema: updateInput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    _meta: modelTool(),
  }, runTool(async ({ ref, expectedVersion: version, objectId, patch }) => {
    const outcome = await mutateWorkingBoard(env.BOARD_SHARES, ref, version,
      { method: 'update', params: { id: objectId, patch } }, recordCommittedOperation)
    return modelSuccess({ object: outcome.result, version: outcome.version, changed: outcome.changed },
      `Updated semantic object ${objectId} at committed version ${outcome.version}.`)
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
    description: 'Read the current semantic objects and committed version. This reports no fabricated viewport or rendering state.',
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
    description: 'Open the read-only MathBoard Apps viewer at the current committed version.',
    inputSchema: readInput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: {
      ...modelTool(),
      ui: { ...modelTool().ui, resourceUri },
    },
  }, runTool(async ({ ref }) => {
    const board = await readWorkingBoard(env.BOARD_SHARES, ref)
    return toolSuccess({ document: board.document, version: board.version },
      `Displaying committed version ${board.version} in the read-only MathBoard viewer.`,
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
