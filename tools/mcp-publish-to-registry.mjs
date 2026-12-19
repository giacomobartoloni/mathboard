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

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const recordPath = fileURLToPath(new URL('../remote-mcp-server.json', import.meta.url))
const args = process.argv.slice(2)
const preflight = !args.includes('--no-preflight')
const publishArgs = args.filter(arg => arg !== '--no-preflight')

if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: npm run mcp:publish-to-registry -- [--no-preflight] [publish flags]')
  process.exit(0)
}

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, {
    stdio: 'inherit',
    shell: process.platform === 'win32'
  })
  if (result.error?.code === 'ENOENT') {
    console.error(command + ' not found. Install it with: brew install mcp-publisher')
    process.exit(1)
  }
  if (result.error) throw result.error
  return result.status ?? 1
}

async function liveServerVersion(url, clientVersion) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'mathboard-publish', version: clientVersion } }
    }),
    signal: AbortSignal.timeout(8000)
  })
  if (!response.ok) throw new Error('HTTP ' + response.status)
  const text = await response.text()
  const message = text.split('\n').filter(line => line.startsWith('data:'))
    .map(line => JSON.parse(line.slice(5)))
    .find(item => item.id === 1)
  return message?.result?.serverInfo?.version
}

const record = JSON.parse(readFileSync(recordPath, 'utf8'))
const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'))

if (record.version !== pkg.version) {
  console.error('remote-mcp-server.json version ' + record.version + ' does not match package.json ' + pkg.version + '. Run npm run version:set -- <version> first.')
  process.exit(1)
}

if (preflight) {
  const remote = record.remotes?.[0]
  if (remote?.url) {
    try {
      const live = await liveServerVersion(remote.url, record.version)
      if (live !== record.version) {
        console.warn('Warning: ' + remote.url + ' reports version ' + String(live) + ', record version is ' + record.version + '. Publish after deploying the matching server release.')
      }
    } catch (error) {
      console.warn('Warning: could not verify ' + remote.url + ' (' + error.message + '). Continuing.')
    }
  }
}

if (run('mcp-publisher', ['validate', recordPath]) !== 0) process.exit(1)
const status = run('mcp-publisher', ['publish', recordPath, ...publishArgs])
if (status !== 0) {
  console.error('Publishing failed. If the registry rejected the token, run mcp-publisher login dns again before retrying.')
  process.exit(status)
}
