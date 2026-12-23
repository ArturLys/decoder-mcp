// The page's three server routes, shared by the Vite dev server and the Vercel functions:
// /api/instinct and /api/gemini add the keys so they never reach the browser, /api/fetch reads a link.
// When DECODER_TOKEN is set (it is on Vercel), every route wants it, or anyone could spend the keys.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { askGeminiServer, callInstinct } from './google'

export interface Env {
  GEMINI_API_KEY?: string
  DECODER_TOKEN?: string
}
export type Handler = (req: IncomingMessage, res: ServerResponse, env: Env) => Promise<void>

/** The access key, from `Authorization: Bearer …`, `x-decoder-key` or `?key=` (connectors that can't set headers). */
export function tokenOf(req: IncomingMessage): string {
  const auth = String(req.headers.authorization || '')
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim()
  const h = req.headers['x-decoder-key']
  if (h) return String(h).trim()
  return new URL(req.url || '/', 'http://x').searchParams.get('key')?.trim() || ''
}

/** True when the request may go on; otherwise answers 401 itself. */
export function allowed(req: IncomingMessage, res: ServerResponse, env: Env): boolean {
  const want = env.DECODER_TOKEN?.trim()
  if (!want || tokenOf(req) === want) return true
  send(res, 401, { error: { message: 'access key missing or wrong (Advanced → Access key)' } })
  return false
}

export function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}

export async function readBody(req: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of req) body += chunk
  return body
}

export const instinct: Handler = async (req, res, env) => {
  if (req.method !== 'POST') return send(res, 405, { error: { message: 'POST only' } })
  if (!allowed(req, res, env)) return
  const key = env.GEMINI_API_KEY?.trim()
  if (!key) return send(res, 500, { error: { message: 'GEMINI_API_KEY is not set on the server' } })
  try {
    const r = await callInstinct(key, JSON.parse(await readBody(req)))
    send(res, r.status, r.json ?? { error: { message: `Decision 2 answered ${r.status}` } })
  } catch (e) {
    send(res, 502, { error: { message: String(e) } })
  }
}

export const gemini: Handler = async (req, res, env) => {
  if (req.method !== 'POST') return send(res, 405, { error: { message: 'POST only' } })
  if (!allowed(req, res, env)) return
  const key = env.GEMINI_API_KEY?.trim()
  if (!key) return send(res, 500, { error: { message: 'GEMINI_API_KEY is not set on the server' } })
  try {
    const r = await askGeminiServer(key, JSON.parse(await readBody(req)))
    send(res, r.status, r.json && typeof r.json === 'object' ? { ...r.json, modelUsed: r.model } : r.json)
  } catch (e) {
    send(res, 502, { error: { message: String(e) } })
  }
}

/** /api/fetch?url=… → the bytes of a pasted link, so the page can look inside images and files. */
export const fetchLink: Handler = async (req, res, env) => {
  if (!allowed(req, res, env)) return
  try {
    const url = new URL(req.url || '/', 'http://x').searchParams.get('url') || ''
    if (!/^https?:\/\//.test(url)) throw new Error('only http(s) links')
    const r = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'follow' })
    const bytes = Buffer.from(await r.arrayBuffer())
    // Vercel caps a function's answer at 4.5 MB, and base64 grows it by a third
    const cap = process.env.VERCEL ? 3e6 : 25e6
    if (bytes.length > cap) throw new Error(`over ${cap / 1e6} MB`)
    send(res, r.ok ? 200 : 502, { status: r.status, type: r.headers.get('content-type') || '', base64: bytes.toString('base64') })
  } catch (e) {
    send(res, 502, { error: { message: String(e) } })
  }
}
