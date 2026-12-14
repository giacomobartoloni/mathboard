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
import { selectShape } from './helpers/board.js';
import { canvasBox, waitForState } from './helpers/canvas.js';

for (const [tool, x2, y2, expectedDegrees] of [
  ['Line', 460, 225, 15],
  ['Arrow', 400, 80, -45],
]) {
  test(`Shift snaps a new ${tool} to ${expectedDegrees} degrees`, async ({ page }) => {
    await gotoBoard(page);
    await selectShape(page, tool);
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 320, box.y + 180);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    try {
      await page.mouse.move(box.x + x2, box.y + y2, { steps: 12 });
      await page.mouse.up();
    } finally {
      await page.keyboard.up('Shift');
    }
    await waitForState(page, s => s.objects.length === 1);
    const scene = await page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard());
    const shape = scene.objects[0];
    expect(shape.type).toBe(tool.toLowerCase());
    expect(shape.x1).toBeCloseTo(320, 0);
    expect(shape.y1).toBeCloseTo(180, 0);
    const dx = shape.x2 - shape.x1;
    const dy = shape.y2 - shape.y1;
    expect(Math.atan2(dy, dx) * 180 / Math.PI).toBeCloseTo(expectedDegrees, 0);
    expect(Math.hypot(dx, dy)).toBeCloseTo(Math.hypot(x2 - 320, y2 - 180), 0);
  });
}
