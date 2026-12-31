// xrprof client eval: the page. Talks to the backend at client-eval.xrprof.org.
//   Reviewers sign in with a project password and a name, then work through a checklist.
//   The developer signs in with the developer password to create projects and answer comments.
import { PRESETS, buildTasks } from './presets.js?v=2';
import { createTour, words, guideSeen, onDeviceChange } from './tour.js?v=1';

const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const API = local ? 'http://' + location.hostname + ':8787' : 'https://client-eval.xrprof.org';
const app = document.getElementById('app'), toastEl = document.getElementById('toast');
const linkSlug = (new URLSearchParams(location.search).get('p') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 48);

/* ---------- small helpers ---------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null) continue;
    if (k.startsWith('aria-')) { el.setAttribute(k, String(v)); continue; }
    if (v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
// replaceChildren that skips empty slots
function fill(el, ...kids) { el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false)); return el; }
let toastTimer = 0;
function toast(msg) {
  toastEl.textContent = msg; toastEl.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('on'), 3200);
}
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 50) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
const secs = (t) => t.toFixed(2) + ' s';
const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

let session = null;
try { session = JSON.parse(localStorage.getItem('ce.session') || 'null'); } catch {}
function setSession(s) {
  session = s;
  try { s ? localStorage.setItem('ce.session', JSON.stringify(s)) : localStorage.removeItem('ce.session'); } catch {}
}
class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (session) headers.Authorization = 'Bearer ' + session.token;
  let body = opts.body;
  if (body && !(body instanceof ArrayBuffer) && !(body instanceof Uint8Array)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  let r;
  try { r = await fetch(API + path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body }); }
  catch { throw new ApiError(0, 'Could not reach the review server. Check your connection and try again.'); }
  let data = {};
  try { data = await r.json(); } catch {}
  if (r.status === 401 && session) { setSession(null); location.hash = ''; render(); throw new ApiError(401, 'Your sign-in ended. Please sign in again.'); }
  if (!r.ok) throw new ApiError(r.status, data.error || 'Something went wrong. Please try again.');
  return data;
}
const isAdmin = () => session && session.role === 'admin';

/* ---------- routing ---------- */
let cleanup = null;
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
function render() {
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  document.body.classList.remove('in-viewer');
  app.replaceChildren();
  if (!session) return viewGate();
  const m = location.hash.match(/^#\/p\/([a-z0-9-]+)(?:\/(setup)|\/t\/([a-z0-9-]+))?$/);
  if (!isAdmin()) {
    if (m && m[1] === session.slug && m[3]) return viewTask(m[1], m[3]);
    return viewProject(session.slug);
  }
  if (!m) return viewAdmin();
  if (m[2]) return viewSetup(m[1]);
  if (m[3]) return viewTask(m[1], m[3]);
  return viewProject(m[1]);
}
window.addEventListener('hashchange', render);

function shell(title, ...kids) {
  const who = session ? h('div', { class: 'who' },
    h('span', {}, 'Signed in as ', h('b', { text: session.name }), isAdmin() ? ' (developer)' : ''),
    h('button', { class: 'link', type: 'button', onclick: () => { setSession(null); location.hash = ''; render(); } }, 'Sign out')) : null;
  app.append(h('div', { class: 'page' },
    h('header', { class: 'top' }, h('a', { class: 'mark', href: '../', title: 'xrprof home' }, 'xrprof'), h('span', { class: 'crumb' }, 'Client eval'), who),
    h('main', {}, title ? h('h1', { text: title }) : null, ...kids)));
}
const errBox = () => h('p', { class: 'err', role: 'alert' });
function busy(btn, on, label) {
  if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Working…'; btn.disabled = true; }
  else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
}

/* ---------- sign in ---------- */
function viewGate() {
  let dev = location.hash === '#dev';
  const draw = () => {
    app.replaceChildren();
    const err = errBox(), setup = h('div', { class: 'setup', hidden: true },
      h('b', {}, 'No developer password has been set yet.'),
      h('ol', {},
        h('li', {}, 'In Cloudflare, open Compute, then Workers & Pages, then xrprof-client-eval.'),
        h('li', {}, 'Go to Settings, then Variables and Secrets, and add one.'),
        h('li', {}, 'Type: Secret. Name: ', h('code', {}, 'ADMIN_PASSWORD'), '. Value: a password only you know.'),
        h('li', {}, 'Save and deploy, then sign in here with it.')));
    const name = h('input', { class: 'field', id: 'gname', type: 'text', maxLength: 40, autocomplete: 'name', required: true, value: dev ? 'Daniel' : '' });
    const pw = h('input', { class: 'field', id: 'gpw', type: 'password', autocomplete: 'current-password', required: true });
    const btn = h('button', { class: 'btn', type: 'submit' }, dev ? 'Sign in' : 'Start reviewing');
    const form = h('form', { class: 'card gate', autocomplete: 'on', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = ''; setup.hidden = true; busy(btn, true, 'Signing in…');
      try {
        const out = dev ? await api('/api/admin/login', { body: { name: name.value, password: pw.value } })
          : await api('/api/join', { body: { name: name.value, password: pw.value, slug: linkSlug || undefined } });
        setSession({ token: out.token, name: out.name, role: out.role, slug: out.slug || null });
        location.hash = ''; render();
      } catch (ex) {
        if (ex.message === 'not-configured') setup.hidden = false; else err.textContent = ex.message;
        busy(btn, false);
      }
    } },
      h('h2', {}, dev ? 'Developer sign-in' : 'Reviewer sign-in'),
      h('p', { class: 'dim' }, dev ? 'Reviewers don\u2019t need this. They sign in with a project password.'
        : 'No account needed. Type the name you want shown beside your comments, and the password you were sent. A short guide will show you around.'),
      h('label', { for: 'gname' }, dev ? 'Name shown on your replies' : 'Your name'), name,
      h('label', { for: 'gpw' }, dev ? 'Developer password' : 'Project password'), pw,
      err, btn, setup);
    shell('Client review', h('p', { class: 'lead' }, 'A private space to inspect 3D models and animations and leave comments on exactly the spot you mean.'), form,
      h('p', { class: 'dim small' }, h('button', { class: 'link', type: 'button', onclick: () => { dev = !dev; draw(); } }, dev ? 'I\u2019m a reviewer' : 'Developer sign-in')));
    name.value ? pw.focus() : name.focus();
  };
  draw();
}

