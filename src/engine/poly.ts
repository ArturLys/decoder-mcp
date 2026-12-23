// Several alphabets: a Vigenère key that restarts at every line or word, Beaufort, Porta, autokey, and
// progressive shifts (Trithemius). Plain running Vigenère lives in transforms.ts.
import { dictOut, dictReadings, keyClimber, runnersUp, scanDigits } from './keyscan'
import { plainFitness, quads } from './mono'
import { ioc, realWords, soup } from './text'
import type { Ctx, Out, Transform } from './transforms'

const L = 'abcdefghijklmnopqrstuvwxyz'
export const EN_FREQ = [
  8.167, 1.492, 2.782, 4.253, 12.702, 2.228, 2.015, 6.094, 6.966, 0.153, 0.772, 4.025, 2.406, 6.749, 7.507, 1.929, 0.095,
  5.987, 6.327, 9.056, 2.758, 0.978, 2.36, 0.15, 1.974, 0.074,
].map((x) => x / 100)

export interface Letters {
  /** cipher letter indexes */
  c: number[]
  /** where each letter sits in the text, so the output keeps case and everything else */
  at: number[]
  upper: boolean[]
}

export function lettersOf(text: string): Letters {
  const c: number[] = []
  const at: number[] = []
  const upper: boolean[] = []
  const chars = [...text]
  chars.forEach((ch, i) => {
    const lo = ch.toLowerCase()
    const k = lo.length === 1 ? lo.charCodeAt(0) - 97 : -1
    if (k >= 0 && k < 26) {
      c.push(k)
      at.push(i)
      upper.push(ch !== lo)
    }
  })
  return { c, at, upper }
}

export function rebuild(text: string, l: Letters, p: ArrayLike<number>): string {
  const chars = [...text]
  l.at.forEach((pos, i) => (chars[pos] = l.upper[i] ? L[p[i]].toUpperCase() : L[p[i]]))
  return chars.join('')
}

/** Not worth a solver: a long text with natural letter statistics (not several alphabets), mostly
 *  non-letters, or half-upper half-lower soup (Base64 and friends, which the encodings handle). */
export function skip(text: string, c: number[]): boolean {
  if (c.length >= 40 && ioc(c) > 0.058) return true
  const nonSpace = text.replace(/\s/g, '').length
  if (c.length / Math.max(1, nonSpace) < 0.7) return true
  return soup(text)
}

type Op = (c: number, k: number) => number
const VIG: Op = (c, k) => (c - k + 26) % 26
const BEAUFORT: Op = (c, k) => (k - c + 26) % 26
const MIRRORED: Op = (c, k) => (51 - c - k) % 26
// Porta: 13 reciprocal alphabets, one per pair of key letters
const PORTA: Op = (c, k) => {
  const s = k >> 1
  return c < 13 ? ((c + s) % 13) + 13 : (c - 13 - s + 13) % 13
}

/**
 * Periodic key with column = col[i] for letter i: guess every key letter from its column's letter
 * frequencies, then climb on n-gram fitness. Returns the best key per length, best first.
 */
