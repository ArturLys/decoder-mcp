// Encodings attack pile: real sentences under every new encoding (alone and under a cipher), and
// plain words, names, numbers and junk that must not be "decoded".
import { gzipSync, zlibSync } from 'fflate'
import { expect, test } from 'vitest'
import { search } from './search'

const S = 'Pick up some milk on the way home'
const W = 'the garden gate is unlocked'
const a1 = (t: string, sep = '-', gap = ' ') => t.split(' ').map((w) => [...w].map((c) => c.charCodeAt(0) - 96).join(sep)).join(gap)
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const big = (t: string, alpha: string) => { let n = BigInt('0x' + Buffer.from(t).toString('hex')); let o = ''; const b = BigInt(alpha.length); while (n > 0n) { o = alpha[Number(n % b)] + o; n /= b } return o }
const a85 = (t: string) => { const b = Buffer.from(t); let o = ''; for (let i = 0; i < b.length; i += 4) { const chunk = [...b.subarray(i, i + 4)]; const pad = 4 - chunk.length; while (chunk.length < 4) chunk.push(0); let n = ((chunk[0] << 24) >>> 0) + (chunk[1] << 16) + (chunk[2] << 8) + chunk[3]; const d: string[] = []; for (let k = 0; k < 5; k++) { d.unshift(String.fromCharCode(33 + (n % 85))); n = Math.floor(n / 85) } o += d.join('').slice(0, 5 - pad) } return '<~' + o + '~>' }
const roman = (n: number) => { const m: [number, string][] = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let o = ''; for (const [v, s] of m) while (n >= v) (o += s), (n -= v); return o }
const BR: Record<string, number[]> = { a: [1], b: [1, 2], c: [1, 4], d: [1, 4, 5], e: [1, 5], f: [1, 2, 4], g: [1, 2, 4, 5], h: [1, 2, 5], i: [2, 4], j: [2, 4, 5], k: [1, 3], l: [1, 2, 3], m: [1, 3, 4], n: [1, 3, 4, 5], o: [1, 3, 5], p: [1, 2, 3, 4], q: [1, 2, 3, 4, 5], r: [1, 2, 3, 5], s: [2, 3, 4], t: [2, 3, 4, 5], u: [1, 3, 6], v: [1, 2, 3, 6], w: [2, 4, 5, 6], x: [1, 3, 4, 6], y: [1, 3, 4, 5, 6], z: [1, 3, 5, 6] }
const braille = (t: string) => [...t].map((c) => (c === ' ' ? '⠀' : String.fromCharCode(0x2800 + BR[c].reduce((b, d) => b | (1 << (d - 1)), 0)))).join('')
const leet = (t: string) => t.replace(/a/g, '4').replace(/e/g, '3').replace(/o/g, '0').replace(/t/g, '7').replace(/s/g, '5')
const bf = (t: string) => [...t].map((c) => '+'.repeat(c.charCodeAt(0)) + '.>').join('')
const uu = (t: string) => { const b = Buffer.from(t); let line = String.fromCharCode(32 + b.length); for (let i = 0; i < b.length; i += 3) { const [x, y = 0, z = 0] = b.subarray(i, i + 3); for (const v of [x >> 2, ((x & 3) << 4) | (y >> 4), ((y & 15) << 2) | (z >> 6), z & 63]) line += v ? String.fromCharCode(32 + v) : '`' } return `begin 644 note.txt\n${line}\n\`\nend` }
const zw = (cover: string, t: string) => cover.slice(0, 2) + [...Buffer.from(t)].map((b) => b.toString(2).padStart(8, '0')).join('').replace(/0/g, '​').replace(/1/g, '‌') + cover.slice(2)
const rot13 = (t: string) => t.replace(/[a-z]/gi, (c) => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b) })

const cases: [string, string, string][] = [
  ['a1z26 dashes', a1(W), W],
  ['a1z26 slashes', a1(W, ' ', ' / '), W],
  ['a1z26 then rot13 (letters rot13 first)', a1(rot13(W)), W],
  ['base58', big(S, B58), S],
  ['base62', big(S, '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'), S],
  ['ascii85', a85(S), S],
  ['gzip in base64', Buffer.from(gzipSync(Buffer.from(S))).toString('base64'), S],
  ['zlib in base64', Buffer.from(zlibSync(Buffer.from(S))).toString('base64'), S],
  ['roman → a1z26', W.split(' ')[0].split('').map((c) => roman(c.charCodeAt(0) - 96)).join(' '), 'the'],
  ['braille', braille(W), W],
  ['leetspeak', leet(W), W],
  ['brainfuck', bf('hi there'), 'hi there'],
  ['uuencode', uu(S), S],
  ['zero-width', zw('Nice weather today', 'meet at noon'), 'meet at noon'],
  ['roman words split by slashes', 'XX VIII V / VII I XVIII IV V XIV', 'the garden'],
  ['heavy leetspeak', '7h3 7r41n 15 l473 4641n', 'the train is late again'],
  ['atbash then reversed', [...'Gsv kozm xszmtvw. Dzrg zg gsv xlimvi.'].reverse().join(''), 'The plan changed. Wait at the corner.'],
  ['punycode', 'We booked a flat through xn--mnchen-3ya.de for the weekend', 'We booked a flat through münchen.de for the weekend'],
]
const CONTROLS = ['December', 'Mississippi', 'Hello world', 'Running late, save me a seat!', '1984', '12 25 33 41 52', 'MMXXVI', 'Brainstorm session at ten', '4 years and 3 months']

test('new encodings decode real text; ordinary words and numbers are left alone', async () => {
  let ok = 0
  for (const [name, input, want] of cases) {
    const r = await search(input, { lang: 'auto', budgetMs: 1500, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    const good = top.text.trim() === want
    if (good) ok++
    expect.soft(top.text.trim(), name).toBe(want)
    console.log(`${good ? 'OK  ' : 'MISS'} ${name.padEnd(36)} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`)
  }
  console.log(`decoded ${ok}/${cases.length}`)
  for (const c of CONTROLS) {
    const r = await search(c, { lang: 'auto', budgetMs: 1500, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    if (top.chain.length) expect.soft(top.local, `${c} → ${top.chain.map((s) => s.label).join('→')} "${top.text}"`).toBeLessThan(0.65)
    console.log(`CTRL ${top.chain.length ? 'CHANGED' : 'kept   '} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label).join('→')} :: ${JSON.stringify(top.text.slice(0, 40))}  <= ${c}`)
  }
}, 600000)
