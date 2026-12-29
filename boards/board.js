// xrprof boards: the board page. Talks to the backend at boards.xrprof.org.
(() => {
'use strict';
const NOTE_COLORS = ['#ffe066','#ffb454','#ff8fa3','#d4a8ff','#8fd3ff','#7ee8c7','#b9f27c','#f2f5ee'];
const CUR_COLORS = ['#ff5d5d','#ff9f1c','#ffd60a','#8ae234','#2ee6a8','#35c9ff','#7c93ff','#b983ff','#ff6ad5','#f2f5ee'];
const SHAPES = [
  ['turtle', ['...###...','#..###..#','.#######.','..#####..','..#####..','..#####..','.#######.','#..###..#','....#....']],
  ['fish',   ['.........','..###...#','.#####.##','#.#######','#########','.#####.##','..###...#','.........','.........']],
  ['crab',   ['#.#...#.#','##.....##','.#.###.#.','.#######.','#########','.#######.','#.#####.#','#.#...#.#','.........']],
  ['boat',   ['....#....','....##...','....###..','....####.','....#....','#########','.#######.','..#####..','.........']],
  ['anchor', ['...###...','...#.#...','...###...','.#######.','....#....','#...#...#','#...#...#','.#######.','..#####..']],
  ['star',   ['....#....','....#....','...###...','#########','.#######.','..#####..','..#####..','.##...##.','.#.....#.']],
  ['heart',  ['.##...##.','####.####','#########','#########','.#######.','..#####..','...###...','....#....','.........']],
  ['gem',    ['....#....','...###...','..#####..','.#######.','#########','.#######.','..#####..','...###...','....#....']],
  ['ghost',  ['..#####..','.#######.','##.###.##','##.###.##','#########','#########','#########','#.##.##.#','.........']],
  ['bolt',   ['....###..','...###...','..###....','.######..','...###...','..###....','.###.....','.#.......','.........']],
];
const SWATCH_NAMES = ['Yellow', 'Orange', 'Pink', 'Purple', 'Blue', 'Mint', 'Green', 'White'];
const COLOR_NAMES = ['red','orange','yellow','green','mint','blue','indigo','purple','pink','white'];
const MAX_NAME = 8, MAX_TEXT = 200, MIN = 90, MAX = 520, MIN_IMG = 60, MAX_IMG = 900, MAX_COMMENTS = 50;
const VID_BAR = 34, MIN_VID = 200, STACK_BAR = 46, MAX_HEAD_W = 1200;
const NORMAL = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // connector sides: top, right, bottom, left
const SVG = 'http://www.w3.org/2000/svg';

const $ = (id) => document.getElementById(id);
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svg = (tag, cls) => { const e = document.createElementNS(SVG, tag); if (cls) e.setAttribute('class', cls); return e; };
const stage = $('stage'), world = $('world'), cursors = $('cursors'), linkSvg = $('links'), inkSvg = $('ink');
const slug = (new URLSearchParams(location.search).get('b') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 48);
const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const API = local ? 'http://' + location.hostname + ':8787' : 'https://boards.xrprof.org';
const WS_URL = API.replace(/^http/, 'ws') + '/room/' + slug;

const rid = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const bitmap = (rows, ox) => { let r = ''; rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '#') r += '<rect x="' + (x + ox) + '" y="' + (y + ox) + '" width="1" height="1"/>'; }); return r; };
function icon(shape, color, px) {
  const r = '<rect width="2" height="1"/><rect y="1" width="1" height="1"/>' + bitmap(SHAPES[shape][1], 2);
  return '<svg viewBox="0 0 11 11" width="' + 11 * px + '" height="' + 11 * px + '" shape-rendering="crispEdges" aria-hidden="true" style="overflow:visible">' +
    '<g fill="#000" stroke="#000" stroke-width=".7">' + r + '</g><g fill="' + CUR_COLORS[color] + '">' + r + '</g></svg>';
}
const glyph = (rows) => '<svg viewBox="0 0 7 7" shape-rendering="crispEdges" aria-hidden="true">' + bitmap(rows, 0) + '</svg>';
const UP = glyph(['...#...', '..###..', '.#####.', '#######', '...#...', '...#...', '...#...']);
const BUBBLE = glyph(['#######', '#######', '#######', '#######', '#######', '.##....', '.#.....']);
const PLAY = glyph(['##.....', '####...', '######.', '#######', '######.', '####...', '##.....']);
const LOCKED = glyph(['..###..', '.#...#.', '.#...#.', '#######', '###.###', '###.###', '#######']);
const UNLOCKED = glyph(['..###..', '.#...#.', '.....#.', '#######', '###.###', '###.###', '#######']);
const PENCIL = glyph(['.....##', '....###', '...###.', '..###..', '.###...', '##.....', '#......']);

/* ---------- state ---------- */
const view = { x: 0, y: 0, s: 1 };
const notes = new Map(), els = new Map(), users = new Map(), links = new Map(), lels = new Map(), strokes = new Map(), sels = new Map();
let me = null, sel = null, selLink = null, editing = null, placing = false, drawMode = false, noteColor = 0, ztop = 1, thread = null;
let ws = null, online = false, retry = 0, queue = [], pingTimer = 0, dead = false;
let info = null, token = '', skew = 0, pollsOpen = false, lastMouse = null;
let st = { locked: false, archived: false, drawAll: false, videoAll: true, frameAll: false, stackAll: false, timer: null, outline: [], polls: [], streak: null };
let framing = false, priv = false, sview = null, pendingStack = null, goalId = null;
const sidx = new Map(); // which card of each stack this person is looking at
const practice = new Set(); // ids of tutorial practice items: shown only here, never sent
const canWrite = () => !!me && !st.archived && (me.admin || !st.locked);
const canDraw = () => canWrite() && (me.admin || st.drawAll);
const canFrame = () => canWrite() && (me.admin || !!st.frameAll);
const canVideo = () => canWrite() && (me.admin || st.videoAll !== false);
const canStack = () => canWrite() && (me.admin || !!st.stackAll);
const maxText = () => (priv ? 600 : MAX_TEXT); // private boards get roomier notes and comments
// A card inside a closed stack is not on the board itself; the stack shows it.
const hidden = (n) => { const s = n && n.sk ? notes.get(n.sk) : null; return !!s && s.k === 'stack' && !s.open; };
const stackable = (n) => !!n && (!n.k || n.k === 'img') && !n.sk && !practice.has(n.id);
const limits = (n) => (n.k === 'goal' ? [220, 600, 150, 400] : n.k === 'stack' ? [160, 520, 180, 560] : [MIN, n.hd ? MAX_HEAD_W : MAX, MIN, MAX]);

/* ---------- view ---------- */
const toWorld = (sx, sy) => ({ x: (sx - view.x) / view.s, y: (sy - view.y) / view.s });
function applyView() {
  world.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.s + ')';
  world.style.setProperty('--inv', clamp(1 / view.s, 0.7, 1.6).toFixed(3)); // buttons on cards shrink and grow less than the board does
  const g = 28 * view.s;
  stage.style.backgroundSize = g + 'px ' + g + 'px';
  stage.style.backgroundPosition = view.x + 'px ' + view.y + 'px';
  users.forEach(placeCursor);
}
let raf = 0, viewDirty = false; const dirty = new Set();
function later(n) {
  if (n) dirty.add(n); else viewDirty = true;
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (viewDirty) { viewDirty = false; applyView(); } dirty.forEach((d) => { if (notes.has(d.id)) place(d); }); dirty.clear(); });
}
function zoomAt(sx, sy, f) {
  const s = clamp(view.s * f, 0.2, 3), k = s / view.s;
  view.x = sx - (sx - view.x) * k; view.y = sy - (sy - view.y) * k; view.s = s; later(); if (k !== 1) tutSaw('zoom');
}
function bounds() {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  notes.forEach((n) => { if (hidden(n)) return; x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + hOf(n)); });
  strokes.forEach((s) => { for (let i = 0; i < s.pts.length; i += 2) { x0 = Math.min(x0, s.pts[i]); x1 = Math.max(x1, s.pts[i]); y0 = Math.min(y0, s.pts[i + 1]); y1 = Math.max(y1, s.pts[i + 1]); } });
  return x1 < x0 ? null : { x0, y0, x1, y1 };
}
function fitAll() {
  const b = bounds();
  if (!b) { view.s = 1; view.x = innerWidth / 2; view.y = innerHeight / 2; return applyView(); }
  const pad = 70, s = clamp(Math.min((innerWidth - pad * 2) / Math.max(1, b.x1 - b.x0), (innerHeight - pad * 2 - 90) / Math.max(1, b.y1 - b.y0)), 0.2, 1.2);
  view.s = s; view.x = innerWidth / 2 - (b.x0 + b.x1) / 2 * s; view.y = (innerHeight - 90) / 2 - (b.y0 + b.y1) / 2 * s; applyView();
}

