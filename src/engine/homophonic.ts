// One letter, several symbols: E is "%", "Z" or "7", picked at random, so no symbol stands out (both Zodiac ciphers,
// the Copiale manuscript, most diplomats before 1800). Solved without the key by annealing: give every symbol a
// letter, change one at a time, keep what makes likelier four-letter runs, and accept worse keys early on.
import { evidence } from './evidence'
import { EN_FREQ } from './poly'
import { quads } from './mono'
import type { Ctx, Out, Transform } from './transforms'

/** The text as symbol numbers: the numbers themselves in a list of numbers, single characters otherwise. */
export function symbolsOf(text: string): { ids: Int32Array; count: number } | null {
  const t = text.trim()
  const numbers = /^\d+(?:[\s,;.-]+\d+)+$/.test(t)
  const tokens = numbers ? t.match(/\d+/g)! : [...t.replace(/\s/g, '')]
  const seen = new Map<string, number>()
  const ids = Int32Array.from(tokens, (x) => {
    if (!seen.has(x)) seen.set(x, seen.size)
    return seen.get(x)!
  })
  return { ids, count: seen.size }
}

export function solveHomophonic(ids: Int32Array, count: number, ms: number, seedAt = 1): { plain: string; map: number[]; fit: number; runs: number } {
  const Q = quads()
  const n = ids.length
  const W = n - 3
  // the quadgrams every symbol is in, each once
  const lists = Array.from({ length: count }, () => [] as number[])
  for (let i = 0; i < W; i++) for (const s of new Set([ids[i], ids[i + 1], ids[i + 2], ids[i + 3]])) lists[s].push(i)
  const inQuad = lists.map((l) => Int32Array.from(l))
  const uses = new Int32Array(count)
  for (const s of ids) uses[s]++
  const want = Float64Array.from(EN_FREQ, (f) => f * n)
  // English has its share of every letter: without this, the climb writes "the these ether"
  const off = (l: number, c: number) => ((c - want[l]) * (c - want[l])) / (want[l] + 2)
  let seed = (n * 7919 + count * 104729 + seedAt * 15485863) | 1
  const rnd = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 4294967296
  }
  // letters drawn as often as English uses them
  const pick = new Uint8Array(1000)
  for (let l = 0, at = 0, sum = 0; l < 26; l++) for (sum += EN_FREQ[l]; at < 1000 && at / 1000 < sum; at++) pick[at] = l
  const p = new Uint8Array(n)
  const map = new Uint8Array(count)
  const now = new Float32Array(W)
  const have = new Int32Array(26)
  const stamp = new Int32Array(W)
  let tick = 0
  const quad = (i: number) => Q[((p[i] * 26 + p[i + 1]) * 26 + p[i + 2]) * 26 + p[i + 3]]
  const at: Int32Array[] = Array.from({ length: count }, () => new Int32Array(0))
  const where = Array.from({ length: count }, () => [] as number[])
  ids.forEach((s, i) => where[s].push(i))
  where.forEach((w, s) => (at[s] = Int32Array.from(w)))
  const put = (s: number, l: number) => {
    map[s] = l
    for (const i of at[s]) p[i] = l
  }
  const WEIGHT = 1.5
  let best = { fit: -Infinity, map: Array.from(map) }
  const stop = performance.now() + ms
  const STEPS = Math.max(120000, count * 5000)
  let runs = 0
  while (runs < 1 || performance.now() < stop) {
    runs++
    have.fill(0)
    for (let s = 0; s < count; s++) {
      put(s, pick[(rnd() * 1000) | 0])
      have[map[s]] += uses[s]
    }
    let f = 0
    for (let i = 0; i < W; i++) f += now[i] = quad(i)
    for (let l = 0; l < 26; l++) f -= WEIGHT * off(l, have[l])
    let top = { fit: f, map: Array.from(map) }
    for (let step = 0; step < STEPS; step++) {
      if ((step & 4095) === 0 && runs > 1 && performance.now() > stop) break
      const left = 1 - step / STEPS
      const temp = 9 * left * left + 0.5
      const s = (rnd() * count) | 0
      const a = map[s]
      // half the moves give one symbol another letter, half swap the letters of two symbols
      const s2 = rnd() < 0.5 ? (rnd() * count) | 0 : -1
      const b = s2 < 0 ? pick[(rnd() * 1000) | 0] : map[s2]
      if (a === b) continue
      put(s, b)
      if (s2 >= 0) put(s2, a)
      const moved = uses[s] - (s2 < 0 ? 0 : uses[s2])
      let d = WEIGHT * (off(a, have[a]) + off(b, have[b]) - off(a, have[a] - moved) - off(b, have[b] + moved))
      tick++
      for (const i of inQuad[s]) (stamp[i] = tick), (d += quad(i) - now[i])
      if (s2 >= 0) for (const i of inQuad[s2]) if (stamp[i] !== tick) d += quad(i) - now[i]
      if (d >= 0 || rnd() < Math.exp(d / temp)) {
        for (const i of inQuad[s]) now[i] = quad(i)
        if (s2 >= 0) for (const i of inQuad[s2]) now[i] = quad(i)
        have[a] -= moved
        have[b] += moved
        f += d
        if (f > top.fit + 1e-6) top = { fit: f, map: Array.from(map) }
      } else {
        put(s, a)
        if (s2 >= 0) put(s2, b)
      }
    }
    if (top.fit > best.fit) best = top
  }
  // four-letter runs mix up M and L ("so luch fun"): real words settle the last few symbols
  const read = (m: number[]) => Array.from(ids, (s) => String.fromCharCode(97 + m[s])).join('')
  const common = Array.from({ length: 26 }, (_, l) => l).sort((x, y) => EN_FREQ[y] - EN_FREQ[x]).slice(0, 21)
  let plain = read(best.map)
  let proof = evidence(plain, 'en')
  const order = Array.from({ length: count }, (_, s) => s).sort((x, y) => uses[y] - uses[x])
  for (let pass = 0, better = true; better && pass < 3; pass++) {
    better = false
    for (const s of order)
      for (const l of common) {
        if (performance.now() > stop + ms * 0.5) return { plain, map: best.map, fit: best.fit / W, runs }
        if (l === best.map[s]) continue
        const m = [...best.map]
        m[s] = l
        const t = read(m)
        const e = evidence(t, 'en')
        if (e > proof + 0.5) (best.map = m), (plain = t), (proof = e), (better = true)
      }
  }
  return { plain, map: best.map, fit: best.fit / W, runs }
}

