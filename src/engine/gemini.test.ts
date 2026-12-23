import { afterEach, describe, expect, test } from 'vitest'
import { decode } from './decode'
import { setGeminiTransport } from './gemini'
import { defaults } from './settings'

const reply = (o: object) => ({ ok: true, status: 200, json: { candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] } })
const base = () => {
  const s = defaults()
  s.instinct.enabled = false
  s.gemini.batch = false
  s.search.rounds = 1
  s.search.round1Ms = 300
  return s
}
let calls = 0

describe('Gemini as the last step', () => {
  afterEach(() => (calls = 0))

  test('is not asked when brute force already decoded it', async () => {
    setGeminiTransport(async () => (calls++, reply({ answer: 'nope', method: 'x', confidence: 1 })))
    const r = await decode(Buffer.from('see you at the station tomorrow').toString('base64'), 'auto', base(), () => {})
    expect(r.confident).toBe(true)
    expect(calls).toBe(0)
  })

  test('its answer joins the candidates, paying the reasoning cost', async () => {
    setGeminiTransport(async () => (calls++, reply({ answer: 'meet me by the old mill at dawn', method: 'made-up scheme', steps: ['a'], confidence: 0.8, uses_all_input: true })))
    const r = await decode('7 12 9 3 3 14 25 1 8 21 2 4 17', 'auto', base(), () => {})
    expect(calls).toBe(1)
    const g = r.results.find((c) => c.chain[0]?.id === 'gemini')!
    expect(g.text).toBe('meet me by the old mill at dawn')
    expect(g.final).toBeCloseTo(g.raw - 0.2, 5)
    expect(r.gemini?.method).toBe('made-up scheme')
  })

  test('a null answer or a broken reply is reported, never invented', async () => {
    setGeminiTransport(async () => reply({ answer: null, method: '', confidence: 0, note: 'no leads' }))
    const r = await decode('qzxkvjwpmfhgtlnbrdsc', 'auto', base(), () => {})
    expect(r.results.some((c) => c.chain[0]?.id === 'gemini')).toBe(false)
    expect(r.gemini?.note).toBe('no leads')
    setGeminiTransport(async () => ({ ok: false, status: 503, json: { error: { message: 'busy' } } }))
    const r2 = await decode('qzxkvjwpmfhgtlnbrdsc', 'auto', base(), () => {})
    expect(r2.geminiError).toBe('busy')
  })
})
