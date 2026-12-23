// Trying a hundred thousand dictionary words as the key of a Vigenère-like cipher, in milliseconds.
// Deciphering the text once per word costs words × letters. Here the text is looked at once per key *length*:
// for every column and every pair of neighbouring key letters, how well the letter pairs they'd produce fit the
// language, added up in a table. A word's fit is then one lookup per letter of the word. The best few hundred
// are the only ones ever deciphered.
import { keyedAlphabets, plainFitness, quads } from './mono'
import { keyWords, quadTable, type ModelLang } from './score'
import type { Out } from './transforms'

/** Letter-pair log-probabilities of a language over an alphabet, summed out of its quadgrams. */
const pairTables = new Map<string, Float32Array>()
function letterPairs(letters: string, lang: ModelLang): Float32Array {
  const id = `${lang}:${letters}`
  let t = pairTables.get(id)
  if (t) return t
  const n = letters.length
  const src = lang === 'en' && n === 26 ? quads() : quadTable(letters, lang)
  const floor = src.reduce((a, b) => Math.min(a, b), Infinity)
  const sum = new Float64Array(n * n)
  for (let i = 0; i < src.length; i++) if (src[i] > floor + 1e-6) sum[Math.floor(i / (n * n))] += 10 ** src[i]
  const total = sum.reduce((a, b) => a + b, 0)
  t = Float32Array.from(sum, (v) => Math.log10(Math.max(v / total, 1e-6)))
  pairTables.set(id, t)
  return t
}

/** The dictionary as key letters, one flat array per key length: `keys[i * len + j]`, commonest words first. */
interface KeyList { words: string[]; rank: number[]; keys: Uint8Array }
const keyLists = new Map<string, Map<number, KeyList>>()
function keysOf(letters: string, lang: ModelLang, count: number): Map<number, KeyList> {
  const id = `${lang}:${letters}:${count}`
  let m = keyLists.get(id)
  if (m) return m
  const by = new Map<number, { words: string[]; rank: number[]; flat: number[] }>()
  keyWords(lang, count).forEach((w, rank) => {
    const k = Array.from(w, (c) => letters.indexOf(c))
    if (k.length < 2 || k.length > 12 || k.some((x) => x < 0)) return
    let l = by.get(k.length)
    if (!l) by.set(k.length, (l = { words: [], rank: [], flat: [] }))
    l.words.push(w)
    l.rank.push(rank)
    l.flat.push(...k)
  })
  m = new Map([...by].map(([len, l]) => [len, { words: l.words, rank: l.rank, keys: Uint8Array.from(l.flat) }]))
  keyLists.set(id, m)
  return m
}

/** Build the English key tables now, so no search pays for them out of its budget. */
export const warmKeys = () => {
  keysOf('abcdefghijklmnopqrstuvwxyz', 'en', 105000)
  for (const l of ['en', 'de', 'fr', 'es'] as const) letterPairs('abcdefghijklmnopqrstuvwxyz', l)
  for (const l of ['de', 'fr', 'es'] as const) keysOf('abcdefghijklmnopqrstuvwxyz', l, 105000)
  keyedAlphabets()
  plainFitness([0, 1, 2, 3], 4)
}

/** fit[(column * N + key letter) * N + next key letter]: what that pair of key letters makes of all the letter pairs
 *  under it. A whole key's fit is the sum around its columns. */
function pairFits(idx: ArrayLike<number>, N: number, plain: Uint8Array, len: number, t: Float32Array): Float32Array {
  const f = new Float32Array(len * N * N)
  for (let i = 0; i + 1 < idx.length; i++) {
    const at = (i % len) * N * N
    const a = idx[i] * N
    const b = idx[i + 1] * N
    for (let k1 = 0; k1 < N; k1++) {
      const row = plain[a + k1] * N
      for (let k2 = 0; k2 < N; k2++) f[at + k1 * N + k2] += t[row + plain[b + k2]]
    }
  }
  return f
}

/** Every key of 2 to `most` digits (Gronsfeld: a Vigenère whose key is a number), and every date of eight, best first.
 *  A million keys of six cost about as many additions. */
