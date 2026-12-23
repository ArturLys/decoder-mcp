import { describe, expect, it } from 'vitest'
import { apply, crib } from './bench'
import { fingerprint } from './fingerprint'
import { solveHomophonic, symbolsOf } from './homophonic'
import { identify } from './identify'
import { TRANSFORMS } from './transforms'
import { analyze } from './score'

const last = (input: string, steps: string) => {
  const r = apply(input, steps)
  return r.error ?? r.done[r.done.length - 1].text
}
const SMITHY = 'JAEIEXTOSTGPSACGREAMQWFKADPMQZV'
const K1 = 'EMUFPHZLRFAXYUSDJKZLDKRNSHGNFIVJYQTQUXQBQVYUVLLTREVJYQTMKYRDMFD'

describe('the bench', () => {
  it.each([
    ['LXFOPVEFRNHR', 'vigenere LEMON', 'ATTACKATDAWN'],
    ['WECRLTEERDSOEEFEAOCAIVDEN', 'rail 3', 'WEAREDISCOVEREDFLEEATONCE'],
    ['EVLNACDTESEAROFODEECWIREE', 'columnar ZEBRAS', 'WEAREDISCOVEREDFLEEATONCE'],
    ['UAEOLWRINS', 'bifid BGWKZQPNDSIOAXEFCLUMTHYVR 0', 'fleeatonce'],
    ['BMODZBXDNABEKUDMUIXMMOUVIF', 'playfair playfairexample', 'hidethegoldinthetrexestump'],
    ['IHHWVC SWFRCP', 'affine 5 8', 'AFFINE CIPHER'],
    ['olleh dlrow', 'words', 'hello world'],
    ['23 15 31 31 34', 'polybius', 'hello'],
    ['SMITHY', 'rot13 | caesar 13', 'SMITHY'],
    [SMITHY, 'vigenere AACYWTOG', 'JACKIEFISTERWHOAREYOUDREADNOUGH'],
    [K1, 'quagmire KRYPTOS PALIMPSEST', 'BETWEENSUBTLESHADINGANDTHEABSENCEOFLIGHTLIESTHENUANCEOFIQLUSION'],
    ['0f0a0204', 'xor 0x6966', 'flkb'],
    ['XQZ ZQX', 'sub XQZ=the', 'the eht'],
  ])('%s, %s', (input, steps, want) => expect(last(input, steps)).toBe(want))

  it('finds a missing number or key, and says what is wrong with a bad step', () => {
    expect(last('WECRLTEERDSOEEFEAOCAIVDEN', 'rail ?')).toBe('WEAREDISCOVEREDFLEEATONCE')
    expect(last('Wkh txlfn eurzq ira mxpsv ryhu wkh odcb grj', 'caesar')).toBe('The quick brown fox jumps over the lazy dog')
    expect(last('abc', 'caesar x')).toMatch(/needs a shift/)
    expect(last('abc', 'nonsense')).toMatch(/unknown step/)
  })

  it('a word you expect gives the key away', () => {
    const [top] = crib(SMITHY, 'who are you')
    expect([top.how, top.key, top.text]).toEqual(['Vigenère', 'AACYWTOG', 'jackiefisterwhoareyoudreadnough'])
    expect(top.worth).toBeGreaterThan(2)
    // a word that isn't there stays in the noise
    expect(crib(SMITHY, 'elephants')[0]?.worth ?? 0).toBeLessThan(2)
    const hex = [...'the flag is flag{small_steps}'].map((c, i) => (c.charCodeAt(0) ^ [0x13, 0xf7, 0x5a][i % 3]).toString(16).padStart(2, '0')).join('')
    expect(crib(hex, 'flag{')[0].text).toBe('the flag is flag{small_steps}')
  })
})