function solvePeriodic(l: Letters, col: number[], op: Op, keySpace: number, maxLen: number) {
  const n = l.c.length
  const p = new Int32Array(n)
  const decrypt = (key: number[]) => {
    for (let i = 0; i < n; i++) p[i] = op(l.c[i], key[col[i] % key.length])
    return p
  }
  const out: { key: number[]; fit: number }[] = []
  for (let len = 1; len <= maxLen; len++) {
    // each column needs a few letters to say anything
    if (n / len < 3) break
    const key: number[] = []
    for (let c = 0; c < len; c++) {
      let best = 0
      let bestChi = Infinity
      for (let k = 0; k < keySpace; k++) {
        const counts = new Array(26).fill(0)
        let m = 0
        for (let i = 0; i < n; i++)
          if (col[i] % len === c) {
            counts[op(l.c[i], k)]++
            m++
          }
        let chi = 0
        for (let x = 0; x < 26; x++) {
          const e = m * EN_FREQ[x]
          chi += ((counts[x] - e) ** 2) / e
        }
        if (chi < bestChi) {
          bestChi = chi
          best = k
        }
      }
      key.push(best)
    }
    let fit = plainFitness(decrypt(key), n)
    for (let pass = 0, improved = true; improved && pass < 6; pass++) {
      improved = false
      for (let c = 0; c < len; c++)
        for (let k = 0; k < keySpace; k++) {
          if (k === key[c]) continue
          const old = key[c]
          key[c] = k
          const f = plainFitness(decrypt(key), n)
          if (f > fit + 1e-9) {
            fit = f
            improved = true
          } else key[c] = old
        }
    }
    out.push({ key: [...key], fit })
  }
  // longer keys always fit a little better: prefer the shortest that's close to the best
  const top = Math.max(...out.map((x) => x.fit))
  out.sort((a, b) => (b.fit >= top - 0.08 ? 1 : 0) - (a.fit >= top - 0.08 ? 1 : 0) || a.key.length - b.key.length)
  return { best: out[0], decrypt }
}

/** Vigenère (and Beaufort) whose key starts over at each line, or at each word. */
function restartingKey(text: string): Out[] {
  const l = lettersOf(text)
  if (l.c.length < 12 || skip(text, l.c)) return []
  const outs: Out[] = []
  const chars = [...text]
  const modes: [string, RegExp][] = []
  if (text.trim().split(/\n/).filter((x) => /\p{L}/u.test(x)).length >= 2) modes.push(['line', /\n/])
  if ((text.match(/\p{L}+/gu) || []).length >= 4) modes.push(['word', /[^\p{L}]/u])
  for (const [mode, gap] of modes) {
    // column = position since the last line (or word) break
    const col: number[] = []
    const seg: number[] = []
    let k = 0
    let last = -1
    let segNo = 0
    for (let i = 0; i < l.c.length; i++) {
      const between = chars.slice(last + 1, l.at[i]).join('')
      if (last >= 0 && gap.test(between)) (k = 0), segNo++
      col.push(k++)
      seg.push(segNo)
      last = l.at[i]
    }
    const maxCol = Math.max(...col) + 1
    for (const [name, op] of [
      ['Vigenère', VIG],
      ['Beaufort', BEAUFORT],
    ] as const) {
      const { best, decrypt } = solvePeriodic(l, col, op, 26, Math.min(16, maxCol))
      if (!best || best.key.length < 2) continue
      const key = best.key
      const p = Array.from(decrypt(key))
      // per line: the key may start one letter off (a letter got dropped), or the line was never enciphered
      // (a heading like "Across"); keep whichever reads as the most real words
      let adjusted = 0
      if (mode === 'line')
        for (let sNo = 0; sNo <= segNo; sNo++) {
          const ids = seg.flatMap((x, i) => (x === sNo ? [i] : []))
          if (!ids.length) continue
          const from = l.at[ids[0]]
          const lineText = (vals: number[]) => {
            const cs = chars.slice(from, l.at[ids[ids.length - 1]] + 1)
            ids.forEach((i, j) => (cs[l.at[i] - from] = l.upper[i] ? L[vals[j]].toUpperCase() : L[vals[j]]))
            return cs.join('')
          }
          // real words first; n-grams speak for the words the list doesn't have ("enlightenment")
          const lineScore = (vals: number[]) => realWords(lineText(vals)) + 0.15 * plainFitness(vals, vals.length)
          const options: { vals: number[]; score: number }[] = []
          for (let off = 0; off < key.length; off++) {
            const vals = ids.map((i) => op(l.c[i], key[(col[i] + off) % key.length]))
            options.push({ vals, score: lineScore(vals) - (off ? 0.15 : 0) })
          }
          options.push({ vals: ids.map((i) => l.c[i]), score: lineScore(ids.map((i) => l.c[i])) - 0.15 })
          const bestOpt = options.reduce((a, b) => (b.score > a.score ? b : a))
          if (bestOpt !== options[0]) {
            adjusted++
            ids.forEach((i, j) => (p[i] = bestOpt.vals[j]))
          }
        }
      outs.push({
        text: rebuild(text, l, p),
        detail: `${name}, key "${key.map((x) => L[x]).join('')}" restarting every ${mode}${adjusted ? `, ${adjusted} lines realigned or left as they were` : ''}`,
        freedom: key.length + adjusted,
      })
    }
  }
  return outs
}

