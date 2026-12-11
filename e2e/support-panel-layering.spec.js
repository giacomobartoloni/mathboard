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

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`About covers the board switcher at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await gotoBoard(page)
    const switcher = page.getByRole('button', { name: 'Open Board library' })
    await expect(switcher).toBeVisible()
    const analyticsCredit = page.getByRole('link', { name: 'Simple Analytics' })
    await expect(analyticsCredit).toHaveCount(0)
    await page.getByRole('button', { name: 'About' }).click()
    const overlay = page.locator('.support-panel .modal-overlay')
    await expect(overlay).toBeVisible()
    await expect(analyticsCredit).toBeVisible()
    await expect(analyticsCredit).toHaveAttribute('href', 'https://www.simpleanalytics.com/')
    await expect(analyticsCredit.locator('svg')).toBeVisible()

    const legalLinks = overlay.locator('.legal-links a')
    await expect(legalLinks).toHaveCount(4)
    const terms = overlay.getByRole('link', { name: 'Terms of Service' })
    await expect(terms).toBeVisible()
    await expect(terms).toHaveAttribute('href', '/terms-of-service.html')
    await expect(terms).toHaveAttribute('target', '_blank')
    const linkRows = await legalLinks.evaluateAll((links) =>
      links.map((link) => Math.round(link.getBoundingClientRect().top)))
    expect(new Set(linkRows).size).toBeLessThan(3)

    const switcherBox = await switcher.boundingBox()
    const hitIsAbout = await page.evaluate(({ x, y }) =>
      Boolean(document.elementFromPoint(x, y)?.closest('.modal-overlay')),
    { x: switcherBox.x + switcherBox.width / 2, y: switcherBox.y + switcherBox.height / 2 })
    expect(hitIsAbout).toBe(true)
  })
}

test('About and view controls align until the narrow layout needs a second row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoBoard(page)
  const about = page.getByRole('button', { name: 'About', exact: true })
  const supportPanel = page.locator('.support-panel')
  const zoomPanel = page.getByRole('toolbar', { name: 'Board view and history' })
  const label = about.getByText('About', { exact: true })

  for (const width of [1440, 769, 768, 640, 601, 600, 390, 320, 601, 769]) {
    await test.step(`Viewport width ${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 })
      await expect(about).toBeVisible()
      await expect(zoomPanel).toBeVisible()
      if (width <= 768) {
        await expect(label).toBeHidden()
      } else {
        await expect(label).toBeVisible()
      }

      const support = await supportPanel.boundingBox()
      const zoom = await zoomPanel.boundingBox()
      if (width <= 600) {
        expect(support.y + support.height).toBeLessThan(zoom.y)
      } else {
        expect(Math.abs(support.y + support.height - zoom.y - zoom.height)).toBeLessThan(1)
        expect(zoom.x + zoom.width).toBeLessThan(support.x)
      }
    })
  }
})
