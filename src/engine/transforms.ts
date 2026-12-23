// Every way we know to peel one layer off a string.
import { ALPHABETS, type Alphabet, chiPerLetter, detectAlphabet, letterCounts } from './alphabets'
import { quadTable } from './score'
import { dictOut, dictReadings, keyClimber, runnersUp, type DictReading } from './keyscan'
import { MONO } from './mono'
import { POLY } from './poly'
import { QUAGMIRE } from './quagmire'
import { ENC2 } from './enc2'
export { warmRot8000 } from './enc2'
export { warmPlayful } from './playful'
import { GRID } from './grid'
import { HOMOPHONIC } from './homophonic'
import { TRANS } from './trans'
import { TELECOM } from './telecom'
import { NOISE } from './noise'
import { WORDS } from './words'
import { HIDDEN } from './hidden'
import { SHAPES } from './shapes'
import { STACK } from './stack'
import { SECRETS } from './secrets'
import { ANAGRAM } from './anagram'
import { PLAYFUL } from './playful'

export interface Out {
  text: string
  detail?: string
  /** looks like it unwraps into something (e.g. a shift that produced valid Base64) */
  promising?: boolean
  /** parameters fitted to this very text (a Caesar shift = 1, a Vigenère key = its length).
   *  Fitting always finds *something*, so each one has to be paid for. */
  freedom?: number
  /** a reading picked from several equally valid ones (T9's home/good): never reported as decoded */
  guess?: boolean
  /** a direct price on top of the step's own, e.g. for characters thrown away */
  cost?: number
  /** log10 of how many keys (or readings) this one was picked from, when `freedom` doesn't say it (evidence.ts) */
  keys?: number
  /** picked by letter frequencies, not by how it reads: the letters may still be in the wrong places */
  moved?: boolean
  /** one of the runners-up of a solver: worth a look by a person or Instinct, not worth digging on from */
  leaf?: boolean
  /** several steps found as one (stack.ts): what the chain shows instead of this transform's own name */
  steps?: { id: string; label: string; detail?: string }[]
}

export interface Ctx {
  /** local human-ness score of a candidate, 0..1 */
  score: (s: string) => number
  deep: boolean
  /** this transform's own setting (falls back to its default) */
  num: (key: string) => number
  /** how many steps came before: the heavy solvers only work near the top of a chain */
  depth?: number
  /** only cleanup and strict decodes came before: this is the input itself, tidied or unwrapped */
  clean?: boolean
  /** what is left of the round's time: a solver that can stop early fits itself into it */
  msLeft?: number
}

/** A setting a module exposes in the settings panel. */
export interface ParamDef {
  key: string
  label: string
  default: number
  min: number
  max: number
  step?: number
  hint?: string
}

export type Group = 'Encodings' | 'Ciphers' | 'Keypads & signals' | 'Cleanup'

export interface Transform {
  id: string
  label: string
  group: Group
  /** one line for the settings panel */
  about: string
  params?: ParamDef[]
  /** strict encodings either decode cleanly or not at all, so success is a strong hint */
  kind: 'encoding' | 'cipher'
  /** applying it twice in a row is pointless (it undoes itself or repeats) */
  noRepeat?: boolean
  /** slow (dictionary keys, climbing, annealing): runs after the cheap steps of the same candidate */
  heavy?: boolean
  run: (text: string, ctx: Ctx) => Out[]
}

// ---------- bytes ----------

const decoders = new Map<string, TextDecoder | null>()
function decodeAs(bytes: Uint8Array, charset: string): string | null {
  if (!decoders.has(charset)) {
    try {
      decoders.set(charset, new TextDecoder(charset, { fatal: true }))
    } catch {
      decoders.set(charset, null) // this runtime doesn't know the charset
    }
  }
  const d = decoders.get(charset)
  if (!d) return null
  let s: string
  try {
    s = d.decode(bytes)
  } catch {
    return null
  }
  if (s.length === 0) return null
  let bad = 0
  for (const c of s) {
    const n = c.codePointAt(0)!
    if ((n < 32 && c !== '\n' && c !== '\r' && c !== '\t') || n === 127 || (n >= 0x80 && n < 0xa0)) bad++
  }
  return bad / s.length > 0.05 ? null : s
}

