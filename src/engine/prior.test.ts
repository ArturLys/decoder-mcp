import { afterEach, describe, expect, test } from 'vitest'
import { batchLines } from './batch'
import { settingsForSeconds } from './budget'
import { decode } from './decode'
import { setGeminiTransport } from './gemini'
import { chainPrior, type PriorStep } from './prior'
import { analyze, charSanity, tagShape } from './score'
import type { Candidate } from './search'

const E = (id: string, detail?: string): PriorStep => ({ id, kind: 'encoding', detail })
const C = (id: string): PriorStep => ({ id, kind: 'cipher' })

describe('chain prior', () => {
  test('common chains are cheap, a cipher between encodings and a legacy charset are not', () => {
    expect(chainPrior([E('base64')]).cost).toBe(0)
    expect(chainPrior([E('base64'), E('compressed')]).cost).toBeLessThan(0.01)
    expect(chainPrior([C('caesar'), E('base64')]).cost).toBeLessThan(0.02)
    expect(chainPrior([E('base64'), C('atbash'), E('base64', 'windows-1251')]).cost).toBeGreaterThan(0.7)
    expect(chainPrior([E('base64', 'windows-1251')]).cost).toBeGreaterThan(0.1)
  })
  test('only a short exact decode lifts, and never through a legacy charset', () => {
    expect(chainPrior([E('base64')]).lift).toBeGreaterThan(0)
    expect(chainPrior([E('hex'), E('base64')]).lift).toBeGreaterThan(0)
    expect(chainPrior([E('base64', 'koi8-r')]).lift).toBe(0)
    expect(chainPrior([C('atbash'), C('reverse')]).lift).toBe(0)
    expect(chainPrior([C('caesar')]).lift).toBe(0)
  })
})

describe('character sanity', () => {
  test('mojibake and wrong-alphabet letters are hammered', () => {
    for (const junk of ['иЎ“', 'Ўк7з', 'ÃÂ¤ð', 'abcЖ'.repeat(2)]) expect(analyze(junk).score, junk).toBeLessThan(0.15)
  })
  test('clean foreign text keeps its letters', () => {
    for (const t of ['Привіт, як справи? Зустрінемось завтра біля школи.', 'Встреча переносится на пятницу.', 'Ça va? Où est l’hôtel?', 'Grüße aus München', '明日の会議は午後三時からです。'])
      expect(charSanity(t), t).toBe(1)
  })
  test('tags read as plausible by shape alone, soup does not', () => {
    for (const t of ['lvl352', 'hp100', 'x2', 'room42', 'v1.2.3', 'user_07', 'R2D2', 'noob99']) expect(tagShape(t), t).toBeGreaterThan(0)
    for (const t of ['bHZsMzUy', 'a1b2c3d4', '6c766c333532', 'Vmh0LM5', 'xqzvbnmw42', 'lvl352!?']) expect(tagShape(t), t).toBe(0)
  })
})

const run = async (input: string, seconds: number) => {
  const s = settingsForSeconds(seconds)
  s.instinct.enabled = false
  s.gemini.enabled = false
  s.gemini.batch = false
  return decode(input, 'auto', s, () => {})
}

describe('one clean common decode beats letter shuffles', () => {
  test.each([1, 3])('bHZsMzUy is lvl352, convincingly, at %i s', async (seconds) => {
    const r = await run('bHZsMzUy', seconds)
    expect(r.results[0].text).toBe('lvl352')
    expect(r.results[0].chain.map((s) => s.id)).toEqual(['base64'])
    expect(r.confident).toBe(true)
  }, 30000)

  test('short tags in Base64, hex and Base32 come back first; junk stays unconvincing', async () => {
    const b32 = (t: string) => {
      const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
      let bits = ''
      for (const b of Buffer.from(t)) bits += b.toString(2).padStart(8, '0')
      let o = ''
      for (let i = 0; i < bits.length; i += 5) o += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
      return o.padEnd(Math.ceil(o.length / 8) * 8, '=')
    }
    const enc = [(t: string) => Buffer.from(t).toString('base64'), (t: string) => Buffer.from(t).toString('hex'), b32]
    let first = 0
    let n = 0
    for (const tag of ['hp100', 'room42', 'v1.2.3', 'user_07', 'xp9000', 'Level_3', 'R2D2', 'x2'])
      for (const f of enc) {
        const r = await run(f(tag), 0.5)
        const rank = r.results.findIndex((c) => c.text === tag)
        expect(rank, `${tag} ${f(tag)}`).toBeGreaterThanOrEqual(0)
        expect(rank, `${tag} ${f(tag)}`).toBeLessThan(10)
        if (rank === 0) first++
        n++
      }
    expect(first).toBeGreaterThanOrEqual(n - 2)
    for (const junk of ['mEyK/A==', 'rIfe6hM=', 'BxKs7M+9EA==', 'akzXmVq3lmaSPBY=', 'pDyNQolM', '413a7e64', 'bee6df2e3e570c']) {
      const r = await run(junk, 0.5)
      expect(r.confident && r.results[0].chain.length > 0, `${junk} -> ${r.results[0]?.text}`).toBe(false)
    }
  }, 120000)
})

