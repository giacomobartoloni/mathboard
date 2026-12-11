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

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'
import { selectShape, clickUndo, clickRedo } from './helpers/board.js'
import { clickOnCanvas, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'

test('circle resizes on one axis and survives history, reload, and Stamp', async ({ page, context }) => {
  await gotoBoard(page)
  await selectShape(page, 'Circle')
  await dragOnCanvas(page, { x1: 320, y1: 180, x2: 420, y2: 280 })
  const before = await getBoardState(page)
  const { mathboardId: id } = before.objects[0]
  const bounds = () => page.evaluate((id) => window.__MATHBOARD_E2E__.measureObject(id), id)
  const original = await bounds()
  await clickOnCanvas(page, { x: Math.round(original.left + original.width / 2), y: Math.round(original.top) })
  expect((await getBoardState(page)).active.type).toBe('Circle')
  const right = Math.round(original.left + original.width)
  const middle = Math.round(original.top + original.height / 2)
  await dragOnCanvas(page, { x1: right, y1: middle, x2: right + 75, y2: middle })
  const stretched = await bounds()
  expect(stretched.width).toBeGreaterThan(original.width + 60)
  expect(stretched.height).toBeCloseTo(original.height)
  expect((await getBoardState(page)).history.length).toBe(before.history.length + 1)
  await clickUndo(page)
  expect((await bounds()).width).toBeCloseTo(original.width)
  await clickRedo(page)
  expect((await bounds()).width).toBeCloseTo(stretched.width)
  await page.evaluate(() => window.__MATHBOARD_E2E__.flushPersistence())
  await page.reload()
  const restored = await waitForState(page, state => state.objects.length === 1)
  expect(restored.objects[0].type).toBe('Circle')
  expect((await bounds()).width).toBeCloseTo(stretched.width)
  expect((await bounds()).height).toBeCloseTo(stretched.height)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('ControlOrMeta+Shift+L')
  const shareUrl = await page
    .getByRole('dialog', { name: 'Share board link' })
    .getByLabel('Anyone with this link opens a board with the current selection:')
    .inputValue()
  const boot = await context.newPage()
  await gotoBoard(boot, shareUrl)
  const copied = await waitForState(boot, state => state.objects.length === 1)
  expect(copied.objects[0].children.map(({ type }) => type)).toEqual(['Circle'])
  const copiedBounds = await boot.evaluate((id) => window.__MATHBOARD_E2E__.measureObject(id), copied.objects[0].mathboardId)
  expect(copiedBounds.width).toBeCloseTo(stretched.width)
  expect(copiedBounds.height).toBeCloseTo(stretched.height)
})
