import { describe, expect, it } from 'vitest'
import { analyze } from './score'
import { TRANSFORMS, type Ctx } from './transforms'

const run = (id: string, text: string, over: Partial<Ctx> = {}) => {
  const t = TRANSFORMS.find((x) => x.id === id)!
  const num = (k: string) => t.params?.find((p) => p.key === k)?.default ?? 0
  return t.run(text, { score: (s) => analyze(s, 'auto').score, deep: false, num, depth: 0, clean: true, msLeft: 2000, ...over }).map((o) => o.text)
}

describe('codes people make for fun', () => {
  const cases: [string, string, string, string][] = [
    ['fancy', 'script letters', '𝓚𝓮𝓮𝓹 𝓽𝓱𝓲𝓼 𝓼𝓮𝓬𝓻𝓮𝓽', 'Keep this secret'],
    ['fancy', 'circles', 'Ⓕⓔⓔⓓ ⓣⓗⓔ ⓕⓘⓢⓗ', 'Feed the fish'],
    ['fancy', 'flag letters', '🇭 🇮 🇩   🇹 🇭 🇪   🇲 🇦 🇵', 'HID THE MAP'],
    ['fancy', 'small capitals', 'ʏᴏᴜʀ ʙʀᴏᴛʜᴇʀ', 'your brother'],
    ['fancy', 'letters borrowed from Cyrillic', 'Feеd the fіsh', 'Feed the fish'],
    ['fancy', 'invisible tags', 'hello\u{1F600}' + [...'the red door'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join(''), 'the red door'],
    ['runes', 'runes', 'ᛞᚨᚾᚲᛖ ᛚᛁᚲᛖ ᛏᚺᛖ ᚠᛚᛟᛟᚱ ᛁᛊ ᛚᚨᚹᚨ', 'dance like the floor is lava'],
    ['spaced', 'one letter at a time', 'W e   s a i l   a t   d a w n', 'We sail at dawn'],
    ['pigLatin', 'Pig Latin', 'Eetmay emay underway ethay oldway idgebray.', 'Meet me under the old bridge.'],
    ['stuffed', 'Ubbi Dubbi', 'Ubopuben thube wubindubow bubefuborube thube stuborm.', 'Open the window before the storm.'],
    ['stuffed', 'rövarspråket', 'Nonobobodody exoxpopecoctotsos tothohe tothohirordod gogoosose.', 'Nobody expects the third goose.'],
    ['stuffed', 'jeringonza', 'Meepeet mepe upundeper thepe opold bripidgepe.', 'Meet me under the old bridge.'],
    ['stuffed', 'the salty tongue', 'Присивесет, касак деселаса?', 'Привет, как дела?'],
    ['noVowels', 'starred vowels', 'N*b*dy *xp*cts th* th*rd g**s*.', 'Nobody expects the third goose.'],
    ['countingWords', 'numbers in words', 'twofive onefive / twenty-one', '25 15 / 21'],
    ['countingWords', 'twenty five is one number too', 'twenty five one twenty', '25 1 20'],
    ['countingWords', 'numbers in Ukrainian', "двадцять вісім п'ять", '20 8 5'],
    ['oddNumbers', 'atoms', '6 8 8 19 53 99', 'cookies'],
    ['oddNumbers', 'primes', '41 11 11 71', 'meet'],
    ['oddNumbers', 'sevenths', '91 35 35 140', 'meet'],
    ['smallBases', 'base 3', '111 012 012 202', '13 5 5 20'],
    ['smallBases', 'five bits', '01101 00101 00101 10100', '13 5 5 20'],
    ['twoWords', 'said out loud', 'dah-dah dit / dah', '-- . / -'],
    ['twoWords', 'cats and dogs', 'dog-dog cat cat dog / cat-dog dog', '-- . . - / .- -'],
    ['twoWords', 'cats and dogs as bits', [...'01101000 01101001'.replace(' ', '')].map((b) => (b === '0' ? 'meow' : 'woof')).join(' '), '0110100001101001'],
    ['dna', 'two bits a base', 'CGGACGGCAGACCGTC', 'hi!m'],
    ['leet', 'letters drawn with strokes', '|\\/|337 |\\/|3 47 7|-|3 |)00r', 'meet me at the door'],
    ['swapPairs', 'neighbours swapped', 'pOnet ehw niod', 'Open the windo'],
    ['everyChar', 'filler between the letters', 'Mxeqeztj kmvew pubnmdxeqrz jtkhvew', 'Meet me under the'],
    ['route', 'a spiral', 'nobodythoxxxxxxxsisexpectoxxxerthegd', 'nobodyexpectsthethirdgoose'],
    ['vowelShift', 'vowels moved on', 'Kiip thos sicrit antol Sandey.', 'Keep this secret until Sunday.'],
    ['gronsfeld', 'a number for a key', 'Akf fpcbak opba kjb mdwxylun odu.', 'The wizard lost his favorite hat.'],
    ['gronsfeld', 'a date for a key', 'Feoef ursg xig guxwt mt nbej.', 'Dance like the floor is lava.'],
  ]
  it.each(cases)('%s: %s', (id, _name, input, want) => {
    const low = (s: string) => s.toLowerCase()
    expect(run(id, input).map(low)).toContain(low(want))
  })

  it('missing vowels: several words fit, all of the good ones are offered', () => {
    const r = run('noVowels', 'Nbdy xpcts th thrd gs.')
    expect(r).toContain('Nobody expects the third goose.')
    expect(r.length).toBeGreaterThan(5)
  })

  it('glued digits are never tens', () => {
    expect(run('countingWords', 'twozero eight five / one two')).toEqual(['20 8 5 / 1 2'])
  })

  it('a word with two readings brings both', () => {
    const r = run('pigLatin', 'Ooklay underway ethay elcomeway atmay odaytay.')
    expect(r.slice(0, 2).sort()).toEqual(['Look under the welcome atm today.', 'Look under the welcome mat today.'])
  })

  it('says nothing about a text that is not in its shape', () => {
    const plain = ['Running late, save me a seat!', 'Зустрінемось біля старого мосту о п’ятій.', 'We will stay in the bay all day, okay?', 'The code is 4823, call me at 9:45.', 'Attack at dawn', 'qzxkvjwpmfhgtlnbrdsc wpxl', 'two or three of us']
    const strict = ['fancy', 'runes', 'spaced', 'pigLatin', 'stuffed', 'noVowels', 'countingWords', 'oddNumbers', 'smallBases', 'twoWords', 'dna', 'leet', 'everyChar']
    for (const p of plain) for (const id of strict) if (!(id === 'everyChar' && p.startsWith('qz'))) expect(run(id, p), `${id} on "${p}"`).toEqual([])
  })
})
