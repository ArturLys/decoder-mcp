// Transposition: the letters are all there, only moved. Rail fence, skip/scytale, columnar.
// They only run when the letter frequencies already look like the language: that's the giveaway.
import { alphabetById, chiPerLetter, letterCounts } from './alphabets'
import { arrangements } from './evidence'
import { plainFitness } from './mono'
import { latinIdx, realWords } from './text'
import type { Ctx, Out, Transform } from './transforms'

const en = alphabetById('en')

const fit = (s: string) => {
  const p = latinIdx(s)
  return plainFitness(p, p.length)
}

/** Letters that look like the language but don't read: worth reordering. */
function looksTransposed(text: string): boolean {
  const { counts, n } = letterCounts(text, en)
  if (n < 15) return false
  if (n / Math.max(1, text.replace(/\s/g, '').length) < 0.7) return false
  let ioc = 0
  for (const c of counts) ioc += c * (c - 1)
  ioc /= n * (n - 1)
  // short real text wanders in IoC (0.05 is common); its letter frequencies are the steadier giveaway
  return (n < 150 || ioc > 0.055) && chiPerLetter(counts, n, en) < 1.0
}

/** Keep the best `keep` of many readings by n-gram fitness. */
function best(cands: { text: string; detail: string; freedom: number }[], keep = 2): Out[] {
  return cands
    .map((c) => ({ ...c, f: fit(c.text) }))
    .sort((a, b) => b.f - a.f)
    .slice(0, keep)
    .map(({ text, detail, freedom }) => ({ text, detail, freedom }))
}

// ---------- rail fence ----------

function railDecode(chars: readonly string[], rails: number, offset: number): string {
  const n = chars.length
  const cycle = 2 * (rails - 1)
  const railOf = (i: number) => {
    const k = (i + offset) % cycle
    return k < rails ? k : cycle - k
  }
  const counts = new Array(rails).fill(0)
  for (let i = 0; i < n; i++) counts[railOf(i)]++
  const rows: string[][] = []
  let pos = 0
  for (let r = 0; r < rails; r++) {
    rows.push(chars.slice(pos, pos + counts[r]))
    pos += counts[r]
  }
  const next = new Array(rails).fill(0)
  let out = ''
  for (let i = 0; i < n; i++) {
    const r = railOf(i)
    out += rows[r][next[r]++]
  }
  return out
}

function railFence(text: string): Out[] {
  if (!looksTransposed(text)) return []
  const t = text.trim()
  const cands: { text: string; detail: string; freedom: number }[] = []
  // the whole text (spaces moved too) and the letters alone (spaces dropped first)
  for (const [what, chars] of [
    ['', [...t]],
    [', letters only', [...t.replace(/[^\p{L}]/gu, '')]],
  ] as const) {
    if (what && chars.length === [...t].length) continue
    for (let rails = 2; rails <= Math.min(12, Math.floor(chars.length / 2)); rails++)
      for (let off = 0; off < 2 * (rails - 1); off++)
        cands.push({ text: railDecode(chars, rails, off), detail: `${rails} rails${off ? `, offset ${off}` : ''}${what}`, freedom: off ? 2 : 1 })
  }
  return best(cands)
}

// ---------- columnar (and scytale, which is columnar with the key 1 2 3 …) ----------

/** Columnar decode: the ciphertext is the columns read in key order; short columns are the last ones. */
function columnarDecode(chars: string[], order: number[]): string {
  const n = chars.length
  const cols = order.length
  const rows = Math.ceil(n / cols)
  const full = n % cols || cols // columns with a letter in the last row
  const colLen = (c: number) => (c < full ? rows : rows - 1)
  const grid: string[][] = Array.from({ length: cols }, () => [])
  let pos = 0
  for (let r = 0; r < cols; r++) {
    const c = order[r]
    grid[c] = chars.slice(pos, pos + colLen(c))
    pos += colLen(c)
  }
  let out = ''
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (grid[c][r] !== undefined) out += grid[c][r]
  return out
}

function permutations(n: number): number[][] {
  const out: number[][] = []
  const rec = (a: number[], rest: number[]) => {
    if (!rest.length) return void out.push(a)
    rest.forEach((x, i) => rec([...a, x], [...rest.slice(0, i), ...rest.slice(i + 1)]))
  }
  rec([], [...Array(n).keys()])
  return out
}
const PERMS: number[][][] = []
const permsOf = (n: number) => (PERMS[n] ??= permutations(n))