/** Bytes → text, only if they're valid UTF-8 and not mostly control junk. */
export const bytesToText = (bytes: Uint8Array): string | null => (bytes.length ? decodeAs(bytes, 'utf-8') : null)

// what text gets saved as besides UTF-8: Windows tools write UTF-16, old Cyrillic is 1251/KOI8,
// old Western text is 1252, and East Asian files are Shift-JIS / GBK / EUC-KR
const LEGACY = ['windows-1251', 'koi8-r', 'windows-1252', 'shift_jis', 'gbk', 'euc-kr']

/** Every plausible reading of some bytes. UTF-8 wins outright when it's valid. */
export function bytesToTexts(bytes: Uint8Array | null): Out[] {
  if (!bytes || bytes.length === 0) return []
  const u = decodeAs(bytes, 'utf-8')
  if (u !== null) return [{ text: u }]
  const outs: Out[] = []
  const seen = new Set<string>()
  const add = (text: string | null, charset: string) => {
    if (text === null || seen.has(text)) return
    seen.add(text)
    outs.push({ text, detail: charset })
  }
  if (bytes.length % 2 === 0) {
    add(decodeAs(bytes, 'utf-16le'), 'UTF-16LE')
    add(decodeAs(bytes, 'utf-16be'), 'UTF-16BE')
  }
  for (const cs of LEGACY) add(decodeAs(bytes, cs), cs)
  return outs
}

const one = (s: string | null): Out[] => (s === null ? [] : [{ text: s }])

// ---------- encodings ----------

const B64 = /^[A-Za-z0-9+/\-_]+={0,2}$/
export function base64(text: string): Uint8Array | null {
  // "data:text/plain;base64,…" from browsers and HTML
  const t = text.replace(/^\s*data:[\w/+.-]*(;[\w=-]+)*;base64,/i, '').replace(/\s+/g, '')
  if (t.length < 4 || !B64.test(t) || t.length % 4 === 1) return null
  const std = t.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  let bin: string
  try {
    bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4))
  } catch {
    return null
  }
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function base32(text: string): Uint8Array | null {
  const padded = text.replace(/\s+/g, '').toUpperCase()
  const t = padded.replace(/=+$/, '')
  // short codes count only with their padding ("PAZA====" is "x2"); bare short capitals are just words
  if (!/^[A-Z2-7]+$/.test(t) || (t.length < 8 && (t.length < 2 || padded.length % 8 || padded === t))) return null
  const out: number[] = []
  let bits = 0
  let val = 0
  for (const c of t) {
    val = (val << 5) | B32.indexOf(c)
    bits += 5
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}

export function hex(text: string): Uint8Array | null {
  const t = text.replace(/0x|\\x|[\s:,-]/gi, '')
  if (t.length < 2 || t.length % 2 || !/^[0-9a-f]+$/i.test(t)) return null
  const bytes = new Uint8Array(t.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(t.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

/** 8-bit groups, or 7-bit ASCII groups (common in puzzles), spaced or not. */
function binary(text: string): Uint8Array | null {
  const trimmed = text.trim()
  if (!/^[01\s,]+$/.test(trimmed)) return null
  const groups = trimmed.split(/[\s,]+/)
  let width = 8
  if (groups.length > 1 && groups.every((g) => g.length === 7)) width = 7
  const t = groups.join('')
  if (groups.length === 1 && t.length % 8 && t.length % 7 === 0) width = 7
  if (t.length < 7 || t.length % width) return null
  const bytes = new Uint8Array(t.length / width)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(t.slice(i * width, i * width + width), 2)
  return bytes
}

function octal(text: string): Uint8Array | null {
  if (!/^[0-7]{3}([\s,]+[0-7]{3})+$/.test(text.trim())) return null
  return Uint8Array.from(text.trim().split(/[\s,]+/), (x) => parseInt(x, 8))
}

/** "72 101 108" as bytes (all ≤255) or Unicode code points. */
function decimal(text: string): Out[] {
  if (!/^\d{1,7}([\s,;]+\d{1,7})+$/.test(text.trim())) return []
  const nums = text.trim().split(/[\s,;]+/).map(Number)
  if (nums.every((n) => n <= 255)) return bytesToTexts(Uint8Array.from(nums))
  if (nums.some((n) => n > 0x10ffff)) return []
  return [{ text: String.fromCodePoint(...nums) }]
}

/** Quoted-printable, as in e-mails: "=D0=9F=D1=80" and "=" at line ends. */
function quotedPrintable(text: string): Uint8Array | null {
  if ((text.match(/=[0-9A-F]{2}/g) || []).length < 2) return null
  const t = text.replace(/=\r?\n/g, '')
  const out: number[] = []
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(t.slice(i + 1, i + 3))) {
      out.push(parseInt(t.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      const c = t.charCodeAt(i)
      if (c > 255) return null
      out.push(c)
    }
  }
  return new Uint8Array(out)
}

function url(text: string): string | null {
  if (!/%[0-9a-f]{2}/i.test(text)) return null
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '))
  } catch {
    return null
  }
}

/** \uXXXX, \u{…}, U+XXXX code points, and \ooo octal byte escapes. (\xXX bytes are hex's job.) */
function escapes(text: string): Out[] {
  try {
    if (/\\u[0-9a-f]{4}|\\u\{[0-9a-f]+\}|U\+[0-9a-f]{4,6}/i.test(text)) {
      return one(
        text
          .replace(/\\u\{([0-9a-f]+)\}/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
          .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
          .replace(/U\+([0-9a-f]{4,6})\s?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))),
      )
    }
    // C/Python octal escapes are bytes, so they can be UTF-8 or any legacy charset
    if (/^(\\[0-7]{3}|[^\\])+$/.test(text) && /\\[0-7]{3}/.test(text)) {
      const out: number[] = []
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '\\') {
          out.push(parseInt(text.slice(i + 1, i + 4), 8) & 255)
          i += 3
        } else out.push(text.charCodeAt(i) & 255)
      }
      return bytesToTexts(new Uint8Array(out))
    }
  } catch {
    // a code point out of range
  }
  return []
}

