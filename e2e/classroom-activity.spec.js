/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { test, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { gotoBoard } from './fixtures.js'
import { getBoardState, waitForState } from './helpers/canvas.js'

const asset = name => fileURLToPath(new URL('../public/seo/examples/wrong-slope/wrong-slope-' + name + '.mathboard', import.meta.url))
const plot = state => state.objects.find(object => object.objectKind === 'plot')

async function importActivity(page, name, priorId) {
  await page.getByRole('button', { name: 'Open Board library' }).click()
  const panel = page.getByRole('dialog', { name: 'Board library' })
  const chooserEvent = page.waitForEvent('filechooser')
  await panel.getByRole('button', { name: 'Import board' }).click()
  await (await chooserEvent).setFiles(asset(name))
  await expect.poll(async () => (await getBoardState(page)).boardId, { timeout: 20000 }).not.toBe(priorId)
  await expect(panel).toHaveCount(0)
  return getBoardState(page)
}

test('real classroom files import as independent boards and retain the challenge after reopening', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const initial = await gotoBoard(page)
  const challenge = await importActivity(page, 'challenge', initial.boardId)
  expect(plot(challenge)?.plotSpec.latex).toBe('2x+1')
  expect(plot(challenge)?.mathboardId).not.toBe('challenge-graph')
  await page.screenshot({ path: testInfo.outputPath('wrong-slope-challenge.png') })

  const solution = await importActivity(page, 'solution', challenge.boardId)
  expect(plot(solution)?.plotSpec.latex).toBe('-2x+1')
  expect(plot(solution)?.plotSpec.mathWindow).toEqual(plot(challenge)?.plotSpec.mathWindow)
  await page.screenshot({ path: testInfo.outputPath('wrong-slope-solution.png') })

  const practice = await importActivity(page, 'practice', solution.boardId)
  expect(plot(practice)).toBeUndefined()
  expect(practice.objects.length).toBeGreaterThan(10)
  await page.screenshot({ path: testInfo.outputPath('wrong-slope-practice.png') })

  await page.getByRole('button', { name: 'Open Board library' }).click()
  const panel = page.getByRole('dialog', { name: 'Board library' })
  await expect(panel.getByRole('button', { name: 'Wrong Slope - Solution', exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Wrong Slope - Challenge', exact: true }).click()
  const reopened = await waitForState(page, state => state.boardId === challenge.boardId && plot(state)?.plotSpec.latex === '2x+1')
  expect(plot(reopened)?.mathboardId).toBe(plot(challenge)?.mathboardId)
})