/* ---------- notes, images and poll panels ---------- */
const isMine = (n) => !!n && !!me && n.by.uid === me.uid;
const canEdit = (n) => !!n && canWrite() && (me.admin || (n.by.uid === me.uid && n.k !== 'poll'));
const canMove = (n) => !!n && canWrite() && (n.k !== 'poll' || me.admin);
const hOf = (n) => { if (n.k === 'stack' && n.open) return STACK_BAR; if (n.k !== 'poll') return n.h; const el = els.get(n.id); return (el && el.offsetHeight) || n.h; };
function place(n) {
  const el = els.get(n.id); if (!el) return;
  el.style.transform = 'translate(' + n.x + 'px,' + n.y + 'px)'; el.style.width = n.w + 'px';
  if (n.k !== 'poll') el.style.height = hOf(n) + 'px';
  links.forEach((l) => { if (l.a.n === n.id || l.b.n === n.id) paintLink(l); });
}
function paint(n) {
  if (n.k === 'frame') return paintFrame(n);
  if (hidden(n)) return hideNote(n);
  let el = els.get(n.id);
  if (!el) {
    el = mk('div', 'note'); el.dataset.id = n.id;
    if (n.k === 'img') { el.classList.add('img'); const cv = document.createElement('canvas'); BoardImage.draw(cv, n.p, n.ar); el.append(cv); }
    else if (n.k === 'poll') { el.classList.add('poll'); el.append(mk('div', 'pbody')); }
    else if (n.k === 'goal') {
      el.classList.add('goal');
      const top = mk('div', 'gtop'), foot = mk('div', 'gfoot'), bar = mk('div', 'gbar');
      bar.append(mk('i')); bar.tabIndex = 0; bar.setAttribute('role', 'slider'); bar.setAttribute('aria-label', 'Progress on this goal'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
      top.append(mk('b', '', 'GOAL'), mk('span', 'gdue')); foot.append(bar, mk('b', 'gpct')); el.append(top, mk('div', 'gtxt'), foot);
    }
    else if (n.k === 'stack') {
      el.classList.add('stack');
      const head = mk('div', 'shead'), view = mk('div', 'sview'), prev = mk('div', 'sprev', '\u25C0'), next = mk('div', 'snext', '\u25B6');
      head.append(mk('b', 'sname'), mk('span', 'scount'));
      [view, prev, next].forEach((b) => { b.tabIndex = 0; b.setAttribute('role', 'button'); });
      prev.setAttribute('aria-label', 'Previous card in this stack'); next.setAttribute('aria-label', 'Next card in this stack');
      el.append(head, mk('div', 'sbody'), mk('i', 'sdeck'), view, prev, next);
    }
    else if (n.k === 'yt') {
      el.classList.add('yt');
      const v = mk('div', 'vid'), cv = document.createElement('canvas'), pl = mk('div', 'vplay'), bar = mk('div', 'vt'), stop = mk('button', 'vstop', 'STOP');
      BoardImage.draw(cv, n.p || '', 16 / 9); pl.innerHTML = PLAY; pl.setAttribute('role', 'button'); pl.setAttribute('aria-label', 'Play video'); stop.type = 'button';
      v.append(cv, pl); bar.append(mk('b', '', 'YOUTUBE'), mk('span', '', n.title || 'YouTube video'), stop); el.append(v, bar);
    }
    else {
      const more = mk('div', 'more'); more.setAttribute('role', 'button'); more.setAttribute('aria-label', 'Scroll this note'); more.tabIndex = 0;
      el.classList.add('tn'); el.append(mk('div', 'txt'), more);
    }
    const vote = mk('div', 'badge vote'); vote.innerHTML = UP + '<span></span>';
    const cbtn = mk('div', 'badge cbtn'); cbtn.innerHTML = BUBBLE + '<span></span>'; cbtn.setAttribute('role', 'button');
    const ebtn = mk('div', 'badge ebtn'); ebtn.innerHTML = PENCIL + '<span>EDIT</span>'; ebtn.setAttribute('role', 'button'); ebtn.setAttribute('aria-label', 'Edit this note');
    const xbtn = mk('div', 'badge xbtn', 'X'); xbtn.setAttribute('role', 'button'); xbtn.setAttribute('aria-label', n.k === 'stack' ? 'Unstack: put these cards back on the board' : 'Delete this ' + (n.k === 'img' ? 'image' : n.k === 'yt' ? 'video' : n.k === 'poll' ? 'poll panel' : n.k === 'goal' ? 'goal' : 'note'));
    vote.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('role', 'group');
    [vote, cbtn, ebtn, xbtn, el.querySelector('.vplay')].forEach((b) => { if (b) b.tabIndex = 0; });
    el.append(vote, cbtn, ebtn, xbtn, mk('div', 'by'), mk('div', 'handle'));
    for (let s = 0; s < 4; s++) { const p = mk('div', 'port p' + s); p.dataset.s = s; el.append(p); }
    world.append(el); els.set(n.id, el); el.style.zIndex = ++ztop;
  }
  if (n.k === 'poll') {
    const b = el.querySelector('.pbody'), total = n.total || 0; b.textContent = ''; b.append(mk('div', 'pq', n.q));
    (n.opts || []).forEach((o, i) => {
      const c = (n.counts && n.counts[i]) || 0, pct = total ? Math.round(c / total * 100) : 0, row = mk('div', 'po'), lab = mk('div', 'pl'), bar = mk('div', 'pb'), fill = mk('i');
      lab.append(mk('span', '', o), mk('b', '', c + ' \u00b7 ' + pct + '%')); fill.style.width = pct + '%'; bar.append(fill); row.append(lab, bar); b.append(row);
    });
    b.append(mk('div', 'pf', total + ' vote' + (total === 1 ? '' : 's') + ' \u00b7 anonymous poll'));
  } else if (n.k === 'goal') paintGoal(n, el);
  else if (n.k === 'stack') paintStack(n, el);
  else if (!n.k) {
    el.style.background = NOTE_COLORS[n.c] || NOTE_COLORS[0]; el.classList.toggle('hd', !!n.hd);
    if (editing !== n.id) el.querySelector('.txt').textContent = n.text;
  }
  place(n);
  el.classList.toggle('mine', canEdit(n)); el.classList.toggle('own', isMine(n) && canWrite()); el.classList.toggle('sel', sel === n.id);
  el.classList.toggle('practice', practice.has(n.id));
  el.querySelector('.by').textContent = practice.has(n.id) ? (isMine(n) ? 'practice note: only you can see it' : 'practice note from the guide') : (n.k === 'poll' ? 'poll by ' : 'by ') + (isMine(n) ? n.by.name + ' (you)' : n.by.name);
  const v = el.querySelector('.vote'), count = (n.votes || []).length;
  v.classList.toggle('on', count > 0); v.classList.toggle('mine', !!me && (n.votes || []).includes(me.uid));
  v.lastChild.textContent = count;
  v.setAttribute('aria-label', (me && (n.votes || []).includes(me.uid) ? 'Remove your upvote, ' : 'Upvote, ') + count + ' so far'); v.setAttribute('aria-pressed', !!me && (n.votes || []).includes(me.uid) ? 'true' : 'false');
  const c = el.querySelector('.cbtn'), cc = (n.cm || []).length;
  c.classList.toggle('has', cc > 0); c.lastChild.textContent = cc || '';
  c.setAttribute('aria-label', cc ? cc + ' comments, open thread' : 'Add a comment');
  updateMore(n);
  el.setAttribute('aria-label', (n.k === 'goal' ? 'Goal, ' + n.pr + ' percent done: ' + n.text : n.k === 'stack' ? 'Stack named ' + n.name + ' with ' + n.items.length + ' cards' : n.k === 'img' ? 'Image' : n.k === 'yt' ? 'Video: ' + n.title : n.k === 'poll' ? 'Poll results: ' + n.q : 'Note') + ' by ' + n.by.name + (!n.k && n.text ? ': ' + n.text : '') + '. ' + count + ' upvotes, ' + cc + ' comments.');
}
// A note with more text than fits shows a MORE marker; once the note is selected its text can be scrolled.
function updateMore(n) {
  const el = n && els.get(n.id); if (!el || n.k) return;
  const t = el.querySelector('.txt'), m = el.querySelector('.more'), over = t.scrollHeight - t.clientHeight > 2;
  el.classList.toggle('long', over && editing !== n.id);
  m.textContent = t.scrollTop + t.clientHeight < t.scrollHeight - 2 ? 'MORE \u25BC' : '\u25B2 TOP';
}
function scrollNote(n, by) { // by: pixels, or 'page' to step down and wrap back to the top
  const el = n && els.get(n.id); if (!el || n.k) return;
  const t = el.querySelector('.txt'), end = t.scrollTop + t.clientHeight >= t.scrollHeight - 2;
  t.scrollTop = by === 'page' ? (end ? 0 : t.scrollTop + Math.max(40, t.clientHeight - 44)) : t.scrollTop + by;
  updateMore(n);
}
function drop(id) {
  const was = notes.get(id);
  const el = els.get(id); if (el) el.remove(); els.delete(id); notes.delete(id);
  if (was && was.sk) { const s = notes.get(was.sk); if (s && s.items) { s.items = s.items.filter((i) => i !== id); paint(s); if (sview === s.id) renderStack(); } }
  if (was && was.k === 'stack') { sidx.delete(id); if (sview === id) closeStack(); (was.items || []).forEach((i) => { const c = notes.get(i); if (c) paint(c); }); }
  links.forEach((l) => { if (l.a.n === id || l.b.n === id) dropLink(l.id); });
  if (sel === id) select(null); if (editing === id) editing = null; if (thread === id) closeThread();
}
function select(id) {
  if (id && selLink) selectLink(null);
  if (sel === id) return;
  const prev = sel; sel = id;
  if (prev && notes.has(prev)) { const t = els.get(prev).querySelector('.txt'); if (t) t.scrollTop = 0; paint(notes.get(prev)); }
  if (id && notes.has(id)) { const n = notes.get(id); if (n.k !== 'frame') els.get(id).style.zIndex = ++ztop; paint(n); if (!n.k && canEdit(n)) setColor(n.c, false); }
  syncDock();
}
function syncDock() {
  const w = canWrite(), n = notes.get(sel), l = links.get(selLink);
  $('add').disabled = !w; $('imgBtn').disabled = !w; $('vidBtn').disabled = !canVideo();
  $('frameBtn').classList.toggle('hide', !canFrame()); $('frameBtn').classList.toggle('on', framing);
  $('drawBtn').classList.toggle('hide', !canDraw()); $('drawBtn').classList.toggle('on', drawMode);
  $('undoBtn').classList.toggle('hide', !drawMode);
  $('goalBtn').classList.toggle('hide', !(me && me.admin && w)); $('stackBtn').classList.toggle('hide', !canStack());
  $('hdBtn').classList.toggle('hide', !(me && me.admin && w && n && !n.k)); $('hdBtn').classList.toggle('on', !!(n && n.hd));
  $('del').disabled = !((n && canEdit(n)) || (l && w && (me.admin || l.by.uid === me.uid)));
  [...$('swatches').children].forEach((b, i) => b.classList.toggle('on', i === noteColor));
}
function setColor(i, apply) {
  noteColor = i; store.set('xrb:color', i);
  const n = notes.get(sel);
  if (apply && n && !n.k && canEdit(n) && n.c !== i) { n.c = i; tutSaw('color', n.id); paint(n); if (thread === n.id) renderThread(); op({ t: 'upd', id: n.id, p: { c: i } }); }
  syncDock();
}
function addNote(wx, wy) {
  const n = { id: rid(12), x: Math.round(wx - 90), y: Math.round(wy - 90), w: 180, h: 180, c: noteColor, text: '', by: { uid: me.uid, name: me.name }, votes: [], cm: [] };
  if (tut.on) practice.add(n.id);
  notes.set(n.id, n); paint(n); op({ t: 'add', note: n });
  setPlacing(false); select(n.id); startEdit(n.id);
}
async function addImage(file, wx, wy) {
  if (!canWrite()) return hint('The board is read-only right now', 3000);
  if (!file || !/^image\//.test(file.type)) return hint('That file is not an image', 3000);
  if (file.size > 40e6) return hint('That image is too large', 3000);
  hint('Converting image...', 0);
  try {
    const r = await BoardImage.fromFile(file), ar = clamp(r.ar, 0.2, 5), w = 260, h = Math.round(w / ar);
    if (!canWrite()) return hint('', 1);
    const n = { id: rid(12), k: 'img', x: Math.round(wx - w / 2), y: Math.round(wy - h / 2), w, h, ar, p: r.p, by: { uid: me.uid, name: me.name }, votes: [], cm: [] };
    notes.set(n.id, n); paint(n); op({ t: 'add', note: n }); select(n.id); hint('', 1);
  } catch { hint("Couldn't read that image. Try a JPG or PNG.", 4000); }
}
/* ---------- YouTube video cards ---------- */
function parseVideo(text) {
  let u; try { u = new URL(String(text || '').trim()); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, ''); let id = '';
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
    id = m ? m[1] : u.pathname === '/watch' ? u.searchParams.get('v') || '' : '';
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const raw = u.searchParams.get('t') || u.searchParams.get('start') || '', hms = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  const t = hms && raw ? (+hms[1] || 0) * 3600 + (+hms[2] || 0) * 60 + (+hms[3] || 0) : 0;
  return { id, t: clamp(t, 0, 86400) };
}
// The preview picture and title are fetched once, by whoever adds the video, and saved with the board.
async function addVideo(v, wx, wy) {
  if (!canVideo()) return hint(canWrite() ? 'Only your instructor can add videos right now' : 'The board is read-only right now', 3500);
  hint('Fetching video...', 0);
  let meta = {}, p = '';
  try { const r = await fetch(API + '/api/yt/' + v.id); if (r.ok) meta = await r.json(); } catch {}
  if (meta.found === false) return hint("YouTube doesn't have a video at that link", 4000);
  try { const r = await fetch(API + '/api/yt/' + v.id + '/thumb'); if (r.ok) p = (await BoardImage.fromFile(await r.blob())).p; } catch {}
  if (!canVideo()) return hint('', 1);
  const w = 320, n = { id: rid(12), k: 'yt', v: v.id, t: v.t, title: (meta.title || 'YouTube video').slice(0, 120), ne: meta.embeddable === false ? 1 : 0, p,
    x: Math.round(wx - w / 2), y: Math.round(wy - 107), w, h: Math.round(w * 9 / 16) + VID_BAR, by: { uid: me.uid, name: me.name }, votes: [], cm: [] };
  notes.set(n.id, n); paint(n); op({ t: 'add', note: n }); select(n.id); hint('', 1);
}
const watchUrl = (n) => 'https://www.youtube.com/watch?v=' + n.v + (n.t ? '&t=' + n.t + 's' : '');
function playVideo(id) {
  const n = notes.get(id), el = els.get(id); if (!n || !el || el.classList.contains('playing')) return;
  if (n.ne) { window.open(watchUrl(n), '_blank', 'noopener'); return hint('This video can only be played on YouTube, so it opened in a new tab', 5000); }
  const f = document.createElement('iframe');
  f.src = 'https://www.youtube-nocookie.com/embed/' + n.v + '?autoplay=1&rel=0&playsinline=1' + (n.t ? '&start=' + n.t : '');
  f.title = n.title; f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; f.allowFullscreen = true; f.referrerPolicy = 'strict-origin-when-cross-origin';
  el.querySelector('.vid').append(f); el.classList.add('playing');
}
function stopVideo(id) { const el = els.get(id); if (!el) return; const f = el.querySelector('iframe'); if (f) f.remove(); el.classList.remove('playing'); }
$('vidBtn').addEventListener('click', () => { $('vidErr').textContent = ''; $('vidUrl').value = ''; $('vidAsk').classList.remove('hide'); setTimeout(() => $('vidUrl').focus(), 50); });
$('vidCancel').addEventListener('click', () => $('vidAsk').classList.add('hide'));
$('vidForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = parseVideo($('vidUrl').value);
  if (!v) { $('vidErr').textContent = "That doesn't look like a YouTube link."; return; }
  $('vidAsk').classList.add('hide');
  const w = toWorld(innerWidth / 2, innerHeight / 2 - 40); addVideo(v, w.x + (Math.random() - 0.5) * 60, w.y + (Math.random() - 0.5) * 60);
});

function startEdit(id) {
  const n = notes.get(id); if (!n || n.k || !canEdit(n) || editing) return;
  editing = id;
  const el = els.get(id), ta = document.createElement('textarea');
  ta.maxLength = maxText(); ta.value = n.text; ta.setAttribute('aria-label', 'Note text'); ta.placeholder = 'Type here';
  el.querySelector('.txt').style.visibility = 'hidden'; el.insertBefore(ta, el.firstChild);
  ta.addEventListener('blur', endEdit);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) ta.blur(); e.stopPropagation(); });
  ta.focus({ preventScroll: true }); ensureVisible(n);
}
function endEdit() {
  const id = editing; if (!id) return; editing = null;
  const el = els.get(id), n = notes.get(id); if (!el) return;
  const ta = el.querySelector('textarea'); if (!ta) return;
  const text = ta.value.slice(0, maxText()); ta.remove(); el.querySelector('.txt').style.visibility = '';
  window.scrollTo(0, 0);
  if (n && text !== n.text && canEdit(n)) { n.text = text; op({ t: 'upd', id, p: { text } }); tutSaw('text', id); }
  if (n) { paint(n); if (thread === id) renderThread(); }
}
function vote(id) {
  const n = notes.get(id); if (!n || n.k === 'poll' || n.k === 'frame' || n.k === 'stack' || n.k === 'goal' || !canWrite()) return;
  const i = n.votes.indexOf(me.uid); if (i >= 0) n.votes.splice(i, 1); else n.votes.push(me.uid);
  paint(n); tutSaw('vote', id);
  const v = els.get(id).querySelector('.vote'); v.classList.remove('pop'); void v.offsetWidth; v.classList.add('pop');
  op({ t: 'vote', id });
}
// Pans just enough that a card sits inside the part of the screen that is actually visible
// (below the top bar, above the bottom bar or the on-screen keyboard).
function ensureVisible(n) {
  if (!n) return;
  const vv = window.visualViewport, kb = keyboardInset(), top = (vv ? vv.offsetTop : 0) + 64, bottom = (vv ? vv.offsetTop + vv.height : innerHeight) - (kb ? 14 : 130), left = 14, right = innerWidth - 14;
  const x0 = n.x * view.s + view.x, y0 = n.y * view.s + view.y, x1 = x0 + n.w * view.s, y1 = y0 + hOf(n) * view.s;
  let dx = 0, dy = 0;
  if (x1 - x0 > right - left || x0 < left) dx = left - x0; else if (x1 > right) dx = right - x1;
  if (y1 - y0 > bottom - top || y0 < top) dy = top - y0; else if (y1 > bottom) dy = bottom - y1;
  if (dx || dy) { view.x += dx; view.y += dy; applyView(); }
}
function keyboardInset() { const vv = window.visualViewport; const k = vv ? innerHeight - vv.height - vv.offsetTop : 0; return k > 80 ? Math.round(k) : 0; }
function keyboardMoved() { document.documentElement.style.setProperty('--kb', keyboardInset() + 'px'); if (editing) ensureVisible(notes.get(editing)); }
if (window.visualViewport) { visualViewport.addEventListener('resize', keyboardMoved); visualViewport.addEventListener('scroll', keyboardMoved); }

function setPlacing(on) {
  placing = on && canWrite(); if (placing) { setDraw(false); if (framing) setFraming(false); }
  document.body.classList.toggle('placing', placing);
  hint(placing ? 'Tap where you want your note' : '', placing ? 0 : 1);
}
let hintTimer = 0;
function hint(text, ms) {
  clearTimeout(hintTimer); const h = $('hint');
  if (!text) return h.classList.remove('show');
  h.textContent = text; h.classList.add('show');
  if (ms) hintTimer = setTimeout(() => h.classList.remove('show'), ms);
}