function htmlEntities(text: string): string | null {
  if (!/&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(text)) return null
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return n <= 0x10ffff ? String.fromCodePoint(n) : m
    }
    return named[e.toLowerCase()] ?? m
  })
}

const MORSE: Record<string, string> = {
  '.-': 'a', '-...': 'b', '-.-.': 'c', '-..': 'd', '.': 'e', '..-.': 'f', '--.': 'g', '....': 'h',
  '..': 'i', '.---': 'j', '-.-': 'k', '.-..': 'l', '--': 'm', '-.': 'n', '---': 'o', '.--.': 'p',
  '--.-': 'q', '.-.': 'r', '...': 's', '-': 't', '..-': 'u', '...-': 'v', '.--': 'w', '-..-': 'x',
  '-.--': 'y', '--..': 'z', '-----': '0', '.----': '1', '..---': '2', '...--': '3', '....-': '4',
  '.....': '5', '-....': '6', '--...': '7', '---..': '8', '----.': '9', '.-.-.-': '.', '--..--': ',',
  '..--..': '?', '-.-.--': '!', '-..-.': '/', '.----.': "'", '---...': ':', '-...-': '=',
}
function morse(text: string): string | null {
  const t = text.trim().replace(/[•·]/g, '.').replace(/[—–_]/g, '-')
  if (!/^[.\-\s/|]+$/.test(t) || !/[.-]/.test(t)) return null
  const words = t.split(/\s*[/|]\s*|\s{3,}/)
  let out = ''
  for (const w of words) {
    for (const code of w.trim().split(/\s+/)) {
      if (!code) continue
      const c = MORSE[code]
      if (!c) return null
      out += c
    }
    out += ' '
  }
  return out.trim() || null
}

// ---------- ciphers ----------

/** Shift every letter of alphabet a by k (case kept, other chars untouched). */
export function shift(text: string, a: Alphabet, k: number): string {
  const L = a.letters
  const n = L.length
  let out = ''
  for (const ch of text) {
    const lo = ch.toLowerCase()
    const i = L.indexOf(lo)
    if (i < 0) {
      out += ch
      continue
    }
    const c = L[(((i + k) % n) + n) % n]
    out += ch === lo ? c : c.toUpperCase()
  }
  return out
}

