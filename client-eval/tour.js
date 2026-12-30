// First-visit guide for reviewers who have never used a 3D viewer.
// It runs beside the model, never over it, so each step can be tried for real, and it moves on by itself
// once the reviewer has done the thing it describes. Wording and pictures follow the device in use.

const SVG = 'http://www.w3.org/2000/svg';
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
function svg(markup) {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', '0 0 120 84'); el.setAttribute('class', 'gest'); el.setAttribute('aria-hidden', 'true');
  el.innerHTML = markup;
  return el;
}

// Touch or mouse? Start from what the device reports, then follow what the person actually uses,
// because many laptops have touch screens and many tablets have mice.
let touch = (() => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } })();
const deviceListeners = new Set();
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    const now = e.pointerType === 'touch' || e.pointerType === 'pen';
    if (e.pointerType && now !== touch) { touch = now; for (const f of deviceListeners) f(touch); }
  }, { capture: true, passive: true });
}
export const isTouch = () => touch;
export function onDeviceChange(f) { deviceListeners.add(f); return () => deviceListeners.delete(f); }

// The same four actions, said the way this device does them.
export function words() {
  return touch ? {
    rotate: 'Drag with one finger', zoom: 'Pinch with two fingers', move: 'Drag with two fingers',
    spot: 'Quickly tap twice on a spot', spotShort: 'tap a spot twice', open: 'Tap', press: 'tap',
  } : {
    rotate: 'Click and drag', zoom: 'Scroll, or pinch on a trackpad', move: 'Right-click and drag',
    spot: 'Double-click a spot', spotShort: 'double-click a spot', open: 'Click', press: 'click',
  };
}

const MODEL = '<ellipse class="g-model" cx="60" cy="40" rx="40" ry="15"/><path class="g-model" d="M96 40l16-10v20z"/>';
const FINGER = '<g class="g-hand"><circle class="g-ring" r="11"/><circle class="g-tip" r="6"/></g>';
const CURSOR = '<g class="g-hand"><circle class="g-ring" r="10"/><path class="g-cursor" d="M0 0v17l4.6-4.2 3 6.6 3-1.4-3-6.4h6z"/></g>';
const ART = {
  rotate: (t) => svg(`${MODEL}<path class="g-arrow" d="M30 70q30 12 60 0"/><path class="g-arrow" d="M84 66l7 4-7 5"/><path class="g-arrow" d="M36 66l-7 4 7 5"/><g class="g-swipe">${t ? FINGER : CURSOR}</g>`),
  zoom: (t) => svg(t
    ? `${MODEL}<g class="g-pinch-a">${FINGER}</g><g class="g-pinch-b">${FINGER}</g>`
    : `<g class="g-grow">${MODEL}</g><g transform="translate(96 46)"><rect class="g-mouse" x="-11" y="-18" width="22" height="34" rx="11"/><rect class="g-wheel" x="-2" y="-12" width="4" height="9" rx="2"/><path class="g-arrow" d="M-4 -24l4-5 4 5M-4 22l4 5 4-5"/></g>`),
  motion: () => svg('<rect class="g-track" x="14" y="46" width="92" height="5" rx="2"/><circle class="g-knob" cx="14" cy="48.500" r="7"/><path class="g-play" d="M22 14v20l17-10z"/><rect class="g-pause" x="52" y="14" width="6" height="20"/><rect class="g-pause" x="63" y="14" width="6" height="20"/><text class="g-text" x="82" y="30">0.25×</text>'),
  spot: (t) => svg(`${MODEL}<g transform="translate(52 36)"><circle class="g-rip g-rip1" r="6"/><circle class="g-rip g-rip2" r="6"/><circle class="g-orb" r="6"/></g><g class="g-tap" transform="translate(56 40)">${t ? FINGER : CURSOR}</g>`),
  write: () => svg('<rect class="g-box" x="12" y="10" width="96" height="40" rx="2"/><path class="g-line g-type1" d="M20 22h60"/><path class="g-line g-type2" d="M20 32h42"/><rect class="g-post" x="12" y="58" width="96" height="18" rx="2"/><text class="g-posttext" x="60" y="71" text-anchor="middle">POST COMMENT</text>'),
  read: () => svg(`${MODEL}<g transform="translate(48 37)"><circle class="g-rip g-rip1" r="7"/><circle class="g-orb" r="7"/><text class="g-orbnum" y="3.500" text-anchor="middle">1</text></g><path class="g-bubble" d="M66 8h44v22H82l-8 8v-8h-8z"/><path class="g-line" d="M72 16h32M72 23h22"/>`),
  done: () => svg('<circle class="g-check-bg" cx="60" cy="42" r="26"/><path class="g-check" d="M47 43l9 9 18-20"/>'),
};

