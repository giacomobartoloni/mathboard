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

import { expect, test } from '@playwright/test'

const endpoint = '/__mathboard_agent/command'

async function send(request, method, params = {}) {
  const response = await request.post(endpoint, { data: { method, params } })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()).result
}

async function viewportTransform(page) {
  return page.evaluate(() => document.querySelector('#app').__vue_app__._instance.proxy
    .drawBoardRef.canvas.viewportTransform.slice())
}

test('board views use icon-only tabs with accessible tooltips and a right-aligned Trash', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  const app = page.locator('#app[data-theme]')
  await expect(app).toHaveCSS('--surface-secondary', '#ffffff')
  await page.getByRole('button', { name: 'Open Board library' }).click()

  const tabs = page.getByRole('group', { name: 'Board views' })
  const recent = tabs.getByRole('button', { name: 'Recent' })
  const archived = tabs.getByRole('button', { name: 'Archived' })
  const trashed = tabs.getByRole('button', { name: 'Trashed' })

  await expect(tabs.getByRole('button')).toHaveCount(3)
  await expect(tabs).toHaveText('')
  for (const [button, label] of [
    [recent, 'Recent'],
    [archived, 'Archived'],
    [trashed, 'Trashed'],
  ]) {
    await expect(button).toHaveAttribute('title', label)
    const icon = button.locator('svg')
    await expect(icon).toBeVisible()
    await expect(icon).toHaveAttribute('fill', 'none')
    await expect(icon).toHaveAttribute('stroke', 'currentColor')
    await expect(icon).toHaveAttribute('aria-hidden', 'true')
  }
  await expect(recent.locator('svg circle')).toHaveCount(1)
  await expect(archived.locator('svg rect')).toHaveCount(1)
  await expect(trashed.locator('svg path')).toHaveCount(5)

  await expect(recent).toHaveAttribute('aria-pressed', 'true')
  await archived.click()
  await expect(archived).toHaveAttribute('aria-pressed', 'true')
  await trashed.click()
  await expect(trashed).toHaveAttribute('aria-pressed', 'true')

  const tabsBox = await tabs.boundingBox()
  const trashBox = await trashed.boundingBox()
  expect(Math.abs(trashBox.x + trashBox.width - (tabsBox.x + tabsBox.width - 20))).toBeLessThan(2)
})

