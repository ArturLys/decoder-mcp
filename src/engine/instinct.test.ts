import { afterEach, describe, expect, it } from 'vitest'
import { settingsForSeconds } from './budget'
import { decode, skimList } from './decode'
import { linesFor, setInstinctTransport, skim, strength, type InstinctTransport } from './instinct'
import type { Candidate } from './search'
import { defaults } from './settings'

// No test talks to Google: the judge here is a stand-in that likes whatever the test tells it to
type Q = { type: string; instructions: string; criteria?: Record<string, string> }
const judge = (likes: (line: string) => number, calls: Record<string, Q>[] = []): InstinctTransport => async ({ questions }) => {
  const qs = questions as Record<string, Q>
  calls.push(qs)
  const answers = Object.fromEntries(
    Object.entries(qs).map(([k, q]) => {
      if (q.type === 'noul') return [k, { noul: likes(JSON.parse(q.instructions.slice(q.instructions.indexOf('Line: ') + 6))) }]
      const w = Object.entries(q.criteria!).map(([id, line]) => [id, id === 'no line' ? 0.05 : likes(line)] as const)
      const sum = w.reduce((a, [, x]) => a + x, 0)
      return [k, { probabilities: Object.fromEntries(w.map(([id, x]) => [id, x / sum])) }]
    }),
  )
  return { ok: true, status: 200, json: { answers, usage: { total_tokens: 100 } } }
}
const off: InstinctTransport = async () => ({ ok: false, status: 429, json: { error: { message: 'quota' } } })
afterEach(() => setInstinctTransport(off))

const cand = (text: string, local = 0.4): Candidate => ({ text, chain: [{ id: 'caesar', label: 'Caesar' }], local, raw: local, penalty: 0, dues: 0, keys: 1, margin: 2, lang: 'en', script: 'Latin' })
const LIFT = '>GNR >ZR 9>G8K9, >ZR 48=> 89 ZG+E>R*. *8EERK 89 KRG*[, @G9Z [5+K ZGE*9.'
const settings = (on = true) => {
  const b = defaults()
  b.gemini.enabled = b.gemini.batch = false
  b.instinct.enabled = on
  return settingsForSeconds(3, b)
}

describe('Instinct', () => {
  it('reads each line once, and only lines that read a little', () => {
    const lines = linesFor([cand('Open the door'), cand('OPEN THE DOOR'), cand('xqzv wkjp', 0.05), cand('Open the floor', 0.5)], 10)
    expect(lines.map((c) => c.text)).toEqual(['Open the floor', 'Open the door'])
  })

  it('votes in groups, then asks about the winners one by one', async () => {
    const calls: Record<string, Q>[] = []
    setInstinctTransport(judge((l) => (l === 'line of words 77' ? 0.9 : 0.02), calls))
    const r = await skim(Array.from({ length: 150 }, (_, i) => cand(`line of words ${i}`)), 150)
    expect(calls).toHaveLength(2)
    expect(Object.keys(calls[0])).toHaveLength(3)
    expect(Object.values(calls[1]).filter((q) => q.type === 'noul')).toHaveLength(12)
    const best = [...r.hunches].sort((a, b) => strength(b[1]) - strength(a[1]))[0]
    expect(best[0]).toBe('line of words 77')
    expect(r).toMatchObject({ lines: 150, tokens: 200 })
  })

  it('a later round reads only what is new, next to the best of the old', async () => {
    const calls: Record<string, Q>[] = []
    setInstinctTransport(judge((l) => (l === 'line of words 7' ? 0.9 : 0.02), calls))
    const read = new Map()
    const old = Array.from({ length: 40 }, (_, i) => cand(`line of words ${i}`))
    await skim(old, 100, read)
    expect((await skim(old, 100, read)).lines).toBe(0)
    expect(calls).toHaveLength(2)
    const r = await skim([...old, cand('a new line')], 100, read)
    expect(r.lines).toBe(1)
    expect(calls).toHaveLength(3)
    expect(r.hunches.get('line of words 7')!.share).toBeGreaterThan(r.hunches.get('a new line')!.share)
  })

  it('puts the reading that makes sense first, without calling it decoded', async () => {
    const alone = await decode(LIFT, 'auto', settings(false), () => {})
    expect(alone.results[0].text).toContain('the gift is haunted')
    setInstinctTransport(judge((l) => (/the lift is haunted\. dinner is ready, wash your hands/.test(l) ? 0.95 : 0.05)))
    const r = await decode(LIFT, 'auto', settings(), () => {})
    expect(r.results[0].text).toBe('take the stairs, the lift is haunted. dinner is ready, wash your hands.')
    expect(r.confident).toBe(false)
    expect(r.results[0].final).toBeLessThan(settings().good)
  }, 30000)

  it('is not asked when the answer is proven', async () => {
    const calls: Record<string, Q>[] = []
    setInstinctTransport(judge(() => 0.9, calls))
    const r = await decode('TWVldCBtZSBhdCB0aGUgb2xkIGJyaWRnZSBhdCBub29u', 'auto', settings(), () => {})
    expect(r.confident).toBe(true)
    expect(calls).toHaveLength(0)
  })

  it('what it turned down gives way, whatever the letters say', async () => {
    setInstinctTransport(judge((l) => (/behind the radio/.test(l) ? 0.95 : 0.03)))
    const r = await decode('Th cks r bhnd th rd.', 'auto', settings(), () => {})
    expect(r.results[0].text).toBe('The cookies are behind the radio.')
    expect(r.confident).toBe(false)
  }, 30000)

  it('plain text stays what it is, not a copy of it in small letters', async () => {
    setInstinctTransport(judge((l) => (/locker 306/i.test(l) ? 0.95 : 0.03)))
    const r = await decode('Locker 306, second shelf, 4 boxes.', 'auto', settings(), () => {})
    expect(r.results[0]).toMatchObject({ text: 'Locker 306, second shelf, 4 boxes.', chain: [] })
  }, 30000)

  it('likes junk sometimes: that never becomes an answer', async () => {
    setInstinctTransport(judge(() => 0.95))
    const r = await decode('qzxkvjwpmfhgtlnbrdsc wpxl', 'auto', settings(), () => {})
    expect(r.confident).toBe(false)
    expect(r.results[0].final).toBeLessThan(settings().good)
  }, 30000)

  it('out of quota: the run goes on without it and says so', async () => {
    const r = await decode(LIFT, 'auto', settings(), () => {})
    expect(r.instinctError).toBe('quota')
    expect(r.results[0].text).toContain('is haunted. dinner is ready')
  }, 30000)

  it('the list to skim: each reading once, no solver takes it over', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...cand(`the cat number ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${i}`), final: 0.4 }))
    const other = { ...cand('a plain old sentence'), chain: [{ id: 'vigenere', label: 'Vigenère' }], final: 0.2 }
    const list = skimList([...many, many[0], other], 30)
    expect(list.length).toBe(11)
    expect(list.at(-1)!.text).toBe('a plain old sentence')
  })
})
