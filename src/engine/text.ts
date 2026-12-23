// Small text measures every solver shares, so they all agree on what a letter, a real word and soup are.
import { dictionaryWords, isBigWord, segment } from './score'

/** Latin letters of a text as 0–25, in order (case and everything else dropped). */
export function latinIdx(text: string): number[] {
  const out: number[] = []
  for (const ch of text.toLowerCase()) {
    const i = ch.charCodeAt(0) - 97
    if (ch.length === 1 && i >= 0 && i < 26) out.push(i)
  }
  return out
}

/** Index of coincidence of 0–25 letters: ≈0.066 for English, ≈0.038 for random letters. */
export function ioc(idx: number[]): number {
  const c = new Array(26).fill(0)
  for (const i of idx) c[i]++
  let s = 0
  for (const x of c) s += x * (x - 1)
  return s / Math.max(1, idx.length * (idx.length - 1))
}

/** Half upper, half lower case: Base64 and friends, which the encodings handle, not a ciphered sentence. */
export function soup(text: string): boolean {
  const letters = (text.match(/\p{L}/gu) || []).length
  const upper = (text.match(/\p{Lu}/gu) || []).length / Math.max(1, letters)
  return upper > 0.25 && upper < 0.75
}

let DICT: Set<string> | null = null
/** Every dictionary word (English). */
export const dictSet = () => (DICT ??= new Set(dictionaryWords('en')))

const SHORT_OK = /^(a|i|of|to|in|it|is|on|at|be|as|by|we|he|an|or|do|if|my|me|no|so|up|us|go|am)$/
let REAL: Set<string> | null = null
/** A word that counts as real: three letters or more from the dictionary, or a common short one. */
export const isRealWord = (w: string) =>
  (REAL ??= new Set(dictionaryWords('en').filter((x) => x.length > 2 || SHORT_OK.test(x)))).has(w) || (w.length >= 5 && isBigWord(w))

/**
 * How much of a reading is real words, 0–1: the share of its words that are real, or for run-together
 * letters how much of them splits into words. Unlike the general scorer it doesn't saturate, so solvers
 * use it to settle the last few letters, and it can tell a reading from one shifted by a column.
 */
export function realWords(s: string): number {
  const low = s.toLowerCase()
  if (/\s/.test(s.trim())) {
    const toks = low.match(/[a-z]+/g) || []
    return toks.filter(isRealWord).length / Math.max(1, toks.length)
  }
  return segment(low.replace(/[^a-z]/g, ''), 'en').covered
}

/** Words of numbers: "8-5-12-12-15 23-15-18-12-4", "8 5 12 / 23 15", "8,5,12". Null if it isn't that shape. */
export function numberWords(text: string): number[][] | null {
  const t = text.trim()
  if (!/^[\d\s,.;:/|-]+$/.test(t) || !/\d/.test(t)) return null
  let words: string[]
  if (/[/|]/.test(t)) words = t.split(/\s*[/|]\s*/)
  else if (/\d-\d/.test(t)) words = t.split(/\s+/) // dashes inside words, spaces between
  else if (/\s{2,}/.test(t)) words = t.split(/\s{2,}/)
  else words = [t]
  const out = words.map((w) => w.split(/[\s,.;:-]+/).filter(Boolean).map(Number))
  return out.every((w) => w.length) ? out : null
}

/** Letters cut into equal groups ("VGZTS GILMV SGGZG VVN"), run together again; null when it isn't that. */
export function ungrouped(text: string): string | null {
  const words = text.trim().split(/\s+/)
  const n = words[0].length
  if (words.length < 3 || n < 3 || n > 8 || !words.every((w, i) => /^\p{L}+$/u.test(w) && (w.length === n || (i === words.length - 1 && w.length < n)))) return null
  return words.join('')
}
