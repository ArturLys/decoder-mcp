// Quagmire attack pile: keyed tableaus (famous and dictionary keywords) in all three layouts, short and long
// text, dictionary and random keys; plain Vigenère must stay Vigenère and junk must stay junk.
import { expect, test } from 'vitest'
import { search } from './search'
import { settingsForSeconds } from './budget'
import { QUAGMIRE } from './quagmire'
import { analyze } from './score'

const L = 'abcdefghijklmnopqrstuvwxyz'
const keyed = (w: string) => [...new Set([...w + L])].join('')
/** Encipher: plain p sits at pt.indexOf(p); move by the key row; read the cipher alphabet there. */
function quag(text: string, variant: 'I' | 'II' | 'III', alphaWord: string, key: string, underA = false) {
  const a = keyed(alphaWord)
  const pt = variant === 'II' ? L : a
  const ct = variant === 'I' ? L : a
  const off = underA ? pt.indexOf('a') : 0
  let j = 0
  return [...text]
    .map((ch) => {
      const lo = ch.toLowerCase()
      const y = pt.indexOf(lo)
      if (y < 0 || lo === ch.toUpperCase()) return ch
      const s = (ct.indexOf(key[j++ % key.length]) - off + 26) % 26
      const out = ct[(y + s) % 26]
      return ch === lo ? out : out.toUpperCase()
    })
    .join('')
}

const LONG =
  'The museum closes at six on weekdays, but the night guard lets a few of us stay late when the new exhibits arrive. Last winter we unpacked a crate of old maps that nobody had opened since the war, and one of them showed a road that does not exist anymore.'
const MID = 'Meet me by the north gate after the concert and bring the small brass key that your uncle left in the piano.'
const SHORT = 'Between subtle shading and the absence of light lies the answer'
const TINY = 'Hide the letters under the loose floorboard'
const NOSPACE = 'thetreasureisburiedbeneaththeoldoaktreebehindthechapel'

const cases: [string, string, string][] = [
  ['III kryptos/lemon long', quag(LONG, 'III', 'kryptos', 'lemon'), LONG],
  ['III kryptos/shadow mid', quag(MID, 'III', 'kryptos', 'shadow'), MID],
  ['III kryptos/palimpsest short', quag(SHORT, 'III', 'kryptos', 'palimpsest'), SHORT],
  ['III garden/harbor mid', quag(MID, 'III', 'garden', 'harbor'), MID],
  ['III garden/xqzvk long', quag(LONG, 'III', 'garden', 'xqzvk'), LONG],
  ['III mercury/window long', quag(LONG, 'III', 'mercury', 'window'), LONG],
  ['III kryptos/orange tiny', quag(TINY, 'III', 'kryptos', 'orange'), TINY],
  ['III kryptos/castle nospace', quag(NOSPACE, 'III', 'kryptos', 'castle'), NOSPACE],
  ['I kryptos/lemon long', quag(LONG, 'I', 'kryptos', 'lemon'), LONG],
  ['I violin/silver mid', quag(MID, 'I', 'violin', 'silver'), MID],
  ['I kryptos/secret short under a', quag(SHORT, 'I', 'kryptos', 'secret', true), SHORT],
  ['II kryptos/lemon long', quag(LONG, 'II', 'kryptos', 'lemon'), LONG],
  ['II garden/candle mid', quag(MID, 'II', 'garden', 'candle'), MID],
  ['II mercury/lantern mid', quag(MID, 'II', 'mercury', 'lantern'), MID],
  ['III uppercase kryptos/palimpsest', quag(SHORT.toUpperCase(), 'III', 'kryptos', 'palimpsest'), SHORT.toUpperCase()],
]
// a tableau word just past the 10 s cut: only the 30 s tier reaches it (swapping letters can't rebuild an
// alphabet whose tail moved as a block, "light…" → "lighthouse…")
const DEEP: [string, string, string][] = [['III lighthouse/qwfpg long, 30 s tier', quag(LONG, 'III', 'lighthouse', 'qwfpg'), LONG]]
const vig = (t: string, k: string) => quag(t, 'II', 'a', k) // the straight tableau is plain Vigenère
const JUNK = [
  'qzxkv jwpmf hgtln brdsc wpxla ofuvy tkqzm ebrwn hjgoc xupli dsvkm',
  'xkwpq lmzvb rtyhn ugcda oeifs qjxkb vmnzl wptor hgafy dcues ikqxj zbvln mwtop rhgsa fydcu eiqkx jzvbl nmwto prhgs',
]

const ctxFor = (seconds: number) => {
  const m = settingsForSeconds(seconds).modules.quagmire
  return { score: (s: string) => analyze(s, 'auto').score, deep: false, num: (k: string) => m[k] as number, depth: 0, clean: true }
}
const show = (top: { local: number; chain: { label: string; detail?: string }[]; text: string }) =>
  `${top.local.toFixed(2)} ${top.chain.map((s) => s.label + (s.detail ? `[${s.detail.slice(0, 70)}]` : '')).join('→')} :: ${JSON.stringify(top.text.slice(0, 50))}`

test('the solver alone reads every case at its tier; junk gets a heavy price', () => {
  const run = QUAGMIRE[0].run
  let ok = 0
  for (const [name, input, want, seconds] of [...cases.map((c) => [...c, 10] as const), ...DEEP.map((c) => [...c, 30] as const)]) {
    const t0 = performance.now()
    const top = run(input, ctxFor(seconds))[0]
    const good = top?.text === want
    if (good) ok++
    expect.soft(top?.text, name).toBe(want)
    console.log(`${good ? 'OK  ' : 'MISS'} ${name.padEnd(38)} ${((performance.now() - t0) / 1000).toFixed(1)}s f=${top?.freedom?.toFixed(1)} ${top?.detail}`)
  }
  console.log(`decoded ${ok}/${cases.length + DEEP.length}`)
  // the climb always finds something in junk; what it pays has to swamp what it found
  for (const j of JUNK) {
    const top = run(j, ctxFor(10))[0]
    const letters = j.replace(/[^a-z]/g, '').length
    const local = analyze(top.text, 'auto').score - (1.5 * top.freedom!) / letters
    expect.soft(local, j).toBeLessThan(0.3)
    console.log(`JUNK ${local.toFixed(2)} f=${top.freedom?.toFixed(1)} ${top.detail}`)
  }
}, 300000)

test('in the full search a keyed tableau wins; plain Vigenère, English and junk stay as they were', async () => {
  const MOD = settingsForSeconds(10).modules
  const run = (input: string) => search(input, { lang: 'auto', budgetMs: 8000, maxDepth: 4, deep: false, modules: MOD })
  for (const [name, input, want] of [cases[0], cases[2], cases[9]]) {
    const top = (await run(input)).candidates[0]
    expect.soft(top.text, name).toBe(want)
    expect.soft(top.chain.map((s) => s.id), name).toEqual(['quagmire'])
    console.log(`FULL ${name.padEnd(30)} ${show(top)}`)
  }
  for (const [name, input, want] of [['plain vigenère stays vigenère', vig(MID, 'garden'), MID], ['plain english', LONG, LONG]]) {
    const top = (await run(input)).candidates[0]
    expect.soft(top.text, name).toBe(want)
    expect.soft(top.chain.map((s) => s.id), name).not.toContain('quagmire')
    console.log(`CTRL ${name.padEnd(30)} ${show(top)}`)
  }
  for (const j of JUNK) {
    const top = (await run(j)).candidates[0]
    if (top.chain.length) expect.soft(top.local, j).toBeLessThan(0.3)
    console.log(`CTRL junk ${show(top)}`)
  }
}, 300000)
