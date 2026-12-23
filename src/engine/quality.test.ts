/// <reference types="node" />
// The decoder must not lie: real sentences come back exactly, plain text stays plain,
// and junk never dresses up as a confident answer.
import { randomBytes } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { alphabetById } from './alphabets'
import { search } from './search'
import { shift } from './transforms'

const en = alphabetById('en')
const b64 = (s: string) => Buffer.from(s).toString('base64')
const hex = (s: string) => Buffer.from(s).toString('hex')
const rot = (s: string, k: number) => shift(s, en, k)
const rev = (s: string) => [...s].reverse().join('')
const vig = (s: string, key: string) => {
  let j = 0
  return s.replace(/[a-z]/gi, (c) => {
    const lo = c.toLowerCase()
    const r = String.fromCharCode(((lo.charCodeAt(0) - 97 + key.charCodeAt(j++ % key.length) - 97) % 26) + 97)
    return c === lo ? r : r.toUpperCase()
  })
}

// two- and three-letter words are left out on purpose: "fe" and "in" are just as real as "hi"
const SENTENCES = [
  'ok thanks', 'where are you', 'Call me at 5', 'I love you', 'see you tomorrow at noon',
  'The password is swordfish', 'Do you know Arabic?', 'What is the capital of Australia?',
  'Never gonna give you up, never gonna let you down.', 'Привіт, як справи?', 'Я тебе люблю',
  'Wo ist der Bahnhof?', '¿Dónde está la biblioteca?', 'こんにちは', '안녕하세요', 'مرحبا بالعالم',
  'It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness.',
]
const WRAPS: [string, (s: string) => string][] = [
  ['plain', (s) => s], ['base64', b64], ['hex', hex], ['rot13', (s) => rot(s, 13)], ['caesar 3', (s) => rot(s, 3)],
  ['base64 of rot13', (s) => b64(rot(s, 13))], ['reversed', rev], ['vigenère "key"', (s) => vig(s, 'key')],
  ['hex of base64', (s) => hex(b64(s))],
]
const JUNK: [string, string][] = [
  ['random letters', 'qzxkvjwpmfhgtlnbrdsc'],
  ['random bytes as base64', randomBytes(24).toString('base64')],
  ['an id', '3f2b8c1e-9a4d-4e7b-b1c2-5d6e7f8a9b0c'],
  ['keyboard mash', 'asdfjkl;asdfjkl'],
  ['digits', '1234567890'],
]
const opts = { lang: 'auto' as const, budgetMs: 1000, maxDepth: 4, deep: false }

describe('quality: real sentences come back exactly', () => {
  for (const p of SENTENCES)
    for (const [name, wrap] of WRAPS) {
      const input = wrap(p)
      if (name !== 'plain' && input === p) continue
      test(`${name}: ${p.slice(0, 30)}`, async () => {
        const r = await search(input, opts)
        expect(r.candidates[0].text).toBe(p)
      })
    }
})

describe('quality: junk stays unconvincing', () => {
  for (const [name, input] of JUNK)
    test(name, async () => {
      const r = await search(input, opts)
      expect(r.candidates[0].local).toBeLessThan(0.65)
    })
})

describe('quality: the guards are what hold it together', () => {
  // the chain costs used to carry this alone; now the margin (evidence.ts) keeps junk down without them too
  test('random letters never convince, and even less with the chain costs on', async () => {
    const junk = 'qzxkvjwpmfhgtlnbrdsc'
    const off = { stepEncoding: 0, stepCipher: 0, fitCost: 0 }
    const bent = await search(junk, { ...opts, guards: off })
    const kept = await search(junk, opts)
    expect(kept.candidates[0].local).toBeLessThan(0.65)
    expect(bent.candidates[0].local).toBeLessThan(0.65)
    expect(bent.candidates[0].local).toBeGreaterThan(kept.candidates[0].local)
  })
})

describe('quality: thousands of dictionary keys still do not dress up junk', () => {
  test('random short "words" stay under the bar', async () => {
    let seed = 11
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
    for (let t = 0; t < 12; t++) {
      const s = Array.from({ length: 6 + (t % 8) }, () =>
        Array.from({ length: 2 + Math.floor(rnd() * 6) }, () => String.fromCharCode(97 + Math.floor(rnd() * 26))).join(''),
      ).join(' ')
      const r = await search(s, opts)
      expect(r.candidates[0].local).toBeLessThan(0.65)
    }
  }, 60000)
})

describe('quality: keys the dictionary does not have', () => {
  test('a run-on sentence under an off-list word key comes back by climbing from a near word', async () => {
    const p = 'Ileftthespareumbrellabythebackdoorbecauseitalwaysrainswhenwewalkthedog.'
    const r = await search(vig(p, 'pebble'), opts)
    expect(r.candidates[0].text).toBe(p)
  })
})

describe('quality: overthinking loses', () => {
  test('long deep chains on random digits never land on a convincing word', async () => {
    let seed = 5
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
    for (let t = 0; t < 4; t++) {
      const digits = Array.from({ length: 11 }, () => Math.floor(rnd() * 10)).join('')
      const list = Array.from({ length: 11 }, () => 1 + Math.floor(rnd() * 3)).join(' ')
      for (const input of [digits, `${digits} ${list}`]) {
        const r = await search(input, { lang: 'auto', budgetMs: 4000, maxDepth: 9, deep: true })
        expect(r.candidates[0].local, `${input} → ${r.candidates[0].chain.map((s) => s.label).join('→')} "${r.candidates[0].text}"`).toBeLessThan(0.65)
      }
    }
  }, 120000)
})
