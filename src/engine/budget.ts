// One number, "about how many seconds", turned into every budget the engine has.
// Used by the MCP tool and by the page's time slider.
import { defaults, type Settings } from './settings'
import { tierFor } from './tiers'

/** `base` says which judges are on: switch them there, not on the result, so the search gets the time a judge
 *  that isn't coming would have had. */
export function settingsForSeconds(seconds: number, base: Settings = defaults()): Settings {
  // a minute is the ceiling: everything worth decoding should land inside it
  const s = Math.min(60, Math.max(0.3, seconds))
  const out = structuredClone(base)
  // round 1 is always quick; a skim (instinct.ts) takes about half a second per round
  out.search.round1Ms = Math.round(Math.min(1000, s * 600))
  out.search.round1Depth = 4
  if (s < 1.6) {
    out.search.rounds = 1
  } else {
    out.search.rounds = 2
    // Gemini (when nothing convinces) takes 8–20 s of the same minute, thinking harder at longer budgets
    const geminiMs = out.gemini.enabled && s >= 10 ? Math.min(20000, s * 333) : 0
    const judgesMs = (out.instinct.enabled ? 900 : 0) + (out.gemini.batch ? 1000 : 0) + 200
    out.search.round2Ms = Math.max(500, Math.round(s * 1000 - out.search.round1Ms - judgesMs - geminiMs))
    out.gemini.timeoutMs = Math.max(8000, geminiMs)
    // longer budgets afford longer chains: 5 at 2 s, 6 at 4 s, 7 at 8 s … capped at 9
    out.search.round2Depth = Math.min(9, 5 + Math.floor(Math.log2(s / 2)))
  }
  out.instinct.lines = s < 2 ? 60 : s < 25 ? 100 : 160
  // Playfair costs about half a second a run and finds its square on some runs, not all: on from tier 2, up to this many runs,
  // stopping at the first square that reads
  out.modules.playfair.restarts = Math.max(1, Math.round(s / 3))
  out.modules.playfair.restartsDeep = Math.min(200, Math.round(s * 5))
  applyTier(out, s)
  // Gemini runs whenever the search isn't convinced; more time only lets it think harder
  out.gemini.thinking = s < 10 ? 'low' : s < 30 ? 'medium' : 'high'
  return out
}

// Per tier (a glance, a few seconds, 10 s+, 30 s+): wide and shallow first, then deeper, bigger and
// stranger. Each row is [tier 0, tier 1, tier 2, tier 3]. A module switched off by hand stays off.
const TIER_NUMBERS: Record<string, Record<string, [number, number, number, number]>> = {
  // dictionary keys: the whole list costs about 40 ms a text (keyscan.ts)
  vigenere: {
    dictWords: [105000, 105000, 105000, 105000],
    maxKey: [10, 12, 12, 12], maxKeyDeep: [16, 24, 30, 45],
    keep: [2, 3, 3, 3], keepDeep: [3, 5, 5, 6],
  },
  keyword: { dictWords: [105000, 105000, 105000, 105000] },
  beaufort: { dictWords: [105000, 105000, 105000, 105000] },
  // keyed tableaus: tableau keywords × layouts × key lengths is the expensive part, dictionary keys the slow one
  quagmire: { alphabets: [0, 0, 10000, 25000], dictWords: [0, 0, 25000, 105000] },
  sentenceAnagram: { dictWords: [5000, 10000, 40000, 105000], maxNodes: [50000, 200000, 1000000, 4000000], beam: [100, 300, 800, 2000] },
  caesar: { keepDeep: [3, 4, 4, 5] },
  substitution: { restarts: [150, 300, 600, 1000], restartsDeep: [300, 600, 1500, 3000] },
  columnar: { maxCols: [10, 12, 14, 16], brute: [5, 6, 6, 7], bruteDeep: [6, 7, 7, 8] },
  homophonic: { ms: [600, 1500, 3000, 6000], msDeep: [600, 1500, 4000, 10000] },
  autokey: { maxPrimer: [5, 8, 8, 10] },
  trim: { maxTrim: [0, 8, 12, 16] },
  cut: { maxCut: [0, 0, 4, 8], maxCutCode: [1, 2, 6, 12] },
}
/** The first tier each costly module runs at. */
const FROM_TIER: Record<string, number> = { trim: 1, hill: 1, playfair: 2, quagmire: 2 }

function applyTier(out: Settings, seconds: number) {
  const tier = tierFor(seconds)
  out.search.round1Depth = tier === 0 ? 3 : 4
  for (const [id, knobs] of Object.entries(TIER_NUMBERS)) {
    const m = out.modules[id]
    if (!m) continue
    for (const [k, row] of Object.entries(knobs)) m[k] = row[tier]
  }
  for (const [id, from] of Object.entries(FROM_TIER)) if (out.modules[id] && tier < from) out.modules[id].on = false
}
