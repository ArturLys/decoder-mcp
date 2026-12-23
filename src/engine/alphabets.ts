// Letter alphabets the ciphers can shift over, with rough letter frequencies.

export interface Alphabet {
  id: 'en' | 'uk' | 'ru'
  letters: string
  freq: number[]
}

const EN = 'abcdefghijklmnopqrstuvwxyz'
const EN_FREQ = [
  8.167, 1.492, 2.782, 4.253, 12.702, 2.228, 2.015, 6.094, 6.966, 0.153, 0.772, 4.025, 2.406,
  6.749, 7.507, 1.929, 0.095, 5.987, 6.327, 9.056, 2.758, 0.978, 2.36, 0.15, 1.974, 0.074,
]

const UK = 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя'
const UK_FREQ_MAP: Record<string, number> = {
  о: 9.4, а: 7.2, н: 6.5, и: 6.1, і: 5.9, т: 5.3, в: 5.2, е: 4.8, р: 4.7, с: 4.2, к: 3.6, л: 3.5,
  у: 3.3, д: 3.2, м: 3.0, п: 2.8, я: 2.3, з: 2.2, ь: 1.6, г: 1.6, б: 1.6, ч: 1.3, х: 1.2, й: 1.1,
  ж: 1.0, ц: 1.0, ю: 0.8, ї: 0.7, є: 0.6, ш: 0.6, щ: 0.5, ф: 0.2, ґ: 0.05,
}

const RU = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'
const RU_FREQ_MAP: Record<string, number> = {
  о: 10.97, е: 8.45, а: 8.01, и: 7.35, н: 6.7, т: 6.26, с: 5.47, р: 4.73, в: 4.54, л: 4.4, к: 3.49,
  м: 3.21, д: 2.98, п: 2.81, у: 2.62, я: 2.01, ы: 1.9, ь: 1.74, г: 1.7, з: 1.65, б: 1.59, ч: 1.44,
  й: 1.21, х: 0.97, ж: 0.94, ш: 0.73, ю: 0.64, ц: 0.48, щ: 0.36, э: 0.32, ф: 0.26, ъ: 0.04, ё: 0.04,
}

const norm = (xs: number[]) => {
  const s = xs.reduce((a, b) => a + b, 0)
  return xs.map((x) => x / s)
}

export const ALPHABETS: Alphabet[] = [
  { id: 'en', letters: EN, freq: norm(EN_FREQ) },
  { id: 'uk', letters: UK, freq: norm([...UK].map((c) => UK_FREQ_MAP[c])) },
  { id: 'ru', letters: RU, freq: norm([...RU].map((c) => RU_FREQ_MAP[c])) },
]

export const alphabetById = (id: Alphabet['id']) => ALPHABETS.find((a) => a.id === id)!

/** Counts of each alphabet letter in text (case-insensitive) and the total. */
export function letterCounts(text: string, a: Alphabet): { counts: number[]; n: number } {
  const counts = new Array(a.letters.length).fill(0)
  let n = 0
  for (const ch of text.toLowerCase()) {
    const i = a.letters.indexOf(ch)
    if (i >= 0) {
      counts[i]++
      n++
    }
  }
  return { counts, n }
}

/** Chi-squared distance of counts from the alphabet's language, per letter (lower = more natural). */
export function chiPerLetter(counts: number[], n: number, a: Alphabet): number {
  if (n === 0) return Infinity
  let chi = 0
  for (let i = 0; i < counts.length; i++) {
    const e = n * a.freq[i]
    chi += ((counts[i] - e) * (counts[i] - e)) / e
  }
  return chi / n
}

/** Which alphabet the text's letters mostly belong to, or null. */
export function detectAlphabet(text: string): Alphabet | null {
  let best: Alphabet | null = null
  let bestN = 0
  for (const a of ALPHABETS) {
    const { n } = letterCounts(text, a)
    // uk and ru share most letters; break ties by the letters only one of them has
    if (n > bestN) {
      best = a
      bestN = n
    }
  }
  if (!best || bestN === 0) return null
  if (best.id !== 'en') {
    const lower = text.toLowerCase()
    const ukOnly = (lower.match(/[ґєії]/g) || []).length
    const ruOnly = (lower.match(/[ёъыэ]/g) || []).length
    return alphabetById(ruOnly > ukOnly ? 'ru' : 'uk')
  }
  return best
}
