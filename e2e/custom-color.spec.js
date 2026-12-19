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
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { test, expect } from '@playwright/test'
import { gotoBoard } from './fixtures.js'
import { selectTool } from './helpers/board.js'
import { dragOnCanvas, waitForState, safeDrag } from './helpers/canvas.js'


async function openColorPalette(page) {
  const colorIndicator = page.getByRole('img', { name: 'Pen color' })
  await colorIndicator.hover()
  await expect(page.getByRole('group', { name: 'Pen colors' })).toBeVisible()
}

async function savePaletteColor(page, value) {
  const colorInput = page.getByRole('textbox')
  await colorInput.fill(value)
  await colorInput.blur()
  const saveButton = page.getByRole('button', { name: 'Save color' })
  await expect(saveButton).toBeEnabled()
  await saveButton.click()
}


test('adds a custom color without applying it until its swatch is selected', async ({ page }) => {
  await gotoBoard(page)
  const colorIndicator = page.getByRole('img', { name: 'Pen color' })
  const originalIndicatorColor = await colorIndicator.evaluate((element) => getComputedStyle(element).backgroundColor)

  await openColorPalette(page)
  await page.getByRole('button', { name: 'Add custom color' }).click()
  await expect(page.getByRole('dialog', { name: 'Custom color editor' })).toBeVisible()

  const paletteBox = await page.getByRole('group', { name: 'Pen colors' }).boundingBox()
  const editorBox = await page.getByRole('dialog', { name: 'Custom color editor' }).boundingBox()
  expect(paletteBox).not.toBeNull()
  expect(editorBox).not.toBeNull()
  expect(paletteBox.y + paletteBox.height).toBeLessThan(editorBox.y)

  await savePaletteColor(page, '#1a2b3c')
  await openColorPalette(page)

  const customSwatch = page.getByRole('button', { name: 'Custom 1' })
  await expect(customSwatch).toBeVisible()
  await expect(customSwatch).toHaveCSS('background-color', 'rgb(26, 43, 60)')
  await expect(colorIndicator).toHaveCSS('background-color', originalIndicatorColor)

  await customSwatch.click()
  await expect(colorIndicator).toHaveCSS('background-color', 'rgb(26, 43, 60)')

  await selectTool(page, 'Pen')
  await dragOnCanvas(page, safeDrag())
  const state = await waitForState(page, (board) => board.objects.some((object) => object.type === 'Path'))
  expect(state.objects.find((object) => object.type === 'Path').stroke).toBe('#1a2b3c')
})

test('edits a built-in color without changing existing board ink and persists the palette', async ({ page }) => {
  await gotoBoard(page)
  await openColorPalette(page)

  await page.getByRole('button', { name: 'Edit palette colors' }).click()
  await page.getByRole('button', { name: 'Red', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Custom color editor' })).toBeVisible()
  await savePaletteColor(page, '#ff5733')
  const editedPalette = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('mathboard:pen-color-palette:v1')))
  expect(editedPalette.fixedColors.find((entry) => entry.id === 'red').value).toBe('#ff5733')
  await openColorPalette(page)

  await expect(page.getByRole('button', { name: 'Red', exact: true })).toHaveCSS('background-color', 'rgb(255, 87, 51)')
  await expect(page.getByRole('button', { name: 'Edit palette colors' })).toHaveAttribute('aria-pressed', 'true')

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('mathboard:pen-color-palette:v1')))
  expect(stored.fixedColors.find((entry) => entry.id === 'red').value).toBe('#ff5733')

  await page.reload()
  await openColorPalette(page)
  await expect(page.getByRole('button', { name: 'Red', exact: true })).toHaveCSS('background-color', 'rgb(255, 87, 51)')
})

test('does not offer more than four custom swatches and restores built-in defaults', async ({ page }) => {
  await gotoBoard(page)
  await openColorPalette(page)

  for (const color of ['#112233', '#223344', '#334455', '#445566']) {
    await page.getByRole('button', { name: 'Add custom color' }).click()
    await savePaletteColor(page, color)
    await openColorPalette(page)
  }

  await expect(page.getByRole('button', { name: 'Custom 4', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add custom color' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Edit palette colors' }).click()
  await page.getByRole('button', { name: 'Red', exact: true }).click()
  await page.getByRole('button', { name: 'Restore this built-in color' }).click()
  await openColorPalette(page)
  await expect(page.getByRole('button', { name: 'Red', exact: true })).toHaveCSS('background-color', 'rgb(211, 47, 47)')
  await expect(page.getByRole('button', { name: 'Custom 4', exact: true })).toBeVisible()
})

test('custom color shortcuts 6 through 9 select the matching custom swatch', async ({ page }) => {
  await gotoBoard(page)
  await openColorPalette(page)

  for (const color of ['#112233', '#223344', '#334455', '#445566']) {
    await page.getByRole('button', { name: 'Add custom color' }).click()
    await savePaletteColor(page, color)
  }

  await page.keyboard.press('9')
  await expect(page.getByRole('img', { name: 'Pen color' })).toHaveCSS('background-color', 'rgb(68, 85, 102)')
})
