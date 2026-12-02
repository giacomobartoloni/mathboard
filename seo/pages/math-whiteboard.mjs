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

import {
  renderOpenBoardCTA,
  renderScreenshot,
} from '../lib/render-components.mjs'
import { MATH_WHITEBOARD_ALTERNATES } from './localized-math-whiteboards.mjs'

export default {
  lastmod: '2026-12-02',
  path: '/math-whiteboard/',
  alternates: MATH_WHITEBOARD_ALTERNATES,
  title: 'MathBoard — Free Online Whiteboard for Math',
  description:
    'A browser-based whiteboard for math: draw freehand, write text, add LaTeX formulas, use shapes, and switch between light, dark, and chalkboard themes.',
  h1: 'A whiteboard built for math',
  h1InBody: true,
  ogImage: '/og-image.png',
  structuredData: 'software-application',
  breadcrumbs: [
    { label: 'MathBoard', href: '/' },
    { label: 'Resources', href: '/resources/' },
    { label: 'Math whiteboard' },
  ],
  body: `
    <div class="site-hero site-hero--with-art">
      <div>
        <p class="editorial-eyebrow">MathBoard / The whiteboard</p>
        <h1>A whiteboard built for math</h1>
        <p class="lede">
          MathBoard combines freehand drawing, text, shapes, and LaTeX formulas on one canvas. It runs in the browser and is free and open source.
        </p>
        <p class="cta-row">${renderOpenBoardCTA({ placement: 'math-whiteboard-hero' })}
          <a class="button" href="/download/">Download desktop beta</a></p>
      </div>
      ${renderScreenshot({
        src: '/og-image.png',
        alt: 'Illustration of the MathBoard logo over graph paper with mathematical drawings and formulas',
        eager: true,
        caption: 'Illustration of MathBoard’s math-first canvas.',
      })}
    </div>
    <section>
      <h2>What you can do</h2>
      <ul>
        <li>Draw freehand with the pen tool</li>
        <li>Add and edit text</li>
        <li>Insert LaTeX formulas with a live preview (KaTeX)</li>
        <li>Draw rectangles, circles, and lines</li>
        <li>Select, pan, zoom, undo, and redo</li>
        <li>Switch board themes: light, dark, and chalkboard</li>
      </ul>
    </section>
    <section>
      <h2>Why a math-specific whiteboard?</h2>
      <p>
        You can sketch a diagram and drop in a rendered formula without leaving the canvas.
        Formulas stay editable: select one and open it again in the Formula tool.
        Themes include a chalkboard surface when you want that look for teaching or notes.
        Nothing to install — open the board in a browser.
      </p>
    </section>
    <section>
      <h2>Related</h2>
      <ul>
        <li><a href="/download/">Desktop beta downloads</a> — macOS, Windows and Linux</li>
        <li><a href="/interactive-whiteboard/">Interactive whiteboard for maths teaching</a> — classroom display setup and a teaching activity</li>
        <li><a href="/latex-whiteboard/">LaTeX whiteboard</a> — formula workflow and examples</li>
        <li><a href="/examples/graph-linear-function/">Graph a linear function</a> — a worked example with slope, intercept and a manual drawing walkthrough</li>
        <li><a href="/docs/keyboard-shortcuts/">Keyboard shortcuts</a></li>
        <li><a href="/open-source-math-whiteboard/">Open-source details</a></li>
        <li><a href="https://github.com/giacomobartoloni/mathboard">GitHub repository</a></li>
      </ul>
    </section>
  `,
}