/* ---------- art boards ---------- */
// A named rectangle behind the cards. Dragging its name tab moves it together with everything on it;
// locking it keeps the things on it from being moved off.
function paintFrame(n) {
  let el = els.get(n.id); const id = n.id;
  if (!el) {
    el = mk('div', 'frame'); el.dataset.id = id;
    const name = mk('div', 'fname'), lock = mk('div', 'flock'), x = mk('div', 'fdx', 'X'), h = mk('div', 'fhandle');
    [name, lock, x].forEach((b) => { b.tabIndex = 0; b.setAttribute('role', 'button'); });
    x.setAttribute('aria-label', 'Delete this art board');
    const key = (fn) => (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('input')) { e.preventDefault(); e.stopPropagation(); fn(); } };
    name.addEventListener('keydown', key(() => { select(id); renameFrame(id); }));
    lock.addEventListener('keydown', key(() => toggleFrameLock(id)));
    x.addEventListener('keydown', key(() => askFrameDelete(id)));
    el.append(name, lock, x, h); world.append(el); els.set(id, el);
  }
  const ed = canEdit(n), nm = el.querySelector('.fname'), lk = el.querySelector('.flock');
  el.style.transform = 'translate(' + n.x + 'px,' + n.y + 'px)'; el.style.width = n.w + 'px'; el.style.height = n.h + 'px';
  el.classList.toggle('mine', ed); el.classList.toggle('sel', sel === id); el.classList.toggle('locked', !!n.lock);
  if (!nm.querySelector('input')) nm.textContent = n.name;
  nm.setAttribute('aria-label', 'Art board: ' + n.name + (ed ? '. Press Enter to rename.' : ''));
  lk.innerHTML = n.lock ? LOCKED : UNLOCKED; lk.setAttribute('aria-pressed', n.lock ? 'true' : 'false');
  lk.title = n.lock ? 'Locked: things on this art board cannot be moved off it' : 'Unlocked: things can be moved on and off';
  lk.setAttribute('aria-label', lk.title + (ed ? (n.lock ? '. Press to unlock.' : '. Press to lock.') : ''));
}
const within = (F, x, y) => x >= F.x && x <= F.x + F.w && y >= F.y && y <= F.y + F.h;
function membersOf(F) { // everything whose middle sits on the art board
  const n = [], s = [];
  notes.forEach((o) => { if (o !== F && !hidden(o) && within(F, o.x + o.w / 2, o.y + hOf(o) / 2)) n.push(o.id); });
  strokes.forEach((k) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < k.pts.length; i += 2) { x0 = Math.min(x0, k.pts[i]); x1 = Math.max(x1, k.pts[i]); y0 = Math.min(y0, k.pts[i + 1]); y1 = Math.max(y1, k.pts[i + 1]); } if (within(F, (x0 + x1) / 2, (y0 + y1) / 2)) s.push(k.id); });
  return { n, s };
}
function cageOf(n) { // the locked art board this card sits on, if any
  if (!n || n.k === 'frame') return null;
  const cx = n.x + n.w / 2, cy = n.y + hOf(n) / 2; let best = null;
  notes.forEach((f) => { if (f.k === 'frame' && f.lock && within(f, cx, cy) && (!best || f.w * f.h < best.w * best.h)) best = f; });
  return best;
}
function keepIn(n, F) { if (!F) return; const h = hOf(n); n.x = Math.round(clamp(n.x, F.x, Math.max(F.x, F.x + F.w - n.w))); n.y = Math.round(clamp(n.y, F.y, Math.max(F.y, F.y + F.h - h))); }
function shiftFrame(id, dx, dy, nids, sids) {
  const F = notes.get(id); if (F) { F.x += dx; F.y += dy; paintFrame(F); }
  (nids || []).forEach((i) => { const o = notes.get(i); if (o && o !== F && !(gesture && gesture.n === o && gesture.moved)) { o.x += dx; o.y += dy; if (o.k === 'frame') paintFrame(o); else place(o); } });
  (sids || []).forEach((i) => { const k = strokes.get(i); if (k) { for (let j = 0; j < k.pts.length; j += 2) { k.pts[j] += dx; k.pts[j + 1] += dy; } paintStroke(k); } });
}
function endFrameDrag(g) { op({ t: 'fmove', id: g.n.id, dx: g.pdx, dy: g.pdy, n: g.mem.n, s: g.mem.s }); g.pdx = g.pdy = 0; }
function setFraming(on) {
  framing = on && canFrame(); if (framing) { setPlacing(false); setDraw(false); }
  document.body.classList.toggle('framing', framing); syncDock();
  hint(framing ? 'Drag on the board to draw an art board' : '', framing ? 0 : 1);
}
function renameFrame(id) {
  const n = notes.get(id), el = els.get(id); if (!n || !el || !canEdit(n)) return;
  const nm = el.querySelector('.fname'); if (nm.querySelector('input')) return;
  const inp = document.createElement('input'); inp.maxLength = 40; inp.value = n.name; inp.setAttribute('aria-label', 'Art board name');
  nm.textContent = ''; nm.append(inp); inp.focus(); inp.select();
  let done = false;
  const finish = (save) => { if (done) return; done = true; const v = inp.value.replace(/\s+/g, ' ').trim().slice(0, 40) || 'Art board'; inp.remove(); window.scrollTo(0, 0);
    if (save && v !== n.name && canEdit(n)) { n.name = v; op({ t: 'upd', id, p: { name: v } }); } paintFrame(n); };
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); });
}
function toggleFrameLock(id) {
  const n = notes.get(id); if (!n || !canEdit(n)) return;
  n.lock = n.lock ? 0 : 1; paintFrame(n); op({ t: 'upd', id, p: { lock: n.lock } });
  hint(n.lock ? 'Locked: things on "' + n.name + '" can still be moved and edited, but not taken off it' : 'Unlocked "' + n.name + '"', 4500);
}
let fdPending = null;
function askFrameDelete(id) {
  const F = notes.get(id); if (!F || !canEdit(F)) return;
  const mem = membersOf(F), mineOnly = (o) => me.admin || (o.by.uid === me.uid && o.k !== 'poll');
  const n = mem.n.filter((i) => mineOnly(notes.get(i))), s = mem.s.filter((i) => me.admin || strokes.get(i).by.uid === me.uid), count = n.length + s.length, skipped = mem.n.length + mem.s.length - count;
  fdPending = { id, n, s };
  $('fdTitle').textContent = 'DELETE "' + F.name.toUpperCase() + '"?';
  $('fdText').textContent = count ? 'This art board has ' + count + ' thing' + (count === 1 ? '' : 's') + ' on it' + (skipped ? ' that you can delete (' + skipped + ' more belong to other people and will stay)' : '') + '. Deleting cannot be undone.'
    : 'Nothing ' + (skipped ? 'of yours ' : '') + 'is on this art board. Deleting cannot be undone.';
  $('fdAll').textContent = 'REMOVE THE ART BOARD AND THE ' + count + ' THING' + (count === 1 ? '' : 'S') + ' ON IT'; $('fdAll').classList.toggle('hide', !count);
  $('fdel').classList.remove('hide'); $('fdCancel').focus();
}
function frameDelete(all) {
  const p = fdPending; fdPending = null; $('fdel').classList.add('hide'); if (!p || !notes.has(p.id)) return;
  if (all) { p.n.forEach(drop); p.s.forEach(dropStroke); }
  drop(p.id); op({ t: 'fdel', id: p.id, all: !!all, n: all ? p.n : [], s: all ? p.s : [] });
}
$('fdOnly').addEventListener('click', () => frameDelete(false));
$('fdAll').addEventListener('click', () => frameDelete(true));
$('fdCancel').addEventListener('click', () => { fdPending = null; $('fdel').classList.add('hide'); });
$('frameBtn').addEventListener('click', () => setFraming(!framing));

/* ---------- goal cards, headings, the daily streak ---------- */
function hideNote(n) { // a card that has gone into a closed stack leaves the board
  const el = els.get(n.id); if (!el) return;
  if (editing === n.id) endEdit(); if (thread === n.id) closeThread();
  el.remove(); els.delete(n.id);
  if (sel === n.id) { sel = null; syncDock(); }
  links.forEach((l) => { if (l.a.n === n.id || l.b.n === n.id) paintLink(l); });
}
function dueText(due) {
  if (!due) return 'NO DATE YET';
  const d = new Date(due + 'T12:00:00'), t = new Date(); if (isNaN(d)) return ''; t.setHours(12, 0, 0, 0);
  const days = Math.round((d - t) / 86400000);
  return 'BY ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase() + ' \u00b7 ' +
    (days > 1 ? days + ' DAYS LEFT' : days === 1 ? 'TOMORROW' : days === 0 ? 'TODAY' : -days + (days === -1 ? ' DAY PAST' : ' DAYS PAST'));
}
function paintGoal(n, el) {
  el.querySelector('.gtxt').textContent = n.text; el.querySelector('.gdue').textContent = dueText(n.due);
  el.querySelector('.gbar i').style.width = n.pr + '%'; el.querySelector('.gpct').textContent = n.pr >= 100 ? 'DONE' : n.pr + '%';
  el.classList.toggle('done', n.pr >= 100);
  const bar = el.querySelector('.gbar'); bar.setAttribute('aria-valuenow', n.pr); bar.setAttribute('aria-valuetext', n.pr + ' percent');
}
function setProgress(n, pr) {
  pr = clamp(Math.round(pr / 5) * 5, 0, 100); if (!n || n.k !== 'goal' || !canEdit(n) || pr === n.pr) return;
  n.pr = pr; paint(n); if (thread === n.id) renderThread(); op({ t: 'upd', id: n.id, p: { pr } });
  hint(pr >= 100 ? 'Goal reached. Add it to your wins.' : 'Progress ' + pr + '%. Add a check-in with the speech bubble to record what moved.', 4000);
}
function barTo(n, clientX, live) { // press or drag along a goal's bar
  const el = els.get(n.id), r = el && el.querySelector('.gbar').getBoundingClientRect(); if (!r || !r.width) return;
  const pr = clamp(Math.round((clientX - r.left) / r.width * 10) * 10, 0, 100);
  if (live) { el.querySelector('.gbar i').style.width = pr + '%'; el.querySelector('.gpct').textContent = pr + '%'; } else if (pr === n.pr) paint(n); else setProgress(n, pr);
}
function editGoal(id) {
  const n = notes.get(id); if (!n || n.k !== 'goal' || !canEdit(n)) return;
  goalId = id; $('gText').value = n.text; $('gDue').value = n.due || ''; $('gPr').value = n.pr; $('gPrOut').textContent = n.pr + '%';
  $('goalAsk').classList.remove('hide'); setTimeout(() => $('gText').focus(), 50);
}
function editCard(id) { const n = notes.get(id); if (!n) return; if (n.k === 'goal') editGoal(id); else if (n.k === 'stack') openStack(id); else startEdit(id); }
$('gPr').addEventListener('input', () => { $('gPrOut').textContent = $('gPr').value + '%'; });
$('gCancel').addEventListener('click', () => { const n = notes.get(goalId); $('goalAsk').classList.add('hide'); if (n && !n.text && !n.due && !n.pr && !(n.cm || []).length) { drop(n.id); op({ t: 'del', id: n.id }); } });
$('goalForm').addEventListener('submit', (e) => {
  e.preventDefault(); const n = notes.get(goalId); $('goalAsk').classList.add('hide'); if (!n || !canEdit(n)) return;
  const p = { text: $('gText').value.slice(0, MAX_TEXT).trim(), due: /^\d{4}-\d{2}-\d{2}$/.test($('gDue').value) ? $('gDue').value : '', pr: clamp(+$('gPr').value || 0, 0, 100) };
  Object.assign(n, p); paint(n); if (thread === n.id) renderThread(); op({ t: 'upd', id: n.id, p });
});
$('goalBtn').addEventListener('click', () => {
  if (!(me && me.admin && canWrite())) return;
  const c = toWorld(innerWidth / 2, innerHeight / 2 - 40), n = { id: rid(12), k: 'goal', x: Math.round(c.x - 160), y: Math.round(c.y - 95), w: 320, h: 190, text: '', due: '', pr: 0, by: { uid: me.uid, name: me.name }, votes: [], cm: [] };
  notes.set(n.id, n); paint(n); op({ t: 'add', note: n }); select(n.id); editGoal(n.id);
});
$('hdBtn').addEventListener('click', () => { // turn the selected note into a big heading, or back
  const n = notes.get(sel); if (!n || n.k || !me.admin || !canWrite()) return;
  n.hd = n.hd ? 0 : 1; if (n.hd) n.w = Math.max(n.w, 480); else n.w = Math.min(n.w, MAX);
  paint(n); syncDock(); op({ t: 'upd', id: n.id, p: { hd: n.hd, w: n.w } });
});

// The streak: one visit a day to a private board makes the energy bar grow. A missed day starts it again.
const MARKS = [7, 14, 30, 60, 100, 180, 365];
const dayStr = () => { const d = new Date(); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); };
let lastVisit = '', streakWas;
function visit() { if (!me || !me.admin || !priv || !online) return; const d = dayStr(); if (d === lastVisit) return; lastVisit = d; ws.send(JSON.stringify({ t: 'visit', day: d })); }
setInterval(visit, 600000); // a board left open overnight still counts the new day
const nextMark = (n) => MARKS.find((m) => m > n) || n;
function renderStreak() {
  const s = st.streak, el = $('streak'), on = !!(s && s.cur);
  el.classList.toggle('hide', !on);
  const key = on ? s.last + ':' + s.cur : '';
  if (on) {
    const goal = nextMark(s.cur);
    el.textContent = ''; const bar = mk('span', 'ebar'), fill = mk('i'); fill.style.width = Math.round(s.cur / goal * 100) + '%'; bar.append(fill);
    el.append(mk('span', '', 'ENERGY'), bar, mk('b', '', s.cur + (s.cur === 1 ? ' DAY' : ' DAYS')));
    el.setAttribute('aria-label', 'Energy: ' + s.cur + ' day streak, next mark at ' + goal + ' days. Press for details.');
    if (streakWas !== undefined && key !== streakWas && s.last === dayStr()) {
      el.classList.remove('up'); void el.offsetWidth; el.classList.add('up');
      hint(s.cur === 1 ? (s.total > 1 ? 'Welcome back. A new streak starts today.' : 'Day 1. Come back tomorrow and your energy bar grows.') : MARKS.includes(s.cur) ? s.cur + ' days in a row. You hit a mark!' : 'Day ' + s.cur + ' in a row. Energy up. Next mark: ' + goal + ' days.', 6000);
    }
  }
  streakWas = key;
}
$('streak').addEventListener('click', () => { const s = st.streak; if (s) hint('Streak: ' + s.cur + (s.cur === 1 ? ' day' : ' days') + '. Best: ' + s.best + '. Days visited in all: ' + s.total + '. Next mark: ' + nextMark(s.cur) + ' days. Miss a day and the streak starts again at 1.', 9000); });

/* ---------- stacks ---------- */
// A stack is a pile of notes and images under one title. On the board it shows one card at a time, with
// arrows to flip through; VIEW STACK shows them all; LAY OUT ON BOARD spreads them out as ordinary cards.
function stackItems(s) { return (s.items || []).map((i) => notes.get(i)).filter(Boolean); }
function stackAt(s) { const n = stackItems(s).length, i = clamp(sidx.get(s.id) || 0, 0, Math.max(0, n - 1)); sidx.set(s.id, i); return i; }
function fillCard(box, c) {
  box.textContent = ''; box.style.background = '';
  if (!c) { box.append(mk('span', 'sempty', 'Empty. Drag a note onto this stack.')); return; }
  if (c.k === 'img') { const cv = document.createElement('canvas'); BoardImage.draw(cv, c.p, c.ar); box.style.background = '#0c0f0d'; box.append(cv); }
  else { box.style.background = NOTE_COLORS[c.c] || NOTE_COLORS[0]; box.append(mk('span', 'stxt', c.text || '...')); }
}
function paintStack(n, el) {
  const items = stackItems(n), i = stackAt(n);
  el.classList.toggle('open', !!n.open); el.classList.toggle('many', items.length > 1 && !n.open);
  el.querySelector('.sname').textContent = n.name;
  el.querySelector('.scount').textContent = n.open ? items.length + ' laid out' : items.length ? (i + 1) + ' / ' + items.length : 'empty';
  const v = el.querySelector('.sview'); v.textContent = n.open ? 'STACK UP' : 'VIEW STACK';
  v.setAttribute('aria-label', n.open ? 'Stack these cards up again' : 'View every card in this stack');
  if (!n.open) fillCard(el.querySelector('.sbody'), items[i]);
}
function stackStep(id, d) {
  const s = notes.get(id); if (!s || s.k !== 'stack' || !s.items.length) return;
  sidx.set(id, (stackAt(s) + d + s.items.length) % s.items.length); paint(s);
  if (sview === id && !$('stackView').classList.contains('hide')) renderStack();
}
function layOut(id, on) { const s = notes.get(id); if (!s || !canStack()) return hint('Only your instructor can change stacks right now', 3000); op({ t: 'stack', a: 'open', id, on: !!on }); }
function openStack(id) {
  const s = notes.get(id); if (!s || s.k !== 'stack') return;
  sview = id; select(id); $('stackView').classList.remove('hide'); renderStack(); $('svClose').focus();
}
function closeStack() { sview = null; $('stackView').classList.add('hide'); }
function renderStack() {
  const s = notes.get(sview); if (!s || s.k !== 'stack') return closeStack();
  const items = stackItems(s), i = stackAt(s), cur = items[i], ed = canStack(), nm = $('svName');
  if (document.activeElement !== nm) nm.value = s.name; nm.disabled = !canEdit(s);
  $('svCount').textContent = items.length ? (i + 1) + ' of ' + items.length : 'Empty';
  fillCard($('svCard'), cur);
  $('svBy').textContent = cur ? (cur.k === 'img' ? 'Image' : 'Note') + ' by ' + cur.by.name + ((cur.votes || []).length ? ' \u00b7 ' + cur.votes.length + ' upvote' + (cur.votes.length === 1 ? '' : 's') : '') + ((cur.cm || []).length ? ' \u00b7 ' + cur.cm.length + ' comment' + (cur.cm.length === 1 ? '' : 's') : '')
    : 'Close this, then drag a note onto the stack to add it.';
  $('svPrev').disabled = $('svNext').disabled = items.length < 2;
  const grid = $('svGrid'); grid.textContent = '';
  items.forEach((c, j) => {
    const b = mk('button', 'svt' + (j === i ? ' on' : '')); b.type = 'button'; fillCard(b, c);
    b.setAttribute('aria-label', 'Card ' + (j + 1) + (c.k === 'img' ? ', an image' : ': ' + (c.text || 'empty note'))); if (j === i) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => { sidx.set(s.id, j); paint(s); renderStack(); });
    grid.append(b);
  });
  $('svEarlier').disabled = !ed || !cur || i === 0; $('svLater').disabled = !ed || !cur || i >= items.length - 1; $('svOut').disabled = !ed || !cur;
  $('svLay').disabled = !ed || !items.length; $('svLay').textContent = s.open ? 'STACK UP' : 'LAY OUT ON BOARD';
}
function stackMove(d) {
  const s = notes.get(sview); if (!s || !canStack()) return;
  const i = stackAt(s), j = i + d, items = s.items.slice(); if (j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]]; s.items = items; sidx.set(s.id, j); paint(s); renderStack(); op({ t: 'stack', a: 'order', id: s.id, items });
}
$('svClose').addEventListener('click', closeStack);
$('stackView').addEventListener('pointerdown', (e) => { if (e.target === $('stackView')) closeStack(); });
$('svPrev').addEventListener('click', () => stackStep(sview, -1));
$('svNext').addEventListener('click', () => stackStep(sview, 1));
$('svEarlier').addEventListener('click', () => stackMove(-1));
$('svLater').addEventListener('click', () => stackMove(1));
$('svOut').addEventListener('click', () => {
  const s = notes.get(sview); if (!s || !canStack()) return; const cur = stackItems(s)[stackAt(s)]; if (!cur) return;
  op({ t: 'stack', a: 'pop', id: s.id, n: cur.id, x: Math.round(s.x + s.w + 70 + Math.random() * 40), y: Math.round(s.y + Math.random() * 40) });
  hint('Taken out. It is on the board next to the stack.', 3000);
});
$('svLay').addEventListener('click', () => { const s = notes.get(sview); if (!s) return; const on = !s.open; closeStack(); layOut(s.id, on); if (on) hint('Laid out under the stack title. Press STACK UP on the title to pile them again.', 5000); });
$('svName').addEventListener('change', () => {
  const s = notes.get(sview), v = $('svName').value.replace(/\s+/g, ' ').trim().slice(0, 40) || 'Stack'; if (!s || !canEdit(s)) return;
  $('svName').value = v; if (v === s.name) return; s.name = v; paint(s); op({ t: 'upd', id: s.id, p: { name: v } });
});
$('svName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('svName').blur(); } });
$('stackView').addEventListener('keydown', (e) => {
  if (e.target.closest('input')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); stackStep(sview, -1); } else if (e.key === 'ArrowRight') { e.preventDefault(); stackStep(sview, 1); }
});
$('stackBtn').addEventListener('click', () => {
  if (!canStack()) return; if (!online) return hint('Reconnecting. Try again in a moment.', 3000);
  const c = toWorld(innerWidth / 2, innerHeight / 2 - 40); pendingStack = rid(12);
  op({ t: 'stack', a: 'make', id: pendingStack, x: Math.round(c.x - 100), y: Math.round(c.y - 123), name: 'Stack' });
});
// Dropping a note squarely onto another note, or onto a stack, piles them up.
function tryStack(n) {
  if (!canStack() || !stackable(n) || !online) return;
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2; let best = null, bz = -1;
  notes.forEach((t) => {
    if (t === n || !els.has(t.id) || !((t.k === 'stack' && !t.open) || stackable(t))) return;
    const h = hOf(t); if (Math.abs(cx - (t.x + t.w / 2)) > t.w * 0.3 || Math.abs(cy - (t.y + h / 2)) > h * 0.3) return;
    const z = +els.get(t.id).style.zIndex || 0; if (z > bz) { bz = z; best = t; }
  });
  if (!best) return;
  if (best.k === 'stack') { if (best.items.length >= 60) return hint('That stack is full', 3000); op({ t: 'stack', a: 'push', id: best.id, n: n.id }); hint('Added to "' + best.name + '"', 3000); }
  else { op({ t: 'stack', a: 'make', id: rid(12), on: best.id, n: n.id }); hint('Stacked. Use the arrows to flip through, VIEW STACK to see them all, or the pink X to unstack.', 6000); }
}

