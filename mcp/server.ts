// The decoder MCP over stdio, for a local Claude (started by mcp/run.sh). stdout belongs to the protocol.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createServer } from './tool'

await createServer().connect(new StdioServerTransport())
