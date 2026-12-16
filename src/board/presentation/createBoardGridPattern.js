/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { Pattern } from 'fabric'
import { MACRO_GRID_SIZE as GRID_SIZE } from '../geometry/gridSnap.js'

/** Create the browser-side board surface used by standalone and MCP viewers. */
export function createBoardGridPattern(theme) {
  const patternCanvas = document.createElement('canvas')
  const ctx = patternCanvas.getContext('2d')

  patternCanvas.width = GRID_SIZE
  patternCanvas.height = GRID_SIZE

  ctx.fillStyle = theme.background
  ctx.fillRect(0, 0, GRID_SIZE, GRID_SIZE)

  ctx.strokeStyle = theme.grid
  ctx.lineWidth = 1

  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(0, GRID_SIZE)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(GRID_SIZE, 0)
  ctx.stroke()

  return new Pattern({ source: patternCanvas, repeat: 'repeat' })
}
