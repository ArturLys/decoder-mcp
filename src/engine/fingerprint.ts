// What the input itself looks like, measured in code so the calling model never has to count:
// character classes, which encodings its alphabet fits, index of coincidence per key period
// (also with the key restarting at every line or word), repeated sequences, case patterns.
import { ALPHABETS, chiPerLetter, detectAlphabet, letterCounts, type Alphabet } from './alphabets'

export interface PeriodIoC {
  period: number
  ioc: number
  /** letters per column: under ~10 the IoC is mostly noise */
  perColumn: number
  /** how far the matching letter pairs sit above chance, in standard deviations */
  z: number
}

export interface Fingerprint {
  length: number
  lines: number
  words: number
  counts: { letters: number; upper: number; lower: number; digits: number; spaces: number; other: number }
  /** distinct characters, ignoring whitespace */
  distinct: number
  /** the distinct characters themselves when there are only a few (a two-symbol code, say) */
  symbols?: string
  /** whole-input alphabets it fits: hex, base64, binary… */
  fitsAlphabet: string[]
  alphabet: Alphabet['id'] | null
  /** IoC of the letters: English ≈ 0.066, Russian ≈ 0.055, random Latin ≈ 0.038 */
  ioc: number | null
  iocNatural: number
  iocRandom: number
  /** chi-squared per letter against the language's letter frequencies (natural text ≈ 0.1–0.4) */
  chi: number | null
  /** best key periods by mean column IoC, three ways of slicing the text */
  periods?: { continuous: PeriodIoC[]; restartPerLine?: PeriodIoC[]; restartPerWord?: PeriodIoC[] }
  /** repeated letter runs (Kasiski) and the periods their distances share */
  kasiski?: { repeats: { seq: string; at: number[] }[]; likelyPeriods: { period: number; votes: number }[] }
  repeatedWords: { word: string; times: number }[]
  /** first word of each line, when several lines share it */
  repeatedLineStarts: { word: string; times: number }[]
  /** case inside words: one bit per letter or one per word, ready to read as binary / Morse / Bacon */
  casePattern?: { kind: 'per-letter' | 'per-word'; bits: string }
  notes: string[]
}

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d

function iocOf(counts: number[], n: number): number {
  if (n < 2) return 0
  let s = 0
  for (const c of counts) s += c * (c - 1)
  return s / (n * (n - 1))
}

function lettersOf(text: string, a: Alphabet): number[] {
  const out: number[] = []
  for (const ch of text.toLowerCase()) {
    const i = a.letters.indexOf(ch)
    if (i >= 0) out.push(i)
  }
  return out
}

/** Mean IoC of the columns when the key restarts at the start of every segment, and how far the
 *  matching pairs sit above what random letters give (z, roughly Poisson). */
function periodIoC(segments: number[][], period: number, size: number): { ioc: number; z: number } | null {
  const cols = Array.from({ length: period }, () => new Array(size).fill(0))
  const ns = new Array(period).fill(0)
  for (const seg of segments)
    seg.forEach((x, i) => {
      cols[i % period][x]++
      ns[i % period]++
    })
  let sum = 0
  let k = 0
  let matches = 0
  let pairs = 0
  for (let j = 0; j < period; j++) {
    if (ns[j] < 2) continue
    sum += iocOf(cols[j], ns[j])
    k++
    for (const c of cols[j]) matches += (c * (c - 1)) / 2
    pairs += (ns[j] * (ns[j] - 1)) / 2
  }
  // too few letters per column says nothing
  const total = ns.reduce((a, b) => a + b, 0)
  if (!k || total / period < 4) return null
  const expected = pairs / size
  return { ioc: sum / k, z: (matches - expected) / Math.sqrt(Math.max(expected, 1)) }
}

function bestPeriods(segments: number[][], size: number, maxPeriod: number): PeriodIoC[] {
  const out: PeriodIoC[] = []
  for (let p = 1; p <= maxPeriod; p++) {
    const v = periodIoC(segments, p, size)
    if (v !== null) out.push({ period: p, ioc: round(v.ioc), z: round(v.z, 1), perColumn: Math.floor(segments.reduce((n, s) => n + s.length, 0) / p) })
  }
  // a multiple of the real period has as good an IoC but half the pairs behind it: rank by z
  return out.sort((a, b) => b.z - a.z || a.period - b.period).slice(0, 4)
}

const ALPHABET_TESTS: [string, RegExp][] = [
  ['binary', /^[01\s]+$/],
  ['octal digits', /^[0-7\s]+$/],
  ['decimal digits', /^[\d\s,.;-]+$/],
  ['hex', /^(0x|\\x)?([0-9a-f]{2}[\s:,]*)+$/i],
  ['base32', /^[A-Z2-7]+=*$/],
  ['base64', /^[A-Za-z0-9+/]+={0,2}$/],
  ['base64url', /^[A-Za-z0-9_-]+$/],
  ['base58', /^[1-9A-HJ-NP-Za-km-z]+$/],
  ['morse', /^[.\-\s/|]+$/],
]

