// What kind of cipher is this? The checks a codebreaker does by eye and by counting before trying a single key:
// how flat the letters are, whether a key repeats, whether pairs ever double, which letters never show up, what the
// numbers range over. Every guess comes with its reason. The search tries the solvers they point at first.
import { alphabetById, chiPerLetter, letterCounts } from './alphabets'
import type { Fingerprint } from './fingerprint'
import { ioc, latinIdx } from './text'

export interface Guess {
  /** what it probably is */
  name: string
  /** the evidence, in numbers */
  why: string
  /** 0..1, how strongly the evidence points there */
  weight: number
  /** the engine's solvers for it, best first; none = a person has to do it (the bench has tools) */
  solvers: string[]
  /** what to try by hand */
  next?: string
}

export interface Clues {
  guesses: Guess[]
  /** letters of the alphabet that never appear, when that says something */
  missing?: string
  /** grids the length fits: rows × columns */
  grids?: string
  /** letter shares, most used first */
  top?: { symbol: string; times: number }[]
  /** neighbours that come back, against how many chance alone would give */
  pairs?: { repeats: number; chance: number }
}

const AZ = 'abcdefghijklmnopqrstuvwxyz'
const r3 = (x: number) => Math.round(x * 1000) / 1000
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

function divisors(n: number): string {
  const out: string[] = []
  for (let a = 2; a * a <= n && out.length < 6; a++) if (n % a === 0) out.push(`${a}×${n / a}`)
  return out.join(', ')
}

/** Repeated neighbours, and how many a shuffled text with the same symbols would have. */
export function pairRepeats(ids: ArrayLike<number>): { repeats: number; chance: number } {
  const n = ids.length
  const seen = new Map<number, number>()
  const uses = new Map<number, number>()
  for (let i = 0; i < n; i++) uses.set(ids[i], (uses.get(ids[i]) ?? 0) + 1)
  for (let i = 0; i + 1 < n; i++) {
    const k = ids[i] * 4096 + ids[i + 1]
    seen.set(k, (seen.get(k) ?? 0) + 1)
  }
  let repeats = 0
  for (const v of seen.values()) repeats += v - 1
  let chance = 0
  const u = [...uses.values()]
  for (const a of u)
    for (const b of u) {
      const m = (a * b) / n
      chance += m - 1 + Math.exp(-m)
    }
  return { repeats, chance: Math.round(chance) }
}

