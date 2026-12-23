// Codes people make for fun: letters in costume (𝓯𝓪𝓷𝓬𝔂, Ⓒⓘⓡⓒⓛⓔⓢ, 🇫🇱🇦🇬🇸, runes, invisible tags), spoken games
// (Pig Latin, Ubbi Dubbi, rövarspråket, jeringonza), messages without their vowels, numbers written as words, any
// two words as bits or Morse, letters as atoms, primes or remainders, DNA. A person sees at a glance which one it
// is, so each of these only speaks up when the text has exactly its shape; none of them searches.
import { knownLogP } from './flow'
import { keyWords } from './score'
import { numberWords } from './text'
import { bytesToTexts, type Ctx, type Out, type Transform } from './transforms'
import { rewrite, sentences } from './words'

const E = 'encoding' as const
const G = 'Encodings' as const
const LAT = 'abcdefghijklmnopqrstuvwxyz'
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length

// ---------- letters in costume ----------

const SMALL_CAPS = new Map([...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡʏᴢ'].map((c, i) => [c, 'abcdefghijklmnopqrstuvwyz'[i]]))
// the sounds the runes stand for; k is also c, w also v, j also y (runes() sorts that out)
const RUNES: Record<string, string> = {
  ᚠ: 'f', ᚢ: 'u', ᚦ: 'th', ᚨ: 'a', ᚩ: 'o', ᚪ: 'a', ᚫ: 'ae', ᚱ: 'r', ᚲ: 'k', ᚳ: 'c', ᚷ: 'g', ᚹ: 'w', ᚺ: 'h', ᚻ: 'h', ᚾ: 'n', ᛁ: 'i', ᛃ: 'j', ᛄ: 'j', ᛇ: 'ei',
  ᛈ: 'p', ᛉ: 'z', ᛊ: 's', ᛋ: 's', ᛏ: 't', ᛒ: 'b', ᛖ: 'e', ᛗ: 'm', ᛚ: 'l', ᛜ: 'ng', ᛝ: 'ng', ᛞ: 'd', ᛟ: 'o', ᚣ: 'y', ᚥ: 'w', '᛫': ' ', '᛬': ' ', '᛭': ' ',
}
/** Cyrillic and Greek letters that pass for Latin ones, when they stand inside a Latin word. */
const TWINS = new Map([...'аеорсхуіјѕһԁԛԝАВЕКМНОРСТХУІЈЅαορνικΑΒΕΖΗΙΚΜΝΟΡΤΥΧ'].map((c, i) => [c, 'aeopcxyijshdqwABEKMHOPCTXYIJSaopvikABEZHIKMNOPTYX'[i]]))

function plainChar(c: string): string {
  const n = c.codePointAt(0)!
  if (n < 128) return c
  const block = (from: number) => (n >= from && n < from + 26 ? LAT[n - from] : null)
  // regional indicators (flags), white-on-black circles and squares (🅐 🅰)
  const b = block(0x1f1e6) ?? block(0x1f150) ?? block(0x1f170)
  if (b) return b.toUpperCase()
  const plain = SMALL_CAPS.get(c)
  if (plain) return plain
  const k = c.normalize('NFKC')
  return /^\(?[A-Za-z0-9]\)?$/.test(k) ? k.replace(/[()]/g, '') : c
}

/** "I   H I D   T H E" → "I HID THE": letters one by one, the wider gaps are the spaces. */
function together(t: string): string {
  const gaps = t.trim().split(/\s{2,}|\s*[/|]\s*/)
  const single = t.trim().split(/[\s/|]+/).every((w) => [...w].length === 1)
  return single && t.trim().length > 5 ? gaps.map((w) => w.replace(/\s/g, '')).join(' ') : t
}

function fancy(text: string): Out[] {
  if (/^[\x00-\x7f]*$/.test(text)) return []
  // tag characters: ASCII nobody can see, tucked behind an emoji or inside a sentence
  const tags = [...text].map((c) => c.codePointAt(0)!).filter((n) => n >= 0xe0020 && n < 0xe007f)
  if (tags.length >= 3) return [{ text: String.fromCharCode(...tags.map((n) => n - 0xe0000)), detail: 'invisible tag characters' }]
  let changed = 0
  let kept = 0
  let out = ''
  for (const c of text.replace(/[\ufe0e\ufe0f\u20e3]/g, '')) {
    const p = plainChar(c)
    if (p !== c) changed++
    else if (/[\p{L}\p{So}]/u.test(c)) kept++
    out += p
  }
  if (changed >= 3 && changed >= kept) return [{ text: together(out), detail: 'letters in another style' }]
  // a word in two scripts at once is a disguise; a Ukrainian word is just a Ukrainian word
  let fixed = 0
  const latin = count(text, /[a-z]/gi) > 0.8 * count(text, /\p{L}/gu)
  out = text.replace(/\p{L}+/gu, (w) => {
    if (!(/[a-z]/i.test(w) || (latin && w.length === 1)) || ![...w].some((c) => TWINS.has(c))) return w
    fixed++
    return [...w].map((c) => TWINS.get(c) ?? c).join('')
  })
  return fixed ? [{ text: out, detail: 'look-alike letters from other scripts' }] : []
}

/** Every way to write `w` with some of its letters swapped for what they can also stand for. */
function variants(w: string, also: Record<string, string[]>, max = 64): string[] {
  let all = ['']
  for (const c of w) {
    const to = [c, ...(also[c] ?? [])]
    all = all.length * to.length > max ? all.map((a) => a + c) : all.flatMap((a) => to.map((x) => a + x))
  }
  return all
}

function runes(text: string): Out[] {
  if (count(text, /[ᚠ-᛭]/gu) < 4) return []
  const t = [...text].map((c) => RUNES[c] ?? c).join('').replace(/ {2,}/g, ' ')
  const words = t.toLowerCase().match(/[a-z]+/g) ?? []
  const options = words.map((w) => known(variants(w, { k: ['c', 'ck', 'q'], j: ['y'], w: ['v'], u: ['v'], i: ['y'] })))
  if (words.length < 2 || options.filter((o) => o.length).length < words.length * 0.6) return [{ text: t }]
  return read(options.map((o, i) => (o.length ? o : [words[i]])), (s) => rewrite(t, s))
}

function spaced(text: string): Out[] {
  const t = together(text)
  return t !== text && count(t, /\p{L}/gu) >= 6 && t.length > 5 ? [{ text: t }] : []
}

// ---------- spoken games ----------

/** The real words among `list`, commonest first. */
const known = (list: string[]) =>
  [...new Set(list)].filter((w) => knownLogP(w) !== undefined && (w.length > 1 || w === 'a' || w === 'i')).sort((a, b) => knownLogP(b)! - knownLogP(a)!)

/** The sentence these words make, and the next few: "atmay" is "mat" and "atm", and only a clear winner is sure. */
const read = (options: string[][], write: (picks: string[]) => string, detail?: string): Out[] =>
  sentences(options, 4).map((s, i) => ({ text: write(s), detail, keys: 0.3 * options.length, leaf: i > 0 }))

function pigLatin(text: string): Out[] {
  const words = text.toLowerCase().match(/[a-z']+/g) ?? []
  if (words.length < 3 || words.filter((w) => /..ay$/.test(w)).length < words.length * 0.9) return []
  const options = words.map((w) => {
    if (!/..ay$/.test(w)) return [w]
    const stem = w.slice(0, -2)
    const reads: string[] = []
    // the letters moved to the back: none to four consonants ("idgebr" → "bridge"), "qu" as one
    for (let k = 1; k <= Math.min(4, stem.length - 1); k++) if (/^(?:[^aeiou]*qu|[^aeiou]+)$/.test(stem.slice(-k))) reads.push(stem.slice(-k) + stem.slice(0, -k))
    // words starting with a vowel: way, yay, hay or ay
    if (/^[aeiou]/.test(stem)) reads.push(stem, ...(/[wyh]$/.test(stem) ? [stem.slice(0, -1)] : []))
    const real = known(reads)
    return real.length ? real : reads.slice(0, 1).concat(w).slice(0, 1)
  })
  return read(options, (s) => rewrite(text, s, /[a-z']+/gi), 'Pig Latin')
}

const VOWEL = 'aeiouyäöüåæøáéíóúàèìòùâêîôûаеёиоуыэюяіїє'
/** Games that stuff every syllable with the same sound. Taking it out has to work nearly everywhere, or it isn't one. */
function stuffed(text: string): Out[] {
  const low = text.toLowerCase()
  const letters = count(low, /\p{L}/gu)
  if (letters < 12) return []
  const outs: Out[] = []
  const syllables = (t: string) => count(t.toLowerCase(), new RegExp(`[${VOWEL}]+`, 'gu'))
  const keepCase = (from: RegExp, to: string) => text.replace(from, (m, ...g) => {
    const r = to.replace(/\$(\d)/g, (_, d) => g[Number(d) - 1] ?? '')
    return /^\p{Lu}/u.test(m) ? r[0].toUpperCase() + r.slice(1) : r
  })
  const offer = (re: RegExp, to: string, detail: string, units: (t: string) => number) => {
    const hits = count(low, re)
    if (hits < 4) return
    const t = keepCase(re, to)
    if (hits >= 0.75 * units(t)) outs.push({ text: t, detail })
  }
  // Ubbi Dubbi and its cousins: a sound before every vowel
  for (const x of ['ub', 'ob', 'op', 'ab', 'ib', 'ag', 'eg', 'egg', 'av', 'iz', 'idig', 'ithag', 'uthug', 'adag']) offer(new RegExp(`${x}([aeiouy]+)`, 'gi'), '$1', `"${x}" before every vowel`, syllables)
  // rövarspråket: every consonant twice with an o in the middle
  offer(/([bcdfghjklmnpqrstvwxzбвгґджзйклмнпрстфхцчшщ])[oо]\1/giu, '$1', 'rövarspråket: every consonant doubled around an o', (t) => count(t, /[bcdfghjklmnpqrstvwxzбвгґджзйклмнпрстфхцчшщ]/giu))
  // jeringonza, the salty tongue, B-Sprache: every vowel again after a p (с, b, f, …)
  for (const x of 'psfbgkvпсфкбг') offer(new RegExp(`([${VOWEL}]+)${x}\\1`, 'giu'), '$1', `every vowel repeated after "${x}"`, syllables)
  return outs
}

// ---------- vowels gone ----------

const VOWELS = /[aeiou]/g
interface Skeletons { bare: Map<string, string[]>; pattern: Map<string, string[]> }
let SKELETONS: Skeletons | null = null
/** Common words by their consonants ("cks" → cookies, cakes) and by consonants with the vowels' places kept. */
function skeletons(): Skeletons {
  if (SKELETONS) return SKELETONS
  const by = { bare: new Map<string, string[]>(), pattern: new Map<string, string[]>() }
  const words = keyWords('en', Infinity).filter((w) => /^[a-z]+$/.test(w) && knownLogP(w) !== undefined && (w.length > 1 || w === 'a' || w === 'i')).sort((a, b) => knownLogP(b)! - knownLogP(a)!)
  for (const w of new Set([...words, 'a', 'i']))
    for (const [map, key] of [[by.bare, w.replace(VOWELS, '')], [by.pattern, w.replace(VOWELS, '*')]] as const) {
      const l = map.get(key)
      if (!l) map.set(key, [w])
      else if (l.length < 40) l.push(w)
    }
  return (SKELETONS = by)
}
export const warmPlayful = () => void skeletons()

/** "Th cks r bhnd th rd", "Th* c**k**s", "Thi ciikiis" (one vowel for all): several words fit each skeleton, word
 *  order picks, and the runners-up go on the list. Letters that weren't given prove nothing, so they are paid back. */
function noVowels(text: string): Out[] {
  if (!/^[\x20-\x7e\s’]+$/.test(text)) return []
  const low = text.toLowerCase()
  const letters = count(low, /[a-z]/g)
  const vowels = low.match(VOWELS) ?? []
  const stars = low.match(/(?<=[a-z*_?#•-])[*_?#•-]|[*_?#•-](?=[a-z*_?#•-])/g) ?? []
  let words: string[]
  let map: Map<string, string[]>
  let re: RegExp
  let detail: string
  const [star] = stars
  if (star && stars.length >= 4 && !vowels.length && new Set(stars).size === 1) {
    re = new RegExp(`[a-z\\${star}]+`, 'gi')
    words = (low.match(re) ?? []).map((w) => w.replaceAll(star, '*'))
    ;[map, detail] = [skeletons().pattern, `every vowel written ${star}`]
  } else if (vowels[0] && vowels.length >= 6 && new Set(vowels).size === 1 && letters >= 16) {
    re = /[a-z]+/gi
    const [one] = vowels as [string]
    words = (low.match(re) ?? []).map((w) => w.replaceAll(one, '*'))
    ;[map, detail] = [skeletons().pattern, `every vowel written "${vowels[0]}"`]
  } else {
    re = /[a-z]+/gi
    words = low.match(re) ?? []
    // a vowel only as a whole word ("I", "a"), or as the first letter
    if (letters < 8 || words.some((w) => w.length > 1 && VOWELS.test(w.slice(1)) && !(VOWELS.lastIndex = 0)) || vowels.length > 0.2 * letters) return []
    VOWELS.lastIndex = 0
    ;[map, detail] = [skeletons().bare, 'the vowels were left out']
  }
  if (words.length < 3) return []
  const options = words.map((w) => {
    if (w === 'a' || w === 'i') return [w]
    const all = map.get(/^[aeiou]/.test(w) && map === skeletons().bare ? w.slice(1) : w) ?? []
    return /^[aeiou]/.test(w) && map === skeletons().bare ? all.filter((x) => x[0] === w[0]) : all
  })
  const found = options.filter((o) => o.length).length
  if (found < 0.8 * words.length) return []
  return sentences(options.map((o, i) => (o.length ? o : [words[i]])), 25).map((s, i) => {
    const t = rewrite(text, s, re)
    return { text: t, detail, guess: true, leaf: i > 2, keys: 1.415 * Math.max(0, count(t, /[a-z]/gi) - (letters - (detail.includes('written "') ? vowels.length : 0))), cost: 0.02 + 0.004 * Math.min(i, 20) }
  })
}

// ---------- numbers ----------

const COUNTING = [
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
  'нуль один два три чотири п’ять шість сім вісім дев’ять десять одинадцять дванадцять тринадцять чотирнадцять п’ятнадцять шістнадцять сімнадцять вісімнадцять дев’ятнадцять двадцять',
  'ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать двадцать',
  'null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig',
  'zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf vingt',
  'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte',
].map((l) => new Map(l.split(' ').map((w, i) => [w, i])))
'thirty forty fifty sixty seventy eighty ninety hundred'.split(' ').forEach((w, i) => COUNTING[0].set(w, 30 + 10 * i))
COUNTING[0].set('oh', 0)

/** "twofive onefive / two" → "25 15 / 2": numbers written out, glued or not. "twenty five" may be 25 or 20 5. */
function countingWords(text: string): Out[] {
  const t = text.toLowerCase().replace(/['`ʼ]/g, '’')
  const outs: Out[] = []
  for (const nums of COUNTING) {
    const names = [...nums.keys()].sort((a, b) => b.length - a.length)
    const one = names.join('|')
    const whole = new RegExp(`^(?:${one})+$`, 'u')
    const parts = t.match(/[\p{L}’]+(?:-[\p{L}’]+)*/gu) ?? []
    if (parts.length < 3 || !parts.every((p) => p.split('-').every((x) => whole.test(x)) || whole.test(p))) continue
    const value = (p: string) => {
      const v = (p.match(new RegExp(one, 'gu')) ?? []).map((x) => nums.get(x)!)
      return v.length === 2 && v[0] >= 20 && v[0] < 100 && v[0] % 10 === 0 && v[1] < 10 ? String(v[0] + v[1]) : v.join('')
    }
    // "one-two" is a word of two letters, "twenty-one" one number
    const digits = (text: string) => text.replace(/[\p{L}’]+(?:-[\p{L}’]+)*/gu, (p) => (/^\p{L}+-\p{L}+$/u.test(p) && (nums.get(p.split('-')[0]) ?? 0) < 20 ? p.split('-').map(value).join('-') : value(p)))
    outs.push({ text: digits(t), promising: true })
    // "twenty five" is one number as often as two
    const tens = t.replace(/[\p{L}’]+ (?=[\p{L}’]+)/gu, (p) => ((nums.get(p.trim()) ?? 0) >= 20 && (nums.get(p.trim()) ?? 0) < 100 ? `${p.trim()}-` : p))
    if (tens !== t && digits(tens) !== digits(t)) outs.push({ text: digits(tens), detail: 'tens and ones together', promising: true })
    break
  }
  return outs
}

const SYMBOLS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe ' +
  'Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ')
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97, 101]
const SLOTS = LAT + '0123456789 '
const inverse = (n: number, m: number) => {
  for (let x = 1; x < m; x++) if ((n * x) % m === 1) return x
  return 0
}

/** Numbers standing for letters some other way than A = 1: atoms, primes, multiples, remainders. */
function oddNumbers(text: string): Out[] {
  const words = numberWords(text)
  const all = words?.flat() ?? []
  if (!words || all.length < 3) return []
  const write = (f: (n: number) => string | undefined): string | null => {
    let bad = false
    const t = words.map((w) => w.map((n) => f(n) ?? ((bad = true), '')).join('')).join(' ')
    return bad ? null : t
  }
  const outs: Out[] = []
  const offer = (detail: string, t: string | null, keys = 0.7) => void (t && outs.push({ text: t, detail, keys }))
  offer('atomic numbers as chemical symbols', write((n) => SYMBOLS[n - 1]?.toLowerCase()))
  if (all.length >= 4) offer('the n-th prime is the n-th letter', write((n) => LAT[PRIMES.indexOf(n)]))
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const g = all.reduce(gcd)
  if (g > 1 && all.length >= 4) offer(`every number divided by ${g}`, write((n) => LAT[n / g - 1]))
  // (longer numbers are words on a keypad, not letters)
  if (Math.max(...all) > 26 && Math.max(...all) < 1000) {
    offer('remainders after 26', write((n) => LAT[(n + 25) % 26]))
    offer('remainders after 37 (letters, digits, a gap)', write((n) => SLOTS[n % 37]))
    offer('inverse modulo 41 (letters, digits, a gap)', write((n) => SLOTS[inverse(n % 41, 41) - 1]))
  }
  return outs
}

/** Letters by number, the numbers in base 2, 3 or 4 with a fixed width: 01101 00101, 111 012 012. */
function smallBases(text: string): Out[] {
  const t = text.trim()
  if (!/^[0-3\s/|,.-]+$/.test(t)) return []
  const digits = t.replace(/\D/g, '')
  const base = Math.max(...[...digits].map(Number)) + 1
  const width = base === 2 ? 5 : 3
  if (base < 2 || digits.length < 4 * width || digits.length % width) return []
  const groups = t.split(/\D+/)
  if (!groups.every((g) => g.length === width) && !groups.every((g) => g.length % width === 0)) return []
  const nums = t.replace(/\d+/g, (g) => g.replace(new RegExp(`\\d{${width}}`, 'g'), (d) => `${parseInt(d, base)} `).trim())
  return Math.max(...nums.split(/\D+/).map(Number)) <= 26 ? [{ text: nums, detail: `base ${base}, ${width} digits a letter`, promising: true }] : []
}

// ---------- two of anything ----------

const DITS = /^(?:di|dit|dot|ti|short|точка|крапка|punkt|kurz)$/
const DAHS = /^(?:da|dah|dash|taa|long|тире|strich|lang)$/

/** Two words (or symbols) over and over are bits or Morse: "meow woof meow", "dah-dit-dah", 🐱🐶🐱. The gaps say
 *  which: all alike = bits, of different kinds = Morse. */
function twoWords(text: string): Out[] {
  const t = text.trim().toLowerCase()
  let tokens: string[] = t.match(/[\p{L}\p{N}]+/gu) ?? []
  let re = /[\p{L}\p{N}]+/gu
  let kinds = [...new Set(tokens)]
  const spoken = kinds.length <= 4 && kinds.length > 1 && kinds.every((k) => DITS.test(k) || DAHS.test(k))
  if (!spoken && kinds.length !== 2) {
    tokens = [...t].filter((c) => !/[\s/|]/.test(c))
    kinds = [...new Set(tokens)]
    re = /[^\s/|]/gu
    // 0/1 and .- have their own decoders, letters are Bacon's
    if (kinds.length !== 2 || /[01.\-ab]/.test(kinds.join('')) || tokens.length < 16) return []
  }
  if (tokens.length < (spoken ? 3 : 8) || (!spoken && kinds.every((k) => /^\d$/.test(k)))) return []
  const as = (zero: string, one: string) => t.replace(re, (w) => (spoken ? (DITS.test(w) ? zero : one) : w === kinds[0] ? zero : one))
  const gaps = as('0', '1').match(/[^01]+/g) ?? []
  const small = [...new Set(gaps)].sort((a, b) => gaps.filter((g) => g === b).length - gaps.filter((g) => g === a).length)
  const name = kinds.slice(0, 2).join(' / ')
  const outs: Out[] = []
  if (small.length > 1 || spoken) {
    // the gap inside a letter: a hyphen, or the plainest one there is
    const inner = small.find((g) => /^[-·.,]$/.test(g)) ?? (small.length > 2 ? small.find((g) => g === ' ') : undefined) ?? ''
    for (const [dit, dah] of spoken ? [['.', '-']] : [['.', '-'], ['-', '.']]) {
      let i = 0
      const marks = as('\u0001', '\u0002').split(/([^\u0001\u0002]+)/).map((x) => (i++ % 2 ? (x === inner ? '' : /[/|\n]|\s{2,}/.test(x) ? ' / ' : ' ') : x)).join('')
      outs.push({ text: marks.replaceAll('\u0001', dit).replaceAll('\u0002', dah), detail: `${name} as ${dit === '.' ? 'dot and dash' : 'dash and dot'}`, promising: true })
    }
  }
  if (!spoken && small.length <= 1 && tokens.length >= 14)
    for (const [a, b] of [['0', '1'], ['1', '0']]) outs.push({ text: tokens.map((w) => (w === kinds[0] ? a : b)).join(''), detail: `${kinds[0]} = ${a}, ${kinds[1]} = ${b}`, promising: true })
  return outs
}

// ---------- DNA ----------

const CODONS = 'FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG'
function dna(text: string): Out[] {
  const t = text.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/U/g, 'T')
  if (!/^[ACGT]{12,}$/.test(t) || new Set(t).size < 3) return []
  const outs: Out[] = []
  if (t.length % 4 === 0) {
    // two bits a base, whichever way round the four are numbered; only text that types cleanly counts
    const orders = [...'ACGT'].flatMap((a) => [...'ACGT'].flatMap((b) => [...'ACGT'].map((c) => a + b + c))).filter((o) => new Set(o).size === 3).map((o) => o + [...'ACGT'].find((x) => !o.includes(x)))
    for (const o of orders) {
      const bytes = Uint8Array.from({ length: t.length / 4 }, (_, i) => [...t.slice(4 * i, 4 * i + 4)].reduce((v, c) => v * 4 + o.indexOf(c), 0))
      if (bytes.every((b) => (b >= 32 && b < 127) || b === 10)) outs.push(...bytesToTexts(bytes).slice(0, 1).map((x) => ({ ...x, detail: `${[...o].map((c, i) => `${c}=${i.toString(2).padStart(2, '0')}`).join(' ')}`, keys: 1.4 })))
    }
  }
  if (t.length % 3 === 0) outs.push({ text: (t.match(/.{3}/g) ?? []).map((c) => CODONS['TCAG'.indexOf(c[0]) * 16 + 'TCAG'.indexOf(c[1]) * 4 + 'TCAG'.indexOf(c[2])]).join('').replace(/\*+$/, ''), detail: 'codons as amino acids' })
  return outs
}

const wrap = (f: (t: string) => Out[]) => (t: string, _ctx: Ctx) => f(t)
/** On the input itself, unwrapped or tidied, and not on whatever a cipher made of it. */
const first = (f: (t: string) => Out[]) => (t: string, ctx: Ctx) => (ctx.clean ? f(t) : [])

export const PLAYFUL: Transform[] = [
  { id: 'fancy', label: 'Fancy letters', group: G, kind: E, about: '𝓯𝓪𝓷𝓬𝔂, ⓒⓘⓡⓒⓛⓔⓢ, flag letters, small capitals, look-alikes, invisible tags', run: wrap(fancy) },
  { id: 'runes', label: 'Runes', group: G, kind: E, about: 'Elder Futhark by sound, k or c and w or v picked by the words', run: wrap(runes) },
  { id: 'spaced', label: 'Spaced-out letters', group: G, kind: E, about: 'l i k e   t h i s', run: wrap(spaced) },
  { id: 'pigLatin', label: 'Pig Latin', group: 'Ciphers', kind: E, about: 'Eetmay emay: the first consonants at the back, then ay', run: first(pigLatin) },
  { id: 'stuffed', label: 'Secret language', group: 'Ciphers', kind: E, about: 'Ubbi Dubbi, rövarspråket, jeringonza, the salty tongue: a sound stuffed into every syllable', run: first(stuffed) },
  { id: 'noVowels', label: 'Missing vowels', group: 'Ciphers', kind: E, about: 'Vowels left out, starred, or all the same one: the words that fit, best sentence first', run: first(noVowels) },
  { id: 'countingWords', label: 'Numbers in words', group: G, kind: E, about: 'twofive onefive → 25 15, in six languages', run: first(countingWords) },
  { id: 'oddNumbers', label: 'Numbers as letters', group: G, kind: E, about: 'Atomic numbers, primes, multiples, remainders (26, 37, 41)', run: first(oddNumbers) },
  { id: 'smallBases', label: 'Letters in base 2, 3, 4', group: G, kind: E, about: '01101 or 111 as the number of a letter', run: first(smallBases) },
  { id: 'twoWords', label: 'Two words as a code', group: 'Keypads & signals', kind: E, about: 'meow woof meow, dit-dah, 🐱🐶: bits or Morse', run: first(twoWords) },
  { id: 'dna', label: 'DNA', group: G, kind: E, about: 'Two bits a base, or codons as amino-acid letters', run: first(dna) },
]
