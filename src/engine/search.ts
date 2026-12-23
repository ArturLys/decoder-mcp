// Best-first search over chains of transforms, within a time budget.
import { fingerprint } from './fingerprint'
import { identify } from './identify'
import { ungrouped } from './text'
import { analyze, charSanity, warmScore, type Lang, type LangChoice } from './score'
import type { Settings } from './settings'
import { warmFlow } from './flow'
import { wellFormed } from './noise'
import { warmWords } from './words'
import { warmKeys } from './keyscan'
import { warmShapes } from './shapes'
import { chainPrior, type StepKind } from './prior'
import { suits } from './clues'
import { undoes, untouched, worthTrying } from './algebra'
import { evidence } from './evidence'
import { RARITY_PRICE, RARITY_WAIT, SLOW_WAIT, rarityOf } from './tiers'
import { TRANSFORMS, type Ctx, type Out, type Transform, warmPlayful, warmRot8000 } from './transforms'

export interface Step {
  id: string
  label: string
  detail?: string
  /** a parameter was fitted to the text at this step */
  fitted?: boolean
  /** one reading out of several equally valid ones */
  guess?: boolean
  /** the key was picked by letter frequencies: the order of the letters may still be wrong */
  moved?: boolean
}

export interface Candidate {
  text: string
  chain: Step[]
  /** raw local score minus what the chain cost */
  local: number
  /** how human the text alone looks */
  raw: number
  /** price of the chain: steps taken and parameters fitted */
  penalty: number
  /** the part of it that stays owed however well the text reads: characters thrown away, rival readings */
  dues: number
  /** log10 of how many keys the chain picked this one from; below 0 when strict encodings vouch for it */
  keys: number
  /** how much the text proves minus how many keys were on offer, in decades (evidence.ts) */
  margin: number
  lang: Lang | null
  script: string | null
}

export interface SearchOptions {
  lang: LangChoice
  budgetMs: number
  maxDepth: number
  deep: boolean
  maxLen?: number
  /** how many of the best candidates to hand back (default 60; the batch judge reads hundreds) */
  keep?: number
  /** per-module on/off and numbers; missing = defaults */
  modules?: Settings['modules']
  guards?: typeof GUARD_DEFAULTS
  signal?: AbortSignal
  onProgress?: (tried: number, info: Progress) => void
  /** one of several workers: this one only takes every count-th first step, starting at index */
  shard?: { index: number; count: number }
}

export interface Progress {
  /** the chain being worked on right now, in words */
  trying: string
  /** the best candidate so far */
  best: Candidate
  /** with several workers: what each one is on */
  cores?: string[]
}

const describe = (chain: Step[], heavy?: string) =>
  (chain.length ? chain.map((s) => (s.detail ? `${s.label} (${s.detail})` : s.label)).join(' → ') : 'the input') +
  (heavy ? ` · trying ${heavy}` : ' · every quick step')

export interface SearchResult {
  candidates: Candidate[]
  tried: number
  /** branches not dug into: their chain already cost too much to ever win */
  pruned?: number
  ms: number
}

interface Node {
  cand: Candidate
  prio: number
  /** run only this one heavy solver (its id) on the candidate: each waits its own turn behind cheap steps */
  heavy?: string
}

// tiny binary max-heap on prio
class Heap {
  private a: Node[] = []
  get size() {
    return this.a.length
  }
  /** the best priority waiting */
  get top() {
    return this.a.length ? this.a[0].prio : -Infinity
  }
  get next(): Node | undefined {
    return this.a[0]
  }
  push(n: Node) {
    const a = this.a
    a.push(n)
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (a[p].prio >= a[i].prio) break
      ;[a[p], a[i]] = [a[i], a[p]]
      i = p
    }
  }
  pop(): Node | undefined {
    const a = this.a
    if (a.length === 0) return undefined
    const top = a[0]
    const last = a.pop()!
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < a.length && a[l].prio > a[m].prio) m = l
        if (r < a.length && a[r].prio > a[m].prio) m = r
        if (m === i) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
}

// what a chain costs. Encodings decode or fail, so they're nearly free; a cipher step can always
// be applied, and every parameter fitted to the text buys a little fake fit.
export const GUARD_DEFAULTS = { stepEncoding: 0.01, stepCipher: 0.04, fitCost: 1.5 }

