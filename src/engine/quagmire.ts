// Keyed-alphabet Vigenère (Quagmire I–III), as in Kryptos K1: the tableau's alphabet is made from a keyword
// (KRYPTOS → kryptosabcdefghijlmnquvwxz) and a second key picks the rows. Quagmire I keys only the plain
// alphabet, II only the cipher alphabet, III both with the same word (the Kryptos tableau).
import { plainFitness, quads } from './mono'
import { EN_FREQ, lettersOf, rebuild, skip } from './poly'
import { keyWords } from './score'
import { ioc } from './text'
import type { Ctx, Out, Transform } from './transforms'

const L = 'abcdefghijklmnopqrstuvwxyz'
const STRAIGHT = [...Array(26).keys()]
const LOGF = EN_FREQ.map(Math.log)
const LOG26 = Math.log(26)
/** Tableau keywords people reach for before any dictionary word (Kryptos made the keyed tableau famous). */
const FAMOUS = ['kryptos', 'palimpsest', 'abscissa', 'quagmire', 'cipher', 'secret']
/** Ways to lay out one keyword's tableau (I, I with the key under plain "a", II, III): picking one is a fit too. */
const LAYOUT_COST = Math.log(4) / LOG26

function keyed(word: string): number[] {
  const seen = new Set<number>()
  const out: number[] = []
  for (const ch of word + L) {
    const i = ch.charCodeAt(0) - 97
    if (!seen.has(i)) (seen.add(i), out.push(i))
  }
  return out
}
const inverse = (a: number[]) => {
  const r = new Array<number>(26)
  a.forEach((x, i) => (r[x] = i))
  return r
}

interface Table {
  word: string
  rank: number
  variant: 'I' | 'II' | 'III'
  /** the keyed alphabet (after any letters were swapped to fit) */
  alpha: number[]
  /** plain = pt[(cti[cipher] - shift) mod 26] */
  pt: number[]
  cti: number[]
  /** key letter k means shift cti[k] - off: the row whose first plain letter (or plain "a", for off ≠ 0) becomes k */
  off: number
}

function table(word: string, rank: number, variant: Table['variant'], alpha: number[], off = 0): Table {
  return { word, rank, variant, alpha, pt: variant === 'II' ? STRAIGHT : alpha, cti: variant === 'I' ? STRAIGHT : inverse(alpha), off }
}

function tablesFor(word: string, rank: number, alpha: number[], withAlt: boolean): Table[] {
  const t = (['III', 'I', 'II'] as const).map((v) => table(word, rank, v, alpha))
  // Quagmire I is also set with the key letter under plain "a": the same shifts, so only dictionary keys care
  const a = inverse(alpha)[0]
  if (withAlt && a) t.push(table(word, rank, 'I', alpha, a))
  return t
}

/** Key lengths whose columns look like plain letters (each column of any Quagmire is a simple substitution). */
function periods(c: number[], maxLen: number, take: number): number[] {
  const out: { len: number; v: number }[] = []
  for (let len = 2; len <= maxLen && c.length / len >= 4; len++) {
    let sum = 0
    for (let j = 0; j < len; j++) sum += ioc(c.filter((_, i) => i % len === j))
    out.push({ len, v: sum / len })
  }
  out.sort((a, b) => b.v - a.v)
  return out.slice(0, take).map((x) => x.len)
}

interface Found {
  t: Table
  key: number[]
  fit: number
  dict?: { word: string; rank: number; from?: string; changed: number }
  /** letters of the tableau alphabet moved away from the keyword's */
  moved?: number
}