const KEY = 'ce-guide-v1', KEY_MOTION = 'ce-guide-motion-v1';
const recall = (k) => { try { return localStorage.getItem(k) === 'done'; } catch { return false; } };
const remember = (k) => { try { localStorage.setItem(k, 'done'); } catch {} };
export const guideSeen = () => recall(KEY);

// stage: the element the model sits in. viewer: for reading the camera. animated: the task has a timeline.
// hasPins(): whether any comment dots are showing. Returns { start(full), event(name), stop(), running }.
export function createTour({ stage, viewer, animated, hasPins, onClose }) {
  let i = -1, steps = [], card = null, poll = 0, lit = null, base = null, advancing = 0, offDevice = null;
  const mark = (el) => { if (lit) lit.classList.remove('tour-target'); lit = el || null; if (lit) lit.classList.add('tour-target'); };
  const q = (sel) => document.querySelector(sel);
  const val = (v) => (typeof v === 'function' ? v() : v);

  const all = () => {
    const w = words();
    return [
      { id: 'rotate', art: 'rotate', target: () => stage, title: 'Turn the model',
        text: `${w.rotate} anywhere on the model to turn it around. Try it now.`,
        watch: () => { const v = viewer.viewState(); return Math.abs(v.az - base.az) > 0.3 || Math.abs(v.pol - base.pol) > 0.18; } },
      { id: 'zoom', art: 'zoom', target: () => stage, title: 'Get closer',
        text: `${w.zoom} to move in and out. ${w.move} to slide the model sideways. “Reset view” puts it back if you get lost.`,
        watch: () => Math.abs(viewer.viewState().dist / base.dist - 1) > 0.1 },
      animated && { id: 'motion', art: 'motion', target: () => q('.transport'), title: 'Control the movement',
        text: `The bar at the bottom plays the animation. Pause it, drag the line to any moment, or pull “Speed” to the left to watch in slow motion.`,
        on: 'transport' },
      { id: 'spot', art: 'spot', target: () => stage, title: 'Point at what you mean',
        text: `${w.spot} of the model, right on the part you want to talk about. A glowing dot marks it.` + (animated ? ' The animation pauses so you can type.' : ''),
        on: 'spot' },
      { id: 'write', art: 'write', target: () => q('.vpanel .writer') || q('.vpanel'), title: 'Say what you see',
        text: `Type your comment in plain words and ${w.press} “Post comment”. Only practising? Choose “Cancel” and nothing is saved.`,
        on: ['posted', 'cancel'] },
      { id: 'read', art: 'read', target: () => q('.vpanel'), title: 'Read and reply',
        text: () => hasPins() ? `Every glowing dot is a comment, yours or someone else’s. ${w.open} a dot, or its line in the list, to read it and reply.`
          : `Comments show up as glowing dots on the model and as a list beside it. ${w.open} one to read it and reply.`,
        on: () => (hasPins() ? 'orb' : null) },
      { id: 'done', art: 'done', target: () => q('.vbar a'), title: 'That’s all there is to it',
        text: 'Comment on as many spots as you like. When you have said what you want to say, “← Checklist” takes you to the next item. “? Help” shows this guide again.',
        last: true },
    ].filter(Boolean);
  };

  function draw() {
    const s = steps[i], solo = steps.length === 1, on = val(s.on), target = s.target && s.target();
    if (!card) { card = h('section', { class: 'coach', role: 'dialog', 'aria-label': 'Quick guide' }); (stage.parentElement || stage).append(card); stage.classList.add('touring'); }
    const tryIt = !!(s.watch || on) && !s.last;   // a step to try on the model: gold stays on the model, not on a button
    const next = h('button', { class: 'btn sm ' + (tryIt ? 'ghost' : 'go'), type: 'button', onclick: () => go(i + 1) }, s.last ? 'Start reviewing' : tryIt ? 'Skip this step' : solo ? 'Got it' : 'Next');
    card.replaceChildren(
      h('div', { class: 'cart' }, ART[s.art](touch)),
      h('div', { class: 'cbody', 'aria-live': 'polite' },
        solo ? null : h('p', { class: 'cstep' }, `Step ${i + 1} of ${steps.length}`, h('span', { class: 'cdots', 'aria-hidden': 'true' }, steps.map((_, n) => h('i', { class: n < i ? 'past' : n === i ? 'now' : '' })))),
        h('h2', { text: s.title }), h('p', { class: 'ctext', text: val(s.text) }),
        h('p', { class: 'cok', hidden: true }, '✓ That’s it!'),
        h('div', { class: 'crow' },
          i > 0 ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => go(i - 1) }, 'Back') : null, next,
          s.last || solo ? null : h('button', { class: 'link small', type: 'button', onclick: () => stop(true) }, 'Skip the guide'))));
    // On a phone the guide sits over whichever half of the screen this step does not need.
    card.classList.toggle('high', !!target && !stage.contains(target) && target !== stage);
    mark(target);
    base = viewer.viewState();
  }
  function go(n) {
    clearTimeout(advancing); advancing = 0;
    if (n >= steps.length) return stop(true);
    i = Math.max(0, n); draw();
  }
  function achieved() {
    if (advancing || i < 0) return;
    const ok = card.querySelector('.cok'); if (ok) ok.hidden = false;
    card.classList.add('won');
    advancing = setTimeout(() => { advancing = 0; card.classList.remove('won'); go(i + 1); }, 1100);
  }
  function start(full = true) {
    stop(false);
    steps = full ? all() : all().filter((s) => s.id === 'motion');
    if (!steps.length) return;
    i = 0; draw();
    poll = setInterval(() => { const s = steps[i]; if (s && s.watch && !advancing && s.watch()) achieved(); }, 180);
    offDevice = onDeviceChange(() => { if (i >= 0 && !advancing) { const keep = steps[i].id; steps = full ? all() : all().filter((s) => s.id === 'motion'); i = Math.max(0, steps.findIndex((s) => s.id === keep)); draw(); } });
  }
  function stop(finished) {
    clearInterval(poll); clearTimeout(advancing); poll = advancing = 0;
    if (offDevice) { offDevice(); offDevice = null; }
    const was = i >= 0; i = -1; mark(null);
    if (card) { card.remove(); card = null; stage.classList.remove('touring'); }
    if (was && finished) { if (steps.some((s) => s.id === 'rotate')) remember(KEY); if (animated) remember(KEY_MOTION); onClose && onClose(); }
  }
  // Things the page tells the guide about: 'spot', 'posted', 'cancel', 'orb', 'transport'.
  function event(name) {
    if (i < 0) return;
    const s = steps[i], want = [].concat(val(s.on) || []);
    if (want.includes(name)) return achieved();
    // Someone who jumps ahead (double-clicks during step one, say) is taken to the step they reached.
    const jump = name === 'spot' ? steps.findIndex((x) => x.id === 'write') : name === 'orb' ? -1 : -1;
    if (name === 'spot' && jump > i) { clearTimeout(advancing); advancing = 0; go(jump); }
    else if ((name === 'posted' || name === 'cancel') && s.id !== 'write') mark(s.target && s.target());
  }
  return {
    start, stop, event,
    get running() { return i >= 0; },
    // First visit: the whole guide. First animated task after that: just the timeline step.
    auto() { if (!recall(KEY)) start(true); else if (animated && !recall(KEY_MOTION)) start(false); },
    retarget() { if (i >= 0) mark(steps[i].target && steps[i].target()); },
  };
}