/* ---------- connectors ---------- */
function anchor(n, s) {
  const h = hOf(n);
  return s === 0 ? [n.x + n.w / 2, n.y] : s === 1 ? [n.x + n.w, n.y + h / 2] : s === 2 ? [n.x + n.w / 2, n.y + h] : [n.x, n.y + h / 2];
}
function curve(a, sa, b, sb) {
  const d = Math.max(40, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.35), na = NORMAL[sa], nb = sb == null ? [0, 0] : NORMAL[sb];
  return 'M' + a[0] + ' ' + a[1] + 'C' + (a[0] + na[0] * d) + ' ' + (a[1] + na[1] * d) + ',' + (b[0] + nb[0] * d) + ' ' + (b[1] + nb[1] * d) + ',' + b[0] + ' ' + b[1];
}
function linkEl(cls) { const g = svg('g', 'lk' + (cls ? ' ' + cls : '')); g.append(svg('path', 'hit'), svg('path', 'vis')); linkSvg.append(g); return g; }
function paintLink(l) {
  const A = notes.get(l.a.n), B = notes.get(l.b.n);
  if (!A || !B) return;
  let g = lels.get(l.id);
  if (!g) { g = linkEl(); g.setAttribute('data-id', l.id); lels.set(l.id, g); }
  const off = hidden(A) || hidden(B); g.style.display = off ? 'none' : ''; if (off) return;
  const d = curve(anchor(A, l.a.s), l.a.s, anchor(B, l.b.s), l.b.s);
  g.firstChild.setAttribute('d', d); g.lastChild.setAttribute('d', d);
  g.setAttribute('class', 'lk' + (selLink === l.id ? ' sel' : ''));
}
function dropLink(id) { const g = lels.get(id); if (g) g.remove(); lels.delete(id); links.delete(id); if (selLink === id) selectLink(null); }
function selectLink(id) {
  const prev = selLink; selLink = id && links.has(id) ? id : null;
  if (selLink) select(null);
  if (prev && links.has(prev)) paintLink(links.get(prev));
  if (selLink) paintLink(links.get(selLink));
  syncDock();
}

/* ---------- freehand drawing ---------- */
const pathOf = (pts) => { let d = 'M' + pts[0] + ' ' + pts[1]; for (let i = 2; i < pts.length; i += 2) d += 'L' + pts[i] + ' ' + pts[i + 1]; return pts.length === 2 ? d + 'l0.01 0' : d; };
function paintStroke(s) {
  let p = sels.get(s.id);
  if (!p) { p = svg('path', 'sk'); inkSvg.append(p); sels.set(s.id, p); }
  p.setAttribute('d', pathOf(s.pts)); p.setAttribute('stroke', NOTE_COLORS[s.c] || NOTE_COLORS[7]);
}
function dropStroke(id) { const p = sels.get(id); if (p) p.remove(); sels.delete(id); strokes.delete(id); }
function setDraw(on) {
  drawMode = on && canDraw(); if (drawMode) { setPlacing(false); if (framing) setFraming(false); select(null); selectLink(null); }
  document.body.classList.toggle('drawing', drawMode); syncDock();
  if (on && drawMode) hint('Draw with one finger or the mouse. Two fingers still move the board.', 4000);
}
function undoStroke() {
  const mine = [...strokes.values()].filter((s) => s.by.uid === me.uid);
  const last = mine[mine.length - 1]; if (!last || !canWrite()) return;
  dropStroke(last.id); op({ t: 'sdel', id: last.id });
}

/* ---------- comments ---------- */
function openThread(id) {
  if (!notes.has(id) || notes.get(id).k === 'stack') return;
  thread = id; $('thread').classList.add('open'); select(id); renderThread(true);
  if (canWrite() && !matchMedia('(pointer:coarse)').matches) $('cIn').focus({ preventScroll: true });
}
function closeThread() { thread = null; $('thread').classList.remove('open'); $('cIn').blur(); }
function renderThread(toEnd) {
  const n = notes.get(thread); if (!n) return closeThread();
  const list = $('tList'), cm = n.cm || [], atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const goal = n.k === 'goal';
  $('tTitle').textContent = (goal ? 'Check-ins' : 'Comments') + (cm.length ? ' (' + cm.length + ')' : '');
  $('cIn').placeholder = goal ? 'Add a check-in: what moved?' : 'Add a comment'; $('cIn').maxLength = maxText();
  $('tNote').textContent = goal ? (n.text || '...') + '  (' + n.pr + '%)' : n.k === 'img' ? '[ image ]' : n.k === 'yt' ? '[ video ] ' + n.title : n.k === 'poll' ? n.q : n.text || '...';
  $('tNote').style.background = n.k ? NOTE_COLORS[7] : NOTE_COLORS[n.c] || NOTE_COLORS[0];
  $('tBy').textContent = (goal ? 'Goal by ' : n.k === 'img' ? 'Image by ' : n.k === 'yt' ? 'Video added by ' : n.k === 'poll' ? 'Poll by ' : 'Note by ') + n.by.name;
  list.textContent = '';
  if (!cm.length) list.append(mk('div', 'none', goal ? 'No check-ins yet. Add a line each week and it is saved with its date.' : canWrite() ? 'No comments yet. Be the first.' : 'No comments.'));
  cm.forEach((c) => {
    const d = mk('div', 'c'), b = mk('b');
    b.append(mk('span', '', c.by.name + (me && c.by.uid === me.uid ? ' (you)' : '') + (c.t ? ' \u00b7 ' + new Date(c.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '')));
    if (canWrite() && (me.admin || c.by.uid === me.uid)) {
      const x = mk('button', '', 'delete'); x.type = 'button';
      x.addEventListener('click', () => { n.cm = (n.cm || []).filter((k) => k.id !== c.id); paint(n); renderThread(); op({ t: 'cdel', id: n.id, cid: c.id }); });
      b.append(x);
    }
    d.append(b, document.createTextNode(c.text)); list.append(d);
  });
  if (toEnd || atEnd) list.scrollTop = list.scrollHeight;
}
$('tClose').addEventListener('click', closeThread);
$('tForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = notes.get(thread), text = $('cIn').value.trim().slice(0, maxText());
  if (!n || !text || !canWrite()) return;
  n.cm = n.cm || [];
  if (n.cm.length >= MAX_COMMENTS) return hint('This has reached ' + MAX_COMMENTS + ' comments', 3000);
  const c = { id: rid(10), text, by: { uid: me.uid, name: me.name }, t: Date.now() };
  n.cm.push(c); $('cIn').value = ''; paint(n); renderThread(true); op({ t: 'cmt', id: n.id, c }); tutSaw('comment', n.id);
});

/* ---------- cursors and people ---------- */
function cursorEl(u) {
  const el = mk('div', 'cur'); el.style.display = 'none';
  el.innerHTML = icon(u.shape, u.color, 3);
  const nm = mk('span', 'nm', u.name); nm.style.background = CUR_COLORS[u.color];
  el.append(nm); cursors.append(el); return el;
}
function placeCursor(u) {
  if (!u.el || u.x == null) return;
  u.el.style.display = '';
  u.el.style.transform = 'translate(' + (u.x * view.s + view.x) + 'px,' + (u.y * view.s + view.y) + 'px)';
}
function addUser(d) {
  const old = users.get(d.uid); if (old && old.el) old.el.remove();
  const u = { uid: d.uid, name: d.name, shape: d.shape, color: d.color, x: null, y: null };
  u.el = cursorEl(u); users.set(u.uid, u); roster();
}
function removeUser(uid) { const u = users.get(uid); if (u && u.el) u.el.remove(); users.delete(uid); roster(); }
function roster() {
  const n = users.size + (me ? 1 : 0);
  $('whoBtn').textContent = n + ' here';
  const r = $('roster'); r.textContent = '';
  const row = (u, you) => { const d = document.createElement('div'); d.innerHTML = icon(u.shape, u.color, 2); d.append(document.createTextNode(u.name + (you ? ' (you)' : ''))); r.append(d); };
  if (me) row(me, true);
  [...users.values()].sort((a, b) => a.name.localeCompare(b.name)).forEach((u) => row(u, false));
}
// Your own cursor is a real system cursor image (shape + name), so it never trails the pointer.
function cursorImage(scale) {
  const px = 3, lh = 18, ic = 11 * px, c = document.createElement('canvas'), g = c.getContext('2d');
  const font = '700 13px "Pixelify Sans","Courier New",monospace';
  g.font = font; const lw = Math.ceil(g.measureText(me.name).width) + 12;
  const W = Math.min(128, Math.max(ic + 2, 15 + lw)), H = lh + ic + 3;
  c.width = W * scale; c.height = H * scale; g.scale(scale, scale);
  g.fillStyle = '#10130f'; g.fillRect(14, 0, lw, lh); g.fillStyle = CUR_COLORS[me.color]; g.fillRect(16, 2, lw - 4, lh - 4);
  g.fillStyle = '#10130f'; g.font = font; g.textBaseline = 'middle'; g.fillText(me.name, 20, lh / 2 + 0.5);
  const cells = [[0, 0], [1, 0], [0, 1]];
  SHAPES[me.shape][1].forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '#') cells.push([x + 2, y + 2]); });
  const ox = 1, oy = lh + 1;
  g.fillStyle = '#000'; cells.forEach(([x, y]) => g.fillRect(ox + x * px - 1, oy + y * px - 1, px + 2, px + 2));
  g.fillStyle = CUR_COLORS[me.color]; cells.forEach(([x, y]) => g.fillRect(ox + x * px, oy + y * px, px, px));
  return { url: c.toDataURL('image/png'), hot: ' ' + ox + ' ' + oy + ', auto' };
}
function setMyCursor() {
  if (!me) return;
  try {
    const a = cursorImage(1), b = cursorImage(2);
    stage.style.cursor = 'url("' + a.url + '")' + a.hot;
    stage.style.cursor = '-webkit-image-set(url("' + a.url + '") 1x, url("' + b.url + '") 2x)' + a.hot;
    stage.style.cursor = 'image-set(url("' + a.url + '") 1x, url("' + b.url + '") 2x)' + a.hot;
  } catch {}
}
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { setMyCursor(); notes.forEach(updateMore); });
let lastSent = 0, pendingCur = null, curTimer = 0;
function sendCursor(sx, sy) {
  const w = toWorld(sx, sy); pendingCur = { t: 'cur', x: Math.round(w.x), y: Math.round(w.y) };
  const wait = 70 - (performance.now() - lastSent);
  if (wait <= 0) flushCur(); else if (!curTimer) curTimer = setTimeout(flushCur, wait);
}
function flushCur() { curTimer = 0; if (pendingCur && online) { ws.send(JSON.stringify(pendingCur)); lastSent = performance.now(); } pendingCur = null; }

/* ---------- session state: lock, timer, outline, polls ---------- */
function applyState(s) {
  const wasLive = new Set(st.polls.filter((p) => p.status === 'live').map((p) => p.id));
  st = s; skew = (s.now || Date.now()) - Date.now();
  const w = canWrite();
  document.body.classList.toggle('ro', !w); document.body.classList.toggle('admin', !!(me && me.admin));
  if (!w) { if (editing) endEdit(); setPlacing(false); }
  if (drawMode && !canDraw()) setDraw(false);
  if (framing && !canFrame()) setFraming(false);
  if (tut.on && !w) { tutEnd(); hint('The board was locked, so the tutorial ended', 4000); }
  const chip = $('lockChip'); chip.textContent = st.archived ? 'ARCHIVED \u00b7 READ-ONLY' : 'LOCKED'; chip.classList.toggle('hide', !(st.archived || st.locked));
  $('toolsBtn').classList.toggle('hide', !(me && me.admin) || st.archived);
  notes.forEach((n) => paint(n)); syncDock(); tick(); renderOutline(); renderStreak();
  if (st.polls.some((p) => p.status === 'live' && !wasLive.has(p.id))) pollsOpen = true;
  renderPolls(); if (!$('tools').classList.contains('hide')) syncTools(false);
  if (thread) renderThread();
}
const two = (n) => (n < 10 ? '0' : '') + n;
function tick() {
  const t = st.timer, el = $('timer');
  const left = t ? Math.ceil((t.end - (Date.now() + skew)) / 1000) : null;
  if (left == null || left < -90) return el.classList.remove('show', 'done');
  const s = Math.max(0, left);
  el.textContent = left <= 0 ? "TIME'S UP" : two(Math.floor(s / 60)) + ':' + two(s % 60);
  el.classList.add('show'); el.classList.toggle('done', left <= 0);
}
setInterval(tick, 250);

