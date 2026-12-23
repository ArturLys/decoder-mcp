import { defineConfig } from 'vitest/config'

// on its own, so testing the engine doesn't load the page's server and the MCP with it
export default defineConfig({ test: { include: ['src/**/*.test.ts'], testTimeout: 30000 } })