test('autosaved local board archive, recoverable Trash and confirmed permanent delete', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)

  const initial = (await send(request, 'boards.list')).find(board => board.isActive)
  expect(initial).toBeTruthy()
  expect(initial.title).toMatch(/^[a-z]+-[a-z]+$/)
  const object = await send(request, 'create', { spec: { type: 'text', text: 'Original', left: 200, top: 140 } })
  const created = await send(request, 'boards.create', { title: 'Algebra A' })
  expect(created.isActive).toBe(true)
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
  expect((await send(request, 'observe')).objects).toEqual([])
  const formula = await send(request, 'create', { spec: { type: 'formula', latex: 'x^2=4', left: 200, top: 150 } })
  await send(request, 'boards.rename', { boardId: created.id, title: 'Algebra B' })
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()

  await page.getByRole('button', { name: 'Open Board library' }).click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  await expect(dialog.getByText('Algebra B')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Save current board to library' })).toHaveCount(0)
  const item = dialog.locator('.board-library-list li').filter({ hasText: 'Algebra B' }).first()
  await expect(item.getByRole('button', { name: 'More actions for Algebra B' })).toBeVisible()
  await expect(item.getByRole('button', { name: 'Move to Trash Algebra B' })).toHaveCount(0)
  await expect(item.getByRole('button', { name: 'Move to Trash' })).toHaveCount(0)
  await expect(item.getByRole('button', { name: 'Rename Algebra B' })).toBeVisible()
  await expect(item.getByRole('button', { name: 'Archive Algebra B' })).toBeVisible()
  await expect(item.locator('.board-library-row-actions').getByRole('button')).toHaveCount(3)
  await item.getByRole('button', { name: 'Rename Algebra B' }).click()
  await item.getByRole('textbox', { name: 'Rename board' }).fill('Algebra B')
  await item.getByRole('button', { name: 'Save name' }).click()
  await expect(item.getByRole('button', { name: 'Rename Algebra B' })).toBeFocused()
  await item.getByRole('button', { name: 'Archive Algebra B' }).click()
  await expect.poll(async () => (await send(request, 'boards.list')).some(board => board.id === created.id)).toBe(false)
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
  expect((await send(request, 'boards.listArchived')).some(board => board.id === created.id)).toBe(true)
  expect((await send(request, 'observe')).boardId).toBe(initial.id)
  await page.getByRole('button', { name: 'Open Board library' }).click()
  await dialog.getByRole('button', { name: 'Archived' }).click()
  const archivedItem = dialog.locator('.board-library-archived li').filter({ hasText: 'Algebra B' })
  await expect(archivedItem.getByRole('button', { name: 'Rename Algebra B (unarchive first)' })).toBeDisabled()
  await archivedItem.getByRole('button', { name: 'More actions for Algebra B' }).click()
  await expect(archivedItem.getByRole('button', { name: 'Export Algebra B' })).toBeFocused()
  await archivedItem.getByRole('button', { name: 'Move to Trash Algebra B' }).click()
  await expect(archivedItem.getByRole('button', { name: 'Move to Trash' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(archivedItem.getByRole('button', { name: 'More actions for Algebra B' })).toBeFocused()
  await expect(archivedItem.getByRole('button', { name: 'Move to Trash' })).toHaveCount(0)
  await archivedItem.getByRole('button', { name: 'Unarchive Algebra B' }).click()
  await expect.poll(async () => (await send(request, 'boards.list')).some(board => board.id === created.id)).toBe(true)
  await expect(dialog.getByRole('button', { name: 'Close board library' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Close board library' }).click()

  await send(request, 'boards.open', { boardId: initial.id })
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
  expect((await send(request, 'observe')).objects.some(obj => obj.id === object.id)).toBe(true)
  await send(request, 'boards.open', { boardId: created.id })
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
  expect((await send(request, 'observe')).objects.some(obj => obj.id === formula.id && obj.latex === 'x^2=4')).toBe(true)

  await send(request, 'boards.archive', { boardId: initial.id })
  const cannotOpen = await request.post(endpoint, { data: { method: 'boards.open', params: { boardId: initial.id } } })
  expect(cannotOpen.status()).toBe(409)
  expect((await cannotOpen.json()).error.code).toBe('board_archived')
  await send(request, 'boards.unarchive', { boardId: initial.id })

  const unconfirmed = await request.post(endpoint, { data: { method: 'boards.delete', params: { boardId: initial.id } } })
  expect(unconfirmed.status()).toBe(409)
  expect((await unconfirmed.json()).error.code).toBe('confirmation_required')
  await send(request, 'boards.delete', { boardId: initial.id, confirm: true })
  expect((await send(request, 'boards.list')).some(board => board.id === initial.id)).toBe(false)
  const missing = await request.post(endpoint, { data: { method: 'boards.open', params: { boardId: initial.id } } })
  expect(missing.status()).toBe(409)
  expect((await missing.json()).error.code).toBe('board_not_found')

  await page.getByRole('button', { name: 'Open Board library' }).click()
  const current = page.getByRole('dialog', { name: 'Board library' })
  const currentRow = current.locator('.board-library-list li').filter({ hasText: 'Algebra B' }).first()
  await currentRow.getByRole('button', { name: 'More actions for Algebra B' }).click()
  await currentRow.getByRole('button', { name: 'Move to Trash Algebra B' }).click()
  await expect(currentRow.getByText(/Move.*Algebra B.*to Trash/)).toBeVisible()
  await currentRow.getByRole('button', { name: 'Move to Trash' }).click()
  await expect.poll(async () => (await send(request, 'observe')).boardId).not.toBe(created.id)
  await expect(current).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
  expect((await send(request, 'boards.listArchived')).some(board => board.id === created.id)).toBe(false)
  expect((await send(request, 'boards.list')).some(board => board.id === created.id)).toBe(false)

  await page.getByRole('button', { name: 'Open Board library' }).click()
  const library = page.getByRole('dialog', { name: 'Board library' })
  await library.getByRole('button', { name: 'Trashed' }).click()
  const trashRow = library.locator('.board-library-trash li').filter({ hasText: 'Algebra B' })
  await expect(trashRow.getByRole('button', { name: 'Restore Algebra B' })).toBeVisible()
  await trashRow.getByRole('button', { name: 'Restore Algebra B' }).click()
  await expect(library.getByRole('button', { name: 'Trashed' })).toBeVisible()
  await library.getByRole('button', { name: 'Recent' }).click()
  expect((await send(request, 'boards.list')).some(board => board.id === created.id)).toBe(true)

  const restoredRow = library.locator('.board-library-list li').filter({ hasText: 'Algebra B' })
  await restoredRow.getByRole('button', { name: 'More actions for Algebra B' }).click()
  await restoredRow.getByRole('button', { name: 'Move to Trash Algebra B' }).click()
  await restoredRow.getByRole('button', { name: 'Move to Trash' }).click()
  await library.getByRole('button', { name: 'Trashed' }).click()
  const finalRow = library.locator('.board-library-trash li').filter({ hasText: 'Algebra B' })
  await finalRow.getByRole('button', { name: 'More actions for Algebra B' }).click()
  await finalRow.getByRole('button', { name: 'Permanently delete Algebra B' }).click()
  await finalRow.getByRole('button', { name: 'Permanently delete' }).click()
  await expect(library.getByRole('button', { name: 'Trashed' })).toBeVisible()
})

test('active board archival/deletion selects the latest remaining board without creating extras', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)

  const original = (await send(request, 'boards.list')).find(board => board.isActive)
  const older = await send(request, 'boards.create', { title: 'Older' })
  const latest = await send(request, 'boards.create', { title: 'Latest' })
  await send(request, 'boards.open', { boardId: older.id })
  const count = (await send(request, 'boards.list')).length
  const archived = await send(request, 'boards.archive', { boardId: older.id })
  expect(archived.id).toBe(older.id)
  expect((await send(request, 'observe')).boardId).toBe(latest.id)
  expect((await send(request, 'boards.list')).length).toBe(count - 1)
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()

  await send(request, 'boards.delete', { boardId: latest.id, confirm: true })
  expect((await send(request, 'observe')).boardId).toBe(original.id)
  expect((await send(request, 'boards.list')).length).toBe(1)
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()

  // No unarchived alternative: create exactly one fresh empty board.
  await send(request, 'boards.delete', { boardId: original.id, confirm: true })
  const surviving = await send(request, 'boards.list')
  expect(surviving).toHaveLength(1)
  expect(surviving[0].isActive).toBe(true)
  expect(surviving[0].title).toMatch(/^[a-z]+-[a-z]+$/)
})

test('board glyphs select boards from the right sidebar', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)
  const initial = (await send(request, 'boards.list')).find(board => board.isActive)
  // Keep the filter assertion independent of randomly generated names such as geometry-euclid.
  await send(request, 'boards.rename', { boardId: initial.id, title: 'Baseline Algebra' })
  const geometry = await send(request, 'boards.create', { title: 'Geometry' })
  await send(request, 'boards.open', { boardId: initial.id })

  const switcher = page.getByRole('button', { name: 'Open Board library' })
  const switcherBox = await switcher.boundingBox()
  const canvasBefore = await page.locator('canvas.upper-canvas').boundingBox()
  expect(switcherBox.x).toBeGreaterThan(1440 - 280)
  await expect(page.locator('.cookie-banner')).toHaveCount(0)
  await switcher.click()
  let dialog = page.getByRole('dialog', { name: 'Board library' })
  await expect.poll(async () => Math.round(await dialog.evaluate(el => el.getBoundingClientRect().right))).toBe(1440)
  const panelBox = await dialog.boundingBox()
  const canvasOverlay = await page.locator('canvas.upper-canvas').boundingBox()
  expect(panelBox.x + panelBox.width).toBe(1440)
  expect(panelBox.y).toBe(0)
  expect(panelBox.height).toBe(900)
  expect(canvasOverlay.width).toBe(canvasBefore.width)
  expect(canvasOverlay.height).toBe(canvasBefore.height)
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  const search = dialog.getByRole('textbox', { name: 'Find or create a board' })
  await search.fill('Geom')
  const geometryGlyph = dialog.getByRole('button', { name: 'Open Geometry' })
  await expect(geometryGlyph).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Continue with Baseline Algebra' })).toHaveCount(0)
  await expect(dialog.locator('.board-library-list > li')).toHaveCount(1)
  await geometryGlyph.click()
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.cookie-banner')).toHaveCount(0)

  await page.getByRole('button', { name: 'Open Board library' }).click()
  dialog = page.getByRole('dialog', { name: 'Board library' })
  await dialog.getByRole('button', { name: 'Continue with Geometry' }).click()
  await expect(dialog).toHaveCount(0)

  await page.getByRole('button', { name: 'Open Board library' }).click()
  await page.mouse.click(900, 150)
  await expect(page.getByRole('dialog', { name: 'Board library' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeFocused()

  await send(request, 'boards.archive', { boardId: geometry.id })
  await page.getByRole('button', { name: 'Open Board library' }).click()
  dialog = page.getByRole('dialog', { name: 'Board library' })
  await dialog.getByRole('button', { name: 'Archived' }).click()
  await dialog.getByRole('button', { name: 'Unarchive and open Geometry' }).click()
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect((await send(request, 'boards.listArchived')).some(board => board.id === geometry.id)).toBe(false)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Open Board library' }).click()
  dialog = page.getByRole('dialog', { name: 'Board library' })
  await expect.poll(async () => Math.round(await dialog.evaluate(el => el.getBoundingClientRect().left))).toBe(0)
  const mobilePanel = await dialog.boundingBox()
  expect(mobilePanel.x).toBe(0)
  expect(mobilePanel.y).toBe(0)
  expect(mobilePanel.width).toBe(390)
  expect(mobilePanel.height).toBe(844)
  await dialog.getByRole('textbox', { name: 'Find or create a board' }).fill('Vectors')
  await expect(dialog.getByText('No matching boards')).toBeVisible()
  await dialog.getByRole('button', { name: 'Create “Vectors”' }).click()
  await expect(page.getByRole('button', { name: 'Open Board library' })).toBeVisible()
})

test('board library search includes every matching title, including the active board', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)

  const initial = (await send(request, 'boards.list')).find(board => board.isActive)
  await send(request, 'boards.rename', { boardId: initial.id, title: 'geometry-euclid' })
  await send(request, 'boards.create', { title: 'Geometry' })
  await send(request, 'boards.open', { boardId: initial.id })

  await page.getByRole('button', { name: 'Open Board library' }).click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  const search = dialog.getByRole('textbox', { name: 'Find or create a board' })
  await search.fill('Geom')

  await expect(dialog.getByRole('button', { name: 'Continue with geometry-euclid' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Open Geometry' })).toBeVisible()
  await expect(dialog.locator('.board-library-list > li')).toHaveCount(2)

  await search.fill('EUCLID')
  await expect(dialog.getByRole('button', { name: 'Continue with geometry-euclid' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Open Geometry' })).toHaveCount(0)
  await expect(dialog.locator('.board-library-list > li')).toHaveCount(1)
})

test('a long board list scrolls while creation stays reachable', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)
  const initial = (await send(request, 'boards.list')).find(board => board.isActive)
  for (let index = 1; index <= 12; index++) await send(request, 'boards.create', { title: `Lesson ${index}` })
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  await expect(dialog.getByRole('button', { name: 'Recent' })).toBeVisible()
  await expect(dialog.locator('.board-library-list > li')).toHaveCount(13)
  const content = dialog.locator('.board-library-content')
  const dimensions = await content.evaluate(element => ({ visible: element.clientHeight, total: element.scrollHeight }))
  expect(dimensions.total).toBeGreaterThan(dimensions.visible)
  await dialog.getByRole('button', { name: `Open ${initial.title}` }).scrollIntoViewIfNeeded()
  await expect(dialog.getByRole('button', { name: `Open ${initial.title}` })).toBeInViewport()
  const panelBox = await dialog.boundingBox()
  const createBox = await dialog.getByRole('button', { name: 'New board' }).boundingBox()
  const searchBox = await dialog.getByRole('textbox', { name: 'Find or create a board' }).boundingBox()
  expect(createBox.y + createBox.height).toBeLessThanOrEqual(panelBox.y + panelBox.height)
  expect(createBox.x + createBox.width).toBeLessThan(searchBox.x)
  expect(searchBox.width).toBeGreaterThan(120)
  await expect(dialog.getByRole('button', { name: 'New board' })).toBeInViewport()
})

test('a failed board selection reports the error and keeps focus in the library', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)
  const stale = await send(request, 'boards.create', { title: 'Stale board' })
  await send(request, 'boards.archive', { boardId: stale.id })
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  await dialog.getByRole('button', { name: 'Archived' }).click()
  const glyph = dialog.getByRole('button', { name: 'Unarchive and open Stale board' })
  await expect(glyph).toBeVisible()
  await send(request, 'boards.delete', { boardId: stale.id, confirm: true })
  await glyph.click()
  await expect(dialog.getByRole('alert')).toContainText('Board not found')
  await expect(dialog.getByRole('button', { name: 'Close board library' })).toBeFocused()
})

test('Export board downloads a .mathboard file', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)
  const active = (await send(request, 'boards.list')).find(board => board.isActive)
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  const row = dialog.locator('.board-library-list li').filter({ hasText: active.title }).first()
  await row.getByRole('button', { name: `More actions for ${active.title}` }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    row.getByRole('button', { name: `Export ${active.title}` }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`${active.title}.mathboard`)
})

test('Anchored icon-only actions popover supports mouse, keyboard and confirmed Trash', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)
  const active = (await send(request, 'boards.list')).find(board => board.isActive)
  await send(request, 'boards.create', { title: 'Popover sibling board' })
  await page.getByRole('button', { name: 'Open Board library' }).click()

  const dialog = page.getByRole('dialog', { name: 'Board library' })
  const row = dialog.locator('.board-library-list li').filter({ hasText: active.title }).first()
  const sibling = dialog.locator('.board-library-list li').filter({ hasText: 'Popover sibling board' })
  const more = row.getByRole('button', { name: `More actions for ${active.title}` })
  const popover = row.locator('.board-library-more-menu')
  const exportAction = row.getByRole('button', { name: `Export ${active.title}` })
  const deleteAction = row.getByRole('button', { name: `Move to Trash ${active.title}` })
  const confirm = row.getByRole('button', { name: 'Move to Trash' })

  await expect(more).toBeVisible()
  await expect(more).toHaveAttribute('popovertarget', `more-menu-${active.id}`)
  await expect(popover).toBeHidden()
  const rowHeight = await row.evaluate(element => element.getBoundingClientRect().height)
  const siblingY = (await sibling.boundingBox()).y

  await more.click()
  await expect(popover).toBeVisible()
  await expect(exportAction).toBeFocused()
  await expect(exportAction).toHaveText('Export board')
  await expect(deleteAction).toHaveText('Move to Trash')
  await expect(deleteAction).toHaveAttribute('aria-label', `Move to Trash ${active.title}`)
  expect((await row.evaluate(element => element.getBoundingClientRect().height))).toBe(rowHeight)
  expect((await sibling.boundingBox()).y).toBe(siblingY)
  const popupBox = await popover.boundingBox()
  const moreBox = await more.boundingBox()
  expect(popupBox.x + popupBox.width).toBeLessThanOrEqual(moreBox.x + moreBox.width + 8)
  expect(popupBox.x + popupBox.width).toBeGreaterThanOrEqual(moreBox.x - 8)

  // Focus moving away must not unmount the Trash action before a pointer click.
  await deleteAction.evaluate(element => {
    element.dispatchEvent(new FocusEvent('focusout', {
      bubbles: true,
      relatedTarget: document.getElementById('board-library-search-input'),
    }))
  })
  await deleteAction.click()
  await expect(confirm).toBeFocused()
  expect((await send(request, 'boards.list')).some(board => board.id === active.id)).toBe(true)

  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  await expect(more).toBeFocused()
  await expect(popover).toBeHidden()

  await more.focus()
  await page.keyboard.press('Enter')
  await expect(exportAction).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await expect(popover).toBeHidden()

  await page.keyboard.press('Enter')
  await expect(exportAction).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(deleteAction).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(confirm).toBeFocused()
  await row.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(more).toBeFocused()
  expect((await send(request, 'boards.list')).some(board => board.id === active.id)).toBe(true)

  await more.click()
  await expect(deleteAction).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Find or create a board' }).click()
  await expect(popover).toBeHidden()

  await page.setViewportSize({ width: 320, height: 800 })
  await more.scrollIntoViewIfNeeded()
  await expect(more).toBeInViewport()
  const bounds = await more.boundingBox()
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320)
  await more.click()
  await expect(deleteAction).toBeInViewport()
  await expect(deleteAction).toHaveText('Move to Trash')
  await expect(row.getByRole('button', { name: `Rename ${active.title}` })).toBeVisible()
})