describe('batch judge (Gemini, one prompt)', () => {
  afterEach(() => setGeminiTransport(async () => ({ ok: false, status: 500, json: null })))
  const reply = (o: object) => ({ ok: true, status: 200, json: { candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] } })

  test('lines are deduped, numbered and capped', () => {
    const c = (text: string): Candidate => ({ text, chain: [{ id: 'base64', label: 'Base64' }], local: 0, raw: 0, penalty: 0, dues: 0, keys: 0, margin: 0, lang: null, script: null })
    const lines = batchLines([c('Hello'), c('hello!'), c('x2'), ...Array.from({ length: 900 }, (_, i) => c(`junk${i}`))], 500)
    expect(lines.length).toBe(500)
    expect(lines[0].line).toBe('c1 | Base64 | "Hello"')
    expect(lines[1].cand.text).toBe('x2')
  })

  test('one call over the whole pool; its pick is lifted, a made-up id is ignored', async () => {
    let calls = 0
    let lines = 0
    let pickId = ''
    setGeminiTransport(async (body) => {
      calls++
      const ls = body.prompt.split('\n').filter((l) => /^c\d+ \| /.test(l))
      lines = ls.length
      pickId = ls.find((l) => l.endsWith('"kV#q"'))?.split(' ')[0] ?? 'c1'
      return reply({ picks: [{ id: 'c99999', confidence: 1 }, { id: pickId, confidence: 0.95 }] })
    })
    const s = settingsForSeconds(1)
    s.instinct.enabled = false
    s.gemini.enabled = false
    // "kV#q" in Base64: nothing the scorer trusts (a symbol, odd case), but the judge picks it
    const r = await decode(Buffer.from('kV#q').toString('base64'), 'auto', s, () => {})
    expect(calls).toBe(1)
    expect(lines).toBeGreaterThan(1)
    expect(lines).toBeLessThanOrEqual(500)
    expect(r.batch?.[0]?.text).toBe('kV#q')
    expect(r.results[0].text).toBe('kV#q')
    expect(r.results[0].picked).toBe(0.95)
  }, 30000)

  test('not asked when the local scorer is already sure', async () => {
    let calls = 0
    setGeminiTransport(async () => (calls++, reply({ picks: [] })))
    const s = settingsForSeconds(1)
    s.instinct.enabled = false
    s.gemini.enabled = false
    const r = await decode('bHZsMzUy', 'auto', s, () => {})
    expect(r.confident).toBe(true)
    expect(calls).toBe(0)
  }, 30000)
})

describe('flash-lite races flash', () => {
  const realFetch = globalThis.fetch
  afterEach(() => void (globalThis.fetch = realFetch))
  const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
  const answer = (t: string) => ({ candidates: [{ content: { parts: [{ text: t }] } }] })
  /** flash-lite answers after `liteMs`; flash streams its first word after `firstMs`, the rest 50 ms later */
  const fake = (liteMs: number, firstMs: number) =>
    (async (url: string, init?: { signal?: AbortSignal }) => {
      if (!String(url).includes('stream')) {
        await sleep(liteMs)
        if (init?.signal?.aborted) throw new Error('aborted')
        return new Response(JSON.stringify(answer('{"picks":[{"id":"c1","confidence":0.5}]}')))
      }
      const enc = new TextEncoder()
      const body = new ReadableStream({
        async start(ctl) {
          await sleep(firstMs)
          ctl.enqueue(enc.encode(`data: ${JSON.stringify(answer('{"picks":'))}\n\n`))
          await sleep(50)
          ctl.enqueue(enc.encode(`data: ${JSON.stringify(answer('[{"id":"c2","confidence":0.9}]}'))}\n\n`))
          ctl.close()
        },
      })
      return new Response(body)
    }) as unknown as typeof fetch

  test('flash-lite wins when it is done before flash starts; flash wins once it has started', async () => {
    const { raceGemini, GEMINI_LITE, GEMINI_FLASH } = await import('../../server/google')
    const body = { system: 's', prompt: 'p', thinking: 'low', race: true }
    globalThis.fetch = fake(20, 200)
    const a = await raceGemini('test-key', body)
    expect(a.model).toBe(GEMINI_LITE)
    globalThis.fetch = fake(300, 20)
    const b = await raceGemini('test-key', body)
    expect(b.model).toBe(GEMINI_FLASH)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((b.json as any).candidates[0].content.parts[0].text).toBe('{"picks":[{"id":"c2","confidence":0.9}]}')
  })
})