/* ---------- developer: all projects ---------- */
async function viewAdmin() {
  const list = h('div', { class: 'cards' }, h('p', { class: 'dim' }, 'Loading…'));
  const err = errBox();
  const nm = h('input', { class: 'field', id: 'pn', type: 'text', maxLength: 80, required: true, placeholder: 'Hatfield Blue Whale' });
  const pw = h('input', { class: 'field', id: 'pp', type: 'text', minLength: 6, maxLength: 80, required: true, autocomplete: 'off', placeholder: 'At least 6 characters' });
  const ps = h('select', { class: 'field', id: 'ps' }, PRESETS.map((p) => h('option', { value: p.id, text: p.name })));
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Create project');
  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; busy(btn, true);
    try {
      const preset = PRESETS.find((p) => p.id === ps.value);
      const out = await api('/api/admin/projects', { body: { name: nm.value, password: pw.value, intro: preset.intro } });
      try { sessionStorage.setItem('ce.preset.' + out.slug, preset.id); sessionStorage.setItem('ce.pw.' + out.slug, pw.value); } catch {}
      go('#/p/' + out.slug + '/setup');
    } catch (ex) { err.textContent = ex.message; busy(btn, false); }
  } },
    h('h2', {}, 'New project'),
    h('label', { for: 'pn' }, 'Project name'), nm,
    h('label', { for: 'pp' }, 'Reviewer password'), pw,
    h('p', { class: 'dim small' }, 'Everyone reviewing this project shares this password. It is stored scrambled and cannot be shown again, so note it down.'),
    h('label', { for: 'ps' }, 'Checklist to start from'), ps, err, btn);
  shell('Projects', list, form);
  try {
    const { projects } = await api('/api/admin/projects');
    list.replaceChildren(...(projects.length ? projects.map((p) => h('a', { class: 'card proj', href: '#/p/' + p.slug },
      h('h3', { text: p.name }),
      h('p', { class: 'dim' }, p.tasks + (p.tasks === 1 ? ' task' : ' tasks') + ' \u00b7 ' + p.reviewers + (p.reviewers === 1 ? ' reviewer' : ' reviewers') + ' \u00b7 ' + p.comments + (p.comments === 1 ? ' comment' : ' comments')),
      p.open ? h('span', { class: 'chip hot' }, p.open + ' open') : h('span', { class: 'chip' }, 'Nothing open'))) : [h('p', { class: 'dim' }, 'No projects yet. Create the first one below.')]));
  } catch (ex) { list.replaceChildren(h('p', { class: 'err', text: ex.message })); }
}

/* ---------- a project's checklist ---------- */
async function viewProject(slug) {
  const body = h('div', {}, h('p', { class: 'dim' }, 'Loading…'));
  shell('', body);
  let p;
  try { p = await api(isAdmin() ? '/api/admin/projects/' + slug : '/api/p/' + slug); }
  catch (ex) { fill(body, h('p', { class: 'err', text: ex.message }), isAdmin() ? h('a', { class: 'btn ghost', href: '#/' }, 'All projects') : null); return; }
  document.title = p.name + ' | Client Eval';
  const done = p.tasks.filter((t) => t.done).length, next = p.tasks.find((t) => !t.done && t.file);
  const started = p.tasks.some((t) => t.done || t.opened), w = words();
  const items = p.tasks.map((t, i) => {
    const ready = !!t.file;
    const status = !ready ? 'Not ready yet: no model uploaded'
      : isAdmin() ? (t.threads ? t.threads + (t.threads === 1 ? ' thread' : ' threads') + (t.open ? ', ' + t.open + ' open' : ', none open') : 'No comments yet')
      : t.done ? 'Reviewed \u00b7 you left ' + t.mine + (t.mine === 1 ? ' comment' : ' comments')
      : t.opened ? 'Opened \u00b7 leave a comment to mark it reviewed' : 'Not started';
    return h('li', { class: 'task' + (t.done ? ' done' : '') + (t === next && !isAdmin() ? ' next' : '') },
      h('span', { class: 'box', role: 'img', 'aria-label': t.done ? 'Reviewed' : 'Not yet reviewed' }, t.done ? '\u2713' : ''),
      h('div', { class: 'tinfo' }, h('h3', {}, (i + 1) + '. ' + t.title), h('p', { class: 'dim', text: status })),
      ready ? h('a', { class: 'btn' + (t.done && !isAdmin() ? ' ghost' : '') + (t === next && !isAdmin() ? ' go' : ''), href: '#/p/' + slug + '/t/' + t.id, 'aria-label': (t === next && !isAdmin() ? (started ? 'Continue: ' : 'Start here: ') : '') + t.title },
        t.done && !isAdmin() ? 'Open again' : t === next && !isAdmin() ? (started ? 'Continue \u2192' : 'Start here \u2192') : t.title) : null);
  });
  const kids = [
    isAdmin() ? h('p', {}, h('a', { class: 'link', href: '#/' }, '\u2190 All projects')) : null,
    h('h1', { text: p.name }),
    p.intro ? h('p', { class: 'lead', text: p.intro }) : null,
    !isAdmin() && !started && next ? h('section', { class: 'card welcome' },
      h('h2', {}, 'Welcome, ' + session.name.trim().replace(/\.$/, '') + '. New to this? It\u2019s simple.'),
      h('ol', { class: 'wsteps' },
        h('li', {}, h('span', { class: 'wn' }, '1'), h('span', {}, h('b', {}, 'Press the gold \u201cStart here\u201d button'), ' below to open the first item.')),
        h('li', {}, h('span', { class: 'wn' }, '2'), h('span', {}, h('b', {}, 'A short guide shows you how'), ' to turn the model, zoom in and watch it move. It takes about a minute.')),
        h('li', {}, h('span', { class: 'wn' }, '3'), h('span', {}, h('b', {}, 'Point at anything that looks wrong'), ' and say why, in your own words. There are no wrong answers, and you can\u2019t break anything.'))),
      h('p', { class: 'dim small' }, 'Nothing to install. You can stop at any time and come back with the same link; your comments are kept.')) : null,
    isAdmin() ? null : h('p', { class: 'progress' }, h('b', {}, done + ' of ' + p.tasks.length), ' reviewed', done === p.tasks.length && p.tasks.length ? '. Thank you, that\u2019s everything.' : ''),
    p.tasks.length ? h('ol', { class: 'tasks' }, items) : h('p', { class: 'dim' }, isAdmin() ? 'This project has no tasks yet. Open project setup to upload a model.' : 'Nothing to review yet. Please check back soon.'),
    h('section', { class: 'card how' }, h('h2', {}, 'How reviewing works'),
      h('ul', {},
        h('li', {}, h('b', {}, 'Look around: '), w.rotate.toLowerCase() + ' to turn the model. ' + w.zoom + ' to zoom. ' + w.move + ' to slide it.'),
        h('li', {}, h('b', {}, 'Comment on a spot: '), w.spotShort + ' on the model. A glowing dot marks the place.'),
        h('li', {}, h('b', {}, 'Join a conversation: '), w.press + ' any dot to read it and reply.'),
        h('li', {}, h('b', {}, 'Finish a task: '), 'once you have left a comment or a note, it is ticked off here.')),
      h('p', { class: 'dim small' }, 'Inside each task, the \u201c? Help\u201d button walks you through this step by step.')),
  ];
  if (isAdmin()) {
    const exportAs = async (e, kind) => {
      busy(e.currentTarget, true, 'Preparing…'); const btn = e.currentTarget;
      try {
        const data = await api('/api/admin/projects/' + slug + '/export');
        const stamp = new Date(data.exported).toISOString().slice(0, 10);
        if (kind === 'csv') download(slug + '-comments-' + stamp + '.csv', exportCsv(data), 'text/csv');
        else download(slug + '-comments-' + stamp + '.md', exportMarkdown(data), 'text/markdown');
      } catch (ex) { toast(ex.message); }
      busy(btn, false);
    };
    kids.push(h('p', { class: 'row' }, h('a', { class: 'btn ghost', href: '#/p/' + slug + '/setup' }, 'Project setup')));
    kids.push(h('section', { class: 'card' }, h('h2', {}, 'Export comments'),
      h('p', {}, 'Download everything reviewers have said, with the task, spot, moment, replies and status of each comment. The report file is written to be read by a person or handed to an AI assistant for a summary; the spreadsheet has one row per comment.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: (e) => exportAs(e, 'md') }, 'Download report file (.md)'),
        h('button', { class: 'btn ghost', type: 'button', onclick: (e) => exportAs(e, 'csv') }, 'Download spreadsheet (.csv)'))));
    kids.push(h('section', {}, h('h2', {}, 'Reviewers'), p.people.length ? h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Name'), p.tasks.map((t) => h('th', { text: t.title })), h('th', {}, 'Last seen'))),
      h('tbody', {}, p.people.map((r) => h('tr', {}, h('td', { text: r.name }),
        p.tasks.map((t) => { const s = r.tasks[t.id] || {}; return h('td', { class: s.comments ? 'yes' : '' }, s.comments ? '\u2713 ' + s.comments : s.opened ? 'Opened' : '\u2014'); }),
        h('td', { class: 'dim', text: ago(r.seen) })))))) : h('p', { class: 'dim' }, 'Nobody has signed in yet.')));
  }
  body.replaceChildren(...kids.filter(Boolean));
}