// subtracting the key instead of adding it: "variant Beaufort", what people get when they mix the two up
const VARIANT: Op = (c, k) => (c + k) % 26

/** Beaufort and Porta with a running key (Vigenère proper has its own module). */
function beaufortPorta(text: string, ctx: Ctx): Out[] {
  const l = lettersOf(text)
  if (l.c.length < 8 || skip(text, l.c)) return []
  const outs: Out[] = []
  for (const [name, op] of [['Beaufort, ', BEAUFORT], ['key subtracted, ', VARIANT], ['', MIRRORED]] as const) {
    if (l.c.length > 160) break
    const decrypt = (key: number[]) => rebuild(text, l, l.c.map((c, i) => op(c, key[i % key.length])))
    const all = dictReadings({ idx: l.c, letters: L, op, langs: ['en'], words: ctx.num('dictWords'), decrypt, score: ctx.score, climb: keyClimber(l.c, 26, op, [quads()]) })
    // a Vigenère with an Atbash on top is one more way to take a key off: named by its two steps
    const named = (o: Out): Out => (op === MIRRORED ? { ...o, steps: [{ id: 'atbash', label: 'Atbash' }, { id: 'vigenere', label: 'Vigenère', detail: o.detail }], keys: (o.keys ?? 0) + 0.4 } : o)
    if (all.length) outs.push(...[dictOut(all[0], decrypt, name), ...runnersUp(all.slice(1, 21), decrypt, name)].map(named))
  }
  if (l.c.length < 16) return outs
  const col = l.c.map((_, i) => i)
  for (const [name, op, space] of [
    ['Beaufort', BEAUFORT, 26],
    ['Porta', PORTA, 26],
  ] as const) {
    const { best, decrypt } = solvePeriodic(l, col, op, space, Math.min(16, Math.floor(l.c.length / 4)))
    if (!best) continue
    // Porta pairs key letters (ab, cd…): name the key by the first of each pair
    const name2 = best.key.map((x) => L[name === 'Porta' ? x & ~1 : x]).join('')
    outs.push({ text: rebuild(text, l, decrypt(best.key)), detail: `${name}, key "${name2}"`, freedom: best.key.length })
  }
  return outs
}

/** Autokey: a short primer, then the plaintext itself is the key. */
function autokey(text: string, ctx: Ctx): Out[] {
  if ((ctx.depth ?? 0) > 2) return []
  const l = lettersOf(text)
  const n = l.c.length
  if (n < 16 || skip(text, l.c)) return []
  const p = new Int32Array(n)
  const decrypt = (primer: number[]) => {
    for (let i = 0; i < n; i++) p[i] = (l.c[i] - (i < primer.length ? primer[i] : p[i - primer.length]) + 26) % 26
    return p
  }
  let best: { primer: number[]; fit: number } | null = null
  for (let len = 1; len <= Math.min(ctx.num('maxPrimer'), Math.floor(n / 4)); len++) {
    const primer = new Array(len).fill(0)
    let fit = plainFitness(decrypt(primer), n)
    for (let pass = 0, improved = true; improved && pass < 8; pass++) {
      improved = false
      for (let c = 0; c < len; c++)
        for (let k = 0; k < 26; k++) {
          if (k === primer[c]) continue
          const old = primer[c]
          primer[c] = k
          const f = plainFitness(decrypt(primer), n)
          if (f > fit + 1e-9) {
            fit = f
            improved = true
          } else primer[c] = old
        }
    }
    if (!best || fit > best.fit + 0.08) best = { primer: [...primer], fit }
  }
  if (!best) return []
  return [{ text: rebuild(text, l, decrypt(best.primer)), detail: `primer "${best.primer.map((x) => L[x]).join('')}"`, freedom: best.primer.length }]
}

