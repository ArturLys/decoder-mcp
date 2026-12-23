// One alphabet swapped for another: affine, keyword alphabets, the general substitution solver
// (quadgram hill-climb with restarts), keyboard layouts typed in the wrong mode, Al Bhed.
import EN_QUADS from './data/en-quads.json'
import { arrangements, evidence } from './evidence'
import { alphabetById, chiPerLetter } from './alphabets'
import { keyWords } from './score'
import { ioc, latinIdx, realWords, soup as isSoup } from './text'
import type { Ctx, Out, Transform } from './transforms'

const L = 'abcdefghijklmnopqrstuvwxyz'
let QT: Float32Array | null = null
/** English quadgrams from a real corpus (scripts/build-quads.mjs): all 26⁴ of them, one byte each. The
 *  word-list table in langs.json keeps only the top 20,000, which leaves climbs on a flat floor. */
function corpusQuads(): Float32Array {
  const bin = atob(EN_QUADS.data)
  const out = new Float32Array(bin.length)
  const step = (EN_QUADS.max - EN_QUADS.min) / 255
  for (let i = 0; i < bin.length; i++) out[i] = EN_QUADS.min + bin.charCodeAt(i) * step
  return out
}
export const quads = () => (QT ??= corpusQuads())

/** The language data keeps only the commonest quadgrams, so most of the table is one flat floor and a
 *  climb has nothing to follow there. Trigram and bigram tables summed out of the same quadgrams give it
 *  a slope everywhere. */
let TB: { tri: Float32Array; bi: Float32Array } | null = null
function lower() {
  if (TB) return TB
  const q = quads()
  let floor = Infinity
  for (const v of q) if (v < floor) floor = v
  const tri = new Float64Array(26 ** 3)
  const bi = new Float64Array(26 ** 2)
  for (let i = 0; i < q.length; i++) {
    if (q[i] <= floor + 1e-6) continue
    const p = 10 ** q[i]
    tri[Math.floor(i / 26)] += p
    bi[Math.floor(i / 676)] += p
  }
  const toLog = (a: Float64Array) => {
    let min = Infinity
    for (const v of a) if (v > 0 && v < min) min = v
    return Float32Array.from(a, (v) => Math.log10(v > 0 ? v : min / 10))
  }
  return (TB = { tri: toLog(tri), bi: toLog(bi) })
}

/** Mean sloped n-gram fitness of plaintext letter indexes (0–25): quadgrams plus the derived tri/bigrams. */
export function plainFitness(p: ArrayLike<number>, n = p.length, slope = 1): number {
  const t = quads()
  const { tri, bi } = lower()
  let sum = 0
  for (let i = 0; i + 3 < n; i++) {
    const abc = (p[i] * 26 + p[i + 1]) * 26 + p[i + 2]
    sum += t[abc * 26 + p[i + 3]] + slope * (0.5 * tri[abc] + 0.25 * bi[p[i] * 26 + p[i + 1]])
  }
  return sum / Math.max(1, n - 3)
}

/** Mean quadgram log-probability with plain[c] = map[c] for every cipher letter c. */
function fitness(idx: number[], map: ArrayLike<number>): number {
  const t = quads()
  const { tri, bi } = lower()
  let sum = 0
  for (let i = 0; i + 3 < idx.length; i++) {
    const a = map[idx[i]]
    const b = map[idx[i + 1]]
    const c = map[idx[i + 2]]
    const abc = (a * 26 + b) * 26 + c
    sum += t[abc * 26 + map[idx[i + 3]]] + 0.5 * tri[abc] + 0.25 * bi[a * 26 + b]
  }
  return sum / Math.max(1, idx.length - 3)
}

/** Apply a cipher-letter → plain-letter map, keeping case and everything that isn't a Latin letter. */
function applyMap(text: string, map: ArrayLike<number>): string {
  let out = ''
  for (const ch of text) {
    const lo = ch.toLowerCase()
    const i = lo.charCodeAt(0) - 97
    if (lo.length !== 1 || i < 0 || i >= 26) {
      out += ch
      continue
    }
    const c = L[map[i]]
    out += ch === lo ? c : c.toUpperCase()
  }
  return out
}