const savedOutline = store.get('xrb:outline');
let outlineOpen = savedOutline == null ? innerWidth > 700 : !!savedOutline; // starts closed on phones
function renderOutline() {
  const items = st.outline || [], done = items.filter((i) => i.done).length, list = $('oList');
  $('outBtn').classList.toggle('hide', !items.length); $('outBtn').textContent = 'OUTLINE ' + done + '/' + items.length;
  $('outline').classList.toggle('open', outlineOpen && items.length > 0);
  $('oTitle').textContent = 'Session outline';
  list.textContent = '';
  items.forEach((it) => {
    const b = mk('button', 'oi' + (it.lvl ? ' sub' : '') + (it.done ? ' done' : '')); b.type = 'button';
    b.append(mk('i', '', it.done ? 'x' : ''), mk('span', '', it.text)); b.setAttribute('aria-pressed', it.done ? 'true' : 'false');
    b.addEventListener('click', () => { if (!(me && me.admin) || st.archived) return; it.done = !it.done; renderOutline(); op({ t: 'outline', items: st.outline }); });
    list.append(b);
  });
}
$('outBtn').addEventListener('click', () => { outlineOpen = !outlineOpen; store.set('xrb:outline', outlineOpen); renderOutline(); });
$('oClose').addEventListener('click', () => { outlineOpen = false; store.set('xrb:outline', false); renderOutline(); });

function publishPoll(id) { const c = toWorld(innerWidth / 2, innerHeight / 2); op({ t: 'poll', a: 'publish', id, x: Math.round(c.x - 160), y: Math.round(c.y - 110) }); }
function renderPolls() {
  const live = st.polls.filter((p) => p.status === 'live'), list = $('pList');
  $('pollBtn').classList.toggle('hide', !live.length); $('pollBtn').textContent = live.length > 1 ? 'POLLS (' + live.length + ')' : 'POLL';
  $('polls').classList.toggle('open', pollsOpen && live.length > 0);
  list.textContent = '';
  live.forEach((p) => {
    const box = mk('div', 'pv'); box.append(mk('h4', '', p.q));
    p.opts.forEach((o, i) => {
      const b = mk('button', 'btn opt' + (p.mine === i ? ' on' : '')); b.type = 'button';
      b.append(mk('span', '', o)); if (p.counts) b.append(mk('b', '', String(p.counts[i])));
      b.addEventListener('click', () => { p.mine = p.mine === i ? null : i; renderPolls(); op({ t: 'poll', a: 'vote', id: p.id, i: p.mine }); });
      box.append(b);
    });
    box.append(mk('small', '', p.n + ' answered \u00b7 anonymous' + (p.mine != null ? ' \u00b7 tap another answer to change yours' : '')));
    if (me && me.admin) {
      const row = mk('div', 'row'), pub = mk('button', 'btn solid', 'PUBLISH RESULTS'); pub.type = 'button';
      pub.addEventListener('click', () => publishPoll(p.id)); row.append(pub); box.append(row);
    }
    list.append(box);
  });
}
$('pollBtn').addEventListener('click', () => { pollsOpen = !pollsOpen; renderPolls(); });
$('pClose').addEventListener('click', () => { pollsOpen = false; renderPolls(); });
$('bOk').addEventListener('click', () => $('bcast').classList.add('hide'));

/* ---------- instructor tools ---------- */
function syncTools(fresh) {
  $('tLock').checked = st.locked; $('tDraw').checked = st.drawAll; $('tVideo').checked = st.videoAll !== false; $('tFrame').checked = !!st.frameAll; $('tStack').checked = !!st.stackAll;
  if (fresh) $('tOutline').value = (st.outline || []).map((i) => (i.lvl ? '- ' : '') + i.text).join('\n');
  const box = $('tPolls'); box.textContent = '';
  st.polls.forEach((p) => {
    const d = mk('div', 'pa'), row = mk('div', 'row');
    d.append(mk('b', '', p.q), mk('span', '', (p.status === 'live' ? 'LIVE \u00b7 ' + p.n + ' answered \u00b7 ' : 'Not started \u00b7 ') + p.opts.map((o, i) => o + (p.counts && p.status === 'live' ? ' (' + p.counts[i] + ')' : '')).join(' / ')));
    const act = (label, cls, fn) => { const b = mk('button', 'btn ' + cls, label); b.type = 'button'; b.addEventListener('click', fn); row.append(b); };
    if (p.status === 'live') act('PUBLISH RESULTS', 'solid', () => publishPoll(p.id)); else act('GO LIVE', 'solid', () => op({ t: 'poll', a: 'live', id: p.id }));
    act('DELETE', 'warn', () => op({ t: 'poll', a: 'del', id: p.id }));
    d.append(row); box.append(d);
  });
}
$('toolsBtn').addEventListener('click', () => { syncTools(true); $('tools').classList.remove('hide'); $('xTools').focus(); });
$('xTools').addEventListener('click', () => $('tools').classList.add('hide'));
$('tools').addEventListener('pointerdown', (e) => { if (e.target === $('tools')) $('tools').classList.add('hide'); });
$('tLock').addEventListener('change', () => op({ t: 'set', k: 'locked', v: $('tLock').checked }));
$('tDraw').addEventListener('change', () => op({ t: 'set', k: 'drawAll', v: $('tDraw').checked }));
$('tVideo').addEventListener('change', () => op({ t: 'set', k: 'videoAll', v: $('tVideo').checked }));
$('tFrame').addEventListener('change', () => op({ t: 'set', k: 'frameAll', v: $('tFrame').checked }));
$('tStack').addEventListener('change', () => op({ t: 'set', k: 'stackAll', v: $('tStack').checked }));
$('tStart').addEventListener('click', () => { const m = clamp(parseFloat($('tMin').value) || 0, 0, 360); if (m > 0) { op({ t: 'timer', secs: Math.round(m * 60) }); $('tools').classList.add('hide'); } });
$('tStop').addEventListener('click', () => op({ t: 'timer', secs: 0 }));
function sendBroadcast() { const text = $('tMsg').value.trim(); if (!text) return; op({ t: 'bcast', text }); $('tMsg').value = ''; }
$('tSend').addEventListener('click', sendBroadcast);
$('tMsg').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendBroadcast(); } });
$('tOutSave').addEventListener('click', () => {
  const old = st.outline || [];
  const items = $('tOutline').value.split('\n').map((line) => {
    const sub = /^(\s+|\s*[-*\u2022])/.test(line), text = line.replace(/^\s*[-*\u2022]?\s*/, '').trim().slice(0, 120);
    const was = old.find((o) => o.text === text && !!o.lvl === sub);
    return text ? { id: was ? was.id : rid(8), text, done: !!(was && was.done), lvl: sub ? 1 : 0 } : null;
  }).filter(Boolean).slice(0, 60);
  op({ t: 'outline', items }); outlineOpen = true; store.set('xrb:outline', true); hint('Outline saved', 2500);
});
$('tPollAdd').addEventListener('click', () => {
  const q = $('tQ').value.trim(), opts = $('tOpts').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!q || opts.length < 2) return hint('A poll needs a question and at least two answers', 3500);
  if (opts.length > 6) return hint('A poll can have at most six answers', 3500);
  op({ t: 'poll', a: 'new', id: rid(10), q, opts }); $('tQ').value = ''; $('tOpts').value = '';
});
$('tClearInk').addEventListener('click', () => { if (strokes.size && confirm('Erase every drawing on this board for everyone? This cannot be undone.')) op({ t: 'sclear' }); });
$('tExport').addEventListener('click', () => { $('tools').classList.add('hide'); exportImage(); });

/* ---------- export the board as an image ---------- */
function wrap(g, text, maxW) {
  const out = [];
  String(text).split('\n').forEach((para) => {
    let line = '';
    para.split(/(\s+)/).forEach((word) => {
      if (g.measureText(line + word).width <= maxW) { line += word; return; }
      if (line.trim()) out.push(line.trimEnd());
      line = word.trimStart();
      while (g.measureText(line).width > maxW && line.length > 1) { let i = line.length - 1; while (i > 1 && g.measureText(line.slice(0, i)).width > maxW) i--; out.push(line.slice(0, i)); line = line.slice(i); }
    });
    out.push(line.trimEnd());
  });
  return out;
}
async function exportImage() {
  const b = bounds(); if (!b) return hint('There is nothing on the board to export yet', 3000);
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  const pad = 90, W = b.x1 - b.x0 + pad * 2, H = b.y1 - b.y0 + pad * 2 + 30, k = Math.min(2, 5000 / Math.max(W, H));
  const cv = document.createElement('canvas'); cv.width = Math.round(W * k); cv.height = Math.round(H * k);
  const g = cv.getContext('2d'), F = (px, bold) => (bold ? '700 ' : '500 ') + px + 'px "Pixelify Sans","Courier New",monospace';
  g.fillStyle = '#0c0f0d'; g.fillRect(0, 0, cv.width, cv.height);
  g.scale(k, k); g.translate(pad - b.x0, pad - b.y0); g.textBaseline = 'top'; g.lineJoin = 'round'; g.lineCap = 'round';
  notes.forEach((n) => { if (n.k !== 'frame') return;
    g.fillStyle = n.lock ? 'rgba(255,224,102,.05)' : 'rgba(242,245,238,.06)'; g.fillRect(n.x, n.y, n.w, n.h); g.strokeStyle = n.lock ? '#ffe066' : 'rgba(242,245,238,.5)'; g.lineWidth = 2; g.strokeRect(n.x, n.y, n.w, n.h);
    g.font = F(15, true); g.fillStyle = '#f2f5ee'; g.fillText(n.name + (n.lock ? '  (locked)' : ''), n.x + 2, n.y - 24); });
  g.strokeStyle = '#f2f5ee'; g.lineWidth = 3;
  links.forEach((l) => { const A = notes.get(l.a.n), B = notes.get(l.b.n); if (A && B) g.stroke(new Path2D(curve(anchor(A, l.a.s), l.a.s, anchor(B, l.b.s), l.b.s))); });
  [...notes.values()].filter((n) => n.k !== 'frame' && !hidden(n) && els.has(n.id)).sort((p, q) => (+els.get(p.id).style.zIndex || 0) - (+els.get(q.id).style.zIndex || 0)).forEach((n) => {
    const h = hOf(n);
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(n.x + 5, n.y + 5, n.w, h);
    if (n.k === 'img') { g.imageSmoothingEnabled = false; g.drawImage(els.get(n.id).querySelector('canvas'), n.x, n.y, n.w, h); g.imageSmoothingEnabled = true; g.strokeStyle = '#f2f5ee'; g.lineWidth = 2; g.strokeRect(n.x, n.y, n.w, h); }
    else if (n.k === 'yt') {
      const vh = h - VID_BAR, cx = n.x + n.w / 2, cy = n.y + vh / 2;
      g.fillStyle = '#000'; g.fillRect(n.x, n.y, n.w, h); g.imageSmoothingEnabled = false; g.drawImage(els.get(n.id).querySelector('canvas'), n.x, n.y, n.w, vh); g.imageSmoothingEnabled = true;
      g.fillStyle = '#10130f'; g.fillRect(cx - 33, cy - 24, 66, 48); g.strokeStyle = '#f2f5ee'; g.lineWidth = 3; g.strokeRect(cx - 33, cy - 24, 66, 48);
      g.fillStyle = '#f2f5ee'; g.beginPath(); g.moveTo(cx - 9, cy - 12); g.lineTo(cx + 12, cy); g.lineTo(cx - 9, cy + 12); g.closePath(); g.fill();
      g.fillStyle = '#020303'; g.fillRect(n.x, n.y + vh, n.w, VID_BAR); g.lineWidth = 2; g.strokeRect(n.x, n.y, n.w, h); g.beginPath(); g.moveTo(n.x, n.y + vh); g.lineTo(n.x + n.w, n.y + vh); g.stroke();
      g.save(); g.beginPath(); g.rect(n.x, n.y + vh, n.w - 8, VID_BAR); g.clip(); g.fillStyle = '#f2f5ee'; g.font = F(13); g.fillText('YOUTUBE  ' + (n.title || ''), n.x + 10, n.y + vh + 10); g.restore();
    }
    else if (n.k === 'poll') {
      g.fillStyle = '#020303'; g.fillRect(n.x, n.y, n.w, h); g.strokeStyle = '#f2f5ee'; g.lineWidth = 2; g.strokeRect(n.x, n.y, n.w, h);
      let y = n.y + 14; const total = n.total || 0, iw = n.w - 28;
      g.fillStyle = '#f2f5ee'; g.font = F(17, true); wrap(g, n.q, iw).forEach((ln) => { g.fillText(ln, n.x + 14, y); y += 21; }); y += 8;
      n.opts.forEach((o, i) => { const c = (n.counts && n.counts[i]) || 0, pct = total ? c / total : 0;
        g.font = F(14); const label = c + ' \u00b7 ' + Math.round(pct * 100) + '%', lw = g.measureText(label).width;
        wrap(g, o, iw - lw - 12).forEach((ln, j) => { g.fillText(ln, n.x + 14, y); if (!j) g.fillText(label, n.x + n.w - 14 - lw, y); y += 18; });
        g.strokeRect(n.x + 14, y + 1, iw, 12); g.fillRect(n.x + 14, y + 1, iw * pct, 12); y += 24; });
      g.font = F(12); g.globalAlpha = 0.7; g.fillText(total + ' vote' + (total === 1 ? '' : 's') + ' \u00b7 anonymous poll', n.x + 14, y + 2); g.globalAlpha = 1;
    } else if (n.k === 'goal') {
      g.fillStyle = '#020303'; g.fillRect(n.x, n.y, n.w, h); g.strokeStyle = n.pr >= 100 ? '#7ee8c7' : '#f2f5ee'; g.lineWidth = 2; g.strokeRect(n.x, n.y, n.w, h);
      g.save(); g.beginPath(); g.rect(n.x, n.y, n.w, h - 38); g.clip(); g.fillStyle = '#7ee8c7'; g.font = F(12, true); g.fillText('GOAL  ' + dueText(n.due), n.x + 12, n.y + 11);
      g.fillStyle = '#f2f5ee'; g.font = F(17); wrap(g, n.text || '...', n.w - 24).forEach((ln, i) => g.fillText(ln, n.x + 12, n.y + 34 + i * 20.7)); g.restore();
      g.strokeStyle = '#f2f5ee'; g.strokeRect(n.x + 12, n.y + h - 29, n.w - 84, 16); g.fillStyle = '#7ee8c7'; g.fillRect(n.x + 12, n.y + h - 29, (n.w - 84) * n.pr / 100, 16);
      g.fillStyle = '#f2f5ee'; g.font = F(15, true); g.fillText(n.pr >= 100 ? 'DONE' : n.pr + '%', n.x + n.w - 60, n.y + h - 30);
    } else if (n.k === 'stack') {
      const items = n.items.map((i) => notes.get(i)).filter(Boolean), c = items[clamp(sidx.get(n.id) || 0, 0, Math.max(0, items.length - 1))], by = n.y + STACK_BAR, bh = h - STACK_BAR;
      if (!n.open) { g.fillStyle = '#f2f5ee'; g.fillRect(n.x + 9, n.y + 9, n.w, h); g.fillStyle = '#10130f'; g.fillRect(n.x + 6, n.y + 6, n.w, h); }
      g.fillStyle = '#10130f'; g.fillRect(n.x, n.y, n.w, h);
      if (!n.open && c) {
        g.save(); g.beginPath(); g.rect(n.x, by, n.w, bh); g.clip();
        const cv = c.k === 'img' ? els.get(n.id).querySelector('.sbody canvas') : null;
        if (cv) { const k2 = Math.min(n.w / cv.width, bh / cv.height), dw = cv.width * k2, dh = cv.height * k2; g.imageSmoothingEnabled = false; g.drawImage(cv, n.x + (n.w - dw) / 2, by + (bh - dh) / 2, dw, dh); g.imageSmoothingEnabled = true; }
        else if (c.k !== 'img') { g.fillStyle = NOTE_COLORS[c.c] || NOTE_COLORS[0]; g.fillRect(n.x, by, n.w, bh); g.fillStyle = '#10130f'; g.font = F(17); wrap(g, c.text, n.w - 24).forEach((ln, i) => g.fillText(ln, n.x + 12, by + 12 + i * 20.7)); }
        g.restore();
      }
      g.strokeStyle = '#f2f5ee'; g.lineWidth = 2; g.strokeRect(n.x, n.y, n.w, h); if (!n.open) { g.beginPath(); g.moveTo(n.x, by); g.lineTo(n.x + n.w, by); g.stroke(); }
      g.save(); g.beginPath(); g.rect(n.x, n.y, n.w - 6, STACK_BAR); g.clip(); g.fillStyle = '#f2f5ee'; g.font = F(14, true);
      g.fillText(n.name + '  \u00b7  ' + (n.open ? items.length + ' laid out' : items.length + ' card' + (items.length === 1 ? '' : 's')), n.x + 10, n.y + 15); g.restore();
    } else {
      g.fillStyle = NOTE_COLORS[n.c] || NOTE_COLORS[0]; g.fillRect(n.x, n.y, n.w, h); g.strokeStyle = '#10130f'; g.lineWidth = 2; g.strokeRect(n.x, n.y, n.w, h);
      g.save(); g.beginPath(); g.rect(n.x, n.y, n.w, h); g.clip(); g.fillStyle = '#10130f'; g.font = F(n.hd ? 44 : 17, !!n.hd);
      wrap(g, n.text, n.w - (n.hd ? 32 : 24)).forEach((ln, i) => g.fillText(ln, n.x + (n.hd ? 16 : 12), n.y + (n.hd ? 14 : 12) + i * (n.hd ? 48.4 : 20.7))); g.restore();
    }
    g.font = F(12); g.fillStyle = '#f2f5ee'; g.globalAlpha = 0.75;
    const tags = ['by ' + n.by.name]; if ((n.votes || []).length) tags.push('\u25B2 ' + n.votes.length); if ((n.cm || []).length) tags.push(n.cm.length + ' comment' + (n.cm.length === 1 ? '' : 's'));
    g.fillText(tags.join('  \u00b7  '), n.x + 2, n.y + h + 9); g.globalAlpha = 1;
  });
  g.lineWidth = 4; strokes.forEach((s) => { g.strokeStyle = NOTE_COLORS[s.c] || NOTE_COLORS[7]; g.stroke(new Path2D(pathOf(s.pts))); });
  g.setTransform(1, 0, 0, 1, 0, 0); g.font = F(Math.round(14 * k), true); g.fillStyle = '#f2f5ee'; g.globalAlpha = 0.8; g.textBaseline = 'bottom';
  g.fillText((info ? info.folder.name + ' / ' + info.name : 'Board') + '  \u00b7  ' + new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }), 16 * k, cv.height - 12 * k);
  cv.toBlob((blob) => {
    if (!blob) return hint('Could not create the image', 3000);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (slug || 'board') + '.png';
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); hint('Board image downloaded', 3000);
  }, 'image/png');
}
window.__board = { exportImage, state: () => st, notes: () => [...notes.values()], shown: () => [...els.keys()] }; // handy for testing

