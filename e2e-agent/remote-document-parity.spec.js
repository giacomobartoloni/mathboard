/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { expect, test } from '@playwright/test'

// Use the existing C3 detached browser executor as the reference renderer.
// Compare authored properties and actual bounds, not unrelated Fabric defaults.
test('pure document authoring materializes with C3 formula, text, rect and plot geometry', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => {
    const response = await request.post('/__mathboard_agent/command', { data: { method: 'observe' } })
    return response.ok() && (await response.json()).result?.stable
  }).toBe(true)
  const result = await page.evaluate(async () => {
    const { IndexedDbBoardRepository, createBoardRecord } = await import('/src/storage/local/IndexedDbBoardRepository.js')
    const { createEmptyBoardDocument } = await import('/src/board/persistence/schema.js')
    const { executeDocumentCommand } = await import('/src/board/agent/document-commands.js')
    const service = document.querySelector('#board').__vueParentComponent.proxy.getBoardDocumentCommands()
    const repository = new IndexedDbBoardRepository()
    const specs = [
      { type: 'text', text: 'Quadratic equation', fontSize: 24, left: 20, top: 10, fill: '#123456' },
      { type: 'rect', width: 80, height: 40, left: 20, top: 50, fill: '#123456', stroke: null },
      { type: 'formula', latex: 'x^2=4', left: 20, top: 100, fill: '#123456' },
      { type: 'plot', syntax: 'latex-v1', latex: 'x^2',
        mathWindow: { xMin: -3, xMax: 3, yMin: -1, yMax: 9 }, frame: { width: 320, height: 240 },
        axes: true, grid: true, left: 20, top: 200 },
    ]
    const native = await repository.create(createBoardRecord({ title: 'Reference',
      document: createEmptyBoardDocument('Reference') }))
    const run = (boardId, method, params = {}) => service.executeOnBoard({ boardId, method, params },
      { expiresAtMs: Date.now() + 10000 })
    const pure = executeDocumentCommand(createEmptyBoardDocument('Pure'), { method: 'createMany', params: { specs } })
    const pureUpdated = executeDocumentCommand(pure.document, { method: 'update',
      params: { id: pure.result[2].id, patch: { latex: 'x^2=9', left: 60 } } })
    const pureRecord = await repository.create(createBoardRecord({ title: 'Pure', document: pureUpdated.document }))
    const nativeNodes = await run(native.id, 'createMany', { specs })
    await run(native.id, 'update', { id: nativeNodes[2].id, patch: { latex: 'x^2=9', left: 60 } })
    const inspect = async id => {
      const observed = await run(id, 'observe')
      const nodes = observed.objects
      const measures = []
      for (const node of nodes) measures.push(await run(id, 'measure', { id: node.id }))
      return { nodes, measures }
    }
    return { pure: await inspect(pureRecord.id), native: await inspect(native.id), ids: pureUpdated.document.objects.map(node => node.id) }
  })
  expect(result.pure.nodes.map(node => node.id)).toEqual(result.ids)
  expect(result.pure.nodes.map(node => node.type)).toEqual(['text', 'rect', 'formula', 'plot'])
  expect(result.pure.nodes[2].latex).toBe('x^2=9')
  expect(result.pure.nodes[3].latex).toBe('x^2')
  for (let i = 0; i < result.native.nodes.length; i++) {
    for (const key of ['type', 'left', 'top', 'latex', 'text', 'fontSize', 'mathWindow', 'frame']) {
      expect(result.pure.nodes[i][key]).toEqual(result.native.nodes[i][key])
    }
    for (const key of ['left', 'top', 'width', 'height']) {
      expect(Math.abs(result.pure.measures[i][key] - result.native.measures[i][key])).toBeLessThan(0.5)
    }
  }
})
