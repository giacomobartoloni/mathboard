/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { generateMcpToolSchemas } from '../agent/tools/generate-mcp-tool-schemas.mjs'

test('MCP catalog matches the current JS read descriptors and rejects unknown fields', async () => {
  const committed = JSON.parse(await readFile(new URL('../src-tauri/resources/mcp-tool-schemas.json', import.meta.url)))
  assert.deepEqual(committed, generateMcpToolSchemas())
  assert.deepEqual(committed.map(tool => tool.name), [
    'mathboard_observe', 'mathboard_measure', 'mathboard_screenshot', 'mathboard_command',
  ])
  assert.ok(committed.every(tool => tool.inputSchema.additionalProperties === false))
  const commands = committed.find(tool => tool.name === 'mathboard_command')
  assert.equal(commands.inputSchema.properties.method.enum.length, 16)
  assert.ok(commands.inputSchema.properties.method.enum.includes('boards.delete'))
  assert.ok(commands.inputSchema.properties.method.enum.includes('create'))
  assert.equal(committed[0].inputSchema.properties.detail.default, 'summary')
  assert.deepEqual(committed[1].inputSchema.required, ['id'])
  assert.deepEqual(committed[2].inputSchema.required, ['target'])
  assert.deepEqual(committed[2].inputSchema.properties.includeLogo,{type:'boolean',default:false})
})