export function scanDigits(idx: ArrayLike<number>, N: number, most: number, langs: readonly ModelLang[], letters: string, keep: number): { key: number[]; fit: number }[] {
  const n = idx.length
  const plain = new Uint8Array(N * N)
  for (let c = 0; c < N; c++) for (let k = 0; k < N; k++) plain[c * N + k] = (c - k + N) % N
  const hits: { key: number[]; fit: number }[] = []
  let bar = -Infinity
  const offer = (key: number[], sum: number) => {
    if (sum <= bar) return
    hits.push({ key: key.slice(), fit: sum })
    if (hits.length < 4 * keep) return
    hits.sort((x, y) => y.fit - x.fit)
    hits.length = keep
    bar = hits[keep - 1].fit
  }
  for (const lang of langs) {
    const t = letterPairs(letters, lang)
    for (let len = 2; len <= Math.min(most, Math.floor(n / 3)); len++) {
      const f = pairFits(idx, N, plain, len, t)
      const key = new Array<number>(len).fill(0)
      const down = (c: number, sum: number) => {
        if (c === len) return offer(key, sum + f[((len - 1) * N + key[len - 1]) * N + key[0]])
        const at = ((c - 1) * N + key[c - 1]) * N
        for (let d = 0; d < 10; d++) (key[c] = d), down(c + 1, sum + f[at + d])
      }
      for (let d = 0; d < 10; d++) (key[0] = d), down(1, 0)
    }
    if (n < 16) continue
    const f = pairFits(idx, N, plain, 8, t)
    const two = (x: number) => [Math.floor(x / 10), x % 10]
    for (let y = 1900; y <= 2040; y++)
      for (let m = 1; m <= 12; m++)
        for (let d = 1; d <= 31; d++)
          for (const key of [[...two(d), ...two(m), ...two(Math.floor(y / 100)), ...two(y % 100)], [...two(m), ...two(d), ...two(Math.floor(y / 100)), ...two(y % 100)], [...two(Math.floor(y / 100)), ...two(y % 100), ...two(m), ...two(d)]]) {
            let sum = 0
            for (let c = 0; c < 8; c++) sum += f[(c * N + key[c]) * N + key[(c + 1) % 8]]
            offer(key, sum)
          }
  }
  return hits.sort((x, y) => y.fit - x.fit).slice(0, keep)
}

export interface KeyHit { word: string; key: number[]; rank: number; fit: number }

/** The `keep` words of the dictionary that fit `idx` (cipher letters 0…n−1) best as a repeating key.
 *  `op(cipher letter, key letter)` is the cipher: Vigenère, Beaufort, … */
export function scanKeys(idx: ArrayLike<number>, letters: string, op: (c: number, k: number) => number, lang: ModelLang, count: number, plainLangs: readonly ModelLang[], keep: number): KeyHit[] {
  const N = letters.length
  const n = idx.length
  const tables = plainLangs.map((l) => letterPairs(letters, l))
  // plain[c * N + k]: what cipher letter c is under key letter k
  const plain = new Uint8Array(N * N)
  for (let c = 0; c < N; c++) for (let k = 0; k < N; k++) plain[c * N + k] = op(c, k)
  const hits: KeyHit[] = []
  let bar = -Infinity
  for (const [len, list] of keysOf(letters, lang, count)) {
    if (len > n) continue
    const fits = tables.map((t) => pairFits(idx, N, plain, len, t))
    const { keys, words, rank } = list
    for (let w = 0, p = 0; w < words.length; w++, p += len) {
      let best = -Infinity
      for (const f of fits) {
        let s = 0
        for (let c = 0; c < len; c++) s += f[(c * N + keys[p + c]) * N + keys[p + (c + 1 === len ? 0 : c + 1)]]
        if (s > best) best = s
      }
      const fit = best / (n - 1)
      if (fit <= bar) continue
      hits.push({ word: words[w], key: Array.from(keys.subarray(p, p + len)), rank: rank[w], fit })
      if (hits.length >= keep * 3) {
        hits.sort((x, y) => y.fit - x.fit)
        hits.length = keep
        bar = hits[keep - 1].fit
      }
    }
  }
  return hits.sort((x, y) => y.fit - x.fit).slice(0, keep)
}

/** A climber over key letters: changes one letter at a time while the plaintext's quadgrams get likelier.
 *  Only the quadgrams a key letter touches are looked at again. Picks the language that fits the first guess best,
 *  changes `key` in place and returns its fit. */
export function keyClimber(idx: ArrayLike<number>, N: number, op: (c: number, k: number) => number, tables: Float32Array[]) {
  const n = idx.length
  const p = new Int32Array(n)
  const plain = new Uint8Array(N * N)
  for (let c = 0; c < N; c++) for (let k = 0; k < N; k++) plain[c * N + k] = op(c, k)
  const at = (t: Float32Array, i: number) => t[((p[i] * N + p[i + 1]) * N + p[i + 2]) * N + p[i + 3]]
  return (key: number[], passes: number): number => {
    const len = key.length
    for (let i = 0; i < n; i++) p[i] = plain[idx[i] * N + key[i % len]]
    const whole = (t: Float32Array) => {
      let s = 0
      for (let i = 0; i + 3 < n; i++) s += at(t, i)
      return s
    }
    const t = tables.reduce((x, y) => (whole(y) > whole(x) ? y : x))
    let fit = whole(t)
    // the quadgrams that see column c: starting up to three letters before each of its letters, each once
    const starts = Array.from({ length: len }, (_, c) => {
      const s = new Set<number>()
      for (let i = c; i < n; i += len) for (let j = Math.max(0, i - 3); j <= Math.min(i, n - 4); j++) s.add(j)
      return Int32Array.from(s)
    })
    const seen = (c: number) => {
      let s = 0
      for (const i of starts[c]) s += at(t, i)
      return s
    }
    const put = (c: number, k: number) => {
      for (let i = c; i < n; i += len) p[i] = plain[idx[i] * N + k]
    }
    for (let pass = 0, improved = true; improved && pass < passes; pass++) {
      improved = false
      for (let c = 0; c < len; c++) {
        let had = seen(c)
        for (let k = 0; k < N; k++) {
          if (k === key[c]) continue
          put(c, k)
          const now = seen(c)
          if (now > had + 1e-9) {
            fit += now - had
            had = now
            key[c] = k
            improved = true
          }
        }
        put(c, key[c])
      }
    }
    return fit / Math.max(1, n - 3)
  }
}