/** Long enough to measure and flat: some other kind of cipher, not one swapped alphabet. IoC is noisy on
 *  short text: a flat 0.05 threw out 17% of English at 30 letters ("Edinburgh castle sits on an old volcano."
 *  is 0.049), so the bar follows English's own 1st percentile: 0.0345 at 30 letters,
 *  rising to the old 0.05 at 60. That lets in about half of short 2×2 Hill texts too; see `doubtful`. */
const flat = (idx: number[]) => idx.length >= 30 && ioc(idx) < Math.min(0.05, 0.0345 + (idx.length - 30) * 0.00052)
/** Under the old flat 0.05 but let through above: short English, or a Hill / Vigenère that happens to sit there.
 *  A swapped alphabet has to prove itself with real words here (true short keyword texts read 0.86–1, a 42-letter
 *  Hill read 0.57 from stray "is", "an"), or polishing its junk eats the round and starves the input's own Hill
 *  turn (sealed s063 at 3 s). */
const doubtful = (idx: number[]) => idx.length >= 30 && ioc(idx) < 0.05
const PROVEN = 0.75

const latinEnough = (text: string, idx: number[]) => idx.length >= 6 && idx.length / Math.max(1, text.replace(/[\s\d\p{P}]/gu, '').length) > 0.8

// ---------- affine: plain = a⁻¹ (cipher − b) ----------

const INV: Record<number, number> = { 1: 1, 3: 9, 5: 21, 7: 15, 9: 3, 11: 19, 15: 7, 17: 23, 19: 11, 21: 5, 23: 17, 25: 25 }

function affine(text: string): Out[] {
  const idx = latinIdx(text)
  if (!latinEnough(text, idx) || flat(idx) || isSoup(text)) return []
  const found: { a: number; b: number; f: number; map: number[] }[] = []
  for (const a of Object.keys(INV).map(Number)) {
    if (a === 1) continue // a = 1 is Caesar, which has its own module
    for (let b = 0; b < 26; b++) {
      const map = Array.from({ length: 26 }, (_, y) => (((INV[a] * (y - b)) % 26) + 26) % 26)
      found.push({ a, b, f: fitness(idx, map), map })
    }
  }
  found.sort((x, y) => y.f - x.f)
  const top = found.slice(0, 2).filter(({ map }) => !doubtful(idx) || realWords(applyMap(text, map)) >= PROVEN)
  return top.map(({ a, b, map }) => ({ text: applyMap(text, map), detail: `a = ${a}, b = ${b}`, freedom: 2 }))
}

// ---------- keyword alphabets ----------

let KEYED: { words: string[]; ranks: number[]; maps: Uint8Array } | null = null
/** The cipher alphabet every dictionary keyword makes (its letters once each, then the rest of a–z in order), as
 *  cipher letter → plain letter, 26 to a word. "slumber", "slumbers", "slumberless" make one alphabet: the
 *  commonest word names it. Built once. */
export function keyedAlphabets() {
  if (KEYED) return KEYED
  const words: string[] = []
  const ranks: number[] = []
  const all = keyWords('en', Infinity)
  const maps = new Uint8Array(all.length * 26)
  const seen = new Set<string>()
  all.forEach((w, rank) => {
    if (w.length < 3) return
    let used = 0
    let head = ''
    for (let i = 0; i < w.length; i++) {
      const c = w.charCodeAt(i) - 97
      if (c < 0 || c > 25) return
      if (!((used >> c) & 1)) (used |= 1 << c), (head += w[i])
    }
    // letters at the end that would come next anyway don't change the alphabet
    let tail = ''
    for (let c = 0; c < 26; c++) if (!((used >> c) & 1)) tail += L[c]
    const alpha = head + tail
    if (seen.has(alpha)) return
    seen.add(alpha)
    const at = words.length * 26
    for (let p = 0; p < 26; p++) maps[at + alpha.charCodeAt(p) - 97] = p
    words.push(w)
    ranks.push(rank)
  })
  return (KEYED = { words, ranks, maps: maps.subarray(0, words.length * 26) })
}

/** The letters themselves are English (e, t, a… in their usual shares): what a transposition leaves. */
function plainProportions(idx: number[]): boolean {
  if (idx.length < 20) return false
  const c = new Array(26).fill(0)
  for (const i of idx) c[i]++
  return chiPerLetter(c, idx.length, alphabetById('en')) < 0.6
}

