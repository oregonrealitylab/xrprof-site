// xrprof boards: real-time backend.
//   Directory  one object holding class folders, their boards and folder passwords,
//              plus instructor sign-in. Reached through /api/...
//   Board      one object per board; relays changes between everyone on it and
//              saves the sticky notes. Reached through /room/<board>.
// The pages live at xrprof.org/boards/ and xrprof.org/boards/admin/.
import { DurableObject } from "cloudflare:workers";

const ALLOWED_ORIGINS = new Set(["https://xrprof.org", "https://www.xrprof.org"]);
const SHAPES = 10, CURSOR_COLORS = 10, NOTE_COLORS = 8;
const MAX_PEOPLE = 60, MAX_NOTES = 600, MAX_TEXT = 200, MAX_NAME = 8, MAX_MSG = 4096;
const MIN_SIZE = 90, MAX_SIZE = 520, WORLD = 20000;
const MAX_COMMENTS = 50;
const MAX_FOLDERS = 100, MAX_BOARDS = 500;
const STUDENT_DAYS = 180, ADMIN_HOURS = 12, PBKDF2_ROUNDS = 50000;

function originAllowed(origin) {
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const h = new URL(origin).hostname;
    return h === "localhost" || h === "127.0.0.1";
  } catch { return false; }
}
const cors = (origin) => ({
  "Access-Control-Allow-Origin": origin, "Vary": "Origin",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Max-Age": "86400",
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    const dir = env.DIRECTORY.get(env.DIRECTORY.idFromName("directory"));

    if (url.pathname.startsWith("/api/")) {
      if (!originAllowed(origin)) return new Response("Forbidden", { status: 403 });
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
      const res = await dir.fetch(request);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(cors(origin))) out.headers.set(k, v);
      out.headers.set("Cache-Control", "no-store");
      return out;
    }

    const m = url.pathname.match(/^\/room\/([a-z0-9-]{1,48})$/);
    if (!m) return new Response("xrprof boards backend", { status: 404 });
    if (request.headers.get("Upgrade") !== "websocket")
      return new Response("Expected a WebSocket", { status: 426 });
    if (!originAllowed(origin)) return new Response("Forbidden", { status: 403 });
    // The access token travels as a WebSocket subprotocol, not in the address.
    const protos = (request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((s) => s.trim());
    const role = await dir.authorize(m[1], protos[0] === "xrb" ? protos[1] || "" : "");
    if (!role) return new Response("Unauthorized", { status: 401 });
    const headers = new Headers(request.headers);
    headers.set("X-Role", role);
    return env.BOARD.get(env.BOARD.idFromName(m[1])).fetch(new Request(request, { headers }));
  },
};

const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
const int = (v, n, d) => (Number.isInteger(v) && v >= 0 && v < n ? v : d);
const clean = (s, max) =>
  Array.from(String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")).slice(0, max).join("");
const oneLine = (s, max) => clean(String(s ?? "").replace(/\s+/g, " "), max).trim();
const cleanName = (s) => oneLine(s, MAX_NAME) || "anon";
const okId = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(s);
const rand = (n) => Math.floor(Math.random() * n);
const randId = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const enc = (s) => new TextEncoder().encode(s);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status, error) => json({ error }, status);

async function hashPassword(password, saltB64) {
  const key = await crypto.subtle.importKey("raw", enc(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unb64u(saltB64), iterations: PBKDF2_ROUNDS }, key, 256);
  return b64u(bits);
}
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc(s)))));
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

