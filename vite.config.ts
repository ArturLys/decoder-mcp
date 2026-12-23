import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { fetchLink, gemini, instinct, type Env, type Handler } from './server/handlers'
import { mcp } from './server/mcp-http'

const ROUTES: [string, Handler][] = [
  ['/api/instinct', instinct],
  ['/api/gemini', gemini],
  ['/api/fetch', fetchLink],
  ['/api/mcp', mcp],
]

/** The same routes Vercel serves, on the dev and preview servers, so the keys stay server-side here too. */
function api(env: Env): Plugin {
  const handle = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url || '').split('?')[0]
    const route = ROUTES.find(([p]) => p === path)
    if (!route) return next()
    void route[1](req, res, env)
  }
  return {
    name: 'decoder-api',
    configureServer: (s) => void s.middlewares.use(handle),
    configurePreviewServer: (s) => void s.middlewares.use(handle),
  }
}

/** The keys in .env.local, read as written: an older key set system-wide must not win over the project's own. */
function localEnv(dir: string): Env {
  try {
    const out: Record<string, string> = {}
    for (const line of readFileSync(`${dir}/.env.local`, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/)
      if (m) out[m[1]] = m[2]
    }
    return out
  } catch {
    return {}
  }
}

/** The word lists are megabytes, and the page and each kind of worker would carry a copy: they become files of their
 *  own next to the code, which the browser fetches once for all of them. */
function sharedData(): Plugin {
  const files = new Map<string, string>()
  return {
    name: 'shared-data',
    apply: 'build',
    enforce: 'pre',
    resolveId(source) {
      const m = source.match(/\/data\/([\w-]+)\.json$/)
      if (!m) return
      const json = readFileSync(`${import.meta.dirname}/src/engine/data/${m[1]}.json`, 'utf8')
      const file = `${m[1]}-${createHash('sha256').update(json).digest('hex').slice(0, 8)}.js`
      // a string for JSON.parse loads much faster than the same thing written as code
      files.set(file, `export default JSON.parse(${JSON.stringify(JSON.stringify(JSON.parse(json)))})`)
      return { id: `./${file}`, external: true }
    },
    generateBundle() {
      for (const [file, code] of files) this.emitFile({ type: 'asset', fileName: `assets/${file}`, source: code })
    },
  }
}

export default defineConfig(({ mode }) => {
  // the folder this config is in, so it finds .env.local wherever vite was started from
  const env = { ...loadEnv(mode, import.meta.dirname, ''), ...localEnv(import.meta.dirname) }
  // the MCP route reads its key from process.env, like on Vercel
  if (env.GEMINI_API_KEY) process.env.GEMINI_API_KEY = env.GEMINI_API_KEY
  // workers are ES modules (they import the engine, language data and all)
  return { base: './', plugins: [sharedData(), react(), api(env)], worker: { format: 'es', plugins: () => [sharedData()] } }
})