// a shift that turns text into one of these that decodes to valid UTF-8 is worth following
const STRICT = [base64, base32, hex].map((f) => (t: string) => {
  const b = f(t)
  return b ? bytesToText(b) : null
})

/** Caesar over every alphabet in the text. Keeps the best-scoring shifts plus any shift that
 *  turns the text into something a strict encoding can decode (e.g. ROT13'd Base64). */
function caesar(text: string, ctx: Ctx): Out[] {
  const outs: Out[] = []
  for (const a of ALPHABETS) {
    if (letterCounts(text, a).n < 2) continue
    if (a.id !== 'en' && detectAlphabet(text)?.id !== a.id) continue
    const tried: { k: number; text: string; s: number }[] = []
    for (let k = 1; k < a.letters.length; k++) {
      const t = shift(text, a, -k)
      tried.push({ k, text: t, s: ctx.score(t) })
      if (a.id === 'en' && STRICT.some((f) => f(t) !== null))
        outs.push({ text: t, detail: `shift ${k}`, promising: true, freedom: 1 })
    }
    tried.sort((x, y) => y.s - x.s)
    const kept = tried.slice(0, ctx.num(ctx.deep ? 'keepDeep' : 'keep'))
    for (const t of kept) {
      outs.push({ text: t.text, detail: `shift ${t.k}`, freedom: 1 })
      // ROT18: ROT13 for the letters, ROT5 for the digits. Both read, so it stands a little behind, unless the
      // digits make a time that doesn't exist (2:85)
      if (a.id === 'en' && t.k === 13 && /\d/.test(t.text) && t.s > 0.3) {
        const text = t.text.replace(/\d/g, (d) => String((Number(d) + 5) % 10))
        const noTime = /\b(?:\d|[01]\d|2[0-3]):[6-9]\d\b/
        const surely = noTime.test(t.text) && !noTime.test(text)
        if (surely) outs[outs.length - 1].cost = 0.1
        outs.push({ text, detail: 'shift 13, digits shifted by 5 (ROT18)', freedom: 1, cost: surely ? 0 : 0.03, guess: !surely })
      }
    }
    // nothing reads: the letters may also have been moved around, and then only their frequencies can tell
    // the shift. A transposition solver takes it from there
    if (kept.length && kept[0].s < 0.4) {
      const { counts, n } = letterCounts(text, a)
      if (n >= 15) {
        const N = a.letters.length
        let best = { k: 0, chi: Infinity }
        for (let k = 0; k < N; k++) {
          const chi = chiPerLetter(counts.map((_, i) => counts[(i + k) % N]), n, a)
          if (chi < best.chi) best = { k, chi }
        }
        if (best.k && best.chi < 1 && !kept.some((t) => t.k === best.k)) outs.push({ text: shift(text, a, -best.k), detail: `shift ${best.k}`, freedom: 1, moved: true })
        else for (const o of outs) if (best.k && o.detail === `shift ${best.k}`) o.moved = true
      }
    }
  }
  return outs
}

function atbash(text: string): Out[] {
  const outs: Out[] = []
  for (const a of ALPHABETS) {
    if (letterCounts(text, a).n < 2) continue
    if (a.id !== 'en' && detectAlphabet(text)?.id !== a.id) continue
    const L = a.letters
    let out = ''
    for (const ch of text) {
      const lo = ch.toLowerCase()
      const i = L.indexOf(lo)
      if (i < 0) out += ch
      else {
        const c = L[L.length - 1 - i]
        out += ch === lo ? c : c.toUpperCase()
      }
    }
    outs.push({ text: out })
  }
  return outs
}

function rot47(text: string): string | null {
  if (!/[!-~]/.test(text)) return null
  return text.replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) - 33 + 47) % 94)))
}

const FIT_LANGS = { en: ['en', 'de', 'fr', 'es'], uk: ['uk'], ru: ['ru'] } as const

/** Keyless Vigenère: for every key length, guess each key letter by letter frequency, then
 *  hill-climb the key on quadgram fitness; keep the shortest keys that fit about as well as the best. */