export function fingerprint(input: string): Fingerprint {
  const chars = [...input]
  const counts = { letters: 0, upper: 0, lower: 0, digits: 0, spaces: 0, other: 0 }
  const distinctSet = new Set<string>()
  for (const c of chars) {
    if (/\s/.test(c)) {
      counts.spaces++
      continue
    }
    distinctSet.add(c)
    if (/\p{L}/u.test(c)) {
      counts.letters++
      if (c !== c.toLowerCase()) counts.upper++
      else if (c !== c.toUpperCase()) counts.lower++
    } else if (/\d/.test(c)) counts.digits++
    else counts.other++
  }
  const lineList = input.split(/\r?\n/).filter((l) => l.trim())
  const wordList = input.match(/\p{L}+/gu) || []
  const notes: string[] = []
  const compact = input.trim().replace(/\s+/g, '')

  const fitsAlphabet = compact.length
    ? ALPHABET_TESTS.filter(([name, re]) => re.test(name === 'hex' || name === 'morse' || name.includes('digits') || name === 'binary' ? input.trim() : compact)).map(([n]) => n)
    : []
  if (fitsAlphabet.includes('base64') && compact.length % 4 !== 0 && !compact.endsWith('=')) {
    notes.push(`base64 alphabet but length ${compact.length} is not a multiple of 4 (could be unpadded, or not Base64 at all)`)
  }

  const fp: Fingerprint = {
    length: chars.length,
    lines: lineList.length,
    words: wordList.length,
    counts,
    distinct: distinctSet.size,
    fitsAlphabet,
    alphabet: null,
    ioc: null,
    iocNatural: 0.066,
    iocRandom: 1 / 26,
    chi: null,
    repeatedWords: [],
    repeatedLineStarts: [],
    notes,
  }
  if (distinctSet.size <= 4 && distinctSet.size > 0) {
    fp.symbols = [...distinctSet].join('')
    if (distinctSet.size <= 3) notes.push(`only ${distinctSet.size} distinct symbols: a two/three-symbol code (binary, Morse, Bacon, tap code)`)
  }

  const numbers = (input.match(/\d+/g) || []).map(Number)
  if (numbers.length >= 4 && counts.letters === 0 && numbers.every((x) => x >= 1 && x <= 26))
    notes.push('every number is 1–26: letters by position (A1Z26), maybe with a shift or reversed (Z=1)')

  const a = detectAlphabet(input) ?? ALPHABETS[0]
  const { counts: lc, n } = letterCounts(input, a)
  if (n >= 2) {
    fp.alphabet = a.id
    const size = a.letters.length
    const natural = a.freq.reduce((s, p) => s + p * p, 0)
    fp.iocNatural = round(natural)
    fp.iocRandom = round(1 / size)
    fp.ioc = round(iocOf(lc, n))
    fp.chi = round(chiPerLetter(lc, n, a))

    if (n >= 20) {
      const mid = (natural + 1 / size) / 2
      if (fp.ioc > natural - 0.008) notes.push('IoC is natural: plain text, a transposition, or a one-alphabet substitution (Caesar, Atbash, keyword)')
      else if (fp.ioc < mid) notes.push('IoC is flat: a key with several alphabets (Vigenère family), or not letters-as-text at all')
      else notes.push('IoC sits between natural and flat: a short polyalphabetic key, or a short/odd text')
      if (fp.ioc > natural - 0.008 && fp.chi > 1) notes.push('natural IoC but letter frequencies far off the language: letters were substituted, not shifted in order')
    }
    if (n >= 30 && fp.chi < 0.5)
      notes.push(`letter frequencies match ${a.id} (chi² ${fp.chi}): if it still doesn't read, the letters were only moved (transposition: rail fence, columnar, scytale, anagram)`)

    const all = lettersOf(input, a)
    const maxP = Math.min(20, Math.floor(all.length / 4))
    if (maxP >= 2) {
      fp.periods = { continuous: bestPeriods([all], size, maxP) }
      if (lineList.length >= 3) fp.periods.restartPerLine = bestPeriods(lineList.map((l) => lettersOf(l, a)), size, maxP)
      if (wordList.length >= 6) fp.periods.restartPerWord = bestPeriods(wordList.map((w) => lettersOf(w, a)), size, maxP)
      const flat = fp.ioc < (natural + 1 / size) / 2
      const plain = fp.periods.continuous[0]
      const plainFired = plain && plain.period > 1 && plain.z >= 3.5 && plain.ioc > natural - 0.006
      for (const [how, list] of Object.entries(fp.periods) as [string, PeriodIoC[] | undefined][]) {
        const top = list?.[0]
        // a restarting key only matters when it beats the plain running key
        if (how !== 'continuous' && plainFired && top && top.ioc <= plain.ioc + 0.005) continue
        // with 20 periods tried, chance alone gives one near z 2.5: only trust a clear excess
        if (flat && top && top.period > 1 && top.z >= 3.5 && top.ioc > natural - 0.006) {
          const where = how === 'continuous' ? '' : how === 'restartPerLine' ? ', with the key restarting at every line' : ', with the key restarting at every word'
          notes.push(`columns become natural at period ${top.period}${where} (IoC ${top.ioc}): likely a key of length ${top.period}`)
        }
      }
    }

    // Kasiski: repeated runs of 3+ letters and the common factors of their distances
    if (all.length >= 30) {
      const s = all.map((i) => a.letters[i]).join('')
      const seen = new Map<string, number[]>()
      for (let i = 0; i + 3 <= s.length; i++) {
        const k = s.slice(i, i + 3)
        const at = seen.get(k)
        if (at) at.push(i)
        else seen.set(k, [i])
      }
      const repeats = [...seen.entries()]
        .filter(([, at]) => at.length >= 2)
        .sort((x, y) => y[1].length - x[1].length)
      const votes = new Map<number, number>()
      for (const [, at] of repeats)
        for (let i = 1; i < at.length; i++) {
          const d = at[i] - at[i - 1]
          for (let p = 2; p <= 20; p++) if (d % p === 0) votes.set(p, (votes.get(p) || 0) + 1)
        }
      if (repeats.length) {
        fp.kasiski = {
          repeats: repeats.slice(0, 8).map(([seq, at]) => ({ seq, at: at.slice(0, 6) })),
          // small factors divide everything: weight by the period so 2 and 3 don't always win
          likelyPeriods: [...votes.entries()]
            .map(([period, v]) => ({ period, votes: v }))
            .sort((x, y) => y.votes * Math.sqrt(y.period) - x.votes * Math.sqrt(x.period))
            .slice(0, 4),
        }
      }
    }
  }

  const tally = (xs: string[]) => {
    const m = new Map<string, number>()
    for (const x of xs) m.set(x, (m.get(x) || 0) + 1)
    return [...m.entries()]
      .filter(([, t]) => t >= 2)
      .sort((x, y) => y[1] - x[1] || y[0].length - x[0].length)
      .map(([word, times]) => ({ word, times }))
  }
  fp.repeatedWords = tally(wordList.filter((w) => w.length >= 3).map((w) => w.toLowerCase())).slice(0, 10)
  if (lineList.length >= 3) {
    fp.repeatedLineStarts = tally(lineList.map((l) => (l.match(/\p{L}+/u) || [''])[0].toLowerCase()).filter(Boolean)).slice(0, 6)
  }

  // mixed case inside words is rare in real writing: it often carries bits
  const cased = wordList.filter((w) => w.toLowerCase() !== w.toUpperCase())
  // Base64 and friends are mixed case by nature
  const encodedBlob = !/\s/.test(input.trim()) && fitsAlphabet.some((f) => f.startsWith('base'))
  if (cased.length >= 3 && !encodedBlob) {
    const mixedInside = cased.filter((w) => w.length > 1 && w !== w.toLowerCase() && w !== w.toUpperCase() && w.slice(1) !== w.slice(1).toLowerCase())
    if (mixedInside.length >= Math.max(2, cased.length / 4)) {
      const bits = cased.map((w) => [...w].map((c) => (c !== c.toLowerCase() ? '1' : '0')).join('')).join(' ')
      fp.casePattern = { kind: 'per-letter', bits }
      notes.push('case changes inside words: upper/lower may carry bits (binary, Bacon, Morse)')
    } else {
      const allUp = cased.filter((w) => w.length > 1 && w === w.toUpperCase()).length
      if (allUp >= 2 && allUp <= cased.length - 2) {
        fp.casePattern = { kind: 'per-word', bits: cased.map((w) => (w === w.toUpperCase() && w.length > 1 ? '1' : '0')).join('') }
        notes.push('some whole words are upper-case: one bit per word is possible')
      }
    }
  }
  return fp
}