test('compact sidebar moves Rename and Archive into the existing menu at actual panel width', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)

  const target = await send(request, 'boards.create', { title: 'Compact actions' })
  await send(request, 'boards.create', { title: 'Another active board' })
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const sidebar = page.getByRole('dialog', { name: 'Board library' })
  const row = sidebar.locator(`#more-action-${target.id}`).locator('xpath=ancestor::li')
  // Keep the locator stable after the board's accessible name changes on Rename.
  const more = row.locator(`#more-action-${target.id}`)
  await expect(more).toHaveAttribute('aria-label', 'More actions for Compact actions')
  const resize = sidebar.getByRole('separator', { name: 'Resize library sidebar' })
  await expect(resize).toHaveAttribute('aria-valuenow', '400')
  await expect(row.locator('.board-library-row-actions button')).toHaveCount(3)

  // The window stays wide: only the actual panel width drives compact mode.
  await resize.focus()
  await page.keyboard.press('Home')
  await expect(resize).toHaveAttribute('aria-valuenow', '320')
  await expect(row.locator('.board-library-row-actions button')).toHaveCount(1)
  await expect(row.locator('.board-library-row').getByRole('button', { name: 'Rename Compact actions' })).toHaveCount(0)
  await expect(row.locator('.board-library-row').getByRole('button', { name: 'Archive Compact actions' })).toHaveCount(0)

  await more.click()
  const menu = row.locator('.board-library-more-menu')
  await expect(menu).toBeVisible()
  const rename = menu.getByRole('button', { name: 'Rename Compact actions' })
  const archive = menu.getByRole('button', { name: 'Archive Compact actions' })
  const deleteAction = menu.getByRole('button', { name: 'Move to Trash Compact actions' })
  await expect(rename).toBeFocused()
  await expect(archive).toBeVisible()
  await expect(deleteAction).toBeVisible()
  await expect(menu.getByRole('button', { name: 'Export Compact actions' })).toBeVisible()
  await expect(menu.getByRole('button')).toHaveCount(4)

  await rename.click()
  await expect(menu).toBeHidden()
  const input = row.getByRole('textbox', { name: 'Rename board' })
  await expect(input).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()

  // Rename keeps its existing save behavior and returns focus to overflow.
  await more.click()
  await menu.getByRole('button', { name: 'Rename Compact actions' }).click()
  await input.fill('Compact renamed')
  await row.getByRole('button', { name: 'Save name' }).click()
  await expect(more).toBeFocused()
  await more.click()
  await menu.getByRole('button', { name: 'Archive Compact renamed' }).click()
  await expect.poll(async () =>
    (await send(request, 'boards.listArchived')).some(board => board.id === target.id)).toBe(true)
  await expect(sidebar).toBeVisible()

  // Archived rows keep Unarchive direct; overflow contains Export and Move to Trash.
  await sidebar.getByRole('button', { name: 'Archived' }).click()
  const archivedRow = sidebar.locator('.board-library-archived li').filter({ hasText: 'Compact renamed' })
  await expect(archivedRow.getByRole('button', { name: 'Unarchive Compact renamed' })).toBeVisible()
  const archivedMore = archivedRow.getByRole('button', { name: 'More actions for Compact renamed' })
  await archivedMore.click()
  const archivedMenu = archivedRow.locator('.board-library-more-menu')
  await expect(archivedMenu.getByRole('button', { name: 'Export Compact renamed' })).toBeFocused()
  await expect(archivedMenu.getByRole('button')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(archivedMore).toBeFocused()

  // Expanding restores direct actions and the Export/Trash overflow menu.
  await sidebar.getByRole('button', { name: 'Recent' }).click()
  await resize.focus()
  await page.keyboard.press('End')
  await expect(resize).toHaveAttribute('aria-valuenow', '560')
  const wideRow = sidebar.locator('.board-library-list li').filter({ hasText: 'Another active board' })
  await expect(wideRow.locator('.board-library-row-actions button')).toHaveCount(3)
  await expect(wideRow.getByRole('button', { name: 'Archive Another active board' })).toBeVisible()
  await wideRow.getByRole('button', { name: 'More actions for Another active board' }).click()
  await expect(wideRow.locator('.board-library-more-menu').getByRole('button')).toHaveCount(2)
})