/* ------------------------------------------------------------------ */
/* Directory: folders, boards, passwords, instructor sign-in           */
/* ------------------------------------------------------------------ */
export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT, hash TEXT, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS boards(slug TEXT PRIMARY KEY, folder_id TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL);`);
    this.tries = new Map(); // failed password attempts, per address
  }

  folder(id) { return this.sql.exec("SELECT * FROM folders WHERE id = ?", id).toArray()[0] || null; }
  board(slug) { return this.sql.exec("SELECT * FROM boards WHERE slug = ?", slug).toArray()[0] || null; }
  room(slug) { return this.env.BOARD.get(this.env.BOARD.idFromName(slug)); }

  async signKey() {
    if (!this._key) {
      let raw = this.sql.exec("SELECT v FROM meta WHERE k = 'sign'").toArray()[0]?.v;
      if (!raw) {
        raw = b64u(crypto.getRandomValues(new Uint8Array(32)));
        this.sql.exec("INSERT INTO meta(k, v) VALUES('sign', ?)", raw);
      }
      this._key = await crypto.subtle.importKey("raw", unb64u(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    }
    return this._key;
  }
  async sign(payload) {
    const body = b64u(enc(JSON.stringify(payload)));
    return body + "." + b64u(await crypto.subtle.sign("HMAC", await this.signKey(), enc(body)));
  }
  async verify(token) {
    try {
      const [body, sig] = String(token || "").split(".");
      if (!body || !sig || body.length > 400) return null;
      if (!(await crypto.subtle.verify("HMAC", await this.signKey(), unb64u(sig), enc(body)))) return null;
      const p = JSON.parse(new TextDecoder().decode(unb64u(body)));
      return p && p.e > Date.now() ? p : null;
    } catch { return null; }
  }

  // Who may open this board: "admin", "student", or null.
  async authorize(slug, token) {
    const b = this.board(slug);
    if (!b) return null;
    const p = await this.verify(token);
    if (p && p.k === "a") return "admin";
    const f = this.folder(b.folder_id);
    if (!f) return null;
    if (!f.hash) return "student";
    return p && p.k === "f" && p.f === f.id && p.v === f.salt.slice(0, 8) ? "student" : null;
  }

  tooMany(ip, kind, max) {
    const key = kind + ":" + ip, now = Date.now();
    const list = (this.tries.get(key) || []).filter((t) => now - t < 5 * 60000);
    this.tries.set(key, list);
    if (this.tries.size > 5000) this.tries.clear();
    return { blocked: list.length >= max, miss: () => list.push(now) };
  }

  async fetch(request) {
    try { return await this.route(request); }
    catch (e) { return fail(500, "Something went wrong on the server."); }
  }

  async route(request) {
    const url = new URL(request.url), path = url.pathname, method = request.method;
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const bearer = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const body = method === "POST" || method === "PATCH" ? await request.json().catch(() => ({})) : {};
    let m;

    /* ---- students ---- */
    if (method === "GET" && (m = path.match(/^\/api\/board\/([a-z0-9-]{1,48})$/))) {
      const b = this.board(m[1]);
      if (!b) return fail(404, "No such board.");
      const f = this.folder(b.folder_id);
      const role = await this.authorize(b.slug, bearer);
      return json({ slug: b.slug, name: b.name, folder: { id: f.id, name: f.name }, locked: !!f.hash, authorized: !!role, role });
    }
    if (method === "POST" && path === "/api/join") {
      const b = this.board(String(body.slug || ""));
      if (!b) return fail(404, "No such board.");
      const f = this.folder(b.folder_id);
      const exp = Date.now() + STUDENT_DAYS * 86400000;
      if (f.hash) {
        const gate = this.tooMany(ip, "join", 30);
        if (gate.blocked) return fail(429, "Too many tries. Wait a few minutes.");
        const given = String(body.password || "").slice(0, 64);
        if (!given || (await hashPassword(given, f.salt)) !== f.hash) { gate.miss(); return fail(403, "That password didn't match."); }
      }
      return json({ token: await this.sign({ k: "f", f: f.id, v: f.salt ? f.salt.slice(0, 8) : "", e: exp }), exp });
    }

    /* ---- instructor ---- */
    if (!path.startsWith("/api/admin/")) return fail(404, "Not found.");
    if (method === "POST" && path === "/api/admin/login") {
      if (!this.env.ADMIN_PASSWORD) return fail(503, "not-configured");
      const gate = this.tooMany(ip, "admin", 8);
      if (gate.blocked) return fail(429, "Too many tries. Wait a few minutes.");
      if (!(await sameSecret(String(body.password || ""), this.env.ADMIN_PASSWORD))) { gate.miss(); return fail(403, "That password didn't match."); }
      const exp = Date.now() + ADMIN_HOURS * 3600000;
      return json({ token: await this.sign({ k: "a", e: exp }), exp });
    }
    const who = await this.verify(bearer);
    if (!who || who.k !== "a") return fail(401, "Please sign in.");

    if (method === "GET" && path === "/api/admin/tree") {
      const boards = this.sql.exec("SELECT * FROM boards ORDER BY created").toArray();
      const stats = await Promise.all(boards.map((b) => this.room(b.slug).stats().catch(() => ({ notes: 0, people: 0 }))));
      const folders = this.sql.exec("SELECT id, name, hash, created FROM folders ORDER BY created").toArray().map((f) => ({
        id: f.id, name: f.name, locked: !!f.hash,
        boards: boards.map((b, i) => ({ slug: b.slug, name: b.name, folder: b.folder_id, ...stats[i] })).filter((b) => b.folder === f.id),
      }));
      return json({ folders });
    }

    if (method === "POST" && path === "/api/admin/folders") {
      const name = oneLine(body.name, 40);
      if (!name) return fail(400, "Give the folder a name.");
      if (this.sql.exec("SELECT COUNT(*) AS n FROM folders").one().n >= MAX_FOLDERS) return fail(400, "Folder limit reached.");
      const id = randId(8), pw = String(body.password || "").slice(0, 64);
      const salt = pw ? b64u(crypto.getRandomValues(new Uint8Array(16))) : null;
      this.sql.exec("INSERT INTO folders(id, name, salt, hash, created) VALUES(?, ?, ?, ?, ?)", id, name, salt, pw ? await hashPassword(pw, salt) : null, Date.now());
      return json({ id });
    }
    if ((m = path.match(/^\/api\/admin\/folders\/([a-z0-9]{8})$/))) {
      const f = this.folder(m[1]);
      if (!f) return fail(404, "No such folder.");
      if (method === "PATCH") {
        if ("name" in body) {
          const name = oneLine(body.name, 40);
          if (!name) return fail(400, "Give the folder a name.");
          this.sql.exec("UPDATE folders SET name = ? WHERE id = ?", name, f.id);
        }
        if ("password" in body) { // changing it signs every student in this folder out
          const pw = String(body.password || "").slice(0, 64);
          const salt = pw ? b64u(crypto.getRandomValues(new Uint8Array(16))) : null;
          this.sql.exec("UPDATE folders SET salt = ?, hash = ? WHERE id = ?", salt, pw ? await hashPassword(pw, salt) : null, f.id);
        }
        return json({ ok: true });
      }
      if (method === "DELETE") {
        const boards = this.sql.exec("SELECT slug FROM boards WHERE folder_id = ?", f.id).toArray();
        await Promise.all(boards.map((b) => this.room(b.slug).wipe().catch(() => {})));
        this.sql.exec("DELETE FROM boards WHERE folder_id = ?", f.id);
        this.sql.exec("DELETE FROM folders WHERE id = ?", f.id);
        return json({ ok: true });
      }
    }

    if (method === "POST" && path === "/api/admin/boards") {
      const f = this.folder(String(body.folder || ""));
      if (!f) return fail(404, "No such folder.");
      const name = oneLine(body.name, 60);
      if (!name) return fail(400, "Give the board a name.");
      if (this.sql.exec("SELECT COUNT(*) AS n FROM boards").one().n >= MAX_BOARDS) return fail(400, "Board limit reached.");
      const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "board";
      let slug;
      do { slug = base + "-" + randId(5); } while (this.board(slug));
      this.sql.exec("INSERT INTO boards(slug, folder_id, name, created) VALUES(?, ?, ?, ?)", slug, f.id, name, Date.now());
      return json({ slug });
    }
    if ((m = path.match(/^\/api\/admin\/boards\/([a-z0-9-]{1,48})(\/clear)?$/))) {
      const b = this.board(m[1]);
      if (!b) return fail(404, "No such board.");
      if (m[2] && method === "POST") { await this.room(b.slug).clearNotes(); return json({ ok: true }); }
      if (!m[2] && method === "PATCH") {
        const name = oneLine(body.name, 60);
        if (!name) return fail(400, "Give the board a name.");
        this.sql.exec("UPDATE boards SET name = ? WHERE slug = ?", name, b.slug);
        return json({ ok: true });
      }
      if (!m[2] && method === "DELETE") {
        await this.room(b.slug).wipe().catch(() => {});
        this.sql.exec("DELETE FROM boards WHERE slug = ?", b.slug);
        return json({ ok: true });
      }
    }
    return fail(404, "Not found.");
  }
}

/* ------------------------------------------------------------------ */
/* Board: one live room                                                */
/* ------------------------------------------------------------------ */
export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.load();
    // Keep-alive pings are answered without waking the board.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  load() {
    this.sql.exec("CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    this.notes = new Map();
    for (const row of this.sql.exec("SELECT id, data FROM notes")) {
      try { this.notes.set(row.id, JSON.parse(row.data)); } catch {}
    }
  }

  async fetch(request) {
    if (this.ctx.getWebSockets().length >= MAX_PEOPLE)
      return new Response("Board is full", { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ role: request.headers.get("X-Role") === "admin" ? "admin" : "student" });
    const headers = request.headers.get("Sec-WebSocket-Protocol") ? { "Sec-WebSocket-Protocol": "xrb" } : {};
    return new Response(null, { status: 101, webSocket: pair[0], headers });
  }

  /* Called by the Directory for the instructor page */
  stats() { return { notes: this.notes.size, people: this.people().size }; }
  clearNotes() {
    this.sql.exec("DELETE FROM notes");
    this.notes.clear();
    this.broadcast({ t: "reset" });
  }
  async wipe() {
    this.broadcast({ t: "gone" });
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4004, "board removed"); } catch {} }
    await this.ctx.storage.deleteAll();
    this.load();
  }

  att(ws) { try { return ws.deserializeAttachment() || {}; } catch { return {}; } }
  who(ws) { return this.att(ws).u || null; }

  people(except) {
    const seen = new Map();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const u = this.who(ws);
      if (u) seen.set(u.uid, u);
    }
    return seen;
  }

  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch {} }

  broadcast(msg, except) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || !this.who(ws)) continue;
      try { ws.send(text); } catch {}
    }
  }

  save(n) {
    this.sql.exec("INSERT OR REPLACE INTO notes(id, data) VALUES(?, ?)", n.id, JSON.stringify(n));
  }

  webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MSG) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    const att = this.att(ws), me = att.u || null, admin = att.role === "admin";

    if (m.t === "hello") {
      if (!okId(m.uid)) return ws.close(1008, "bad id");
      const others = this.people(ws);
      let shape = int(m.shape, SHAPES, rand(SHAPES));
      let color = int(m.color, CURSOR_COLORS, rand(CURSOR_COLORS));
      if (m.fresh) {
        // New arrival: hand out a shape and color nobody else is using, if any are left.
        const list = [...others.values()].filter((u) => u.uid !== m.uid);
        const freeS = [...Array(SHAPES).keys()].filter((i) => !list.some((u) => u.shape === i));
        const freeC = [...Array(CURSOR_COLORS).keys()].filter((i) => !list.some((u) => u.color === i));
        if (freeS.length) shape = freeS[rand(freeS.length)];
        if (freeC.length) color = freeC[rand(freeC.length)];
        for (let i = 0; i < 20 && list.some((u) => u.shape === shape && u.color === color); i++) {
          shape = rand(SHAPES); color = rand(CURSOR_COLORS);
        }
      }
      const user = { uid: m.uid, name: cleanName(m.name), shape, color };
      ws.serializeAttachment({ role: att.role, u: user });
      others.delete(user.uid);
      this.send(ws, { t: "init", you: { ...user, admin }, users: [...others.values()], notes: [...this.notes.values()] });
      this.broadcast({ t: "join", user }, ws);
      return;
    }
    if (!me) return;

    switch (m.t) {
      case "cur":
        this.broadcast({ t: "cur", uid: me.uid, x: Math.round(clamp(m.x, -WORLD, WORLD, 0)), y: Math.round(clamp(m.y, -WORLD, WORLD, 0)) }, ws);
        return;

      case "add": {
        const s = m.note || {};
        if (!okId(s.id) || this.notes.has(s.id) || this.notes.size >= MAX_NOTES) return;
        const n = {
          id: s.id,
          x: Math.round(clamp(s.x, -WORLD, WORLD, 0)), y: Math.round(clamp(s.y, -WORLD, WORLD, 0)),
          w: Math.round(clamp(s.w, MIN_SIZE, MAX_SIZE, 180)), h: Math.round(clamp(s.h, MIN_SIZE, MAX_SIZE, 180)),
          c: int(s.c, NOTE_COLORS, 0), text: clean(s.text, MAX_TEXT),
          by: { uid: me.uid, name: me.name }, votes: [], cm: [],
        };
        this.notes.set(n.id, n); this.save(n);
        this.broadcast({ t: "add", note: n }, ws);
        return;
      }

      case "upd": {
        const n = this.notes.get(m.id), p = m.p;
        if (!n || !p || typeof p !== "object") return;
        const mine = admin || n.by.uid === me.uid, out = {};
        // Anyone can move a note; only its author (or the instructor) can resize, recolor or rewrite it.
        if ("x" in p) out.x = n.x = Math.round(clamp(p.x, -WORLD, WORLD, n.x));
        if ("y" in p) out.y = n.y = Math.round(clamp(p.y, -WORLD, WORLD, n.y));
        if (mine) {
          if ("w" in p) out.w = n.w = Math.round(clamp(p.w, MIN_SIZE, MAX_SIZE, n.w));
          if ("h" in p) out.h = n.h = Math.round(clamp(p.h, MIN_SIZE, MAX_SIZE, n.h));
          if ("c" in p) out.c = n.c = int(p.c, NOTE_COLORS, n.c);
          if ("text" in p) out.text = n.text = clean(p.text, MAX_TEXT);
        }
        if (!Object.keys(out).length) return;
        if (!m.live) this.save(n); // mid-drag updates are relayed but not written to storage
        this.broadcast({ t: "upd", id: n.id, p: out }, ws);
        return;
      }

      case "del": {
        const n = this.notes.get(m.id);
        if (!n || !(admin || n.by.uid === me.uid)) return;
        this.notes.delete(n.id);
        this.sql.exec("DELETE FROM notes WHERE id = ?", n.id);
        this.broadcast({ t: "del", id: n.id }, ws);
        return;
      }

      case "cmt": {
        const n = this.notes.get(m.id), c = m.c || {};
        const text = clean(c.text, MAX_TEXT).trim();
        if (!n || !okId(c.id) || !text) return;
        n.cm = n.cm || [];
        if (n.cm.length >= MAX_COMMENTS || n.cm.some((x) => x.id === c.id)) return;
        const made = { id: c.id, text, by: { uid: me.uid, name: me.name }, t: Date.now() };
        n.cm.push(made); this.save(n);
        this.broadcast({ t: "cmt", id: n.id, c: made }, ws);
        return;
      }

      case "cdel": {
        const n = this.notes.get(m.id);
        const i = n && n.cm ? n.cm.findIndex((x) => x.id === m.cid) : -1;
        if (i < 0 || !(admin || n.cm[i].by.uid === me.uid)) return;
        n.cm.splice(i, 1); this.save(n);
        this.broadcast({ t: "cdel", id: n.id, cid: m.cid }, ws);
        return;
      }

      case "vote": {
        const n = this.notes.get(m.id);
        if (!n) return;
        const i = n.votes.indexOf(me.uid);
        if (i >= 0) n.votes.splice(i, 1); else n.votes.push(me.uid);
        this.save(n);
        this.broadcast({ t: "vote", id: n.id, votes: n.votes }); // everyone, sender included
        return;
      }
    }
  }

  gone(ws) {
    const me = this.who(ws);
    if (me && !this.people(ws).has(me.uid)) this.broadcast({ t: "leave", uid: me.uid }, ws);
  }
  webSocketClose(ws, code) { this.gone(ws); try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {} }
  webSocketError(ws) { this.gone(ws); }
}
