// Which step can add anything after which. Without this the search walks chains no person would think of
// (Caesar → Atbash → Caesar → affine), all of them one and the same swap of the alphabet, and hands texts that
// were already bent to look readable to solvers that bend them again.
//
//   A swap after a swap is a swap: Caesar, Atbash, ROT47 and their piles are solved in one go (stack.ts), a
//   substitution covers the rest. Never two in a row.
//   Reversing (the text, or each word) commutes with swapping, so the reversed text is swapped, never the swapped
//   text reversed: the same results, and only that way round can the shift be picked by how it reads.
//   A key that was picked because the result reads best has had its say. If the result doesn't read, the pick
//   meant nothing, and no second fitted cipher on top of it will save it.
import type { Step } from './search'

/** character for character */
const SWAP = new Set(['caesar', 'atbash', 'rot47', 'ascii', 'stack', 'affine', 'keyword', 'substitution', 'shapes', 'symbols', 'alBhed', 'keyboard', 'vowelShift'])
/** a key that changes along the text */
const RUNNING = new Set(['vigenere', 'gronsfeld', 'beaufort', 'autokey', 'restartKey', 'progressive', 'quagmire', 'hill', 'playfair'])
/** letters stay, places change; the fitted ones only */
const MOVE = new Set(['railFence', 'columnar', 'skip', 'route'])
/** swaps with nothing to pick: their output is as unread as their input, so anything may follow */
const FIXED = new Set(['atbash', 'rot47', 'alBhed'])
const WORDS = new Set(['unscramble', 'sentenceAnagram'])
const BACKWARDS = new Set(['reverse', 'reverseWords'])
/** readings, not ciphers: what comes out is the message or nothing */
const FINAL = new Set(['pigLatin', 'stuffed', 'noVowels', 'runes', 'everyChar', 'leet', 'unscramble', 'sentenceAnagram', 'everyNth', 'acrostic', 't9', 'multitap'])

const isCleanup = (id: string) => id === 'label' || id === 'strip' || id === 'trim' || id === 'cut'

/** Ciphers that hide what a text says. One that already reads as language has nothing left for them to undo. */
export const undoes = (id: string) => SWAP.has(id) || RUNNING.has(id) || MOVE.has(id) || id === 'swapPairs' || id === 'everyChar'

/** Only turned round or mirrored so far: nothing was picked, the text is as good as the input. */
export const untouched = (id: string) => FIXED.has(id) || BACKWARDS.has(id)

/** Can `next` still find anything on what this chain left? `isCode` = the step decodes a strict encoding. */
export function worthTrying(chain: Step[], next: string, isEncoding: (id: string) => boolean): boolean {
  if (isEncoding(next) || isCleanup(next)) return true
  let last: Step | undefined
  for (let i = chain.length - 1; i >= 0 && !last; i--) if (!isCleanup(chain[i].id)) last = chain[i]
  if (!last) return true
  if (FINAL.has(last.id)) return !undoes(next) && !BACKWARDS.has(next)
  if (isEncoding(last.id)) return true
  // words turned round are an order of their own: moving their letters again only finds the input's words back
  if (last.id === 'reverseWords' && MOVE.has(next)) return false
  // a word's letters in any order include that word backwards
  if (WORDS.has(next) && chain.some((s) => s.id === 'reverseWords')) return false
  const swap = SWAP.has(last.id)
  const running = RUNNING.has(last.id)
  if (swap && (SWAP.has(next) || BACKWARDS.has(next))) return false
  if (swap && FIXED.has(last.id)) return true
  // a shift picked by letter frequencies: only its order is left to find
  if (swap && last.moved) return MOVE.has(next) || WORDS.has(next)
  if (swap || running || MOVE.has(last.id)) return !undoes(next) && !WORDS.has(next)
  return true
}