test('compact menu is available on a narrow viewport without a resizable sidebar', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  const active = (await send(request, 'boards.list')).find(board => board.isActive)
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const sidebar = page.getByRole('dialog', { name: 'Board library' })
  await expect(sidebar.getByRole('separator', { name: 'Resize library sidebar' })).toHaveCount(0)
  const row = sidebar.locator('.board-library-list li').filter({ hasText: active.title }).first()
  await expect(row.locator('.board-library-row-actions button')).toHaveCount(1)
  await row.getByRole('button', { name: `More actions for ${active.title}` }).click()
  const menu = row.locator('.board-library-more-menu')
  await expect(menu.getByRole('button', { name: `Rename ${active.title}` })).toBeFocused()
  await expect(menu.getByRole('button', { name: `Archive ${active.title}` })).toBeVisible()
  await expect(menu.getByRole('button', { name: `Move to Trash ${active.title}` })).toBeVisible()
})

test('board library isolates drawing shortcuts and returns focus on Escape', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  const switcher = page.getByRole('button', { name: 'Open Board library' })
  await switcher.click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  await expect(dialog).toBeVisible()
  const closeButton = dialog.getByRole('button', { name: 'Close board library' })
  const pinButton = dialog.getByRole('button', { name: 'Pin sidebar' })
  const newBoardButton = dialog.getByRole('button', { name: 'New board' })
  const importButton = dialog.getByRole('button', { name: 'Import board' })
  const lastControl = dialog.getByRole('button', { name: 'About board storage and sync' })
  const lastAction = dialog.getByRole('button', { name: /^More actions for / }).last()
  await expect(closeButton).toBeFocused()
  await expect(lastAction).toBeVisible()
  await page.keyboard.press('Shift+Tab')
  await expect(lastControl).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(closeButton).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(pinButton).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(newBoardButton).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(importButton).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('textbox', { name: 'Find or create a board' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(importButton).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(newBoardButton).toBeFocused()
  const renameAction = dialog.getByRole('button', { name: /^Rename / })
  await renameAction.click()
  await expect(dialog.getByRole('textbox', { name: 'Rename board' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(renameAction).toBeFocused()
  await lastAction.click()
  const menuExport = dialog.getByRole('button', { name: /^Export / })
  const menuDelete = dialog.getByRole('button', { name: /^Move to Trash / })
  await expect(menuExport).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(lastAction).toBeFocused()
  await expect(menuDelete).toHaveCount(0)
  await lastAction.focus()
  await page.keyboard.press('Enter')
  await expect(menuExport).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(menuDelete).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('button', { name: 'Move to Trash' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(lastAction).toBeFocused()
  await page.keyboard.press('p')
  await expect(page.locator('.tool-button[aria-label="Select"]')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Board library' })).toHaveCount(0)
  await expect(switcher).toBeFocused()
})

test('sidebar close slides out before focus returns to its trigger', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  const trigger = page.getByRole('button', { name: 'Open Board library' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  await expect(dialog).toBeVisible()

  const slideFinished = dialog.evaluate(element => new Promise(resolve => {
    const timeout = setTimeout(() => resolve(false), 1500)
    element.addEventListener('transitionend', event => {
      if (event.propertyName !== 'transform') return
      clearTimeout(timeout)
      resolve(true)
    })
  }))
  await dialog.getByRole('button', { name: 'Close board library' }).click()
  expect(await slideFinished).toBe(true)
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('mobile board selector stays in the top-right beside the logo', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)

  const logo = page.locator('.logo')
  const switcher = page.getByRole('button', { name: 'Open Board library' })
  await expect(switcher).toHaveAttribute('title', 'Open Board library')

  for (const width of [320, 390, 600]) {
    await page.setViewportSize({ width, height: 800 })
    const logoBox = await logo.boundingBox()
    const selectorBox = await switcher.boundingBox()

    expect(logoBox).not.toBeNull()
    expect(selectorBox).not.toBeNull()
    expect(selectorBox.x).toBeGreaterThanOrEqual(logoBox.x + logoBox.width + 6)
    expect(selectorBox.x + selectorBox.width).toBeLessThanOrEqual(width - 6)
    expect(selectorBox.x + selectorBox.width).toBeGreaterThanOrEqual(width - 20)
    expect(Math.abs(
      (logoBox.y + logoBox.height / 2) - (selectorBox.y + selectorBox.height / 2),
    )).toBeLessThanOrEqual(8)
    await expect(switcher).toBeInViewport()
    await expect(switcher.locator('svg.board-library-trigger-icon')).toBeVisible()
    await expect(switcher.locator('.board-library-trigger-label')).toBeHidden()
    expect(Math.round(selectorBox.width)).toBe(44)
  }

  // Desktop keeps a short, visible label instead of the previous dropdown cue.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(switcher.locator('.board-library-trigger-label')).toHaveText('Boards')
  await expect(switcher.locator('.board-library-trigger-label')).toBeVisible()
  await expect(switcher.locator('svg.board-library-trigger-icon')).toBeVisible()
  expect((await switcher.boundingBox()).width).toBeLessThan(160)
  await expect(switcher.locator('svg')).toHaveCount(1)
})


test('pin and unpin preserve Fabric scene while switching between modal and docked sidebar', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)
  await send(request, 'create', { spec: { type: 'rect', left: 300, top: 220, width: 80, height: 70 } })
  const sceneBefore = (await send(request, 'observe')).objects
  const canvas = page.locator('canvas.upper-canvas')
  const before = await canvas.boundingBox()
  // Preserve the center at non-default zoom and a non-zero pan.
  await page.evaluate(() => document.querySelector('#app').__vue_app__._instance.proxy
    .drawBoardRef.canvas.setViewportTransform([1.5, 0, 0, 1.5, 80, -40]))
  const viewportBefore = await viewportTransform(page)

  const trigger = page.getByRole('button', { name: 'Open Board library' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Board library' })
  // The same aside is a modal dialog in overlay and a complementary landmark when pinned.
  await expect(dialog).toHaveJSProperty('tagName', 'ASIDE')
  await expect(dialog).toHaveAttribute('role', 'dialog')
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  await expect(dialog.getByRole('button', { name: 'Pin sidebar' })).toBeEnabled()
  expect((await canvas.boundingBox()).width).toBe(before.width)
  await dialog.getByRole('button', { name: 'Pin sidebar' }).click()

  const sidebar = page.getByRole('complementary', { name: 'Board library' })
  await expect(sidebar).toBeVisible()
  await expect(page.locator('#app[data-theme]')).toHaveClass(/library-sidebar-pinned/)
  await expect(sidebar).toHaveJSProperty('tagName', 'ASIDE')
  await expect(sidebar).not.toHaveAttribute('role')
  await expect(sidebar).not.toHaveAttribute('aria-modal')
  await expect(page.getByRole('dialog', { name: 'Board library' })).toHaveCount(0)
  const pinnedBox = await sidebar.boundingBox()
  expect(pinnedBox.x + pinnedBox.width).toBe(1440)
  expect(pinnedBox.y).toBe(0)
  expect(pinnedBox.height).toBe(900)
  await expect(sidebar.getByRole('button', { name: 'Unpin sidebar' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => (await canvas.boundingBox()).width).toBe(before.width - pinnedBox.width)
  const viewportPinned = await viewportTransform(page)
  expect(viewportPinned.slice(0, 4)).toEqual(viewportBefore.slice(0, 4))
  expect(viewportPinned[4]).toBeCloseTo(viewportBefore[4] - pinnedBox.width / 2, 1)
  expect(viewportPinned[5]).toBe(viewportBefore[5])
  expect((await send(request, 'observe')).objects).toEqual(sceneBefore)
  expect(await sidebar.evaluate(node => getComputedStyle(node).boxShadow)).not.toBe('none')

  // In docked mode document transitions do not dismiss the sidebar.
  await sidebar.getByRole('button', { name: 'New board' }).click()
  await expect(sidebar).toBeVisible()
  await expect(sidebar.getByText('Current board')).toBeVisible()
  await canvas.click({ position: { x: 250, y: 180 } })
  const viewportBeforeUnpin = await viewportTransform(page)
  await sidebar.getByRole('button', { name: 'Unpin sidebar' }).click()
  await expect(page.locator('#app[data-theme]')).not.toHaveClass(/library-sidebar-pinned/)

  const overlayAgain = page.getByRole('dialog', { name: 'Board library' })
  await expect(overlayAgain).toBeVisible()
  await expect(overlayAgain).toHaveAttribute('aria-modal', 'true')
  await expect.poll(async () => (await canvas.boundingBox()).width).toBe(before.width)
  const viewportRestored = await viewportTransform(page)
  // A board switch may have reset its viewport while pinned; unpin still
  // preserves the center of whichever board is currently active.
  expect(viewportRestored[4]).toBeCloseTo(viewportBeforeUnpin[4] + pinnedBox.width / 2, 1)
  expect(viewportRestored[5]).toBe(viewportBeforeUnpin[5])
  await overlayAgain.getByRole('button', { name: 'Close board library' }).click()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await expect(page.getByRole('dialog', { name: 'Board library' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unpin sidebar' })).toHaveCount(0)
})

test('sidebar has clamped pointer and keyboard resizing in both presentation modes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const overlay = page.getByRole('dialog', { name: 'Board library' })
  const splitter = overlay.getByRole('separator', { name: 'Resize library sidebar' })
  await expect(splitter).toHaveAttribute('aria-orientation', 'vertical')
  await expect(splitter).toHaveAttribute('aria-valuemin', '320')
  await expect(splitter).toHaveAttribute('aria-valuemax', '560')
  await expect(splitter).toHaveAttribute('aria-valuenow', '400')
  // Wait for the 220ms entrance slide before using absolute pointer coordinates.
  await expect.poll(async () => Math.round((await overlay.boundingBox()).x)).toBe(1040)

  const grip = await splitter.boundingBox()
  const startX = grip.x + grip.width / 2
  const y = grip.y + grip.height / 2
  await page.mouse.move(startX, y)
  await page.mouse.down()
  await page.mouse.move(startX - 100, y, { steps: 6 })
  await page.mouse.up()
  await expect(splitter).toHaveAttribute('aria-valuenow', '500')
  expect(Math.round((await overlay.boundingBox()).width)).toBe(500)

  await splitter.focus()
  await page.keyboard.press('Home')
  await expect(splitter).toHaveAttribute('aria-valuenow', '320')
  await page.keyboard.press('End')
  await expect(splitter).toHaveAttribute('aria-valuenow', '560')

  const canvas = page.locator('canvas.upper-canvas')
  await overlay.getByRole('button', { name: 'Pin sidebar' }).click()
  const pinned = page.getByRole('complementary', { name: 'Board library' })
  const dockSplitter = pinned.getByRole('separator', { name: 'Resize library sidebar' })
  await expect.poll(async () => (await canvas.boundingBox()).width).toBe(880)
  const beforeResize = await viewportTransform(page)
  await dockSplitter.focus()
  await page.keyboard.press('ArrowRight')
  await expect(dockSplitter).toHaveAttribute('aria-valuenow', '544')
  await expect.poll(async () => (await canvas.boundingBox()).width).toBe(896)
  expect((await viewportTransform(page))[4]).toBeCloseTo(beforeResize[4] + 8, 1)

  // Reserve at least 600px for drawing even when the window shrinks.
  await page.setViewportSize({ width: 1000, height: 900 })
  await expect(dockSplitter).toHaveAttribute('aria-valuemax', '400')
  await expect(dockSplitter).toHaveAttribute('aria-valuenow', '400')
  await expect.poll(async () => (await canvas.boundingBox()).width).toBe(600)

  await page.setViewportSize({ width: 390, height: 844 })
  const mobile = page.getByRole('dialog', { name: 'Board library' })
  await expect(mobile).toBeVisible()
  await expect(mobile.getByRole('separator', { name: 'Resize library sidebar' })).toHaveCount(0)
  await expect.poll(async () => Math.round((await mobile.boundingBox()).width)).toBe(390)
})

test('pin is unavailable when a usable drawing viewport cannot be reserved', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  const trigger = page.getByRole('button', { name: 'Open Board library' })
  await trigger.click()
  const modal = page.getByRole('dialog', { name: 'Board library' })
  await expect(modal.getByRole('button', { name: 'Pin sidebar' })).toBeDisabled()
  await expect(modal.getByRole('button', { name: 'Pin sidebar' })).toHaveAttribute('title', 'Pin available on wider screens')
  await expect.poll(async () => Math.round(await modal.evaluate(el => el.getBoundingClientRect().left))).toBe(0)
  const box = await modal.boundingBox()
  expect(box.x).toBe(0)
  expect(box.y).toBe(0)
  expect(box.width).toBe(390)
  expect(box.height).toBe(844)
})

test('reducing the window while pinned reverts safely to an overlay', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await page.getByRole('button', { name: 'Open Board library' }).click()
  await page.getByRole('button', { name: 'Pin sidebar' }).click()
  await expect(page.getByRole('complementary', { name: 'Board library' })).toBeVisible()
  await page.setViewportSize({ width: 768, height: 900 })
  const modal = page.getByRole('dialog', { name: 'Board library' })
  await expect(modal).toBeVisible()
  await expect(modal.getByRole('button', { name: 'Pin sidebar' })).toBeDisabled()
  await expect(modal.getByRole('button', { name: 'Close board library' })).toBeFocused()
  await expect.poll(async () => (await page.locator('canvas.upper-canvas').boundingBox()).width).toBe(768)
})

test('Board library heading is vertically centered with its icon at mobile and desktop widths', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  const selector = page.getByRole('button', { name: 'Open Board library' })

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    await selector.click()
    const dialog = page.getByRole('dialog', { name: 'Board library' })
    const heading = await dialog.getByRole('heading', { name: 'Board library' }).boundingBox()
    const icon = await dialog.locator('.board-library-heading-icon').boundingBox()
    // The sidebar and the Boards trigger use the same Library Big artwork.
    const triggerPaths = await selector.locator('svg path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))
    const headingPaths = await dialog.locator('.board-library-heading-icon svg path')
      .evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))
    expect(headingPaths).toEqual(triggerPaths)
    await expect(dialog.locator('.board-library-heading-icon svg rect')).toHaveCount(1)

    expect(heading).not.toBeNull()
    expect(icon).not.toBeNull()
    const headingCenter = heading.y + heading.height / 2
    const iconCenter = icon.y + icon.height / 2
    expect(Math.abs(headingCenter - iconCenter)).toBeLessThanOrEqual(2)
    await dialog.getByRole('button', { name: 'Close board library' }).click()
  }
})

test('storage notice explains local-only retention and expands on mobile', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.getByRole('button', { name: 'Open Board library' }).click()
    const dialog = page.getByRole('dialog', { name: 'Board library' })
    const notice = dialog.getByRole('region', { name: 'Board storage and sync' })
    await expect(notice.getByText('Saved on this device')).toBeVisible()
    await expect(notice.getByText(/No cloud sync/)).toBeVisible()
    const info = notice.getByRole('button', { name: 'About board storage and sync' })
    await expect(info).toHaveAttribute('aria-expanded', 'false')
    await info.click()
    await expect(info).toHaveAttribute('aria-expanded', 'true')
    const details = notice.getByRole('region', { name: 'Board storage details' })
    await expect(details).toContainText('in this browser')
    await expect(details).toContainText('not upload your board documents')
    await expect(details).toContainText('not appear automatically on other devices')
    await expect(details).toContainText('Local storage is not a backup')
    await info.click()
    await expect(info).toHaveAttribute('aria-expanded', 'false')
    await dialog.getByRole('button', { name: 'Close board library' }).click()
  }
})

test('omitted titles from agent and UI generate math-inspired names', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('canvas.upper-canvas')).toBeVisible()
  await expect.poll(async () => (await send(request, 'observe')).stable).toBe(true)

  const initial = (await send(request, 'boards.list')).find(board => board.isActive)
  expect(initial.title).toMatch(/^[a-z]+-[a-z]+$/)

  const agentBoard = await send(request, 'boards.create')
  expect(agentBoard.title).toMatch(/^[a-z]+-[a-z]+$/)
  const switcher = page.getByRole('button', { name: 'Open Board library' })
  await expect(switcher).toBeVisible()
  await switcher.click()

  const dialog = page.getByRole('dialog', { name: 'Board library' })
  await expect(dialog.getByRole('button', { name: `Continue with ${agentBoard.title}` })).toBeVisible()
  await dialog.getByRole('button', { name: 'New board' }).click()
  await expect.poll(async () => (await send(request, 'boards.list')).find(board => board.isActive)?.id).not.toBe(agentBoard.id)

  const current = (await send(request, 'boards.list')).find(board => board.isActive)
  expect(current.title).toMatch(/^[a-z]+-[a-z]+$/)
  await expect(dialog).toHaveCount(0)

  await send(request, 'boards.rename', { boardId: current.id, title: 'My lesson' })
  await expect.poll(async () => (await send(request, 'boards.list')).find(board => board.isActive)?.title).toBe('My lesson')
})
