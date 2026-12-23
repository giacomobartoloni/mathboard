/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

export async function countCanvasInk(canvas, hexColor) {
  const rgb = hexColor.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
    ?.slice(1).map(value => Number.parseInt(value, 16))
  if (!rgb) throw new Error('invalid_test_color')
  return canvas.evaluate((element, expected) => {
    const context = element.getContext('2d')
    const pixels = context.getImageData(0, 0, element.width, element.height).data
    let matches = 0
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] < 240) continue
      if (Math.abs(pixels[index] - expected[0]) <= 10
        && Math.abs(pixels[index + 1] - expected[1]) <= 10
        && Math.abs(pixels[index + 2] - expected[2]) <= 10) matches++
    }
    return matches
  }, rgb)
}
