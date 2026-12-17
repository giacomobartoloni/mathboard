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
import { getTextEditor } from './helpers/text.js';

test('text font and size controls produce history-safe semantic text updates', async ({ page }) => {
  await gotoBoard(page);
  await selectTool(page, 'Text');
  await clickOnCanvas(page, { x: 340, y: 575 });
  const editor = getTextEditor(page);
  await expect(editor).toBeAttached();
  await editor.fill('vector');
  await page.keyboard.press('Escape');
  await waitForState(page, s => s.objects.some(o => o.text === 'vector'));
  await selectTool(page, 'Select');
  // Clear the created text's selection before selecting it for contextual formatting.
  await clickOnCanvas(page, { x: 650, y: 180 });
  await clickOnCanvas(page, { x: 360, y: 595 });
  const formatting = page.getByRole('group', { name: 'Text formatting' });
  await expect(formatting).toBeInViewport({ ratio: 1 });
  const panel = await formatting.boundingBox();
  expect(panel.x + panel.width / 2).toBeCloseTo(page.viewportSize().width / 2, 0);
  expect(panel.y).toBeLessThan(60);
  await formatting.getByRole('button', { name: 'Serif', exact: true }).click();
  await formatting.getByRole('button', { name: 'L (48 px)' }).click();
  const readText = () => page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard().objects[0]);
  const styled = { text: 'vector', fontFamily: 'serif', fontSize: 48 };
  await expect.poll(readText).toMatchObject(styled);
  expect((await getBoardState(page)).history.tipType).toBe('replace');
  await clickUndo(page);
  await expect.poll(readText).toMatchObject({ ...styled, fontSize: 32 });
  await clickRedo(page);
  await expect.poll(readText).toMatchObject(styled);
  await page.evaluate(() => window.__MATHBOARD_E2E__.flushPersistence());
  await page.reload();
  await page.waitForFunction(() => window.__MATHBOARD_E2E__?.getState()?.boardId);
  await expect.poll(readText).toMatchObject(styled);
});

test('text formatting buttons use the same hover feedback as drawing tools', async ({ page }) => {
  await gotoBoard(page);
  await selectTool(page, 'Text');

  const formatting = page.getByRole('group', { name: 'Text formatting' });
  const sizeButton = formatting.getByRole('button', { name: 'XL (64 px)' });
  const panButton = page.getByRole('toolbar', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Pan' });
  const readHoverStyle = button => button.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      offsetY: new DOMMatrixReadOnly(style.transform).m42,
    };
  });
  const expectedHoverColor = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--hover-bg');
    return context.fillStyle;
  });

  await panButton.hover();
  const toolHover = { backgroundColor: expectedHoverColor, offsetY: -1 };
  await expect.poll(() => readHoverStyle(panButton)).toEqual(toolHover);

  await sizeButton.hover();
  await expect.poll(() => readHoverStyle(sizeButton)).toEqual(toolHover);
});

test('Mono applies to the whole selected object including previously styled characters', async ({ page }) => {
  await gotoBoard(page);
  await selectTool(page, 'Text');
  await clickOnCanvas(page, { x: 340, y: 300 });
  const editor = getTextEditor(page);
  await editor.fill('dedewd');
  await editor.selectText();
  const formatting = page.getByRole('group', { name: 'Text formatting' });
  await formatting.getByRole('button', { name: 'Serif', exact: true }).click();
  await formatting.getByRole('button', { name: 'Bold', exact: true }).click();
  await formatting.getByRole('button', { name: 'Done' }).click();
  await waitForState(page, state => state.objects.some(object => object.text === 'dedewd'));
  await selectTool(page, 'Select');
  await clickOnCanvas(page, { x: 360, y: 315 });
  const readText = () => page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard().objects[0]);
  const original = await readText();
  expect(original.textDocument.document.content[0].content[0].marks).toContainEqual({
    type: 'textStyle', attrs: { fontFamily: 'serif' },
  });
  await formatting.getByRole('button', { name: 'Mono', exact: true }).click();
  await expect.poll(readText).toMatchObject({ fontFamily: 'monospace' });
  expect((await readText()).textDocument.document.content[0].content[0].marks).toEqual([{ type: 'bold' }]);
  await clickUndo(page);
  await expect.poll(readText).toMatchObject({ textDocument: original.textDocument });
});