function columnar(text: string, ctx: Ctx): Out[] {
  if ((ctx.depth ?? 0) > 2 || !looksTransposed(text)) return []
  const t = text.trim()
  const outs: { text: string; detail: string; freedom: number; f: number }[] = []
  const variants: [string, string[]][] = [['', [...t]]]
  const letters = [...t.replace(/[^\p{L}]/gu, '')]
  if (letters.length !== [...t].length) variants.push([', letters only', letters])
  const maxBrute = ctx.num(ctx.deep ? 'bruteDeep' : 'brute')
  for (const [what, chars] of variants) {
    for (let cols = 2; cols <= Math.min(ctx.num('maxCols'), Math.floor(chars.length / 2)); cols++) {
      // the best few orders by n-grams, then the one that reads as the most real words
      const top: { order: number[]; f: number }[] = []
      const keep = (order: number[], f: number) => {
        top.push({ order: [...order], f })
        top.sort((a, b) => b.f - a.f)
        if (top.length > 8) top.pop()
      }
      if (cols <= maxBrute) {
        for (const order of permsOf(cols)) {
          const f = fit(columnarDecode(chars, order))
          if (top.length < 8 || f > top[top.length - 1].f) keep(order, f)
        }
      } else {
        // too many orders to try: climb by swapping two columns, from a few starts
        for (let start = 0; start < 6; start++) {
          const order = [...Array(cols).keys()]
          for (let k = cols - 1; k > 0 && start; k--) {
            const j = (k * 7 + start * 13) % (k + 1)
            ;[order[k], order[j]] = [order[j], order[k]]
          }
          let f = fit(columnarDecode(chars, order))
          for (let improved = true; improved; ) {
            improved = false
            for (let i = 0; i < cols; i++)
              for (let j = i + 1; j < cols; j++) {
                ;[order[i], order[j]] = [order[j], order[i]]
                const g = fit(columnarDecode(chars, order))
                if (g > f + 1e-9) (f = g), (improved = true)
                else [order[i], order[j]] = [order[j], order[i]]
              }
          }
          keep(order, f)
          // a cyclic shift of the right order reads almost as well by n-grams: offer every rotation
          for (let r = 1; r < cols; r++) {
            const rot = [...order.slice(r), ...order.slice(0, r)]
            keep(rot, fit(columnarDecode(chars, rot)))
          }
        }
      }
      for (const { order, f } of top) {
        const identity = order.every((x, i) => x === i)
        const text = columnarDecode(chars, order)
        outs.push({
          text,
          detail: identity ? `scytale, ${cols} columns${what}` : `${cols} columns, read in order ${order.map((x) => x + 1).join(' ')}${what}`,
          // the order of the columns was fitted; a plain scytale only picks the width
          freedom: identity ? 1 : cols,
          f: realWords(text) + 0.01 * f,
        })
      }
    }
    // a scytale only picks its width, so wide ones are cheap to try
    for (let cols = ctx.num('maxCols') + 1; cols <= Math.floor(chars.length / 2); cols++) {
      const order = [...Array(cols).keys()]
      const text = columnarDecode(chars, order)
      outs.push({ text, detail: `scytale, ${cols} columns${what}`, freedom: 1, f: realWords(text) + 0.01 * fit(text) })
    }
  }
  outs.sort((a, b) => b.f - a.f)
  return outs.slice(0, 2).map(({ text, detail, freedom }) => ({ text, detail, freedom, keys: 1 + arrangements(freedom, freedom) }))
}

/** Skip cipher: the plaintext is every k-th character of the ciphertext, wrapping around. */
function skip(text: string): Out[] {
  if (!looksTransposed(text)) return []
  // a block of equal lines is how it was written down: the breaks were never letters of it
  const lines = text.trim().split(/\r?\n/)
  const block = lines.length > 2 && lines[0].length > 4 && lines.slice(0, -1).every((l) => l.length === lines[0].length)
  const chars = [...(block ? lines.join('') : text.trim())]
  const n = chars.length
  if (n > 600) return []
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const cands: { text: string; detail: string; freedom: number }[] = []
  for (let k = 2; k < n - 1; k++) {
    if (gcd(k, n) !== 1) continue
    let out = ''
    for (let i = 0; i < n; i++) out += chars[(i * k) % n]
    cands.push({ text: out, detail: `every ${k}th character`, freedom: 1 })
  }
  return best(cands)
}

// ---------- routes ----------