function quagmire(text: string, ctx: Ctx): Out[] {
  // the slowest solver, and any cipher step before it (a Caesar shift) is just another tableau: it reads
  // the input as given, tidied or unwrapped
  if (ctx.clean === false) return []
  const l = lettersOf(text)
  const c = l.c
  const n = c.length
  if (n < 20 || skip(text, c)) return []
  const p = new Int32Array(n)
  const decrypt = (t: Table, key: number[]) => {
    const len = key.length
    for (let i = 0; i < n; i++) p[i] = t.pt[(t.cti[c[i]] - key[i % len] + 52) % 26]
    return p
  }
  const fitOf = (t: Table, key: number[]) => plainFitness(decrypt(t, key), n)

  // 1. every tableau keyword × layout × likely key length: each key letter from its column's letter shares
  const lens = periods(c, ctx.num('maxKey'), n < 120 ? 5 : 3)
  // per key length and column: which cipher letters occur and how often, flat for the hot loop below
  const cols = lens.map((len) => {
    const xs: number[] = []
    const ms: number[] = []
    const starts = [0]
    for (let j = 0; j < len; j++) {
      const cnt = new Array(26).fill(0)
      for (let i = j; i < n; i += len) cnt[c[i]]++
      cnt.forEach((m, x) => m && (xs.push(x), ms.push(m)))
      starts.push(xs.length)
    }
    return { len, xs: Int32Array.from(xs), ms: Float64Array.from(ms), starts }
  })
  const words = [...FAMOUS, ...keyWords('en', ctx.num('alphabets')).filter((w) => w.length >= 3 && /^[a-z]+$/.test(w))]
  const seen = new Set<string>()
  const alphabets: { word: string; rank: number; alpha: number[] }[] = []
  for (const w of words) {
    const alpha = keyed(w)
    const id = alpha.join(',')
    // a keyword that leaves the alphabet as it was ("abc") is plain Vigenère, which has its own module
    if (seen.has(id) || alpha.every((v, i) => v === i)) continue
    seen.add(id)
    alphabets.push({ word: w, rank: alphabets.length, alpha })
  }
  // ranked by letter shares alone (cheap), separately per key length since longer keys always fit shares
  // better; only the best of each length get n-grams
  const KEEP = 40
  const perLen: Found[][] = lens.map(() => [])
  // g[y] = log share of the plain letter at place y (doubled, so no wrap-around in the loop), cx[x] = place of
  // cipher letter x in the cipher alphabet, plus 26
  const g = new Float64Array(52)
  const cx = new Int32Array(26)
  for (const { word, rank, alpha } of alphabets) {
    const inv = inverse(alpha)
    for (const variant of ['III', 'I', 'II'] as const) {
      const pt = variant === 'II' ? STRAIGHT : alpha
      const cti = variant === 'I' ? STRAIGHT : inv
      for (let y = 0; y < 52; y++) g[y] = LOGF[pt[y % 26]]
      for (let x = 0; x < 26; x++) cx[x] = cti[x] + 26
      for (let li = 0; li < cols.length; li++) {
        const { len, xs, ms, starts } = cols[li]
        let sum = 0
        const key = new Array<number>(len)
        for (let j = 0; j < len; j++) {
          let best = 0
          let bestLl = -Infinity
          for (let s = 0; s < 26; s++) {
            let ll = 0
            for (let q = starts[j]; q < starts[j + 1]; q++) ll += ms[q] * g[cx[xs[q]] - s]
            if (ll > bestLl) (bestLl = ll), (best = s)
          }
          sum += bestLl
          key[j] = best
        }
        const list = perLen[li]
        if (list.length >= KEEP && sum <= list[KEEP - 1].fit) continue
        list.push({ t: table(word, rank, variant, alpha), key, fit: sum })
        if (list.length > 4 * KEEP) perLen[li] = list.sort((a, b) => b.fit - a.fit).slice(0, KEEP)
        else if (list.length === KEEP) list.sort((a, b) => b.fit - a.fit)
      }
    }
  }
  let short = perLen.flatMap((list) => list.sort((a, b) => b.fit - a.fit).slice(0, KEEP))
  for (const f of short) f.fit = fitOf(f.t, f.key)
  short = short.sort((a, b) => b.fit - a.fit).slice(0, 24)

  // 2. climb the shortlisted keys letter by letter on n-gram fitness
  const climb = (f: Found) => {
    const key = f.key
    let fit = fitOf(f.t, key)
    for (let pass = 0, improved = true; improved && pass < 6; pass++) {
      improved = false
      for (let j = 0; j < key.length; j++)
        for (let s = 0; s < 26; s++) {
          if (s === key[j]) continue
          const old = key[j]
          key[j] = s
          const v = fitOf(f.t, key)
          if (v > fit + 1e-9) (fit = v), (improved = true)
          else key[j] = old
        }
    }
    // "lemonlemon" → "lemon"
    const per = key.findIndex((_, q) => q > 0 && key.length % q === 0 && key.every((x, i) => x === key[i % q]))
    if (per > 0) key.length = per
    f.fit = fit
  }
  short.forEach(climb)
  short.sort((a, b) => b.fit - a.fit)

  // the tableau keyword is often a word the list doesn't have ("mercury"), but a near one ("cemetery")
  // already puts most letters in place: swap letters of the alphabet while that reads better, re-climbing
  // the key after each pass. Every letter moved is a fitted parameter
  const polish = (f: Found) => {
    const alpha = [...f.t.alpha]
    let fit = f.fit
    for (let pass = 0, improved = true; improved && pass < 4; pass++) {
      improved = false
      for (let i = 0; i < 26; i++)
        for (let j = i + 1; j < 26; j++) {
          ;[alpha[i], alpha[j]] = [alpha[j], alpha[i]]
          const t = table(f.t.word, f.t.rank, f.t.variant, [...alpha], f.t.off)
          const v = fitOf(t, f.key)
          // a swap has to earn its letter: small gains are what any two letters give on any text
          if (v > fit + 0.02) (fit = v), (improved = true), (f.t = t)
          else [alpha[i], alpha[j]] = [alpha[j], alpha[i]]
        }
      if (improved) climb(f), (fit = f.fit)
    }
    f.moved = f.t.alpha.filter((x, i) => x !== keyed(f.t.word)[i]).length
  }
  const found: Found[] = short.slice(0, 6)
  for (const f of short.slice(0, 3)) {
    const g: Found = { t: f.t, key: [...f.key], fit: f.fit }
    polish(g)
    if (g.moved) found.push(g)
  }

  // 3. short text: statistics are noise, but people pick words for the key too. Try them on the famous
  //    tableaus and the best few the statistics liked
  if (n <= ctx.num('dictBelow')) {
    const tabs: Table[] = []
    const tabIds = new Set<string>()
    const addTabs = (word: string, rank: number, alpha: number[]) => {
      for (const t of tablesFor(word, rank, alpha, true)) {
        const id = `${word}|${t.variant}|${t.off}`
        if (!tabIds.has(id)) (tabIds.add(id), tabs.push(t))
      }
    }
    for (const a of alphabets.slice(0, FAMOUS.length)) addTabs(a.word, a.rank, a.alpha)
    for (const f of short.slice(0, 2)) addTabs(f.t.word, f.t.rank, keyed(f.t.word))
    // the famous words go first as keys too: Kryptos-style puzzles reuse them
    const keys = [...new Set([...FAMOUS, ...keyWords('en', ctx.num('dictWords')).filter((w) => w.length >= 3 && w.length <= 12 && /^[a-z]+$/.test(w))])]
    // quadgrams over the first few letters shortlist (the full n-gram fit is four times the work), then the
    // full fit, then real words decide
    const Q = quads()
    const m = Math.min(n, 32)
    const x = new Int32Array(n)
    const key: number[] = []
    let pre: { t: Table; key: number[]; s: number; r: number }[] = []
    let floor = -Infinity
    const ptd = new Int32Array(52)
    for (const t of tabs) {
      for (let i = 0; i < n; i++) x[i] = t.cti[c[i]] + 26
      for (let y = 0; y < 52; y++) ptd[y] = t.pt[y % 26]
      for (let r = 0; r < keys.length; r++) {
        const w = keys[r]
        const len = w.length
        key.length = len
        for (let j = 0; j < len; j++) key[j] = (t.cti[w.charCodeAt(j) - 97] - t.off + 26) % 26
        for (let i = 0, j = 0; i < m; i++, j = j + 1 === len ? 0 : j + 1) p[i] = ptd[x[i] - key[j]]
        let s = 0
        for (let i = 0; i + 3 < m; i++) s += Q[((p[i] * 26 + p[i + 1]) * 26 + p[i + 2]) * 26 + p[i + 3]]
        if (s <= floor) continue
        pre.push({ t, key: [...key], s, r })
        if (pre.length > 6000) (pre = pre.sort((a, b) => b.s - a.s).slice(0, 1500)), (floor = pre[pre.length - 1].s)
      }
    }
    pre = pre.sort((a, b) => b.s - a.s).slice(0, 1500)
    let dict: Found[] = pre.map((d) => ({ t: d.t, key: d.key, fit: fitOf(d.t, d.key), dict: { word: keys[d.r], rank: d.r, changed: 0 } }))
    dict = dict.sort((a, b) => b.fit - a.fit).slice(0, 300)
    for (const d of dict) d.fit = ctx.score(rebuild(text, l, decrypt(d.t, d.key)))
    dict.sort((a, b) => b.fit - a.fit)
    // an off-list key often shares most letters with a listed one: climb the best few, keep a climb the scorer likes
    for (const d of dict.slice(0, 3)) {
      const f: Found = { t: d.t, key: [...d.key], fit: 0 }
      climb(f)
      const changed = f.key.length === d.key.length ? f.key.filter((s, i) => s !== d.key[i]).length : d.key.length
      if (changed === 0 || changed > d.key.length / 2) continue
      const sc = ctx.score(rebuild(text, l, decrypt(f.t, f.key)))
      if (sc > d.fit + 0.05) dict.push({ ...f, fit: sc, dict: { word: keyName(f.t, f.key), rank: d.dict!.rank, from: d.dict!.word, changed } })
    }
    dict.sort((a, b) => b.fit - a.fit)
    found.push(...dict.slice(0, 2))
  }

  // every reading the scorer decides between; a tableau keyword or a dictionary key costs more the rarer it is
  // (one pick out of that many words), a key from statistics costs its letters, every alphabet letter moved
  // costs one, and readings that fit about as well make each of them looser
  const price = (f: Found) =>
    1 + Math.log(f.t.rank + 1) / LOG26 + (f.moved ?? 0) + LAYOUT_COST + (f.dict ? 1 + Math.log(f.dict.rank + 1) / LOG26 + f.dict.changed : f.key.length)
  const scored = found.map((f) => {
    const out = rebuild(text, l, decrypt(f.t, f.key))
    return { f, out, score: f.dict ? f.fit : ctx.score(out), cost: price(f) }
  })
  // the same reading found twice (a dictionary key and the statistics agree) is the cheaper explanation
  const byText = new Map<string, (typeof scored)[number]>()
  for (const s of scored) {
    const had = byText.get(s.out)
    if (!had || had.cost > s.cost) byText.set(s.out, { ...s, score: Math.max(s.score, had?.score ?? 0) })
  }
  const uniq = [...byText.values()].sort((a, b) => b.score - a.score)
  return uniq.slice(0, 2).map(({ f, out, score, cost }) => {
    const rivals = uniq.filter((u) => Math.abs(u.score - score) < 0.03).length
    const alpha = f.t.alpha.map((x) => L[x]).join('')
    const name = f.dict?.from ? `"${f.dict.word}" (climbed from "${f.dict.from}")` : `"${f.dict?.word ?? keyName(f.t, f.key)}"`
    return {
      text: out,
      detail: `Quagmire ${f.t.variant}, alphabet "${f.t.word}"${f.moved ? ` with ${f.moved} letters moved` : ''} (${alpha}), key ${name}${f.t.off ? ' under plain a' : ''}`,
      freedom: cost + Math.log(rivals) / LOG26,
    }
  })
}

/** The key letters a list of shifts stands for in a tableau. */
function keyName(t: Table, key: number[]): string {
  const ct = inverse(t.cti)
  return key.map((s) => L[ct[(s + t.off) % 26]]).join('')
}

export const QUAGMIRE: Transform[] = [
  {
    id: 'quagmire', heavy: true, label: 'Keyed Vigenère (Quagmire)', group: 'Ciphers', kind: 'cipher', noRepeat: true, run: quagmire,
    about: 'Quagmire I–III: a Vigenère tableau with an alphabet made from a keyword (KRYPTOS), plus the key',
    params: [
      { key: 'alphabets', label: 'Tableau keywords tried', default: 5000, min: 0, max: 105000, step: 1000, hint: 'famous ones (kryptos…) first, then the dictionary' },
      { key: 'maxKey', label: 'Longest key', default: 12, min: 2, max: 30 },
      { key: 'dictBelow', label: 'Dictionary keys below (letters)', default: 120, min: 0, max: 1000 },
      { key: 'dictWords', label: 'Dictionary keys tried', default: 10000, min: 0, max: 105000, step: 1000 },
    ],
  },
]
