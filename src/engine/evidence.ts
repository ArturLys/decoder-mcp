// How much a reading proves. Everything is counted in decades (powers of ten), so it can be compared:
//
//   for:     how much likelier the text is as language than as random letters. A random letter is worth
//            log10(26) = 1.4, "the" after "in" costs 0.6, so a real sentence gains about 0.7 a letter.
//   against: how many keys were on offer. Caesar 25 (1.4 decades), a dictionary Vigenère 100,000 (5), a free
//            substitution of 15 letters 26·25·24… (19), and what each step of the chain picked from.
//
// for − against is the margin (Shannon's unicity distance, per text). Ten decades clear and no other key gives
// a sentence like this; below zero some key was always going to give one. That is what tells "Meet me at the
// workshop" out of 2,704 stacked shifts (certain) from the same words out of 26! alphabets (one of several),
// and "aaatwet" out of a four-step chain (nothing) from both.
import { knownLogP, strictLogP } from './flow'
import { dictionaryWords, isBigWord, oddCapitals, type Lang, type ModelLang } from './score'

const PER_LETTER = Math.log10(26)
/** a real word the frequency list doesn't have */
const RARE = 6.5
/** letters that make no word: a name, a typo, slang. Dearer than what the letters are worth, a little; past the length
 *  of a word they are simply noise, however many there are */
const unknown = (n: number) => 1.5 + 1.3 * Math.min(n, 12) + 1.5 * Math.max(0, n - 12)
const TAIL = /^(?:s|t|d|m|ll|re|ve)$/

const wordCost = (w: string): number | undefined => {
  const lp = knownLogP(w)
  if (lp !== undefined && (w.length > 1 || w === 'a' || w === 'i')) return -lp
  return w.length >= 4 && isBigWord(w) ? RARE : undefined
}

const splits = new Map<string, number>()
/** The cheapest way to read a run of letters as words (single letters and unknown bits pay per letter). */
function runCost(run: string): number {
  const had = splits.get(run)
  if (had !== undefined) return had
  const n = run.length
  const best = new Float64Array(n + 1).fill(Infinity)
  best[0] = 0
  for (let i = 0; i < n; i++) {
    if (best[i] + 2.2 < best[i + 1]) best[i + 1] = best[i] + 2.2
    for (let j = i + 1; j <= Math.min(n, i + 14); j++) {
      const c = wordCost(run.slice(i, j))
      // + 0.3: where the word ends was picked too
      if (c !== undefined && best[i] + c + 0.3 < best[j]) best[j] = best[i] + c + 0.3
    }
  }
  if (splits.size > 5000) splits.clear()
  splits.set(run, best[n])
  return best[n]
}

const ranks = new Map<ModelLang, Map<string, number>>()
function rankOf(lang: ModelLang): Map<string, number> {
  let m = ranks.get(lang)
  if (!m) ranks.set(lang, (m = new Map(dictionaryWords(lang).map((w, i) => [w, i]))))
  return m
}

/** What a text gains as language over random letters, in decades. Negative = worse than random. */
export function evidence(text: string, lang: Lang | null): number {
  const low = text.toLowerCase()
  if (lang === 'ja' || lang === 'zh' || lang === 'ko' || !lang) return 0.5 * (low.match(/\p{L}/gu) ?? []).length
  const tokens = low.match(/\p{L}+/gu) ?? []
  const asWritten = text.match(/\p{L}+/gu) ?? []
  // "mother1": a digit hanging on a word is a letter that didn't come out
  let sum = /\s/.test(text) ? -1.5 * (text.match(/\p{Ll}{3,}\d(?!\d)|\p{Lu}{4,}\d(?!\d)/gu) ?? []).length : 0
  if (lang === 'en') {
    let prev = '<s>'
    for (const [i, w] of tokens.entries()) {
      // "TONIGHTs" is not "tonights"
      if (oddCapitals(asWritten[i] ?? '')) {
        sum += PER_LETTER * w.length - unknown(w.length)
        prev = w
        continue
      }
      const own = wordCost(w)
      let cost: number
      if (TAIL.test(w) && prev !== '<s>') cost = 1
      else if (own !== undefined) cost = tokens.length === 1 ? own : Math.min(own + 1, Math.max(0.3, -strictLogP(prev, w)))
      else cost = w.length >= 6 ? Math.min(runCost(w), unknown(w.length)) : unknown(w.length)
      sum += PER_LETTER * w.length - cost
      prev = w
    }
    return sum
  }
  // no frequencies for the others: the rank in the word list prices a word (Zipf)
  const rank = rankOf(lang)
  const per = lang === 'uk' || lang === 'ru' ? Math.log10(33) : PER_LETTER
  for (const w of tokens) {
    const r = rank.get(w)
    sum += per * w.length - (r === undefined ? unknown(w.length) : 1.3 + Math.log10(r + 1))
  }
  return sum
}

/** log10 of how many ways `picked` things can be chosen in order out of `from`: the size of a substitution key. */
export function arrangements(from: number, picked: number): number {
  let s = 0
  for (let i = 0; i < Math.min(from, picked); i++) s += Math.log10(from - i)
  return s
}
/** log10 of how many different orders these letters have: what an anagram was picked from. */
export function orders(word: string): number {
  const counts = new Map<string, number>()
  let s = 0
  ;[...word].forEach((c, i) => {
    const n = (counts.get(c) ?? 0) + 1
    counts.set(c, n)
    s += Math.log10((i + 1) / n)
  })
  return s
}
