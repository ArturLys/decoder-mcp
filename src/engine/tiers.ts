// How common each trick is in real puzzles (hunts, CTFs, geocaches, friends' riddles). The search spends
// its time in that order: a rare step makes a branch wait behind common ones, so a short run goes wide over
// the usual suspects and only a long one gets to the odd combinations. Time tiers (budget.ts) decide what
// is switched on at all and how big the expensive knobs are.

/** 0 = the usual suspects, 1 = seen often, 2 = rare, 3 = exotic or expensive guesswork. */
export const RARITY: Record<string, 0 | 1 | 2 | 3> = {
  // 0: what most hidden messages are
  base64: 0, hex: 0, binary: 0, decimal: 0, url: 0, morse: 0, a1z26: 0,
  caesar: 0, atbash: 0, stack: 0, ascii: 1, xor: 1, bacon: 1, reverse: 0, vigenere: 0, strip: 0, label: 0,
  // 1: common in puzzles, a little less in the wild
  base32: 1, octal: 1, html: 1, escapes: 1, qp: 1, rot47: 1, base58: 1, base85: 1, compressed: 1,
  affine: 1, keyword: 1, substitution: 1, shapes: 1, railFence: 1, columnar: 1, skip: 1, keyboard: 1,
  beaufort: 1, autokey: 1, restartKey: 1, multitap: 1, t9: 1, squares: 1, nato: 1,
  morse2: 1, caseMorse: 1, reverseWords: 1, unscramble: 1, everyNth: 1, acrostic: 1, symbols: 1, sentenceAnagram: 1, leet: 1, upsideDown: 1, zeroWidth: 1, braille: 1, roman: 1,
  fancy: 0, spaced: 0, gronsfeld: 1, pigLatin: 1, stuffed: 1, noVowels: 1, countingWords: 1, swapPairs: 1, route: 1, everyChar: 1, runes: 1, twoWords: 1, smallBases: 1,
  // 2: rare
  oddNumbers: 2, dna: 2, vowelShift: 2,
  base62: 2, base36: 2, base91: 2, base45: 2, base100: 2, uu: 2, punycode: 2, brainfuck: 2,
  // trimming the ends is the looser cut (any amount off either end), so it waits behind the exact one
  trim: 2,
  rot8000: 2, zalgo: 2, unary: 2, alBhed: 2, progressive: 2, hill: 2, quagmire: 2, homophonic: 2, keysPos: 2, keypos: 2, dtmf: 2,
  // 3: guesswork that pays only with time to spare
  playfair: 3,
  // cutting is cheap and exact on codes (only cuts that leave a clean code count) and gated on text
  cut: 1,
}

/** What a step of each rarity costs a branch's place in the queue (not its score). */
export const RARITY_WAIT = [0, 0.05, 0.12, 0.2]
/** Solvers that take a good part of a second go behind the ones that take a few milliseconds. The word shapes go
 *  behind Vigenère and keywords (a tenth of their time), before the rarer running keys: with spaces kept, one
 *  letter for another is the commonest puzzle there is. */
export const SLOW_WAIT: Record<string, number> = { shapes: 0.02, beaufort: 0.01, gronsfeld: 0.015, restartKey: 0.03, autokey: 0.03, substitution: 0.12, quagmire: 0.1, playfair: 0.15, homophonic: 0.05, sentenceAnagram: 0.05 }
/** What it costs the final score: barely anything, it only breaks near-ties toward the common reading. */
export const RARITY_PRICE = [0, 0.004, 0.01, 0.02]

export const rarityOf = (id: string) => RARITY[id] ?? 1

/** Time tiers: 0 = a glance (≤ 2 s), 1 = a few seconds, 2 = ten seconds and up, 3 = half a minute and up. */
export const tierFor = (seconds: number): 0 | 1 | 2 | 3 => (seconds < 2 ? 0 : seconds < 8 ? 1 : seconds < 25 ? 2 : 3)
