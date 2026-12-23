/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

/** Read finite Fabric bounds in scene coordinates, independent of viewport zoom. */
export function measureSceneBounds(object) {
  const { left, top, width, height } = object.getBoundingRect()
  if (![left, top, width, height].every(Number.isFinite) || width < 0 || height < 0) return null
  return { left, top, width, height }
}
