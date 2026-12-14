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
import { canvasBox, clickOnCanvas, dragOnCanvas, getBoardState, waitForState } from './helpers/canvas.js'

function measureStrokePixels(page, x, y) {
  return page.locator('canvas.lower-canvas').evaluate((canvas, { x, y }) => {
    const { width, height } = canvas.getBoundingClientRect()
    const { data } = canvas.getContext('2d').getImageData(
      Math.round(x * canvas.width / width),
      Math.round((y - 10) * canvas.height / height),
      1,
      Math.round(20 * canvas.height / height),
    )
    let count = 0
    for (let i = 0; i < data.length; i += 4) {
      const brightness = Math.max(data[i], data[i + 1], data[i + 2])
      count += Math.max(0, 200 - brightness) / 200 * (data[i + 3] / 255)
    }
    return count
  }, { x, y })
}

test('circle resizes on one axis and survives history, reload, and Stamp', async ({ page, context }) => {
  await gotoBoard(page)
  await selectShape(page, 'Circle')
  await dragOnCanvas(page, { x1: 320, y1: 180, x2: 420, y2: 280 })
  const before = await getBoardState(page)
  const { mathboardId: id } = before.objects[0]
  const bounds = () => page.evaluate((id) => window.__MATHBOARD_E2E__.measureObject(id), id)
  const original = await bounds()
  const centerX = Math.round(original.left + original.width / 2)
  const top = Math.round(original.top)
  const bottom = Math.round(original.top + original.height)
  const stroke = () => measureStrokePixels(page, centerX + 14, top)
  const originalStroke = await stroke()
  expect(originalStroke).toBeGreaterThan(0)
  await clickOnCanvas(page, { x: centerX, y: top })
  expect((await getBoardState(page)).active.type).toBe('Circle')
  const box = await canvasBox(page)
  await page.mouse.move(box.x + centerX, box.y + bottom)
  await page.mouse.down()
  await page.mouse.move(box.x + centerX, box.y + bottom + 180)
  await expect.poll(async () => Math.abs(await stroke() - originalStroke)).toBeLessThan(0.75)
  await page.mouse.up()
  const stretched = await bounds()
  expect(stretched.height).toBeGreaterThan(original.height + 160)
  expect(stretched.width).toBeCloseTo(original.width)
  expect((await getBoardState(page)).history.length).toBe(before.history.length + 1)
  await clickUndo(page)
  expect((await bounds()).height).toBeCloseTo(original.height)
  await clickRedo(page)
  expect((await bounds()).height).toBeCloseTo(stretched.height)
  await page.evaluate(() => window.__MATHBOARD_E2E__.flushPersistence())
  await page.reload()
  const restored = await waitForState(page, state => state.objects.length === 1)
  expect(restored.objects[0].type).toBe('Circle')
  await expect.poll(async () => Math.abs(await stroke() - originalStroke)).toBeLessThan(0.75)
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
  await expect.poll(async () => Math.abs(originalStroke - await measureStrokePixels(
    boot, Math.round(copiedBounds.left + copiedBounds.width / 2) + 14, Math.round(copiedBounds.top),
  ))).toBeLessThan(0.75)
})

test('rectangle height changes without thickening the horizontal stroke', async ({ page }) => {
  await gotoBoard(page)
  await selectShape(page, 'Rectangle')
  await dragOnCanvas(page, { x1: 320, y1: 180, x2: 440, y2: 240 })
  const { mathboardId: id } = (await getBoardState(page)).objects[0]
  const bounds = () => page.evaluate(id => window.__MATHBOARD_E2E__.measureObject(id), id)
  const original = await bounds()
  const middle = Math.round(original.left + original.width / 2)
  const top = Math.round(original.top)
  const bottom = Math.round(original.top + original.height)
  const strokePixels = () => measureStrokePixels(page, middle - 20, top)

  const before = await strokePixels()
  expect(before).toBeGreaterThan(0)
  await clickOnCanvas(page, { x: middle - 20, y: top })
  expect((await getBoardState(page)).active.type).toBe('Rect')
  await dragOnCanvas(page, { x1: middle, y1: bottom, x2: middle, y2: bottom + 180 })

  const stretched = await bounds()
  expect(stretched.height).toBeGreaterThan(original.height + 160)
  expect(stretched.top).toBeCloseTo(original.top)
  expect(stretched.width).toBeCloseTo(original.width)
  expect(Math.abs(await strokePixels() - before)).toBeLessThan(0.75)
  expect((await getBoardState(page)).objects[0].height).toBeGreaterThan(220)
  await clickUndo(page)
  expect((await bounds()).height).toBeCloseTo(original.height)
  await clickRedo(page)
  expect((await bounds()).height).toBeCloseTo(stretched.height)

  await page.evaluate(() => window.__MATHBOARD_E2E__.flushPersistence())
  await page.reload()
  await waitForState(page, state => state.objects.length === 1)
  await expect.poll(async () => Math.abs(await strokePixels() - before)).toBeLessThan(0.75)
})
