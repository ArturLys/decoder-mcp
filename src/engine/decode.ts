// The whole run: quick local search, Instinct skims what came out, dig deeper if nothing is settled.
import { fingerprint } from './fingerprint'
import { askGemini, type GeminiAnswer } from './gemini'
import { batchJudge, type BatchPick } from './batch'
import { skim, strength, type Hunch, type Skimmed } from './instinct'
import { analyze, type LangChoice } from './score'
import { search, type Candidate, type SearchFn } from './search'

let searchImpl: SearchFn = search
export const setSearchImpl = (f: SearchFn) => void (searchImpl = f)
import type { Settings } from './settings'
import { TRANSFORMS } from './transforms'

export interface Judged extends Candidate {
  /** what Instinct made of it, when it got that far */
  hunch?: Hunch
  /** the batch judge picked this, with that confidence (batch.ts) */
  picked?: number
  final: number
}

export type Phase = 'searching' | 'judging' | 'digging' | 'thinking' | 'done'

export interface RunState {
  phase: Phase
  tried: number
  ms: number
  results: Judged[]
  instinctError?: string
  /** candidates Instinct read, and what that took */
  instinctLines: number
  instinctTokens: number
  confident: boolean
  /** what the search is on right now, one line per core */
  trying?: string[]
  /** what Gemini said, when it was asked */
  gemini?: GeminiAnswer
  geminiError?: string
  /** what the batch judge picked (empty when it found nothing), and why it failed if it did */
  batch?: BatchPick[]
  batchModel?: string
  batchError?: string
}

const rounds = (s: Settings) =>
  [
    { budgetMs: s.search.round1Ms, maxDepth: s.search.round1Depth, deep: false },
    { budgetMs: s.search.round2Ms, maxDepth: s.search.round2Depth, deep: true },
  ].slice(0, s.search.rounds)

/** Sure = it reads, it isn't one of several equal readings, and it proves more than the keys it was picked from
 *  (evidence.ts): "aaatwet" out of a four-step chain reads as well as "you win" out of Base64. Local scores only:
 *  a judge's opinion can order the list, it can neither make a reading sure nor clear its rivals away. */
function settled(all: Iterable<Judged>, good: number): boolean {
  const list = [...all]
  const c = list.sort((a, b) => b.local - a.local)[0]
  if (!c) return false
  // hardly any keys on offer and eight decades of proof: certain, however rare its letters ("the quick brown fox")
  const certain = c.chain.length > 0 && c.keys <= 3 && c.margin >= 8 && c.raw >= 0.6
  if ((c.local < good && !certain) || c.chain.some((s) => s.guess) || (c.keys > 0 && c.margin < 1)) return false
  // "Bacon as atoms: 56 27 7" reads, but something in it is still in code
  if (!c.chain.length && /[:=]\s*(?:\d{1,3}[\s,-]+){2,}\d{1,3}\s*$/.test(c.text)) return false
  // another reading that proves about as much ("the lift is haunted", "the gift is haunted"): it's one of the two.
  // The input itself and exact decodes have no such rivals
  if (c.keys <= 0) return true
  const letters = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  const own = letters(c.text)
  return !list.some((o) => o !== c && o.margin > c.margin - 1.5 && o.raw > 0.6 && o.local > c.local - 0.15 && letters(o.text) !== own)
}

/** Code decides, the judges only order: what a judge liked mixes with the local score and stops just short of
 *  "decoded", which takes proof (settled). A reading it compared with the one it picked, and turned down, gives way
 *  to it ("the gift is haunted" to "the lift is haunted"); when it picked nothing, or never got to a reading, the
 *  local score stands. On junk it gives every line under 0.05, real lines get 0.35 and up. */
const LIKED = 0.15
function rescore(all: Iterable<Judged>, w: number, good: number): void {
  const list = [...all]
  const said = (c: Judged) => Math.max(c.hunch ? strength(c.hunch) : 0, c.picked ?? 0)
  const top = Math.max(0, ...list.map(said))
  for (const c of list) {
    const mix = w * said(c) + (1 - w) * c.local
    c.final = c.hunch && top >= LIKED && said(c) < 0.6 * top ? Math.min(c.local, mix) : Math.max(c.local, Math.min(good - 0.01, mix))
  }
}

/** The list a person skims when nothing is settled (the main judge is the person looking): the best first, each reading
 *  once, and no solver with more than a third of it, so one busy cipher doesn't crowd out the rest. */
export function skimList(results: Judged[], max: number): Judged[] {
  const seen = new Set<string>()
  const per = new Map<string, number>()
  const out: Judged[] = []
  for (const c of results) {
    if (out.length >= max) break
    const text = c.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
    const how = c.chain.map((s) => s.id).join('>')
    const n = per.get(how) ?? 0
    if (!c.chain.length || seen.has(text) || c.raw < 0.12 || n >= max / 3) continue
    seen.add(text)
    per.set(how, n + 1)
    out.push(c)
  }
  return out
}