function keyword(text: string, ctx: Ctx): Out[] {
  const idx = latinIdx(text)
  if (!latinEnough(text, idx) || idx.length < 12 || flat(idx) || isSoup(text)) return []
  // letters already in English proportions: moved around (a transposition), not swapped for others
  if (plainProportions(idx)) return []
  const { words, ranks, maps } = keyedAlphabets()
  const limit = ctx.num('dictWords')
  // letter pairs first: one lookup per different pair in the text, for every alphabet. Then quadgrams for the best
  const pairs = new Map<number, number>()
  for (let i = 0; i + 1 < idx.length; i++) pairs.set(idx[i] * 26 + idx[i + 1], (pairs.get(idx[i] * 26 + idx[i + 1]) ?? 0) + 1)
  const pa = Uint8Array.from(pairs.keys(), (x) => Math.floor(x / 26))
  const pb = Uint8Array.from(pairs.keys(), (x) => x % 26)
  const pn = Uint8Array.from(pairs.values())
  const { bi } = lower()
  const fits = new Float32Array(words.length).fill(-Infinity)
  let n = 0
  for (; n < words.length && ranks[n] < limit; n++) {
    let sum = 0
    for (let i = 0, at = n * 26; i < pa.length; i++) sum += pn[i] * bi[maps[at + pa[i]] * 26 + maps[at + pb[i]]]
    fits[n] = sum
  }
  const bar = Float32Array.from(fits.subarray(0, n)).sort()[Math.max(0, n - 600)] ?? -Infinity
  const found: { w: string; rank: number; f: number; map: number[] }[] = []
  for (let i = 0; i < n; i++) {
    if (fits[i] < bar) continue
    const map = Array.from(maps.subarray(i * 26, i * 26 + 26))
    found.push({ w: words[i], rank: ranks[i], f: fitness(idx, map), map })
  }
  found.sort((x, y) => y.f - x.f)
  // on short text letter statistics alone pick near-misses: of the best few dozen, the reading with the most
  // real words wins (the right keyword gives a whole sentence of them)
  // keywords that differ only in letters the text never uses read the same: one reading, its commonest keyword
  const byOut = new Map<string, (typeof found)[number]>()
  for (const c of found.slice(0, 60)) {
    const out = applyMap(text, c.map)
    const had = byOut.get(out)
    if (!had || had.rank > c.rank) byOut.set(out, c)
  }
  // (long texts have statistics enough, and looking for words in them is slow)
  const shortlist = [...byOut].slice(0, idx.length > 80 ? 10 : 40).map(([out, c]) => ({ ...c, out, r: realWords(out), s: 0 }))
  shortlist.sort((x, y) => y.r - x.r || y.f - x.f)
  if (doubtful(idx) && !(shortlist[0]?.r >= PROVEN)) return []
  for (const c of shortlist) c.s = ctx.score(c.out)
  // The price: a keyword is one pick out of that many words (1 + log26(rank + 1), "the" ≈ 1, "plumber" ≈ 3.8),
  // a near keyword ("breeze" for "zebra") gets most letters right, so polish it and pay two parameters per swap,
  // and other keywords that read about as well make each reading looser (+ log26 of how many)
  // The keyword's own reading stays on offer next to the polished one: a rare real word the list lacks ("tram")
  // can be swapped into a listed one ("trap"), and the search weighs the swap's price against what it bought
  const used = [...new Set(idx)]
  // nothing comes after a keyword alphabet, so a reading that is junk is no reading
  return shortlist.filter((c) => c.s >= 0.15).slice(0, 2).flatMap(({ w, rank, map, r, s }) => {
    const price = 1 + Math.log(rank + 1) / LOG26 + Math.log(shortlist.filter((o) => Math.abs(o.s - s) < 0.03).length) / LOG26
    const keys = Math.log10(rank + 30)
    const own: Out = { text: applyMap(text, map), detail: `keyword "${w}"`, freedom: price, keys }
    // a reading that is mostly junk has nothing to polish, and polishing run-together junk is the slowest thing here
    const swaps = r >= 0.6 ? polish(text, map, used) : 0
    return swaps ? [own, { text: applyMap(text, map), detail: `keyword "${w}", ${swaps} letters swapped`, freedom: price + 2 * swaps, keys: keys + 2.5 * swaps }] : [own]
  })
}