/** What an input that didn't decode might simply be: an identifier, not a message. Only ever a label
 *  shown after decoding fails, never a reason to skip it, because an ID can hide a code. */
export function looksLikeId(input: string): string | null {
  const s = input.trim()
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return 'a UUID'
  if (/^[0-9a-f]+$/i.test(s)) {
    const hash: Record<number, string> = { 32: 'an MD5 hash (or a 128-bit id)', 40: 'a SHA-1 hash (or a git commit id)', 64: 'a SHA-256 hash' }
    if (hash[s.length]) return `${hash[s.length]}: hashes can't be decoded, only looked up`
  }
  // YouTube video ids: 11 of [A-Za-z0-9_-]; the last one only carries 4 bits, so it's one of 16
  if (/^[A-Za-z0-9_-]{10}[AEIMQUYcgkosw048]$/.test(s) && (/\d|[-_]/.test(s) || (/[a-z]/.test(s) && /[A-Z]/.test(s.slice(1)))))
    return 'a YouTube video id (youtube.com/watch?v=' + s + ')'
  // gift cards, product keys, licence codes: three or more equal groups of letters and digits
  const groups = s.split(/[-\s]/)
  if (groups.length >= 3 && groups.every((g) => g.length === groups[0].length && /^[A-Z0-9]{4,6}$/i.test(g)) && /\d/.test(s) && /[A-Z]/i.test(s))
    return 'a dash-grouped code (gift card, product key, voucher)'
  return null
}
