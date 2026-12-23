// Every knob the decoder has, with defaults, saved in the browser.
import type { Thinking } from './gemini'
import { TRANSFORMS, type ParamDef } from './transforms'

export interface Settings {
  search: {
    rounds: number
    round1Ms: number
    round1Depth: number
    round2Ms: number
    round2Depth: number
    maxLen: number
    /** page only: workers searching at once, 0 = most of the cores */
    cores: number
  }
  /** Decision 2 skimming the candidates (instinct.ts) */
  instinct: {
    enabled: boolean
    /** how many candidates it reads per round */
    lines: number
    weight: number
  }
  /** a reading at least this good, and proven, counts as decoded */
  good: number
  guards: {
    stepEncoding: number
    stepCipher: number
    fitCost: number
    geminiCost: number
  }
  gemini: {
    enabled: boolean
    thinking: Thinking
    /** Gemini is cut off after this long, so the whole run fits its budget */
    timeoutMs: number
    /** the batch judge: one prompt with the top `batchSize` candidates, Gemini picks the real one (batch.ts) */
    batch: boolean
    batchSize: number
  }
  /** per transform: on/off and its own numbers */
  modules: Record<string, { on: boolean; [key: string]: number | boolean }>
}

/** Global numeric settings, described once for the panel. */
export const SEARCH_PARAMS: (ParamDef & { key: keyof Settings['search'] })[] = [
  { key: 'rounds', label: 'Rounds', default: 2, min: 1, max: 2, hint: 'round 2 runs only if round 1 did not settle it' },
  { key: 'round1Ms', label: 'Round 1 time (ms)', default: 1000, min: 100, max: 10000, step: 100 },
  { key: 'round1Depth', label: 'Round 1 chain depth', default: 4, min: 1, max: 8 },
  { key: 'round2Ms', label: 'Round 2 time (ms)', default: 6000, min: 500, max: 60000, step: 500 },
  { key: 'round2Depth', label: 'Round 2 chain depth', default: 6, min: 1, max: 10 },
  { key: 'maxLen', label: 'Longest candidate (chars)', default: 20000, min: 1000, max: 200000, step: 1000 },
  { key: 'cores', label: 'CPU cores to use (0 = auto)', default: 0, min: 0, max: 32, hint: 'each core searches its own share of the first steps' },
]

export const INSTINCT_PARAMS: (ParamDef & { key: 'lines' | 'weight' })[] = [
  { key: 'lines', label: 'Candidates it skims per round', default: 100, min: 10, max: 1000, step: 10, hint: 'the right one is nearly always in the first 50; about 4,000 tokens a round at 100, and the free tier allows 50,000 a minute' },
  { key: 'weight', label: 'Its weight against the local score', default: 0.7, min: 0, max: 1, step: 0.05 },
]

export const GOOD: ParamDef = { key: 'good', label: 'Good enough to stop', default: 0.75, min: 0.3, max: 0.99, step: 0.01 }

export const GUARD_PARAMS: (ParamDef & { key: keyof Settings['guards'] })[] = [
  { key: 'fitCost', label: 'Cost of a fitted parameter', default: 1.5, min: 0, max: 5, step: 0.1, hint: 'per shift/key letter, divided by the letter count; stops keys bent to fit nonsense' },
  { key: 'stepCipher', label: 'Cost of a cipher step', default: 0.04, min: 0, max: 0.3, step: 0.01, hint: 'keeps chains short' },
  { key: 'stepEncoding', label: 'Cost of an encoding step', default: 0.01, min: 0, max: 0.3, step: 0.01 },
  { key: 'geminiCost', label: 'Cost of a Gemini answer', default: 0.2, min: 0, max: 1, step: 0.05, hint: 'reasoning is the most expensive step: a simple cipher that reads as well wins' },
]

export function defaults(): Settings {
  const num = <K extends string>(defs: { key: K; default: number }[]) =>
    Object.fromEntries(defs.map((d) => [d.key, d.default])) as Record<K, number>
  return {
    search: num(SEARCH_PARAMS) as Settings['search'],
    instinct: { enabled: true, ...(num(INSTINCT_PARAMS) as Pick<Settings['instinct'], 'lines' | 'weight'>) },
    good: GOOD.default,
    guards: num(GUARD_PARAMS) as Settings['guards'],
    gemini: { enabled: true, thinking: 'low', timeoutMs: 15000, batch: true, batchSize: 500 },
    modules: Object.fromEntries(TRANSFORMS.map((t) => [t.id, { on: true, ...num(t.params ?? []) }])),
  }
}

/** Saved settings laid over the defaults, so new modules and knobs appear with their defaults. */
export function merge(saved: unknown): Settings {
  const d = defaults()
  if (!saved || typeof saved !== 'object') return d
  const s = saved as Partial<Settings>
  const pick = <T extends object>(base: T, over: unknown): T => {
    if (!over || typeof over !== 'object') return base
    const out = { ...base }
    for (const k of Object.keys(base) as (keyof T)[]) {
      const v = (over as T)[k]
      if (v !== undefined && typeof v === typeof base[k]) out[k] = v
    }
    return out
  }
  const modules = { ...d.modules }
  for (const id of Object.keys(modules)) modules[id] = pick(modules[id], s.modules?.[id])
  return {
    search: pick(d.search, s.search),
    instinct: pick(d.instinct, s.instinct),
    good: typeof s.good === 'number' ? s.good : d.good,
    guards: pick(d.guards, s.guards),
    gemini: pick(d.gemini, s.gemini),
    modules,
  }
}

const KEY = 'decoder.settings.v1'

export function load(): Settings {
  try {
    return merge(JSON.parse(localStorage.getItem(KEY) || 'null'))
  } catch {
    return defaults()
  }
}

export function save(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    // private window or blocked storage: settings just won't persist
  }
}
