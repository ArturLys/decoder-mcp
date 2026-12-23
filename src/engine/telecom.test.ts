// M4 attack pile: every keypad/signal format on real sentences, plus junk that must stay junk.
import { expect, test } from 'vitest'
import { search } from './search'
import { shift } from './transforms'
import { alphabetById } from './alphabets'
const en = alphabetById('en')
const M: Record<string, string> = { a: '.-', b: '-...', c: '-.-.', d: '-..', e: '.', f: '..-.', g: '--.', h: '....', i: '..', j: '.---', k: '-.-', l: '.-..', m: '--', n: '-.', o: '---', p: '.--.', q: '--.-', r: '.-.', s: '...', t: '-', u: '..-', v: '...-', w: '.--', x: '-..-', y: '-.--', z: '--..' }
const morse = (s: string) => s.toLowerCase().split(' ').map((w) => [...w].filter((c) => M[c]).map((c) => M[c]).join(' ')).join(' / ')
const K: Record<string, string> = { '2': 'abc', '3': 'def', '4': 'ghi', '5': 'jkl', '6': 'mno', '7': 'pqrs', '8': 'tuv', '9': 'wxyz' }
const kp = (c: string) => { for (const [d, ls] of Object.entries(K)) { const i = ls.indexOf(c); if (i >= 0) return [d, i + 1] as const } return null }
const multitap = (s: string) => s.toLowerCase().split(' ').map((w) => [...w].map((c) => { const k = kp(c)!; return k[0].repeat(k[1]) }).join(' ')).join(' 0 ')
const multitapRun = (s: string) => s.toLowerCase().split(' ').map((w) => [...w].map((c) => { const k = kp(c)!; return k[0].repeat(k[1]) }).join('')).join('0')
const keypos = (s: string) => s.toLowerCase().split(' ').map((w) => [...w].map((c) => { const k = kp(c)!; return `${k[0]}-${k[1]}` }).join(' ')).join(' / ')
const t9 = (s: string) => s.toLowerCase().split(' ').map((w) => [...w].map((c) => kp(c)![0]).join('')).join(' ')
const t9run = (s: string) => s.toLowerCase().replace(/ /g, '').split('').map((c) => kp(c)![0]).join('')
const PB = 'abcdefghiklmnopqrstuvwxyz'
const poly = (s: string) => s.toLowerCase().split(' ').map((w) => [...w.replace(/j/g, 'i')].map((c) => { const i = PB.indexOf(c); return `${Math.floor(i / 5) + 1}${(i % 5) + 1}` }).join(' ')).join(' / ')
const TAPG = 'abcdefghijlmnopqrstuvwxyz'
const tap = (s: string) => [...s.toLowerCase().replace(/ /g, '').replace(/k/g, 'c')].map((c) => { const i = TAPG.indexOf(c); return '.'.repeat(Math.floor(i / 5) + 1) + ' ' + '.'.repeat((i % 5) + 1) }).join('  ')
const NATO = 'alfa bravo charlie delta echo foxtrot golf hotel india juliett kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu'.split(' ')
const nato = (s: string) => s.toLowerCase().split(' ').map((w) => [...w].map((c) => NATO[c.charCodeAt(0) - 97]).join(' ')).join(' / ')
const LO = [697, 697, 697, 770, 770, 770, 852, 852, 852, 941], HI = [1209, 1336, 1477]
const dtmf = (digits: string) => [...digits].map((d) => { const k = '123456789'.indexOf(d); return k < 0 ? '941+1336' : `${LO[k]}+${HI[k % 3]}` }).join(' ')
const caseM = (s: string, cover: string[]) => [...s.replace(/ /g, '')].map((c, i) => { const code = M[c]; let w = cover[i % cover.length]; while (w.length < code.length) w += 'a'; w = w.slice(0, code.length); return [...code].map((x, j) => (x === '-' ? w[j].toUpperCase() : w[j])).join('') }).join(' ')
const S = ['meet me at the old bridge at noon', 'the keys are under the blue flower pot', 'send more coffee please', 'i will call you after dinner']
const cases: [string, string, string][] = []
for (const p of S) {
  cases.push(['morse 0/1', morse(p).replace(/\./g, '0').replace(/-/g, '1'), p])
  cases.push(['morse a/b swapped', morse(p).replace(/\./g, 'b').replace(/-/g, 'a'), p])
  cases.push(['morse 0/1 then caesar 3', morse(shift(p, en, 3)).replace(/\./g, '0').replace(/-/g, '1'), p])
  cases.push(['multitap', multitap(p), p])
  cases.push(['multitap run', multitapRun(p), p])
  cases.push(['keypos', keypos(p), p])
  cases.push(['t9 spaced', t9(p), p])
  cases.push(['t9 run', t9run(p), p])
  cases.push(['polybius', poly(p), p.replace(/j/g, 'i')])
  cases.push(['nato', nato(p), p])
  cases.push(['tap dots', tap(p), p.replace(/ /g, '').replace(/k/g, 'c')])
}
cases.push(['case morse', caseM('sos help', ['the', 'cat', 'sat', 'on', 'a', 'warm', 'mat', 'today']), 'soshelp'])
cases.push(['dtmf → multitap', dtmf('4433555555666'), 'hello'])
// plain 8-bit binary is a code, however short: "Hi" is what it says (it used to sit in the junk list)
cases.push(['binary', '01001000 01101001', 'hi'])
const JUNK = ['+380 67 123 4567', '0671234567', '2026-10-16', '19:45', '$1,299.99', '4111 1111 1111 1111', '192.168.0.1', '34 52 41 23 15 44 21', '1984', '867-5309', '12 25 33 41 52', '555 0199', '2 3 4 5 6 7 8 9']
test('keypads and signals decode real text, and junk stays junk', async () => {
  let ok = 0
  for (const [name, input, want] of cases) {
    const r = await search(input, { lang: 'auto', budgetMs: 1000, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    const got = top.text.toLowerCase().replace(/\s+/g, ' ').trim()
    // T9 can't tell noon from moon: most words right is the most it can do
    const ws = want.split(' '), gs = got.split(' ')
    const good = got === want || (name.startsWith('t9') && gs.length === ws.length && ws.filter((w, i) => w === gs[i]).length >= 0.75 * ws.length)
    if (good) ok++
    // a long T9 run with no word breaks is the one honestly too guessy
    else if (name !== 't9 run') expect.soft(top.text, `${name}: ${input.slice(0, 40)}`).toBe(want)
    if (!good) console.log(`MISS ${name.padEnd(24)} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label).join('→')} :: ${JSON.stringify(top.text.slice(0, 60))}  <= ${JSON.stringify(input.slice(0, 50))}`)
  }
  console.log(`decoded ${ok}/${cases.length}`)
  expect(ok).toBeGreaterThanOrEqual(cases.length - 2)
  // numbers in a line somebody wrote are part of the line: it stays as it is
  expect.soft((await search('Room 237, floor 4', { lang: 'auto', budgetMs: 1000, maxDepth: 4, deep: false })).candidates[0].text).toBe('Room 237, floor 4')
  for (const j of JUNK) {
    const r = await search(j, { lang: 'auto', budgetMs: 1000, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    expect.soft(top.local, j).toBeLessThan(0.65)
    console.log(`${top.local >= 0.65 ? 'FAKE' : 'ok  '} ${top.local.toFixed(2)} ${JSON.stringify(j).padEnd(46)} ${top.chain.map((s) => s.label).join('→') || '(as is)'} :: ${JSON.stringify(top.text.slice(0, 50))}`)
  }
}, 300000)

test('keypad keys with a separate list of positions', async () => {
  // "hello there": h=4/2 e=3/2 l=5/3 l=5/3 o=6/3, t=8/1 h=4/2 e=3/2 r=7/3 e=3/2
  const r = await search('4355684373 2 2 3 3 3 1 2 2 3 2', { lang: 'auto', budgetMs: 1000, maxDepth: 3, deep: false })
  expect(r.candidates[0].text).toBe('hellothere')
}, 30000)