/** Chain cost past which a branch is not expanded (see addOuts). */
const DEAD_END = 0.5

/** Cleanup steps: what they leave is the input itself, tidied. */
const CLEAN = new Set(['label', 'strip', 'trim', 'cut'])

/** Encodings that turn arbitrary bytes into text: the text coming out clean says the encoding was real. */
const BYTES = new Set(['base64', 'base32', 'hex', 'binary', 'octal', 'decimal', 'qp', 'base58', 'base62', 'base85', 'base91', 'base45', 'base100', 'compressed', 'uu'])

/** Which cipher it was is a pick too, a small one for the usual suspects (by rarity, in decades). */
const STEP_KEYS = [0.4, 0.8, 1.3, 2]

/** Where a reading stands. What its chain cost counts in full while the text proves little, and for next to
 *  nothing once no other key could have given it: five steps to a perfect sentence is a five-step cipher, five
 *  steps to "ten" is luck. Below zero some key was bound to give something like it. */
function standing(raw: number, penalty: number, dues: number, margin: number, picked: boolean): number {
  const owed = dues + (penalty - dues) * (margin > 3 ? Math.max(0.3, 1 - (margin - 3) / 12) : 1)
  const luck = picked && margin < 0 ? Math.max(0.4, 1 + margin / 20) : 1
  const s = Math.max(0, (raw - owed) * luck + 0.002 * Math.max(-10, Math.min(20, margin)))
  // a long text can prove itself while it reads oddly letter by letter (old spelling, names, another dialect): fifty
  // decades that no other key could give outrank a jumble with a few more common words in it
  return s + Math.max(0, 1 - s) * 0.3 * Math.min(1, Math.max(0, margin - 20) / 60)
}

/** A long text that reads all the way through: every letter of it adds evidence (a half-solved one, a line right and
 *  a line junk, manages about half as much per letter). */
const solid = (c: Candidate) => c.chain.length > 0 && c.margin >= 25 && c.margin >= 0.4 * (c.text.match(/\p{L}/gu) ?? []).length

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0))

/** How a round of search runs: in this thread, or (the page) split over a pool of workers. */
export type SearchFn = (input: string, opts: SearchOptions) => Promise<SearchResult>