export interface DictReading { key: number[]; fit: number; word: string; rank: number; from?: string; changed?: number }

/** A dictionary key as a finding. It is one pick out of the words as common as it is (+ a letter for every one it
 *  was climbed away by). */
export const dictOut = (d: DictReading, decrypt: (key: number[]) => string, name = ''): Out => ({
  text: decrypt(d.key),
  detail: `${name}key "${d.word}" (${d.from ? `climbed from "${d.from}"` : 'dictionary'})`,
  freedom: 2 + (d.changed ?? 0),
  keys: Math.log10(d.rank + 30) + 1.5 * (d.changed ?? 0),
})

/** The next best dictionary keys, for whoever looks over the list: on a short text dozens of keys read about as well,
 *  and which of them makes sense isn't something letters can tell. */
export const runnersUp = (ds: DictReading[], decrypt: (key: number[]) => string, name = ''): Out[] =>
  ds.filter((d) => d.fit > 0.2).slice(0, 60).map((d) => ({ ...dictOut(d, decrypt, name), leaf: true }))

/** The dictionary keys whose plaintext reads best, best first. The table scan shortlists, the real scorer picks. */
export function dictReadings(o: {
  idx: ArrayLike<number>
  letters: string
  op: (c: number, k: number) => number
  langs: readonly ModelLang[]
  words: number
  decrypt: (key: number[]) => string
  score: (s: string) => number
  climb: (key: number[], passes: number) => number
}): DictReading[] {
  const rate = (key: number[]) => o.score(o.decrypt(key))
  const N = o.letters.length
  const n = o.idx.length
  const p = new Uint8Array(n)
  /** the plaintext's quadgrams under a key: a few microseconds, and with some letters to go by all it takes */
  const quick = (key: number[], t: Float32Array) => {
    for (let i = 0; i < n; i++) p[i] = o.op(o.idx[i], key[i % key.length])
    let s = 0
    for (let i = 0; i + 3 < n; i++) s += t[((p[i] * N + p[i + 1]) * N + p[i + 2]) * N + p[i + 3]]
    return s
  }
  // the more letters, the fewer readings need the full scorer (words, order, spelling)
  const full = n < 20 ? 400 : n < 40 ? 150 : 50
  const out: DictReading[] = []
  const tried = new Set<string>()
  o.langs.forEach((lang, i) => {
    // English keys go with any plaintext language, a German key with German plaintext only
    let hits = scanKeys(o.idx, o.letters, o.op, lang, o.words, i ? [lang] : o.langs, i ? 60 : 400)
    const most = i ? Math.ceil(full / 6) : full
    if (hits.length > most) {
      const tables = (i ? [lang] : o.langs).map((l) => quadTable(o.letters, l))
      hits = hits.map((h) => ({ ...h, fit: Math.max(...tables.map((t) => quick(h.key, t))) })).sort((a, b) => b.fit - a.fit).slice(0, most)
    }
    for (const h of hits) {
      if (tried.has(h.word)) continue
      tried.add(h.word)
      out.push({ key: h.key, word: h.word, rank: h.rank, fit: rate(h.key) })
    }
  })
  // equally good readings: the commoner key
  out.sort((x, y) => y.fit - x.fit || x.rank - y.rank)
  // the key is often a word the list doesn't have ("marble"), but a near word gets most letters right
  // ("marche"): climb the best few letter by letter, and keep a climb only if the real scorer agrees
  for (const d of out.slice(0, 4)) {
    const key = [...d.key]
    o.climb(key, 6)
    const changed = key.filter((k, i) => k !== d.key[i]).length
    if (changed === 0 || changed > key.length / 2) continue
    const fit = rate(key)
    if (fit > d.fit + 0.05) out.push({ key, fit, rank: d.rank, word: key.map((k) => o.letters[k]).join(''), from: d.word, changed })
  }
  return out.sort((x, y) => y.fit - x.fit || x.rank - y.rank)
}