/* ---------- tutorial ---------- */
// A click-through guide that waits for the person to actually do each thing. Notes made with + NOTE while it
// runs are practice notes: they exist only on this device, are never sent, and vanish when the tutorial ends.
const tut = { on: false, i: 0, timer: 0 };
const touchy = matchMedia('(pointer:coarse)').matches;
const myPractice = () => [...practice].map((id) => notes.get(id)).find((n) => n && !n.k && isMine(n));
const guideNote = () => [...practice].map((id) => notes.get(id)).find((n) => n && n.by.uid === 'guide');
function addGuideNote() {
  if (guideNote()) return;
  const m = myPractice(), c = toWorld(innerWidth / 2, innerHeight / 2), x = m ? m.x + (touchy ? 0 : 240) : c.x + 60, y = m ? m.y + (touchy ? 220 : 0) : c.y - 60;
  const n = { id: rid(12), x: Math.round(x), y: Math.round(y), w: 180, h: 180, c: 4, text: 'Hi! I am a practice note from the guide. Try things on me.', by: { uid: 'guide', name: 'Guide' }, votes: [], cm: [] };
  practice.add(n.id); notes.set(n.id, n); paint(n); ensureVisible(n);
}
const TUT = [
  { text: () => 'Welcome! This short tour shows the basics, and you learn by doing. Notes you add with + NOTE during the tour are practice notes: only you see them, and they disappear when the tour ends.', next: 'START' },
  { text: () => (touchy ? 'Move around: drag an empty part of the board with one finger.' : 'Move around: drag an empty part of the board.'), on: 'pan' },
  { text: () => (touchy ? 'Zoom: pinch with two fingers, or use the + and \u2212 buttons.' : 'Zoom: scroll the mouse wheel, pinch on a trackpad, or use the + and \u2212 buttons.'), on: 'zoom', hi: () => [$('zoom')] },
  { text: () => 'Add a note: press + NOTE, then ' + (touchy ? 'tap' : 'click') + ' the board where you want it. Type a few words, then ' + (touchy ? 'tap' : 'click') + ' outside the note to save.', on: 'text', ok: (id) => practice.has(id) && !!notes.get(id).text, hi: () => [$('add')] },
  { text: () => 'Color: with your note selected, pick a different color from the bar.', on: 'color', ok: (id) => practice.has(id), need: true, hi: () => [$('swatches')], enter: () => { const m = myPractice(); if (m) select(m.id); } },
  { text: () => 'Move it: drag your note to a new spot.', on: 'moved', ok: (id) => practice.has(id) && isMine(notes.get(id)), need: true, hi: () => [els.get((myPractice() || {}).id)] },
  { text: () => 'Edit: press EDIT on your note, change the words, then ' + (touchy ? 'tap' : 'click') + ' outside it.', on: 'text', ok: (id) => practice.has(id), need: true, hi: () => { const e = els.get((myPractice() || {}).id); return [e && e.querySelector('.ebtn')]; } },
  { text: () => 'Upvote: ' + (touchy ? 'tap the blue practice note, then tap its arrow. Double-tapping a note works too.' : 'hover over the blue practice note and click its arrow. Double-clicking a note works too.'), on: 'vote', ok: (id) => practice.has(id), enter: addGuideNote, hi: () => [els.get((guideNote() || {}).id)] },
  { text: () => 'Comment: ' + (touchy ? 'tap' : 'click') + ' the speech bubble on the blue practice note, type a comment and press SEND.', on: 'comment', ok: (id) => practice.has(id), enter: addGuideNote, hi: () => { const e = els.get((guideNote() || {}).id); return [e && e.querySelector('.cbtn')]; } },
  { text: () => 'Connect: ' + (touchy ? 'tap your note, then drag from one of the dots on its edge' : 'hover over your note and drag from one of the dots on its edge') + ' to the blue practice note.', on: 'link', ok: (a, b) => practice.has(a) || practice.has(b), need: true, enter: () => { addGuideNote(); if (thread) closeThread(); }, hi: () => [els.get((myPractice() || {}).id)] },
  { text: () => 'Delete: ' + (touchy ? 'tap your note and press the pink X' : 'hover over your note and click the pink X') + '. On the real board, only you and your instructor can delete your notes.', on: 'deleted', ok: (id) => practice.has(id), need: true, hi: () => { const e = els.get((myPractice() || {}).id); return [e, e && e.querySelector('.xbtn')]; }, enter: () => { const m = myPractice(); if (m) select(m.id); } },
  { text: () => 'That is the core of it. You can also add pictures (+ IMAGE, paste, or drop a file) and YouTube links (+ VIDEO). When your instructor starts a timer, a poll or a session outline, it appears at the top of the board. Have fun!', next: 'FINISH' },
];
function tutShow(done) {
  document.querySelectorAll('.tut-hi').forEach((e) => e.classList.remove('tut-hi'));
  const s = TUT[tut.i], last = tut.i === TUT.length - 1;
  $('tutStep').textContent = tut.i === 0 ? 'TUTORIAL' : last ? 'TUTORIAL \u00b7 DONE' : 'TUTORIAL \u00b7 STEP ' + tut.i + ' OF ' + (TUT.length - 2);
  $('tutText').textContent = done ? 'Nice! You did it.' : s.text(); $('tutText').classList.toggle('done', !!done);
  $('tutNext').textContent = s.next || 'NEXT'; $('tutNext').classList.toggle('hide', !s.next || !!done); $('tutSkip').classList.toggle('hide', !!s.next || !!done);
  if (!done && s.hi) s.hi().forEach((e) => { if (e) e.classList.add('tut-hi'); });
}
function tutGo(i) {
  clearTimeout(tut.timer);
  if (i >= TUT.length) return tutEnd();
  if (TUT[i].need && !myPractice()) i = 3; // those steps need a practice note of your own, so make one first
  tut.i = i; if (TUT[i].enter) TUT[i].enter(); tutShow(false);
}
function tutSaw(what, a, b) { // called from the real actions above
  if (!tut.on) return; const s = TUT[tut.i];
  if (s.on !== what || (s.ok && !s.ok(a, b))) return;
  tutShow(true); clearTimeout(tut.timer); tut.timer = setTimeout(() => tutGo(tut.i + 1), 1100);
}
function tutStart() {
  if (!canWrite()) return hint('The tutorial needs an unlocked board. Try again when your instructor unlocks it.', 5000);
  setPlacing(false); setDraw(false); setFraming(false); if (thread) closeThread(); pollsOpen = false; renderPolls();
  tut.on = true; store.set('xrb:tutSeen', 1); $('tut').classList.remove('hide'); $('tutBtn').classList.add('hide'); tutGo(0); $('tutNext').focus({ preventScroll: true });
}
function tutEnd() {
  clearTimeout(tut.timer); tut.on = false; $('tut').classList.add('hide'); $('tutBtn').classList.toggle('hide', !me);
  document.querySelectorAll('.tut-hi').forEach((e) => e.classList.remove('tut-hi'));
  if (editing && practice.has(editing)) endEdit();
  [...practice].forEach((id) => { if (notes.has(id)) drop(id); else if (links.has(id)) dropLink(id); }); practice.clear(); setPlacing(false);
}
$('tutBtn').addEventListener('click', tutStart);
$('tutExit').addEventListener('click', tutEnd);
$('tutNext').addEventListener('click', () => tutGo(tut.i + 1));
$('tutSkip').addEventListener('click', () => tutGo(tut.i + 1));

/* ---------- access ---------- */
const fresh = (k) => { const a = store.get(k); return a && a.e > Date.now() && typeof a.t === 'string' ? a.t : ''; };
async function ask(t) {
  const r = await fetch(API + '/api/board/' + slug, { headers: t ? { Authorization: 'Bearer ' + t } : {} });
  if (r.status === 404) return 'missing';
  if (!r.ok) throw new Error('lookup');
  info = await r.json();
  if (info.kind === 'kanban') { location.replace('kanban/?b=' + slug); return new Promise(() => {}); } // this board is a kanban board: it has its own page
  return info.authorized ? 'ok' : info.private ? 'private' : 'locked';
}
// Is this board there, and may we open it? Tries the instructor sign-in first, then this folder's saved access.
async function lookup() {
  try {
    const a = fresh('xrb:admin');
    let s = await ask(a); if (s === 'missing') return s;
    if (s === 'ok') { token = a; return s; }
    if (s === 'private') { token = ''; return s; }
    const f = fresh('xrb:tok:' + info.folder.id);
    if (f) { s = await ask(f); if (s === 'ok') { token = f; return s; } }
    token = ''; return s;
  } catch { return 'offline'; }
}
let msgGo = '';
function screen(title, text, reload, go) {
  $('msgTitle').textContent = title; $('msgText').textContent = text; $('msgBtn').style.display = reload || go ? '' : 'none';
  msgGo = go || ''; $('msgBtn').textContent = go ? 'SIGN IN' : 'RELOAD';
  $('msg').classList.remove('hide'); $('join').classList.add('hide');
}
$('msgBtn').addEventListener('click', () => { if (msgGo) location.href = msgGo; else location.reload(); });
// A private board opens only for the signed-in instructor. Signing in brings them straight back here.
function needSignIn() { dead = true; online = false; status(''); screen('PRIVATE BOARD', 'Only the instructor can open this board. Sign in and you will come straight back here.', false, 'admin/?next=' + slug); }
function showJoin(needPw, note) {
  $('msg').classList.add('hide'); $('join').classList.remove('hide');
  $('joinTitle').textContent = info.name; $('joinSub').textContent = info.folder.name + (info.archived ? ' \u00b7 archived, read-only' : '');
  $('room').textContent = '/ ' + info.name; document.title = info.name + ' | xrprof boards';
  $('pwRow').classList.toggle('show', needPw); $('pw').required = needPw; $('pw').value = '';
  $('joinErr').textContent = note || '';
  setTimeout(() => (me && needPw ? $('pw') : nameIn).focus(), 50);
}

/* ---------- connection ---------- */
function status(text) { const s = $('status'); s.textContent = text || ''; s.classList.toggle('hide', !text); }
function op(m) {
  if (practice.size) { // tutorial practice items stay on this device
    const ids = [m.id, m.note && m.note.id, m.l && m.l.a && m.l.a.n, m.l && m.l.b && m.l.b.n];
    if (ids.some((i) => i && practice.has(i))) { if (m.t === 'link') practice.add(m.l.id); return; }
  }
  if (online) ws.send(JSON.stringify(m)); else if (!m.live) { queue.push(m); if (queue.length > 300) queue.shift(); } }
