// More encodings: letters by number (A1Z26 and its variants), the other bases (58, 85/Z85, 91, 62, 36, 45,
// Base100 emoji), compressed bytes (gzip/zlib/deflate), uuencode, Punycode, Roman numerals, Braille,
// leetspeak, Brainfuck/Ook!, ROT8000, Zalgo, zero-width characters, upside-down text, Chuck Norris unary.
import { gunzipSync, inflateSync, unzlibSync } from 'fflate'
import { numberWords } from './text'
import { bytesToTexts, type Ctx, type Out, type Transform } from './transforms'

const E = 'encoding' as const
const G = 'Encodings' as const
const wrap = (f: (t: string) => Out[]) => (t: string, _ctx: Ctx) => f(t)

// ---------- letters by number ----------

const A1Z26_VARIANTS: [string, (n: number) => string | null][] = [
  ['A=1', (n) => (n >= 1 && n <= 26 ? String.fromCharCode(96 + n) : null)],
  ['Z=1', (n) => (n >= 1 && n <= 26 ? String.fromCharCode(123 - n) : null)],
  ['A=0', (n) => (n >= 0 && n <= 25 ? String.fromCharCode(97 + n) : null)],
]

/** A1Z26 and friends: A=1, Z=1 (reversed), A=0; also a run of two-digit numbers ("080512"). */
function a1z26(text: string): Out[] {
  // "14-5-24-20 21-16: "6-15-15…" 7-…-5'19": letters joined by dashes, everything else (spaces, quotes,
  // colons, apostrophes, slashes) is the message's own punctuation and stays where it is
  if (/\d-\d/.test(text) && !/\p{L}/u.test(text)) {
    const outs: Out[] = []
    for (const [name, f] of A1Z26_VARIANTS) {
      let ok = true
      const out = text.replace(/\d+(?:-\d+)*/g, (g) =>
        g
          .split('-')
          .map((x) => f(Number(x)) ?? ((ok = false), '?'))
          .join(''),
      )
      if (ok) outs.push({ text: out.trim(), detail: name })
    }
    if (outs.length) return outs
  }
  let words = numberWords(text)
  const run = text.trim()
  // "0805121215": two digits per letter, no separators
  if (words && words.length === 1 && words[0].length === 1 && /^\d+$/.test(run) && run.length % 2 === 0 && run.length >= 4)
    words = [run.match(/\d\d/g)!.map(Number)]
  if (!words) return []
  const nums = words.flat()
  if (nums.length < 2) return []
  const outs: Out[] = []
  for (const [name, f] of A1Z26_VARIANTS) {
    const parts = words.map((w) => w.map(f))
    if (parts.some((w) => w.some((c) => c === null))) continue
    outs.push({ text: parts.map((w) => w.join('')).join(' '), detail: name })
  }
  // numbers past 26 that wrap around (27 = a again): a shifted alphabet
  if (!outs.length && nums.every((n) => n >= 1 && n <= 52))
    outs.push({ text: words.map((w) => w.map((n) => String.fromCharCode(96 + (((n - 1) % 26) + 1))).join('')).join(' '), detail: 'A=1, wrapping past 26' })
  return outs
}

// ---------- other bases ----------

