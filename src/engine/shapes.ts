// Substitution by word shapes: how a person (or quipqiup) cracks a short substitution that kept its spaces.
// ")RR6 ZR =6 6UR" has the shapes ABBC AB CB BDA: ")RR6" can only be meet/been/keep/…, "6UR" a three-letter word
// with no repeated letter, and one key has to fit them all. Every cipher word starts with every dictionary word of
// its shape. Each symbol keeps only the letters all its words still allow, each word only the readings its symbols
// still allow, round and round until nothing changes (most real ones are solved right there); then the tightest
// word is guessed and it goes round again. That finds *every* key that reads, cheapest first, and the count is the
// price: one key that reads is a decode, forty are a guess.
// Any symbols can be the cipher letters (digits, brackets, upper and lower case as different symbols), which the
// letter-statistics solvers can't take, and it needs no statistics, so one sentence is enough.
import { arrangements } from './evidence'
import { knownLogP, strictLogP, strictSentenceLogP } from './flow'
import { wellFormed } from './noise'
import { LANG_NAMES, dictionaryWords, keyWords, shortOk, type ModelLang } from './score'
import type { Ctx, Out, Transform } from './transforms'

// ---------- what a symbol can stand for ----------
// Letters are 0…: in symbol mode 0–25, then 26–51 the same letters as capitals (their own symbols), then marks.
// Two symbols never share a letter or a capital; marks are shared (a text has both "," and ".").
const CAP = 26
/** . , ! ? ; : after a word; which of them is settled when the text is written out */
const MARK = 52
/** " or ( before a word, " or ) after it */
const QUOTE = 53
/** the ' in don't */
const APOS = 54

// Costs are −log10 of how likely something is, like flow.ts: "the" 1.4, "workshop" 5.4.
/** words at least this common are tried first (about 20,000 of them) */
const COMMON = 5.6
/** a real word the frequency list doesn't have */
const RARE = 7
/** a word left unread: a name, a typo, slang */
const UNKNOWN = 7.5
/** keys this much dearer than the cheapest still count: word order decides between them afterwards */
const WINDOW = 9
/** most keys kept */
/** how many readings of one word are weighed under one key */
const MEMBERS = 80
/** how many readings go out for a person or Instinct to look over */
const WIDE = 120
const KEEP = 1500
/** the key is worked out on this many words; the rest of a long text is read with it */
const MAX_WORDS = 60

const SHORT_EN = new Set('a i of to in it is on at be as by we he an or do if my me no so up us go am oh hi ok'.split(' '))
// what stands in front of 't, 's, 'm…: null = any word. The frequency lists split at the apostrophe, so the
// pieces are priced here
const NT: Record<string, number> = { don: 2.7, can: 3, didn: 3, doesn: 3.3, isn: 3.3, won: 3.3, wasn: 3.4, couldn: 3.6, wouldn: 3.6, aren: 3.6, haven: 3.6, shouldn: 3.9, weren: 3.9, hasn: 3.9, hadn: 4, ain: 4 }
const TAILS: { tail: string; extra: number; stems: string[] | null }[] = [
  { tail: 't', extra: 0, stems: Object.keys(NT) },
  { tail: 's', extra: 0.5, stems: null },
  { tail: 'm', extra: 0.2, stems: ['i'] },
  { tail: 'd', extra: 0.8, stems: 'i you he she we they it who that there'.split(' ') },
  { tail: 'll', extra: 0.6, stems: 'i you he she we they it that there who what'.split(' ') },
  { tail: 're', extra: 0.5, stems: 'you we they what who there'.split(' ') },
  { tail: 've', extra: 0.6, stems: 'i you we they could would should might must'.split(' ') },
]

interface Entry {
  word: string
  /** its letters as values */
  v: Uint8Array
  cost: number
}

interface Vocab {
  lang: ModelLang
  /** plain letters, value = index */
  abc: string
  /** words by shape, commonest first */
  byShape: Map<string, Entry[]>
  /** words by the shape of everything after the first letter: for a capital, which is a symbol of its own */
  byRest: Map<string, Entry[]>
  cost: Map<string, number>
}

/** "meet" → "abbc": where the letters of a word repeat. */
function shape(xs: ArrayLike<number>, from = 0, to = xs.length): string {
  const firsts: number[] = []
  let out = ''
  for (let i = from; i < to; i++) {
    let k = firsts.indexOf(xs[i])
    if (k < 0) k = firsts.push(xs[i]) - 1
    out += String.fromCharCode(97 + k)
  }
  return out
}

const vocabs = new Map<ModelLang, Vocab>()
function vocab(lang: ModelLang): Vocab {
  const had = vocabs.get(lang)
  if (had) return had
  const priced: [string, number][] = []
  let abc = 'abcdefghijklmnopqrstuvwxyz'
  if (lang === 'en') {
    const common = new Set(dictionaryWords('en'))
    for (const w of keyWords('en', Infinity)) {
      if (!/^[a-z]+$/.test(w) || (w.length <= 2 && !SHORT_EN.has(w))) continue
      const lp = knownLogP(w)
      priced.push([w, lp !== undefined ? Math.max(1.4, -lp) : common.has(w) ? 5.5 : RARE])
    }
    for (const [w, c] of Object.entries(NT)) priced.push([w, c + 0.5])
  } else {
    // no frequency table: the rank in the word list prices a word (Zipf). The alphabet is the letters the list uses
    const words = dictionaryWords(lang).filter((w) => /^\p{L}+$/u.test(w))
    const seen = new Map<string, number>()
    for (const w of words) for (const c of w) seen.set(c, (seen.get(c) ?? 0) + 1)
    abc = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([c]) => c).join('')
    const ok = shortOk(lang)
    words.forEach((w, rank) => {
      if ([...w].length <= 2 && !ok.has(w)) return
      if ([...w].every((c) => abc.includes(c))) priced.push([w, 1.6 + Math.log10(rank + 1)])
    })
  }
  const v: Vocab = { lang, abc, byShape: new Map(), byRest: new Map(), cost: new Map() }
  priced.sort((a, b) => a[1] - b[1])
  for (const [word, cost] of priced) {
    if (v.cost.has(word)) continue
    v.cost.set(word, cost)
    const e: Entry = { word, v: Uint8Array.from([...word], (c) => abc.indexOf(c)), cost }
    for (const [map, key] of [[v.byShape, shape(e.v)], [v.byRest, shape(e.v, 1)]] as const) {
      const list = map.get(key)
      if (list) list.push(e)
      else map.set(key, [e])
    }
  }
  vocabs.set(lang, v)
  return v
}
/** Build the English tables now, so no search pays for them out of its budget. */
export const warmShapes = () => void vocab('en')