function vigenere(text: string, ctx: Ctx): Out[] {
  const a = detectAlphabet(text)
  if (!a) return []
  const L = a.letters
  const lower = text.toLowerCase()
  const idx: number[] = []
  for (const ch of lower) {
    const i = L.indexOf(ch)
    if (i >= 0) idx.push(i)
  }
  const n = idx.length
  const nonSpace = text.replace(/\s/g, '').length
  if (n < 4 || n / nonSpace < 0.7) return []
  // half upper, half lower case is Base64-ish soup, not a ciphered sentence
  const upper = (text.match(/\p{Lu}/gu) || []).length
  if (upper / n > 0.25 && upper / n < 0.75) return []

  // statistics need enough letters; below that only dictionary keys are tried
  const maxLen = n < ctx.num('minLetters') ? 0 : Math.min(ctx.num(ctx.deep ? 'maxKeyDeep' : 'maxKey'), Math.floor(n / ctx.num('lettersPerKey')))
  const N = L.length
  const decrypt = (key: number[]) => {
    let j = 0
    let out = ''
    for (const ch of text) {
      const lo = ch.toLowerCase()
      const i = L.indexOf(lo)
      if (i < 0) {
        out += ch
        continue
      }
      const c = L[(i - key[j++ % key.length] + N) % N]
      out += ch === lo ? c : c.toUpperCase()
    }
    return out
  }
  const langs = FIT_LANGS[a.id]
  const climb = keyClimber(idx, N, (c, k) => (c - k + N) % N, langs.map((l) => quadTable(L, l)))

  // solve every key length: frequency guess per column, then hill-climb each letter
  const solved: { key: number[]; fit: number }[] = []
  const logf = a.freq.map((f) => Math.log(f + 1e-4))
  for (let len = 2; len <= maxLen; len++) {
    const key: number[] = []
    for (let c = 0; c < len; c++) {
      const gain = new Float64Array(N)
      for (let i = c; i < n; i += len) for (let k = 0; k < N; k++) gain[k] += logf[(idx[i] - k + N) % N]
      key.push(gain.indexOf(Math.max(...gain)))
    }
    const fit = climb(key, 8)
    // "lemonlemon" → "lemon"
    const period = key.findIndex((_, p) => p > 0 && len % p === 0 && key.every((x, i) => x === key[i % p]))
    if (period > 0) key.length = period
    solved.push({ key, fit })
  }

  // people pick real words as keys, and short text has no statistics: try the dictionary (keyscan.ts)
  const dict: DictReading[] = n <= ctx.num('dictBelow') ? dictReadings({ idx, letters: L, op: (c, k) => (c - k + N) % N, langs, words: ctx.num('dictWords'), decrypt, score: ctx.score, climb }) : []
  if (solved.length === 0 && dict.length === 0) return []

  // longer keys can always fit a bit better (they overfit); prefer the shortest that's close to the best
  const top = Math.max(-Infinity, ...solved.map((x) => x.fit))
  const near = solved.filter((x) => x.fit >= top - 0.12).sort((x, y) => x.key.length - y.key.length)
  const rest = [...solved].sort((x, y) => y.fit - x.fit)
  const outs: Out[] = []
  const used = new Set<string>()
  // a dictionary key is one pick out of thousands: it costs about two letters' worth of freedom
  // a word climbed away from also pays for every letter it changed
  for (const d of dict.slice(0, 2)) {
    used.add(d.word)
    outs.push(dictOut(d, decrypt))
  }
  for (const { key } of [...near, ...rest]) {
    const name = key.map((k) => L[k]).join('')
    if (used.has(name)) continue
    used.add(name)
    outs.push({ text: decrypt(key), detail: `key "${name}"`, freedom: key.length })
    if (outs.length >= ctx.num(ctx.deep ? 'keepDeep' : 'keep')) break
  }
  return [...outs, ...runnersUp(dict.slice(2), decrypt)]
}

const reverse = (text: string) => [...text].reverse().join('')

const E = 'encoding' as const
const C = 'cipher' as const

