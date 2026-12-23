import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { hiddenInFile, rtfToText } from './files'
import { search } from './search'

// smallest JPEG-shaped bytes: SOI, a comment, a scan with a stuffed 0xFF, EOI
const jpeg = (comment = '') => {
  const com = comment ? [0xff, 0xfe, 0, comment.length + 2, ...Buffer.from(comment)] : []
  return new Uint8Array([0xff, 0xd8, ...com, 0xff, 0xda, 0, 2, 0x12, 0xff, 0x00, 0x34, 0xff, 0xd9])
}
const png = (key: string, value: string) => {
  const chunk = (type: string, data: number[]) => [...[0, 0, 0, data.length], ...Buffer.from(type), ...data, 0, 0, 0, 0]
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('tEXt', [...Buffer.from(key), 0, ...Buffer.from(value)]), ...chunk('IEND', [])])
}
const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]))
const RTF = '{\\rtf1\\ansi{\\fonttbl\\f0\\fswiss Helvetica;}{\\colortbl;\\red255\\green255\\blue255;}\\f0\\fs24 meet at the old mill\\par at noon}'

describe('files', () => {
  it('reads an RTF note stuck after a JPEG ends', () => {
    const r = hiddenInFile(join(jpeg(), Buffer.from(RTF)))
    expect(r.kind).toBe('JPEG image')
    expect(r.found[0].where).toMatch(/after the JPEG ends/)
    expect(r.found[0].text).toBe('meet at the old mill\nat noon')
  })
  it('keeps JPEG comments and PNG text chunks', () => {
    expect(hiddenInFile(jpeg('look under the stairs')).found.map((f) => f.text)).toContain('look under the stairs')
    expect(hiddenInFile(png('Comment', 'the key is blue')).found[0]).toEqual({ where: 'PNG text chunk "Comment"', text: 'the key is blue' })
  })
  it('opens a ZIP appended to an image', () => {
    const zip = zipSync({ 'note.txt': Buffer.from('second drawer on the left') })
    const r = hiddenInFile(join(png('Software', 'x'), zip))
    expect(r.found[0]).toMatchObject({ text: 'second drawer on the left' })
    expect(r.found[0].where).toMatch(/ZIP file "note.txt"/)
  })
  it('a plain image hides nothing', () => {
    expect(hiddenInFile(jpeg()).found).toEqual([])
  })
  it('turns RTF into its words', () => {
    expect(rtfToText(RTF)).toBe('meet at the old mill\nat noon')
  })
})

describe('restarting key with headings and a dropped letter', () => {
  it('leaves headings alone and realigns a line that lost its first letter', async () => {
    const L = 'abcdefghijklmnopqrstuvwxyz'
    const key = 'castle'
    const enc = (t: string) => {
      let i = 0
      return [...t].map((c) => (L.includes(c) ? L[(L.indexOf(c) + L.indexOf(key[i++ % key.length])) % 26] : c)).join('')
    }
    const plain = ['bring two blankets for the trip', 'the cabin gets cold after midnight', 'we will leave before the sun comes up', 'call me if the car will not start']
    // line 3 lost its first letter after it was enciphered
    const cipher = plain.map((l, i) => `${i + 1} - ${i === 2 ? enc(l).slice(1) : enc(l)}`)
    const input = ['Clues', ...cipher].join('\n')
    const r = await search(input, { lang: 'auto', budgetMs: 5000, maxDepth: 3, deep: false })
    const want = ['Clues', ...plain.map((l, i) => `${i + 1} - ${i === 2 ? l.slice(1) : l}`)].join('\n')
    expect(r.candidates[0].text).toBe(want)
  })
})
