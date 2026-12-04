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
  // One series, in reading order: Token to Logit first, then the three parts of Inside llama.cpp
  // (src/components/SeriesNav.astro links them to each other).
  // Not released yet: uncomment an entry to list it among the writeups (the pages exist either way).
  // {
  //   href: '/explainer/llms/token-to-logit/',
  //   title: 'Token to Logit: a language model, one step at a time',
  //   description:
  //     'How a language model turns text into the next token, followed through a model small enough to check by hand and through llama.cpp, with 100 animated clips. Levels 0 to 10: tokens, embeddings, the block, attention, the KV cache, the feed-forward part with its experts, the output head with sampling, batches and sequences, the other families of models, quantisation, and the full pass on one map.',
  //   pubDate: new Date('2026-11-22'),
  //   tags: ['llms', 'llama.cpp', 'attention', 'explainer'],
  // },
  // {
  //   href: '/explainer/llama-cpp/',
  //   title: 'Inside llama.cpp, part 1: the program, top down',
  //   description:
  //     'The program that runs a language model, opened from the top: the repository on one map, then one real run followed through it, from the model file to the context, one call of llama_process, the graph of an architecture, sampling, the server, and the line where ggml takes over.',
  //   pubDate: new Date('2026-12-03'),
  //   tags: ['llama.cpp', 'systems', 'explainer'],
  // },
  // {
  //   href: '/explainer/llama-cpp/ggml/',
  //   title: 'Inside llama.cpp, part 2: Inside ggml',
  //   description:
  //     'The tensor library under llama.cpp, level by level: a tensor header, a graph, a buffer, a backend, the two allocators, the scheduler and the pages of memory under them, followed through a forty-line program and the run of part 1, with 87 animated clips.',
  //   pubDate: new Date('2026-12-03'),
  //   tags: ['llama.cpp', 'ggml', 'systems', 'explainer'],
  // },
  // {
  //   href: '/explainer/llama-cpp/atlas/',
  //   title: 'Inside llama.cpp, part 3: the atlas',
  //   description:
  //     'The source of llama.cpp as a map to explore: select a package, a module or a function and read what it is for, with the lines each statement rests on.',
  //   pubDate: new Date('2026-12-03'),
  //   tags: ['llama.cpp', 'explainer'],
  // },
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