test('font and size controls style only the selected text range', async ({ page }) => {
  await gotoBoard(page);
  await selectTool(page, 'Text');
  await clickOnCanvas(page, { x: 340, y: 300 });
  const editor = getTextEditor(page);
  await expect(editor).toBeAttached();
  await editor.fill('Plain styled');
  await editor.evaluate(element => {
    const text = element.querySelector('p').firstChild;
    const start = text.textContent.indexOf('styled');
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + 'styled'.length);
    const selection = element.ownerDocument.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expect.poll(() => editor.evaluate(element => element.ownerDocument.getSelection().toString())).toBe('styled');

  const formatting = page.getByRole('group', { name: 'Text formatting' });
  await formatting.getByRole('button', { name: 'Serif', exact: true }).click();
  await expect(formatting.getByRole('button', { name: 'Serif', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await formatting.getByRole('button', { name: 'XL (64 px)' }).click();
  await expect(formatting.getByRole('button', { name: 'XL (64 px)' })).toHaveAttribute('aria-pressed', 'true');

  await editor.evaluate(element => {
    const textNodes = [];
    const walker = document.createTreeWalker(element.querySelector('p'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    const range = document.createRange();
    range.setStart(textNodes[0], 0);
    range.setEnd(textNodes.at(-1), textNodes.at(-1).textContent.length);
    const selection = element.ownerDocument.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expect.poll(() => editor.evaluate(element => element.ownerDocument.getSelection().toString())).toBe('Plain styled');
  await expect(formatting.getByText('Mixed', { exact: true })).toHaveCount(2);
  await formatting.getByRole('button', { name: 'Mono', exact: true }).click();
  await formatting.getByRole('button', { name: 'Done', exact: true }).click();

  await waitForState(page, current => current.objects.some(object => object.text === 'Plain styled'));
  const object = await page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard().objects
    .find(item => item.text === 'Plain styled'));
  const nodes = object.textDocument.document.content[0].content
  const styled = nodes.find(node => node.type === 'text' && node.text.includes('styled'))
  const plain = nodes.find(node => node.type === 'text' && node.text.includes('Plain'))
  expect(object.fontFamily).toBe('Arial')
  expect(object.fontSize).toBe(32)
  expect(plain.marks).toContainEqual({
    type: 'textStyle', attrs: { fontFamily: 'monospace' },
  })
  expect(styled.marks).toContainEqual({
    type: 'textStyle', attrs: { fontFamily: 'monospace', fontSize: 64 },
  })

  await page.evaluate(() => window.__MATHBOARD_E2E__.flushPersistence());
  await page.reload();
  await page.waitForFunction(() => window.__MATHBOARD_E2E__?.getState()?.boardId);
  const persisted = await page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard().objects
    .find(item => item.text === 'Plain styled'));
  expect(persisted.textDocument).toEqual(object.textDocument);

  await selectTool(page, 'Select');
  await clickOnCanvas(page, { x: persisted.left + 20, y: persisted.top + 10, clickCount: 2 });
  const reopenedEditor = getTextEditor(page);
  await expect(reopenedEditor.locator('span').first()).toHaveCSS('font-family', 'monospace');
  const editorHtml = await reopenedEditor.evaluate(element => element.innerHTML);
  expect(editorHtml).toContain('font-size: 64px');
  await page.keyboard.press('ArrowRight');
  await formatting.getByRole('button', { name: 'Serif', exact: true }).click();
  await expect(reopenedEditor.locator('p')).toHaveCSS('font-family', 'serif');
  const largeText = reopenedEditor.locator('span').filter({ hasText: 'styled' });
  await expect(largeText).toHaveCSS('font-family', 'serif');
  await expect(largeText).toHaveCSS('font-size', '64px');
  await page.keyboard.press('Escape');
});

for (const [width, height] of [[320, 568], [375, 667], [900, 400]]) {
  test(`text controls stay accessible at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await gotoBoard(page);
    await page.evaluate(() => window.__MATHBOARD_E2E__.createObjects([{
      type: 'text', text: 'Hi', left: innerWidth - 70, top: innerHeight - 100,
      fontFamily: 'Times New Roman', fontSize: 35,
    }]));
    await page.keyboard.press('ControlOrMeta+A');

    const formatting = page.getByRole('group', { name: 'Text formatting' });
    await expect(formatting).toBeInViewport({ ratio: 1 });
    await expect(formatting.getByText('Times New Roman', { exact: true })).toBeVisible();
    await expect(formatting.getByText('35 px', { exact: true })).toBeVisible();
    await formatting.getByRole('button', { name: 'Serif', exact: true }).click({ trial: true });
    await formatting.getByRole('button', { name: 'XL (64 px)' }).click({ trial: true });
  });
}

test('a failed style update keeps the committed font selected and allows retry', async ({ page }) => {
  await gotoBoard(page);
  await page.evaluate(() => window.__MATHBOARD_E2E__.createObjects(
    [{ type: 'text', text: 'Vector', left: 320, top: 220, fontFamily: 'Arial' }],
    { select: true },
  ));
  const sans = page.getByRole('button', { name: 'Sans', exact: true });
  const serif = page.getByRole('button', { name: 'Serif', exact: true });
  await expect(sans).toHaveAttribute('aria-pressed', 'true');
  const before = (await getBoardState(page)).history;
  expect(await page.evaluate(() => window.__MATHBOARD_E2E__.failNextDocumentChange())).toBe(true);
  const failure = page.waitForEvent('console', {
    predicate: message => message.text().includes('Text formatting failed'),
  });
  await serif.click();
  await failure;

  const storedFont = () => page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard().objects[0].fontFamily);
  await expect(sans).toHaveAttribute('aria-pressed', 'true');
  expect(await storedFont()).toBe('Arial');
  expect((await getBoardState(page)).history).toEqual(before);

  await serif.press('Space');
  await expect(serif).toHaveAttribute('aria-pressed', 'true');
  expect(await storedFont()).toBe('serif');
  expect((await getBoardState(page)).history.length).toBe(before.length + 1);
});

test('Text tool sets creation defaults independently of selected text', async ({ page }) => {
  await gotoBoard(page);
  const formatting = page.getByRole('group', { name: 'Text formatting' });
  await expect(formatting).toHaveCount(0);
  await selectTool(page, 'Text');
  const serif = formatting.getByRole('button', { name: 'Serif', exact: true });
  const large = formatting.getByRole('button', { name: 'L (48 px)' });
  const before = (await getBoardState(page)).history;
  await serif.click();
  await large.click();
  expect((await getBoardState(page)).history).toEqual(before);

  await clickOnCanvas(page, { x: 340, y: 240 });
  await getTextEditor(page).fill('Styled before creation');
  await page.keyboard.press('Escape');
  const readText = () => page.evaluate(() => window.__MATHBOARD_E2E__.observeBoard().objects[0]);
  await expect.poll(readText).toMatchObject({ fontFamily: 'serif', fontSize: 48 });
  await clickOnCanvas(page, { x: 750, y: 175 });
  await clickOnCanvas(page, { x: 365, y: 270 });
  await formatting.getByRole('button', { name: 'Mono', exact: true }).click();
  await expect.poll(readText).toMatchObject({ fontFamily: 'monospace', fontSize: 48 });

  await selectTool(page, 'Text');
  await expect(serif).toHaveAttribute('aria-pressed', 'true');
  await expect(large).toHaveAttribute('aria-pressed', 'true');
});

test('Text creation remains reachable on a compact touch viewport', async ({ browser }) => {
  const page = await browser.newPage({
    viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true,
  });
  try {
    await gotoBoard(page);
    const tools = page.getByRole('toolbar', { name: 'Drawing tools' });
    await tools.getByRole('button', { name: 'Text', exact: true }).tap();
    const formatting = page.getByRole('group', { name: 'Text formatting' });
    await expect(formatting).toBeInViewport({ ratio: 1 });
    const history = await page.getByRole('toolbar', { name: 'Board view and history' }).boundingBox();
    const strip = await formatting.boundingBox();
    expect(strip.y + strip.height).toBeLessThan(history.y);
    await formatting.getByRole('button', { name: 'Serif', exact: true }).tap();

    const canvas = page.locator('canvas.upper-canvas');
    await canvas.tap({ position: { x: 120, y: 210 } });
    const editor = getTextEditor(page);
    await expect(editor).toBeAttached();
    await expect(formatting).toBeVisible();
    await editor.fill('Board note');
    await page.keyboard.press('Escape');
    await waitForState(page, state => state.objects.some(object => object.text === 'Board note'));

    await canvas.tap({ position: { x: 255, y: 170 } });
    await canvas.tap({ position: { x: 146, y: 232 } });
    await expect(formatting).toBeVisible();
    await expect(formatting.getByRole('button', { name: 'Serif', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
    await tools.getByRole('button', { name: 'Pen', exact: true }).tap();
    await expect(formatting).toBeHidden();
  } finally {
    await page.close();
  }
});

for (const [width, height] of [[320, 720], [375, 667]]) {
  test(`formatting shares the About row at ${width}×${height}`, async ({ browser }) => {
    const page = await browser.newPage({
      viewport: { width, height }, isMobile: true, hasTouch: true,
    });
    try {
      await gotoBoard(page);
      await page.getByRole('button', { name: 'Text', exact: true }).tap();
      const formatting = page.getByRole('group', { name: 'Text formatting' });
      await expect(formatting).toBeInViewport({ ratio: 1 });
      const color = await page.getByRole('img', { name: 'Pen color' }).boundingBox();
      const strip = await formatting.boundingBox();
      expect(strip.x).toBeCloseTo(12, 0);
      expect(color.y + color.height).toBeLessThan(strip.y);
      const about = page.getByRole('button', { name: 'About', exact: true });
      const button = await about.boundingBox();
      expect(strip.x + strip.width).toBeLessThan(button.x);
      expect(strip.y).toBeLessThan(button.y + button.height);
      expect(strip.y + strip.height).toBeGreaterThan(button.y);
      await formatting.getByRole('button', { name: 'XL (64 px)' }).tap({ trial: true });
      await about.tap({ trial: true });
    } finally {
      await page.close();
    }
  });
}
