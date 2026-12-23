// What a text looks like, cheaply, and which slow solvers that calls for. A person looking at ")RR6 ZR =6 6UR"
// sees symbols standing in for letters inside words and reaches for word shapes, not for Vigenère, which only
// touches letters; flat letter statistics say several alphabets, natural ones say one alphabet or none. The search
// (search.ts) runs every slow solver in turn per candidate: these clues put the ones that fit first and skip the
// ones that can't apply, so the time goes where the text points.
import { ioc, latinIdx } from './text'

export interface Clues {
  /** characters that aren't spaces */
  body: number
  letters: number
  /** letters / body */
  letterShare: number
  /** space-separated words */
  words: number
  /** inside words: characters that are neither letters nor the punctuation sentences put around words (digits
   *  and symbols standing where letters would: "9B4X5UB2") / body */
  oddInWords: number
  /** index of coincidence of the Latin letters, when there are enough of them to say anything (≥ 30) */
  ioc: number | null
}

const cache = new Map<string, Clues>()

export function clues(text: string): Clues {
  const had = cache.get(text)
  if (had) return had
  const words = text.trim().split(/\s+/).filter(Boolean)
  let body = 0
  let letters = 0
  let odd = 0
  for (const w of words) {
    // the marks a sentence puts around a word don't count: "nine," and "(hello)" are plain words, and so is
    // ".retfa", which is one turned round
    const core = w.replace(/^["'“‘(\[«¿¡.,!?;:]+/u, '').replace(/[.,!?;:"'”’)\]»…]+$/u, '')
    body += [...w].length
    for (const c of core) {
      if (/\p{L}/u.test(c)) letters++
      else if (!/['’\-]/.test(c)) odd++
    }
  }
  const idx = latinIdx(text)
  const c: Clues = {
    body,
    letters,
    letterShare: letters / Math.max(1, body),
    words: words.length,
    oddInWords: odd / Math.max(1, body),
    ioc: idx.length >= 30 ? ioc(idx) : null,
  }
  if (cache.size > 5000) cache.clear()
  cache.set(text, c)
  return c
}

/** English ≈ 0.066, random letters ≈ 0.038: above this it is one alphabet (or none), below it several. */
const NATURAL = 0.058
const FLAT = 0.048

const polyalphabetic = (c: Clues) => (c.letterShare < 0.6 ? 0 : c.ioc === null ? 1 : c.ioc > NATURAL ? 0.4 : c.ioc < FLAT ? 2 : 1)
const oneAlphabet = (c: Clues) => (c.letterShare < 0.6 ? 0 : c.ioc === null ? 1 : c.ioc < FLAT ? 0.4 : c.ioc > NATURAL ? 1.5 : 1)

/** How well each slow solver suits a text: 0 = it can't apply (skipped), 1 = no idea, 2+ = the text points at it.
 *  Solvers not listed are 1. */
const SUITS: Record<string, (c: Clues) => number> = {
  // symbols where letters should be, spaces kept: word shapes, whatever the symbols are
  shapes: (c) => (c.words < 3 ? 0 : c.oddInWords > 0.15 ? 4 : c.letterShare > 0.85 ? oneAlphabet(c) : 1),
  vigenere: polyalphabetic,
  gronsfeld: polyalphabetic,
  beaufort: polyalphabetic,
  autokey: polyalphabetic,
  restartKey: polyalphabetic,
  quagmire: polyalphabetic,
  keyword: oneAlphabet,
  substitution: oneAlphabet,
  // letters standing for symbols the other way round: only when there are no letters at all
  // (with the spaces kept, word shapes say more than letter frequencies)
  symbols: (c) => (c.letters === 0 && c.body >= 60 ? (c.words >= 3 ? 1 : 3) : 0),
  // digraph ciphers flatten the statistics a little; natural letters aren't one
  hill: (c) => (c.letterShare < 0.6 ? 0 : c.ioc !== null && c.ioc > NATURAL ? 0.4 : 1),
  playfair: (c) => (c.letterShare < 0.6 ? 0 : c.ioc !== null && c.ioc > NATURAL ? 0.4 : 1),
}

/** Solvers that undo a cipher on letters: text that already reads as language has nothing for them to undo. */
const DECIPHER = new Set(['vigenere', 'gronsfeld', 'beaufort', 'autokey', 'restartKey', 'quagmire', 'keyword', 'substitution', 'shapes', 'hill', 'playfair', 'columnar'])

/** How well slow solver `id` suits `text`, whose local score (how much it already reads) is `reads`. */
export const suits = (id: string, text: string, reads = 0): number => (reads >= 0.6 && DECIPHER.has(id) ? 0 : (SUITS[id]?.(clues(text)) ?? 1))
