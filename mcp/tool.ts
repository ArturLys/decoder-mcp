// The decoder MCP: one tool, decode(input, seconds). Runs the whole engine (brute-force chains, local
// scorer, Decision 2 skimming the results) for about that long and reports everything it found and measured, so the
// calling model can take it from there. server.ts serves it over stdio, server/mcp-http.ts over HTTP.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { settingsForSeconds } from '../src/engine/budget'
import { apply, crib, STEPS } from '../src/engine/bench'
import { decode, skimList, type Judged, type RunState } from '../src/engine/decode'
import { hiddenInFile } from '../src/engine/files'
import { fingerprint, looksLikeId, type PeriodIoC } from '../src/engine/fingerprint'
import { identify, type Clues } from '../src/engine/identify'
import { setGeminiTransport } from '../src/engine/gemini'
import { setInstinctTransport, strength } from '../src/engine/instinct'
import { askGeminiServer, callInstinct } from '../server/google'
import { LANG_NAMES, type LangChoice } from '../src/engine/score'
import { defaults } from '../src/engine/settings'

/** A key from the project's .env.local first, the environment second: an old key set for the whole machine must not
 *  shadow the project's own, however the server is started. On Vercel there is no file, so the project's env is used. */
export function envKey(name: string): string | undefined {
  const here = (() => {
    try {
      return fileURLToPath(new URL('.', import.meta.url))
    } catch {
      return ''
    }
  })()
  for (const file of [join(process.cwd(), '.env.local'), here && join(here, '..', '.env.local'), here && join(here, '..', '..', '.env.local')]) {
    try {
      if (!file || !existsSync(file)) continue
      const m = readFileSync(file, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'))
      const v = m?.[1].trim().replace(/^["']|["']$/g, '')
      if (v) return v
    } catch {
      /* unreadable: try the next */
    }
  }
  return process.env[name]?.trim() || undefined
}
// Gemini only as the batch judge here (one prompt over the top 500 decodes): the calling AI does the rest
const geminiKey = envKey('GEMINI_API_KEY')
if (geminiKey) {
  setInstinctTransport((body, signal) => callInstinct(geminiKey, body, signal))
  setGeminiTransport(async (body, signal) => {
    const r = await askGeminiServer(geminiKey, body, signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000))
    return { ok: r.status < 300, status: r.status, json: r.json && typeof r.json === 'object' ? { ...r.json, modelUsed: r.model } : r.json }
  })
}

const LANGS = ['auto', ...Object.keys(LANG_NAMES)] as [string, ...string[]]
const SHOW = 8
const SKIM = 50
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}… (${s.length} chars)` : s)
const r2 = (x: number) => Math.round(x * 100) / 100

function chainOf(c: Judged): string {
  if (!c.chain.length) return '(the input as it is)'
  return c.chain.map((s) => (s.detail ? `${s.label} [${s.detail}]` : s.label)).join(' → ')
}

function candidateLine(c: Judged, i: number): string {
  const parts = [
    `score ${r2(c.final)}`,
    `looks human ${r2(c.raw)}`,
    c.penalty ? `chain cost ${r2(c.penalty)}` : '',
    c.hunch ? `instinct ${r2(c.hunch.sense)}` : '',
    c.lang ? `scorer lang ${c.lang}` : c.script ? `script ${c.script}` : '',
  ].filter(Boolean)
  return `${i + 1}. ${chainOf(c)}\n   ${parts.join(' · ')}\n   ${JSON.stringify(clip(c.text, 600))}`
}

export async function runDecode(input: string, seconds: number, lang: LangChoice) {
  const base = defaults()
  base.instinct.enabled = Boolean(geminiKey)
  // no second model here: the AI calling this tool does the thinking
  base.gemini.enabled = false
  base.gemini.batch = Boolean(geminiKey)
  const settings = settingsForSeconds(seconds, base)
  const ac = new AbortController()
  // the search keeps its own budget; this only stops a run that somehow overstays badly
  const timer = setTimeout(() => ac.abort(), seconds * 1500 + 5000)
  let state: RunState
  try {
    state = await decode(input, lang, settings, () => {}, ac.signal)
  } finally {
    clearTimeout(timer)
  }
  return { state, fp: fingerprint(input), settings }
}

/** What the counting says it is, each with its reason: the first thing a codebreaker wants to know. */
function intel(clues: Clues): string[] {
  const out: string[] = []
  if (clues.guesses.length) out.push('LOOKS LIKE:', ...clues.guesses.slice(0, 4).map((g) => `- ${g.name} (${Math.round(g.weight * 100)}%): ${g.why}${g.next ? ` → ${g.next}` : ''}`))
  const extra = [
    clues.grids ? `length fits grids ${clues.grids}` : '',
    clues.missing ? `letters that never appear: ${clues.missing.toUpperCase()}` : '',
    clues.pairs ? `repeated pairs ${clues.pairs.repeats} (chance ${clues.pairs.chance})` : '',
    clues.top?.length ? `most used: ${clues.top.slice(0, 12).map((t) => `${t.symbol}${t.times}`).join(' ')}` : '',
  ].filter(Boolean)
  if (extra.length) out.push(extra.join(' · '))
  return out
}

export function report(input: string, seconds: number, run: Awaited<ReturnType<typeof runDecode>>): string {
  const { state, fp, settings } = run
  const best = state.results[0]
  const out: string[] = []

  // a missing judge changes what the order below is worth: say it before anything else
  if (geminiKey && state.instinctError) out.push(`NOTE: Decision 2 could not skim the results (${state.instinctError}): the order below is letter statistics only.`)

  // verdict first: what the calling model most needs
  if (!best) out.push('VERDICT: nothing came out of the search.')
  else if (!best.chain.length && best.final >= settings.good)
    out.push('VERDICT: the input already reads as natural text; nothing convincing came out of decoding it.')
  else if (state.confident) out.push(`VERDICT: decoded (score ${r2(best.final)}) via ${chainOf(best)}.`)
  else if (best.chain.length && best.margin >= 4)
    out.push(`VERDICT: very likely decoded via ${chainOf(best)}. It reads, and chance would need about 1 in 10^${Math.round(best.margin)} to make it.`)
  else if (best.hunch && strength(best.hunch) >= 0.5)
    out.push(`VERDICT: not proven, but Instinct (a quick AI glance) picks this one because it makes sense, via ${chainOf(best)}. Several keys give real words here: check the other candidates.`)
  else if (best.chain.some((s) => s.guess) && best.final >= settings.good)
    out.push(`VERDICT: probably decoded via ${chainOf(best)}, but some words had several valid readings (listed in the chain): pick by context.`)
  else if (best.final < 0.1) out.push('VERDICT: not solved, and nothing that came out reads. The intel below says what it looks like.')
  else out.push(`VERDICT: not solved. The best guess scores ${r2(best.final)} of 1. Use the intel below and the candidates.`)
  // only now, after decoding came up empty: it may just be an identifier (which can still hide a code)
  const id = best && !state.confident ? looksLikeId(input) : null
  if (id) out.push(`MAYBE: it looks like ${id}. Decoding was still tried in full; an ID can hide a code.`)
  if (best && (best.final >= 0.1 || !best.chain.length) && best.text !== input) out.push(`BEST: ${JSON.stringify(clip(best.text, 2000))}`)
  // the batch judge: Gemini read the top candidates in one prompt
  if (state.batchError) out.push(`BATCH JUDGE: failed (${state.batchError}).`)
  else if (state.batch)
    out.push(
      `BATCH JUDGE (${state.batchModel ?? 'Gemini'}, one prompt over the top ${settings.gemini.batchSize}): ` +
        (state.batch.length ? state.batch.map((p) => `${JSON.stringify(clip(p.text, 80))} (${r2(p.confidence)})`).join(', ') : 'no line looked like a real message') +
        '.',
    )

  if (!state.confident) out.push('', ...intel(identify(input, fp)))

  // junk isn't worth anybody's reading
  const readable = state.results.filter((c) => c.final >= 0.1 && c.chain.length)
  const top = state.confident ? state.results.slice(0, 3) : readable.slice(0, SHOW)
  out.push('', top.length ? `CANDIDATES (${top.length} of ${state.results.length}):` : `CANDIDATES: none of the ${state.results.length} readings kept looks like language.`)
  top.forEach((c, i) => out.push(candidateLine(c, i)))
  // nothing settled: a person (or you) sees the right one faster than any scorer, so hand over a list to skim
  if (!state.confident) {
    const more = skimList(readable, SKIM).filter((c) => !top.includes(c))
    if (more.length)
      out.push('', `MORE TO SKIM (${more.length}, one line each; when none of the above is it, show these to the person and let them pick):`, ...more.map((c) => `- ${JSON.stringify(clip(c.text, 100))} · ${clip(chainOf(c), 90)}`))
  }

  // solved: the rest would only be noise for the model reading this
  if (state.confident) return out.join('\n')

  out.push('', 'FINGERPRINT OF THE INPUT:')
  const c = fp.counts
  out.push(
    `length ${fp.length}, ${fp.lines} lines, ${fp.words} words · letters ${c.letters} (upper ${c.upper}, lower ${c.lower}), ` +
      `digits ${c.digits}, spaces ${c.spaces}, other ${c.other} · distinct symbols ${fp.distinct}${fp.symbols ? ` (${JSON.stringify(fp.symbols)})` : ''}`,
  )
  out.push(`whole input fits these alphabets: ${fp.fitsAlphabet.join(', ') || 'none'}`)
  if (fp.ioc !== null)
    out.push(
      `letters (${fp.alphabet}): IoC ${fp.ioc} (natural ${fp.iocNatural}, random ${fp.iocRandom}) · chi² per letter vs ${fp.alphabet} ${fp.chi}`,
    )
  if (fp.periods) {
    const fmt = (xs?: PeriodIoC[]) => (xs?.length ? xs.map((p) => `${p.period}:${p.ioc} z${p.z}${p.perColumn < 10 ? ' thin' : ''}`).join(', ') : 'n/a')
    out.push(`best key periods by column IoC (period:IoC, z = excess over chance, trust ≥ 3.5; thin = under 10 letters a column) — continuous: ${fmt(fp.periods.continuous)}`)
    if (fp.periods.restartPerLine) out.push(`  key restarting every line: ${fmt(fp.periods.restartPerLine)}`)
    if (fp.periods.restartPerWord) out.push(`  key restarting every word: ${fmt(fp.periods.restartPerWord)}`)
  }
  if (fp.kasiski)
    out.push(
      `Kasiski repeats: ${fp.kasiski.repeats.map((r) => `${r.seq}@${r.at.join(',')}`).join(' ')} · ` +
        `periods the distances share: ${fp.kasiski.likelyPeriods.map((p) => `${p.period}(${p.votes})`).join(' ') || 'none'}`,
    )
  if (fp.repeatedWords.length) out.push(`repeated words: ${fp.repeatedWords.map((w) => `${w.word}×${w.times}`).join(' ')}`)
  if (fp.repeatedLineStarts.length) out.push(`repeated line starts: ${fp.repeatedLineStarts.map((w) => `${w.word}×${w.times}`).join(' ')}`)
  if (fp.casePattern) out.push(`case bits (${fp.casePattern.kind}, upper=1): ${clip(fp.casePattern.bits, 400)}`)
  for (const n of fp.notes) out.push(`- ${n}`)

  out.push(
    '',
    'TAKING IT FROM HERE (your turn to think):',
    '- Got a hunch? Use the `test` tool: steps run exactly ("skip -5", "columnar ZEBRA | atbash"), so never count or shift',
    '  letters yourself. Expect a word (a name, "the", "flag{")? Pass it as `crib` and it gives the key back.',
    '- Every part is meaningful. Two parts (a block and a list) usually work together: one selects from, indexes, counts,',
    '  shifts or orders the other. Same number of elements = pair them up first.',
    '- Not solved here on their own: bifid, four-square, ADFGVX, running keys, book ciphers, indexing into a word, pictures.',
    '- The simplest method that uses all of the input and gives clean words wins; a long chain of arbitrary choices that',
    '  yields word-ish text is a false positive.',
  )

  out.push(
    '',
    `TRIED: ${state.tried} steps in ${r2(state.ms / 1000)} s, chains up to ${settings.search.rounds > 1 ? settings.search.round2Depth : settings.search.round1Depth} long.` +
      (seconds < 10 ? ' Playfair and keyed-alphabet Vigenère (Kryptos) only run from 10 s.' : '') +
      (state.instinctLines ? ` Instinct read ${state.instinctLines} candidates.` : ''),
  )
  return out.join('\n')
}

/** Fetch a link (up to 25 MB) and pull out what's hidden: appended data, comments, text chunks; a web page
 *  gives its visible text. */
async function fromUrl(url: string): Promise<{ header: string; texts: { where: string; text: string }[] }> {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'follow' })
  if (!r.ok) return { header: `FILE: ${url} answered ${r.status}.`, texts: [] }
  const type = r.headers.get('content-type') || ''
  const bytes = new Uint8Array(await r.arrayBuffer())
  if (bytes.length > 25e6) return { header: `FILE: ${url} is ${bytes.length} bytes, too big to read.`, texts: [] }
  if (/text\/html/.test(type)) {
    const html = new TextDecoder().decode(bytes)
    const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
    return { header: `FILE: web page ${url} (${bytes.length} bytes); decoding its visible text.`, texts: text ? [{ where: 'page text', text: text.slice(0, 20000) }] : [] }
  }
  const { kind, found } = hiddenInFile(bytes)
  const list = found.map((f) => `- ${f.where}: ${JSON.stringify(f.text.slice(0, 200))}`).join('\n')
  return {
    header: `FILE: ${kind} from ${url} (${bytes.length} bytes, ${type || 'no type'}).${found.length ? `\nHidden in it:\n${list}` : ''}`,
    texts: found.filter((f) => f.text),
  }
}

export function createServer(): McpServer {
  const server = new McpServer({ name: 'decoder', version: '1.0.1' })

  server.registerTool(
    'decode',
    {
      title: 'Decode anything',
      description:
        'First stop for any unknown code, cipher or odd-looking text. Tries thousands of chains of encodings and classical ' +
        'ciphers in about 3 s, without needing keys, and answers in one of two ways: decoded (proven by the text itself, not a ' +
        'guess), or intel: what kind of cipher it looks like and why, key lengths, repeats, letter counts, and up to 50 ' +
        'readable candidates to skim. ' +
        'Covers: Base64 and every other common base, hex, binary, Morse, A1Z26, gzip, Caesar, Atbash, ROT47, affine, any ' +
        'substitution (letters, symbols, emoji; also several symbols per letter), Vigenère, Beaufort, Gronsfeld, autokey, Kryptos-style ' +
        'keyed tableaux, Playfair, Hill, rail fence, columnar, grid routes, skips, XOR, Bacon, Polybius, T9, Braille, ' +
        'runes, leetspeak, Pig Latin, acrostics, scrambled words, wrong keyboard layouts and more, stacked in any order. ' +
        'A link to a file, image or page is searched for hidden text. If the best result is another layer of code, call it again on that.',
      inputSchema: {
        input: z
          .string()
          .min(1)
          .describe('The text to decode, exactly as found (keep line breaks and case), or a link to an image/file/page to look inside.'),
        seconds: z
          .number()
          .min(0.5)
          .max(60)
          .default(3)
          .describe('Rough time budget: 1 = quick pass, 3 default, 10–30 for hard ones, up to 60.'),
        lang: z.enum(LANGS).default('auto').describe('Expected plaintext language, if known. auto leans English.'),
      },
    },
    async ({ input, seconds, lang }) => {
      try {
        // a link: fetch it, look inside the file, and decode what's hidden there
        if (/^https?:\/\/\S+$/.test(input.trim())) {
          const { header, texts } = await fromUrl(input.trim())
          if (!texts.length) return { content: [{ type: 'text', text: `${header}\nNothing readable was hidden in it.` }] }
          const parts = [header]
          for (const t of texts.slice(0, 3)) {
            const run = await runDecode(t.text, seconds / Math.min(3, texts.length), lang as LangChoice)
            parts.push('', `=== ${t.where}: ${JSON.stringify(t.text.slice(0, 300))}`, report(t.text, seconds, run))
          }
          return { content: [{ type: 'text', text: parts.join('\n') }] }
        }
        const run = await runDecode(input, seconds, lang as LangChoice)
        return { content: [{ type: 'text', text: report(input, seconds, run) }] }
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: `decode failed: ${e instanceof Error ? e.stack : String(e)}` }] }
      }
    },
  )

  server.registerTool(
    'test',
    {
      title: 'Test an idea',
      description:
        'Checks your hunch about a cipher exactly, so you never count or shift letters yourself. ' +
        '`steps` runs a recipe left to right, separated by |, and shows the text after each one with how much it reads like ' +
        'language: "reverse | columnar ZEBRA | atbash". A step without its key ("vigenere", "rail") finds the key itself, and ? tries every number ("skip ?", "walk ? ? ?", "bifid KEY ?"). ' +
        '`crib` drags a word you expect through the text and returns the key it would take, for Vigenère, Beaufort and XOR (hex input). ' +
        'Steps: ' + Object.values(STEPS).map((s) => `${s.usage} (${s.about})`).join('; ') + '; or any encoding by name (base64, hex, morse…).',
      inputSchema: {
        input: z.string().min(1).describe('The text exactly as found (keep line breaks for walk and lines).'),
        steps: z.string().optional().describe('For example "skip -5" or "base64 | vigenere LEMON | reverse".'),
        crib: z.string().optional().describe('A word you expect in the message, 3 letters or more.'),
        alphabet: z.string().optional().describe('With crib: the keyword of a mixed alphabet, like KRYPTOS.'),
      },
    },
    async ({ input, steps, crib: word, alphabet }) => {
      const out: string[] = []
      let text = input
      if (steps?.trim()) {
        const { done, error } = apply(input, steps)
        done.forEach((d, i) => {
          const last = i === done.length - 1
          const facts = [`reads ${Math.round(d.score * 100)}%`, d.lang && d.score >= 0.4 ? d.lang : '', d.pairs ? `repeated pairs ${d.pairs.repeats} (chance ${d.pairs.chance})` : '', `${[...d.text].length} characters`].filter(Boolean)
          out.push(`${i + 1}. ${d.step}${d.picked ? ` [${d.picked}]` : ''}: ${facts.join(' · ')}`, `   ${JSON.stringify(clip(d.text, last ? 4000 : 300))}`)
          if (last && d.others?.length) out.push('   or:', ...d.others.map((o) => `   - ${JSON.stringify(clip(o.text, 100))}${o.detail ? ` · ${o.detail}` : ''}`))
        })
        if (error) out.push(`STOPPED at ${error}`)
        if (done.length) text = done[done.length - 1].text
        if (done.length && !error && done[done.length - 1].score < 0.6) {
          const looks = intel(identify(text, fingerprint(text)))
          if (looks.length) out.push('', 'THE RESULT', ...looks)
        }
      }
      if (word?.trim()) {
        const hits = crib(text, word, alphabet ?? '')
        if (out.length) out.push('')
        out.push(hits.length ? `CRIB ${JSON.stringify(word)} (best first; worth = decades better than chance, over 2 is worth a look):` : `CRIB ${JSON.stringify(word)}: fits nowhere better than chance (Vigenère, Beaufort, variant, XOR on hex).`)
        for (const d of hits) out.push(`- worth ${d.worth.toFixed(1)} · ${d.how}, at ${d.at}, key ${d.key} (length ${d.period})`, `  ${JSON.stringify(clip(d.text, 400))}`)
      }
      if (!out.length) out.push('Give me steps, a crib, or both.')
      return { content: [{ type: 'text', text: out.join('\n') }] }
    },
  )

  return server
}
