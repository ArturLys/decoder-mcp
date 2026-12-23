/// <reference types="node" />
import { describe, expect, test } from 'vitest'
import { search } from './search'
import { shift } from './transforms'
import { alphabetById } from './alphabets'

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
const hex = (s: string) => Buffer.from(s, 'utf8').toString('hex')
const rot = (s: string, k: number) => shift(s, alphabetById('en'), k)
const vig = (s: string, key: string) => {
  let j = 0
  return s.replace(/[a-z]/gi, (c) => {
    const lo = c.toLowerCase()
    const k = key.charCodeAt(j++ % key.length) - 97
    const r = String.fromCharCode(((lo.charCodeAt(0) - 97 + k) % 26) + 97)
    return c === lo ? r : r.toUpperCase()
  })
}

const PLAIN = 'Meet me at the old bridge after midnight and bring the map'
const LONG =
  'It was a bright cold day in April and the clocks were striking thirteen. Winston Smith, his chin nuzzled into his breast in an effort to escape the vile wind, slipped quickly through the glass doors of Victory Mansions.'

const cases: [string, string, string][] = [
  ['arabic hex', 'd9 87 d9 84 20 d8 aa d8 b9 d8 b1 d9 81 20 d8 a7 d9 84 d8 b9 d8 b1 d8 a8 d9 8a d8 a9 3f', 'هل تعرف العربية?'],
  ['base64', b64(PLAIN), PLAIN],
  ['rot13', rot(PLAIN, 13), PLAIN],
  ['caesar 7', rot(PLAIN, 7), PLAIN],
  ['base64 of rot13', b64(rot(PLAIN, 13)), PLAIN],
  ['rot13 of base64', rot(b64(PLAIN), 13), PLAIN],
  ['hex of base64', hex(b64(PLAIN)), PLAIN],
  ['reversed base64', [...b64(PLAIN)].reverse().join(''), PLAIN],
  ['vigenere lemon', vig(LONG, 'lemon'), LONG],
  ['vigenere no spaces', vig(LONG.replace(/[^a-z]/gi, '').toLowerCase(), 'secretkey'), LONG.replace(/[^a-z]/gi, '').toLowerCase()],
  ['morse', '.... . .-.. .-.. --- / .-- --- .-. .-.. -..', 'hello world'],
  ['binary', [...Buffer.from('hi there friend')].map((b) => b.toString(2).padStart(8, '0')).join(' '), 'hi there friend'],
  ['ukrainian caesar', shift('привіт як справи у тебе сьогодні', alphabetById('uk'), 5), 'привіт як справи у тебе сьогодні'],
  ['url', encodeURIComponent('こんにちは、元気ですか'), 'こんにちは、元気ですか'],
  ['plain stays', PLAIN, PLAIN],
]

describe('decoder engine', () => {
  for (const [name, input, want] of cases) {
    test(name, async () => {
      const r = await search(input, { lang: 'auto', budgetMs: 1000, maxDepth: 4, deep: false })
      const top = r.candidates[0]
      console.log(name.padEnd(20), top.local.toFixed(2), `${Math.round(r.ms)}ms`, r.tried, top.chain.map((s) => s.label + (s.detail ? `(${s.detail})` : '')).join(' → '))
      expect(top.text).toBe(want)
    })
  }
})