async function connect(first, assign) {
  if (dead) return;
  if (!first) {
    const s = await lookup();
    if (s === 'missing') return removed();
    if (s === 'private') return needSignIn();
    if (s === 'locked') return showJoin(true, 'The class password changed. Enter the new one.');
    if (s === 'offline') return again();
  }
  let sock;
  try { sock = new WebSocket(WS_URL, ['xrb', token || 'none']); } catch { return again(); }
  ws = sock;
  sock.onopen = () => sock.send(JSON.stringify({ t: 'hello', uid: me.uid, name: me.name, shape: me.shape, color: me.color, fresh: !!assign }));
  sock.onmessage = (e) => { if (e.data === 'pong') return; let m; try { m = JSON.parse(e.data); } catch { return; } handle(m, first); };
  sock.onclose = (e) => { if (ws !== sock) return; online = false; clearInterval(pingTimer); if (e.code === 4004) removed(); else again(); };
  sock.onerror = () => {};
}
function again() {
  if (dead) return;
  status(retry ? 'Reconnecting... your work is kept' : 'Connecting...');
  setTimeout(() => connect(false, false), Math.min(5000, 400 * Math.pow(1.7, retry++)));
}
function removed() { dead = true; online = false; status(''); screen('BOARD REMOVED', 'Your instructor removed this board.'); }
function handle(m, first) {
  switch (m.t) {
    case 'init': {
      online = true; retry = 0; status('');
      me.shape = m.you.shape; me.color = m.you.color; me.name = m.you.name; me.admin = !!m.you.admin; priv = !!m.you.priv;
      store.set('xrb:me', { uid: me.uid, name: me.name, shape: me.shape, color: me.color, room: slug });
      setMyCursor();
      [...users.keys()].forEach(removeUser); m.users.forEach(addUser);
      const keepEditing = editing;
      [...notes.keys()].forEach((id) => { if (!m.notes.some((n) => n.id === id) && id !== keepEditing && !practice.has(id)) drop(id); });
      [...links.keys()].forEach((id) => { if (!practice.has(id)) dropLink(id); }); [...strokes.keys()].forEach(dropStroke);
      st = m.st; // so permissions are right while painting
      m.notes.forEach((n) => { if (n.id === keepEditing) n.text = notes.get(n.id) ? notes.get(n.id).text : n.text; notes.set(n.id, n); });
      m.notes.forEach((n) => paint(n)); // after all are known, so cards inside stacks stay tucked away
      (m.links || []).forEach((l) => { links.set(l.id, l); paintLink(l); });
      (m.strokes || []).forEach((s) => { strokes.set(s.id, s); paintStroke(s); });
      // Anything done while offline is replayed on top of what the board has now.
      const q = queue; queue = [];
      q.forEach((o) => {
        if (o.t === 'add' && !notes.has(o.note.id)) { notes.set(o.note.id, o.note); paint(o.note); }
        if (o.t === 'cmt' && notes.has(o.id)) { const n = notes.get(o.id); n.cm = n.cm || []; if (!n.cm.some((c) => c.id === o.c.id)) { n.cm.push(o.c); paint(n); } }
        if (o.t === 'link' && !links.has(o.l.id)) { links.set(o.l.id, o.l); paintLink(o.l); }
        if (o.t === 'stroke' && !strokes.has(o.s.id)) { strokes.set(o.s.id, o.s); paintStroke(o.s); }
        ws.send(JSON.stringify(o));
      });
      if (first && m.st.polls.some((p) => p.status === 'live')) pollsOpen = true;
      applyState(m.st); roster();
      if (first) { $('tutBtn').classList.remove('hide'); fitAll(); if (innerWidth < 700 && view.s < 0.5) zoomAt(innerWidth / 2, (innerHeight - 90) / 2, 0.5 / view.s); hint(st.archived ? 'This board is archived. You can look, but not change it.' : 'You are the ' + COLOR_NAMES[me.color] + ' ' + SHAPES[me.shape][0] + '.' + (store.get('xrb:tutSeen') ? ' To upvote, tap a note and then its arrow, or double-tap it.' : ' New here? Press TUTORIAL at the top for a two-minute tour.'), 8000); }
      clearInterval(pingTimer); pingTimer = setInterval(() => { if (online) ws.send('ping'); }, 25000);
      lastVisit = ''; visit();
      break;
    }
    case 'st': applyState(m.st); break;
    case 'join': addUser(m.user); break;
    case 'leave': removeUser(m.uid); break;
    case 'cur': { const u = users.get(m.uid); if (u) { u.x = m.x; u.y = m.y; placeCursor(u); } break; }
    case 'add': notes.set(m.note.id, m.note); paint(m.note); if (m.fresh && m.note.k === 'poll') { paint(m.note); hint('Poll results are now on the board', 5000); } break;
    case 'upd': {
      const n = notes.get(m.id); if (!n) break;
      const dragging = gesture && gesture.n === n && gesture.moved;
      for (const k in m.p) { if (dragging && (k === 'x' || k === 'y')) continue; if (k === 'text' && editing === n.id) continue; n[k] = m.p[k]; }
      paint(n); if (thread === n.id) renderThread(); break;
    }
    case 'del': drop(m.id); break;
    case 'put': { // stacks: the server sends the changed cards whole
      const list = m.notes || [];
      list.forEach((n) => { if (gesture && gesture.n && gesture.n.id === n.id) gesture = null; notes.set(n.id, n); });
      const S = m.fx ? notes.get(m.fx) : null; if (S && S.k === 'stack') sidx.set(S.id, Math.max(0, S.items.length - 1)); // the newest card shows on top
      list.forEach((n) => paint(n));
      list.forEach((n) => { if (n.k === 'stack') n.items.forEach((i) => { const c = notes.get(i); if (c) paint(c); }); });
      links.forEach(paintLink);
      if (S && els.get(S.id)) { const el = els.get(S.id); el.classList.remove('fuse'); void el.offsetWidth; el.classList.add('fuse'); setTimeout(() => el.classList.remove('fuse'), 700); }
      if (pendingStack && notes.has(pendingStack)) { const id = pendingStack; pendingStack = null; openStack(id); $('svName').focus(); $('svName').select(); }
      else if (sview && !$('stackView').classList.contains('hide')) renderStack();
      syncDock(); break;
    }
    case 'vote': { const n = notes.get(m.id); if (n) { n.votes = m.votes; paint(n); } break; }
    case 'cmt': { const n = notes.get(m.id); if (n) { n.cm = n.cm || []; if (!n.cm.some((c) => c.id === m.c.id)) n.cm.push(m.c); paint(n); if (thread === n.id) renderThread(); } break; }
    case 'cdel': { const n = notes.get(m.id); if (n) { n.cm = (n.cm || []).filter((c) => c.id !== m.cid); paint(n); if (thread === n.id) renderThread(); } break; }
    case 'fmove': shiftFrame(m.id, m.dx, m.dy, m.n, m.s); break;
    case 'fdel': (m.n || []).forEach(drop); (m.s || []).forEach(dropStroke); drop(m.id); break;
    case 'link': links.set(m.l.id, m.l); paintLink(m.l); break;
    case 'ldel': dropLink(m.id); break;
    case 'stroke': strokes.set(m.s.id, m.s); paintStroke(m.s); break;
    case 'sdel': dropStroke(m.id); break;
    case 'sclear': [...strokes.keys()].forEach(dropStroke); break;
    case 'bcast':
      if (me.admin) { hint('Sent to everyone: ' + m.text, 5000); break; }
      $('bFrom').textContent = 'FROM YOUR INSTRUCTOR'; $('bText').textContent = m.text; $('bcast').classList.remove('hide'); $('bOk').focus(); break;
    case 'reset': [...notes.keys()].forEach((id) => { if (!practice.has(id)) drop(id); }); [...links.keys()].forEach((id) => { if (!practice.has(id)) dropLink(id); }); [...strokes.keys()].forEach(dropStroke); hint('Your instructor cleared the board', 4000); break;
    case 'gone': removed(); break;
  }
}

/* ---------- pointer input: mouse, pen and touch ---------- */
const pts = new Map();
let gesture = null, pinch = null, lastTap = null, lastLive = 0, scrollTipShown = false;
function cancelTemp(g) { if (g && g.el) g.el.remove(); document.body.classList.remove('linking'); }
stage.addEventListener('pointerdown', (e) => {
  if (!me || e.target.closest('textarea, input')) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (editing) endEdit();
  try { stage.setPointerCapture(e.pointerId); } catch {}
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2) {
    if (gesture && gesture.moved && (gesture.type === 'drag' || gesture.type === 'resize')) finish(gesture);
    if (gesture && gesture.type === 'fdrag' && gesture.moved) endFrameDrag(gesture);
    if (gesture && gesture.type === 'fresize' && gesture.moved) op({ t: 'upd', id: gesture.n.id, p: { w: gesture.n.w, h: gesture.n.h } });
    cancelTemp(gesture); gesture = null; const [a, b] = [...pts.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    return;
  }
  if (pts.size > 2) return;
  const fEl = e.target.closest('.frame'), F = fEl && fEl.dataset.id ? notes.get(fEl.dataset.id) : null;
  const t = e.target, noteEl = t.closest('.note'), n = noteEl && notes.get(noteEl.dataset.id), w = toWorld(e.clientX, e.clientY), lk = t.closest('.lk');
  const base = { id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, n: n || null }, wasSel = !!n && sel === n.id;
  if (drawMode && canDraw()) {
    const el = svg('path', 'sk'); el.setAttribute('stroke', NOTE_COLORS[noteColor]); inkSvg.append(el);
    gesture = Object.assign(base, { type: 'draw', n: null, pts: [Math.round(w.x), Math.round(w.y)], el }); el.setAttribute('d', pathOf(gesture.pts));
  }
  else if (placing) { gesture = null; addNote(w.x, w.y); e.preventDefault(); }
  else if (framing) { const el = mk('div', 'frame temp'); world.append(el); gesture = Object.assign(base, { type: 'fnew', n: null, x0: w.x, y0: w.y, el }); }
  else if (F && t.closest('.flock')) gesture = Object.assign(base, { type: 'flock', n: F });
  else if (F && t.closest('.fdx')) gesture = Object.assign(base, { type: 'fx', n: F });
  else if (F && t.closest('.fhandle') && canEdit(F)) gesture = Object.assign(base, { type: 'fresize', n: F, w0: F.w, h0: F.h });
  else if (F && t.closest('.fname')) {
    if (!canEdit(F)) gesture = Object.assign(base, { type: 'pan', n: null, vx: view.x, vy: view.y });
    else { const was = sel === F.id; select(F.id); gesture = Object.assign(base, { type: 'fdrag', n: F, was, mem: membersOf(F), lx: w.x, ly: w.y, pdx: 0, pdy: 0 }); }
  }
  else if (lk && lk.getAttribute('data-id')) { gesture = null; selectLink(lk.getAttribute('data-id')); }
  else if (n && t.closest('.sprev')) gesture = Object.assign(base, { type: 'sprev' });
  else if (n && t.closest('.snext')) gesture = Object.assign(base, { type: 'snext' });
  else if (n && t.closest('.sview')) gesture = Object.assign(base, { type: 'sview' });
  else if (n && t.closest('.gbar') && canEdit(n)) { select(n.id); gesture = Object.assign(base, { type: 'gbar' }); }
  else if (n && t.closest('.cbtn')) gesture = Object.assign(base, { type: 'cbtn' });
  else if (n && t.closest('.ebtn')) gesture = Object.assign(base, { type: 'ebtn' });
  else if (n && t.closest('.vote')) { select(n.id); gesture = Object.assign(base, { type: 'vbtn' }); }
  else if (n && t.closest('.xbtn')) gesture = Object.assign(base, { type: 'xbtn' });
  else if (n && t.closest('.more')) { select(n.id); gesture = Object.assign(base, { type: 'more' }); }
  else if (n && t.closest('.vplay')) { select(n.id); gesture = Object.assign(base, { type: 'vplay' }); }
  else if (n && t.closest('.vstop')) gesture = Object.assign(base, { type: 'vstop' });
  else if (n && t.closest('.port') && canWrite()) {
    document.body.classList.add('linking');
    gesture = Object.assign(base, { type: 'link', from: { n: n.id, s: +t.closest('.port').dataset.s }, el: linkEl('temp') });
  }
  else if (n && t.closest('.handle') && canEdit(n)) gesture = Object.assign(base, { type: 'resize', w0: n.w, h0: n.h, cage: cageOf(n) });
  else if (n && wasSel && e.pointerType !== 'mouse' && noteEl.classList.contains('long')) // touch: a selected long note scrolls under the finger
    gesture = Object.assign(base, { type: 'scroll', top0: noteEl.querySelector('.txt').scrollTop });
  else if (n) { select(n.id); gesture = canMove(n) ? Object.assign(base, { type: 'drag', ox: w.x - n.x, oy: w.y - n.y, cage: cageOf(n) }) : Object.assign(base, { type: 'pan', vx: view.x, vy: view.y }); }
  else { select(null); selectLink(null); gesture = Object.assign(base, { type: 'pan', vx: view.x, vy: view.y }); }
});
stage.addEventListener('pointermove', (e) => {
  if (!me) return;
  if (e.pointerType === 'mouse') lastMouse = { x: e.clientX, y: e.clientY };
  if (e.pointerType === 'mouse' || pts.has(e.pointerId)) sendCursor(e.clientX, e.clientY);
  if (!pts.has(e.pointerId)) return;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pts.size >= 2) {
    const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    view.x += mx - pinch.mx; view.y += my - pinch.my; zoomAt(mx, my, d / pinch.d);
    pinch.d = d; pinch.mx = mx; pinch.my = my; return;
  }
  const g = gesture; if (!g || g.id !== e.pointerId) return;
  const dx = e.clientX - g.sx, dy = e.clientY - g.sy, w = toWorld(e.clientX, e.clientY);
  if (g.type === 'draw') {
    const p = g.pts, lx = p[p.length - 2], ly = p[p.length - 1];
    if (p.length < 800 && Math.hypot(w.x - lx, w.y - ly) >= 3 / view.s) { p.push(Math.round(w.x), Math.round(w.y)); g.el.setAttribute('d', pathOf(p)); }
    return;
  }
  if (!g.moved && Math.hypot(dx, dy) < (e.pointerType === 'mouse' ? 4 : 9)) return;
  g.moved = true;
  if (g.type === 'gbar') return barTo(g.n, e.clientX, true);
  if (['cbtn', 'ebtn', 'vbtn', 'xbtn', 'vplay', 'vstop', 'sprev', 'snext', 'sview'].includes(g.type)) return;
  if (g.type === 'more') { g.type = 'scroll'; g.top0 = els.get(g.n.id).querySelector('.txt').scrollTop; g.sy = e.clientY; return; } // a swipe that starts on the MORE marker scrolls too
  if (g.type === 'scroll') {
    const tx = els.get(g.n.id) && els.get(g.n.id).querySelector('.txt'); if (tx) { tx.scrollTop = g.top0 - (e.clientY - g.sy) / view.s; updateMore(g.n); }
    if (!scrollTipShown) { scrollTipShown = true; hint('Scrolling this note. To move it, tap outside it first, then drag.', 5000); }
    return;
  }
  if (g.type === 'pan') { view.x = g.vx + dx; view.y = g.vy + dy; return later(); }
  if (g.type === 'flock' || g.type === 'fx') return;
  if (g.type === 'fnew') { const x = Math.min(g.x0, w.x), y = Math.min(g.y0, w.y); g.el.style.transform = 'translate(' + x + 'px,' + y + 'px)'; g.el.style.width = Math.abs(w.x - g.x0) + 'px'; g.el.style.height = Math.abs(w.y - g.y0) + 'px'; return; }
  if (g.type === 'fdrag') {
    const mx = Math.round(w.x - g.lx), my = Math.round(w.y - g.ly); if (!mx && !my) return;
    shiftFrame(g.n.id, mx, my, g.mem.n, g.mem.s); g.lx += mx; g.ly += my; g.pdx += mx; g.pdy += my;
    const now = performance.now(); if (now - lastLive > 60) { lastLive = now; op({ t: 'fmove', id: g.n.id, dx: g.pdx, dy: g.pdy, n: g.mem.n, s: g.mem.s, live: 1 }); g.pdx = g.pdy = 0; }
    return;
  }
  if (g.type === 'fresize') {
    g.n.w = Math.round(clamp(g.w0 + dx / view.s, 120, 8000)); g.n.h = Math.round(clamp(g.h0 + dy / view.s, 120, 8000)); paintFrame(g.n);
    const now = performance.now(); if (now - lastLive > 60) { lastLive = now; op({ t: 'upd', id: g.n.id, p: { w: g.n.w, h: g.n.h }, live: 1 }); }
    return;
  }
  if (g.type === 'link') {
    const A = notes.get(g.from.n); if (!A) return;
    const d = curve(anchor(A, g.from.s), g.from.s, [w.x, w.y], null); g.el.firstChild.setAttribute('d', d); g.el.lastChild.setAttribute('d', d); return;
  }
  const n = g.n; if (!notes.has(n.id)) return;
  let p;
  const C = g.cage, maxW = C ? Math.max(MIN_IMG, C.x + C.w - n.x) : 1e9, maxH = C ? Math.max(MIN_IMG, C.y + C.h - n.y) : 1e9; // a locked art board keeps its cards inside
  if (g.type === 'drag') { n.x = Math.round(w.x - g.ox); n.y = Math.round(w.y - g.oy); keepIn(n, C); p = { x: n.x, y: n.y }; }
  else if (n.k === 'img') { n.w = Math.round(clamp(Math.min(g.w0 + dx / view.s, maxW, maxH * n.ar), MIN_IMG, MAX_IMG)); n.h = Math.round(n.w / n.ar); p = { w: n.w }; }
  else if (n.k === 'yt') { n.w = Math.round(clamp(Math.min(g.w0 + dx / view.s, maxW, (maxH - VID_BAR) * 16 / 9), MIN_VID, MAX_IMG)); n.h = Math.round(n.w * 9 / 16) + VID_BAR; p = { w: n.w }; }
  else { const L = limits(n); n.w = Math.round(clamp(Math.min(g.w0 + dx / view.s, maxW), L[0], L[1])); n.h = Math.round(clamp(Math.min(g.h0 + dy / view.s, maxH), L[2], L[3])); p = { w: n.w, h: n.h }; }
  later(n);
  const now = performance.now(); if (now - lastLive > 60) { lastLive = now; op({ t: 'upd', id: n.id, p, live: 1 }); }
});
function finish(g) {
  const n = g.n; if (!n || !notes.has(n.id)) return;
  op({ t: 'upd', id: n.id, p: g.type === 'drag' ? { x: n.x, y: n.y } : n.k === 'img' || n.k === 'yt' ? { w: n.w } : { w: n.w, h: n.h } });
}
function finishLink(g, e) {
  const hit = document.elementFromPoint(e.clientX, e.clientY), tEl = hit && hit.closest ? hit.closest('.note') : null;
  cancelTemp(g);
  const B = tEl && notes.get(tEl.dataset.id); if (!B || B.id === g.from.n || !canWrite()) return;
  const port = hit.closest('.port'), w = toWorld(e.clientX, e.clientY);
  let s = port ? +port.dataset.s : 0;
  if (!port) { let best = 1e18; for (let i = 0; i < 4; i++) { const a = anchor(B, i), d = (a[0] - w.x) * (a[0] - w.x) + (a[1] - w.y) * (a[1] - w.y); if (d < best) { best = d; s = i; } } }
  if ([...links.values()].some((l) => (l.a.n === g.from.n && l.b.n === B.id) || (l.a.n === B.id && l.b.n === g.from.n))) return hint('Those two are already connected', 2500);
  const l = { id: rid(12), a: g.from, b: { n: B.id, s }, by: { uid: me.uid, name: me.name } };
  links.set(l.id, l); paintLink(l); op({ t: 'link', l }); tutSaw('link', l.a.n, l.b.n);
}
function up(e) {
  if (!pts.has(e.pointerId)) return;
  pts.delete(e.pointerId);
  if (pinch) { if (pts.size < 2) pinch = null; if (!pts.size) gesture = null; return; }
  const g = gesture; if (!g || g.id !== e.pointerId) return;
  gesture = null;
  if (g.type === 'draw') {
    g.el.remove();
    if (e.type === 'pointercancel' || !canDraw()) return;
    const s = { id: rid(12), pts: g.pts, c: noteColor, by: { uid: me.uid, name: me.name } };
    strokes.set(s.id, s); paintStroke(s); op({ t: 'stroke', s }); return;
  }
  if (g.type === 'link') { if (e.type === 'pointercancel') cancelTemp(g); else finishLink(g, e); lastTap = null; return; }
  if (g.type === 'fnew') {
    g.el.remove(); lastTap = null; if (e.type === 'pointercancel' || !canFrame()) return;
    const w = toWorld(e.clientX, e.clientY), x = Math.round(Math.min(g.x0, w.x)), y = Math.round(Math.min(g.y0, w.y)), fw = Math.round(Math.abs(w.x - g.x0)), fh = Math.round(Math.abs(w.y - g.y0));
    if (fw < 120 || fh < 120) return hint('Drag out a bigger rectangle to make an art board', 3500);
    const n = { id: rid(12), k: 'frame', x, y, w: Math.min(fw, 8000), h: Math.min(fh, 8000), name: 'Art board', lock: 0, by: { uid: me.uid, name: me.name }, votes: [], cm: [] };
    notes.set(n.id, n); paintFrame(n); op({ t: 'add', note: n }); setFraming(false); select(n.id); renameFrame(n.id); return;
  }
  if (g.type === 'fdrag') { lastTap = null; if (g.moved) endFrameDrag(g); else if (g.was && e.type !== 'pointercancel') renameFrame(g.n.id); return; }
  if (g.type === 'fresize') { lastTap = null; if (g.moved) op({ t: 'upd', id: g.n.id, p: { w: g.n.w, h: g.n.h } }); return; }
  if (g.type === 'flock') { lastTap = null; if (!g.moved && e.type !== 'pointercancel') toggleFrameLock(g.n.id); return; }
  if (g.type === 'fx') { lastTap = null; if (!g.moved && e.type !== 'pointercancel') askFrameDelete(g.n.id); return; }
  if (g.type === 'gbar') { lastTap = null; if (e.type !== 'pointercancel') barTo(g.n, e.clientX, false); return; }
  if (g.moved) { if (g.type === 'drag' || g.type === 'resize') { finish(g); if (g.type === 'resize') paint(g.n); else { tutSaw('moved', g.n.id); if (e.type !== 'pointercancel') tryStack(g.n); } } else if (g.type === 'pan') tutSaw('pan'); lastTap = null; return; }
  if (e.type === 'pointercancel') return;
  if (g.type === 'cbtn') { lastTap = null; openThread(g.n.id); }
  else if (g.type === 'ebtn') { lastTap = null; select(g.n.id); editCard(g.n.id); }
  else if (g.type === 'sprev' || g.type === 'snext') { lastTap = null; stackStep(g.n.id, g.type === 'sprev' ? -1 : 1); }
  else if (g.type === 'sview') { lastTap = null; if (g.n.open) layOut(g.n.id, false); else openStack(g.n.id); }
  else if (g.type === 'vbtn') { lastTap = null; vote(g.n.id); }
  else if (g.type === 'xbtn') { lastTap = null; select(g.n.id); remove(); }
  else if (g.type === 'more') { lastTap = null; scrollNote(g.n, 'page'); }
  else if (g.type === 'vplay') { lastTap = null; playVideo(g.n.id); }
  else if (g.type === 'vstop') { lastTap = null; stopVideo(g.n.id); }
  else if (g.n && (g.type === 'drag' || g.type === 'pan' || g.type === 'scroll')) {
    const now = performance.now();
    if (lastTap && lastTap.id === g.n.id && now - lastTap.t < 380) { lastTap = null; if (g.n.k === 'stack') { if (!g.n.open) openStack(g.n.id); } else vote(g.n.id); }
    else lastTap = { id: g.n.id, t: now };
  } else lastTap = null;
}
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
// A press on the board must not move keyboard focus onto a card's buttons (on phones that would close a note
// the moment it opens for editing). It does put away a text box that is open elsewhere, such as the comment box.
stage.addEventListener('mousedown', (e) => { if (!e.target.closest('textarea, input')) e.preventDefault(); });
stage.addEventListener('pointerdown', (e) => { const a = document.activeElement; if (a && a !== document.body && a.matches('input, textarea') && !e.target.closest('textarea, input') && !stage.contains(a)) a.blur(); if (a && a.matches && a.matches('.fname input') && e.target !== a) a.blur(); }, true);
stage.addEventListener('dblclick', (e) => e.preventDefault());
stage.addEventListener('wheel', (e) => {
  if (e.target.closest('textarea')) return;
  e.preventDefault();
  const longSel = !e.ctrlKey && !e.metaKey && e.target.closest('.note.sel.long');
  if (longSel) return scrollNote(notes.get(longSel.dataset.id), e.deltaY);
  const wheelMouse = !e.ctrlKey && e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY);
  if (e.ctrlKey || e.metaKey || wheelMouse) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  else { view.x -= e.deltaX; view.y -= e.deltaY; later(); tutSaw('pan'); }
  if (me) sendCursor(e.clientX, e.clientY);
}, { passive: false });
['gesturestart', 'gesturechange'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault()));
world.addEventListener('focusin', (e) => { const el = e.target.closest('.note'); if (el && e.target === el && me && !gesture) { select(el.dataset.id); ensureVisible(notes.get(el.dataset.id)); } });
world.addEventListener('keydown', (e) => {
  if (!me || e.target.closest('textarea')) return;
  const el = e.target.closest('.note'), n = el && notes.get(el.dataset.id); if (!n) return;
  const go = e.key === 'Enter' || e.key === ' ', step = e.shiftKey ? 50 : 10, arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (go && e.target.closest('.cbtn')) openThread(n.id);
  else if (go && e.target.closest('.ebtn')) { select(n.id); editCard(n.id); }
  else if (go && e.target.closest('.sprev')) stackStep(n.id, -1);
  else if (go && e.target.closest('.snext')) stackStep(n.id, 1);
  else if (go && e.target.closest('.sview')) { if (n.open) layOut(n.id, false); else openStack(n.id); }
  else if (e.target.closest('.gbar') && arrow && arrow[0] && canEdit(n)) setProgress(n, n.pr + arrow[0] * 10);
  else if (go && e.target.closest('.vote')) vote(n.id);
  else if (go && e.target.closest('.xbtn')) { select(n.id); remove(); }
  else if (go && e.target.closest('.more')) scrollNote(n, 'page');
  else if (go && e.target.closest('.vplay')) playVideo(n.id);
  else if (e.target !== el) return;
  else if (go) { select(n.id); if (n.k === 'stack') { if (!n.open) openStack(n.id); } else if (n.k === 'goal' && canEdit(n)) editGoal(n.id); else if (!n.k && canEdit(n)) startEdit(n.id); else if (n.k === 'yt') playVideo(n.id); else openThread(n.id); }
  else if (e.key === 'PageDown' || e.key === 'PageUp') scrollNote(n, (e.key === 'PageDown' ? 1 : -1) * 120);
  else if (e.key === 'u' || e.key === 'U') vote(n.id);
  else if (e.key === 'c' || e.key === 'C') openThread(n.id);
  else if (arrow && canMove(n)) { const C = cageOf(n); n.x += arrow[0] * step; n.y += arrow[1] * step; keepIn(n, C); paint(n); ensureVisible(n); op({ t: 'upd', id: n.id, p: { x: n.x, y: n.y } }); }
  else return;
  e.preventDefault(); e.stopPropagation();
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && tut.on && !editing && !e.target.closest('input, textarea') && ['fdel', 'bcast', 'vidAsk', 'tools', 'goalAsk', 'stackView'].every((id) => $(id).classList.contains('hide')) && !placing && !sel && !thread) { tutEnd(); return; }
  if (e.key === 'Escape') { const open = ['fdel', 'bcast', 'vidAsk', 'tools', 'goalAsk', 'stackView'].find((id) => !$(id).classList.contains('hide')); if (open) { $(open).classList.add('hide'); e.preventDefault(); return; } }
  if (editing || !me || e.target.closest('input, textarea')) return;
  const n = notes.get(sel);
  if (e.key === 'Delete' || e.key === 'Backspace') { if (!$('del').disabled) { e.preventDefault(); remove(); } }
  else if (e.key === 'Enter' && n && !n.k && canEdit(n)) { e.preventDefault(); startEdit(n.id); }
  else if (e.key === 'Escape') { setPlacing(false); setDraw(false); setFraming(false); if (thread) closeThread(); else { select(null); selectLink(null); } }
  else if ((e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey) setPlacing(!placing);
});
addEventListener('resize', () => { applyView(); keyboardMoved(); });

