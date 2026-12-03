/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { renderOpenBoardCTA, renderScreenshot } from '../lib/render-components.mjs'

import { escapeHtml } from '../lib/escape-html.mjs'

// Owner-selected public educational snapshots; never use preview URLs here.
const boardShares = {
  challenge: 'https://mathboard.app/#b=u5BvQryAomirGAjU8kT46A,NN0CMFULokZelONtlvPw5uM-iUoezvs0xFR9GPBT024',
  solution: 'https://mathboard.app/#b=H214m2Kazk9O2w2Eqt0ceA,SQ7u-QQHpcOhf_YfK7zHsvERBLY6AyQuMVkA4XMkRY0',
  practice: 'https://mathboard.app/#b=KmCx63nUy0xU7B7D2aAixQ,xNU2ToG0UIyEYgZgIQ4ABFGhdHOoucZy0CGlDPZQqTM',
}
const assetRoot = '/seo/examples/wrong-slope/'
const diagram = (name, alt, caption) => renderScreenshot({
  src: assetRoot + name + '.svg', width: 640, height: 460, alt, caption,
})
const download = (name, label) => '<a href="' + assetRoot + name + '.mathboard" download>' + label + '</a>'

const boardActions = (name, label) => `<a class="button button-primary" href="${escapeHtml(boardShares[name])}">Open ${escapeHtml(label)} in MathBoard</a> ${download('wrong-slope-' + name, 'Download ' + label + ' (.mathboard)')}`

export default {
  path: '/examples/spot-the-wrong-slope/',
  lastmod: '2026-12-03',
  title: 'Spot the Wrong Slope — Negative Gradient Classroom Activity | MathBoard',
  description: 'A short secondary maths activity: find the mistake in a straight-line graph, explain negative slope, then practise with editable MathBoard files.',
  h1: 'Spot the wrong slope',
  structuredData: 'docs',
  aboutSoftware: true,
  breadcrumbs: [
    { label: 'MathBoard', href: '/' },
    { label: 'Resources', href: '/resources/' },
    { label: 'Spot the wrong slope' },
  ],
  body: `
<div class="reading-intro">
  <p class="lede">Can a graph have the right y-intercept but the wrong slope? Ask the class to decide, justify and correct a deliberately constructed mistake. This five-to-eight-minute activity works as a starter, a check for understanding or a tutoring prompt.</p>
  <p><strong>Level:</strong> secondary mathematics. <strong>Prerequisites:</strong> Cartesian coordinates, signed numbers and y = mx + b. <strong>Learning goal:</strong> distinguish slope (gradient) from the y-intercept and verify a graph using a second point.</p>
</div>
<section>
  <h2>1. Observe and predict</h2>
  <p>The target equation is <strong>y = −2x + 1</strong>. Show the graph below before opening the solution. This is a deliberately constructed teaching example, not a real pupil's work or an erroneous calculation by MathBoard.</p>
  ${diagram('challenge', 'Intentionally incorrect graph for the target y = −2x + 1. The line rises through (0, 1) and (1, 3).', 'Original teaching diagram, not a MathBoard screenshot. Both axes have equal unit spacing.')}
  <p><strong>What is wrong with the graph?</strong></p>
  <ol type="A">
    <li>The y-intercept is wrong.</li>
    <li>The sign of the slope is wrong.</li>
    <li>The line should be horizontal.</li>
    <li>Nothing is wrong.</li>
  </ol>
  <p>Give everyone time to decide individually, then ask for reasons. A correct option alone is not enough: which coordinate could test the graph?</p>
  <p class="cta-row">${boardActions('challenge', 'challenge')}</p>
</section>
<section>
  <h2>2. Test and correct</h2>
  <details>
    <summary>Reveal the worked correction</summary>
    <p><strong>Answer B:</strong> both the candidate and the target cross the y-axis at (0, 1). The candidate is the graph of y = 2x + 1, but the target has slope −2.</p>
    <p>Substituting x = 1 into the target gives y = −2(1) + 1 = −1, not 3. From (0, 1), move one unit right and two units down to reach (1, −1). Two distinct points determine a straight line.</p>
    <div class="table-wrap">
      <table>
        <thead><tr><th scope="col">x</th><th scope="col">Candidate y = 2x + 1</th><th scope="col">Target y = −2x + 1</th></tr></thead>
        <tbody><tr><td>−1</td><td>−1</td><td>3</td></tr><tr><td>0</td><td>1</td><td>1</td></tr><tr><td>1</td><td>3</td><td>−1</td></tr></tbody>
      </table>
    </div>
    ${diagram('solution', 'Correct graph descends through (0, 1) and (1, −1), with a run of plus one and rise of minus two.', 'Original teaching diagram of the corrected graph. The signed movement explains the negative gradient.')}
    <p>If a learner chose A, ask them to calculate y(0). For C, compare y(0) and y(1): a horizontal line has constant y. For D, ask them to test the point (1, 3) against the target. These are possible reasoning prompts, not observed pupil diagnoses.</p>
    <p class="cta-row">${boardActions('solution', 'teacher solution')}</p>
  </details>
</section>
<section>
  <h2>3. Transfer: try y = −3x + 2</h2>
  <p>Ask learners to predict the intercept and direction, calculate y(1), then draw and justify the line. The practice board has a numbered plane and a prompt, without a plotted answer.</p>
  <p class="cta-row">${boardActions('practice', 'practice')}</p>
  <details>
    <summary>Check the practice answer</summary>
    <p>The y-intercept is (0, 2). The slope is −3, so move one unit right and three units down to (1, −1). The line descends from left to right. As an extension, its x-intercept is 2/3.</p>
  </details>
</section>
<section>
  <h2>Teacher notes: run the activity on your whiteboard</h2>
  <ol>
    <li><strong>Prepare (before class):</strong> open the challenge in MathBoard using the link above, or download the three files separately and import the challenge using Board Library → Import board. Finish any current edit before switching. Opening a shared board or importing a file creates an independent editable local copy in a supported version. Keep the downloaded originals as a fallback.</li>
    <li><strong>Predict (1 minute):</strong> show only the challenge; have learners write or say an option and an explanation. Do not display the teacher solution yet.</li>
    <li><strong>Discuss (1–2 minutes):</strong> compare explanations, test x = 0 and x = 1 and invite a learner to annotate the graph.</li>
    <li><strong>Correct (2 minutes):</strong> select the Graph object, open its edit dialog and change 2x + 1 to −2x + 1. Keep the existing graph bounds. Update the accompanying labels to indicate the correction. Alternatively open the separate solution board. The constructed mismatch is in the challenge, not the graph renderer.</li>
    <li><strong>Transfer (2 minutes):</strong> open the practice board, mark the points with Pen or Shapes, and explain the signed movement. Use the same unit spacing and the worked answer to check.</li>
  </ol>
  <p>Use a MathBoard version that supports Board Library file import and editable Graph objects. If your version does not, recreate the example manually using the <a href="/examples/graph-linear-function/">straight-line graph guide</a>. Test the files, theme, zoom and screen legibility before the lesson; direct touch or pen input depends on the display and browser. See the <a href="/interactive-whiteboard/">interactive classroom setup guide</a>.</p>
  <p>Saved boards are local to the browser profile. Export a copy of your adapted board if you need to transfer or retain it, and keep the original files. Avoid identifiable pupil data on shared devices. These files contain original teaching material, not student submissions; they are part of the open-source MathBoard repository.</p>
  <p class="cta-row">${renderOpenBoardCTA({ placement: 'wrong-slope-activity' })} <a class="button" href="/examples/graph-linear-function/">Review the graphing basics</a></p>
</section>
  `,
}
