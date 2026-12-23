import { describe, expect, it } from 'vitest'
import { fingerprint, looksLikeId } from './fingerprint'

const vig = (text: string, key: string, restartAt?: RegExp) => {
  const parts = restartAt ? text.split(restartAt) : [text]
  return parts
    .map((p) => {
      let i = 0
      return p.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + key.charCodeAt(i++ % key.length) - 97) % 26) + 97))
    })
    .join('\n')
}

const PROSE =
  'the lighthouse keeper wrote letters every winter to a sister he had not seen in thirty years and never once sent them ' +
  'because the boat that carried the mail came only in spring and by then he always thought the words sounded foolish'

const LINES = [
  'the baker on our street opens before the sun comes up',
  'my grandmother kept every receipt in a biscuit tin under the stairs',
  'nobody noticed that the clock in the hall had stopped at seven',
  'we walked along the river until the path turned into mud',
  'the cat sleeps on the warm side of the laptop all afternoon',
  'there was a smell of rain and cut grass when we opened the window',
  'he forgot the umbrella again and came home soaked to the bone',
  'the old radio only plays one station and it is mostly static',
]

describe('fingerprint', () => {
  it('plain English has a natural IoC and claims no key', () => {
    const fp = fingerprint(PROSE)
    expect(fp.ioc!).toBeGreaterThan(0.058)
    expect(fp.notes.join(' ')).not.toMatch(/likely a key/)
  })

  it('finds the key length of a running Vigenère', () => {
    const fp = fingerprint(vig(PROSE, 'harbor'))
    expect(fp.ioc!).toBeLessThan(0.052)
    expect(fp.periods!.continuous[0].period).toBe(6)
    expect(fp.notes.join(' ')).toMatch(/key of length 6/)
  })

  it('finds a key that restarts at every line, which the running view misses', () => {
    const fp = fingerprint(vig(LINES.join('\n'), 'quiet', /\n/))
    expect(fp.periods!.restartPerLine![0].period).toBe(5)
    expect(fp.notes.join(' ')).toMatch(/period 5, with the key restarting at every line/)
  })

  it('random letters never get a "likely key"', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    for (let t = 0; t < 20; t++) {
      const s = Array.from({ length: 60 + t * 10 }, (_, i) => (i % 6 === 5 ? ' ' : String.fromCharCode(97 + Math.floor(rnd() * 26)))).join('')
      expect(fingerprint(s).notes.join(' ')).not.toMatch(/likely a key/)
    }
  })

  it('reads case bits per letter, but not inside a Base64 blob', () => {
    expect(fingerprint('we jUst HAD sucH a NiCE dAy oUt').casePattern?.kind).toBe('per-letter')
    expect(fingerprint('R3VyIHhyZ2d5ciB2ZiBvYnZ5dmF0LCBwYnpyIHFiamEgc2JlIGdybg==').casePattern).toBeUndefined()
  })

  it('names a two-symbol code and the alphabets an input fits', () => {
    const fp = fingerprint('01001000 01101001')
    expect(fp.symbols).toBe('01')
    expect(fp.fitsAlphabet).toContain('binary')
    expect(fingerprint('48 65 6c 6c 6f').fitsAlphabet).toContain('hex')
  })

  it('says "only moved" when the letters are English but the order is not', () => {
    const rails = (s: string, k: number) => {
      const rows = Array.from({ length: k }, () => '')
      let r = 0
      let d = 1
      for (const c of s) {
        rows[r] += c
        if (r + d < 0 || r + d >= k) d = -d
        r += d
      }
      return rows.join('')
    }
    expect(fingerprint(rails(PROSE, 3)).notes.join(' ')).toMatch(/only moved/)
    expect(fingerprint(vig(PROSE, 'harbor')).notes.join(' ')).not.toMatch(/only moved/)
  })

  it('spots letter-position numbers', () => {
    expect(fingerprint('20-8-5 7-1-18-4-5-14').notes.join(' ')).toMatch(/A1Z26/)
    expect(fingerprint('72 101 108 108 111').notes.join(' ')).not.toMatch(/A1Z26/)
  })

  it('counts repeated line starts', () => {
    const fp = fingerprint('across one\nacross two\ndown three\nacross four')
    expect(fp.repeatedLineStarts[0]).toEqual({ word: 'across', times: 3 })
  })

  it('labels IDs, and leaves words and phrases alone', () => {
    for (const id of ['dQw4w9WgXcQ', 'jNQXAC9IVRw', '9bZkp7q19f0']) expect(looksLikeId(id)).toMatch(/YouTube/)
    expect(looksLikeId('X4F9-K2LM-PQ7R')).toMatch(/dash-grouped/)
    expect(looksLikeId('ABCDE-12345-FGHIJ-67890-KLMNO')).toMatch(/dash-grouped/)
    expect(looksLikeId('3f2b8c1e-9a4d-4e7b-b1c2-5d6e7f8a9b0c')).toMatch(/UUID/)
    expect(looksLikeId('d41d8cd98f00b204e9800998ecf8427e')).toMatch(/MD5/)
    for (const no of ['programming', 'Programming', 'HelloWorldX', 'well-done-team', 'THIS-IS-COOL', 'call-me-at-5555', 'uryyb jbeyq', '48656c6c6f20776f726c64'])
      expect(looksLikeId(no)).toBeNull()
  })
})

describe('spaceOut', () => {
  it('puts spaces back into run-on text and leaves junk alone', async () => {
    const { spaceOut } = await import('./score')
    expect(spaceOut('Iwillmeetyouatthestationtomorrow.')).toBe('I will meet you at the station tomorrow.')
    expect(spaceOut('qzxkvjwpmfhgtlnbrdscqwe')).toBe('qzxkvjwpmfhgtlnbrdscqwe')
  })
})
