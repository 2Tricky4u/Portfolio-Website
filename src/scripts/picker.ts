// Pick-a-part figures: a drawing whose parts can be pointed at, and one panel of text per part.
// Used by the map and the file figure of the "Inside llama.cpp" page. Declared in the markup:
//
//   <figure data-picker data-default="libllama">
//     <button data-pick="libllama">…</button>     any number of elements may share one id
//     <div data-detail="libllama">…</div>         shown while that id is the picked one
//     <path data-link="tools libllama">…</path>   gets class "on" while either end is picked
//   </figure>
//
// Pointing (hover) previews a part; a click or keyboard focus keeps it.

function setup(root: HTMLElement) {
  const picks = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-pick]')];
  const details = [...root.querySelectorAll<HTMLElement>('[data-detail]')];
  const links = [...root.querySelectorAll<HTMLElement | SVGElement>('[data-link]')];
  let kept = root.dataset.default ?? picks[0]?.dataset.pick ?? '';

  const show = (id: string) => {
    root.dataset.current = id;
    // a part may say which parts it uses (data-uses="a b"): those get "uses" while it is picked,
    // and the parts that use the picked one get "usedby"
    const uses = new Set(
      picks.filter((p) => p.dataset.pick === id).flatMap((p) => (p.dataset.uses ?? '').split(/\s+/).filter(Boolean)),
    );
    for (const p of picks) {
      const on = p.dataset.pick === id;
      p.classList.toggle('on', on);
      p.classList.toggle('uses', !on && uses.has(p.dataset.pick ?? ''));
      p.classList.toggle('usedby', !on && (p.dataset.uses ?? '').split(/\s+/).includes(id));
      if (p instanceof HTMLButtonElement) p.setAttribute('aria-pressed', String(on));
    }
    for (const d of details) d.hidden = d.dataset.detail !== id;
    for (const l of links) l.classList.toggle('on', (l.dataset.link ?? '').split(/\s+/).includes(id));
  };

  for (const p of picks) {
    const id = p.dataset.pick ?? '';
    p.addEventListener('mouseenter', () => show(id));
    p.addEventListener('mouseleave', () => show(kept));
    p.addEventListener('focus', () => {
      kept = id;
      show(id);
    });
    p.addEventListener('click', () => {
      kept = id;
      show(id);
    });
  }

  show(kept);
  root.classList.add('ready');
}

for (const root of document.querySelectorAll<HTMLElement>('[data-picker]')) {
  if (root.dataset.pickerReady) continue;
  root.dataset.pickerReady = 'true';
  setup(root);
}

export {};