const LOG26 = Math.log(26)

/** Swap plain letters while it makes more real words (see realWords; run-together text by how cheaply it splits
 *  into words, evidence.ts). Changes `map` in place and returns how many swaps it kept. */
function polish(text: string, map: number[], used: number[]): number {
  const head = text.slice(0, 220)
  const realness = /\s/.test(text.trim()) ? (m: number[]) => realWords(applyMap(text, m)) : (m: number[]) => evidence(applyMap(head, m), 'en')
  // only a swap that makes more real words counts; "folder" → "solder" is a word for a word, not a fix
  let score = realness(map)
  let swaps = 0
  for (let improved = true, pass = 0; improved && pass < 3; pass++) {
    improved = false
    for (const i of used)
      for (let j = 0; j < 26; j++) {
        if (i === j) continue
        ;[map[i], map[j]] = [map[j], map[i]]
        const w = realness(map)
        if (w > score + 1e-6) {
          score = w
          swaps++
          improved = true
        } else [map[i], map[j]] = [map[j], map[i]]
      }
  }
  return swaps
}

// ---------- general substitution ----------

const EN_ORDER = 'etaoinshrdlcumwfgypbvkjxqz'

let SLOPED: Float32Array | null = null
/** Quadgrams with their trigram and bigram slope (see `lower`) folded in: one lookup a letter. */
function sloped(): Float32Array {
  if (SLOPED) return SLOPED
  const { tri, bi } = lower()
  return (SLOPED = Float32Array.from(quads(), (v, i) => v + 0.5 * tri[Math.floor(i / 26)] + 0.25 * bi[Math.floor(i / 676)]))
}

/** Finds the substitution key whose plaintext has the likeliest quadgrams: swap two plain letters while it helps,
 *  from many starting keys, until the same best key has come up a few times. Only the quadgrams a swap touches are
 *  looked at again, so a climb takes about a millisecond and the starts can be many. */
export function solveSubstitution(idx: ArrayLike<number>, start: number[], restarts: number, deadline: number): { map: number[]; f: number } {
  const t = sloped()
  const n = idx.length
  const W = n - 3
  // per cipher letter: the quadgrams it is in; per quadgram: which letters are in it
  const inQuad = new Int32Array(W)
  const starts: number[][] = Array.from({ length: 26 }, () => [])
  for (let i = 0; i < W; i++) {
    for (let j = 0; j < 4; j++) inQuad[i] |= 1 << idx[i + j]
    for (let c = 0; c < 26; c++) if ((inQuad[i] >> c) & 1) starts[c].push(i)
  }
  const lists = starts.map((x) => Int32Array.from(x))
  const score = new Float32Array(W)
  const map = new Uint8Array(26)
  const quad = (i: number) => t[((map[idx[i]] * 26 + map[idx[i + 1]]) * 26 + map[idx[i + 2]]) * 26 + map[idx[i + 3]]]
  const pairs: [number, number][] = []
  for (let i = 0; i < 26; i++) for (let j = i + 1; j < 26; j++) if (lists[i].length || lists[j].length) pairs.push([i, j])
  let seed = n * 7919 + 17
  const rnd = (m: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >>> 8) % m
  const climb = (from: ArrayLike<number>) => {
    map.set(from)
    let f = 0
    for (let i = 0; i < W; i++) f += score[i] = quad(i)
    for (let since = 0, at = rnd(pairs.length); since < pairs.length; since++, at = (at + 1) % pairs.length) {
      const [x, y] = pairs[at]
      ;[map[x], map[y]] = [map[y], map[x]]
      let d = 0
      for (const i of lists[x]) d += quad(i) - score[i]
      for (const i of lists[y]) if (!((inQuad[i] >> x) & 1)) d += quad(i) - score[i]
      if (d > 1e-4) {
        for (const i of lists[x]) score[i] = quad(i)
        for (const i of lists[y]) score[i] = quad(i)
        f += d
        since = -1
      } else [map[x], map[y]] = [map[y], map[x]]
    }
    return f
  }
  let best = { map: start, f: -Infinity }
  let times = 0
  for (let r = 0; r <= restarts && (r < 2 || performance.now() < deadline); r++) {
    let from = start
    if (r) {
      // half the time a fresh random key, half the best one shaken up: hill-climbing finds the top from almost
      // anywhere, given enough tries
      from = r % 2 ? Array.from({ length: 26 }, (_, i) => i) : [...best.map]
      for (let k = 25; k > 0; k--) {
        if (!(r % 2) && rnd(3)) continue
        const j = rnd(k + 1)
        ;[from[k], from[j]] = [from[j], from[k]]
      }
    }
    const f = climb(from)
    if (f > best.f + 1e-3) (best = { map: Array.from(map), f }), (times = 1)
    else if (f > best.f - 1e-3 && ++times >= 4) break
  }
  return { map: best.map, f: best.f / Math.max(1, W) }
}

