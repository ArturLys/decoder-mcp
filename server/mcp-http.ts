// The decoder MCP over Streamable HTTP, stateless: every POST gets a fresh server and transport, answered
// as plain JSON. Served at /api/mcp by Vercel and by the dev server. Wants DECODER_TOKEN when it's set.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createServer } from '../mcp/tool'
import { allowed, readBody, send, type Handler } from './handlers'

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null })

export const mcp: Handler = async (req, res, env) => {
  if (!allowed(req, res, env)) return
  // no sessions to stream to or close: only POST means anything here
  if (req.method !== 'POST') return send(res, 405, rpcError(-32000, 'POST only: this MCP server is stateless'))
  let body: unknown
  try {
    body = JSON.parse(await readBody(req))
  } catch {
    return send(res, 400, rpcError(-32700, 'body is not JSON'))
  }
  const server = createServer()
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => {
    void transport.close()
    void server.close()
  })
  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, body)
  } catch (e) {
    if (!res.headersSent) send(res, 500, rpcError(-32603, String(e)))
  }
}