/** Ways to walk a grid of r rows and c columns, as the cell (row by row) visited at each step. */
function routes(r: number, c: number): [string, number[]][] {
  const cell = (i: number, j: number) => i * c + j
  const out: [string, number[]][] = []
  const spiral = (): number[] => {
    const w: number[] = []
    let [t, b, l, e] = [0, r - 1, 0, c - 1]
    while (t <= b && l <= e) {
      for (let j = l; j <= e; j++) w.push(cell(t, j))
      t++
      for (let i = t; i <= b; i++) w.push(cell(i, e))
      e--
      if (t <= b) for (let j = e; j >= l; j--) w.push(cell(b, j))
      b--
      if (l <= e) for (let i = b; i >= t; i--) w.push(cell(i, l))
      l++
    }
    return w
  }
  // the same walk started at another corner: the grid mirrored left to right, top to bottom, or both
  const mirrors: [string, (x: number) => number][] = [
    ['top left', (x) => x],
    ['top right', (x) => cell(Math.floor(x / c), c - 1 - (x % c))],
    ['bottom left', (x) => cell(r - 1 - Math.floor(x / c), x % c)],
    ['bottom right', (x) => cell(r - 1 - Math.floor(x / c), c - 1 - (x % c))],
  ]
  // clockwise from the top left; going down first is the walk of the flipped grid
  const down: number[] = []
  {
    let [t, b, l, e] = [0, r - 1, 0, c - 1]
    while (t <= b && l <= e) {
      for (let i = t; i <= b; i++) down.push(cell(i, l))
      l++
      for (let j = l; j <= e; j++) down.push(cell(b, j))
      b--
      if (l <= e) for (let i = b; i >= t; i--) down.push(cell(i, e))
      e--
      if (t <= b) for (let j = e; j >= l; j--) down.push(cell(t, j))
      t++
    }
  }
  const snakeRows = [...Array(r * c).keys()].map((x) => (Math.floor(x / c) % 2 ? cell(Math.floor(x / c), c - 1 - (x % c)) : x))
  const snakeCols = [...Array(r * c).keys()].map((x) => { const j = Math.floor(x / r); const i = x % r; return cell(j % 2 ? r - 1 - i : i, j) })
  const diagonal: number[] = []
  const zigzag: number[] = []
  for (let d = 0; d < r + c - 1; d++) {
    const line: number[] = []
    for (let i = 0; i < r; i++) if (d - i >= 0 && d - i < c) line.push(cell(i, d - i))
    diagonal.push(...line)
    zigzag.push(...(d % 2 ? line : [...line].reverse()))
  }
  for (const [name, walk] of [['spiral', spiral()], ['spiral, down first', down], ['snake, row by row', snakeRows], ['snake, column by column', snakeCols], ['diagonals', diagonal], ['zigzag diagonals', zigzag]] as const)
    for (const [corner, m] of mirrors) out.push([`${name}, from the ${corner}`, walk.map(m)])
  // on a grid two wide some walks are the text itself, or the text backwards: nothing was undone
  return out.filter(([, w]) => !w.every((x, i) => x === i) && !w.every((x, i) => x === r * c - 1 - i))
}

/** Written into a grid one way and read out another: spirals, snakes, diagonals, on every grid the letters fill. */
function route(text: string, ctx: Ctx): Out[] {
  // run-on text that reads is the message, not a grid
  if (ctx.score(text) >= 0.5) return []
  // the filler that squares the grid off isn't part of the message
  if (!looksTransposed(text.replace(/x/gi, ''))) return []
  const chars = [...text.replace(/[^\p{L}\p{N}]/gu, '')]
  const n = chars.length
  if (n < 12 || n > 400) return []
  const cands: { text: string; detail: string; freedom: number }[] = []
  for (let r = 2; r <= n / 2; r++) {
    if (n % r) continue
    const c = n / r
    for (const [name, walk] of routes(r, c)) {
      const into: string[] = new Array(n)
      walk.forEach((x, i) => (into[x] = chars[i]))
      const how = `${r}×${c} grid, ${name}`
      // the padding that filled the grid up goes
      const tidy = (t: string) => t.replace(/(.)\1{2,}$|x{2,}$/i, '')
      cands.push({ text: tidy(into.join('')), detail: how, freedom: 1 }, { text: tidy(walk.map((x) => chars[x]).join('')), detail: `${how}, the other way round`, freedom: 1 })
    }
  }
  const seen = new Set<string>()
  const keys = Math.log10(Math.max(1, cands.length))
  return best(cands.filter((x) => !seen.has(x.text) && seen.add(x.text)), 3).map((o) => ({ ...o, keys }))
}

