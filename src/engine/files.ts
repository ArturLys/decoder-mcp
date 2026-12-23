// Text hidden in files: data appended after an image ends (an RTF note after a JPEG, a ZIP after a PNG),
// comments and text chunks, and readable strings. What it finds goes through the decoder like any input.
import { unzipSync } from 'fflate'

export interface Found {
  /** where it came from: "after the JPEG ends", "PNG text chunk 'Comment'" … */
  where: string
  text: string
}

const latin1 = (b: Uint8Array) => {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return s
}
const utf8 = (b: Uint8Array) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return latin1(b)
  }
}

/** Plain text out of RTF: drop the header groups and control words, keep the words and line breaks. */
export function rtfToText(rtf: string): string {
  let s = rtf
  // groups that hold no text: font and colour tables, {\*\…} destinations, stylesheets, info
  for (let i = 0; i < 5; i++) s = s.replace(/\{\\(?:\*|fonttbl|colortbl|stylesheet|info|expandedcolortbl)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '')
  s = s
    .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(Number(n) < 0 ? Number(n) + 65536 : Number(n)))
    .replace(/\\(par|line)\b ?/g, '\n')
    .replace(/\\tab\b ?/g, '\t')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/\\([{}\\])/g, '$1')
    .replace(/[{}]/g, '')
  return s.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim()
}

/** Whatever bytes are: RTF, a ZIP of files, or text. */
function readBlob(b: Uint8Array, where: string): Found[] {
  if (b.length === 0) return []
  const head = latin1(b.subarray(0, 8))
  if (head.startsWith('{\\rtf')) return [{ where: `${where} (RTF)`, text: rtfToText(utf8(b)) }]
  if (head.startsWith('PK\x03\x04')) {
    try {
      const files = unzipSync(b)
      return Object.entries(files).flatMap(([name, data]) => readBlob(data, `${where}, ZIP file "${name}"`))
    } catch {
      return [{ where: `${where} (a ZIP that wouldn't open)`, text: '' }]
    }
  }
  if (b[0] === 0xff && b[1] === 0xd8) return [{ where: `${where}: another JPEG image`, text: '' }]
  if (head.startsWith('\x89PNG')) return [{ where: `${where}: another PNG image`, text: '' }]
  const t = utf8(b).replace(/\0+$/g, '')
  // mostly printable: it's text; otherwise list the readable runs
  const printable = [...t].filter((c) => c >= ' ' || c === '\n' || c === '\t').length / Math.max(1, [...t].length)
  if (printable > 0.9) return [{ where, text: t.trim() }]
  const runs = latin1(b).match(/[\x20-\x7e]{6,}/g) || []
  return runs.length ? [{ where: `${where} (readable strings)`, text: runs.join('\n') }] : []
}

/** Where a JPEG's image really ends: walk the segments, then the scan data, to the first real EOI. */
function jpegEnd(b: Uint8Array, found: Found[]): number {
  let i = 2
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return -1
    const m = b[i + 1]
    if (m === 0xd9) return i + 2
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) {
      i += m === 0xff ? 1 : 2
      continue
    }
    const len = (b[i + 2] << 8) | b[i + 3]
    const body = b.subarray(i + 4, i + 2 + len)
    if (m === 0xfe) found.push({ where: 'JPEG comment', text: utf8(body).trim() })
    if (m === 0xe1) {
      // EXIF / XMP: keep their readable strings (descriptions, user comments, XMP text)
      // only runs that read like words: thumbnails and Huffman tables leave "cdefghijstuvwxyz" soup here
      const runs = (latin1(body).match(/[\x20-\x7e]{8,}/g) || []).filter(
        (r) => /[a-z]{3,} [a-z]{2,}/i.test(r) && !/cdefgh|stuvwx|CDEFGH|bplist|^(Exif|http:\/\/ns\.adobe\.com|<\?xpacket)/.test(r),
      )
      if (runs.length) found.push({ where: 'EXIF/XMP strings', text: runs.join('\n') })
    }
    i += 2 + len
    if (m === 0xda) {
      // entropy-coded data: a 0xFF is followed by 00 or a restart marker, until the real end marker
      for (; i + 1 < b.length; i++) if (b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)) break
    }
  }
  return -1
}

/** PNG: walk the chunks; text chunks are kept, and anything after IEND is appended data. */
function pngEnd(b: Uint8Array, found: Found[]): number {
  let i = 8
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
    const type = latin1(b.subarray(i + 4, i + 8))
    const data = b.subarray(i + 8, i + 8 + len)
    if (type === 'tEXt' || type === 'iTXt') {
      const nul = data.indexOf(0)
      const key = latin1(data.subarray(0, nul))
      const value = type === 'tEXt' ? latin1(data.subarray(nul + 1)) : utf8(data.subarray(data.indexOf(0, nul + 3) + 1).subarray(data.subarray(nul + 3).indexOf(0) + 1))
      found.push({ where: `PNG text chunk "${key}"`, text: value.trim() })
    }
    i += 12 + len
    if (type === 'IEND') return i
  }
  return -1
}

/** Everything readable hidden in a file's bytes, most likely first. */
export function hiddenInFile(b: Uint8Array): { kind: string; found: Found[] } {
  const found: Found[] = []
  let kind = 'unknown file'
  let end = -1
  if (b[0] === 0xff && b[1] === 0xd8) {
    kind = 'JPEG image'
    end = jpegEnd(b, found)
  } else if (latin1(b.subarray(0, 8)) === '\x89PNG\r\n\x1a\n') {
    kind = 'PNG image'
    end = pngEnd(b, found)
  } else if (latin1(b.subarray(0, 4)) === 'GIF8') {
    kind = 'GIF image'
    end = b.lastIndexOf(0x3b) + 1
  } else {
    return { kind, found: readBlob(b, 'the file') }
  }
  // what comes after the image ends is the classic hiding place: put it first
  const after = end > 0 && end < b.length ? readBlob(b.subarray(end), `after the ${kind.split(' ')[0]} ends`) : []
  return { kind, found: [...after, ...found].filter((f) => f.text || /another|wouldn't/.test(f.where)) }
}