/* ---------- developer: project setup ---------- */
async function viewSetup(slug) {
  const body = h('div', {}, h('p', { class: 'dim' }, 'Loading…'));
  shell('', body);
  const { readClips, fetchModel, rememberModel } = await import('./viewer.js?v=6');
  let p, tasks, clipsOf = new Map(); // model id -> [{ name, duration }]
  const load = async () => { p = await api('/api/admin/projects/' + slug); tasks = p.tasks.map((t) => ({ id: t.id, kind: t.kind, title: t.title, guide: t.guide, file: t.file, clips: t.clips.map((c) => ({ ...c })) })); };
  try { await load(); } catch (ex) { body.replaceChildren(h('p', { class: 'err', text: ex.message }), h('a', { class: 'btn ghost', href: '#/' }, 'All projects')); return; }
  const fileUrl = (id) => API + '/api/p/' + slug + '/file/' + id;
  const clipsFor = async (id) => {
    if (!id) return [];
    if (!clipsOf.has(id)) clipsOf.set(id, readClips(await fetchModel(fileUrl(id), session.token, id)).catch(() => []));
    return clipsOf.get(id);
  };
  const link = location.origin + location.pathname + '?p=' + slug;
  let knownPw = ''; try { knownPw = sessionStorage.getItem('ce.pw.' + slug) || ''; } catch {}

  const draw = async () => {
    const file = p.files[p.files.length - 1] || null, clips = await clipsFor(file && file.id);
    const err = errBox(), upErr = errBox();
    /* share */
    const share = h('section', { class: 'card' }, h('h2', {}, 'Share with reviewers'),
      h('p', {}, 'Send reviewers this link and the reviewer password. They pick their own name when they sign in.'),
      h('div', { class: 'copy' }, h('code', { text: link }), h('button', { class: 'btn ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { toast('Copy it from the box'); } } }, 'Copy link')),
      knownPw ? h('p', { class: 'dim small' }, 'Reviewer password you just set: ', h('code', { text: knownPw }), '. It will not be shown again after you close this tab.') : null,
      (() => {
        const np = h('input', { class: 'field', type: 'text', minLength: 6, maxLength: 80, autocomplete: 'off', placeholder: 'New reviewer password', 'aria-label': 'New reviewer password' });
        return h('form', { class: 'inline', onsubmit: async (e) => { e.preventDefault(); try { await api('/api/admin/projects/' + slug, { method: 'PATCH', body: { password: np.value } }); knownPw = np.value; toast('Password changed. Reviewers must sign in again.'); draw(); } catch (ex) { toast(ex.message); } } },
          np, h('button', { class: 'btn ghost', type: 'submit' }, 'Change password'));
      })());
    /* model */
    const pick = h('input', { type: 'file', accept: '.glb,model/gltf-binary', hidden: true, onchange: async () => {
      const f = pick.files[0]; if (!f) return;
      upErr.textContent = ''; busy(upBtn, true, 'Reading model…');
      try {
        if (f.size > 40 * 1024 * 1024) throw new Error('That file is larger than 40 MB.');
        const buf = await f.arrayBuffer();
        let found;
        try { found = await readClips(buf); } catch { throw new Error('That file could not be read as a .glb model.'); }
        upBtn.textContent = 'Uploading ' + size(f.size) + '…';
        const out = await api('/api/admin/projects/' + slug + '/files?name=' + encodeURIComponent(f.name), { method: 'POST', body: buf });
        rememberModel(out.id, buf); clipsOf.set(out.id, Promise.resolve(found));
        const names = found.map((c) => c.name);
        let presetId = ''; try { presetId = sessionStorage.getItem('ce.preset.' + slug) || ''; } catch {}
        const preset = PRESETS.find((x) => x.id === presetId);
        // A first model fills in the checklist from the chosen preset; a later one replaces the model on every task.
        const nextTasks = !tasks.length && preset ? buildTasks(preset, out.id, names)
          : tasks.map((t) => ({ ...t, file: out.id, clips: t.clips.filter((c) => names.includes(c.name)) }));
        await api('/api/admin/projects/' + slug, { method: 'PATCH', body: { tasks: nextTasks } });
        try { sessionStorage.removeItem('ce.preset.' + slug); } catch {}
        await load(); toast('Model uploaded'); draw();
      } catch (ex) { upErr.textContent = ex.message; busy(upBtn, false); }
    } });
    const upBtn = h('button', { class: 'btn', type: 'button', onclick: () => pick.click() }, file ? 'Upload a new version' : 'Upload model (.glb)');
    const model = h('section', { class: 'card' }, h('h2', {}, 'Model'),
      file ? h('p', {}, h('b', { text: file.name }), ' \u00b7 ' + size(file.size) + ' \u00b7 uploaded ' + ago(file.created),
        h('br'), h('span', { class: 'dim' }, clips.length ? 'Animations inside: ' + clips.map((c) => c.name + ' (' + c.duration.toFixed(1) + ' s)').join(', ') : 'No animations inside.'))
        : h('p', {}, 'Upload the .glb file reviewers will inspect. It is kept on the review server behind the project password, not in the public website.'),
      file ? h('p', { class: 'dim small' }, 'A new version replaces the model on every task. Existing comments stay; their orbs stay where they were placed.') : null,
      pick, upBtn, upErr);
    /* tasks */
    const rows = h('div', { class: 'tedit' });
    const drawTasks = () => rows.replaceChildren(...tasks.map((t, i) => {
      const clipBox = h('div', { class: 'clips' });
      const drawClips = () => clipBox.replaceChildren(...(t.kind !== 'animation' ? [] : clips.length ? clips.map((c) => {
        const on = t.clips.find((x) => x.name === c.name);
        return h('div', { class: 'cliprow' },
          h('label', {}, h('input', { type: 'checkbox', checked: !!on, onchange: (e) => { if (e.target.checked) t.clips.push({ name: c.name, label: c.name.replace(/_/g, ' ') }); else t.clips = t.clips.filter((x) => x.name !== c.name); drawClips(); } }), ' ' + c.name),
          on ? h('input', { class: 'field', type: 'text', maxLength: 60, value: on.label, 'aria-label': 'Label shown to reviewers for ' + c.name, oninput: (e) => { on.label = e.target.value; } }) : null);
      }) : [h('p', { class: 'dim small' }, 'Upload a model with animations to choose clips.')]));
      drawClips();
      return h('fieldset', { class: 'tcard' }, h('legend', {}, 'Task ' + (i + 1)),
        h('label', {}, 'Title', h('input', { class: 'field', type: 'text', maxLength: 80, value: t.title, oninput: (e) => { t.title = e.target.value; } })),
        h('label', {}, 'Kind', h('select', { class: 'field', onchange: (e) => { t.kind = e.target.value; if (t.kind !== 'animation') t.clips = []; drawClips(); } },
          h('option', { value: 'model', selected: t.kind === 'model' }, 'Still model'), h('option', { value: 'animation', selected: t.kind === 'animation' }, 'Animation'))),
        clipBox,
        h('label', {}, 'What to look at (shown beside the viewer)', h('textarea', { class: 'field', rows: 5, maxLength: 3000, value: t.guide, oninput: (e) => { t.guide = e.target.value; } })),
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost sm', type: 'button', disabled: i === 0, onclick: () => { tasks.splice(i - 1, 0, tasks.splice(i, 1)[0]); drawTasks(); } }, 'Move up'),
          h('button', { class: 'btn ghost sm', type: 'button', disabled: i === tasks.length - 1, onclick: () => { tasks.splice(i + 1, 0, tasks.splice(i, 1)[0]); drawTasks(); } }, 'Move down'),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { if (confirm('Remove this task? Its comments stay stored but are no longer shown.')) { tasks.splice(i, 1); drawTasks(); } } }, 'Remove')));
    }));
    drawTasks();
    const saveBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
      err.textContent = ''; busy(saveBtn, true, 'Saving…');
      try {
        const bad = tasks.find((t) => t.kind === 'animation' && !t.clips.length);
        if (bad) throw new Error('\u201c' + bad.title + '\u201d is an animation task with no clip chosen.');
        await api('/api/admin/projects/' + slug, { method: 'PATCH', body: { name: nameIn.value, intro: introIn.value, tasks } });
        await load(); toast('Saved'); draw();
      } catch (ex) { err.textContent = ex.message; busy(saveBtn, false); }
    } }, 'Save changes');
    const nameIn = h('input', { class: 'field', type: 'text', maxLength: 80, value: p.name });
    const introIn = h('textarea', { class: 'field', rows: 3, maxLength: 1500, value: p.intro });
    const checklist = h('section', { class: 'card' }, h('h2', {}, 'Details and checklist'),
      h('label', {}, 'Project name', nameIn), h('label', {}, 'Welcome note for reviewers', introIn), rows,
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { tasks.push({ id: '', kind: 'model', title: 'Review 3D model', guide: '', file: file ? file.id : '', clips: [] }); drawTasks(); } }, '+ Add task'), saveBtn), err);
    const danger = h('section', { class: 'card' }, h('h2', {}, 'Delete project'),
      h('p', {}, 'Removes the project, its model and every comment. This cannot be undone.'),
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => { if (prompt('Type the project name to delete it for good:') !== p.name) return; try { await api('/api/admin/projects/' + slug, { method: 'DELETE' }); toast('Project deleted'); go('#/'); } catch (ex) { toast(ex.message); } } }, 'Delete this project'));
    body.replaceChildren(h('p', {}, h('a', { class: 'link', href: '#/p/' + slug }, '\u2190 ' + p.name)), h('h1', {}, 'Project setup'), model, checklist, share, danger);
  };
  await draw();
}

