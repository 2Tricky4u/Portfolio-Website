// The parts of the llama.cpp repository, for the map of the "Inside llama.cpp" page.
// Upstream master 94f3af3d0. Sizes are lines counted with `wc -l` over .c .cpp .cc .h .hpp (for a
// backend also its shader and kernel sources: .cu .cuh .m .metal .cl .comp .glsl .wgsl .tmpl .S;
// for Python parts .py; for the web app .ts and .svelte). `uses` follows the build: the link lines
// of the CMake files, and inside libllama the #include lines between its files.
//
// This list is also the seed of the page's later atlas (part 3): ids are stable, `where` is a
// path in the repository, `uses` are directed edges.

export type Row = 'programs' | 'helpers' | 'library' | 'ggml' | 'backends' | 'files';

export interface Part {
  id: string;
  row: Row;
  name: string;
  /** directory or files in the repository */
  where: string;
  lines: number;
  /** what is counted, when it is not the plain C/C++ count */
  counted?: string;
  /** CMake target(s) it is built as */
  target?: string;
  says: string;
  uses: string[];
  /** id of the section of the page that explains it */
  see?: string;
}

export const ROWS: { id: Row; name: string; sub: string }[] = [
  { id: 'programs', name: 'programs', sub: 'what you run' },
  { id: 'helpers', name: 'helper libraries', sub: 'what a real program needs around the model' },
  { id: 'library', name: 'libllama', sub: 'the library: one model file in, tokens out' },
  { id: 'ggml', name: 'ggml', sub: 'tensors, graphs, memory, devices' },
  { id: 'backends', name: 'backends', sub: 'the same operations, written for each kind of hardware' },
];