export const TRANSFORMS: Transform[] = [
  { id: 'base64', label: 'Base64', group: 'Encodings', kind: E, about: 'Standard and URL-safe, padding optional, data: URIs', run: (t) => bytesToTexts(base64(t)) },
  { id: 'base32', label: 'Base32', group: 'Encodings', kind: E, about: 'RFC 4648 alphabet A–Z 2–7', run: (t) => bytesToTexts(base32(t)) },
  { id: 'hex', label: 'Hex', group: 'Encodings', kind: E, about: 'Bytes as hex; spaces, 0x, \\x and colons allowed', run: (t) => bytesToTexts(hex(t)) },
  { id: 'binary', label: 'Binary', group: 'Encodings', kind: E, about: '8-bit or 7-bit groups of 0/1', run: (t) => bytesToTexts(binary(t)) },
  { id: 'octal', label: 'Octal', group: 'Encodings', kind: E, about: 'Three-digit octal bytes', run: (t) => bytesToTexts(octal(t)) },
  { id: 'decimal', label: 'Decimal codes', group: 'Encodings', kind: E, about: 'Byte values or Unicode code points', run: decimal },
  { id: 'qp', label: 'Quoted-printable', group: 'Encodings', kind: E, about: 'E-mail style =D0=9F escapes', run: (t) => bytesToTexts(quotedPrintable(t)) },
  { id: 'url', label: 'URL', group: 'Encodings', kind: E, about: '%XX percent-encoding', run: (t) => one(url(t)) },
  { id: 'escapes', label: 'Escapes', group: 'Encodings', kind: E, about: '\\uXXXX, \\u{…}, U+XXXX, \\ooo octal', run: escapes },
  { id: 'html', label: 'HTML entities', group: 'Encodings', kind: E, about: '&#65; &#x41; &amp;', run: (t) => one(htmlEntities(t)) },
  { id: 'morse', label: 'Morse', group: 'Encodings', kind: E, about: 'Dots and dashes; / or | between words', run: (t) => one(morse(t)) },
  ...ENC2,
  ...SECRETS,
  {
    id: 'caesar', label: 'Caesar', group: 'Ciphers', kind: C, noRepeat: true, run: caesar,
    about: 'Every shift, in Latin, Ukrainian and Russian alphabets',
    params: [
      { key: 'keep', label: 'Shifts kept', default: 2, min: 1, max: 25, hint: 'best-scoring shifts passed on' },
      { key: 'keepDeep', label: 'Shifts kept (deep)', default: 4, min: 1, max: 25 },
    ],
  },
  { id: 'atbash', label: 'Atbash', group: 'Ciphers', kind: C, noRepeat: true, about: 'Alphabet mirrored, a↔z', run: (t) => atbash(t) },
  { id: 'rot47', label: 'ROT47', group: 'Ciphers', kind: C, noRepeat: true, about: 'Shift of all printable ASCII by 47', run: (t) => one(rot47(t)) },
  {
    id: 'vigenere', heavy: true, label: 'Vigenère', group: 'Ciphers', kind: C, noRepeat: true, run: vigenere,
    about: 'Keyless: solves every key length, then hill-climbs the key',
    params: [
      { key: 'maxKey', label: 'Longest key', default: 12, min: 2, max: 40 },
      { key: 'maxKeyDeep', label: 'Longest key (deep)', default: 30, min: 2, max: 60 },
      { key: 'lettersPerKey', label: 'Letters per key letter', default: 4, min: 2, max: 20, hint: 'fewer = tries longer keys on short text (overfits)' },
      { key: 'minLetters', label: 'Min letters', default: 16, min: 6, max: 200 },
      { key: 'keep', label: 'Keys kept', default: 3, min: 1, max: 10 },
      { key: 'keepDeep', label: 'Keys kept (deep)', default: 5, min: 1, max: 10 },
      { key: 'dictBelow', label: 'Dictionary keys below (letters)', default: 120, min: 0, max: 2000, hint: 'short texts also try common words as the key' },
      { key: 'dictWords', label: 'Dictionary size', default: 8000, min: 100, max: 105000, step: 100, hint: 'past 8,000 come rarer words from the big list' },
    ],
  },
  ...STACK,
  { id: 'reverse', label: 'Reversed', group: 'Ciphers', kind: C, noRepeat: true, about: 'Text written backwards', run: (t) => [{ text: reverse(t) }] },
  ...MONO,
  ...SHAPES,
  ...HOMOPHONIC,
  ...POLY,
  ...QUAGMIRE,
  ...TRANS,
  ...WORDS,
  ...HIDDEN,
  ...ANAGRAM,
  ...PLAYFUL,
  ...GRID,
  ...TELECOM,
  ...NOISE,
]