// ---------- the puzzle ----------

interface Tok {
  /** the word as symbol ids */
  seq: number[]
  /** its different symbols, in order of first appearance: the columns of a reading */
  syms: number[]
  /** how often it occurs, and where: opening the text, after a word that may end a sentence, closing the text */
  n: number
  atStart: number
  afterEnd: number
  atEnd: number
  /** letters mode: what follows an apostrophe ('s, 't, 'll) */
  tail: boolean
  /** readings, cheapest first: `vals[r * syms.length + column]`, `cost[r]` */
  vals: Int8Array
  cost: Float32Array
  /** per column: a symbol no other word has. Readings that differ only there constrain nothing else, so the
   *  search treats them as one (`grp`, the same id for the same values in the shared columns) and word order
   *  picks among them at the end: "?e?" is key, few, yes or new, and only the sentence can say which */
  priv: Uint8Array
  grp: Int32Array
  groups: number
}

interface Puzzle {
  /** every non-space character is a cipher symbol (else: letters, case folded, punctuation as written) */
  symbols: boolean
  chars: string[]
  /** per character: its symbol, or -1 for what is copied as it is */
  symAt: Int16Array
  S: number
  toks: Tok[]
  /** how many words the key is worked out on */
  words: number
  /** those words in reading order, as tokens */
  order: number[]
  tokOf: number[][]
  canCap: Uint8Array
  canTrail: Uint8Array
  canLead: Uint8Array
  canApos: Uint8Array
  /** stands at the front of some word */
  starts: Uint8Array
}

