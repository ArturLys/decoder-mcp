// Word by word: each word reversed, or each word's letters shuffled, with the words left in order.
// Unscrambling looks every word up by its sorted letters in the dictionary (8k common + the big list).
import { orders } from './evidence'
import { strictLogP, strictSentenceLogP } from './flow'
import { dictionaryWords, keyWords } from './score'
import type { Ctx, Out, Transform } from './transforms'

const WORD = /\p{L}+/gu

function reverseEach(text: string, ctx: Ctx): Out[] {
  const words = text.match(WORD)
  if (!words || words.length < 2) return []
  const back = (w: string) => [...w].reverse().join('')
  // the word with its full stop (".peels") or the letters alone ("peels.")
  const outs = [...new Set([text.replace(/\S+/g, back), text.replace(WORD, back)])].filter((t) => t !== text)
  // the same words come out of reversing the whole text, in the other order: which order is it? Junk either way may
  // still be a cipher over reversed words, and then the next step tells
  if (outs.length && ctx.score(outs[0]) > 0.4) {
    const order = (t: string) => strictSentenceLogP(t.toLowerCase().match(/[a-z]+/g) ?? [])
    if (order(outs[0]) < order(back(text))) return []
  }
  return outs.map((t, i) => ({ text: t, cost: i ? 0.01 : 0 }))
}

// sorted letters → dictionary words with those letters, most common first
let INDEX: Map<string, string[]> | null = null
export const warmWords = () => void index()
function index(): Map<string, string[]> {
  if (INDEX) return INDEX
  INDEX = new Map()
  const short = new Set(dictionaryWords('en').filter((w) => w.length <= 3))
  for (const w of keyWords('en', Infinity)) {
    if (w.length <= 3 && !short.has(w)) continue
    const k = [...w].sort().join('')
    const list = INDEX.get(k)
    if (list) list.push(w)
    else INDEX.set(k, [w])
  }
  return INDEX
}

/** The best sentences out of a few possible words per place, likeliest first: a beam over how likely each word is
 *  after the one before it. The options come commonest first, and a rarer one pays a little. */
export function sentences(options: string[][], keep: number): string[][] {
  let beam: { picks: string[]; fit: number }[] = [{ picks: [], fit: 0 }]
  for (const opts of options) {
    const next: typeof beam = []
    for (const b of beam) opts.forEach((o, rank) => next.push({ picks: [...b.picks, o], fit: b.fit + strictLogP(b.picks[b.picks.length - 1] ?? '<s>', o) - 0.02 * rank }))
    beam = next.sort((x, y) => y.fit - x.fit).slice(0, Math.max(24, 2 * keep))
  }
  return beam.slice(0, keep).map((b) => b.picks)
}

/** `text` with its words replaced one by one, each keeping the capitals of the word it replaces. */
export function rewrite(text: string, picks: string[], words: RegExp = WORD): string {
  let k = 0
  return text.replace(words, (w) => {
    const p = picks[k++] ?? w
    return w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase() ? p.toUpperCase() : /^\p{Lu}/u.test(w) ? p[0].toUpperCase() + p.slice(1) : p
  })
}

/** Every word of 2+ letters unscrambled. Where a word has several readings ("dog"/"god"), the one that fits
 *  its neighbours best wins: a small beam over the sentence, scored by letter quadgrams across the words. */
function unscramble(text: string): Out[] {
  const words = text.match(WORD)
  if (!words || words.length < 3 || !/^[\p{Script=Latin}\s\p{P}\d]+$/u.test(text)) return []
  const idx = index()
  const options = words.map((w) => {
    const lower = w.toLowerCase()
    return lower.length < 2 ? null : (idx.get([...lower].sort().join(''))?.slice(0, 5) ?? null)
  })
  const solved = options.filter(Boolean).length
  const long = words.filter((w) => w.length >= 2).length
  // most words must unscramble, or it isn't this
  if (solved < Math.max(2, Math.ceil(long * 0.8))) return []
  // and most must not be real words already: real words in a row are a message, not a scramble
  const real = words.filter((w, i) => options[i]?.includes(w.toLowerCase())).length
  if (real > long * 0.5) return []
  const outs = sentences(options.map((o, i) => o ?? [words[i].toLowerCase()]), 20).map((picks) => rewrite(text, picks))
  if (outs[0].toLowerCase() === text.toLowerCase()) return []
  const several = options.filter((o) => o && o.length > 1).length
  // the dictionary picks each word, so it's no free fit; words with several readings cost a little
  const keys = words.reduce((s, w) => s + orders(w.toLowerCase()), 0)
  // the other sentences these words can make go on the list too
  return outs.map((t, i) => ({ text: t, detail: `${solved} words unscrambled`, cost: 0.03 + (0.06 * several) / solved + 0.003 * i, guess: several > solved / 2, keys, leaf: i > 0 }))
}

export const WORDS: Transform[] = [
  {
    id: 'reverseWords',
    label: 'Each word reversed',
    group: 'Ciphers',
    kind: 'cipher',
    noRepeat: true,
    about: 'Every word written backwards, the words in their usual order',
    run: reverseEach,
  },
  {
    id: 'unscramble',
    label: 'Each word scrambled',
    group: 'Ciphers',
    kind: 'cipher',
    noRepeat: true,
    about: 'Every word an anagram of a real one: looked up by its letters in the dictionary',
    run: unscramble,
  },
]
