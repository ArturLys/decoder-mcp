// Gemini (gemini-flash-lite-latest) as the last step on the page: when brute force and Instinct aren't
// convinced, it gets the input, what the engine measured and what it already tried, and reasons it out.
// The MCP never calls this: there the calling AI does the thinking itself.
import type { Fingerprint } from './fingerprint'

export const GEMINI_MODEL = 'gemini-flash-lite-latest'
export type Thinking = 'low' | 'medium' | 'high'

export interface GeminiAnswer {
  answer: string | null
  method: string
  steps: string[]
  confidence: number
  usesAllInput: boolean
  note?: string
}

/** How a request reaches Gemini: the page goes through its /api/gemini proxy, which holds the key. */
export type GeminiTransport = (
  body: { system: string; prompt: string; thinking: Thinking; race?: boolean },
  signal?: AbortSignal,
) => Promise<{ ok: boolean; status: number; json: unknown }>

let transport: GeminiTransport = async (body, signal) => {
  const res = await fetch('/api/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) }
}
export const setGeminiTransport = (t: GeminiTransport) => void (transport = t)
export const getGeminiTransport = () => transport

/** The batch judge's instructions (batch.ts): pick the real message out of hundreds of decodes. */
export const GEMINI_BATCH_SYSTEM = `Someone pasted a string they believe hides a message. A brute-force engine decoded it hundreds of ways; you get every result, one per line: id | decode chain (steps in order) | result text. Most lines are junk. Pick the lines that are the real hidden message.

What a real message looks like: clean text a person typed in any language, a sentence or phrase, a name, an email or link, or a short tag or code (lvl352, hp100, room42, v1.2.3, user_07). What junk looks like: shuffled or shifted letters, random case, mixed scripts in one word, odd symbols, mojibake.
Prefer the simplest, most common chain: Base64, hex, URL encoding, ROT13 alone, or two familiar steps. A long or odd chain (a cipher between two encodings, a legacy charset) is almost never right even when the result looks word-like.

Answer with one JSON object and nothing else:
{"picks": [{"id": "c12", "confidence": 0.0 to 1.0}, ...]}
At most 5 picks, best first, confidence = how sure you are that line is what the author hid. If no line is a real message, return {"picks": []}.`

export const SYSTEM_PROMPT = `You are a world-class puzzle and cipher solver: puzzle hunts, CTFs, geocaches, ARGs, escape rooms, riddles left by friends. Someone pasted a string they believe hides a message. A brute-force engine has already tried the common encodings and classical ciphers on it and failed; you get its measurements and its near misses. Your job is to find what the code engine could not.

How to work:
1. Look before you guess. Describe the input exactly: which characters occur, how it is grouped, separators, lengths of every group, counts, repeated patterns, number ranges (1-26? 1-9? 2-9? 0-1? up to 255?), parts that line up with each other.
2. Treat every part of the input as meaningful. Puzzle makers rarely add noise. If the input has two or more parts (a block and a list, two lines, numbers and letters), they almost always work together: one may select from, index into, count, shift, order or annotate the other. When two parts have the same number of elements, try pairing them element by element first.
3. Generate hypotheses broadly, then test each one by actually doing the decoding, step by step, on the real input. Families to consider:
   - encodings: bases (2, 3, 8, 10, 16, 32, 36, 58, 64, 85), ASCII/Unicode codes, BCD, Gray code, Roman numerals, Braille, Morse with any symbols
   - letters by number: A1Z26 (and Z=1, offsets, sums mod 26), letter positions inside words
   - phone keypads: multi-tap (key pressed n times), T9 (one press per letter), key digit plus a separate choice of letter on that key, old keypad layouts, DTMF
   - grids: Polybius, tap code, keyboard rows/columns (QWERTY coordinates, shifted keys), chessboard squares, periodic table (atomic numbers to symbols)
   - classical ciphers: Caesar/ROT, Atbash, affine, Vigenère and relatives (Beaufort, autokey), substitution, transposition (rail fence, columnar, reversal), Bacon, Playfair
   - hidden text: acrostics, every n-th letter, capital letters, odd one out, misspellings
   - layered: several of these in sequence (e.g. numbers to letters, then a shift)
4. Prefer the simplest explanation that uses all of the input and yields clean, readable words. Overthinking is wrong: a long chain of arbitrary choices that produces something word-like is a false positive. Never invent a key or rule just to make it fit; never accept a result with junk letters in it.
5. Check your answer: re-run the method on the input and confirm it reproduces every character of your answer. If the plaintext is a question or instruction, the plaintext is still the answer (you may add the reply in "note").

Answer with one JSON object and nothing else:
{"answer": "the decoded plaintext, or null if you could not decode it",
 "method": "short name of the method, e.g. 'keypad multi-tap' or 'A1Z26 then Caesar +3'",
 "steps": ["the decoding shown step by step on the actual input"],
 "confidence": 0.0 to 1.0, how sure you are this is what the author meant,
 "uses_all_input": true or false,
 "note": "optional: alternatives, or why nothing worked"}
If nothing produces clean readable text, return "answer": null with your best leads in "note". A null answer is far better than a wrong one.`

function promptFor(input: string, fp: Fingerprint, nearMisses: { text: string; chain: string; score: number }[], tried: string[]): string {
  const measured = {
    length: fp.length,
    lines: fp.lines,
    words: fp.words,
    counts: fp.counts,
    distinct_symbols: fp.distinct,
    fits_alphabets: fp.fitsAlphabet,
    letter_ioc: fp.ioc,
    best_key_periods: fp.periods?.continuous?.slice(0, 3),
    repeated_words: fp.repeatedWords.slice(0, 5),
    notes: fp.notes,
  }
  return [
    'INPUT (exactly as pasted, between the markers):',
    '<<<',
    input,
    '>>>',
    '',
    `What the engine measured: ${JSON.stringify(measured)}`,
    '',
    `Methods the engine already tried, alone and chained, without a convincing result: ${tried.join(', ')}.`,
    '',
    'Its best near misses (none convincing):',
    ...nearMisses.slice(0, 5).map((c, i) => `${i + 1}. [${c.chain}] score ${c.score.toFixed(2)}: ${JSON.stringify(c.text.slice(0, 200))}`),
  ].join('\n')
}

/** Pull the JSON object out of a reply that may wrap it in a code fence or a sentence. */
function parse(text: string): GeminiAnswer | null {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const j = JSON.parse(m[0]) as any
    const answer = typeof j.answer === 'string' && j.answer.trim() ? j.answer.trim() : null
    return {
      answer,
      method: typeof j.method === 'string' ? j.method : 'Gemini',
      steps: Array.isArray(j.steps) ? j.steps.map(String) : [],
      confidence: typeof j.confidence === 'number' ? Math.max(0, Math.min(1, j.confidence)) : 0,
      usesAllInput: j.uses_all_input !== false,
      note: typeof j.note === 'string' ? j.note : undefined,
    }
  } catch {
    return null
  }
}

export async function askGemini(
  input: string,
  fp: Fingerprint,
  nearMisses: { text: string; chain: string; score: number }[],
  tried: string[],
  thinking: Thinking,
  signal?: AbortSignal,
): Promise<GeminiAnswer> {
  const res = await transport({ system: SYSTEM_PROMPT, prompt: promptFor(input, fp, nearMisses, tried), thinking }, signal)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = res.json as any
  if (!res.ok) throw new Error(j?.error?.message || `Gemini ${res.status}`)
  const text: string = (j?.candidates?.[0]?.content?.parts ?? []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('')
  const a = parse(text)
  if (!a) throw new Error('Gemini did not answer in the agreed format')
  return a
}
