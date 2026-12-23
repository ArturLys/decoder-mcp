/// <reference types="node" />
import { describe, expect, test } from 'vitest'
import { decode } from './decode'
import { search } from './search'
import { defaults, merge } from './settings'
import { TRANSFORMS } from './transforms'

const PLAIN = 'Meet me at the old bridge after midnight and bring the map'
const b64 = Buffer.from(PLAIN).toString('base64')
const LONG = 'It was a bright cold day in April and the clocks were striking thirteen and Winston Smith slipped quickly through the glass doors of Victory Mansions'
  .replace(/[^a-z]/gi, '').toLowerCase()
const vig = (s: string, key: string) => {
  let j = 0
  return s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + key.charCodeAt(j++ % key.length) - 97) % 26) + 97))
}

describe('settings', () => {
  test('defaults cover every module and its params', () => {
    const d = defaults()
    for (const t of TRANSFORMS) {
      expect(d.modules[t.id].on).toBe(true)
      for (const p of t.params ?? []) expect(d.modules[t.id][p.key]).toBe(p.default)
    }
    expect(d.search.round1Ms).toBe(1000)
    expect(d.instinct.lines).toBe(100)
  })

  test('merge keeps saved values, drops wrong types, fills new modules', () => {
    const m = merge({ search: { round1Ms: 300, round1Depth: 'lots' }, modules: { vigenere: { maxKey: 5 } }, junk: 1 })
    expect(m.search.round1Ms).toBe(300)
    expect(m.search.round1Depth).toBe(4)
    expect(m.modules.vigenere.maxKey).toBe(5)
    expect(m.modules.vigenere.on).toBe(true)
    expect(m.modules.base64.on).toBe(true)
    expect(merge('garbage')).toEqual(defaults())
  })

  test('a module switched off is not used', async () => {
    const s = defaults()
    s.modules.base64.on = false
    const r = await search(b64, { lang: 'auto', budgetMs: 500, maxDepth: 3, deep: false, modules: s.modules })
    expect(r.candidates[0].text).not.toBe(PLAIN)
    const on = await search(b64, { lang: 'auto', budgetMs: 500, maxDepth: 3, deep: false, modules: defaults().modules })
    expect(on.candidates[0].text).toBe(PLAIN)
  })

  test('module numbers reach the transform', async () => {
    const ct = vig(LONG, 'secretkey')
    const s = defaults()
    s.modules.vigenere.maxKey = 5
    // a keyed tableau with a nearly straight alphabet reads a Vigenère too; this is about the Vigenère knob
    s.modules.quagmire.on = false
    const short = await search(ct, { lang: 'auto', budgetMs: 800, maxDepth: 2, deep: false, modules: s.modules })
    expect(short.candidates[0].text).not.toBe(LONG)
    const full = await search(ct, { lang: 'auto', budgetMs: 800, maxDepth: 2, deep: false, modules: defaults().modules })
    expect(full.candidates[0].text).toBe(LONG)
  })

  test('runs with Instinct switched off', async () => {
    const s = defaults()
    s.instinct.enabled = false
    s.search.rounds = 1
    const r = await decode(b64, 'auto', s, () => {})
    expect(r.results[0].text).toBe(PLAIN)
    expect(r.instinctLines).toBe(0)
    expect(r.confident).toBe(true)
  })
})
