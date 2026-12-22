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

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { delimiter, join } from 'node:path'

const script = fileURLToPath(new URL('../tools/mcp-publish-to-registry.mjs', import.meta.url))

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'mathboard-publish-'))
  mkdirSync(join(root, 'tools'))
  mkdirSync(join(root, 'bin'))
  copyFileSync(script, join(root, 'tools/mcp-publish-to-registry.mjs'))

  writeFileSync(join(root, 'package.json'), '{"name":"mathboard","version":"1.16.0"}\n')
  writeFileSync(join(root, 'remote-mcp-server.json'), JSON.stringify({
    name: 'app.mathboard/mathboard',
    version: '1.16.0',
    remotes: [{ type: 'streamable-http', url: 'https://mcp.mathboard.app/mcp' }]
  }, null, 2) + '\n')

  const log = join(root, 'publisher.log')

  if (process.platform === 'win32') {
    const runner = join(root, 'bin/publisher-stub.mjs')
    const stub = join(root, 'bin/mcp-publisher.cmd')

    writeFileSync(runner, `
import { appendFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n')
`)

    writeFileSync(stub, `@echo off\r\nnode "%~dp0publisher-stub.mjs" %*\r\n`)
  } else {
    const stub = join(root, 'bin/mcp-publisher')
    writeFileSync(stub, '#!/bin/sh\nprintf "%s\\n" "$*" >> "' + log + '"\n')
    chmodSync(stub, 0o755)
  }

  return { root, log }
}

function run(root, ...args) {
  const env = { ...process.env }
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH'

  env[pathKey] = join(root, 'bin') + delimiter + env[pathKey]

  return spawnSync(process.execPath, [join(root, 'tools/mcp-publish-to-registry.mjs'), ...args], {
    encoding: 'utf8',
    env
  })
}

test('validates then publishes the record and forwards publish flags', () => {
  const { root, log } = fixture()
  try {
    const result = run(root, '--no-preflight', '--skip-existing')
    assert.equal(result.status, 0, result.stderr)
    const calls = readFileSync(log, 'utf8').trim().split('\n')
    const recordPath = realpathSync(join(root, 'remote-mcp-server.json'))
    assert.equal(calls[0], 'validate ' + recordPath)
    assert.equal(calls[1], 'publish ' + recordPath + ' --skip-existing')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('refuses to publish when the record version differs from package.json', () => {
  const { root, log } = fixture()
  try {
    writeFileSync(join(root, 'package.json'), '{"name":"mathboard","version":"1.17.0"}\n')
    const result = run(root, '--no-preflight')
    assert.equal(result.status, 1)
    assert.match(result.stderr, /does not match package\.json/)
    assert.equal(existsSync(log), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
