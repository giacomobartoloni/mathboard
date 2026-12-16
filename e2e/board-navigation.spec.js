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
import { canvasBox, getBoardState } from './helpers/canvas.js'

test('Space temporarily pans and restores the previously selected tool', async ({ page }) => {
  await gotoBoard(page)
  await page.keyboard.press('p')
  const pen = page.getByRole('button', { name: 'Pen', exact: true })
  const pan = page.getByRole('button', { name: 'Pan', exact: true })
  await expect(pen).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.down('Space')
  await expect(pan).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.up('Space')
  await expect(pen).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.down('Space')
  await page.getByRole('button', { name: 'Select', exact: true }).click()
  await page.keyboard.up('Space')
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('wheel zooms at the cursor and updates the zoom indicator', async ({ page }) => {
  await gotoBoard(page)
  const canvas = await canvasBox(page)
  await page.mouse.move(canvas.x + 380, canvas.y + 220)
  const zoom = page.getByRole('button', { name: /Reset zoom to 100%/ })
  await expect(zoom).toHaveText('100%')
  const before = await getBoardState(page)
  await page.mouse.wheel(0, -250)
  await expect.poll(async () => (await getBoardState(page)).zoom).toBeGreaterThan(1)
  await expect.poll(async () => {
    const label = await page.locator('.zoom-button.reset').textContent()
    return Number.parseInt(label, 10)
  }).toBeGreaterThan(100)

  // The scene point under the cursor should not move as zoom changes.
  const after = await getBoardState(page)
  const localX = 380
  const localY = 220
  const beforeX = (localX - before.viewportTransform[4]) / before.zoom
  const beforeY = (localY - before.viewportTransform[5]) / before.zoom
  const afterX = (localX - after.viewportTransform[4]) / after.zoom
  const afterY = (localY - after.viewportTransform[5]) / after.zoom
  expect(afterX).toBeCloseTo(beforeX, 2)
  expect(afterY).toBeCloseTo(beforeY, 2)

  await page.mouse.wheel(0, 250)
  await expect.poll(async () => (await getBoardState(page)).zoom).toBeCloseTo(1, 4)
  await expect(page.locator('.zoom-button.reset')).toHaveText('100%')
})

test('middle mouse drag pans across tools without changing objects or history', async ({ page }) => {
  await gotoBoard(page)
  const canvas = await canvasBox(page)

  for (const [name, shortcut] of [
    ['Select', 'v'], ['Pen', 'p'], ['Shapes', 's'], ['Formula', 'f'],
  ]) {
    await page.keyboard.press(shortcut)
    const tool = page.getByRole('button', { name, exact: true })
    await expect(tool).toHaveAttribute('aria-pressed', 'true')

    const before = await getBoardState(page)
    await page.mouse.move(canvas.x + 360, canvas.y + 240)
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(canvas.x + 420, canvas.y + 275, { steps: 5 })
    await page.mouse.up({ button: 'middle' })

    const after = await getBoardState(page)
    expect(after.viewportTransform[4] - before.viewportTransform[4]).toBeCloseTo(60, 3)
    expect(after.viewportTransform[5] - before.viewportTransform[5]).toBeCloseTo(35, 3)
    expect(after.objects).toEqual(before.objects)
    expect(after.history).toEqual(before.history)
    await expect(tool).toHaveAttribute('aria-pressed', 'true')
  }
})

test('middle drag ends outside the canvas and does not block later drawing', async ({ page }) => {
  await gotoBoard(page)
  await page.keyboard.press('p')
  const canvas = await canvasBox(page)
  await page.mouse.move(canvas.x + 340, canvas.y + 220)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(canvas.x + 400, canvas.y + 260)
  await page.mouse.move(8, 8)
  await page.mouse.up({ button: 'middle' })

  const afterPan = await getBoardState(page)
  expect(afterPan.objects).toHaveLength(0)
  await page.mouse.move(canvas.x + 280, canvas.y + 180)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 340, canvas.y + 230, { steps: 10 })
  await page.mouse.up()
  await expect.poll(async () => (await getBoardState(page)).objects.length).toBe(1)
})


test('topbar keeps the logo, Share and Boards separated across responsive widths', async ({ page }) => {
  await gotoBoard(page)
  const logo = page.locator('.board-topbar .logo')
  const share = page.getByRole('button', { name: 'Share current board' })
  const boards = page.getByRole('button', { name: 'Open Board library' })

  for (const width of [320, 390, 600, 642, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    const [logoBox, shareBox, boardsBox] = await Promise.all([
      logo.boundingBox(), share.boundingBox(), boards.boundingBox(),
    ])
    expect(logoBox, `logo at ${width}px`).not.toBeNull()
    expect(shareBox, `share at ${width}px`).not.toBeNull()
    expect(boardsBox, `boards at ${width}px`).not.toBeNull()
    expect(logoBox.x, `logo left edge at ${width}px`).toBeGreaterThanOrEqual(0)
    expect(shareBox.x - (logoBox.x + logoBox.width),
      `logo/share gap at ${width}px`).toBeGreaterThanOrEqual(6)
    expect(boardsBox.x - (shareBox.x + shareBox.width),
      `share/boards gap at ${width}px`).toBeGreaterThanOrEqual(6)
    expect(boardsBox.x + boardsBox.width,
      `boards right edge at ${width}px`).toBeLessThanOrEqual(width)
    expect(Math.abs((logoBox.y + logoBox.height / 2) - (shareBox.y + shareBox.height / 2)),
      `vertical alignment at ${width}px`).toBeLessThanOrEqual(3)
  }
})

test.describe('native touch navigation', () => {
  test.use({ hasTouch: true })

  test('pinch zooms at the midpoint without activating any selected tool', async ({ page }) => {
    await gotoBoard(page)
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    const reset = page.locator('.zoom-button.reset')

    for (const [name, shortcut] of [
      ['Select', 'v'], ['Pan', 'h'], ['Pen', 'p'], ['Shapes', 's'],
      ['Text', 't'], ['Formula', 'f'], ['Graph', 'g'],
    ]) {
      await page.keyboard.press(shortcut)
      const tool = page.getByRole('button', { name, exact: true })
      await expect(tool).toHaveAttribute('aria-pressed', 'true')
      const before = await getBoardState(page)
      // Reset clicks can scroll the page; measure current client coordinates.
      const canvas = await canvasBox(page)
      const point = (id, x, y) => ({ id, x: canvas.x + x, y: canvas.y + y })

      // Separate native touchstarts matter: the first must not trigger the tool.
      await touch('touchStart', [point(1, 320, 220)])
      await touch('touchStart', [point(1, 320, 220), point(2, 420, 220)])
      await touch('touchMove', [point(1, 280, 240), point(2, 480, 240)])
      await touch('touchEnd', [])

      await expect(reset).toHaveText('200%')
      const after = await getBoardState(page)
      expect(after.zoom).toBeCloseTo(2, 3)
      // The midpoint moves from (370, 220) to (380, 240).
      expect((380 - after.viewportTransform[4]) / after.zoom)
        .toBeCloseTo((370 - before.viewportTransform[4]) / before.zoom, 2)
      expect((240 - after.viewportTransform[5]) / after.zoom)
        .toBeCloseTo((220 - before.viewportTransform[5]) / before.zoom, 2)
      expect(after.objects).toEqual(before.objects)
      expect(after.history).toEqual(before.history)
      await expect(tool).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Close formula editor' })).toHaveCount(0)
      await reset.click()
      await expect(reset).toHaveText('100%')
    }
    await cdp.detach()
  })

  test('single-finger pen strokes and formula taps still work after a cancelled pinch', async ({ page }) => {
    await gotoBoard(page)
    const canvas = await canvasBox(page)
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
    const point = (id, x, y) => ({ id, x: canvas.x + x, y: canvas.y + y })

    await page.keyboard.press('p')
    await touch('touchStart', [point(1, 320, 220), point(2, 420, 220)])
    await touch('touchMove', [point(1, 300, 220), point(2, 440, 220)])
    await touch('touchCancel', [])
    expect((await getBoardState(page)).objects).toHaveLength(0)

    await touch('touchStart', [point(3, 280, 180)])
    await touch('touchMove', [point(3, 320, 200)])
    await touch('touchMove', [point(3, 380, 240)])
    await touch('touchEnd', [])
    await expect.poll(async () => (await getBoardState(page)).objects.length).toBe(1)

    await page.keyboard.press('f')
    await touch('touchStart', [point(4, 500, 300)])
    await touch('touchEnd', [])
    await expect(page.getByRole('button', { name: 'Close formula editor' })).toBeVisible()
    await cdp.detach()
  })
})
