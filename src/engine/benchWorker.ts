// The bench off the page's thread: a step that finds its own key may think for a second or two.
import { apply, crib, type Done, type Drag } from './bench'

export interface BenchAsk { id: number; input: string; steps: string; word: string; alphabet: string }
export interface BenchReply { id: number; done: Done[]; error?: string; hits: Drag[] | null }

self.onmessage = (e: MessageEvent<BenchAsk>) => {
  const { id, input, steps, word, alphabet } = e.data
  const { done, error } = steps.trim() ? apply(input, steps) : { done: [], error: undefined }
  const text = done.length ? done[done.length - 1].text : input
  const hits = word.replace(/\s/g, '').length >= 3 ? crib(text, word, alphabet, 5) : null
  self.postMessage({ id, done, error, hits } satisfies BenchReply)
}
