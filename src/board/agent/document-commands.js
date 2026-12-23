/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { createMathBoardObjectId } from '../ids.js'
import { BoardControllerError, BOARD_CONTROLLER_ERROR_CODES as C } from '../BoardControllerError.js'
import { validateCreateSpec, validateObjectPatch } from '../objects/validateCreateSpec.js'
import { normalizeCreateOrigins } from '../objects/normalizeCreateOrigins.js'
import { normalizeExplicitPaint, normalizeUpdatePaint } from '../objects/normalizeExplicitPaint.js'
import { hasPaint } from '../objects/shapeInk.js'
import { assertPublicPlotCreates } from './plotPublicContract.js'
import { PLOT_KEYS, plotSemanticProps } from '../../plots/plotSpec.js'
import { boardDocumentVersionForObjects, validateBoardDocument } from '../persistence/schema.js'

const TYPES = new Set(['rect', 'text', 'formula', 'plot'])
const METHODS = new Set(['observe', 'create', 'createMany', 'update', 'updateMany', 'delete'])
const MAX_BATCH = 100
const MAX_COMMAND_BYTES = 64 * 1024

function fail(code) {
  throw new BoardControllerError(code, code)
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function sameJsonValue(left, right) {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => sameJsonValue(value, right[index]))
  }
  if (!record(left) || !record(right)) return false
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  return leftKeys.length === rightKeys.length
    && leftKeys.every(key => Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]))
}

function onlyKeys(value, keys) {
  if (!record(value) || Object.keys(value).some(key => !keys.includes(key))) fail('invalid_command')
}