/* ---------- one task: the viewer and its comments ---------- */
async function viewTask(slug, taskId) {
  document.body.classList.add('in-viewer');
  let p, task, viewer = null, threads = [], dead = false, timer = 0, mode = { kind: 'list' }, scrubbing = false;
  let cmp = null; // the time and frame boxes of the comment being written, on animation tasks
  const FPS = 30; // frames are counted at 30 per second
  const stage = h('div', { class: 'vstage' }), panel = h('aside', { class: 'vpanel', 'aria-label': 'Comments' });
  const loading = h('div', { class: 'vload' }, h('p', {}, 'Loading model…'), h('div', { class: 'bar' }, h('i', {})));
  const titleEl = h('h1', {}), chip = h('span', { class: 'chip' }), nextEl = h('span', {});
  let tour = null;
  const helpBtn = h('button', { class: 'btn ghost sm help', type: 'button', hidden: true, onclick: () => { if (tour) tour.running ? tour.stop(false) : tour.start(true); } }, '? Help');
  stage.append(loading);
  app.append(h('div', { class: 'viewer' },
    h('header', { class: 'vbar' }, h('a', { class: 'btn ghost sm', href: '#/p/' + slug }, '\u2190 Checklist'), titleEl, chip, nextEl, helpBtn),
    h('div', { class: 'vmain' }, stage, panel)));
  cleanup = () => { dead = true; clearInterval(timer); if (tour) tour.stop(false); offDevice(); document.removeEventListener('keydown', onKey); if (viewer) viewer.dispose(); };

  let hintEl = null, offDevice = () => {};
  const fail = (msg) => { loading.replaceChildren(h('p', { class: 'err', text: msg }), h('a', { class: 'btn', href: '#/p/' + slug }, 'Back to the checklist')); };
  const loadProject = async () => { p = await api('/api/p/' + slug); task = p.tasks.find((t) => t.id === taskId); };
  try { await loadProject(); } catch (ex) { return fail(ex.message); }
  if (dead) return;
  if (!task || !task.file) return fail('That task is not available.');
  document.title = task.title + ' | ' + p.name;
  titleEl.textContent = task.title;

  const drawStatus = () => {
    const i = p.tasks.indexOf(task), nxt = p.tasks.slice(i + 1).concat(p.tasks.slice(0, i)).find((t) => t.file && (isAdmin() || !t.done));
    chip.textContent = isAdmin() ? 'Developer view' : task.done ? '\u2713 Reviewed' : 'Leave a comment to mark as reviewed';
    chip.className = 'chip' + (task.done && !isAdmin() ? ' ok' : '');
    nextEl.replaceChildren(...((task.done || isAdmin()) && nxt ? [h('a', { class: 'btn sm', href: '#/p/' + slug + '/t/' + nxt.id }, 'Next: ' + nxt.title + ' \u2192')]
      : task.done ? [h('a', { class: 'btn sm', href: '#/p/' + slug }, 'All done: back to checklist')] : []));
  };
  drawStatus();

  const { createViewer, fetchModel } = await import('./viewer.js?v=6');
  let buffer;
  try { buffer = await fetchModel(API + '/api/p/' + slug + '/file/' + task.file, session.token, task.file, (f) => { loading.querySelector('i').style.width = Math.round(f * 100) + '%'; }); }
  catch (ex) { return fail(ex.message); }
  if (dead) return;
  const labelOf = (name) => (task.clips.find((c) => c.name === name) || {}).label || name;

  /* transport (animation tasks) */
  const tp = {};
  const speedOf = (v) => Math.pow(10, v / 100);
  const transport = task.kind !== 'animation' ? null : h('div', { class: 'transport' },
    task.clips.length > 1 ? h('div', { class: 'seg', role: 'group', 'aria-label': 'Animation' }, task.clips.map((c) => h('button', { type: 'button', 'data-clip': c.name, onclick: () => { viewer.setClip(c.name); viewer.play(); } }, c.label))) : null,
    h('div', { class: 'trow' },
      tp.play = h('button', { class: 'btn sm', type: 'button', onclick: () => viewer.toggle() }, 'Pause'),
      h('button', { class: 'btn ghost sm', type: 'button', title: 'Back one frame', 'aria-label': 'Back one frame', onclick: () => viewer.step(-1) }, '\u25c0'),
      h('button', { class: 'btn ghost sm', type: 'button', title: 'Forward one frame', 'aria-label': 'Forward one frame', onclick: () => viewer.step(1) }, '\u25b6'),
      tp.scrub = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, 'aria-label': 'Position in the animation',
        onpointerdown: () => { scrubbing = true; }, onpointerup: () => { scrubbing = false; }, oninput: (e) => { viewer.pause(); viewer.seek(+e.target.value); } }),
      tp.time = h('span', { class: 'time' }, '0.00 / 0.00 s')),
    h('div', { class: 'trow' },
      h('label', { for: 'spd' }, 'Speed'),
      tp.speed = h('input', { id: 'spd', type: 'range', min: -130, max: 30, step: 1, value: 0, oninput: (e) => { viewer.setSpeed(speedOf(+e.target.value)); } }),
      tp.rate = h('span', { class: 'time' }, '1.00\u00d7'),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { tp.speed.value = 0; viewer.setSpeed(1); } }, 'Normal speed')));
  const onTick = (s) => {
    if (!transport) return;
    tp.play.textContent = s.playing ? 'Pause' : 'Play';
    tp.scrub.max = s.duration.toFixed(2); if (!scrubbing) tp.scrub.value = s.time;
    tp.time.textContent = s.time.toFixed(2) + ' / ' + secs(s.duration);
    tp.rate.textContent = (s.speed < 0.1 ? s.speed.toFixed(3) : s.speed.toFixed(2)) + '\u00d7';
    for (const b of transport.querySelectorAll('[data-clip]')) b.setAttribute('aria-pressed', b.dataset.clip === s.clip);
    if (cmp) {
      cmp.t.max = s.duration.toFixed(2); cmp.f.max = Math.round(s.duration * FPS);
      // the box being typed in is left alone; everything else follows the timeline
      if (cmp.from !== cmp.t) cmp.t.value = s.time.toFixed(2);
      if (cmp.from !== cmp.f) cmp.f.value = Math.round(s.time * FPS);
      cmp.from = null;
      cmp.clip.textContent = task.clips.length > 1 ? 'In: ' + labelOf(s.clip) : '';
    }
  };

  try {
    viewer = await createViewer({ host: stage, buffer, clips: task.kind === 'animation' ? task.clips : [], onTick,
      onSpot: (s) => { if (task.kind === 'animation') viewer.pause(); viewer.select(null); viewer.setPending(s.anchor); mode = { kind: 'compose', spot: s }; drawPanel(); if (tour) tour.event('spot'); },
      onOrb: (id) => { openThread(id); if (tour) tour.event('orb'); } });
  } catch (ex) { console.error(ex); return fail('This model could not be shown in your browser.'); }
  if (dead) { viewer.dispose(); viewer = null; return; }
  loading.remove();
  if (task.kind === 'animation') viewer.play();

  /* stage tools */
  let wetTold = false;
  const seg = (label, options, onPick) => {
    const btns = options.map(([value, text], i) => h('button', { type: 'button', 'aria-pressed': i === 0, onclick: (e) => { for (const b of btns) b.setAttribute('aria-pressed', b === e.currentTarget); onPick(value); } }, text));
    return h('div', { class: 'seg', role: 'group', 'aria-label': label }, btns);
  };
  stage.append(
    h('div', { class: 'vtools' },
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => viewer.resetView() }, 'Reset view'),
      seg('Background', [['dark', 'Dark'], ['sea', 'Sea'], ['light', 'Light'], ['underwater', 'Underwater']], (v) => {
        viewer.setBackground(v);
        if (v === 'underwater' && !wetTold) { wetTold = true; toast('Underwater view tints the skin blue. Use Dark or Light to judge its true colour.'); }
      }),
      seg('Skin', [[false, 'Textured'], [true, 'Plain']], (v) => viewer.setPlain(v))),
    hintEl = h('p', { class: 'vhint' }));
  const drawHint = () => { const w = words(); fill(hintEl, w.rotate + ' to turn \u00b7 ' + w.zoom.toLowerCase() + ' to zoom \u00b7 ', h('b', {}, w.spotShort + ' to comment')); };
  drawHint();
  if (transport) {
    stage.append(transport);
    for (const ev of ['input', 'click']) transport.addEventListener(ev, () => { if (tour) tour.event('transport'); });
  }
  const onKey = (e) => {
    if (!viewer || /INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName) || task.kind !== 'animation') return;
    if (e.key === ' ') { e.preventDefault(); viewer.toggle(); }
    if (e.key === 'ArrowLeft') viewer.step(-1);
    if (e.key === 'ArrowRight') viewer.step(1);
  };
  document.addEventListener('keydown', onKey);

  /* comments */
  const spots = () => threads.filter((t) => t.kind === 'spot');
  const numOf = (t) => spots().indexOf(t) + 1;
  const syncOrbs = () => viewer.setThreads(spots().map((t, i) => ({ id: t.id, anchor: t.anchor, live: t.file === task.file, resolved: t.resolved, label: i + 1 })));
  const refresh = async (quiet) => {
    try {
      const out = await api('/api/p/' + slug + '/threads?task=' + taskId);
      if (dead) return;
      const before = JSON.stringify(threads); threads = out.threads;
      syncOrbs();
      if (JSON.stringify(threads) !== before && (mode.kind !== 'compose') && !typing()) drawPanel();
    } catch (ex) { if (!quiet) toast(ex.message); }
  };
  const typing = () => { const a = document.activeElement; return a && panel.contains(a) && a.tagName === 'TEXTAREA' && a.value.trim(); };
  const afterMine = async () => {
    const was = task.done;
    await refresh();
    try { await loadProject(); } catch {}
    if (dead) return;
    drawStatus();
    if (!was && task.done && !isAdmin()) toast('Marked as reviewed \u2713');
  };
  function openThread(id) {
    viewer.setPending(null); viewer.select(id); mode = { kind: 'thread', id }; drawPanel();
  }
  const timed = (t) => task.kind === 'animation' && !!t.clip && t.time >= 0;
  const moment = (t) => (task.kind !== 'animation' || !t.clip ? '' : (t.time < 0 ? 'whole animation' : 'at ' + secs(t.time) + ' (frame ' + Math.round(t.time * FPS) + ')') + (task.clips.length > 1 ? ' \u00b7 ' + labelOf(t.clip) : ''));
  const comment = (c) => h('li', { class: 'cm' + (c.role === 'developer' ? ' dev' : '') },
    h('p', { class: 'meta' }, h('b', { text: c.author }), c.role === 'developer' ? h('span', { class: 'chip' }, 'Developer') : null, h('span', { class: 'dim' }, ago(c.at)),
      (isAdmin() || c.who === session.name.trim().replace(/\s+/g, ' ').toLowerCase()) ? h('button', { class: 'link', type: 'button', onclick: async () => { if (!confirm('Delete this comment?')) return; try { await api('/api/p/' + slug + '/comments/' + c.id, { method: 'DELETE' }); await afterMine(); if (mode.kind === 'thread' && !threads.find((t) => t.id === mode.id)) { mode = { kind: 'list' }; viewer.select(null); drawPanel(); } } catch (ex) { toast(ex.message); } } }, 'Delete') : null),
    h('p', { class: 'text', text: c.body }));
  const writer = (placeholder, label, send) => {
    const ta = h('textarea', { class: 'field', rows: 3, maxLength: 4000, placeholder, 'aria-label': placeholder });
    const btn = h('button', { class: 'btn', type: 'submit' }, label);
    const form = h('form', { class: 'writer', onsubmit: async (e) => {
      e.preventDefault(); if (!ta.value.trim()) { ta.focus(); return; }
      busy(btn, true, 'Posting…');
      try { await send(ta.value); } catch (ex) { toast(ex.message); busy(btn, false); }
    } }, ta, btn);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
    return { form, ta };
  };

  function drawPanel() { paintPanel(); if (tour) tour.retarget(); }
  function paintPanel() {
    cmp = null;
    if (mode.kind === 'compose') {
      const s = mode.spot;
      let when = null;
      if (task.kind === 'animation') {
        const st = viewer.state;
        const jump = (sec) => { if (Number.isFinite(sec)) { viewer.pause(); viewer.seek(sec); } };
        const t = h('input', { class: 'field', type: 'number', inputMode: 'decimal', min: 0, max: st.duration.toFixed(2), step: 0.01, value: st.time.toFixed(2), onfocus: () => viewer.pause(), oninput: (e) => { cmp.from = t; jump(parseFloat(e.target.value)); } });
        const f = h('input', { class: 'field', type: 'number', inputMode: 'numeric', min: 0, max: Math.round(st.duration * FPS), step: 1, value: Math.round(st.time * FPS), onfocus: () => viewer.pause(), oninput: (e) => { cmp.from = f; jump(parseInt(e.target.value, 10) / FPS); } });
        const whole = h('input', { type: 'checkbox', onchange: () => { t.disabled = f.disabled = whole.checked; } });
        const clip = h('span', { class: 'dim small' }, task.clips.length > 1 ? 'In: ' + labelOf(st.clip) : '');
        cmp = { t, f, whole, clip, from: null };
        when = h('fieldset', { class: 'when' }, h('legend', {}, 'Moment this comment is about'),
          h('div', { class: 'whenrow' }, h('label', {}, 'Time (seconds)', t), h('label', {}, 'Frame (30 per second)', f)),
          clip,
          h('p', { class: 'dim small' }, 'Type a time or frame, or drag the timeline. The model moves to match, so you can check it is the right moment.'),
          h('label', { class: 'check' }, whole, 'Applies to the whole animation, not one moment'));
      }
      const w = writer('What do you notice here?', 'Post comment', async (text) => {
        const whole = cmp && cmp.whole.checked;
        const out = await api('/api/p/' + slug + '/threads', { body: { task: taskId, kind: 'spot', anchor: s.anchor, clip: viewer.state.clip, time: whole ? null : viewer.state.time, body: text } });
        viewer.setPending(null); mode = { kind: 'thread', id: out.id }; await afterMine(); viewer.select(out.id); drawPanel(); if (tour) tour.event('posted');
      });
      fill(panel, h('h2', {}, 'New comment on this spot'),
        h('p', { class: 'dim' }, 'The white dot on the model marks the spot you picked.'),
        when, w.form, h('button', { class: 'link', type: 'button', onclick: () => { viewer.setPending(null); mode = { kind: 'list' }; drawPanel(); if (tour) tour.event('cancel'); } }, 'Cancel'));
      w.ta.focus();
      return;
    }
    if (mode.kind === 'thread') {
      const t = threads.find((x) => x.id === mode.id);
      if (!t) { mode = { kind: 'list' }; viewer.select(null); return drawPanel(); }
      const w = writer('Add to this conversation', 'Reply', async (text) => { await api('/api/p/' + slug + '/threads/' + t.id + '/comments', { body: { body: text } }); await afterMine(); drawPanel(); });
      fill(panel, 
        h('button', { class: 'link', type: 'button', onclick: () => { mode = { kind: 'list' }; viewer.select(null); drawPanel(); } }, '\u2190 All comments'),
        h('h2', {}, t.kind === 'spot' ? 'Comment ' + numOf(t) : 'General note', t.resolved ? h('span', { class: 'chip ok' }, 'Resolved') : null),
        t.kind === 'spot' && moment(t) ? h('p', { class: 'dim', text: moment(t).replace(/^./, (c) => c.toUpperCase()) }) : null,
        t.kind === 'spot' && t.file !== task.file ? h('p', { class: 'dim small' }, 'Placed on an earlier version of the model.') : null,
        h('div', { class: 'row' },
          t.kind === 'spot' ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => viewer.lookAt(t.id) }, 'Show on model') : null,
          timed(t) ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { viewer.setClip(t.clip); viewer.pause(); viewer.seek(t.time); } }, 'Go to ' + secs(t.time)) : null,
          t.kind === 'spot' && task.kind === 'animation' && t.clip && t.time < 0 && task.clips.length > 1 ? h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { viewer.setClip(t.clip); viewer.play(); } }, 'Play ' + labelOf(t.clip)) : null),
        h('ul', { class: 'cms' }, t.comments.map(comment)),
        w.form,
        isAdmin() ? h('div', { class: 'row' },
          h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { try { await api('/api/p/' + slug + '/threads/' + t.id, { method: 'PATCH', body: { resolved: !t.resolved } }); await refresh(); drawPanel(); } catch (ex) { toast(ex.message); } } }, t.resolved ? 'Reopen' : 'Mark resolved'),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: async () => { if (!confirm('Delete this whole thread?')) return; try { await api('/api/p/' + slug + '/threads/' + t.id, { method: 'DELETE' }); mode = { kind: 'list' }; viewer.select(null); await refresh(); drawPanel(); } catch (ex) { toast(ex.message); } } }, 'Delete thread')) : null);
      return;
    }
    const sp = spots(), notes = threads.filter((t) => t.kind !== 'spot');
    const row = (t) => {
      const first = t.comments[0] || { body: '', author: t.author };
      return h('li', {}, h('button', { class: 'trow2' + (t.resolved ? ' res' : ''), type: 'button', onclick: () => { openThread(t.id); if (t.kind === 'spot') viewer.lookAt(t.id); } },
        t.kind === 'spot' ? h('span', { class: 'num' }, numOf(t)) : h('span', { class: 'num note' }, t.kind === 'ok' ? '\u2713' : '\u270e'),
        h('span', { class: 'tb' }, h('span', { class: 'tx', text: first.body }),
          h('span', { class: 'dim small' }, first.author + (moment(t) ? ' \u00b7 ' + moment(t) : '') + (t.comments.length > 1 ? ' \u00b7 ' + (t.comments.length - 1) + (t.comments.length === 2 ? ' reply' : ' replies') : '') + (t.resolved ? ' \u00b7 resolved' : '')))));
    };
    const w = writer('A general note on this task', 'Add note', async (text) => { await api('/api/p/' + slug + '/threads', { body: { task: taskId, kind: 'note', body: text } }); await afterMine(); drawPanel(); });
    fill(panel, 
      task.guide ? h('details', { class: 'guide', open: !threads.length }, h('summary', {}, 'What to look at'), guideBlock(task.guide)) : null,
      h('h2', {}, 'Comments on the model', h('span', { class: 'count' }, sp.length)),
      sp.length ? h('ul', { class: 'tlist' }, sp.map(row)) : h('p', { class: 'dim' }, 'None yet. ' + words().spot + ' on the model to leave the first one.'),
      h('h2', {}, 'General notes', h('span', { class: 'count' }, notes.length)),
      notes.length ? h('ul', { class: 'tlist' }, notes.map(row)) : null,
      w.form,
      !isAdmin() && !task.done ? h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => { busy(e.currentTarget, true); try { await api('/api/p/' + slug + '/threads', { body: { task: taskId, kind: 'ok' } }); await afterMine(); drawPanel(); } catch (ex) { toast(ex.message); busy(e.currentTarget, false); } } }, 'Nothing to flag on this task') : null);
  }
  drawPanel();
  api('/api/p/' + slug + '/open', { body: { task: taskId } }).catch(() => {});
  await refresh(); if (dead) return;
  drawPanel();
  tour = createTour({ stage, viewer, animated: task.kind === 'animation', hasPins: () => spots().length > 0 });
  helpBtn.hidden = false;
  offDevice = onDeviceChange(() => { drawHint(); if (mode.kind === 'list' && !typing()) drawPanel(); });
  if (!isAdmin()) tour.auto();
  timer = setInterval(() => { if (!document.hidden) refresh(true); }, 8000);
}
/* ---------- export ---------- */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const FPS_X = 30;
const when = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const clipLabel = (task, name) => (task.clips.find((c) => c.name === name) || {}).label || name;
function momentOf(task, th) {
  if (task.kind !== 'animation' || th.kind !== 'spot' || !th.clip) return '';
  return (th.time < 0 ? 'whole animation' : th.time.toFixed(2) + ' s (frame ' + Math.round(th.time * FPS_X) + ')') + ', clip "' + clipLabel(task, th.clip) + '"';
}
// Where a spot sits, as percentages across the model's resting bounding box along its own x, y and z axes.
function spotOf(th) {
  const a = th.anchor; if (!a) return '';
  const pct = a.rel ? 'x ' + Math.round(a.rel[0] * 100) + '%, y ' + Math.round(a.rel[1] * 100) + '%, z ' + Math.round(a.rel[2] * 100) + '% of the bounding box' : '';
  return [pct, 'coordinates (' + a.at.map((n) => (+n).toFixed(2)).join(', ') + ')'].filter(Boolean).join('; ');
}
function exportMarkdown(d) {
  const all = d.tasks.flatMap((t) => t.threads), spots = all.filter((t) => t.kind === 'spot');
  const out = ['# ' + d.name + ': review comments', '',
    'Exported ' + when(d.exported) + ' from xrprof.org/client-eval.', '',
    '- Reviewers who signed in: ' + (d.people.map((r) => r.name).join(', ') || 'none'),
    '- Threads: ' + all.length + ' (' + spots.length + ' pinned to the model, ' + (all.length - spots.length) + ' general notes)',
    '- Pinned threads still open: ' + spots.filter((t) => !t.resolved).length + '; resolved: ' + spots.filter((t) => t.resolved).length, '',
    '## How to read this file', '',
    '- Each task is one item on the reviewers\' checklist. A thread is a first comment plus its replies.',
    '- "Spot" gives where a pinned comment sits: percentages across the model\'s resting bounding box along its own x, y and z axes, then raw model coordinates.',
    '- "Moment" gives the time, frame (30 per second) and clip an animation comment is about.',
    '- Authors marked (developer) are the project\'s developer; all others are reviewers.', ''];
  d.tasks.forEach((task, i) => {
    out.push('## Task ' + (i + 1) + ': ' + task.title, '', 'Kind: ' + (task.kind === 'animation' ? 'animation (' + task.clips.map((c) => c.label).join('; ') + ')' : 'still model'), '');
    if (!task.threads.length) { out.push('No comments on this task.', ''); return; }
    let n = 0;
    for (const th of task.threads) {
      const head = th.kind === 'spot' ? 'Comment ' + (++n) + ' (pinned to the model, ' + (th.resolved ? 'resolved' : 'open') + ')' : th.kind === 'ok' ? 'Reviewed with nothing to flag' : 'General note';
      out.push('### ' + head, '');
      if (th.kind === 'spot') out.push('- Spot: ' + spotOf(th) + (th.file !== task.file ? ' (placed on an earlier version of the model)' : ''));
      if (momentOf(task, th)) out.push('- Moment: ' + momentOf(task, th));
      if (th.kind === 'spot' || momentOf(task, th)) out.push('');
      for (const c of th.comments) out.push('**' + c.author + '**' + (c.role === 'developer' ? ' (developer)' : '') + ', ' + when(c.at) + ':', '', ...c.body.split('\n').map((l) => '> ' + l), '');
    }
  });
  return out.join('\n');
}
function exportCsv(d) {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = [['Task', 'Thread', 'Type', 'Status', 'Clip', 'Time (s)', 'Frame', 'Spot', 'Author', 'Role', 'Posted (UTC)', 'Comment']];
  d.tasks.forEach((task, i) => {
    let n = 0;
    for (const th of task.threads) {
      const label = th.kind === 'spot' ? 'Comment ' + (++n) : th.kind === 'ok' ? 'Nothing to flag' : 'General note';
      const timed = task.kind === 'animation' && th.kind === 'spot' && th.clip;
      th.comments.forEach((c, j) => rows.push([(i + 1) + '. ' + task.title, label, j ? 'Reply' : th.kind === 'spot' ? 'Pinned comment' : 'Note',
        th.kind === 'spot' ? (th.resolved ? 'Resolved' : 'Open') : '', timed ? clipLabel(task, th.clip) : '',
        timed ? (th.time < 0 ? 'whole animation' : th.time.toFixed(2)) : '', timed && th.time >= 0 ? Math.round(th.time * FPS_X) : '',
        th.kind === 'spot' ? spotOf(th) : '', c.author, c.role, when(c.at).replace(' UTC', ''), c.body]));
    }
  });
  return '\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
// Guide text: lines starting with "- " become a list.
function guideBlock(text) {
  const out = h('div', {}); let ul = null;
  for (const line of text.split('\n')) {
    const s = line.trim(); if (!s) { ul = null; continue; }
    if (s.startsWith('- ')) { if (!ul) out.append(ul = h('ul', {})); ul.append(h('li', { text: s.slice(2) })); }
    else { ul = null; out.append(h('p', { text: s })); }
  }
  return out;
}

render();