describe('what it looks like', () => {
  const first = (t: string) => identify(t, fingerprint(t)).guesses[0]?.name ?? ''
  it.each([
    ['ENDYAHROHNLSRHEOCPTEOIBIDYSHNAIACHTNREYULDSLLSLLNOHSNOSMRWXMNETPRNGATIHNRARPESLNNELEBLPIIACAE', /Transposition/],
    ['OCOYFOLBVNPIASAKOPVYGESKOVMUFGUWMLNOOEDRNCFORSOCVMTUUTYERPFOLBVNPIASAKOPVIVKYEOCNKOCCARICVVLTS', /Playfair/],
    ['109 182 6 11 88 214 74 77 153 177 109 195 76 37 188 166 188 73 109 158', /Book cipher/],
    ['8 5 12 12 15 23 15 18 12 4', /Letters by number/],
    ['DGXAFXGADGFAXGDFGXADFGAXDGFAXDGXAFGXADFGX', /ADFGX/],
    ['aGVsbG8gd29ybGQsIGhvdyBhcmUgeW91', /Base64 of readable text/],
    ['Wkh txlfn eurzq ira mxpsv ryhu wkh odcb grj dqg uxqv dzdb iurp wkh kxqwhuv lq wkh irjjb pruqlqj zrrgv', /Caesar shift 3/],
  ])('%s', (t, want) => expect(first(t)).toMatch(want))
  it('says nothing about plain text being a cipher with a key', () => expect(first('Meet me at the old mill when the sun goes down, and bring the letters with you.')).not.toMatch(/key|Playfair/))
})

describe('keyless solvers for the famous ones', () => {
  it('several symbols per letter', () => {
    const plain = 'thelighthousekeeperwroteeverydayinasmallbluebookaboutthewindandthebirdsandtheshipsthatpassedinthenightandoncealettercameinabottlefromacaptainwhohadbeenlostatseaforthreeyearsandstillrememberedthelightthatguidedhimhomebeforethestormtookhissailsandthelastofhiscrew'
    const kinds: Record<string, number> = { e: 5, t: 4, a: 4, o: 3, i: 3, n: 3, s: 3, h: 3, r: 2, d: 2, l: 2 }
    let seed = 5
    const ids = [...plain].map((c) => 10 * (c.charCodeAt(0) - 96) + ((seed = (seed * 48271) % 2147483647) % (kinds[c] ?? 1)))
    const s = symbolsOf(ids.join(' '))!
    const got = solveHomophonic(s.ids, s.count, 3000).plain
    expect([...plain].filter((c, i) => c === got[i]).length / plain.length).toBeGreaterThan(0.9)
  }, 15000)

  it('Playfair, in a second or two', () => {
    const plain =
      'theoldhouseattheendofthelanehadbeenemptyforyearsandthechildrenofthevilagetoldeachotherstoriesaboutthelightsthatmovedbehinditswindowsatnightoneautumneveningtwobrothersclimbedoverthewalandwalkedupthepathbetweentheapletreestheyfoundthedoropenafiremadeupinthekitchenandatablelaidforthreewithsoupstilhotintheplatesnobodyansweredwhentheycaledsotheysatdownandatehalfofitandwenthomeandtoldnobody'.replace(/(..)/g, (p) => (p[0] === p[1] ? `${p[0]}x` : p))
    const sq = 'lanterbcdfghikmopqsuvwxyz'
    const text = plain.slice(0, plain.length & ~1).replace(/../g, (p) => {
      const [a, b] = [sq.indexOf(p[0]), sq.indexOf(p[1])]
      const [ra, ca, rb, cb] = [Math.floor(a / 5), a % 5, Math.floor(b / 5), b % 5]
      return ra === rb ? sq[ra * 5 + ((ca + 1) % 5)] + sq[rb * 5 + ((cb + 1) % 5)] : ca === cb ? sq[((ra + 1) % 5) * 5 + ca] + sq[((rb + 1) % 5) * 5 + cb] : sq[ra * 5 + cb] + sq[rb * 5 + ca]
    })
    expect(apply(text, 'playfair lantern').done[0].text).toBe(plain.slice(0, plain.length & ~1))
    const t = TRANSFORMS.find((x) => x.id === 'playfair')!
    const [o] = t.run(text, { score: (x) => analyze(x, 'auto').score, deep: true, num: (k) => ({ restarts: 60, restartsDeep: 60, steps: 100000, temp: 20 })[k] ?? 1, depth: 0, clean: true, msLeft: 30000 })
    expect(o.text.slice(0, 40)).toBe(plain.slice(0, 40))
  }, 25000)
})