function bytesOf(text: string, how: 'hex' | 'base64'): number[] | null {
  try {
    const t = text.replace(/\s|0x|\\x/g, '')
    if (how === 'hex') return (t.match(/../g) ?? []).map((x) => parseInt(x, 16))
    return [...atob(t.replace(/-/g, '+').replace(/_/g, '/'))].map((c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

/** Encodings and byte blobs. */
function blobs(text: string, fp: Fingerprint, out: Guess[]) {
  for (const how of ['hex', 'base64'] as const) {
    if (!fp.fitsAlphabet.includes(how) || fp.length < 8) continue
    const b = bytesOf(text, how)
    if (!b || b.length < 4) continue
    const printable = b.filter((x) => (x >= 32 && x < 127) || x === 10 || x === 13 || x === 9).length / b.length
    const name = how === 'hex' ? 'Hex' : 'Base64'
    if (printable > 0.95) out.push({ name: `${name} of readable text`, why: `${plural(b.length, 'byte')} come out, all printable`, weight: 0.95, solvers: [how] })
    else if (b[0] === 0x1f && b[1] === 0x8b) out.push({ name: `gzip in ${name}`, why: 'starts with the gzip mark 1f 8b', weight: 0.95, solvers: [how, 'compressed'] })
    else if (/^Salted__/.test(String.fromCharCode(...b.slice(0, 8)))) out.push({ name: 'OpenSSL encryption', why: 'starts with "Salted__"', weight: 0.99, solvers: [], next: 'needs the password: openssl enc -d -aes-256-cbc' })
    else if (how === 'hex' && [16, 20, 32, 64].includes(b.length) && !/\s/.test(text.trim())) out.push({ name: 'a hash or a raw key', why: `${b.length} bytes, not text`, weight: 0.7, solvers: [], next: 'hashes are looked up, not decoded' })
    else if (b.length >= 16 && b.length % 16 === 0 && printable < 0.6) out.push({ name: 'modern encryption (AES and the like)', why: `${b.length} bytes, a multiple of 16, no text in them`, weight: 0.6, solvers: ['xor'], next: 'find the key; a one-byte or short XOR key is tried' })
    else if (how === 'hex' && b.length >= 8) out.push({ name: 'XOR, or bytes of something else', why: `${plural(b.length, 'byte')}, ${Math.round(printable * 100)}% printable`, weight: 0.4, solvers: ['xor', how], next: 'crib: a word you expect gives the key back' })
  }
}

/** Lists and runs of digits. */
function digits(text: string, fp: Fingerprint, out: Guess[]) {
  const list = (text.match(/\d+/g) ?? []).map(String)
  const nums = list.map(Number)
  const run = list.join('')
  if (fp.counts.letters || run.length < 6) return
  const min = Math.min(...nums)
  const max = Math.max(...nums)
  if (nums.length >= 4 && fp.fitsAlphabet.includes('binary')) {
    out.push({ name: 'Binary', why: 'only 0 and 1', weight: 0.9, solvers: ['binary', 'bacon'] })
    return
  }
  if (nums.length >= 4 && max <= 26 && min >= 1) out.push({ name: 'Letters by number (A=1)', why: `${nums.length} numbers from ${min} to ${max}`, weight: 0.85, solvers: ['a1z26'] })
  else if (nums.length >= 4 && min >= 32 && max <= 126) out.push({ name: 'Character codes (ASCII)', why: `numbers from ${min} to ${max}, the printable range`, weight: 0.85, solvers: ['decimal'] })
  else if (nums.length >= 6 && list.some((x) => x.length !== list[0].length) && max > 26 && max < 5000)
    out.push({ name: 'Book cipher, or a list of indexes', why: `${nums.length} numbers from ${min} to ${max}, ${new Set(nums).size} different`, weight: 0.6, solvers: ['oddNumbers'], next: 'step: book <text>, takes the first letter of word N' })
  // pairs whose first digits and second digits come from different sets: a grid read by row and column
  if (run.length >= 12 && run.length % 2 === 0) {
    const a = new Set<string>()
    const b = new Set<string>()
    for (let i = 0; i < run.length; i += 2) a.add(run[i]), b.add(run[i + 1])
    const both = [...a].filter((x) => b.has(x)).length
    const cells = a.size * b.size
    if (a.size <= 6 && b.size <= 6 && (both === 0 || (a.size <= 5 && b.size <= 5)))
      out.push({ name: `Grid coordinates (Polybius ${a.size}×${b.size})`, why: `first digits only ${[...a].sort().join('')}, second only ${[...b].sort().join('')}: ${cells} cells`, weight: both === 0 && run.length > 30 ? 0.9 : 0.7, solvers: ['squares'], next: 'step: pairs, then solve it as a substitution' })
  }
}

/** Letters: the classical ciphers. */
function letters(text: string, fp: Fingerprint, out: Guess[], clues: Clues) {
  const c = latinIdx(text)
  const n = c.length
  const nonSpace = text.replace(/\s/g, '').length
  if (n < 12 || n / nonSpace < 0.7) return
  const counts = new Array<number>(26).fill(0)
  for (const x of c) counts[x]++
  const kinds = counts.filter(Boolean).length
  const absent = [...AZ].filter((_, i) => !counts[i]).join('')
  if (n >= 60 && absent) clues.missing = absent
  // a code written in a handful of letters
  if (kinds <= 8 && n >= 16) {
    const set = [...AZ].filter((_, i) => counts[i]).join('').toUpperCase()
    if (kinds === 2) out.push({ name: 'A two-letter code', why: `only ${set}: Bacon in fives, binary in eights, or Morse`, weight: 0.9, solvers: ['bacon', 'binary', 'morse2'] })
    else if (kinds <= 4) out.push({ name: 'A code of a few letters', why: `only ${set}`, weight: 0.8, solvers: ['dna', 'smallBases', 'morse2'] })
    else out.push({ name: kinds === 6 || kinds === 5 ? 'ADFGX / ADFGVX, or grid coordinates' : 'Coordinates written as letters', why: `${n} letters, only ${set}`, weight: 0.85, solvers: ['squares'], next: 'step: adfgvx <square> <key>, or pairs then solve it' })
    return
  }
  const i = ioc(c)
  const en = alphabetById('en')
  const lc = letterCounts(text, en)
  const chi = chiPerLetter(lc.counts, lc.n, en)
  const spaced = fp.words >= 4 && n / fp.words < 9
  const grids = divisors(n)
  if (n >= 30 && grids) clues.grids = grids
  const natural = i > 0.058 || (n < 60 && i > 0.054)
  const period = fp.periods?.continuous.find((p) => p.period > 1 && p.z >= 3.5)
  // the same counts under some shift: a Caesar, whatever the coincidence says of a short text
  let shift = 0
  let least = Infinity
  for (let k = 0; k < 26; k++) {
    const x = chiPerLetter(counts.map((_, j) => counts[(j + k) % 26]), n, en)
    if (x < least) (least = x), (shift = k)
  }
  // (a short text strays further from the language's shares: about 25 / letters of chi² by luck alone)
  const near = 0.25 + 40 / n
  const caesar = shift > 0 && least < near && chi > 1.8 * least
  if (natural || caesar || (shift === 0 && chi < near && i > 0.05)) {
    if (!caesar && (chi < near || (shift === 0 && chi < 0.8))) {
      out.push({ name: 'Transposition: the right letters in the wrong places', why: `letters used as in English (chi² ${r3(chi)}, IoC ${r3(i)})`, weight: 0.85, solvers: ['columnar', 'railFence', 'route', 'skip', 'unscramble'], next: `steps: grid, rail, columnar, skip${grids ? `; the length fits ${grids}` : ''}` })
      return
    }
    if (caesar) out.push({ name: `Caesar shift ${shift}`, why: `shifted back by ${shift}, the letters are used as in English`, weight: 0.9, solvers: ['stack', 'caesar'] })
    else out.push({ name: 'One letter for another (substitution)', why: `IoC ${r3(i)} is a language's, but the wrong letters are common`, weight: 0.8, solvers: spaced ? ['shapes', 'keyword', 'substitution'] : ['substitution', 'keyword', 'affine'], next: 'step: sub ABC=xyz, fills in what you guess' })
    return
  }
  if (n < 24) return void out.push({ name: 'Too short to tell by counting', why: `${n} letters`, weight: 0.3, solvers: ['vigenere', 'stack', 'beaufort'], next: 'crib: drag a word you expect' })
  // pairs: Playfair never doubles inside a pair and has no J
  let doubles = 0
  for (let k = 0; k + 1 < n; k += 2) if (c[k] === c[k + 1]) doubles++
  const expected = (n / 2) * i
  if (n % 2 === 0 && doubles === 0 && expected > 1.5 && !counts[9])
    out.push({ name: 'Playfair', why: `${n / 2} pairs and none doubled (chance alone gives ${expected.toFixed(1)}), no J`, weight: Math.min(0.95, 1 - Math.exp(-expected)), solvers: ['playfair'], next: 'step: playfair <key>' })
  // (pair ciphers show a weak period of two on their own)
  const paired = out.some((g) => g.name === 'Playfair' && g.weight > 0.8)
  // twenty-five letters: Vigenère would have used a J by now
  if (!paired && !counts[9] && n >= 100) out.push({ name: 'Bifid, two-square or four-square', why: `flat letters (IoC ${r3(i)}) and not one J in ${n}: a 5×5 square`, weight: Math.min(0.75, 0.45 + n / 500), solvers: [], next: 'step: bifid <key> ?' })
  // the key may start again at every line or word: then those columns stand out more than the running ones
  for (const [where, list] of [['line', fp.periods?.restartPerLine], ['word', fp.periods?.restartPerWord]] as const) {
    const again = list?.find((p) => p.period > 1 && p.z >= 3.5)
    if (!paired && again && again.z > (period?.z ?? 0) + 1)
      out.push({ name: `A key of ${again.period} that starts again at every ${where}`, why: `counted from the start of each ${where}, every ${again.period}${again.period === 2 ? 'nd' : again.period === 3 ? 'rd' : 'th'} letter looks like a language (${again.z}σ above chance, ${period ? `${period.z}σ` : 'nothing'} if it ran on)`, weight: Math.min(again.perColumn < 10 ? 0.6 : 0.95, 0.4 + again.z / 12), solvers: ['restartKey', 'vigenere'] })
  }
  if (period && !(paired && period.period % 2 === 0)) {
    // (under ten letters a column a peak is easily luck, and often a half or a multiple of the real length)
    const w = Math.min(period.perColumn < 10 ? 0.5 : period.perColumn < 15 ? 0.7 : 0.95, 0.35 + period.z / 12)
    out.push({ name: period.perColumn < 10 ? `A repeating key, maybe ${period.period} long (Vigenère family)` : `Repeating key of ${period.period}${period.perColumn < 15 ? ' or a multiple of it' : ''} (Vigenère family)`, why: `every ${period.period}${period.period === 2 ? 'nd' : period.period === 3 ? 'rd' : 'th'} letter taken alone looks like a language again (IoC ${period.ioc}, ${period.z}σ above chance)`, weight: w, solvers: ['vigenere', 'beaufort', 'restartKey', 'quagmire'], next: 'step: vigenere / beaufort <key>, or crib: drag a word' })
  } else if (paired) {
    /* nothing more to say */
  } else if (i < 0.05) {
    out.push({ name: 'A long or running key, autokey, or a machine', why: `flat letters (IoC ${r3(i)}) and no key length stands out`, weight: out.length ? 0.35 : 0.5, solvers: ['autokey', 'vigenere', 'beaufort', 'quagmire', 'hill'], next: 'crib: drag a word you expect' })
  } else out.push({ name: 'A short key, or a short text', why: `IoC ${r3(i)}, between a language (0.066) and noise (0.038)`, weight: 0.4, solvers: ['vigenere', 'beaufort', 'keyword'] })
}

/** Symbols that are neither letters nor digits, or more kinds than an alphabet has. */
function symbols(text: string, fp: Fingerprint, out: Guess[], clues: Clues) {
  const chars = [...text.replace(/\s/g, '')]
  const strange = chars.filter((x) => !/[A-Za-z0-9]/.test(x)).length / Math.max(1, chars.length)
  if (chars.length < 20 || strange < 0.12 || fp.fitsAlphabet.length) return
  const at = new Map<string, number>()
  const ids = chars.map((x) => at.get(x) ?? (at.set(x, at.size), at.size - 1))
  if (at.size <= 3) return void out.push({ name: 'A two- or three-symbol code', why: `only ${[...at.keys()].join(' ')}`, weight: 0.85, solvers: ['morse', 'morse2', 'binary', 'bacon'] })
  const p = pairRepeats(ids)
  if (chars.length >= 60) clues.pairs = p
  const spaced = fp.lines * 3 < (text.trim().match(/\s+/g)?.length ?? 0)
  if (at.size <= 30 && spaced) out.push({ name: 'A symbol for every letter', why: `${at.size} symbols, words kept apart`, weight: 0.8, solvers: ['shapes', 'symbols'] })
  else if (at.size > 26 && chars.length / at.size >= 3.5)
    out.push({
      name: 'Several symbols per letter (homophonic, like the Zodiac)',
      why: `${at.size} symbols in ${chars.length}, none stands out; ${p.repeats} pairs repeat, chance gives ${p.chance}`,
      weight: 0.8,
      solvers: ['homophonic'],
      next: p.repeats < 1.6 * p.chance ? 'few repeated pairs: the order may be scrambled too. step: walk <rows> <down> <right>, and watch the repeats rise' : undefined,
    })
  else if (at.size <= 30) out.push({ name: 'A symbol for every letter, words run together', why: `${at.size} symbols`, weight: 0.6, solvers: ['symbols', 'shapes'] })
}

export function identify(text: string, fp: Fingerprint): Clues {
  const clues: Clues = { guesses: [] }
  const out = clues.guesses
  blobs(text, fp, out)
  digits(text, fp, out)
  if (!out.some((g) => g.weight >= 0.9)) {
    symbols(text, fp, out, clues)
    if (!/\s/.test(text.trim()) && fp.fitsAlphabet.includes('base64') && fp.counts.digits && fp.counts.upper && fp.counts.lower) {
      /* a code in mixed case and digits: letter counting says nothing about it */
    } else letters(text, fp, out, clues)
  }
  const uses = new Map<string, number>()
  for (const ch of text.toUpperCase().replace(/\s/g, '')) uses.set(ch, (uses.get(ch) ?? 0) + 1)
  clues.top = [...uses].map(([symbol, times]) => ({ symbol, times })).sort((a, b) => b.times - a.times).slice(0, 26)
  out.sort((a, b) => b.weight - a.weight)
  return clues
}
