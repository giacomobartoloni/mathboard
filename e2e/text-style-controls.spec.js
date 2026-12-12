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

import { test, expect } from '@playwright/test';
import { gotoBoard } from './fixtures.js';
import { selectTool, clickUndo, clickRedo } from './helpers/board.js';
import { clickOnCanvas, getBoardState, waitForState } from './helpers/canvas.js';

test('text font and size controls produce history-safe semantic text updates', async ({ page }) => {
  await gotoBoard(page);
  await selectTool(page, 'Text');
  await clickOnCanvas(page, { x: 340, y: 575 });
  const input = page.locator('textarea').first();
  await expect(input).toBeAttached();
  await input.fill('vector');
  await page.keyboard.press('Escape');
  await waitForState(page, s => s.objects.some(o => o.text === 'vector'));
  await selectTool(page, 'Select');
  // The newly committed IText can remain selected; clicking it again opens
  // native Fabric text editing, which intentionally hides formatting controls.
  await clickOnCanvas(page, { x: 650, y: 180 });
  await clickOnCanvas(page, { x: 360, y: 595 });
  const family = page.getByRole('combobox', { name: 'Text font family' });
  const size = page.getByRole('combobox', { name: 'Text font size' });
  await expect(family).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Selection actions' })).toBeInViewport({ ratio: 1 });
  await family.selectOption('serif');
  await size.selectOption('48');
  const readText = () => page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard().objects[0]);
  const styled = { text: 'vector', fontFamily: 'serif', fontSize: 48 };
  await expect.poll(readText).toMatchObject(styled);
  expect((await getBoardState(page)).history.tipType).toBe('modify');
  await clickUndo(page);
  await expect.poll(readText).toMatchObject({ ...styled, fontSize: 32 });
  await clickRedo(page);
  await expect.poll(readText).toMatchObject(styled);
  await page.evaluate(() => window.__MATHBOARD_E2E__.flushPersistence());
  await page.reload();
  await page.waitForFunction(() => window.__MATHBOARD_E2E__?.getState()?.boardId);
  await expect.poll(readText).toMatchObject(styled);
});

for (const width of [320, 375]) {
  test(`text controls stay accessible above the history toolbar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 568 });
    await gotoBoard(page);
    await page.evaluate(() => window.__MATHBOARD_E2E__.createObjects([{
      type: 'text', text: 'Hi', left: innerWidth - 70, top: innerHeight - 100,
      fontFamily: 'Times New Roman', fontSize: 35,
    }]));
    await page.keyboard.press('ControlOrMeta+A');

    const family = page.getByRole('combobox', { name: 'Text font family' });
    const size = page.getByRole('combobox', { name: 'Text font size' });
    await expect(family).toHaveValue('Times New Roman');
    await expect(size).toHaveValue('35');
    // selectOption alone does not detect another toolbar intercepting taps.
    await family.click({ trial: true });
    await size.click({ trial: true });
  });
}
