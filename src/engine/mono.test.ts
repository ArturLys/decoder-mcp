// M6 attack pile: paragraphs under substitution, affine, keyword alphabets, keyboard layouts, Al Bhed;
// a short substitution that must not be claimed, and controls that must stay as they are.
import { expect, test } from 'vitest'
import { search } from './search'
const L = 'abcdefghijklmnopqrstuvwxyz'
let seed = 42
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
const randKey = () => { const k = [...L]; for (let i = 25; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [k[i], k[j]] = [k[j], k[i]] } return k.join('') }
const sub = (t: string, key: string) => [...t].map((c) => { const lo = c.toLowerCase(); const i = L.indexOf(lo); if (i < 0) return c; const d = key[i]; return c === lo ? d : d.toUpperCase() }).join('')
const affine = (t: string, a: number, b: number) => sub(t, [...L].map((_, i) => L[(a * i + b) % 26]).join(''))
const keyed = (w: string) => { const s = new Set<string>(); let o = ''; for (const c of w + L) if (!s.has(c)) (s.add(c), (o += c)); return o }
const EN = "`1234567890-=qwertyuiop[]asdfghjkl;'zxcvbnm,./", RU = 'ё1234567890-=йцукенгшщзхъфывапролджэячсмитьбю.'
const toLayout = (t: string, from: string, to: string) => [...t].map((c) => { const i = from.indexOf(c.toLowerCase()); return i < 0 ? c : to[i] }).join('')
const AB = 'ypltavkrezgmshubxncdijfqow'
const P1 = 'My grandfather kept a small boat at the end of the lake, and every summer he would take us out before breakfast to check the nets. Most mornings there was nothing in them but weeds and one confused perch, but he never seemed to mind.'
const P2 = 'The new library opens next week with longer hours, a quiet room for studying, and a small cafe on the ground floor. Volunteers are still needed to help move the old books across the street on Saturday morning.'
const P3 = 'If you are reading this, the plan changed. Do not wait at the station. Take the late train north, get off at the second stop, and look for the green door behind the bakery.'
const S1 = 'Bring the red folder to the meeting tomorrow.'
const cases: [string, string, string][] = [
  ['substitution P1', sub(P1, randKey()), P1], ['substitution P2', sub(P2, randKey()), P2], ['substitution P3', sub(P3, randKey()), P3],
  ['substitution P3 no spaces', sub(P3.replace(/[^a-zA-Z]/g, '').toUpperCase(), randKey()), P3.replace(/[^a-zA-Z]/g, '').toUpperCase()],
  ['affine 5,8', affine(S1, 5, 8), S1], ['affine 7,3 P3', affine(P3, 7, 3), P3],
  ['keyword zebra', sub(P2, keyed('zebra')), P2], ['keyword garden short', sub(S1, keyed('garden')), S1],
  ['ru typed on en', toLayout('привет как дела у тебя сегодня', RU, EN), 'привет как дела у тебя сегодня'],
  ['en typed on ru', toLayout('hello how are you doing today', EN, RU), 'hello how are you doing today'],
  ['al bhed', sub(S1, AB), S1],
]
const SHORT = sub(S1, randKey())
const CONTROLS = [P1, P2, 'Running late, save me a seat!', 'qzxkvjwpmfhgtlnbrdsc wpxl', 'The quick tests are passing again, said nobody ever.']
test('one-alphabet ciphers come back exactly, short ones are not claimed, controls stay', async () => {
  let ok = 0
  for (const [name, input, want] of cases) {
    const r = await search(input, { lang: 'auto', budgetMs: 2000, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    const good = top.text === want
    if (good) ok++
    expect.soft(top.text, name).toBe(want)
    console.log(`${good ? 'OK  ' : 'MISS'} ${name.padEnd(28)} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label + (s.detail ? `[${s.detail.slice(0, 30)}]` : '')).join('→')} :: ${JSON.stringify(top.text.slice(0, 60))}`)
  }
  console.log(`decoded ${ok}/${cases.length}`)
  const sh = await search(SHORT, { lang: 'auto', budgetMs: 2000, maxDepth: 4, deep: false })
  // 37 letters under a random alphabet: the word shapes may well settle it. Right, or not claimed
  if (sh.candidates[0].text !== S1) expect(sh.candidates[0].local).toBeLessThan(0.65)
  console.log(`SHORT sub (should not be confident): ${sh.candidates[0].local.toFixed(2)} ${sh.candidates[0].chain.map((s) => s.label).join('→')} :: ${JSON.stringify(sh.candidates[0].text)}`)
  for (const c of CONTROLS) {
    const r = await search(c, { lang: 'auto', budgetMs: 2000, maxDepth: 4, deep: false })
    const top = r.candidates[0]
    if (top.chain.length) expect.soft(top.local, c).toBeLessThan(0.65)
    else expect.soft(top.text).toBe(c)
    console.log(`CTRL ${top.chain.length ? 'CHANGED' : 'kept   '} ${top.local.toFixed(2)} ${top.chain.map((s) => s.label).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`)
  }
}, 600000)

// Keyword attack pile (d005, "plumber": the module never ran because 33 letters of plain English measured "flat").
// Short sentences under keyword alphabets from common to rare, each at the tier whose dictionary reaches its key.
import { MONO } from './mono'
import { analyze } from './score'
import { settingsForSeconds } from './budget'
const KW: [string, string, number][] = [
  ['house', 'Leave the spare key under the blue flowerpot.', 3],
  ['water', 'Nobody saw the fox take the last egg.', 3],
  ['garden', 'Tea is ready, come down before it gets cold.', 3],
  ['harbor', 'Our ferry leaves at dawn from pier nine.', 3],
  ['balloon', 'The museum closes early on public holidays.', 3],
  ['kettle', 'Two owls were arguing on the chimney last night.', 3],
  ['lantern', "Ask the baker for yesterday's bread, it is cheaper.", 3],
  ['pancake', 'My sister painted the whole fence purple.', 3],
  ['sparrow', 'Check the attic before you call anyone.', 3],
  ['blacksmith', 'We found three old coins in the riverbed.', 3],
  ['hedgehog', 'The tram was late again, so I walked.', 3],
  ['walrus', 'Quiet please, the exam started ten minutes ago.', 3],
  ['marmalade', 'Pack warm socks, the cabin has no heating.', 3],
  ['zeppelin', 'HIDETHEMAPINSIDETHEOLDPIANO', 3],
  ['thunderstorm', 'Meet me at the clock tower after lunch.', 3],
  ['juniper', 'Bring two candles and a box of matches.', 3],
  ['mandolin', 'The bridge was painted red in nineteen thirty.', 10],
]
const KW_JUNK = ['qzxkv jwpmf hgtln brdsc wpxla ofuv', 'Xkwpq lmzvb rtyhn ugcda oeifs qjxk bvmn.', 'ttrq ooplm wwxz eeyu kkjh vvbn aasd']
// 2×2 Hill on short sentences whose IoC lands in the band the old flat 0.05 refused and the new bar lets through
// (one of the benchmark's was): a swapped alphabet must stay quiet here, or its polishing eats the 1 s round Hill needs
const HILL_BAND = [
  'romlktlpfxrosasfanrmcmzfewzflpicpmelqsnrsncz', 'vdnhztnpoiqzapgirfhcanxxlepbqthcqvnpispbnp', 'pfjvrzxtoeipktoiznxwanlzhafpexxwodxtmyfpxt',
  'qoffavlpsskwyvldgeoeavoulgouzydsuldh', 'eakjvgapkwgotaotkisgvgisrfisxpvdfakl', 'casvroajsiqydaubskworoeqpdeqfjrhjasr',
  'ioorlnubjdwgwpgqhwbbclblrnncgmrcajbplz', 'vthqjrvmwfvgkwnxxjjplwhxnmmsvgaparap', 'rbpmhbvgmrrogwlrtjxvtclhvkmwroktuzkt',
]
const kwCtx = (seconds: number) => {
  const m = settingsForSeconds(seconds).modules.keyword
  return { score: (s: string) => analyze(s, 'auto').score, deep: false, num: (k: string) => m[k] as number, depth: 0, clean: true }
}
const KEYWORD = MONO.find((t) => t.id === 'keyword')!

test('keyword module alone: short keyword alphabets read back at their tier, junk pays more than it finds', () => {
  let ok = 0
  for (const [w, plain, seconds] of KW) {
    const top = KEYWORD.run(sub(plain, keyed(w)), kwCtx(seconds))[0]
    const good = top?.text === plain
    if (good) ok++
    expect.soft(top?.text, w).toBe(plain)
    console.log(`${good ? 'OK  ' : 'MISS'} ${w.padEnd(13)} ${seconds}s f=${top?.freedom?.toFixed(2)} ${top?.detail}`)
  }
  console.log(`keyword pile ${ok}/${KW.length}`)
  for (const j of KW_JUNK) {
    const top = KEYWORD.run(j, kwCtx(10))[0]
    if (!top) { console.log(`JUNK refused :: ${j}`); continue }
    const letters = j.replace(/[^a-z]/gi, '').length
    const local = analyze(top.text, 'auto').score - (1.5 * top.freedom!) / letters
    expect.soft(local, j).toBeLessThan(0.3)
    console.log(`JUNK ${local.toFixed(2)} f=${top.freedom?.toFixed(2)} ${top.detail} :: ${JSON.stringify(top.text)}`)
  }
  const AFFINE = MONO.find((t) => t.id === 'affine')!
  for (const h of HILL_BAND) {
    const kw = KEYWORD.run(h, kwCtx(3))
    const af = AFFINE.run(h, kwCtx(3))
    expect.soft(kw.length + af.length, h).toBe(0)
    if (kw.length + af.length) console.log(`HILL claimed: ${[...kw, ...af].map((o) => o.detail).join(' | ')} :: ${h}`)
  }
}, 300000)

test('keyword in the full 3 s search: short keyword alphabets win, short Vigenère, substitution, English and junk are not claimed', async () => {
  const MOD = settingsForSeconds(3).modules
  const run = (input: string) => search(input, { lang: 'auto', budgetMs: 3000, maxDepth: 4, deep: false, modules: MOD })
  const show = (top: { local: number; chain: { label: string; detail?: string }[]; text: string }) =>
    `${top.local.toFixed(2)} ${top.chain.map((s) => s.label + (s.detail ? `[${s.detail.slice(0, 40)}]` : '')).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`
  for (const [w, plain] of [['plumber', 'Edinburgh castle sits on an old volcano.'], KW[3], KW[8], KW[10], KW[11], KW[14]]) {
    const top = (await run(sub(plain, keyed(w)))).candidates[0]
    expect.soft(top.text, w).toBe(plain)
    expect.soft(top.chain.map((s) => s.id), w).toEqual(['keyword'])
    console.log(`FULL ${w.padEnd(13)} ${show(top)}`)
  }
  const vig = (t: string, k: string) => { let j = 0; return [...t].map((c) => { const lo = c.toLowerCase(); const i = L.indexOf(lo); if (i < 0) return c; const d = L[(i + L.indexOf(k[j++ % k.length])) % 26]; return c === lo ? d : d.toUpperCase() }).join('') }
  const NOT_KEYWORD = [
    ['vigenère "lemon"', vig('Meet me at the clock tower after lunch.', 'lemon')],
    ['random-key substitution', sub('Pack warm socks, the cabin has no heating.', randKey())],
    ['random-key substitution 2', sub('Our ferry leaves at dawn from pier nine.', randKey())],
    ['plain english', 'The tram was late again, so I walked.'],
    ['plain english flat', 'Edinburgh castle sits on an old volcano.'],
    ...KW_JUNK.map((j) => ['junk', j]),
  ]
  for (const [name, input] of NOT_KEYWORD) {
    const top = (await run(input)).candidates[0]
    if (top.chain.some((s) => s.id === 'keyword')) expect.soft(top.local, name).toBeLessThan(0.5)
    if (name.startsWith('plain')) expect.soft(top.text, name).toBe(input)
    else if (name.startsWith('vig')) expect.soft(top.chain.map((s) => s.id), name).not.toContain('keyword')
    else if (top.chain.length) expect.soft(top.local, name).toBeLessThan(0.65)
    console.log(`CTRL ${name.padEnd(26)} ${show(top)}`)
  }
}, 300000)
