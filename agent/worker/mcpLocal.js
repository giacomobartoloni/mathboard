/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import mathBoardWorker from '../../worker/index.js'
import { handleMcpRequest } from './mcpTransport.js'

const LOCAL_MCP_OPTIONS = {
  route: '/mcp',
  allowedHostnames: ['localhost', '127.0.0.1'],
  allowedOriginHostnames: ['localhost', '127.0.0.1'],
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.pathname !== '/mcp') return mathBoardWorker.fetch(request, env, ctx)
    return handleMcpRequest(request, env, LOCAL_MCP_OPTIONS)
  },
}
