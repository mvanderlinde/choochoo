// The loading screen (index.html has it, and starts its bar creeping while the code loads): a little
// railway the engine rides along as the world is built, and what's happening under it. Each step of
// the building has its share of the bar (from..to); within a step the bar goes by how much of it is
// done (step), and creeps on slowly meanwhile, so it never looks stuck.
const el = document.getElementById('loading');
const fill = el?.querySelector('.fill'), engine = el?.querySelector('.engine'), what = el?.querySelector('.what');
let shown = 0, lo = 0, hi = 0, real = 0, t0 = performance.now(), label = '';

function draw() {
  if (!el) return;
  fill.style.animation = 'none'; engine.style.animation = 'bob .5s ease-in-out infinite alternate'; // (not the creep while the code loads: index.html)
  fill.style.width = `${(shown * 100).toFixed(1)}%`;
  engine.style.left = `${(shown * 100).toFixed(1)}%`;
}
// (meanwhile, creep on towards the end of the step, more and more slowly)
// (from wherever the creep while the code loaded got to)
if (el) shown = fill.getBoundingClientRect().width / Math.max(1, el.querySelector('.track').getBoundingClientRect().width);
const creep = setInterval(() => {
  if (window.loadFailed) return;
  const at = Math.max(shown, real), to = lo + 0.85 * (hi - lo);
  if (to > at) { shown = at + (to - at) * 0.02; draw(); }
}, 100);

export const loading = {
  // the next step: its share of the bar, and what to say about it
  phase(from, to, text) {
    const now = performance.now();
    if (label) console.debug(`[loading] ${label} ${Math.round(now - t0)} ms`);
    t0 = now; label = text;
    lo = from; hi = to; real = Math.max(real, from); shown = Math.max(shown, from);
    if (what && !window.loadFailed) what.textContent = text;
    draw();
  },
  // how much of this step is done (0-1)
  step(k) { real = Math.max(real, lo + (hi - lo) * Math.min(1, k)); shown = Math.max(shown, real); draw(); },
  // let the page show the bar (between pieces of work); not held up long in a hidden tab
  frame() {
    return new Promise((res) => {
      let done = false;
      const go = () => { if (!done) { done = true; res(); } };
      requestAnimationFrame(() => setTimeout(go, 0));
      setTimeout(go, 100);
    });
  },
  // all done: fill the bar, and fade it away to show the world (and the Play button)
  done() {
    this.phase(1, 1, 'Ready!');
    clearInterval(creep);
    shown = 1; draw();
    if (!el) return;
    el.classList.add('done');
    setTimeout(() => el.remove(), 700);
  },
};