function homophonic(text: string, ctx: Ctx): Out[] {
  if ((ctx.depth ?? 0) > 1 || ctx.clean === false) return []
  const parts = text.trim().split(/\s+/)
  const s = symbolsOf(text)
  if (!s) return []
  const n = s.ids.length
  // more symbols than letters, each used about five times or more: fewer and any key makes words
  if (n < 100 || s.count <= 26 || s.count > n / 4.5) return []
  // with the words left apart the word shapes (shapes.ts) say far more; blocks and lines of one length say nothing
  const sizes = parts.map((x) => [...x].length)
  const even = sizes.slice(0, -1).every((x) => x === sizes[0])
  if (parts.length > 1 && !even && !/^\d/.test(parts[0]) && n / parts.length < 8) return []
  const ms = Math.min(ctx.num(ctx.deep ? 'msDeep' : 'ms'), (ctx.msLeft ?? Infinity) * 0.6)
  if (ms < 300) return []
  const { plain, map } = solveHomophonic(s.ids, s.count, ms)
  return [{ text: plain, detail: `${s.count} symbols for ${new Set(map).size} letters`, freedom: Math.min(25, s.count / 2), keys: s.count * Math.log10(26) }]
}

export const HOMOPHONIC: Transform[] = [
  {
    id: 'homophonic', heavy: true, label: 'Several symbols per letter', group: 'Ciphers', kind: 'cipher', noRepeat: true, run: homophonic,
    about: 'Homophonic substitution, keyless (the Zodiac ciphers): needs about five uses of every symbol',
    params: [
      { key: 'ms', label: 'Time (ms)', default: 1500, min: 300, max: 60000, step: 100 },
      { key: 'msDeep', label: 'Time, deep (ms)', default: 4000, min: 300, max: 60000, step: 100 },
    ],
  },
]
