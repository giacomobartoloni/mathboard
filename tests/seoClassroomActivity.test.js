/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderLayout } from '../seo/lib/render-layout.mjs'
import { validateRenderedHtml } from '../seo/lib/validate-pages.mjs'
import { readBoardDocumentFile } from '../src/board/persistence/readBoardDocumentFile.js'
import { validateBoardDocument } from '../src/board/persistence/schema.js'
import spotTheWrongSlope from '../seo/pages/spot-the-wrong-slope.mjs'
import resources from '../seo/pages/resources.mjs'
import graphLinearFunction from '../seo/pages/graph-linear-function.mjs'
import { interactiveWhiteboards } from '../seo/pages/interactive-whiteboards.mjs'

const root = new URL('../public/seo/examples/wrong-slope/', import.meta.url)
const names = ['challenge', 'solution', 'practice']
const load = name => readFileSync(new URL('wrong-slope-' + name + '.mathboard', root), 'utf8')

test('one activity page has a separate reveal, ordinary board CTA and all three local files', () => {
  const page = spotTheWrongSlope
  const html = renderLayout(page)
  validateRenderedHtml(page, html)
  assert.equal(page.path, '/examples/spot-the-wrong-slope/')
  assert.match(html, /<link rel="canonical" href="https:\/\/mathboard\.app\/examples\/spot-the-wrong-slope\/">/)
  assert.match(html, /Intentionally incorrect graph/)
  assert.match(html, /<details>\s*<summary>Reveal the worked correction<\/summary>/)
  assert.ok(html.includes('not a MathBoard screenshot'))
  assert.ok(html.includes('data-seo-cta="open-board"'))
  assert.ok(!html.includes('/#s='))
  assert.ok(!html.includes('workers.dev'))
  const publicShares = {
    challenge: 'https://mathboard.app/#b=u5BvQryAomirGAjU8kT46A,NN0CMFULokZelONtlvPw5uM-iUoezvs0xFR9GPBT024',
    solution: 'https://mathboard.app/#b=H214m2Kazk9O2w2Eqt0ceA,SQ7u-QQHpcOhf_YfK7zHsvERBLY6AyQuMVkA4XMkRY0',
    practice: 'https://mathboard.app/#b=KmCx63nUy0xU7B7D2aAixQ,xNU2ToG0UIyEYgZgIQ4ABFGhdHOoucZy0CGlDPZQqTM',
  }
  const publicLinks = [...html.matchAll(/href="(https:\/\/mathboard\.app\/#b=[A-Za-z0-9_-]{22},[A-Za-z0-9_-]{43})"/g)].map(match => match[1])
  assert.deepEqual(publicLinks, names.map(name => publicShares[name]))
  const correction = html.match(/<details>\s*<summary>Reveal the worked correction<\/summary>([\s\S]*?)<\/details>/)?.[1] || ''
  assert.ok(correction.includes(publicShares.solution))
  assert.ok(!correction.includes(publicShares.challenge))
  assert.ok(!correction.includes(publicShares.practice))
  for (const name of names) {
    assert.ok(html.includes('/seo/examples/wrong-slope/wrong-slope-' + name + '.mathboard" download'))
    assert.ok(load(name).length > 0)
  }
  for (const linked of [resources, graphLinearFunction, ...interactiveWhiteboards]) {
    assert.ok(linked.body.includes('href="' + page.path + '"'), linked.path)
  }
})

test('downloaded documents pass the real file reader and schema; practice has no solution plot', async () => {
  const docs = []
  for (const name of names) {
    const raw = load(name)
    const doc = await readBoardDocumentFile([{
      name: 'wrong-slope-' + name + '.mathboard',
      size: Buffer.byteLength(raw),
      text: async () => raw,
    }])
    assert.equal(validateBoardDocument(doc), doc)
    assert.equal(doc.title, 'Wrong Slope - ' + name[0].toUpperCase() + name.slice(1))
    docs.push(doc)
  }
  const [challenge, solution, practice] = docs
  const wrong = challenge.objects.filter(node => node.type === 'plot')
  const right = solution.objects.filter(node => node.type === 'plot')
  assert.equal(wrong.length, 1)
  assert.equal(right.length, 1)
  assert.equal(challenge.version, 2)
  assert.equal(solution.version, 2)
  assert.equal(wrong[0].latex, '2x+1')
  assert.equal(right[0].latex, '-2x+1')
  assert.deepEqual(wrong[0].frame, right[0].frame)
  assert.deepEqual(wrong[0].mathWindow, right[0].mathWindow)
  const { xMin, xMax, yMin, yMax } = wrong[0].mathWindow
  assert.equal(wrong[0].frame.width / (xMax - xMin), wrong[0].frame.height / (yMax - yMin))
  assert.equal(practice.version, 1)
  assert.ok(practice.objects.every(node => ['line', 'text'].includes(node.type)))
  assert.equal(practice.objects.filter(node => node.type === 'line' && node.x1 !== node.x2 && node.y1 !== node.y2).length, 0)
  assert.ok(practice.objects.some(node => node.text === 'Target: y = -3x + 2'))
  assert.ok(!practice.objects.some(node => node.text?.includes('(1, -1)')))
})

test('original diagrams use equal units and exact line endpoints', () => {
  const wrong = readFileSync(new URL('challenge.svg', root), 'utf8')
  const right = readFileSync(new URL('solution.svg', root), 'utf8')
  for (const image of [wrong, right]) {
    assert.match(image, /<title id="graph-title">/)
    assert.match(image, /<desc id="graph-desc">/)
    assert.match(image, /Equal units on both axes/)
    assert.match(image, /cx="320" cy="194"/)
  }
  assert.match(wrong, /M 215 404 L 383 68/)
  assert.match(wrong, /cx="362" cy="110"/)
  assert.match(right, /M 425 404 L 257 68/)
  assert.match(right, /cx="362" cy="278"/)
})