/** Progressive shifts: the shift grows by a step every letter (Trithemius) or every word. */
function progressive(text: string): Out[] {
  const l = lettersOf(text)
  const n = l.c.length
  if (n < 10 || skip(text, l.c)) return []
  const chars = [...text]
  const wordNo: number[] = []
  let w = 0
  for (let i = 0; i < n; i++) {
    if (i > 0 && /[^\p{L}]/u.test(chars.slice(l.at[i - 1] + 1, l.at[i]).join(''))) w++
    wordNo.push(w)
  }
  const found: { fit: number; p: number[]; detail: string }[] = []
  for (const [unit, idx] of [
    ['letter', (i: number) => i],
    ['word', (i: number) => wordNo[i]],
  ] as const) {
    if (unit === 'word' && w < 3) continue
    for (let step = 1; step < 26; step++)
      for (let start = 0; start < 26; start++) {
        const p = l.c.map((c, i) => (((c - start - step * idx(i)) % 26) + 26) % 26)
        found.push({ fit: plainFitness(p, n), p, detail: `shift ${start} growing by ${step} every ${unit}` })
      }
  }
  found.sort((a, b) => b.fit - a.fit)
  return found.slice(0, 2).map((f) => ({ text: rebuild(text, l, f.p), detail: f.detail, freedom: 2 }))
}

const C = 'cipher' as const
const wrap = (f: (t: string) => Out[]) => (t: string, _ctx: Ctx) => f(t)

/** A number for a key: 1987, 2512, 31121999. Few enough to try them all. */
function gronsfeld(text: string, ctx: Ctx): Out[] {
  const l = lettersOf(text)
  const n = l.c.length
  if (n < 12 || skip(text, l.c)) return []
  const seen = new Set<string>()
  const read = scanDigits(l.c, 26, 6, ['en'], L, 60).map(({ key }) => {
    // 4242 is 42
    const len = key.findIndex((_, p) => p > 0 && key.length % p === 0 && key.every((x, i) => x === key[i % p]))
    const k = len > 0 ? key.slice(0, len) : key
    return { key: k, text: rebuild(text, l, l.c.map((c, i) => VIG(c, k[i % k.length]))) }
  })
  return read
    .filter((r) => r.key.length > 1 && r.key.some(Boolean) && !seen.has(r.text) && seen.add(r.text))
    .map((r) => ({ ...r, s: ctx.score(r.text) - 0.01 * r.key.length }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 12)
    .map((r, i) => ({ text: r.text, detail: `key ${r.key.join('')}`, freedom: 0.7 * r.key.length, keys: r.key.length === 8 ? 5.2 : r.key.length + 0.5, leaf: i > 1 }))
}

export const POLY: Transform[] = [
  { id: 'restartKey', heavy: true, label: 'Key restarting per line/word', group: 'Ciphers', kind: C, noRepeat: true, about: 'Vigenère or Beaufort whose key starts over at every line or every word', run: wrap(restartingKey) },
  { id: 'beaufort', heavy: true, label: 'Beaufort / Porta', group: 'Ciphers', kind: C, noRepeat: true, about: 'Keyless, every key length, like Vigenère', run: beaufortPorta,
    params: [{ key: 'dictWords', label: 'Dictionary size', default: 25000, min: 100, max: 105000, step: 100 }] },
  {
    id: 'autokey', heavy: true, label: 'Autokey', group: 'Ciphers', kind: C, noRepeat: true, run: autokey,
    about: 'A short primer, then the plaintext is its own key',
    params: [{ key: 'maxPrimer', label: 'Longest primer', default: 8, min: 1, max: 20 }],
  },
  { id: 'gronsfeld', heavy: true, label: 'Gronsfeld', group: 'Ciphers', kind: C, noRepeat: true, about: 'Vigenère with a number for a key: every number of 2 to 6 digits, and dates', run: gronsfeld },
  { id: 'progressive', label: 'Progressive shift', group: 'Ciphers', kind: C, noRepeat: true, about: 'Trithemius: the shift grows every letter or every word', run: wrap(progressive) },
]
