// M7 attack pile: keys restarting per line or word, Beaufort, Porta, autokey, progressive shifts,
// a plain running Vigenère that must still be read as one, and controls that must stay as they are.
import { expect, test } from 'vitest'
import { search } from './search'

const L = 'abcdefghijklmnopqrstuvwxyz'
const enc = (t: string, f: (c: number, i: number, word: number) => number, restart?: RegExp) => {
  let i = 0
  let w = 0
  let prevLetter = true
  return [...t]
    .map((ch) => {
      if (restart && restart.test(ch)) i = 0
      const lo = ch.toLowerCase()
      const c = L.indexOf(lo)
      if (c < 0) {
        if (prevLetter) w++
        prevLetter = false
        return ch
      }
      prevLetter = true
      const d = L[(((f(c, i++, w) % 26) + 26) % 26)]
      return ch === lo ? d : d.toUpperCase()
    })
    .join('')
}
const key = (k: string) => [...k].map((c) => L.indexOf(c))
const vig = (t: string, k: string, restart?: RegExp) => enc(t, (c, i) => c + key(k)[i % k.length], restart)
const beau = (t: string, k: string) => enc(t, (c, i) => key(k)[i % k.length] - c)
const porta = (t: string, k: string) => enc(t, (c, i) => { const s = key(k)[i % k.length] >> 1; return c < 13 ? ((c + s) % 13) + 13 : (c - 13 - s + 13) % 13 })
const autokey = (t: string, primer: string) => {
  const p = [...t.toLowerCase()].map((c) => L.indexOf(c)).filter((c) => c >= 0)
  const ks = [...key(primer), ...p]
  return enc(t, (c, i) => c + ks[i])
}
const prog = (t: string, start: number, step: number, unit: 'letter' | 'word') => enc(t, (c, i, w) => c + start + step * (unit === 'letter' ? i : w))

const LINES = 'Bring two blankets for the trip\nThe cabin gets cold after midnight\nWe will leave before the sun comes up\nCall me if the car will not start'
const P = 'The old clock in the hallway stopped at seven last night and nobody noticed until breakfast, when my sister asked why the coffee tasted like yesterday.'
const S = 'Leave the spare key under the third flower pot by the gate'
const cases: [string, string, string][] = [
  ['vigenère restarting per line', vig(LINES, 'lamp', /\n/), LINES],
  ['vigenère restarting per word', vig(S, 'ox', / /), S],
  ['beaufort running', beau(P, 'garden'), P],
  ['porta running', porta(P, 'castle'), P],
  ['autokey', autokey(P, 'river'), P],
  ['trithemius by letter', prog(S, 0, 1, 'letter'), S],
  ['progressive by word', prog(P, 3, 2, 'word'), P],
  ['plain vigenère still vigenère', vig(P, 'harbor'), P],
]
const CONTROLS = [P, LINES, 'Running late, save me a seat!', 'qzxkvjwpmfhgtlnbrdsc wpxl']

test('several-alphabet ciphers come back exactly; controls stay', async () => {
  let ok = 0
  for (const [name, input, want] of cases) {
    const r = await search(input, { lang: 'auto', budgetMs: 2500, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    const good = top.text === want
    if (good) ok++
    expect.soft(top.text, name).toBe(want)
    console.log(`${good ? 'OK  ' : 'MISS'} ${name.padEnd(32)} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label + (s.detail ? `[${s.detail.slice(0, 44)}]` : '')).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`)
  }
  console.log(`decoded ${ok}/${cases.length}`)
  for (const c of CONTROLS) {
    const r = await search(c, { lang: 'auto', budgetMs: 2500, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    if (top.chain.length) expect.soft(top.local, c).toBeLessThan(0.65)
    else expect.soft(top.text).toBe(c)
    console.log(`CTRL ${top.chain.length ? 'CHANGED' : 'kept   '} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`)
  }
}, 600000)