function bigBase(text: string, alphabet: string, leadingZero?: string): Uint8Array | null {
  const t = text.trim()
  if (t.length < 2) return null
  let n = 0n
  const b = BigInt(alphabet.length)
  for (const c of t) {
    const i = alphabet.indexOf(c)
    if (i < 0) return null
    n = n * b + BigInt(i)
  }
  const bytes: number[] = []
  while (n > 0n) {
    bytes.unshift(Number(n & 255n))
    n >>= 8n
  }
  if (leadingZero) for (const c of t) if (c === leadingZero) bytes.unshift(0)
  else break
  return bytes.length ? Uint8Array.from(bytes) : null
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const B36 = '0123456789abcdefghijklmnopqrstuvwxyz'

function base58(t: string): Out[] {
  const s = t.trim()
  // Base64 and hex fit inside Base58's alphabet often enough: only when it can't be those
  if (!/^[1-9A-HJ-NP-Za-km-z]{6,}$/.test(s)) return []
  return bytesToTexts(bigBase(s, B58, '1'))
}
function base62(t: string): Out[] {
  const s = t.trim()
  if (!/^[0-9A-Za-z]{6,}$/.test(s) || !/[A-Z]/.test(s) || !/[a-z]/.test(s)) return []
  return bytesToTexts(bigBase(s, B62))
}
function base36(t: string): Out[] {
  const s = t.trim().toLowerCase()
  if (!/^[0-9a-z]{6,}$/.test(s) || !/[g-z]/.test(s) || !/\d/.test(s)) return []
  return bytesToTexts(bigBase(s, B36))
}

/** Ascii85 (<~ … ~>, z for zeros) and Z85. */
function base85(text: string): Out[] {
  let t = text.trim()
  const outs: Out[] = []
  const decode = (s: string, alpha: string | null): Uint8Array | null => {
    const bytes: number[] = []
    const vals: number[] = []
    for (const c of s) {
      if (/\s/.test(c)) continue
      if (!alpha && c === 'z' && vals.length === 0) {
        bytes.push(0, 0, 0, 0)
        continue
      }
      const v = alpha ? alpha.indexOf(c) : c.charCodeAt(0) - 33
      if (v < 0 || v > 84) return null
      vals.push(v)
      if (vals.length === 5) {
        let n = 0
        for (const x of vals) n = n * 85 + x
        if (n > 0xffffffff) return null
        bytes.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
        vals.length = 0
      }
    }
    if (vals.length) {
      if (vals.length === 1) return null
      const pad = 5 - vals.length
      while (vals.length < 5) vals.push(84)
      let n = 0
      for (const x of vals) n = n * 85 + x
      const tail = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
      bytes.push(...tail.slice(0, 4 - pad))
    }
    return bytes.length ? Uint8Array.from(bytes) : null
  }
  const wrapped = t.startsWith('<~') && t.endsWith('~>')
  if (wrapped) t = t.slice(2, -2)
  if (t.length < 5) return []
  // plain letters and digits fit both alphabets: only take it when it has their punctuation (or <~ ~>)
  if (wrapped || (/^[!-u\s]+$/.test(t) && /[!-/:-@[-`]/.test(t))) for (const o of bytesToTexts(decode(t, null))) outs.push({ ...o, detail: `Ascii85${o.detail ? `, ${o.detail}` : ''}` })
  const Z85 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#'
  if (!wrapped && t.replace(/\s/g, '').length % 5 === 0 && /[.\-:+=^!/*?&<>()[\]{}@%$#]/.test(t))
    for (const o of bytesToTexts(decode(t, Z85))) outs.push({ ...o, detail: `Z85${o.detail ? `, ${o.detail}` : ''}` })
  return outs
}

/** basE91 (Joachim Henke). */
function base91(text: string): Out[] {
  const t = text.trim()
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&()*+,./:;<=>?@[]^_`{|}~"'
  if (t.length < 4 || [...t].some((c) => A.indexOf(c) < 0)) return []
  // needs some of the symbols only Base91 uses, or it's just Base64/58 territory
  if (!/[!#$%&()*,.:;<=>?@[\]^_`{|}~"]/.test(t)) return []
  const out: number[] = []
  let v = -1
  let b = 0
  let n = 0
  for (const c of t) {
    const p = A.indexOf(c)
    if (v < 0) v = p
    else {
      v += p * 91
      b |= v << n
      n += (v & 8191) > 88 ? 13 : 14
      do {
        out.push(b & 255)
        b >>= 8
        n -= 8
      } while (n > 7)
      v = -1
    }
  }
  if (v > -1) out.push((b | (v << n)) & 255)
  return bytesToTexts(Uint8Array.from(out))
}

/** Base45 (RFC 9285, used in QR codes such as EU health certificates). */
function base45(text: string): Out[] {
  const t = text.trim()
  const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
  if (t.length < 3 || t.length % 3 === 1 || [...t].some((c) => A.indexOf(c) < 0) || !/[A-Z]/.test(t) || !/[ $%*+\-./:]/.test(t)) return []
  const out: number[] = []
  for (let i = 0; i < t.length; i += 3) {
    const [c, d, e] = [...t.slice(i, i + 3)].map((x) => A.indexOf(x))
    if (e === undefined) {
      const n = c + d * 45
      if (n > 255) return []
      out.push(n)
    } else {
      const n = c + d * 45 + e * 2025
      if (n > 65535) return []
      out.push(n >> 8, n & 255)
    }
  }
  return bytesToTexts(Uint8Array.from(out))
}

/** Base100 / emoji encoding: each byte is 🏷 + offset (U+1F3F7 + b). */
function base100(text: string): Out[] {
  const cps = [...text.trim()].map((c) => c.codePointAt(0)!)
  if (cps.length < 2 || cps.some((c) => c < 0x1f3f7 || c > 0x1f3f7 + 255)) return []
  return bytesToTexts(Uint8Array.from(cps.map((c) => c - 0x1f3f7)))
}

// ---------- compressed and wrapped bytes ----------

/** Bytes that are themselves gzip/zlib/raw deflate: decompress them (usually found inside Base64). */
export function inflateBytes(bytes: Uint8Array): Uint8Array | null {
  try {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) return gunzipSync(bytes)
    if (bytes[0] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(bytes[1])) return unzlibSync(bytes)
    return inflateSync(bytes)
  } catch {
    return null
  }
}
function compressed(text: string): Out[] {
  const t = text.trim().replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/=_-]{8,}$/.test(t)) return []
  let bytes: Uint8Array
  try {
    const bin = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4))
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  } catch {
    return []
  }
  const raw = inflateBytes(bytes)
  if (!raw || !raw.length) return []
  const kind = bytes[0] === 0x1f ? 'gzip' : bytes[0] === 0x78 ? 'zlib' : 'deflate'
  return bytesToTexts(raw).map((o) => ({ ...o, detail: `Base64 of ${kind}${o.detail ? `, ${o.detail}` : ''}` }))
}

/** uuencode ("begin 644 file" … "end"), or bare uu lines starting with a length character. */
function uudecode(text: string): Out[] {
  let lines = text.split(/\r?\n/)
  if (/^begin \d{3} /.test(lines[0])) lines = lines.slice(1)
  lines = lines.filter((l) => l && l !== 'end' && l !== '`')
  if (!lines.length || lines.some((l) => !/^[ -`]+$/.test(l))) return []
  const out: number[] = []
  for (const l of lines) {
    const n = (l.charCodeAt(0) - 32) & 63
    if (!n) continue
    const v = [...l.slice(1)].map((c) => (c.charCodeAt(0) - 32) & 63)
    if (v.length < Math.ceil(n / 3) * 4) return []
    const bytes: number[] = []
    for (let i = 0; i + 3 < v.length; i += 4) bytes.push((v[i] << 2) | (v[i + 1] >> 4), ((v[i + 1] & 15) << 4) | (v[i + 2] >> 2), ((v[i + 2] & 3) << 6) | v[i + 3])
    out.push(...bytes.slice(0, n))
  }
  return out.length >= 2 && /^begin \d{3} /.test(text) ? bytesToTexts(Uint8Array.from(out)) : out.length >= 6 ? bytesToTexts(Uint8Array.from(out)) : []
}

/** Punycode labels (xn--…) back to Unicode. */
function punycode(text: string): Out[] {
  if (!/xn--[a-z0-9-]+/i.test(text)) return []
  const decodeLabel = (input: string): string | null => {
    const base = 36
    let n = 128
    let i = 0
    let bias = 72
    const out: number[] = []
    const d = input.lastIndexOf('-')
    for (let j = 0; j < Math.max(0, d); j++) out.push(input.charCodeAt(j))
    for (let k = d > 0 ? d + 1 : 0; k < input.length; ) {
      const old = i
      let w = 1
      for (let t = base; ; t += base) {
        if (k >= input.length) return null
        const c = input.charCodeAt(k++)
        const digit = c - 48 < 10 ? c - 22 : c - 65 < 26 ? c - 65 : c - 97 < 26 ? c - 97 : base
        if (digit >= base) return null
        i += digit * w
        const th = t <= bias ? 1 : t >= bias + 26 ? 26 : t - bias
        if (digit < th) break
        w *= base - th
      }
      const len = out.length + 1
      let delta = old === 0 ? Math.floor((i - old) / 700) : (i - old) >> 1
      delta += Math.floor(delta / len)
      let kk = 0
      while (delta > 455) {
        delta = Math.floor(delta / 35)
        kk += base
      }
      bias = kk + Math.floor((36 * delta) / (delta + 38))
      n += Math.floor(i / len)
      i %= len
      out.splice(i++, 0, n)
    }
    return String.fromCodePoint(...out)
  }
  let ok = true
  const r = text.replace(/xn--([a-z0-9-]+)/gi, (m, l: string) => {
    const d = decodeLabel(l.toLowerCase())
    if (d === null) ok = false
    return d ?? m
  })
  return ok && r !== text ? [{ text: r }] : []
}

// ---------- symbols and numerals ----------

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }
function romanValue(s: string): number | null {
  const t = s.toLowerCase()
  if (!/^m{0,4}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(t) || !t) return null
  let n = 0
  for (let i = 0; i < t.length; i++) {
    const v = ROMAN[t[i]]
    n += v < (ROMAN[t[i + 1]] ?? 0) ? -v : v
  }
  return n
}
/** Roman numerals to numbers ("VIII V XII" → "8 5 12"), for the next layer (A1Z26, char codes). */
function roman(text: string): Out[] {
  // words may be split by " / " or " | ": keep those gaps for the next layer
  const words = text.trim().split(/\s*[/|]\s*/).map((w) => w.split(/[\s,.-]+/).filter(Boolean))
  const tokens = words.flat()
  if (tokens.length < 2 || !tokens.every((t) => /^[ivxlcdm]+$/i.test(t))) return []
  const nums = words.map((w) => w.map(romanValue))
  if (nums.flat().some((n) => n === null)) return []
  return [{ text: nums.map((w) => w.join(' ')).join(' / ') }]
}

const BRAILLE: Record<number, string> = {}
'a1b12c14d145e15f124g1245h125i24j245k13l123m134n1345o135p1234q12345r1235s234t2345u136v1236w2456x1346y13456z1356'
  .match(/[a-z]\d+/g)!
  .forEach((m) => (BRAILLE[[...m.slice(1)].reduce((b, d) => b | (1 << (Number(d) - 1)), 0)] = m[0]))
/** Unicode Braille cells (⠓⠑⠇⠇⠕) to letters; ⠼ before a–j makes digits. */
function braille(text: string): Out[] {
  if (!/[⠁-⣿]/.test(text)) return []
  let out = ''
  let num = false
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (cp < 0x2800 || cp > 0x28ff) {
      out += ch
      num = false
      continue
    }
    const dots = cp - 0x2800
    if (dots === 0) {
      out += ' '
      num = false
    } else if (dots === 0b111100) num = true // ⠼ number sign
    else if (dots === 0b100000) continue // ⠠ capital sign
    else {
      const l = BRAILLE[dots]
      if (!l) return []
      out += num && l <= 'j' ? String((l.charCodeAt(0) - 96) % 10) : l
    }
  }
  return [{ text: out }]
}

const LEET: Record<string, string> = { '4': 'a', '@': 'a', '8': 'b', '3': 'e', '6': 'g', '9': 'g', '1': 'i', '!': 'i', '0': 'o', '5': 's', $: 's', '7': 't', '+': 't', '2': 'z', '|': 'l' }
/** l33t sp34k: digits and symbols standing in for letters, inside words. */
/** Letters drawn with several characters, longest first: |\\/| is m, |-| is h. */
const DRAWN: [string, string][] = [['|\\/|', 'm'], ['/\\/\\', 'm'], ['\\/\\/', 'w'], ['|\\|', 'n'], ['|-|', 'h'], ['|_|', 'u'], ['/-\\', 'a'], ['/\\', 'a'], ['\\/', 'v'], ['|)', 'd'], ['|<', 'k'], ['|3', 'b'], ['|>', 'p'], ['|_', 'l'], ['_|', 'j'], ['()', 'o'], ['><', 'x'], ["'/", 'y']]
function leet(input: string): Out[] {
  let text = input
  for (const [from, to] of DRAWN) text = text.replaceAll(from, to)
  // words with a few digits in them, never a solid block of hex or numbers
  const nonSpace = text.replace(/\s/g, '')
  // real leetspeak can be more digits than letters ("7h3 c47"), but it's always words with gaps between them
  if (!/\s/.test(text.trim()) || (nonSpace.match(/\p{L}/gu) || []).length < nonSpace.length * 0.2) return []
  const tokens = text.match(/\S+/g) || []
  const mixed = tokens.filter((t) => /[a-z]/i.test(t) && /[0-9@$!+|]/.test(t)).length + (text !== input ? 1 : 0)
  if (mixed < Math.max(1, tokens.length * 0.3)) return []
  const r = text.replace(/[\p{L}\d@$!+|]+/gu, (w) => (/\p{L}/u.test(w) || w.length > 1 ? [...w].map((c) => LEET[c] ?? c).join('') : w))
  // 1 is i or l, 9 is g or q: reading it is a guess, and a word or two of letters is the least it needs
  if (r === input || (r.match(/\p{L}/gu) || []).length < 4) return []
  return [{ text: r, freedom: 1 }]
}

/** Brainfuck and Ook!: run the program, keep what it prints. */
function brainfuck(text: string): Out[] {
  let code = text.trim()
  let kind = 'Brainfuck'
  if (/^(Ook[.!?]\s*)+$/.test(code)) {
    const map: Record<string, string> = { '.?': '>', '?.': '<', '..': '+', '!!': '-', '!.': '.', '.!': ',', '!?': '[', '?!': ']' }
    const marks = code.match(/Ook([.!?])/g)!.map((m) => m[3])
    if (marks.length % 2) return []
    code = ''
    for (let i = 0; i < marks.length; i += 2) code += map[marks[i] + marks[i + 1]] ?? ''
    kind = 'Ook!'
  }
  if (!/^[+\-<>[\].,\s]+$/.test(code) || !/[.]/.test(code) || code.length < 10) return []
  const p = code.replace(/[^+\-<>[\].,]/g, '')
  const jump = new Map<number, number>()
  const stack: number[] = []
  for (let i = 0; i < p.length; i++)
    if (p[i] === '[') stack.push(i)
    else if (p[i] === ']') {
      const j = stack.pop()
      if (j === undefined) return []
      jump.set(i, j).set(j, i)
    }
  if (stack.length) return []
  const mem = new Uint8Array(30000)
  let ptr = 0
  let out = ''
  for (let ip = 0, steps = 0; ip < p.length && steps < 2_000_000; ip++, steps++) {
    const c = p[ip]
    if (c === '+') mem[ptr]++
    else if (c === '-') mem[ptr]--
    else if (c === '>') ptr = (ptr + 1) % 30000
    else if (c === '<') ptr = (ptr + 29999) % 30000
    else if (c === '.') out += String.fromCharCode(mem[ptr])
    else if (c === '[' && !mem[ptr]) ip = jump.get(ip)!
    else if (c === ']' && mem[ptr]) ip = jump.get(ip)!
    if (out.length > 5000) break
  }
  return out ? [{ text: out, detail: kind }] : []
}

/** ROT8000: rotates the whole BMP (minus spaces and controls) by half, like ROT13 for Unicode. */
let R8000: Map<string, string> | null = null
function rot8000(text: string): Out[] {
  if (!/[Ѐ-￿]/.test(text) || !/[一-鿿ꀀ-￿]/.test(text)) return []
  warmRot8000()
  const r = [...text].map((c) => R8000!.get(c) ?? c).join('')
  return /[a-z]/i.test(r) ? [{ text: r }] : []
}
/** Build the table now, so no search pays for it. */
export function warmRot8000() {
  if (!R8000) {
    const valid: number[] = []
    const ranges: [number, number][] = [[33, 127], [161, 0xd7ff], [0xe000, 0xfffd]]
    const skip = /[\s\p{Cc}\p{Cs}\p{Co}\p{Cn}]/u
    for (const [a, b] of ranges) for (let c = a; c < b; c++) if (!skip.test(String.fromCharCode(c))) valid.push(c)
    const half = valid.length / 2
    R8000 = new Map()
    valid.forEach((c, i) => R8000!.set(String.fromCharCode(c), String.fromCharCode(valid[(i + Math.floor(half)) % valid.length])))
  }
}

/** Zalgo: strip the stacked combining marks. */
function zalgo(text: string): Out[] {
  const marks = (text.match(/\p{M}/gu) || []).length
  const letters = (text.match(/\p{L}/gu) || []).length
  if (marks < 6 || marks < letters) return []
  return [{ text: text.normalize('NFD').replace(/[̀-ͯ҃-҉᷀-᷿⃐-⃿︠-︯]/g, '').normalize('NFC') }]
}

/** Zero-width characters between visible ones, as bits. */
function zeroWidth(text: string): Out[] {
  const zw = text.match(/[​‌‍⁠﻿]/g)
  if (!zw || zw.length < 8) return []
  const kinds = [...new Set(zw)]
  if (kinds.length < 2) return []
  const outs: Out[] = []
  for (const zero of kinds.slice(0, 2)) {
    const bits = zw.filter((c) => kinds.slice(0, 2).includes(c)).map((c) => (c === zero ? '0' : '1')).join('')
    for (const w of [8, 7]) {
      const bytes: number[] = []
      for (let i = 0; i + w <= bits.length; i += w) bytes.push(parseInt(bits.slice(i, i + w), 2))
      for (const o of bytesToTexts(Uint8Array.from(bytes))) outs.push({ ...o, detail: `zero-width characters, ${w}-bit` })
    }
  }
  return outs
}

const FLIP: Record<string, string> = {
  ɐ: 'a', q: 'b', ɔ: 'c', p: 'd', ǝ: 'e', ɟ: 'f', ƃ: 'g', ɥ: 'h', ᴉ: 'i', ı: 'i', ɾ: 'j', ʞ: 'k', ꞁ: 'l', ʃ: 'l', ɯ: 'm',
  u: 'n', d: 'p', b: 'q', ɹ: 'r', ʇ: 't', n: 'u', ʌ: 'v', ʍ: 'w', ʎ: 'y', '∀': 'A', 'Ɔ': 'C', 'Ǝ': 'E', 'Ⅎ': 'F',
  '⅁': 'G', 'ſ': 'J', 'Ꞁ': 'L', 'Ԁ': 'P', 'Ʇ': 'T', '∩': 'U', 'Λ': 'V', '⅄': 'Y', '˙': '.', '¿': '?', '¡': '!',
}
function upsideDown(text: string): Out[] {
  if ((text.match(/[ɐɔǝɟƃɥᴉɾʞɯɹʇʌʍʎ∀Ǝ˙]/gu) || []).length < 2) return []
  return [{ text: [...text].reverse().map((c) => FLIP[c] ?? c).join('') }]
}

/** Chuck Norris unary: "0 0 00 0000 …" pairs, a 0 run then a run length. */
function unary(text: string): Out[] {
  const t = text.trim().split(/\s+/)
  if (t.length < 4 || t.length % 2 || t.some((x) => !/^0+$/.test(x))) return []
  let bits = ''
  for (let i = 0; i < t.length; i += 2) {
    if (t[i].length > 2) return []
    bits += (t[i] === '0' ? '1' : '0').repeat(t[i + 1].length)
  }
  if (bits.length % 7) return []
  let out = ''
  for (let i = 0; i < bits.length; i += 7) out += String.fromCharCode(parseInt(bits.slice(i, i + 7), 2))
  return [{ text: out }]
}

export const ENC2: Transform[] = [
  { id: 'a1z26', label: 'A1Z26', group: G, kind: E, about: 'Letters by number: A=1 (also Z=1, A=0), dashes inside words', run: wrap(a1z26) },
  { id: 'base58', label: 'Base58', group: G, kind: E, about: 'Bitcoin alphabet, no 0/O/I/l', run: wrap(base58) },
  { id: 'base62', label: 'Base62', group: G, kind: E, about: '0–9 A–Z a–z as one big number', run: wrap(base62) },
  { id: 'base36', label: 'Base36', group: G, kind: E, about: '0–9 a–z as one big number', run: wrap(base36) },
  { id: 'base85', label: 'Ascii85 / Z85', group: G, kind: E, about: '<~ … ~> and the ZeroMQ alphabet', run: wrap(base85) },
  { id: 'base91', label: 'basE91', group: G, kind: E, about: '91 printable characters', run: wrap(base91) },
  { id: 'base45', label: 'Base45', group: G, kind: E, about: 'QR-code alphabet (RFC 9285)', run: wrap(base45) },
  { id: 'base100', label: 'Base100 (emoji)', group: G, kind: E, about: 'One emoji per byte', run: wrap(base100) },
  { id: 'compressed', label: 'Compressed (gzip/zlib)', group: G, kind: E, about: 'Base64 of gzip, zlib or raw deflate', run: wrap(compressed) },
  { id: 'uu', label: 'uuencode', group: G, kind: E, about: 'begin 644 … end', run: wrap(uudecode) },
  { id: 'punycode', label: 'Punycode', group: G, kind: E, about: 'xn-- domain labels', run: wrap(punycode) },
  { id: 'roman', label: 'Roman numerals', group: G, kind: E, about: 'VIII V XII → 8 5 12 (then A1Z26 or char codes)', run: wrap(roman) },
  { id: 'braille', label: 'Braille', group: G, kind: E, about: 'Unicode Braille cells, numbers after ⠼', run: wrap(braille) },
  { id: 'leet', label: 'Leetspeak', group: G, kind: E, about: '1337 5p34k', run: wrap(leet) },
  { id: 'brainfuck', label: 'Brainfuck / Ook!', group: G, kind: E, about: 'Runs the program and keeps what it prints', run: wrap(brainfuck) },
  { id: 'rot8000', label: 'ROT8000', group: G, kind: E, noRepeat: true, about: 'ROT13 for all of Unicode', run: wrap(rot8000) },
  { id: 'zalgo', label: 'Zalgo', group: G, kind: E, about: 'Strips stacked combining marks', run: wrap(zalgo) },
  { id: 'zeroWidth', label: 'Zero-width characters', group: G, kind: E, about: 'Invisible characters as bits', run: wrap(zeroWidth) },
  { id: 'upsideDown', label: 'Upside-down text', group: G, kind: E, about: '˙ʇxǝʇ uʍop-ǝpᴉsdn', run: wrap(upsideDown) },
  { id: 'unary', label: 'Chuck Norris unary', group: G, kind: E, about: '0 0 00 0000 … (7-bit)', run: wrap(unary) },
]
