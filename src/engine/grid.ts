// Grid ciphers: Playfair, solved without the key by simulated annealing on the 5×5 square.
import { alphabetById, chiPerLetter, letterCounts } from './alphabets'
import { plainFitness, quads } from './mono'
import type { Ctx, Out, Transform } from './transforms'

const SQ = 'abcdefghiklmnopqrstuvwxyz' // 25 letters, i/j share a cell

/** Letter pairs of a Playfair ciphertext, or null if it can't be one (odd count, doubled pair, a j). */
function digraphs(text: string): number[] | null {
  const letters = text.toLowerCase().replace(/[^a-z]/g, '')
  // a paragraph of nothing but letters (spaces aside); solving costs about a second, so be choosy
  if (letters.length < 60 || letters.length % 2 || /j/.test(letters)) return null
  if (letters.length / Math.max(1, text.replace(/[\s.,]/g, '').length) < 0.97) return null
  // Playfair flattens the letter frequencies: text that still has the language's isn't Playfair
  const { counts, n } = letterCounts(letters, alphabetById('en'))
  if (chiPerLetter(counts, n, alphabetById('en')) < 0.6) return null
  const out: number[] = []
  for (let i = 0; i < letters.length; i += 2) {
    if (letters[i] === letters[i + 1]) return null // Playfair never leaves a doubled letter in a pair
    out.push(SQ.indexOf(letters[i]), SQ.indexOf(letters[i + 1]))
  }
  return out
}

/** Where a pair of places on the square decrypts to: looked up, not worked out, half a million times a run. */
const FIRST = new Uint8Array(625)
const SECOND = new Uint8Array(625)
for (let a = 0; a < 25; a++)
  for (let b = 0; b < 25; b++) {
    const [ra, ca, rb, cb] = [Math.floor(a / 5), a % 5, Math.floor(b / 5), b % 5]
    const [p, q] = ra === rb ? [ra * 5 + ((ca + 4) % 5), rb * 5 + ((cb + 4) % 5)] : ca === cb ? [((ra + 4) % 5) * 5 + ca, ((rb + 4) % 5) * 5 + cb] : [ra * 5 + cb, rb * 5 + ca]
    FIRST[a * 25 + b] = p
    SECOND[a * 25 + b] = q
  }

function playfair(text: string, ctx: Ctx): Out[] {
  // seconds of annealing: only on the input itself or one layer down
  if ((ctx.depth ?? 0) > 1) return []
  const pairs = digraphs(text)
  if (!pairs) return []
  const c = Uint8Array.from(pairs)
  // a page is plenty, but every letter up to there makes the right square easier to find
  const n = Math.min(c.length, 700)
  const Q = quads()
  const where = new Uint8Array(25)
  /** place on the square → a–z (the square skips j) */
  const az = (l: number) => (l >= 9 ? l + 1 : l)
  // every other quadgram, twice: the total, not the mean, because annealing weighs differences against the temperature
  const score = (sq: Uint8Array) => {
    for (let i = 0; i < 25; i++) where[sq[i]] = i
    let f = 0
    let before = 0
    for (let i = 0; i < n; i += 2) {
      const k = where[c[i]] * 25 + where[c[i + 1]]
      const pair = az(sq[FIRST[k]]) * 26 + az(sq[SECOND[k]])
      if (i) f += Q[before * 676 + pair]
      before = pair
    }
    return 2 * f
  }
  let seed = (n * 104729) | 1
  const rnd = (m: number) => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return ((seed >>> 0) / 4294967296) * m
  }
  const five = () => rnd(5) | 0
  const restarts = ctx.num(ctx.deep ? 'restartsDeep' : 'restarts')
  const steps = ctx.num('steps')
  const hot = (ctx.num('temp') * n) / 700
  const stop = performance.now() + 0.6 * (ctx.msLeft ?? Infinity)
  let best: { sq: Uint8Array; f: number } | null = null
  const next = new Uint8Array(25)
  for (let r = 0; r < restarts && (r === 0 || performance.now() < stop); r++) {
    const sq = Uint8Array.from({ length: 25 }, (_, i) => i)
    for (let k = 24; k > 0; k--) {
      const j = rnd(k + 1) | 0
      ;[sq[k], sq[j]] = [sq[j], sq[k]]
    }
    let f = score(sq)
    if (!best) best = { sq: sq.slice(), f }
    // annealing: accept worse squares early, less and less as it cools
    for (let s = 0; s < steps; s++) {
      const temp = hot * (1 - s / steps) + hot / 20
      next.set(sq)
      const move = rnd(1)
      const a = five()
      const b = five()
      if (move < 0.8) {
        const i = rnd(25) | 0
        const j = rnd(25) | 0
        next[i] = sq[j]
        next[j] = sq[i]
      } else if (move < 0.88) for (let k = 0; k < 5; k++) (next[a * 5 + k] = sq[b * 5 + k]), (next[b * 5 + k] = sq[a * 5 + k]) // two rows
      else if (move < 0.96) for (let k = 0; k < 5; k++) (next[k * 5 + a] = sq[k * 5 + b]), (next[k * 5 + b] = sq[k * 5 + a]) // two columns
      else if (move < 0.98) next.reverse()
      else for (let i = 0; i < 25; i++) next[i] = sq[(i % 5) * 5 + Math.floor(i / 5)] // rows become columns
      const g = score(next)
      if (g >= f || rnd(1) < Math.exp((g - f) / temp)) {
        sq.set(next)
        f = g
        if (f > best.f) best = { sq: sq.slice(), f }
      }
    }
    // the right square reads like English: no need to look for a better one
    if (best.f / (n - 2) > -4.75) break
  }
  if (!best) return []
  const sq = best.sq
  score(sq)
  let plain = ''
  for (let i = 0; i < c.length; i += 2) {
    const k = where[c[i]] * 25 + where[c[i + 1]]
    plain += SQ[sq[FIRST[k]]] + SQ[sq[SECOND[k]]]
  }
  const key = [...sq].map((l) => SQ[l]).join('')
  // the whole square was fitted: 25 parameters, paid for by the guards
  return [{ text: plain, detail: `key square ${key.match(/.{5}/g)!.join(' ')}`, freedom: 25, keys: 25 }]
}

