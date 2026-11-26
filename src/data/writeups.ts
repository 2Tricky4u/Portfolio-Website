import { getCollection } from 'astro:content';

/** One row of the writeups listing, whatever kind of page it points to. */
export interface WriteupEntry {
  href: string;
  title: string;
  description: string;
  pubDate: Date;
  tags: string[];
}

/**
 * Writeups that are their own pages instead of entries of the `writeups`
 * content collection (an explainer has figures, data and clips that do not fit
 * in a Markdown file).
 */
const PAGES: WriteupEntry[] = [
  {
    href: '/explainer/llms/test/',
    title: 'Token to Logit: a language model, one step at a time',
    description:
      'How a language model turns text into the next token, followed through a model small enough to check by hand and through llama.cpp, with 100 animated clips. Parts 0 to 10: tokens, embeddings, the block, attention, the KV cache, the feed-forward part with its experts, the output head with sampling, batches and sequences, the other families of models, quantisation, and the full pass on one map.',
    pubDate: new Date('2026-11-22'),
    tags: ['llms', 'llama.cpp', 'attention', 'explainer'],
  },
];

/** Every published writeup, newest first. */
export async function allWriteups(): Promise<WriteupEntry[]> {
  const collection = await getCollection('writeups', ({ data }) => !data.draft);
  const entries: WriteupEntry[] = collection.map((w) => ({
    href: `/writeups/${w.id}/`,
    title: w.data.title,
    description: w.data.description,
    pubDate: w.data.pubDate,
    tags: w.data.tags,
  }));
  return [...entries, ...PAGES].sort((a, b) => b.pubDate.valueOf() - a.pubDate.valueOf());
}
