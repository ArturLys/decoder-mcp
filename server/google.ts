// The calls to Google, with a key: used by the server routes, by the MCP, and by the page itself when the visitor
// brings their own key. Nothing here needs Node.
import { INSTINCT_MODEL } from '../src/engine/instinct'

/** One Decisions API call with the key. Only Decision 2, whatever the page asks for. */
export async function callInstinct(key: string, body: { input: string; questions: unknown }, signal?: AbortSignal): Promise<{ ok: boolean; status: number; json: unknown }> {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: INSTINCT_MODEL, input: [{ type: 'text', text: String(body.input).slice(0, 4000) }], questions: body.questions }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
  })
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) }
}

export const GEMINI_LITE = 'gemini-flash-lite-latest'
export const GEMINI_FLASH = 'gemini-flash-latest'
const modelUrl = (model: string, stream = false) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`

export interface GeminiBody {
  system: unknown
  prompt: unknown
  thinking: unknown
  /** race flash-lite against flash (see raceGemini) */
  race?: unknown
}

const payloadOf = (body: GeminiBody) =>
  JSON.stringify({
    systemInstruction: { parts: [{ text: String(body.system) }] },
    contents: [{ role: 'user', parts: [{ text: String(body.prompt) }] }],
    generationConfig: {
      thinkingConfig: { thinkingLevel: ['low', 'medium', 'high'].includes(String(body.thinking)) ? body.thinking : 'low' },
      responseMimeType: 'application/json',
    },
  })

/** One Gemini call with the key (flash-lite unless told otherwise). */
export async function callGemini(key: string, body: GeminiBody, signal?: AbortSignal, model = GEMINI_LITE): Promise<Response> {
  const payload = payloadOf(body)
  // Google answers 503 "high demand" now and then: a couple of quick retries
  let r: Response | undefined
  for (let i = 0; i < 3; i++) {
    r = await fetch(modelUrl(model), { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: payload, signal })
    if (r.status !== 503 && r.status !== 429) break
    await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)))
  }
  return r!
}

/** A streamed call: `onFirst` fires on the first answer text (thinking doesn't count). The chunks come back
 *  joined in the shape of an ordinary generateContent reply. */
async function streamGemini(key: string, body: GeminiBody, model: string, onFirst: () => void, signal?: AbortSignal): Promise<{ status: number; json: unknown }> {
  const r = await fetch(modelUrl(model, true), {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: payloadOf(body),
    signal,
  })
  if (!r.ok || !r.body) return { status: r.status, json: await r.json().catch(() => null) }
  const reader = r.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const parts = (JSON.parse(line.slice(5)) as any)?.candidates?.[0]?.content?.parts ?? []
        for (const p of parts) {
          if (p.thought || !p.text) continue
          if (!text) onFirst()
          text += p.text
        }
      } catch {
        /* a partial or keep-alive line */
      }
    }
  }
  return { status: 200, json: { candidates: [{ content: { parts: [{ text }] } }] } }
}

/** A race: ask flash-lite and flash at once. Flash-lite's answer wins when it is complete before flash
 *  has written its first word; once flash has started, flash's answer is taken (flash-lite's only if flash
 *  fails). The reply names the model that answered (`modelUsed`). */
export function raceGemini(key: string, body: GeminiBody, signal?: AbortSignal): Promise<{ status: number; json: unknown; model: string }> {
  const flashAc = new AbortController()
  const liteAc = new AbortController()
  const link = (ac: AbortController) => (signal ? AbortSignal.any([signal, ac.signal]) : ac.signal)
  type Res = { status: number; json: unknown; model: string }
  return new Promise<Res>((resolve) => {
    let decided = false
    let flashStarted = false
    let lite: Res | null = null
    let flash: Res | null = null
    const finish = (v: Res) => {
      if (decided) return
      decided = true
      resolve(v)
    }
    const settle = () => {
      if (lite && lite.status < 300 && !flashStarted) return flashAc.abort(), finish(lite)
      if (flash && flash.status < 300) return liteAc.abort(), finish(flash)
      if (lite && flash) finish(lite.status < 300 ? lite : flash)
    }
    callGemini(key, body, link(liteAc), GEMINI_LITE)
      .then(async (r) => (lite = { status: r.status, json: await r.json().catch(() => null), model: GEMINI_LITE }))
      .catch((e) => (lite = { status: 502, json: { error: { message: String(e) } }, model: GEMINI_LITE }))
      .then(settle)
    streamGemini(key, body, GEMINI_FLASH, () => void (flashStarted = true), link(flashAc))
      .then((r) => (flash = { ...r, model: GEMINI_FLASH }))
      .catch((e) => (flash = { status: 502, json: { error: { message: String(e) } }, model: GEMINI_FLASH }))
      .then(settle)
  })
}

/** What the page and the MCP both call: the race when asked for, flash-lite alone otherwise. */
export async function askGeminiServer(key: string, body: GeminiBody, signal?: AbortSignal): Promise<{ status: number; json: unknown; model: string }> {
  if (body.race) return raceGemini(key, body, signal)
  const r = await callGemini(key, body, signal)
  return { status: r.status, json: await r.json().catch(() => null), model: GEMINI_LITE }
}

/** The page sends the prompt and a thinking level only. */