// ---------- Hill 2×2 ----------

const EN_FREQ = [
  8.167, 1.492, 2.782, 4.253, 12.702, 2.228, 2.015, 6.094, 6.966, 0.153, 0.772, 4.025, 2.406, 6.749, 7.507, 1.929, 0.095,
  5.987, 6.327, 9.056, 2.758, 0.978, 2.36, 0.15, 1.974, 0.074,
].map((x) => x / 100)

/**
 * Hill 2×2 without the key: each row of the decryption matrix makes every other plaintext letter on its own,
 * so score all 676 rows by letter frequencies, then pair the best rows and let quadgrams pick.
 */
function hill(text: string, ctx: Ctx): Out[] {
  if ((ctx.depth ?? 0) > 1) return []
  const letters = text.toLowerCase().replace(/[^a-z]/g, '')
  if (letters.length < 16 || letters.length % 2) return []
  if (letters.length / Math.max(1, text.replace(/[\s.,]/g, '').length) < 0.95) return []
  const c = [...letters].map((ch) => ch.charCodeAt(0) - 97)
  const pairs = c.length / 2
  const rows: { a: number; b: number; chi: number }[] = []
  for (let a = 0; a < 26; a++)
    for (let b = 0; b < 26; b++) {
      const counts = new Array(26).fill(0)
      for (let i = 0; i < pairs; i++) counts[(a * c[2 * i] + b * c[2 * i + 1]) % 26]++
      let chi = 0
      for (let x = 0; x < 26; x++) chi += (counts[x] - pairs * EN_FREQ[x]) ** 2 / (pairs * EN_FREQ[x])
      rows.push({ a, b, chi })
    }
  rows.sort((x, y) => x.chi - y.chi)
  // short texts make the row scores shaky: pair plenty of rows, it's cheap
  const top = rows.slice(0, 40)
  const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x)
  const out = new Int32Array(c.length)
  let best: { f: number; m: number[] } | null = null
  for (const r1 of top)
    for (const r2 of top) {
      const det = (((r1.a * r2.b - r1.b * r2.a) % 26) + 26) % 26
      if (gcd(det, 26) !== 1) continue
      for (let i = 0; i < pairs; i++) {
        out[2 * i] = (r1.a * c[2 * i] + r1.b * c[2 * i + 1]) % 26
        out[2 * i + 1] = (r2.a * c[2 * i] + r2.b * c[2 * i + 1]) % 26
      }
      const f = plainFitness(out, c.length)
      if (!best || f > best.f) best = { f, m: [r1.a, r1.b, r2.a, r2.b] }
    }
  if (!best) return []
  const [a, b, d, e] = best.m
  for (let i = 0; i < pairs; i++) {
    out[2 * i] = (a * c[2 * i] + b * c[2 * i + 1]) % 26
    out[2 * i + 1] = (d * c[2 * i] + e * c[2 * i + 1]) % 26
  }
  // four matrix entries were fitted
  return [{ text: [...out].map((x) => String.fromCharCode(97 + x)).join(''), detail: `decryption matrix [${a} ${b}; ${d} ${e}]`, freedom: 4 }]
}

export const GRID: Transform[] = [
  { id: 'hill', heavy: true, label: 'Hill 2×2', group: 'Ciphers', kind: 'cipher', noRepeat: true, about: 'Keyless: each matrix row scored on its own, best rows paired', run: hill },
  {
    id: 'playfair', heavy: true, label: 'Playfair', group: 'Ciphers', kind: 'cipher', noRepeat: true, run: playfair,
    about: 'Keyless: anneals the 5×5 square (needs a paragraph; i and j share a cell)',
    params: [
      { key: 'restarts', label: 'Restarts', default: 4, min: 1, max: 30, hint: 'each run is about half a second; it finds the square some of the time, so more runs, more chances' },
      { key: 'restartsDeep', label: 'Restarts (deep)', default: 10, min: 1, max: 60 },
      { key: 'steps', label: 'Steps per restart', default: 100000, min: 1000, max: 2000000, step: 1000 },
      { key: 'temp', label: 'Starting temperature', default: 20, min: 0.5, max: 60, step: 0.5, hint: 'for 700 letters; shorter texts scale it down' },
    ],
  },
]
