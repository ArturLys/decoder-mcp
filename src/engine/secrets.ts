// Two CTF and puzzle regulars: bytes XORed with a key and written as hex or Base64, and Bacon's cipher, five
// two-way choices a letter, written as A/B, 0/1 or as capitals and small letters in an innocent text.
import { analyze } from './score'
import { base64, hex, type Ctx, type Out, type Transform } from './transforms'

// ---------- XOR ----------

/** Log-likelihood of a byte as a character of an English message; control and high bytes rule a key out. */
const BYTE = new Float32Array(256).fill(-8)
{
  const freq = [8.2, 1.5, 2.8, 4.3, 12.7, 2.2, 2, 6.1, 7, 0.15, 0.8, 4, 2.4, 6.7, 7.5, 1.9, 0.1, 6, 6.3, 9.1, 2.8, 1, 2.4, 0.15, 2, 0.07]
  for (let c = 32; c < 127; c++) BYTE[c] = -4.5
  freq.forEach((f, i) => ((BYTE[97 + i] = Math.log(f / 125)), (BYTE[65 + i] = Math.log(f / 2500))))
  BYTE[32] = Math.log(0.18)
  for (const c of ".,'!?") BYTE[c.charCodeAt(0)] = -4
  for (const c of '0123456789') BYTE[c.charCodeAt(0)] = -5
  for (const c of '"-:;()') BYTE[c.charCodeAt(0)] = -5.5
  for (const c of '\n\r\t') BYTE[c.charCodeAt(0)] = -6
}
const show = (key: number[]) => {
  const hexed = key.map((k) => k.toString(16).padStart(2, '0')).join('')
  return key.every((k) => k > 32 && k < 127) ? `key "${String.fromCharCode(...key)}" (0x${hexed})` : `key 0x${hexed}`
}

function xor(text: string, ctx: Ctx): Out[] {
  if ((ctx.depth ?? 0) > 2) return []
  const outs: (Out & { s: number })[] = []
  for (const [id, label, bytes] of [['hex', 'Hex', hex(text)], ['base64', 'Base64', base64(text)]] as const) {
    if (!bytes || bytes.length < 6 || bytes.length > 20000) continue
    // bytes that read already aren't XORed (the decoders have them)
    if (bytes.every((b) => b < 128) && ctx.score(String.fromCharCode(...bytes)) > 0.3) continue
    const n = bytes.length
    const found: { key: number[]; fit: number }[] = []
    // one key byte, then repeating keys: each column of the text has its own byte, and needs a few of them
    for (let len = 1; len <= Math.min(ctx.num('maxKey'), Math.floor(n / 5)); len++) {
      const key: number[] = []
      let fit = 0
      for (let c = 0; c < len; c++) {
        let best = -Infinity
        let at = 0
        for (let k = 0; k < 256; k++) {
          let s = 0
          for (let i = c; i < n; i += len) s += BYTE[bytes[i] ^ k]
          if (s > best) (best = s), (at = k)
        }
        key.push(at)
        fit += best
      }
      if (len === 1 && key[0] === 0) continue
      const period = key.findIndex((_, p) => p > 0 && len % p === 0 && key.every((x, i) => x === key[i % p]))
      if (period > 0) continue
      // a longer key always fits better: it pays for every byte (BIC)
      found.push({ key, fit: fit - 2.8 * len })
    }
    found.sort((a, b) => b.fit - a.fit)
    for (const { key } of found.slice(0, 3)) {
      const raw = bytes.map((b, i) => b ^ key[i % key.length])
      if (raw.some((b) => (b < 32 && b !== 10 && b !== 13 && b !== 9) || b > 126)) continue
      const t = String.fromCharCode(...raw)
      outs.push({ text: t, s: ctx.score(t), steps: [{ id, label }, { id: 'xor', label: 'XOR', detail: show(key) }], freedom: key.length, keys: 2.4 * key.length })
    }
  }
  return outs.sort((a, b) => b.s - a.s).slice(0, 2).map(({ s: _s, ...o }) => o)
}

// ---------- Bacon ----------

const ABC26 = 'abcdefghijklmnopqrstuvwxyz'
const ABC24 = 'abcdefghiklmnopqrstuwxyz' // Bacon's own: i = j, u = v

function readBits(groups: string[], one: string, abc: string): string | null {
  let out = ''
  for (const g of groups) {
    let v = 0
    for (const c of g) v = v * 2 + (c === one ? 1 : 0)
    if (v >= abc.length) return null
    out += abc[v]
  }
  return out
}

function bacon(text: string): Out[] {
  const t = text.trim()
  const symbols = [...new Set(t.replace(/[\s/|]/g, ''))]
  const outs: Out[] = []
  /** `words` = the bits of each word, when the text marks where words end */
  const tryAll = (words: string[], how: string, cost: number, symbolsOf: [string, string]) => {
    const readings: { text: string; score: number; detail: string }[] = []
    for (const [abc, name] of [[ABC26, '26 letters'], [ABC24, '24 letters, i = j and u = v']] as const)
      for (const one of symbolsOf) {
        const read = words.map((w) => readBits(w.match(/.{5}/gs) ?? [], one, abc))
        if (read.some((r) => r === null)) continue
        const s = read.join(' ')
        readings.push({ text: s, score: analyze(s).score, detail: `${how}, ${name}` })
      }
    readings.sort((a, b) => b.score - a.score)
    for (const r of readings.slice(0, 2)) outs.push({ text: r.text, detail: r.detail, keys: 0.6, cost })
  }
  if (symbols.length === 2 && !symbols.some((c) => /[.\-]/.test(c))) {
    const bits = t.replace(/[\s/|]/g, '')
    if (bits.length >= 15 && bits.length % 5 === 0) {
      const words = t.split(/\s*[/|]\s*|\s{2,}|\n/).map((w) => w.replace(/\s/g, ''))
      const spaced = words.length > 1 && words.every((w) => w.length && w.length % 5 === 0)
      tryAll(spaced ? words : [bits], `${symbols.join('/')} in fives`, 0, symbols.sort() as [string, string])
    }
  } else {
    // capitals and small letters of a cover text; what is left over at the end is padding
    const letters = t.replace(/[^A-Za-z]/g, '')
    const upper = letters.replace(/[^A-Z]/g, '').length / Math.max(1, letters.length)
    if (letters.length < 25 || upper < 0.12 || upper > 0.75 || !/\s/.test(t) || !/[a-z][A-Z]/.test(t)) return outs
    // the cover is a text somebody wrote: junk with mixed case is just junk
    if (analyze(t.toLowerCase()).score < 0.5) return outs
    const bits = letters.replace(/[a-z]/g, 'a').replace(/[A-Z]/g, 'b')
    tryAll([bits.slice(0, bits.length - (bits.length % 5))], 'capitals and small letters in fives', 0.02, ['a', 'b'])
  }
  return outs
}

export const SECRETS: Transform[] = [
  {
    id: 'xor', label: 'XOR', group: 'Ciphers', kind: 'cipher', noRepeat: true, run: xor,
    about: 'Hex or Base64 of bytes XORed with one byte or a short repeating key',
    params: [{ key: 'maxKey', label: 'Longest key (bytes)', default: 12, min: 1, max: 40 }],
  },
  { id: 'bacon', label: 'Bacon', group: 'Ciphers', kind: 'encoding', about: 'Five A/B (or 0/1, or capitals and small letters) a letter, both alphabets', run: (t) => bacon(t) },
]