// Remote paint is deliberately portable across the viewer's rendering engines.
function validateInk(kind, value) {
  for (const key of ['fill', 'stroke']) {
    if (!Object.hasOwn(value, key)) continue
    const paint = value[key]
    if (typeof paint === 'string' && /^#[\da-f]{6}$/i.test(paint)) continue
    if (kind === 'rect' && (paint === null || paint === 'transparent')) continue
    fail('invalid_ink')
  }
}

function findNested(nodes, id) {
  return nodes.some(node => node.id === id || (node.type === 'group' && findNested(node.objects, id)))
}

function targetIndex(objects, id) {
  if (typeof id !== 'string' || !id.trim()) fail('invalid_command')
  const index = objects.findIndex(node => node.id === id)
  if (index >= 0) return index
  if (findNested(objects, id)) fail(C.NESTED_OBJECT_UNSUPPORTED)
  fail(C.OBJECT_NOT_FOUND)
}

// Only properties whose semantics do not require measurement or Fabric normalization.
// Deliberately narrow until parity tests prove more transforms.
const POSITION = ['left', 'top', 'opacity']
const CREATE_COMMON = ['type', 'id', ...POSITION, 'originX', 'originY']
const TYPE_FIELDS = {
  rect: ['width', 'height', 'rx', 'ry', 'fill', 'stroke', 'strokeWidth', 'mathboardInkMode'],
  text: ['text', 'fontSize', 'fontFamily', 'width', 'fill', 'mathboardInkMode'],
  formula: ['latex', 'fill', 'stroke', 'mathboardInkMode'],
  plot: PLOT_KEYS,
}

function validateBounds(node) {
  for (const key of ['left', 'top', 'width', 'height', 'rx', 'ry', 'fontSize', 'strokeWidth']) {
    if (key in node && (!Number.isFinite(node[key]) || Math.abs(node[key]) > 100000)) fail(C.INVALID_SPEC)
  }
  for (const key of ['width', 'height', 'fontSize']) {
    if (key in node && node[key] <= 0) fail(C.INVALID_SPEC)
  }
  for (const key of ['rx', 'ry', 'strokeWidth']) {
    if (key in node && node[key] < 0) fail(C.INVALID_SPEC)
  }
  if ('opacity' in node && (node.opacity < 0 || node.opacity > 1)) fail(C.INVALID_SPEC)
}

// Store a light-board source color. The viewer applies the current theme.
function resetAutoInk(node) {
  if (node.type === 'rect' && hasPaint(node.stroke)) node.stroke = '#000000'
  if (node.type === 'text' || node.type === 'formula') node.fill = '#000000'
}

// Use explicit semantic paint. No claim is made about renderer-derived dimensions.
function createNode(spec) {
  if (!record(spec) || !TYPES.has(spec.type)) fail('unsupported_object_type')
  onlyKeys(spec, [...CREATE_COMMON, ...TYPE_FIELDS[spec.type]])
  validateInk(spec.type, spec)
  assertPublicPlotCreates('create', { spec })
  validateCreateSpec(spec)
  validateBounds(spec)
  if (('originX' in spec && spec.originX !== 'left') || ('originY' in spec && spec.originY !== 'top')) fail(C.INVALID_SPEC)
  const node = normalizeExplicitPaint(normalizeCreateOrigins(structuredClone(spec)))
  node.id = createMathBoardObjectId()
  node.left = node.left ?? 0
  node.top = node.top ?? 0
  if (node.type === 'plot') Object.assign(node, plotSemanticProps(node))
  // Retain a deterministic light-board source paint; standalone AUTO ink is recolored on load.
  if (node.type !== 'plot') {
    node.mathboardInkMode = node.mathboardInkMode ?? 'auto'
    if (node.type === 'rect') {
      node.fill = node.fill === undefined ? '#000000' : node.fill
      node.stroke = node.stroke === undefined ? (node.mathboardInkMode === 'auto' ? '#000000' : null) : node.stroke
    } else {
      node.fill = node.fill === undefined ? (node.stroke ?? '#000000') : node.fill
      if (node.type === 'formula') delete node.stroke
    }
    if (node.mathboardInkMode === 'auto') resetAutoInk(node)
  }
  return node
}

function updateNode(node, patch) {
  if (!TYPES.has(node.type)) fail('unsupported_object_type')
  const allowed = [...POSITION, ...TYPE_FIELDS[node.type].filter(key =>
    !['width', 'height', 'rx', 'ry'].includes(key))]
  onlyKeys(patch, allowed)
  validateInk(node.type, patch)
  validateObjectPatch(patch, node.type === 'rect' ? 'shape' : node.type)
  validateBounds(patch)
  const normalized = normalizeUpdatePaint(structuredClone(patch), node.type)
  const merged = { ...node, ...normalized }
  if (merged.type === 'plot') {
    validateCreateSpec(merged)
    Object.assign(merged, plotSemanticProps(merged))
  }
  if (normalized.mathboardInkMode === 'auto') resetAutoInk(merged)
  return merged
}

function editEffect(current, patch) {
  if (current.type === 'plot') return { kind: 'plot_edit' }
  if (current.type === 'formula' && ['latex', 'fill', 'stroke', 'mathboardInkMode']
    .some(field => Object.hasOwn(patch, field))) return { kind: 'formula_edit' }
}

/** Request-scoped document operations. No canvas, I/O, history or viewport. */
export function executeDocumentCommand(source, command) {
  const document = structuredClone(validateBoardDocument(source))
  onlyKeys(command, ['method', 'params'])
  if (!METHODS.has(command.method)) fail('unsupported_board_method')
  if (new TextEncoder().encode(JSON.stringify(command)).length > MAX_COMMAND_BYTES) fail('invalid_command')
  const params = command.params ?? {}
  if (command.method === 'observe') {
    onlyKeys(params, [])
    return { document, result: structuredClone(document.objects), changed: false }
  }
  let result
  const effects = []
  let changed = true
  if (command.method === 'create' || command.method === 'createMany') {
    onlyKeys(params, command.method === 'create' ? ['spec'] : ['specs'])
    const specs = command.method === 'create' ? [params.spec] : params.specs
    if (!Array.isArray(specs) || !specs.length || specs.length > MAX_BATCH) fail(C.INVALID_SPEC)
    const nodes = specs.map(createNode)
    document.objects.push(...nodes)
    effects.push({ kind: 'create', objectKinds: nodes.map(node => node.type === 'rect' ? 'shape' : node.type) })
    result = command.method === 'create' ? nodes[0] : nodes
  } else if (command.method === 'delete') {
    onlyKeys(params, ['id'])
    const index = targetIndex(document.objects, params.id)
    result = document.objects.splice(index, 1)[0]
    effects.push({ kind: 'delete', objectKinds: [result.type === 'rect' ? 'shape' : result.type] })
  } else {
    const single = command.method === 'update'
    if (!single) onlyKeys(params, ['updates'])
    const updates = single ? [params] : params.updates
    if (!Array.isArray(updates) || !updates.length || updates.length > MAX_BATCH) fail(C.INVALID_PATCH)
    const seen = new Set()
    changed = false
    // Work on the request-local clone. A failed edit discards the entire document.
    const nodes = []
    for (const update of updates) {
      onlyKeys(update, ['id', 'patch'])
      if (seen.has(update.id)) fail('invalid_command')
      seen.add(update.id)
      const index = targetIndex(document.objects, update.id)
      const current = document.objects[index]
      const next = updateNode(current, update.patch)
      if (!sameJsonValue(current, next)) {
        changed = true
        document.objects[index] = next
        const effect = editEffect(current, update.patch)
        if (effect) effects.push(effect)
      }
      nodes.push(next)
    }
    result = single ? nodes[0] : nodes
  }
  if (changed) document.version = boardDocumentVersionForObjects(document.objects)
  validateBoardDocument(document)
  return { document, result: structuredClone(result), changed, effects }
}