/* ---------- images: paste, drop, pick ---------- */
const isImage = (f) => f && /^image\//.test(f.type);
const dropSpot = () => { const p = lastMouse || { x: innerWidth / 2, y: innerHeight / 2 - 40 }; const w = toWorld(p.x, p.y); return { x: w.x + (Math.random() - 0.5) * 30, y: w.y + (Math.random() - 0.5) * 30 }; };
document.addEventListener('paste', (e) => {
  if (!me) return;
  const f = [...((e.clipboardData && e.clipboardData.files) || [])].find(isImage), p = dropSpot();
  if (f) { e.preventDefault(); return addImage(f, p.x, p.y); }
  if (e.target.closest && e.target.closest('input, textarea')) return; // a link pasted into a text box is just text
  const v = parseVideo(e.clipboardData && e.clipboardData.getData('text'));
  if (v) { e.preventDefault(); addVideo(v, p.x, p.y); }
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault(); if (!me) return;
  const f = [...((e.dataTransfer && e.dataTransfer.files) || [])].find(isImage);
  const w = toWorld(e.clientX, e.clientY), v = f ? null : parseVideo(e.dataTransfer && (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')));
  if (v) return addVideo(v, w.x, w.y);
  if (!f) return hint('Drop an image file from your computer, or a YouTube link', 3500);
  addImage(f, w.x, w.y);
});
$('imgBtn').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => { const f = $('file').files[0]; $('file').value = ''; if (f) { const w = toWorld(innerWidth / 2, innerHeight / 2 - 40); addImage(f, w.x + (Math.random() - 0.5) * 60, w.y + (Math.random() - 0.5) * 60); } });

/* ---------- dock ---------- */
function remove() {
  const n = notes.get(sel), l = links.get(selLink);
  if (n && n.k === 'frame') return askFrameDelete(n.id);
  if (n && n.k === 'stack' && canEdit(n)) {
    const c = n.items.length;
    if (c && !confirm('Unstack "' + n.name + '"? Its ' + c + ' card' + (c === 1 ? ' goes' : 's go') + ' back on the board. Nothing is deleted.')) return;
    const id = n.id; drop(id); op({ t: 'del', id }); return;
  }
  if (n && canEdit(n)) {
    // One stray tap should not lose real work: anything with content asks first.
    const what = n.k === 'img' ? 'image' : n.k === 'yt' ? 'video' : n.k === 'poll' ? 'poll panel' : n.k === 'goal' ? 'goal' : 'note', extra = (n.cm || []).length || (n.votes || []).length;
    if (!practice.has(n.id) && (n.k || n.text || extra) && !confirm('Delete this ' + what + (extra ? ' and its comments and upvotes' : '') + '? This cannot be undone.')) return;
    const id = n.id; drop(id); op({ t: 'del', id }); tutSaw('deleted', id);
  }
  else if (l && canWrite() && (me.admin || l.by.uid === me.uid)) { const id = l.id; dropLink(id); op({ t: 'ldel', id }); }
}
NOTE_COLORS.forEach((c, i) => {
  const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', SWATCH_NAMES[i]); b.title = SWATCH_NAMES[i];
  b.addEventListener('click', () => setColor(i, true)); $('swatches').append(b);
});
$('add').addEventListener('click', () => setPlacing(!placing));
$('drawBtn').addEventListener('click', () => setDraw(!drawMode));
$('undoBtn').addEventListener('click', undoStroke);
$('del').addEventListener('click', remove);
$('zin').addEventListener('click', () => zoomAt(innerWidth / 2, innerHeight / 2, 1.25));
$('zout').addEventListener('click', () => zoomAt(innerWidth / 2, innerHeight / 2, 0.8));
$('zfit').addEventListener('click', fitAll);
$('whoBtn').addEventListener('click', () => { const o = $('roster').classList.toggle('open'); $('whoBtn').setAttribute('aria-expanded', o); });

/* ---------- join ---------- */
const nameIn = $('name'), saved = store.get('xrb:me');
const trimName = (v) => Array.from(v.replace(/\s+/g, ' ')).slice(0, MAX_NAME).join('');
function nameChanged() {
  const v = trimName(nameIn.value); if (v !== nameIn.value) nameIn.value = v;
  $('count').textContent = Array.from(v).length + ' / ' + MAX_NAME; $('go').disabled = !v.trim();
}
nameIn.addEventListener('input', nameChanged);
if (saved && typeof saved.name === 'string') nameIn.value = trimName(saved.name);
nameChanged();
noteColor = clamp(store.get('xrb:color') | 0, 0, NOTE_COLORS.length - 1);
let joining = false;
$('joinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = trimName(nameIn.value).trim(); if (!name || joining) return;
  if ($('pwRow').classList.contains('show')) {
    joining = true; $('go').disabled = true; $('joinErr').textContent = '';
    try {
      const r = await fetch(API + '/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, password: $('pw').value }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 404) return removed();
      if (!r.ok) { $('joinErr').textContent = j.error || 'Could not join. Try again.'; $('pw').select(); return; }
      token = j.token; store.set('xrb:tok:' + info.folder.id, { t: j.token, e: j.exp });
    } catch { $('joinErr').textContent = "Can't reach the board. Check your connection."; return; }
    finally { joining = false; $('go').disabled = false; }
  }
  const rejoin = !!me;
  if (!me) {
    const returning = saved && /^[a-z0-9]{6,40}$/.test(saved.uid || '') && saved.room === slug;
    me = { uid: returning ? saved.uid : rid(16), name, admin: false,
      shape: returning ? saved.shape | 0 : Math.floor(Math.random() * SHAPES.length),
      color: returning ? saved.color | 0 : Math.floor(Math.random() * CUR_COLORS.length), returning };
  }
  me.name = name;
  nameIn.blur(); $('pw').blur(); $('pw').value = ''; $('join').classList.add('hide'); window.scrollTo(0, 0);
  roster(); syncDock(); status('Connecting...'); retry = 0; connect(true, !rejoin && !me.returning);
});
view.x = innerWidth / 2; view.y = innerHeight / 2; applyView(); syncDock();
(async () => {
  if (!slug) return screen('NO BOARD', 'Open the link your instructor shared.');
  const s = await lookup();
  if (s === 'missing') return screen('BOARD NOT FOUND', 'Check the link with your instructor.');
  if (s === 'offline') return screen("CAN'T CONNECT", 'Check your connection, then reload.', true);
  if (s === 'private') return needSignIn();
  showJoin(s === 'locked');
})();
})();
