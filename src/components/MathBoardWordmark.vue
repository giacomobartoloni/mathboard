<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
  <span class="logo">MathBoard</span>
</template>

<style>
.logo {
  flex: 0 0 auto;
  margin-right: auto;
  font-family: 'Satisfy', cursive;
  font-size: 24px;
  line-height: normal;
  white-space: nowrap;
  color: whitesmoke;
  background-color: rgb(61, 61, 61);
  border-radius: 8px;
  padding: 8px 15px;
  border: tan 4px solid;
  /* Render Satisfy at its final size instead of scaling a composited layer. */
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15),
              0 2px 4px rgba(0, 0, 0, 0.1);
}

@media (max-width: 600px) {
  .logo { border-radius: 5px; }
}

@media (max-width: 360px) {
  .logo { font-size: 20px; padding: 7px 10px; }
}
</style>