function substitution(text: string, ctx: Ctx): Out[] {
  const idx = latinIdx(text)
  if ((ctx.depth ?? 0) > 1 || !latinEnough(text, idx) || idx.length < ctx.num('minLetters') || isSoup(text)) return []
  // a substitution keeps the letter statistics of the language: a flat profile is some other cipher
  if (ioc(idx) < 0.052) return []
  const counts = new Array(26).fill(0)
  for (const i of idx) counts[i]++
  // start from frequency order
  const byFreq = [...counts.keys()].sort((x, y) => counts[y] - counts[x])
  const start = new Array<number>(26)
  byFreq.forEach((c, r) => (start[c] = EN_ORDER.charCodeAt(r) - 97))
  // the key is settled by the first few hundred letters
  const ms = Math.min(ctx.deep ? 1500 : 400, Math.max(60, (ctx.msLeft ?? Infinity) / 2))
  const best = solveSubstitution(idx.slice(0, 600), start, ctx.num(ctx.deep ? 'restartsDeep' : 'restarts'), performance.now() + ms)
  // quadgrams get the key nearly right; the last few letters are settled by real words
  const used = counts.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0)
  polish(text, best.map, used)
  // only the letters that occur were really fitted: those are the freedom
  const key = L.split('').map((_, c) => (counts[c] ? L[best.map[c]] : '·')).join('')
  return [{ text: applyMap(text, best.map), detail: `key ${key} (cipher a–z → plain)`, freedom: used.length, keys: arrangements(26, used.length) }]
}

// ---------- keyboards ----------

const ROWS: Record<string, string[]> = {
  qwerty: ['`1234567890-=', 'qwertyuiop[]', "asdfghjkl;'", 'zxcvbnm,./'],
  ru: ['ё1234567890-=', 'йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю.'],
  uk: ["'1234567890-=", 'йцукенгшщзхї', 'фівапролджє', 'ячсмитьбю.'],
  dvorak: ['`1234567890[]', "',.pyfgcrl/=", 'aoeuidhtns-', ';qjkxbmwvz'],
  azerty: ['²&é"\'(-è_çà)=', 'azertyuiop^$', 'qsdfghjklmù', 'wxcvbn,;:!'],
}

/** Map of every key in layout `from` to the same physical key in layout `to`. */
function layoutMap(from: string, to: string): Map<string, string> {
  const m = new Map<string, string>()
  ROWS[from].forEach((row, r) => [...row].forEach((c, i) => {
    const d = [...ROWS[to][r]][i]
    if (d !== undefined && !m.has(c)) m.set(c, d)
  }))
  return m
}

function retype(text: string, m: Map<string, string>): string {
  let out = ''
  for (const ch of text) {
    const lo = ch.toLowerCase()
    const d = m.get(lo)
    out += d === undefined ? ch : ch === lo ? d : d.toUpperCase()
  }
  return out
}