export async function search(input: string, opts: SearchOptions): Promise<SearchResult> {
  // the big lookup tables are built on first use: before the clock starts, not out of the budget
  warmFlow()
  warmWords()
  warmShapes()
  warmPlayful()
  warmKeys()
  warmRot8000()
  warmScore()
  const start = performance.now()
  const maxLen = opts.maxLen ?? 20000
  const g = opts.guards ?? GUARD_DEFAULTS
  const score = (s: string) => analyze(s, opts.lang).score
  const active: { t: Transform; ctx: Ctx }[] = TRANSFORMS.filter((t) => opts.modules?.[t.id]?.on !== false).map((t) => {
    const m = opts.modules?.[t.id]
    const defs = new Map((t.params ?? []).map((p) => [p.key, p.default]))
    const num = (key: string) => {
      const v = m?.[key]
      return typeof v === 'number' ? v : (defs.get(key) ?? 0)
    }
    return { t, ctx: { score, deep: opts.deep, num } }
  })

  // the shortest chain that reached each text: a text comes round again only by a shorter way ("0110 / 00" is Morse
  // in one step, whatever three-step detour got there first)
  const seen = new Map<string, number>([[input, 0]])
  const lowInput = input.toLowerCase()
  const a0 = analyze(input, opts.lang)
  const root: Candidate = { text: input, chain: [], local: a0.score, raw: a0.score, penalty: 0, dues: 0, keys: 0, margin: evidence(input, a0.lang), lang: a0.lang, script: a0.script }
  const found: Candidate[] = [root]
  const heap = new Heap()
  heap.push({ cand: root, prio: 1 })
  // cut into fives the way telegrams were: those spaces are no word breaks, and "MEE TATTH ENORT HGATE" reads as four
  // bad words. The letters run together are the input as well (both are tried: it can be real four-letter words)
  const joined = ungrouped(input)
  if (joined) {
    const a = analyze(joined, opts.lang)
    const cand: Candidate = { ...root, text: joined, local: a.score, raw: a.score, keys: 0.3, margin: evidence(joined, a.lang) - 0.3, lang: a.lang, script: a.script }
    seen.set(joined, 0)
    found.push(cand)
    heap.push({ cand, prio: 1.01 })
  }

  let tried = 0
  let pruned = 0
  let lastYield = start
  let best = root.local
  let bestCand = root
  let bestAt = start
  let trying = 'the input'

  const kinds = new Map<string, StepKind>(active.map(({ t }) => [t.id, CLEAN.has(t.id) ? 'cleanup' : t.kind]))
  const priorOf = (chain: Step[]) => chainPrior(chain.map((s) => ({ id: s.id, kind: kinds.get(s.id) ?? 'cipher', detail: s.detail })))
  const encoders = active.filter(({ t }) => t.kind === 'encoding' && !t.heavy)
  const isEncoding = (id: string) => encodingIds.has(id)
  const encodingIds = new Set(active.filter(({ t }) => t.kind === 'encoding').map(({ t }) => t.id))
  const addOuts = (cand: Candidate, t: Transform, outs: Out[], eager: boolean) => {
    // a step that *makes* a well-formed code (reversing "==gbv…" into Base64) is probably right: decode it next.
    // A Caesar shift of something that already was one (Base64 stays Base64-shaped) proves nothing
    const wasCode = t.kind !== 'encoding' && wellFormed(cand.text)
    for (const out of outs) {
      const o = !out.promising && t.kind !== 'encoding' && !wasCode && wellFormed(out.text) ? { ...out, promising: true } : out
      tried++
      const steps = cand.chain.length + (o.steps?.length ?? 1)
      if (!o.text || o.text.length > maxLen || steps >= (seen.get(o.text) ?? Infinity)) continue
      // the input again in other capitals: nothing was deciphered
      if (t.kind === 'cipher' && o.text.length === input.length && o.text.toLowerCase() === lowInput) continue
      seen.set(o.text, steps)
      const a = analyze(o.text, opts.lang)
      const flags = { fitted: (o.freedom ?? 0) > 0 || (o.cost ?? 0) > 0, guess: o.guess, moved: o.moved }
      const chain: Step[] = [...cand.chain, ...(o.steps ?? [{ id: t.id, label: t.label, detail: o.detail }]).map((s) => ({ ...s, ...flags }))]
      const letters = (o.text.match(/\p{L}/gu) || []).length
      // each fit stacked on earlier fits is another chance to cheat, so it costs more
      const fitsBefore = cand.chain.filter((s) => s.fitted).length
      // overthinking costs: each step costs more than the one before (a 9-step chain that lands on a word
      // is luck, not a decode), and running a cipher already in the chain again costs extra
      const depth = cand.chain.length
      const repeat = t.kind !== 'encoding' && cand.chain.some((s) => s.id === t.id) ? g.stepCipher * 2.5 : 0
      const rarity = rarityOf(t.id)
      const prior = priorOf(chain)
      // bytes that came out as clean typed text: about three in eight would by chance, each, so a dozen of them is
      // proof that this layer was really there, whatever the text itself says
      const clean = BYTES.has(chain[chain.length - 1].id) && /^[\x20-\x7e\n\r\t]+$/.test(o.text)
      const keys =
        cand.keys +
        (t.kind === 'encoding' && !o.keys ? (clean ? -0.43 * Math.min(30, o.text.length) : 0) : (o.keys ?? 1.4 * (o.freedom ?? 0)) + 8 * (o.cost ?? 0) + STEP_KEYS[rarity])
      const margin = a.score < 0.15 ? Math.min(0, -keys) : evidence(o.text, a.lang) - keys
      const penalty =
        cand.penalty +
        RARITY_PRICE[rarity] +
        (t.kind === 'encoding' ? g.stepEncoding : g.stepCipher) * (1 + 0.5 * depth) +
        repeat +
        // (on a word or two this would eat any reading alive: there the margin says what the fit is worth)
        Math.min(margin >= 0 ? 0.25 : Infinity, (g.fitCost * (o.freedom ?? 0) * (1 + fitsBefore)) / Math.max(1, letters)) +
        (o.cost ?? 0) +
        // how common the chain is in real life (prior.ts), and the lift a plain exact decode earns
        (prior.cost - priorOf(cand.chain).cost)
      const vouched = clean && prior.lift > 0 && o.text.length >= 8 && !wellFormed(o.text) ? 0.85 : 0
      const raw = a.score + (1 - a.score) * prior.lift * Math.max(a.typed, vouched)
      const dues = cand.dues + (o.cost ?? 0)
      const c: Candidate = { text: o.text, chain, local: standing(raw, penalty, dues, margin, keys > 0), raw, penalty, dues, keys, margin, lang: a.lang, script: a.script }
      found.push(c)
      if (c.local > best + 0.01) {
        best = c.local
        bestCand = c
        bestAt = performance.now()
      }
      // a clean strict decode is promising even if the result still looks like junk
      // ties (often 0 for a code that's still a code) go to the reading that threw less away
      // and a rare step waits behind common ones: common patterns get tried first, at every depth
      const wait = chain.reduce((w, s) => w + RARITY_WAIT[rarityOf(s.id)], 0)
      // the input turned round or mirrored is still the input, unwrapped or not: its quick steps cost next to
      // nothing and go first. So do the few that can follow a shift read off the letter frequencies
      const turned = chain.length <= 3 && chain.every((s) => (untouched(s.id) && !s.fitted) || encodingIds.has(s.id)) && untouched(chain[chain.length - 1].id) && charSanity(o.text) >= 0.8
      // turned twice (reversed and mirrored) waits for the input's own Vigenère, not for the rest
      const turns = chain.filter((s) => untouched(s.id)).length
      const prio = o.moved ? 0.4 - 0.1 * chain.length : turned ? (turns < 2 ? 0.3 : 0.08) - 0.01 * chain.length : c.local + (t.kind === 'encoding' || o.promising ? 0.3 : 0) - 0.05 * chain.length - 0.3 * (o.cost ?? 0) - wait
      // a chain that already costs this much can't come out convincing whatever it reads (a cipher between two
      // encodings, a second cipher on a substitution): keep what it gave, but don't dig on from it
      if (penalty >= DEAD_END || o.leaf) {
        pruned++
        continue
      }
      heap.push({ cand: c, prio })
      // a cleanup or a cipher that leaves a well-formed code: decode it now instead of queueing it behind
      // everything else (87 ways to drop one bit, and only the right one reads)
      if (eager && o.promising && t.kind !== 'encoding' && chain.length < opts.maxDepth && performance.now() - start < opts.budgetMs)
        for (const { t: e, ctx: ec } of encoders) {
          let eo: Out[]
          try {
            eo = e.run(c.text, { ...ec, depth: chain.length })
          } catch {
            continue
          }
          if (eo.length) addOuts(c, e, eo, false)
        }
    }
  }

  const pointed = new Map<string, Map<string, number>>()
  const leads = (text: string) => {
    let m = pointed.get(text)
    if (!m) {
      pointed.set(text, (m = new Map()))
      if (text.length >= 60 && pointed.size <= 12)
        for (const g of identify(text, fingerprint(text)).guesses)
          if (g.weight >= 0.55) for (const [i, id] of g.solvers.entries()) m.set(id, Math.max(m.get(id) ?? 0, g.weight * (1 - 0.2 * i)))
    }
    return m
  }

  while (heap.size) {
    const now = performance.now()
    if (now - start > opts.budgetMs || opts.signal?.aborted) break
    // a clear winner that nothing has beaten for a while: stop early. Not when digging deeper: that round
    // only runs because the judge already turned the local winners down, so it uses its whole budget
    // One that proves itself many times over needs no waiting, once the input's own quick steps are through, and no
    // slow solver started on top of it
    const proven = bestCand.margin >= 8 && bestCand.chain.length > 0
    if (!opts.deep && best >= (solid(bestCand) ? 0.65 : proven ? 0.78 : 0.85) && found.length > 1 && heap.top < 0.2 && now - bestAt > (bestCand.margin >= 10 && heap.next?.heavy ? 0 : proven ? 60 : Math.min(300, opts.budgetMs / 3))) break
    if (now - lastYield > 16) {
      opts.onProgress?.(tried, { trying, best: bestCand })
      await yieldToUi()
      lastYield = performance.now()
    }

    const { cand, prio: nodePrio, heavy } = heap.pop()!
    void nodePrio
    if (cand.chain.length >= opts.maxDepth) continue
    trying = describe(cand.chain, heavy && active.find(({ t }) => t.id === heavy)?.t.label)
    const prev = cand.chain[cand.chain.length - 1]
    // a sentence that proves itself is the end of the road for anything that deciphers
    const reads = cand.raw >= 0.55 && cand.margin >= 4
    // and so are bytes that didn't come out as text: nobody ciphers "ÿ•¥"
    const rubble = !!prev && BYTES.has(prev.id) && cand.raw < 0.2 && !/^[\x20-\x7e\s]+$/.test(cand.text) && charSanity(cand.text) < 0.8
    const pointless = (t: Transform) => (t.noRepeat && prev?.id === t.id) || ((reads || rubble) && undoes(t.id)) || !worthTrying(cand.chain, t.id, isEncoding)
    // each heavy solver (up to a second each on a paragraph) gets its own later turn, common ones first, so
    // two cheap steps like "reverse, then Atbash" never wait behind a dictionary Vigenère on the input, and
    // a clean lead (a dropped label, a well-formed code) can cut in between solvers. The input's own solvers
    // wait behind clean decodes of it, not behind the junk the quick ciphers make of it
    if (!heavy) {
      // by how good the text is, not by the bonus that put it at the front of the quick queue (a junk Base64
      // "decode" must not get its slow solvers before the input's own Vigenère); cleaned-up input (a label
      // dropped, stray characters gone) counts as the input itself, just ahead of it
      // so does input that only went through clean decodes (Base64 of a Vigenère is the Vigenère, just
      // unwrapped): a strict decode can't be "junk" the way a fitted cipher's output can
      const clean = cand.chain.every((s) => CLEAN.has(s.id) || encodingIds.has(s.id))
      // and the input merely reversed or mirrored comes right behind the input
      const turned = cand.chain.every((s) => CLEAN.has(s.id) || encodingIds.has(s.id) || untouched(s.id))
      const base = !cand.chain.length ? 0.1 : clean ? 0.12 - 0.01 * cand.chain.length : turned ? -0.06 - 0.02 * cand.chain.length : Math.min(nodePrio, cand.local) - 0.12 - 0.05 * cand.chain.length
      for (const [ti, { t }] of active.entries()) {
        if (!t.heavy || pointless(t)) continue
        if (opts.shard && !cand.chain.length && ti % opts.shard.count !== opts.shard.index) continue
        // what the text looks like says which solvers fit it (clues.ts): those go first, ones that can't apply never
        const fit = suits(t.id, cand.text, cand.raw)
        if (fit <= 0) continue
        // on the input itself, the solver its statistics point to goes to the front (identify.ts)
        const lead = clean ? (leads(cand.text).get(t.id) ?? 0) : 0
        heap.push({ cand, prio: base - (1 - lead) * (RARITY_WAIT[rarityOf(t.id)] + (SLOW_WAIT[t.id] ?? 0)) + 0.08 * Math.log2(fit) + 0.02 * lead, heavy: t.id })
      }
    }

    for (const [ti, { t, ctx }] of active.entries()) {
      if (heavy ? t.id !== heavy : t.heavy) continue
      // several workers split the first step between them; past it each digs its own branches
      if (opts.shard && !cand.chain.length && ti % opts.shard.count !== opts.shard.index) continue
      if (pointless(t)) continue
      let outs
      try {
        outs = t.run(cand.text, {
          ...ctx,
          depth: cand.chain.length,
          clean: cand.chain.every((s) => CLEAN.has(s.id) || encodingIds.has(s.id)),
          msLeft: opts.budgetMs - (performance.now() - start),
        })
      } catch {
        continue
      }
      addOuts(cand, t, outs, true)
    }
  }

  opts.onProgress?.(tried, { trying: 'done', best: bestCand })
  // best first; on ties prefer the shorter chain
  found.sort((x, y) => y.local - x.local || x.chain.length - y.chain.length)
  // a text found twice shows its best way only
  const shown = new Set<string>()
  const candidates = found.filter((c) => !shown.has(c.text) && shown.add(c.text)).slice(0, opts.keep ?? 60)
  return { candidates, tried, pruned, ms: performance.now() - start }
}