/** Ordinary writing: words of letters in one case pattern, the usual punctuation around them, numbers. */
export function writtenInLetters(text: string): boolean {
  const words = text.trim().split(/\s+/)
  if (!/\p{L}/u.test(text)) return false
  let odd = 0
  for (const w of words) {
    if (/^\p{P}*\d[\d.,:]*\p{P}*$/u.test(w) || /^[\p{P}\p{S}]+$/u.test(w)) continue
    if (!/^["'“‘(\[]*\p{L}+(?:['’\-]\p{L}+)*[.,!?;:"'”’)\]…]*$/u.test(w)) odd++
    else if ((w.match(/\p{L}+/gu) ?? []).some((run) => !/^(?:\p{Ll}+|\p{Lu}+|\p{Lu}\p{Ll}+)$/u.test(run))) odd++
  }
  return odd <= words.length * 0.1
}

function parse(text: string): Puzzle {
  const symbols = !writtenInLetters(text)
  const chars = [...text]
  const symAt = new Int16Array(chars.length).fill(-1)
  const ids = new Map<string, number>()
  const words: { seq: number[]; tail: boolean }[] = []
  let cur: number[] | null = null
  chars.forEach((raw, i) => {
    const isSym = symbols ? !/\s/.test(raw) : /\p{L}/u.test(raw)
    if (!isSym) return void (cur = null)
    const c = symbols ? raw : raw.toLowerCase()
    let id = ids.get(c)
    if (id === undefined) ids.set(c, (id = ids.size))
    symAt[i] = id
    if (!cur) words.push({ seq: (cur = []), tail: !symbols && i > 1 && /['’]/.test(chars[i - 1]) && /\p{L}/u.test(chars[i - 2]) })
    cur.push(id)
  })
  const S = ids.size
  // where each symbol stands in its words decides what it may be
  const canCap = new Uint8Array(S).fill(1)
  const canApos = new Uint8Array(S).fill(1)
  const starts = new Uint8Array(S)
  const trail = new Uint8Array(S).fill(1)
  for (const { seq } of words)
    seq.forEach((s, p) => {
      const n = seq.length
      if (p > 0) canCap[s] = 0
      if (p === 0 && n > 1) starts[s] = 1
      if (p < 1 || p > n - 2) canApos[s] = 0
      if (p !== n - 1 || n < 2) trail[s] = 0
    })
  // marks pile up at the end of a word ('?"', "..."): a symbol only ever followed by marks may be one too
  for (let grew = true; grew; ) {
    grew = false
    for (let s = 0; s < S; s++) {
      if (trail[s]) continue
      let ok = true
      let seen = false
      for (const { seq } of words)
        seq.forEach((x, p) => {
          if (x !== s) return
          seen = true
          if (p < 1 || seq.length - 1 - p > 2 || seq.slice(p + 1).some((y) => y !== s && !trail[y])) ok = false
        })
      if (ok && seen) (trail[s] = 1), (grew = true)
    }
  }
  // a quote or bracket: in front of words, or among the marks behind them
  const canLead = new Uint8Array(S)
  for (let s = 0; s < S; s++) {
    let ok = !!starts[s]
    for (const { seq } of words) seq.forEach((x, p) => x === s && p > 0 && seq.slice(p).some((y) => y !== s && !trail[y]) && (ok = false))
    canLead[s] = ok ? 1 : 0
  }
  // a capital may come second, behind an opening quote
  for (let s = 0; s < S; s++) {
    if (canCap[s]) continue
    let ok = true
    for (const { seq } of words) seq.forEach((x, p) => x === s && !(p === 0 || (p === 1 && canLead[seq[0]])) && (ok = false))
    canCap[s] = ok ? 1 : 0
  }
  const toks: Tok[] = []
  const byKey = new Map<string, number>()
  const used = words.slice(0, MAX_WORDS)
  const order: number[] = []
  used.forEach(({ seq, tail }, i) => {
    const key = `${tail ? "'" : ''}${seq.join(',')}`
    let id = byKey.get(key)
    if (id === undefined) {
      byKey.set(key, (id = toks.length))
      toks.push({ seq, syms: [...new Set(seq)], n: 0, atStart: 0, afterEnd: 0, atEnd: 0, tail, vals: new Int8Array(0), cost: new Float32Array(0), priv: new Uint8Array(0), grp: new Int32Array(0), groups: 0 })
    }
    order.push(id)
    const t = toks[id]
    t.n++
    if (i === 0) t.atStart++
    else if (trail[used[i - 1].seq[used[i - 1].seq.length - 1]]) t.afterEnd++
    if (i === words.length - 1) t.atEnd++
  })
  const tokOf: number[][] = Array.from({ length: S }, () => [])
  toks.forEach((t, w) => t.syms.forEach((s) => tokOf[s].push(w)))
  return { symbols, chars, symAt, S, toks, words: used.length, order, tokOf, canCap, canTrail: trail, canLead, canApos, starts }
}

/** Every reading of a word: dictionary words of its shape no dearer than `maxCost`, in symbol mode also with a
 *  capital in front, marks around it, or an apostrophe inside. Cheapest first. */
function readings(p: Puzzle, t: Tok, voc: Vocab, maxCost: number): void {
  const k = t.syms.length
  const col = new Map(t.syms.map((s, j) => [s, j]))
  const V: number[] = []
  const C: number[] = []
  /** one reading: `letters` over `core` (the first a capital when `cap`), the other columns as in `base` */
  const emit = (base: number[], core: number[], letters: ArrayLike<number>, cap: boolean, word: string, cost: number) => {
    const at = V.length
    for (let j = 0; j < k; j++) V.push(base[j])
    for (let i = 0; i < core.length; i++) V[at + col.get(core[i])!] = letters[i] + (cap && i === 0 ? CAP : 0)
    let c = cost * t.n
    if (p.symbols) {
      // "I" is written with a capital anywhere; other words mostly where a sentence starts
      if (word === 'i') c += cap ? 0 : 0.6 * t.n
      else c += cap ? 0.2 * t.afterEnd + 1.8 * (t.n - t.atStart - t.afterEnd) : 0.4 * t.atStart
    }
    C.push(c)
  }
  const whole = (base: number[], core: number[], extra: number) => {
    for (const e of voc.byShape.get(shape(core)) ?? []) {
      if (e.cost > maxCost) break
      emit(base, core, e.v, false, e.word, e.cost + extra)
    }
    if (!p.symbols) return
    if (p.canCap[core[0]])
      for (const e of voc.byRest.get(shape(core, 1)) ?? []) {
        if (e.cost > maxCost) break
        if (e.v.length === core.length) emit(base, core, e.v, true, e.word, e.cost + extra)
      }
    // "don't", "it's", "we'll": a stem, the apostrophe's own symbol, a tail
    for (const { tail, extra: more, stems } of TAILS) {
      const a = core.length - tail.length - 1
      if (a < 1) continue
      const ap = core[a]
      if (!p.canApos[ap] || core.indexOf(ap) !== a || core.lastIndexOf(ap) !== a) continue
      const stem = core.slice(0, a)
      const rest = core.slice(a + 1)
      const tv = [...tail].map((c) => voc.abc.indexOf(c))
      if (shape(rest) !== shape(tv)) continue
      const b2 = [...base]
      b2[col.get(ap)!] = APOS
      const lettered = [...stem, ...rest]
      for (const cap of p.canCap[stem[0]] ? [false, true] : [false]) {
        for (const e of (cap ? voc.byRest.get(shape(stem, 1)) : voc.byShape.get(shape(stem))) ?? []) {
          if (e.v.length !== stem.length) continue
          if (stems ? !stems.includes(e.word) : e.cost > maxCost) continue
          // the tail's symbols agree with the stem's where they are the same symbol, and differ where they aren't
          let ok = true
          for (let i = 0; i < rest.length && ok; i++) {
            const at = stem.indexOf(rest[i])
            ok = at >= 0 ? e.v[at] === tv[i] && !(cap && at === 0) : !stem.some((_, j) => e.v[j] === tv[i] && !(cap && j === 0))
          }
          if (ok) emit(b2, lettered, [...e.v, ...tv], cap, e.word, (tail === 't' ? NT[e.word] : e.cost) + more + extra)
        }
      }
    }
  }
  const n = t.seq.length
  if (!p.symbols) {
    const base = new Array<number>(k).fill(0)
    if (t.tail && voc.lang === 'en') {
      for (const { tail } of TAILS) {
        const tv = [...tail].map((c) => voc.abc.indexOf(c))
        if (tv.length === n && shape(tv) === shape(t.seq)) emit(base, t.seq, tv, false, tail, 2)
      }
    } else whole(base, t.seq, 0)
  } else
    for (let L = 0; L <= 1; L++) {
      if (L && (n < 2 || !p.canLead[t.seq[0]])) continue
      for (let T = 0; T <= 3 && n - L - T >= 1; T++) {
        if (T && !p.canTrail[t.seq[n - T]]) break
        if (T === 3 && !(t.seq[n - 1] === t.seq[n - 2] && t.seq[n - 2] === t.seq[n - 3])) continue
        const core = t.seq.slice(L, n - T)
        const marks = [...t.seq.slice(0, L), ...t.seq.slice(n - T)]
        // a symbol is a mark or a letter, not both in one word
        if (core.some((s) => marks.includes(s))) continue
        const base = new Array<number>(k).fill(0)
        if (L) base[col.get(t.seq[0])!] = QUOTE
        for (const s of t.seq.slice(n - T)) base[col.get(s)!] = p.starts[s] ? QUOTE : MARK
        // a text ends on a mark, a word inside it mostly doesn't
        // (rate() prices the same things the same way, once the whole text is written out)
        const quotes = (L ? 1 : 0) + t.seq.slice(n - T).filter((s) => p.starts[s]).length
        whole(base, core, 1.5 * quotes + (T ? (1 * (t.n - t.atEnd)) / t.n : (0.3 * t.atEnd) / t.n) + (T >= 2 ? 1.5 : 0))
      }
    }
  const idx = C.map((_, i) => i).sort((a, b) => C[a] - C[b])
  t.cost = Float32Array.from(idx, (i) => C[i])
  t.vals = new Int8Array(idx.length * k)
  idx.forEach((i, r) => {
    for (let j = 0; j < k; j++) t.vals[r * k + j] = V[i * k + j]
  })
  t.priv = Uint8Array.from(t.syms, (s) => (p.tokOf[s].length === 1 ? 1 : 0))
  const ids = new Map<string, number>()
  t.grp = new Int32Array(idx.length)
  for (let r = 0; r < idx.length; r++) {
    let key = ''
    for (let j = 0; j < k; j++) key += t.priv[j] ? '.' : String.fromCharCode(48 + t.vals[r * k + j])
    let g = ids.get(key)
    if (g === undefined) ids.set(key, (g = ids.size))
    t.grp[r] = g
  }
  t.groups = ids.size
}

// ---------- the search ----------

interface Sol {
  /** symbol → value, -1 where nothing settled it (yet: a word's own symbols are settled by `finish`) */
  key: Int8Array
  cost: number
  /** tokens left unread */
  skipped: number[]
  /** per token: the readings still open, all one group */
  live: Int32Array[]
}

interface Found {
  sols: Sol[]
  /** nothing dearer than this is looked at */
  bound: number
  best: number
  /** false when time ran out before every key was seen */
  complete: boolean
  /** keys by the thousand: nothing pins this text down */
  flood: boolean
}

interface State {
  /** per symbol: the values still possible, as two 32-bit masks */
  lo: Int32Array
  hi: Int32Array
  /** per token: the readings still possible, cheapest first */
  live: Int32Array[]
}

const SHARED_HI = (1 << (MARK - 32)) | (1 << (QUOTE - 32)) | (1 << (APOS - 32))
const single = (lo: number, hi: number) => (lo ? !hi && !(lo & (lo - 1)) : hi !== 0 && !(hi & (hi - 1)))

/** Every key under which all words but the `skip`ped ones read, within the bound, into `f`. */
function enumerate(p: Puzzle, skip: number[], f: Found, deadline: number): void {
  const { toks, S, tokOf } = p
  const on = new Uint8Array(toks.length).fill(1)
  let base = 0
  for (const w of skip) (on[w] = 0), (base += UNKNOWN * toks[w].n)
  const act = toks.map((_, w) => w).filter((w) => on[w])
  if (act.some((w) => !toks[w].cost.length)) return
  const need = new Uint8Array(S)
  for (const w of act) for (const s of toks[w].syms) need[s] = 1
  const sharedHi = p.symbols ? SHARED_HI : 0
  const ulo = new Int32Array(Math.max(...toks.map((t) => t.syms.length)))
  const uhi = new Int32Array(ulo.length)
  const buf = new Int32Array(Math.max(1, ...toks.map((t) => t.cost.length)))
  const queued = new Uint8Array(toks.length)

  /** Tighten until nothing changes; false when some word has no reading left. A reading dearer than the word's
   *  cheapest by more than `slack` can't be in a key under the bound, so it goes too. */
  const propagate = (st: State, start: number[], slack = Infinity): boolean => {
    const tq = start.slice()
    for (const w of tq) queued[w] = 1
    const sq: number[] = []
    const fail = () => {
      for (const w of tq) queued[w] = 0
      return false
    }
    for (;;) {
      while (sq.length) {
        const s = sq.pop()!
        const lo = st.lo[s]
        const hi = st.hi[s]
        // one letter left for this symbol: no other symbol can have it
        if (single(lo, hi) && !(hi & sharedHi))
          for (let o = 0; o < S; o++) {
            if (o === s || !((st.lo[o] & lo) | (st.hi[o] & hi))) continue
            st.lo[o] &= ~lo
            st.hi[o] &= ~hi
            if (!st.lo[o] && !st.hi[o] && need[o]) return fail()
            sq.push(o)
          }
        for (const w of tokOf[s]) if (on[w] && !queued[w]) (queued[w] = 1), tq.push(w)
      }
      if (!tq.length) return true
      const w = tq.pop()!
      queued[w] = 0
      const t = toks[w]
      const k = t.syms.length
      const lv = st.live[w]
      ulo.fill(0, 0, k)
      uhi.fill(0, 0, k)
      let m = 0
      const most = t.cost[lv[0]] + slack
      for (let i = 0; i < lv.length; i++) {
        if (t.cost[lv[i]] > most) break
        const off = lv[i] * k
        let ok = true
        for (let j = 0; j < k; j++) {
          const v = t.vals[off + j]
          if (!((v < 32 ? st.lo[t.syms[j]] >>> v : st.hi[t.syms[j]] >>> (v - 32)) & 1)) {
            ok = false
            break
          }
        }
        if (!ok) continue
        buf[m++] = lv[i]
        for (let j = 0; j < k; j++) {
          const v = t.vals[off + j]
          if (v < 32) ulo[j] |= 1 << v
          else uhi[j] |= 1 << (v - 32)
        }
      }
      if (!m) return fail()
      if (m !== lv.length) st.live[w] = buf.slice(0, m)
      for (let j = 0; j < k; j++) {
        const s = t.syms[j]
        const lo = st.lo[s] & ulo[j]
        const hi = st.hi[s] & uhi[j]
        if (lo === st.lo[s] && hi === st.hi[s]) continue
        st.lo[s] = lo
        st.hi[s] = hi
        sq.push(s)
      }
    }
  }

  let nodes = 0
  let stop = false
  /** this pass looks at keys dearer than `floor` (the last pass had those) and no dearer than `ceiling` */
  let floor = -Infinity
  let ceiling = Infinity
  const lower = (st: State) => {
    let lb = base
    for (const w of act) lb += toks[w].cost[st.live[w][0]]
    return lb
  }
  // how many groups a token still has open, counted up to `most`
  const stamp = toks.map((t) => new Int32Array(t.groups))
  let tick = 0
  const groupsOpen = (w: number, lv: Int32Array, most: number) => {
    const g = toks[w].grp
    const seen = stamp[w]
    tick++
    let n = 0
    for (let i = 0; i < lv.length && n < most; i++) if (seen[g[lv[i]]] !== tick) (seen[g[lv[i]]] = tick), n++
    return n
  }
  const dfs = (st: State): void => {
    if ((++nodes & 15) === 0 && performance.now() > deadline) (stop = true), (f.complete = false)
    if (stop) return
    const bound = Math.min(ceiling, f.bound)
    let lb = base
    let pick = -1
    let fewest = Infinity
    for (const w of act) {
      const lv = st.live[w]
      lb += toks[w].cost[lv[0]]
      if (lv.length < 2) continue
      const n = groupsOpen(w, lv, fewest)
      if (n > 1 && n < fewest) (fewest = n), (pick = w)
    }
    if (lb > bound) return
    if (pick < 0) {
      if (lb <= floor) return
      const key = new Int8Array(S).fill(-1)
      for (let s = 0; s < S; s++) if (need[s] && single(st.lo[s], st.hi[s])) key[s] = st.lo[s] ? 31 - Math.clz32(st.lo[s]) : 63 - Math.clz32(st.hi[s])
      f.sols.push({ key, cost: lb, skipped: skip, live: st.live })
      if (lb < f.best) (f.best = lb), (f.bound = Math.min(f.bound, lb + WINDOW))
      if (f.sols.length >= 2 * KEEP) {
        f.sols.sort((a, b) => a.cost - b.cost)
        f.sols.length = KEEP
        f.bound = Math.min(f.bound, f.sols[KEEP - 1].cost)
        // that many keys within a whisker of each other: any key fits
        if (f.sols[KEEP - 1].cost - f.best < 2) (f.flood = true), (stop = true)
      }
      return
    }
    const lv = st.live[pick]
    const cost = toks[pick].cost
    const grp = toks[pick].grp
    const tried = new Set<number>()
    for (let i = 0; i < lv.length && !stop; i++) {
      const g = grp[lv[i]]
      if (tried.has(g)) continue
      tried.add(g)
      if (lb - cost[lv[0]] + cost[lv[i]] > Math.min(ceiling, f.bound)) break
      const child: State = { lo: st.lo.slice(), hi: st.hi.slice(), live: st.live.slice() }
      let m = 0
      for (let j = i; j < lv.length; j++) if (grp[lv[j]] === g) buf[m++] = lv[j]
      child.live[pick] = buf.slice(0, m)
      // what this choice leaves for the other words to spend
      const slack = Math.min(ceiling, f.bound) - (lb - cost[lv[0]] + cost[lv[i]])
      if (propagate(child, [pick], slack)) dfs(child)
    }
  }

  // every reading names its own values: the masks start open and the first pass closes them
  const root: State = { lo: new Int32Array(S).fill(-1), hi: new Int32Array(S).fill(-1), live: toks.map((t) => Int32Array.from({ length: t.cost.length }, (_, i) => i)) }
  if (!propagate(root, act)) return
  // cheapest keys first: a few points of cost at a time, so a text that fits thousands of keys still shows the
  // likeliest ones before time or the key limit runs out
  const start = lower(root)
  for (let limit = start + 3; !stop && limit < start + 80 && floor < f.bound; limit += 3) {
    ceiling = Math.min(limit, f.bound)
    const n0 = nodes
    // each band starts from the root trimmed to its own bound
    const top: State = { lo: root.lo.slice(), hi: root.hi.slice(), live: root.live.slice() }
    if (!propagate(top, act, ceiling - start)) continue
    const t0 = performance.now()
    dfs(top)
    if (DEBUG) console.log('  band', (ceiling - start).toFixed(1), 'nodes', nodes - n0, 'ms', Math.round(performance.now() - t0), 'sols', f.sols.length)
    floor = ceiling
  }
}

// ---------- writing a key out ----------

const ASKS = /^(?:who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|will|would|should|shall|may|have|has)$/

/** The text under a key; symbols nothing settled come out as "_". */
function render(p: Puzzle, voc: Vocab, key: Int8Array): string {
  const { chars, symAt } = p
  const marks = new Map<number, string>()
  const letterOf = (s: number) => (key[s] < 0 ? '_' : key[s] < MARK ? voc.abc[key[s] % CAP] : '')
  if (p.symbols) {
    // which mark is which: the one closing the text is a full stop (a question mark after a question word), one
    // that is always followed by a capital ends sentences too, the rest are commas and friends
    let end = chars.length - 1
    while (end >= 0 && symAt[end] < 0) end--
    const last = end >= 0 ? symAt[end] : -1
    if (last >= 0 && key[last] === MARK) {
      let first = ''
      for (let i = 0; i < chars.length && !(symAt[i] < 0 && first); i++) if (symAt[i] >= 0) first += letterOf(symAt[i])
      marks.set(last, ASKS.test(first) ? '?' : '.')
    }
    const unused = (list: string[]) => list.find((m) => ![...marks.values()].includes(m)) ?? ','
    for (let s = 0; s < p.S; s++) {
      if (key[s] !== MARK || marks.has(s)) continue
      let ends = true
      for (let i = 0; i < chars.length; i++) {
        if (symAt[i] !== s) continue
        let j = i + 1
        while (j < chars.length && symAt[j] >= 0) j++
        while (j < chars.length && symAt[j] < 0) j++
        if (j < chars.length && !(key[symAt[j]] >= CAP && key[symAt[j]] < MARK)) ends = false
      }
      marks.set(s, unused(ends ? ['.', '!', '?'] : [',', ';', ':', '!', '?']))
    }
  }
  let out = ''
  for (let i = 0; i < chars.length; i++) {
    const s = symAt[i]
    const v = s < 0 ? -1 : key[s]
    if (s < 0) out += chars[i]
    else if (v < 0) out += '_'
    else if (!p.symbols) out += chars[i] !== chars[i].toLowerCase() ? voc.abc[v].toUpperCase() : voc.abc[v]
    else if (v < CAP) out += voc.abc[v]
    else if (v < MARK) out += voc.abc[v - CAP].toUpperCase()
    else out += v === APOS ? "'" : v === QUOTE ? '"' : (marks.get(s) ?? ',')
  }
  return out
}

/** A word left unread whose letters the rest of the key mostly gave: the commonest dictionary word that fits
 *  what is known finishes it (full list, rare words too). */
function fill(p: Puzzle, voc: Vocab, sol: Sol): void {
  const used = new Set<number>()
  for (const v of sol.key) if (v >= 0 && v < MARK) used.add(v)
  for (const w of sol.skipped) {
    let seq = p.toks[w].seq
    // marks the key already knows aren't part of the word
    while (seq.length > 1 && sol.key[seq[seq.length - 1]] >= MARK) seq = seq.slice(0, -1)
    while (seq.length > 1 && sol.key[seq[0]] >= MARK) seq = seq.slice(1)
    if (seq.every((s) => sol.key[s] >= 0) || seq.some((s) => sol.key[s] >= MARK)) continue
    for (const e of voc.byShape.get(shape(seq)) ?? []) {
      if (!seq.every((s, i) => (sol.key[s] >= 0 ? sol.key[s] % CAP === e.v[i] && (sol.key[s] < CAP || i === 0) : !used.has(e.v[i])))) continue
      seq.forEach((s, i) => {
        if (sol.key[s] < 0) used.add((sol.key[s] = e.v[i]))
      })
      break
    }
  }
}

const isShared = (v: number) => v >= MARK

/** Settle each word's own symbols: the cheapest reading of its group whose letters no other symbol has. */
function finish(p: Puzzle, sol: Sol): void {
  const used = new Set<number>()
  for (const v of sol.key) if (v >= 0 && !isShared(v)) used.add(v)
  const order = sol.live.map((_, w) => w).filter((w) => !sol.skipped.includes(w) && sol.live[w].length).sort((a, b) => sol.live[a].length - sol.live[b].length)
  for (const w of order) {
    const t = p.toks[w]
    const k = t.syms.length
    const lv = sol.live[w]
    let pick = lv[0]
    for (const r of lv) {
      let ok = true
      for (let j = 0; j < k && ok; j++) if (t.priv[j] && sol.key[t.syms[j]] < 0 && !isShared(t.vals[r * k + j]) && used.has(t.vals[r * k + j])) ok = false
      if (ok) {
        pick = r
        break
      }
    }
    for (let j = 0; j < k; j++) {
      const s = t.syms[j]
      if (sol.key[s] >= 0) continue
      sol.key[s] = t.vals[pick * k + j]
      if (!isShared(sol.key[s])) used.add(sol.key[s])
    }
  }
}

/** Word order picks each word's own letters: a beam over the words in reading order, each taking one reading of its
 *  group (its own letters still free), scored by how likely each word is after the one before. Several words can
 *  change at once ("then for web" → "when you get"), which trying one word at a time can't do. The best few
 *  sentences are written out and rated whole; every one goes to `seen`, they are the rivals the price counts. */
function finishByOrder(p: Puzzle, voc: Vocab, sol: Sol, seen: (r: Reading) => void): Reading | null {
  // every reading of a word that agrees with the key on the letters it shares with other words. The search trimmed
  // each word's list to what the price band it was in could pay for ("links", not "light"), and never came back
  const open = p.toks.map((t, w) => {
    if (sol.skipped.includes(w)) return sol.live[w]
    const k = t.syms.length
    const fixed = t.syms.map((s, j) => (t.priv[j] ? -1 : sol.key[s]))
    const out: number[] = []
    for (let r = 0; r < t.cost.length && out.length < MEMBERS; r++) {
      let ok = true
      for (let j = 0; j < k && ok; j++) ok = fixed[j] < 0 || t.vals[r * k + j] === fixed[j]
      if (ok) out.push(r)
    }
    return Int32Array.from(out)
  })
  if (voc.lang !== 'en') return null
  const BEAM = 60
  // the words a reading writes, lower case, split at an apostrophe ("don't" → don, t)
  const piecesOf = (w: number, r: number): string[] => {
    const t = p.toks[w]
    const k = t.syms.length
    let out = ''
    for (const s of t.seq) {
      const v = t.vals[r * k + t.syms.indexOf(s)]
      out += v === APOS ? "'" : v >= MARK ? '' : voc.abc[v % CAP]
    }
    return out.split("'").filter(Boolean)
  }
  const fixedPieces = (w: number): string[] => {
    let out = ''
    for (const s of p.toks[w].seq) out += sol.key[s] === APOS ? "'" : sol.key[s] >= MARK ? '' : sol.key[s] >= 0 ? voc.abc[sol.key[s] % CAP] : '_'
    return out.split("'").filter(Boolean)
  }
  // letters the shared symbols already hold
  const taken = new Set<number>()
  sol.key.forEach((v, s) => {
    if (v >= 0 && !isShared(v) && p.tokOf[s].length > 1) taken.add(v)
  })
  const privVals = (w: number, r: number): number[] => {
    const t = p.toks[w]
    const k = t.syms.length
    const out: number[] = []
    for (let j = 0; j < k; j++) if (t.priv[j] && !isShared(t.vals[r * k + j])) out.push(t.vals[r * k + j])
    return out
  }
  interface Beam { pick: Map<number, number>; used: Set<number>; last: string; lm: number }
  let beam: Beam[] = [{ pick: new Map(), used: new Set(), last: '<s>', lm: 0 }]
  const step = (b: Beam, pieces: string[]) => {
    let lm = b.lm
    let last = b.last
    for (const x of pieces) (lm += strictLogP(last, x)), (last = x)
    return { lm, last }
  }
  for (const w of p.order) {
    const next: Beam[] = []
    const lv = open[w]
    for (const b of beam) {
      if (sol.skipped.includes(w) || !lv?.length) {
        next.push({ ...b, ...step(b, fixedPieces(w)) })
        continue
      }
      const had = b.pick.get(w)
      if (had !== undefined) {
        next.push({ ...b, ...step(b, piecesOf(w, had)) })
        continue
      }
      for (let i = 0; i < Math.min(lv.length, MEMBERS); i++) {
        const vals = privVals(w, lv[i])
        if (vals.some((v) => taken.has(v) || b.used.has(v))) continue
        const pick = new Map(b.pick).set(w, lv[i])
        const used = new Set(b.used)
        for (const v of vals) used.add(v)
        // the reading's own price (a rare word, a stray capital) counts a little, word order most
        const s = step(b, piecesOf(w, lv[i]))
        next.push({ pick, used, last: s.last, lm: s.lm - 0.3 * (p.toks[w].cost[lv[i]] - p.toks[w].cost[lv[0]]) })
      }
    }
    if (!next.length) return null
    beam = next.sort((x, y) => y.lm - x.lm).slice(0, BEAM)
  }
  let best: Reading | null = null
  const was = sol.key.slice()
  const seenPicks = new Set<string>()
  for (const b of beam.slice(0, 24)) {
    const id = [...b.pick.values()].join(',')
    if (seenPicks.has(id)) continue
    seenPicks.add(id)
    for (const [w, r] of b.pick) {
      const t = p.toks[w]
      const k = t.syms.length
      for (let j = 0; j < k; j++) if (t.priv[j]) sol.key[t.syms[j]] = t.vals[r * k + j]
    }
    const r = rate(p, voc, sol)
    seen(r)
    if (!best || r.lm > best.lm) best = r
    sol.key.set(was)
  }
  return best
}

interface Reading {
  text: string
  /** log10: how likely the sentence is (word order for English, word frequency elsewhere) */
  lm: number
  words: number
  /** words that aren't dictionary words */
  unknown: number
}

function rate(p: Puzzle, voc: Vocab, sol: Sol): Reading {
  const text = render(p, voc, sol.key)
  const toks = text.toLowerCase().match(/[\p{L}_]+/gu) ?? []
  const isWord = (w: string) => voc.cost.has(w) || (voc.lang === 'en' && /^(?:s|t|d|m|ll|re|ve)$/.test(w))
  const unknown = toks.filter((w) => !isWord(w)).length
  let lm = voc.lang === 'en' ? strictSentenceLogP(toks) : -toks.reduce((a, w) => a + (voc.cost.get(w) ?? UNKNOWN), 0)
  // a word that isn't one is worse than a rare word
  lm -= 2 * unknown
  if (p.symbols) {
    // how it is written counts too: capitals where sentences start (and "I") and nowhere else, quotes in pairs,
    // a mark where the text ends and only there twice in a row
    const words = text.split(/\s+/).filter(Boolean)
    const cased = /\p{Lu}/u.test(text)
    words.forEach((w, i) => {
      const body = w.replace(/^["(]+/, '')
      const starts = i === 0 || /[.!?]["')]*$/.test(words[i - 1])
      const capital = /^\p{Lu}/u.test(body)
      if (/^i(?:\P{L}|$)/iu.test(body)) lm -= capital || !cased ? 0 : 0.8
      else if (cased) lm -= capital ? (starts ? 0 : 1.8) : starts ? 0.4 : 0
      if (/[.,!?;:]{2}/.test(w)) lm -= 1.5
      if (i < words.length - 1 && /[,;:]$/.test(w)) lm -= 0.3
      // "at's", "the's": the words that never take an 's
      if (/^(?:a|an|the|at|in|on|of|to|for|from|by|with|and|or|but|if|is|are|was|were|be|do|did|not|no|so|as|than|my|your|our|their|his|her|its)'s$/i.test(body.replace(/[^\p{L}']+$/u, ''))) lm -= 2.5
    })
    const quotes = (text.match(/"/g) ?? []).length
    lm -= quotes % 2 ? 4 : 0.5 * quotes
    // somebody who starts the text with a small letter doesn't write "My room" in the middle of it
    if (cased && /^\P{L}*\p{Ll}/u.test(text)) lm -= 2
    if (!/[.!?]["')]*$/.test(text.trim())) lm -= 0.3
  }
  return { text, lm, words: toks.length, unknown }
}

export interface Solved {
  best: Reading
  /** the next readings, best first */
  others: Reading[]
  /** how many keys read about as well as the best, itself included (1 = it stands alone) */
  rivals: number
  complete: boolean
  symbols: number
  lang: ModelLang
}

/** The best reading of `text` as a substitution in `lang`, or null when no key reads. */
export function solveShapes(text: string, lang: ModelLang, ms: number): Solved | null {
  const deadline = performance.now() + ms
  const p = parse(text)
  // how much of the text is tied to the rest: a symbol in one word only is pinned by nothing but that word's shape,
  // and when most are like that any key fits ("asdf asdf qwer zxcv": every letter in one word)
  let tied = 0
  let total = 0
  for (const t of p.toks)
    for (const s of t.seq) {
      total += t.n
      if (p.tokOf[s].length > 1) tied += t.n
    }
  if (tied < 0.2 * total) return null
  const voc = vocab(lang)
  const all = p.toks.map((_, w) => w)
  const f: Found = { sols: [], bound: Infinity, best: Infinity, complete: true, flood: false }
  const maxSkips = Math.min(2, Math.floor(p.words / 3))
  const late = () => performance.now() > deadline && ((f.complete = false), true)
  const stage = (maxCost: number) => {
    for (const t of p.toks) readings(p, t, voc, maxCost)
    // a word no dictionary word fits has to be left unread
    const forced = all.filter((w) => !p.toks[w].cost.length)
    if (forced.length > maxSkips || all.length - forced.length < 2) return
    enumerate(p, forced, f, deadline)
    // nothing reads with every word a word: leave one out (a name, a typo), then two, the unlikeliest words first
    const rest = all.filter((w) => !forced.includes(w)).sort((a, b) => p.toks[a].cost.length - p.toks[b].cost.length)
    for (let extra = 1; !f.sols.length && !f.flood && forced.length + extra <= maxSkips && all.length - forced.length - extra >= 2; extra++) {
      if (extra === 1) for (const a of rest) late() || enumerate(p, [...forced, a], f, deadline)
      else for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) late() || enumerate(p, [...forced, rest[i], rest[j]], f, deadline)
    }
  }
  stage(COMMON)
  if (DEBUG) console.log('readings', p.toks.map((t) => t.cost.length).join(' '), 'after', Math.round(performance.now() - deadline + ms), 'ms')
  // only rare words fit, if any do
  if (!f.sols.length && !f.flood && !late()) stage(Infinity)
  if (!f.sols.length) return null
  f.sols.sort((a, b) => a.cost - b.cost)
  // word order decides between the keys the dictionary allows; the same letters under two keys are one reading
  const first = f.sols.slice(0, KEEP).map((sol) => {
    finish(p, sol)
    if (sol.skipped.length) fill(p, voc, sol)
    return { sol, r: rate(p, voc, sol) }
  })
  first.sort((a, b) => b.r.lm - a.r.lm)
  const byLetters = new Map<string, Reading>()
  const keep = (r: Reading) => {
    const k = r.text.toLowerCase().replace(/[^\p{L}_]+/gu, ' ')
    const had = byLetters.get(k)
    if (!had || r.lm > had.lm) byLetters.set(k, r)
  }
  first.forEach(({ sol, r }, i) => {
    keep(r)
    // the likeliest keys always, the rest while there is time: a short text has hundreds that read
    if (i < 12 ? performance.now() < deadline + 100 : performance.now() < deadline - 0.4 * ms) finishByOrder(p, voc, sol, keep)
  })
  const ranked = [...byLetters.values()].sort((a, b) => b.lm - a.lm)
  if (DEBUG) console.log(f.sols.length, 'sols', f.complete, f.flood, ranked.slice(0, 6).map((r) => `${r.lm.toFixed(1)} ${r.text}`))
  const best = ranked[0]
  let rivals = 0
  for (const r of ranked) rivals += 10 ** (r.lm - best.lm)
  return { best, others: ranked.slice(1, WIDE), rivals, complete: f.complete && !f.flood, symbols: p.S, lang }
}

export let DEBUG = false
export const setDebug = (v: boolean) => void (DEBUG = v)
const LANGS: Record<string, ModelLang[]> = { Latin: ['en', 'de', 'fr', 'es'], Cyrillic: ['uk', 'ru'] }

function wordShapes(text: string, ctx: Ctx): Out[] {
  // the input itself, or what a clean decode or a cleanup left: a substitution on top of a Caesar or an Atbash
  // output is just another substitution of the input
  if ((ctx.depth ?? 0) > 0 && !ctx.clean) return []
  const words = text.trim().split(/\s+/)
  if (words.length < 3 || words.length > 400 || text.length > 4000 || wellFormed(text)) return []
  const letters = writtenInLetters(text)
  const body = [...text].filter((c) => (letters ? /\p{L}/u.test(c) : !/\s/.test(c))).map((c) => (letters ? c.toLowerCase() : c))
  const distinct = new Set(body).size
  // too little repetition and any key fits: "qzx kvw pmf" reads as "the and you"
  if (distinct < 5 || body.length / distinct < ctx.num('minRepeat')) return []
  // already readable: nothing to solve
  if (ctx.score(text) > 0.6) return []
  const cyr = letters && /\p{Script=Cyrillic}/u.test(text)
  if (letters && !/^[\p{N}\p{P}\p{S}\s\p{Script=Latin}]+$/u.test(text) && !/^[\p{N}\p{P}\p{S}\s\p{Script=Cyrillic}]+$/u.test(text)) return []
  const langs = letters ? (cyr ? LANGS.Cyrillic : LANGS.Latin) : (['en'] as ModelLang[])
  const budget = Math.min(ctx.num(ctx.deep ? 'msDeep' : 'ms'), Math.max(40, ctx.msLeft ?? Infinity))
  const t0 = performance.now()
  const outs: (Out & { rank: number })[] = []
  for (const lang of langs) {
    const left = budget - (performance.now() - t0)
    if (left < 20) break
    const s = solveShapes(text, lang, left)
    if (!s) continue
    const perWord = s.best.lm / Math.max(1, s.best.words)
    // a dozen keys that read as well is no decode, and neither is word salad: those only go on the list to skim
    const loose = s.rivals > 12 || perWord < -4.8
    const detail =
      `${s.symbols} ${letters ? 'letters' : 'symbols'} matched to word shapes` +
      (lang !== 'en' ? `, ${LANG_NAMES[lang]}` : '') +
      (s.rivals >= 1.5 ? `, about ${Math.round(s.rivals)} keys read as well` : '') +
      (s.best.unknown ? `, ${s.best.unknown} ${s.best.unknown === 1 ? 'word' : 'words'} not in the dictionary` : '') +
      (s.complete ? '' : ', search cut short')
    // the price: how sure the key is among the keys that read (1 − 1/rivals), word salad, an unfinished search
    // most of what gets pasted is English: another language has to read clearly better (as in score.ts)
    const cost = 0.3 * (1 - 1 / s.rivals) + Math.min(0.25, Math.max(0, (-3.5 - perWord) * 0.15)) + (s.complete ? 0 : 0.05) + (lang === 'en' ? 0 : 0.1)
    const keys = arrangements(26, Math.min(26, s.symbols))
    outs.push({ text: s.best.text, detail, freedom: 1, cost, keys, guess: loose || s.rivals >= 2.5, rank: cost, leaf: loose })
    // the next few readings, for a judge to look over: word order is a weak tiebreak between near keys
    s.others.forEach((o, i) => {
      const gap = s.best.lm - o.lm
      if (gap > 6) return
      const c = cost + 0.05 + 0.03 * Math.min(i, 5) + 0.03 * gap
      outs.push({ text: o.text, detail: `${detail}, reading ${i + 2}`, freedom: 1, cost: c, keys, guess: true, rank: c, leaf: loose || i >= 5 })
    })
    // English that reads, every word a word: no need to ask the other languages
    if (lang === 'en' && !s.best.unknown && s.rivals < 3 && perWord > -4.2) break
  }
  return outs
    .sort((a, b) => a.rank - b.rank)
    .slice(0, WIDE)
    .map(({ rank: _rank, ...o }) => o)
}

export const SHAPES: Transform[] = [
  {
    id: 'shapes',
    label: 'Substitution by word shapes',
    group: 'Ciphers',
    kind: 'cipher',
    noRepeat: true,
    heavy: true,
    about: 'Any symbols for letters, spaces kept: each word matched to dictionary words of the same shape, one key for all',
    params: [
      { key: 'ms', label: 'Time per text (ms)', default: 400, min: 20, max: 5000, step: 10 },
      { key: 'msDeep', label: 'Time per text (deep, ms)', default: 1500, min: 20, max: 20000, step: 10 },
      { key: 'minRepeat', label: 'Min symbols per distinct symbol', default: 1.3, min: 1, max: 4, step: 0.1, hint: 'below this almost any key fits' },
    ],
    run: wordShapes,
  },
]

/** For tests and debugging: where the right reading of each word sits in its list, and what the whole key costs. */
export function explainShapes(text: string, plain: string, lang: ModelLang = 'en'): { word: string; rank: number; of: number; cost: number }[] {
  const p = parse(text)
  const voc = vocab(lang)
  const want = [...plain]
  return p.toks.map((t) => {
    readings(p, t, voc, Infinity)
    const at = [...p.chars.keys()].filter((i) => p.symAt[i] >= 0)
    // the plain characters standing where this word's symbols stand
    const pos = new Map<number, string>()
    for (const i of at) if (t.syms.includes(p.symAt[i])) pos.set(p.symAt[i], want[i])
    const k = t.syms.length
    const word = t.syms.map((s) => pos.get(s)).join('')
    for (let r = 0; r < t.cost.length; r++) {
      const ok = t.syms.every((s, j) => {
        const v = t.vals[r * k + j]
        const c = pos.get(s)!
        return v >= MARK ? !/\p{L}/u.test(c) : v >= CAP ? voc.abc[v - CAP].toUpperCase() === c : voc.abc[v] === c
      })
      if (ok) return { word, rank: r, of: t.cost.length, cost: t.cost[r] }
    }
    return { word, rank: -1, of: t.cost.length, cost: NaN }
  })
}