/** Neighbours changed places: "pOnet ehw niod". Over all characters, or inside each word. */
function swapPairs(text: string, ctx: Ctx): Out[] {
  if (!ctx.clean || [...text].length < 6 || !/\p{L}{2}/u.test(text)) return []
  const swap = (t: string, from = 0) => {
    const a = [...t]
    for (let i = from; i + 1 < a.length; i += 2) [a[i], a[i + 1]] = [a[i + 1], a[i]]
    return a.join('')
  }
  const seen = new Set([text])
  const halves = [...text]
  return [
    { text: swap(text), detail: 'neighbours swapped' },
    { text: text.replace(/\p{L}+/gu, (w) => swap(w)), detail: 'neighbours swapped inside each word' },
    { text: swap(text, 1), detail: 'neighbours swapped from the second character' },
    // (a sentence cut in two reads just as well either way round, so only on one unbroken run)
    ...(/\s/.test(text.trim()) ? [] : [{ text: halves.slice(Math.ceil(halves.length / 2)).join('') + halves.slice(0, Math.ceil(halves.length / 2)).join(''), detail: 'the two halves changed places' }]),
  ].filter((o) => !seen.has(o.text) && seen.add(o.text)).map((o) => ({ ...o, keys: 0.6 }))
}

/** Every 2nd to 5th character is the message and the rest is filler: "Mxeqeztj kmvew". */
function everyChar(text: string, ctx: Ctx): Out[] {
  if (!ctx.clean || ctx.score(text) >= 0.5) return []
  const outs: (Out & { f: number })[] = []
  const seen = new Set<string>()
  // over the characters as they stand (a hidden space is a space), then over the letters alone
  for (const [what, chars] of [['character', [...text.trim()]], ['letter', [...text.replace(/[^\p{L}\p{N}]/gu, '')]]] as const) {
    if (chars.length < 16 || chars.length > 2000 || chars.filter((c) => /\p{L}/u.test(c)).length < 0.6 * chars.length) continue
    for (let n = 2; n <= 5; n++)
      for (let k = 0; k < n; k++) {
        const t = chars.filter((_, i) => i % n === k).join('').trim()
        if (t.replace(/[^\p{L}]/gu, '').length < 8 || seen.has(t)) continue
        seen.add(t)
        outs.push({ text: t, detail: `every ${n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`} ${what}, from the ${k + 1}${['st', 'nd', 'rd'][k] ?? 'th'}`, cost: 0.03, keys: 1.5, f: fit(t) })
      }
  }
  return outs.sort((a, b) => b.f - a.f).slice(0, 3).map(({ f: _f, ...o }) => o)
}

const C = 'cipher' as const
const wrap = (f: (t: string) => Out[]) => (t: string, _ctx: Ctx) => f(t)

export const TRANS: Transform[] = [
  { id: 'railFence', label: 'Rail fence', group: 'Ciphers', kind: C, noRepeat: true, about: 'Every rail count and offset, with or without spaces', run: wrap(railFence) },
  {
    id: 'columnar', heavy: true, label: 'Columnar / scytale', group: 'Ciphers', kind: C, noRepeat: true, run: columnar,
    about: 'Written in rows, read by columns in key order (scytale: plain order)',
    params: [
      { key: 'maxCols', label: 'Most columns', default: 12, min: 2, max: 20 },
      { key: 'brute', label: 'Try every order up to (columns)', default: 6, min: 2, max: 8 },
      { key: 'bruteDeep', label: 'Try every order up to (deep)', default: 7, min: 2, max: 9 },
    ],
  },
  { id: 'route', label: 'Grid route', group: 'Ciphers', kind: C, noRepeat: true, about: 'Written into a grid and read in a spiral, snake or diagonals', run: route },
  { id: 'swapPairs', label: 'Swapped places', group: 'Ciphers', kind: C, noRepeat: true, about: 'Every two neighbours swapped (ehll owrol d), or the two halves', run: swapPairs },
  { id: 'everyChar', label: 'Every n-th letter', group: 'Ciphers', kind: C, noRepeat: true, about: 'Filler between the real letters: every 2nd to 5th one counts', run: everyChar },
  { id: 'skip', label: 'Skip', group: 'Ciphers', kind: C, noRepeat: true, about: 'Every k-th character, wrapping around', run: wrap(skip) },
]
