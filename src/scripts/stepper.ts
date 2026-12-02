// Step-through figures: one drawing, a list of steps, and at each step some parts of the drawing
// lit, some present, and a marker moved to where the data is. Used by the figures of the
// "Inside llama.cpp" page. Everything is declared in the markup:
//
//   <figure data-stepper data-interval="4200">
//     <button data-go="0">…</button>           one per step (the strip of step names)
//     <g data-at="2 3">…</g>                   gets class "on" at steps 2 and 3
//     <g data-from="2" data-until="5">…</g>    gets class "shown" from step 2 to step 5
//     <g data-mover data-path="0:40,60 2:300,60">…</g>   moved to the last point at or before the step
//     <div data-step="2">…</div>               the text of step 2 (the others are hidden)
//     <button data-prev> <button data-next> <button data-play> <span data-count>
//   </figure>
//
// A figure plays by itself the first time it is scrolled into view, unless the reader asked the
// system for less motion; any click on a step, on previous or on next stops it.

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const numbers = (s: string | undefined) =>
  (s ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map(Number);

function setup(root: HTMLElement) {
  const texts = [...root.querySelectorAll<HTMLElement>('[data-step]')];
  const count = Math.max(...texts.map((t) => Number(t.dataset.step))) + 1;
  const interval = Number(root.dataset.interval ?? 4200);
  const gos = [...root.querySelectorAll<HTMLElement>('[data-go]')];
  const ats = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-at]')];
  const spans = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-from], [data-until]')];
  const movers = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-mover]')].map((el) => ({
    el,
    path: (el.dataset.path ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => {
        const [step, xy] = p.split(':');
        const [x, y] = xy.split(',').map(Number);
        return { step: Number(step), x, y };
      }),
  }));
  const play = root.querySelector<HTMLButtonElement>('[data-play]');
  const counter = root.querySelector<HTMLElement>('[data-count]');

  let step = 0;
  let timer: number | undefined;

  const show = (n: number) => {
    step = Math.max(0, Math.min(count - 1, n));
    root.dataset.current = String(step);
    for (const t of texts) t.hidden = Number(t.dataset.step) !== step;
    for (const g of gos) {
      const i = Number(g.dataset.go);
      g.classList.toggle('on', i === step);
      g.classList.toggle('done', i < step);
      g.setAttribute('aria-current', i === step ? 'step' : 'false');
    }
    for (const el of ats) el.classList.toggle('on', numbers(el.dataset.at).includes(step));
    for (const el of spans) {
      const from = el.dataset.from === undefined ? 0 : Number(el.dataset.from);
      const until = el.dataset.until === undefined ? count : Number(el.dataset.until);
      el.classList.toggle('shown', step >= from && step <= until);
    }
    for (const { el, path } of movers) {
      const at = [...path].reverse().find((p) => p.step <= step);
      el.classList.toggle('shown', at !== undefined);
      if (at) el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    }
    if (counter) counter.textContent = `${step + 1} / ${count}`;
    if (play) play.dataset.end = String(step === count - 1);
  };

  const stop = () => {
    window.clearInterval(timer);
    timer = undefined;
    root.classList.remove('playing');
    play?.setAttribute('aria-pressed', 'false');
  };

  const start = () => {
    if (step === count - 1) show(0);
    root.classList.add('playing');
    play?.setAttribute('aria-pressed', 'true');
    timer = window.setInterval(() => {
      if (step >= count - 1) stop();
      else show(step + 1);
    }, interval);
  };

  for (const g of gos) {
    g.addEventListener('click', () => {
      stop();
      show(Number(g.dataset.go));
    });
  }
  root.querySelector('[data-prev]')?.addEventListener('click', () => {
    stop();
    show(step - 1);
  });
  root.querySelector('[data-next]')?.addEventListener('click', () => {
    stop();
    show(step + 1);
  });
  play?.addEventListener('click', () => (timer === undefined ? start() : stop()));
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return;
    e.preventDefault();
    stop();
    show(step + (e.key === 'ArrowRight' ? 1 : -1));
  });

  show(0);
  root.classList.add('ready');

  if (!reduced() && root.dataset.autoplay !== 'false') {
    const seen = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          seen.disconnect();
          start();
        }
      },
      { threshold: 0.5 },
    );
    // the drawing, not the whole figure: with its text a figure can be taller than the screen
    seen.observe(root.querySelector('.stage') ?? root);
  }
}

for (const root of document.querySelectorAll<HTMLElement>('[data-stepper]')) {
  if (root.dataset.stepperReady) continue;
  root.dataset.stepperReady = 'true';
  setup(root);
}

export {};
