/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { constants, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const mode = process.argv[2]
const args = process.argv.slice(3)
const skipBuild = args.length === 1 && args[0] === '--skip-build'
const hostOrigin = 'http://127.0.0.1:8787'
const viewerOrigin = 'http://127.0.0.1:8788'
const require = createRequire(import.meta.url)

function packageBin(packageName, name) {
  const manifest = require.resolve(`${packageName}/package.json`)
  return resolve(dirname(manifest), require(manifest).bin[name])
}

function build(script) {
  const args = ['run', script]
  const command = process.env.npm_execpath
    ? [process.execPath, [process.env.npm_execpath, ...args]]
    : process.platform === 'win32'
      ? [process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd', ...args]]
      : ['npm', args]
  const result = spawnSync(command[0], command[1], { cwd: root, stdio: 'inherit' })
  if (result.error) process.stderr.write(`Could not start npm: ${result.error.message}\n`)
  if (result.status !== 0) process.exit(result.status || 1)
}

if (!['dev', 'protocol', 'e2e'].includes(mode) || (args.length && (!skipBuild || mode !== 'e2e'))) {
  process.stderr.write('Usage: node agent/tools/mcp-local.mjs <dev|protocol|e2e> [--skip-build (e2e only)]\n')
  process.exit(2)
}

// CI can reuse the local-only build produced by the protocol suite.
if (!skipBuild) build('build:mcp-local')

// The external-sandbox browser regression exercises the actual remote-only build.
if (mode === 'e2e' && !skipBuild) build('build:mcp')

const persistence = mkdtempSync(join(tmpdir(), 'mathboard-mcp-local-'))
const children = []
let stopping = false
let shutdownRequested = false
let resolveShutdown
const shutdownSignal = new Promise(resolveSignal => { resolveShutdown = resolveSignal })

function requestShutdown(signal) {
  shutdownRequested = true
  if (mode !== 'dev' && !process.exitCode) process.exitCode = 128 + constants.signals[signal]
  resolveShutdown()
}

process.on('SIGINT', requestShutdown)
process.on('SIGTERM', requestShutdown)

function start(command, args) {
  const child = spawn(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' },
  })
  // Settle even on spawn failure, which can occur before readiness awaits.
  child.exitPromise = new Promise(resolveExit => {
    const finish = outcome => {
      if (child.outcome) return
      child.outcome = outcome
      resolveExit(outcome)
    }
    child.once('error', error => finish({ code: null, signal: null, error }))
    child.once('exit', (code, signal) => finish({ code, signal }))
  })
  children.push(child)
  return child
}

async function waitForHttp(url, timeoutMs = 30000) {
  const expires = Date.now() + timeoutMs
  while (Date.now() < expires) {
    if (shutdownRequested) return
    if (children.some(child => child.outcome)) throw new Error('A local service stopped before becoming ready.')
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch { /* The local service is still starting. */ }
    await new Promise(resolveWait => setTimeout(resolveWait, 100))
  }
  throw new Error(`Local service did not become ready: ${new URL(url).pathname}`)
}

async function stopChild(child) {
  if (!child || child.outcome) return
  child.kill('SIGTERM')
  let timer
  try {
    const finished = await Promise.race([
      child.exitPromise.then(() => true),
      new Promise(resolveWait => { timer = setTimeout(() => resolveWait(false), 3000) }),
    ])
    if (!finished) {
      child.kill('SIGKILL')
      await child.exitPromise
    }
  } finally {
    clearTimeout(timer)
  }
}

async function cleanup() {
  if (stopping) return
  stopping = true
  try {
    const outcomes = await Promise.allSettled(children.reverse().map(stopChild))
    if (outcomes.some(outcome => outcome.status === 'rejected')) {
      process.stderr.write('A local service could not be stopped cleanly.\n')
      process.exitCode = 1
    }
  } finally {
    try {
      rmSync(persistence, { recursive: true, force: true })
    } finally {
      process.off('SIGINT', requestShutdown)
      process.off('SIGTERM', requestShutdown)
    }
  }
}

try {
  start(process.execPath, [
    packageBin('wrangler', 'wrangler'), 'dev', '--config', 'tests/integration/wrangler.mcp-local.json', '--local',
    '--persist-to', join(persistence, 'r2'), '--ip', '127.0.0.1', '--port', '8787',
    '--log-level', 'error', '--show-interactive-dev-session=false',
  ])
  start(process.execPath, ['agent/tools/mcp-viewer-server.mjs'])
  await waitForHttp(`${hostOrigin}/mcp/dev-host.html`)
  await waitForHttp(`${viewerOrigin}/mcp/viewer.html`)

  if (!shutdownRequested) {
    if (mode === 'dev') {
      process.stdout.write(`Local development host: ${hostOrigin}/mcp/dev-host.html\n`)
      process.stdout.write('Local stateless MCP endpoint: http://127.0.0.1:8787/mcp\n')
      process.stdout.write('Press Ctrl-C to stop both local services and remove the temporary R2 state.\n')
      await Promise.race([shutdownSignal, ...children.map(child => child.exitPromise)])
      if (!shutdownRequested) throw new Error('A local service stopped unexpectedly.')
    } else {
      const testArgs = mode === 'protocol'
        ? ['--test', 'tests/integration/remoteMcpProtocol.test.js']
        : [packageBin('@playwright/test', 'playwright'), 'test', '--config', 'agent/playwright.mcp.config.js']
      const testProcess = start(process.execPath, testArgs)
      const outcome = await Promise.race([
        testProcess.exitPromise,
        shutdownSignal.then(() => null),
      ])
      if (outcome && outcome.code !== 0) {
        if (outcome.error) process.stderr.write('The local test process could not start.\n')
        process.exitCode = outcome.code || 1
      }
    }
  }
} catch (error) {
  if (!shutdownRequested) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
} finally {
  await cleanup()
}