export const PARTS: Part[] = [
  // -- programs ---------------------------------------------------------------------------------
  {
    id: 'app', row: 'programs', name: 'llama', where: 'app/', lines: 219, target: 'llama-app (binary: llama)',
    says: 'One binary with subcommands: llama serve, llama cli, llama quantize, llama download. Eight of them are the main functions of tools, linked in as libraries; a few, such as download, are its own.',
    uses: ['server', 'cli', 'completion', 'tools'], see: 'around',
  },
  {
    id: 'server', row: 'programs', name: 'llama-server', where: 'tools/server/', lines: 30652, target: 'server-context, llama-server-impl, llama-server',
    says: 'An HTTP server with OpenAI-style routes. Requests become tasks in a queue; one loop fills a shared batch from several conversations (slots), runs the model once, and streams each result back.',
    uses: ['common', 'mtmd', 'ui', 'lib-api'], see: 'around',
  },
  {
    id: 'cli', row: 'programs', name: 'llama-cli', where: 'tools/cli/', lines: 1334, target: 'llama-cli-impl, llama-cli',
    says: 'The chat in a terminal. It does not call the model itself: it starts the server inside its own process and talks to it over HTTP, like any other client.',
    uses: ['server', 'common'], see: 'around',
  },
  {
    id: 'completion', row: 'programs', name: 'llama-completion', where: 'tools/completion/', lines: 960, target: 'llama-completion-impl, llama-completion',
    says: 'Plain text completion, straight on the library: the same loop as the small example of this page, with the helper library for options, sampling and the console.',
    uses: ['common', 'lib-api'], see: 'around',
  },
  {
    id: 'tools', row: 'programs', name: 'other tools', where: 'tools/ (15 more directories)', lines: 11675,
    target: 'llama-quantize, llama-bench, llama-perplexity, llama-imatrix, llama-gguf-split, llama-tokenize, …',
    says: 'One job each: shrink a file (quantize), measure speed (bench) or quality (perplexity), split a file, print the tokens of a text.',
    uses: ['common', 'lib-api'], see: 'around',
  },
  {
    id: 'examples', row: 'programs', name: 'examples', where: 'examples/', lines: 8359, target: 'llama-simple, llama-batched, llama-embedding, …',
    says: 'Small programs that show one use each. examples/simple is the smallest complete one: 238 lines, and the only one this page follows. It uses nothing but the public header.',
    uses: ['lib-api', 'common'], see: 'run',
  },

  // -- helpers ----------------------------------------------------------------------------------
  {
    id: 'common', row: 'helpers', name: 'common', where: 'common/', lines: 47849, target: 'llama-common',
    says: 'Everything the programs share that is not the model: command-line options, chat templates (its own Jinja engine) and the parsing of tool calls, downloading models, a sampler wrapper, speculative decoding, logging.',
    uses: ['lib-api'], see: 'around',
  },
  {
    id: 'mtmd', row: 'helpers', name: 'mtmd', where: 'tools/mtmd/', lines: 49025, target: 'mtmd',
    says: 'Images, audio and video. It runs its own encoder models on ggml and hands the result to libllama as vectors that take the place of tokens in a batch.',
    uses: ['lib-api', 'ggml-core'], see: 'around',
  },
  {
    id: 'ui', row: 'helpers', name: 'the web app', where: 'ui/', lines: 135843, counted: '.ts and .svelte, with its tests',
    target: 'llama-ui (the built files, embedded in the server)',
    says: 'The chat page that llama-server serves. A separate web project; its built files are compiled into the server binary as data (by default downloaded already built).',
    uses: [], see: 'around',
  },

  // -- libllama ---------------------------------------------------------------------------------
  {
    id: 'lib-api', row: 'library', name: 'the public header', where: 'include/llama.h, src/llama.cpp', lines: 2380, target: 'llama',
    says: 'The only door into the library: about 1 800 lines of C declarations. Every program above goes through it. Behind it, src/llama.cpp holds the start-up and the top of model loading.',
    uses: ['lib-model', 'lib-vocab', 'lib-context', 'lib-batch', 'lib-memory', 'lib-sampler', 'lib-rest'], see: 'objects',
  },
  {
    id: 'lib-model', row: 'library', name: 'model and loader', where: 'src/llama-model.*, llama-model-loader.*, llama-arch.*, llama-hparams.*, llama-mmap.*', lines: 12662,
    says: 'Reads a model file and holds the result: the settings, one entry per tensor, and the buffers the weights are in. It also knows which of about 180 architectures a file is.',
    uses: ['lib-vocab', 'lib-memory', 'lib-models', 'ggml-gguf', 'ggml-backend', 'ggml-core'], see: 'load',
  },
  {
    id: 'lib-vocab', row: 'library', name: 'vocabulary', where: 'src/llama-vocab*, src/unicode*', lines: 17919, counted: 'of which 11 019 are a generated table of Unicode',
    says: 'Text to ids and back. One tokeniser per family (SentencePiece, BPE, WordPiece, …), chosen by a key in the file.',
    uses: [], see: 'sample',
  },
  {
    id: 'lib-context', row: 'library', name: 'context', where: 'src/llama-context*, llama-cparams*', lines: 5754,
    says: 'The working state on top of a model, and the conductor of every pass: it validates a batch, asks the memory for room, has the graph built, hands it to ggml and collects the scores.',
    uses: ['lib-batch', 'lib-memory', 'lib-graph', 'lib-model', 'lib-sampler', 'ggml-backend', 'ggml-core'], see: 'context',
  },
  {
    id: 'lib-batch', row: 'library', name: 'batch', where: 'src/llama-batch*', lines: 1913,
    says: 'The form a request is written on, and the code that checks it and cuts it into pieces small enough to compute at once.',
    uses: ['lib-vocab', 'lib-memory'], see: 'process',
  },
  {
    id: 'lib-memory', row: 'library', name: 'memory', where: 'src/llama-memory*, llama-kv-cache*, llama-kv-cells.h', lines: 14168,
    says: 'What a model keeps between passes. For a transformer, the KV cache; for a recurrent model, a state; ten variants in all, behind one interface.',
    uses: ['lib-batch', 'lib-model', 'ggml-backend', 'ggml-core'], see: 'context',
  },
  {
    id: 'lib-graph', row: 'library', name: 'graph helpers', where: 'src/llama-graph*', lines: 6347,
    says: 'The shared bricks every architecture builds its graph from: a normalisation, an attention with its cache, a feed-forward part, the inputs.',
    uses: ['lib-memory', 'lib-model', 'ggml-core'], see: 'graph',
  },
  {
    id: 'lib-models', row: 'library', name: 'architectures', where: 'src/models/ (187 files)', lines: 52283,
    says: 'One file per architecture. Each says three things: which settings to read, which tensors to expect, and which operations, in which order, make one pass.',
    uses: ['lib-graph', 'lib-memory', 'lib-model'], see: 'graph',
  },
  {
    id: 'lib-sampler', row: 'library', name: 'sampler and grammar', where: 'src/llama-sampler*, llama-grammar*', lines: 6497,
    says: 'From a row of scores to one token: a chain of small steps (temperature, top-k, a grammar, …) that all share one interface.',
    uses: ['lib-vocab'], see: 'sample',
  },
  {
    id: 'lib-rest', row: 'library', name: 'the rest', where: 'src/llama-chat*, -adapter*, -quant*, -model-saver*, -impl*, -io*, -ext.h', lines: 4445,
    says: 'Smaller parts: the built-in chat formats, LoRA adapters, quantising and saving a model, logging.',
    uses: ['lib-model', 'ggml-gguf', 'ggml-quants'], see: 'around',
  },

  // -- ggml -------------------------------------------------------------------------------------
  {
    id: 'ggml-core', row: 'ggml', name: 'tensors and graphs', where: 'ggml/src/ggml.c, ggml/include/ggml.h', lines: 10995,
    says: 'The tensor type, every operation as a function that adds a node, and the graph that lists the nodes in the order they must run.',
    uses: [], see: 'boundary',
  },
  {
    id: 'ggml-alloc', row: 'ggml', name: 'allocators', where: 'ggml/src/ggml-alloc.c', lines: 1171,
    says: 'Decide where in a buffer each intermediate result of a graph lives, reusing the space of results that are no longer needed.',
    uses: ['ggml-core'], see: 'boundary',
  },
  {
    id: 'ggml-backend', row: 'ggml', name: 'backends and scheduler', where: 'ggml/src/ggml-backend*.cpp', lines: 6258,
    says: 'The interface a device must offer (buffers, running a graph), the registry of the devices found, and the scheduler that gives each node of a graph to a device.',
    uses: ['ggml-core', 'ggml-alloc', 'be-cpu', 'be-cuda', 'be-metal', 'be-vulkan', 'be-opencl', 'be-sycl', 'be-other'], see: 'boundary',
  },
  {
    id: 'ggml-gguf', row: 'ggml', name: 'gguf', where: 'ggml/src/gguf.cpp', lines: 1742,
    says: 'Reads and writes the file format: the header, the key/value pairs, the tensor records.',
    uses: ['ggml-core'], see: 'load',
  },
  {
    id: 'ggml-quants', row: 'ggml', name: 'quantisation', where: 'ggml/src/ggml-quants.c', lines: 5772,
    says: 'Packs weights into fewer bits and unpacks them: one pair of routines per storage type.',
    uses: [], see: 'boundary',
  },

  // -- backends ---------------------------------------------------------------------------------
  { id: 'be-cpu', row: 'backends', name: 'CPU', where: 'ggml/src/ggml-cpu/', lines: 97157, target: 'ggml-cpu', says: 'Every operation in C and C++, with variants for the vector instructions of each processor family. Always present; the only one this page’s run uses.', uses: [], see: 'boundary' },
  { id: 'be-cuda', row: 'backends', name: 'CUDA', where: 'ggml/src/ggml-cuda/', lines: 53033, target: 'ggml-cuda', says: 'NVIDIA graphics cards. The same sources are also built for AMD (HIP) and Moore Threads (MUSA).', uses: [], see: 'boundary' },
  { id: 'be-metal', row: 'backends', name: 'Metal', where: 'ggml/src/ggml-metal/', lines: 35358, target: 'ggml-metal', says: 'Apple graphics processors. On by default on a Mac.', uses: [], see: 'boundary' },
  { id: 'be-vulkan', row: 'backends', name: 'Vulkan', where: 'ggml/src/ggml-vulkan/', lines: 53945, target: 'ggml-vulkan', says: 'Graphics cards of any vendor, through compute shaders.', uses: [], see: 'boundary' },
  { id: 'be-opencl', row: 'backends', name: 'OpenCL', where: 'ggml/src/ggml-opencl/', lines: 102867, target: 'ggml-opencl', says: 'Mostly for the graphics processors of phones. The largest part of the repository: 285 kernel files.', uses: [], see: 'boundary' },
  { id: 'be-sycl', row: 'backends', name: 'SYCL', where: 'ggml/src/ggml-sycl/', lines: 54774, target: 'ggml-sycl', says: 'Intel graphics processors, among others.', uses: [], see: 'boundary' },
  { id: 'be-other', row: 'backends', name: '11 more', where: 'ggml/src/ggml-{hexagon,openvino,et,webgpu,cann,rpc,virtgpu,zdnn,zendnn,blas,musa}/', lines: 164165, says: 'Phone and server accelerators, the browser (WebGPU), another machine over the network (RPC), and libraries that speed up single operations.', uses: [], see: 'boundary' },

  // -- making the file (drawn beside the map) ---------------------------------------------------
  {
    id: 'convert', row: 'files', name: 'conversion', where: 'convert_hf_to_gguf.py, conversion/ (131 files), gguf-py/', lines: 53566, counted: 'Python',
    says: 'Not part of any program above: Python that turns a model as its authors published it into one GGUF file. One class per model family says how its tensors and settings are renamed.',
    uses: [], see: 'load',
  },
];

export const part = (id: string) => PARTS.find((p) => p.id === id)!;
