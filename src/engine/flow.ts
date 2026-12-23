// Word order: how likely each word is after the one before it, from the 150k most common English word
// pairs (scripts/build-bigrams.mjs). Letter and word scores can't see order, so real words shuffled read
// as well as a sentence to them; this is what tells the two apart ("see you tomorrow at noon" −2.9 vs
// "noon at tomorrow you see" −4.7; word salad sits from about −3.9 down).
import data from './data/en-bigrams.json'

const table = (rows: string[]) => {
  const m = new Map<string, number>()
  for (const r of rows) {
    const i = r.lastIndexOf(' ')
    m.set(r.slice(0, i), Number(r.slice(i + 1)) / 10)
  }
  return m
}
let PAIRS: Map<string, number> | null = null
let WORDS: Map<string, number> | null = null
const pairs = () => (PAIRS ??= table((data as { pairs: string[] }).pairs))
const words = () => (WORDS ??= table((data as { words: string[] }).words))

const UNSEEN = -5.5
// a pair not in the list backs off to how common the second word is on its own, minus a little: "Hudson
// has" is fine (has is common), "for steadily" is not (steadily is rare), "noon at" in between
const BACKOFF = -1
const logP = (a: string, b: string) => pairs().get(`${a} ${b}`) ?? Math.max(UNSEEN, (words().get(b) ?? UNSEEN - BACKOFF) + BACKOFF)

/** Mean log10 P(word | previous word) over the text's word pairs, counting the first word as following the
 *  start of a sentence ("<s>"); null under four words. */
export function wordFlow(text: string): number | null {
  const w = text.toLowerCase().match(/[a-z]+/g)
  if (!w || w.length < 4) return null
  return sentenceLogP(w) / w.length
}

/** Sum of log10 P over a sentence's words, the first one after "<s>". */
export function sentenceLogP(words: string[]): number {
  let sum = 0
  for (let i = 0; i < words.length; i++) sum += logP(i ? words[i - 1] : '<s>', words[i])
  return sum
}

let FANOUT: Map<string, number> | null = null
/** log10 P(b | a) for picking between readings: a pair the list doesn't have after a word the list knows many
 *  followers of ("the me", "of given") is rare, not just unlisted, so it backs off harder than `logP` does
 *  (which stays as it is for the general scorer). */
export function strictLogP(a: string, b: string): number {
  const hit = pairs().get(`${a} ${b}`)
  if (hit !== undefined) return hit
  if (!FANOUT) {
    FANOUT = new Map()
    for (const k of pairs().keys()) {
      const x = k.slice(0, k.indexOf(' '))
      FANOUT.set(x, (FANOUT.get(x) ?? 0) + 1)
    }
  }
  const n = FANOUT.get(a) ?? 0
  // no floor and no discount for a word the list doesn't know: "kolos garnets" is not likelier than "looks strange"
  return (words().get(b) ?? UNSEEN) + BACKOFF - 0.5 * Math.log10(1 + n)
}

/** Sum of strictLogP over a sentence, the first word after "<s>". */
export function strictSentenceLogP(words: string[]): number {
  let sum = 0
  for (let i = 0; i < words.length; i++) sum += strictLogP(i ? words[i - 1] : '<s>', words[i])
  return sum
}

/** log10 P(b | a), or the unseen floor. */
export const pairLogP = (a: string, b: string) => logP(a.toLowerCase(), b.toLowerCase())

/** The rarest pair (log10 of how often the two stand together) the list still has. */
const CUTOFF = -6.6
/** How much more often neighbours stand together than chance would put them there, in decades a word: about −0.05 for
 *  anyone's real sentences, −0.3 for the same words shuffled. A pair the list doesn't have only counts against a text
 *  when both words are common enough that it should be there ("the of"); "cupcakes await" is rare, not wrong. */
export function togetherness(text: string): number | null {
  const w = text.toLowerCase().match(/[a-z]+/g)
  if (!w || w.length < 4) return null
  let sum = 0
  for (let i = 0; i < w.length; i++) {
    const own = words().get(w[i]) ?? UNSEEN
    const hit = pairs().get(`${i ? w[i - 1] : '<s>'} ${w[i]}`)
    const g = hit !== undefined ? hit - own : i ? Math.min(0, CUTOFF - own - (words().get(w[i - 1]) ?? UNSEEN)) : 0
    sum += Math.max(-1.5, Math.min(2, g))
  }
  return sum / w.length
}

let NEXT: Map<string, [string, number][]> | null = null
/** The words that commonly follow `word` ("<s>" = start of a sentence), likeliest first. */
export function successors(word: string): [string, number][] {
  if (!NEXT) {
    NEXT = new Map()
    for (const [k, lp] of pairs()) {
      const i = k.indexOf(' ')
      const a = k.slice(0, i)
      const list = NEXT.get(a)
      if (list) list.push([k.slice(i + 1), lp])
      else NEXT.set(a, [[k.slice(i + 1), lp]])
    }
    for (const list of NEXT.values()) list.sort((x, y) => y[1] - x[1])
  }
  return NEXT.get(word) ?? []
}

/** Build the tables now (a few hundred ms, once), so no search pays for it out of its budget. */
export const warmFlow = () => void (pairs(), words(), strictLogP('<s>', 'the'))

/** How common a word is on its own, log10 P(w); the unseen floor for words the list doesn't have. */
export const wordLogP = (w: string) => words().get(w) ?? UNSEEN
/** The same, or undefined for a word the list doesn't have. */
export const knownLogP = (w: string): number | undefined => words().get(w)
