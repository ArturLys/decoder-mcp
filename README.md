# Decoder

Paste a code you can't read. It tries thousands of chains of encodings and ciphers in a few seconds, and when none of them work it tells you what the code looks like, so you know what to try next.

It comes as a web page for people and an MCP server for AI assistants. Both run the same engine. Everything happens on your machine and nothing needs an account.

![The first part of Kryptos, decoded](docs/screenshot.jpg)

## Use it from an AI

Language models are good at guessing what a cipher is and terrible at counting letters. This does the counting.

```bash
claude mcp add decoder -- npx -y github:ArturLys/decoder-mcp
```

Any other MCP client:

```json
{
  "mcpServers": {
    "decoder": { "command": "npx", "args": ["-y", "github:ArturLys/decoder-mcp"] }
  }
}
```

It needs Node 20 or newer. The first start downloads about 14 MB. If your client gives up waiting, run the `npx` command once in a terminal and connect again.

There are two tools.

**`decode`** takes the text and a time budget (3 seconds by default). You get the message if the text proves itself. If not, you get the likely kind of cipher with the reason, the key lengths and letter counts, and the lines that came closest.

**`test`** checks an idea exactly. Steps run left to right:

```
reverse | columnar ZEBRA | atbash
skip -5
bifid SECRET ?          a ? tries every number
vigenere                no key: it finds one
```

You can also give it a word you expect in the message, and it works out the key. The Smithy Code, which a judge hid in his 2006 Da Vinci Code ruling, opens like this:

```
input  JAEIEXTOSTGPSACGREAMQWFKADPMQZV
crib   who are you
→      key AACYWTOG   jackiefisterwhoareyoudreadnough
```

"Fister" and the missing last T are the judge's own slips.

## Use the page

```bash
git clone https://github.com/ArturLys/decoder-mcp
cd decoder-mcp
npm install
npm run dev
```

`npm run build:page` makes a static site in `dist/` that works on any host.

## What it knows

Base64 and the other common bases, hex, binary, Morse, A1Z26, gzip, URL and HTML escapes, wrong character sets. Caesar, Atbash, ROT47, affine, keyword alphabets, and any substitution, with letters, symbols or emoji. Vigenère, Beaufort, Gronsfeld, autokey, Porta, and Vigenère on a keyed alphabet. Playfair, Hill, rail fence, columnar, skips and grid routes. Several symbols per letter. XOR, Bacon, Polybius, phone keypads, Braille, runes, leetspeak, Pig Latin, acrostics, scrambled words, text typed on the wrong keyboard layout.

It looks for the keys itself, and it tries these stacked on top of each other. Shifts and encodings open on a few words. Playfair, and several symbols per letter, need a few hundred letters.

I tried it on famous ones with ten seconds each. It reads the first three parts of Kryptos, the first Zodiac cipher (with some letters off), the first Feynman cipher, and stages 1, 2, 4 and 6 of Simon Singh's Cipher Challenge.

## What it can't do

- The second Zodiac cipher, Kryptos part four, ADFGVX without the keys, book ciphers without the book.
- Bifid it only recognises. With the keyword, `test` reads it.
- Very short messages often have several good answers. Then it says so and shows them all.
- Most of the work went into English. German, French, Spanish, Ukrainian and Russian work for the simpler ciphers.
- Modern encryption. If it looks like AES, it tells you to go find the key.

## Instinct

Optional. When several keys give real words, Google's Decision 2 model takes a quick look and moves the line that makes sense to the top. It never marks anything as solved. Set `GEMINI_API_KEY` for the MCP server, or paste a key in the page's settings, where it stays in your browser. With a key set, candidate lines from your text are sent to Google, and on the free tier Google may use them to improve its products.

## Working on it

```bash
npm test
npm run build:mcp   # rebuilds dist-mcp/decoder-mcp.mjs, which npx runs
```

The engine is in `src/engine`. Start with `search.ts` (what to try next), `evidence.ts` (how much a reading proves) and `identify.ts` (what it looks like).

## Word lists

The code is MIT. The data in `src/engine/data` is built from [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (CC BY-SA 4.0, so `langs.json` and `en-big.json` are too), [dwyl/english-words](https://github.com/dwyl/english-words), [Peter Norvig's word counts](https://norvig.com/ngrams/) and the quadgram counts from [Practical Cryptography](http://practicalcryptography.com).