export async function decode(
  input: string,
  lang: LangChoice,
  settings: Settings,
  onUpdate: (s: RunState) => void,
  signal?: AbortSignal,
  startRound = 0,
): Promise<RunState> {
  const t0 = performance.now()
  const state: RunState = { phase: 'searching', tried: 0, ms: 0, results: [], instinctLines: 0, instinctTokens: 0, confident: false }
  const all = new Map<string, Judged>()
  const emit = () => {
    state.ms = performance.now() - t0
    state.results = [...all.values()].sort((a, b) => b.final - a.final || a.chain.length - b.chain.length)
    onUpdate({ ...state, results: state.results.slice(0, 120) })
  }

  const plan = rounds(settings)
  /** the lines Instinct has read so far: a later round only shows it what is new */
  const read: Skimmed = new Map()
  for (let round = Math.min(startRound, plan.length - 1); round < plan.length; round++) {
    if (signal?.aborted) break
    state.phase = round === startRound ? 'searching' : 'digging'
    emit()
    const base = state.tried
    const r = await searchImpl(input, {
      lang,
      ...plan[round],
      maxLen: settings.search.maxLen,
      keep: Math.max(200, settings.instinct.enabled ? 2 * settings.instinct.lines : 0, settings.gemini.batch ? settings.gemini.batchSize : 0),
      modules: settings.modules,
      guards: settings.guards,
      signal,
      onProgress: (n, info) => {
        state.tried = base + n
        state.trying = info.cores ?? [info.trying]
        // the best so far shows while the search is still going
        const b = info.best
        if (b.chain.length && !all.has(b.text)) all.set(b.text, { ...b, final: b.local })
        emit()
      },
    })
    state.tried = base + r.tried
    for (const c of r.candidates) {
      const old = all.get(c.text)
      // a cheaper reading of the same text replaces the dearer one (the live best-so-far may have been either)
      const better = !old || c.local > old.local + 1e-9 || (Math.abs(c.local - old.local) < 1e-9 && c.chain.length < old.chain.length)
      if (better) all.set(c.text, { ...c, hunch: old?.hunch, picked: old?.picked, final: c.local })
    }
    const order = () => rescore(all.values(), settings.instinct.weight, settings.good)
    order()

    const sure = () => settled(all.values(), settings.good)
    if (settings.instinct.enabled && !sure() && !signal?.aborted) {
      state.phase = 'judging'
      emit()
      try {
        const r = await skim([...all.values()], settings.instinct.lines, read, signal)
        state.instinctLines += r.lines
        state.instinctTokens += r.tokens
        for (const [text, h] of r.hunches) {
          const c = all.get(text)
          if (c) c.hunch = h
        }
        order()
        state.instinctError = undefined
      } catch (e) {
        state.instinctError = e instanceof Error ? e.message : String(e)
      }
      emit()
    }

    // the slower judge does the same job with a language model, once per run: for when Instinct is off or out of quota
    if (settings.gemini.batch && (!settings.instinct.enabled || state.instinctError) && !state.batch && !sure() && !signal?.aborted) {
      state.batch = []
      try {
        const pool = [...all.values()].sort((a, b) => b.local - a.local)
        const b = await batchJudge(input, pool, settings.gemini.batchSize, signal)
        state.batch = b.picks
        state.batchModel = b.model
        for (const p of state.batch) {
          const c = all.get(p.text)
          if (c) c.picked = p.confidence
        }
        order()
      } catch (e) {
        state.batchError = e instanceof Error ? e.message : String(e)
      }
      emit()
    }

    // the input itself being readable means there was nothing to decode; still a valid answer.
    // A reading picked out of several equally valid ones (T9) is never more than a best guess
    state.confident = sure()
    if (state.confident) break
  }

  // last resort: Gemini reasons about what brute force couldn't crack
  if (settings.gemini.enabled && !state.confident && !signal?.aborted && input.trim()) {
    state.phase = 'thinking'
    emit()
    try {
      const near = [...all.values()]
        .sort((a, b) => b.final - a.final)
        .slice(0, 5)
        .map((c) => ({ text: c.text, chain: c.chain.map((s) => s.label).join(' → ') || 'as is', score: c.final }))
      const tried = TRANSFORMS.filter((t) => settings.modules[t.id]?.on !== false).map((t) => t.label)
      // a hard deadline: the run has to fit its budget even when Gemini thinks for half a minute
      const deadline = AbortSignal.timeout(settings.gemini.timeoutMs)
      const g = await askGemini(input, fingerprint(input), near, tried, settings.gemini.thinking, signal ? AbortSignal.any([signal, deadline]) : deadline)
      state.gemini = g
      // code decides what counts as an answer: not a guess it isn't sure of, not its own reasoning
      // ("this is likely a transposition…"), not the input handed back
      const words = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
      const reasoning = /\b(cipher|transposition|plaintext|ciphertext|decod|encod|likely|hypothes|the input|the text is)/i
      const answer =
        g.answer && g.confidence >= 0.5 && !reasoning.test(g.answer) && words(g.answer) !== words(input) && !input.includes(g.answer)
          ? g.answer
          : null
      if (g.answer && !answer) g.note = [g.note, `its guess was not taken: ${JSON.stringify(g.answer.slice(0, 120))}`].filter(Boolean).join(' · ')
      if (answer && !signal?.aborted) {
        const a = analyze(answer, lang)
        // reasoning is the priciest step there is, and an answer that leaves part of the input unused costs more
        const penalty = settings.guards.geminiCost + (g.usesAllInput ? 0 : 0.15)
        const c: Judged = {
          text: answer,
          chain: [{ id: 'gemini', label: 'Gemini', detail: g.method, fitted: true }],
          local: Math.max(0, a.score - penalty),
          raw: a.score,
          penalty,
          dues: penalty,
          keys: 0,
          margin: 0,
          lang: a.lang,
          script: a.script,
          final: Math.max(0, a.score - penalty),
        }
        c.final = Math.max(0, c.final)
        const old = all.get(c.text)
        if (!old || old.final < c.final) all.set(c.text, c)
        // the cost ranks reasoning below a plain cipher that reads as well; it doesn't stop a clean answer
        // from being sure
        state.confident = c.final + penalty >= settings.good && g.confidence >= 0.7 && g.usesAllInput
      }
    } catch (e) {
      state.geminiError = e instanceof Error ? e.message : String(e)
    }
  }

  state.phase = 'done'
  state.trying = undefined
  emit()
  return state
}