/** Text typed with the wrong layout on (ghbdtn → привет), and keys shifted one to the side. */
function keyboard(text: string): Out[] {
  const outs: Out[] = []
  const hasLatin = /[a-z]/i.test(text)
  const hasCyr = /[а-яёіїєґ]/i.test(text)
  const pairs: [string, string][] = hasCyr
    ? [['ru', 'qwerty'], ['uk', 'qwerty']]
    : hasLatin
      ? [['qwerty', 'ru'], ['qwerty', 'uk'], ['qwerty', 'dvorak'], ['dvorak', 'qwerty'], ['qwerty', 'azerty'], ['azerty', 'qwerty']]
      : []
  for (const [from, to] of pairs) {
    const r = retype(text, layoutMap(from, to))
    // a layout that turns letters into ; / , is not what was typed
    const letters = (x: string) => (x.match(/\p{L}/gu) || []).length
    if (letters(r) < letters(text) * 0.95) continue
    // which layout is a pick out of several: it pays like a fitted parameter
    if (r !== text) outs.push({ text: r, detail: `typed on ${from}, meant ${to}`, freedom: 1 })
  }
  if (hasLatin)
    for (const k of [-1, 1]) {
      const m = new Map<string, string>()
      for (const row of ROWS.qwerty.slice(1))
        [...row].forEach((c, i) => {
          // a shifted l lands on ";", m on ",": those keys map back too, whatever they print
          const d = row[i - k]
          if (d && (/[a-z]/.test(c) || /[a-z]/.test(d))) m.set(c, d)
        })
      outs.push({ text: retype(text, m), detail: `every key one to the ${k > 0 ? 'right' : 'left'}`, freedom: 1 })
    }
  return outs
}

// Al Bhed (Final Fantasy X): a fixed substitution
const AL_BHED = 'ypltavkrezgmshubxncdijfqow'
function alBhed(text: string): Out[] {
  const idx = latinIdx(text)
  if (!latinEnough(text, idx)) return []
  const map = new Array<number>(26)
  for (let p = 0; p < 26; p++) map[AL_BHED.charCodeAt(p) - 97] = p
  return [{ text: applyMap(text, map) }]
}

const C = 'cipher' as const
const wrap = (f: (t: string) => Out[]) => (t: string, _ctx: Ctx) => f(t)

/** Consonants as they are, every vowel some places on: "Hillu, huw eri yua". */
function vowelShift(text: string, ctx: Ctx): Out[] {
  if (!ctx.clean || (text.match(/[aeiou]/gi) ?? []).length < 4 || !/^[\x20-\x7e\s’]+$/.test(text)) return []
  return [1, 2, 3, 4].map((k) => ({
    text: text.replace(/[aeiou]/gi, (c) => { const v = 'aeiou'[('aeiou'.indexOf(c.toLowerCase()) + k) % 5]; return c < 'a' ? v.toUpperCase() : v }),
    detail: `each vowel ${5 - k} on`,
    keys: 0.6,
  }))
}

export const MONO: Transform[] = [
  { id: 'affine', label: 'Affine', group: 'Ciphers', kind: C, noRepeat: true, about: 'plain = a⁻¹(cipher − b), every a and b', run: wrap(affine) },
  {
    id: 'keyword', heavy: true, label: 'Keyword alphabet', group: 'Ciphers', kind: C, noRepeat: true, run: keyword,
    about: 'Cipher alphabet starting with a dictionary keyword',
    params: [{ key: 'dictWords', label: 'Keywords tried', default: 8000, min: 100, max: 105000, step: 100, hint: 'past 8,000 come rarer words from the big list' }],
  },
  {
    id: 'substitution', heavy: true, label: 'Substitution', group: 'Ciphers', kind: C, noRepeat: true, run: substitution,
    about: 'Any letter-for-letter alphabet, solved by quadgram hill-climbing (needs a paragraph)',
    params: [
      { key: 'minLetters', label: 'Min letters', default: 60, min: 20, max: 500, hint: 'shorter text has too many answers' },
      { key: 'restarts', label: 'Restarts', default: 150, min: 0, max: 5000 },
      { key: 'restartsDeep', label: 'Restarts (deep)', default: 600, min: 0, max: 5000 },
    ],
  },
  { id: 'keyboard', label: 'Keyboard layouts', group: 'Ciphers', kind: C, noRepeat: true, about: 'Typed in the wrong layout (QWERTY, ЙЦУКЕН, Dvorak, AZERTY), or keys shifted one over', run: wrap(keyboard) },
  { id: 'vowelShift', label: 'Vowels shifted', group: 'Ciphers', kind: C, noRepeat: true, about: 'Only the vowels move: a→e→i→o→u→a', run: vowelShift },
  { id: 'alBhed', label: 'Al Bhed', group: 'Ciphers', kind: C, noRepeat: true, about: 'Final Fantasy X’s fixed substitution', run: wrap(alBhed) },
]
