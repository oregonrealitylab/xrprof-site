// xrprof client eval: backend for xrprof.org/client-eval/.
//   Store  one object holding every project: its reviewer password, its checklist of tasks,
//          the uploaded 3D models, and all comment threads. Reached through /api/...
// Two kinds of people use it:
//   developer  signs in with ADMIN_PASSWORD; creates projects, uploads models, resolves comments.
//   reviewer   signs in with a project's password and a name they choose; reviews and comments.
import { DurableObject } from "cloudflare:workers";

const ALLOWED_ORIGINS = new Set(["https://xrprof.org", "https://www.xrprof.org"]);
const MAX_PROJECTS = 40, MAX_TASKS = 20, MAX_CLIPS = 12, MAX_FILES = 12, MAX_THREADS = 600, MAX_REPLIES = 100;
const MAX_FILE = 40 * 1024 * 1024, CHUNK = 1024 * 1024;
const MAX_NAME = 40, MAX_TITLE = 80, MAX_BODY = 4000, MAX_GUIDE = 3000, MAX_INTRO = 1500;
const REVIEWER_DAYS = 60, ADMIN_HOURS = 12, PBKDF2_ROUNDS = 20000;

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
  "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
  "Access-Control-Expose-Headers": "Content-Length",
  "Access-Control-Max-Age": "86400",
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get("Origin") || "";
    if (!url.pathname.startsWith("/api/")) return new Response("xrprof client eval backend", { status: 404 });
    if (!originAllowed(origin)) return new Response("Forbidden", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    const res = await env.STORE.get(env.STORE.idFromName("store")).fetch(request);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors(origin))) out.headers.set(k, v);
    if (!out.headers.has("Cache-Control")) out.headers.set("Cache-Control", "no-store");
    return out;
  },
};

const clean = (s, max) =>
  Array.from(String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")).slice(0, max).join("");
const oneLine = (s, max) => clean(String(s ?? "").replace(/\s+/g, " "), max).trim();
const nameKey = (s) => oneLine(s, MAX_NAME).toLowerCase();
const okId = (s) => typeof s === "string" && /^[a-z0-9-]{1,48}$/.test(s);
const randId = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const enc = (s) => new TextEncoder().encode(s);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status, error) => json({ error }, status);
const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
const slugify = (s) => oneLine(s, 60).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);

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

// A checklist task as the developer saved it, made safe to store.
function cleanTasks(input, fileIds) {
  if (!Array.isArray(input)) return null;
  const seen = new Set(), out = [];
  for (const t of input.slice(0, MAX_TASKS)) {
    if (!t || typeof t !== "object") continue;
    let id = okId(t.id) ? t.id : randId(8);
    while (seen.has(id)) id = randId(8);
    seen.add(id);
    const kind = t.kind === "animation" ? "animation" : "model";
    const clips = [];
    if (kind === "animation" && Array.isArray(t.clips))
      for (const c of t.clips.slice(0, MAX_CLIPS)) {
        const name = clean(c && c.name, 120);
        if (name) clips.push({ name, label: oneLine(c.label, 60) || name });
      }
    out.push({
      id, kind, title: oneLine(t.title, MAX_TITLE) || (kind === "animation" ? "Review animation" : "Review 3D model"),
      file: fileIds.has(t.file) ? t.file : "", clips, guide: clean(t.guide, MAX_GUIDE).trim(),
    });
  }
  return out;
}

// Where on the model a comment sits: a triangle of one mesh plus weights, so the orb can follow
// the skin as it animates, and the spot's position at the moment it was placed as a fallback.
function cleanAnchor(a) {
  if (!a || typeof a !== "object") return null;
  const tri = Array.isArray(a.tri) && a.tri.length === 3 && a.tri.every((n) => Number.isInteger(n) && n >= 0 && n < 5e6) ? a.tri : null;
  const w = Array.isArray(a.w) && a.w.length === 3 ? a.w.map((n) => num(n, -0.5, 1.5, 0)) : null;
  const at = Array.isArray(a.at) && a.at.length === 3 && a.at.every((n) => Number.isFinite(+n)) ? a.at.map((n) => +(+n).toFixed(5)) : null;
  if (!at) return null;
  const rel = Array.isArray(a.rel) && a.rel.length === 3 && a.rel.every((n) => Number.isFinite(+n)) ? a.rel.map((n) => +num(n, -1, 2, 0).toFixed(3)) : null;
  const n = Number.isInteger(a.n) && a.n > 0 && a.n < 5e6 ? a.n : null; // vertex count of the mesh the pin was put on
  return { mesh: clean(a.mesh, 120), tri, w: w && w.map((x) => +x.toFixed(5)), at, rel, n };
}

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS projects(slug TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL,
        pv INTEGER NOT NULL DEFAULT 1, intro TEXT NOT NULL DEFAULT '', tasks TEXT NOT NULL DEFAULT '[]', created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chunks(file TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(file, seq));
      CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY, slug TEXT NOT NULL, task TEXT NOT NULL, kind TEXT NOT NULL,
        anchor TEXT, clip TEXT NOT NULL DEFAULT '', time REAL NOT NULL DEFAULT 0, file TEXT NOT NULL DEFAULT '',
        author TEXT NOT NULL, created INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS threads_by_task ON threads(slug, task);
      CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, thread TEXT NOT NULL, slug TEXT NOT NULL, task TEXT NOT NULL,
        author TEXT NOT NULL, who TEXT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS comments_by_thread ON comments(thread);
      CREATE INDEX IF NOT EXISTS comments_by_task ON comments(slug, task);
      CREATE TABLE IF NOT EXISTS opens(slug TEXT NOT NULL, task TEXT NOT NULL, who TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY(slug, task, who));
      CREATE TABLE IF NOT EXISTS people(slug TEXT NOT NULL, who TEXT NOT NULL, name TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY(slug, who));
    `);
    this.misses = []; // times of recent wrong passwords
  }

  project(slug) { return this.sql.exec("SELECT * FROM projects WHERE slug = ?", slug).toArray()[0] || null; }
  tasksOf(p) { try { return JSON.parse(p.tasks) || []; } catch { return []; } }
  filesOf(slug) { return this.sql.exec("SELECT id, name, size, created FROM files WHERE slug = ? ORDER BY created", slug).toArray(); }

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
      if (!body || !sig || body.length > 600) return null;
      if (!(await crypto.subtle.verify("HMAC", await this.signKey(), unb64u(sig), enc(body)))) return null;
      const p = JSON.parse(new TextDecoder().decode(unb64u(body)));
      return p && p.e > Date.now() ? p : null;
    } catch { return null; }
  }
  // Who is asking: { role: "admin" | "reviewer", name, who, slug? } or null.
  async caller(request) {
    const h = request.headers.get("Authorization") || "";
    const p = await this.verify(h.startsWith("Bearer ") ? h.slice(7) : "");
    if (!p) return null;
    if (p.r === "admin") return { role: "admin", name: p.n, who: nameKey(p.n) };
    if (p.r === "rev") {
      const proj = this.project(p.s);
      if (!proj || proj.pv !== p.v) return null; // project gone, or its password was changed
      return { role: "reviewer", name: p.n, who: nameKey(p.n), slug: p.s };
    }
    return null;
  }
  tooManyMisses() {
    const now = Date.now();
    this.misses = this.misses.filter((t) => now - t < 60000);
    return this.misses.length >= 12;
  }

  // What a signed-in person sees of a project: the checklist and where they stand on it.
  view(p, me) {
    const tasks = this.tasksOf(p);
    const mine = new Map(this.sql.exec("SELECT task, COUNT(*) AS n FROM comments WHERE slug = ? AND who = ? GROUP BY task", p.slug, me.who).toArray().map((r) => [r.task, r.n]));
    const opened = new Set(this.sql.exec("SELECT task FROM opens WHERE slug = ? AND who = ?", p.slug, me.who).toArray().map((r) => r.task));
    const totals = new Map(this.sql.exec("SELECT task, COUNT(*) AS n, SUM(CASE WHEN resolved = 0 AND kind = 'spot' THEN 1 ELSE 0 END) AS open FROM threads WHERE slug = ? GROUP BY task", p.slug).toArray().map((r) => [r.task, r]));
    return {
      slug: p.slug, name: p.name, intro: p.intro, role: me.role, me: me.name,
      tasks: tasks.map((t) => ({
        ...t, opened: opened.has(t.id), mine: mine.get(t.id) || 0, done: opened.has(t.id) && (mine.get(t.id) || 0) > 0,
        threads: totals.get(t.id)?.n || 0, open: totals.get(t.id)?.open || 0,
      })),
    };
  }
  threadsOf(slug, task) {
    const threads = this.sql.exec("SELECT * FROM threads WHERE slug = ? AND task = ? ORDER BY created", slug, task).toArray();
    const by = new Map(threads.map((t) => [t.id, []]));
    for (const c of this.sql.exec("SELECT id, thread, author, who, role, body, created FROM comments WHERE slug = ? AND task = ? ORDER BY created", slug, task))
      by.get(c.thread)?.push({ id: c.id, author: c.author, who: c.who, role: c.role, body: c.body, at: c.created });
    return threads.map((t) => ({
      id: t.id, kind: t.kind, anchor: t.anchor ? JSON.parse(t.anchor) : null, clip: t.clip, time: t.time, file: t.file,
      author: t.author, at: t.created, resolved: !!t.resolved, comments: by.get(t.id),
    }));
  }
  dropFile(id) {
    this.sql.exec("DELETE FROM chunks WHERE file = ?", id);
    this.sql.exec("DELETE FROM files WHERE id = ?", id);
  }
  // Remove uploaded models that no task points at any more.
  sweepFiles(slug, tasks) {
    const used = new Set(tasks.map((t) => t.file).filter(Boolean));
    for (const f of this.filesOf(slug)) if (!used.has(f.id)) this.dropFile(f.id);
  }

  async fetch(request) {
    const url = new URL(request.url), path = url.pathname, method = request.method;
    const body = async () => { try { return (await request.json()) || {}; } catch { return {}; } };
    let m;

    /* ---------- signing in ---------- */
    if (method === "POST" && path === "/api/admin/login") {
      if (!this.env.ADMIN_PASSWORD) return fail(503, "not-configured");
      if (this.tooManyMisses()) return fail(429, "Too many tries. Wait a minute and try again.");
      const b = await body();
      if (!(await sameSecret(String(b.password || ""), this.env.ADMIN_PASSWORD))) { this.misses.push(Date.now()); return fail(403, "That password didn't match."); }
      const name = oneLine(b.name, MAX_NAME) || "Developer";
      return json({ token: await this.sign({ r: "admin", n: name, e: Date.now() + ADMIN_HOURS * 3600e3 }), name, role: "admin" });
    }
    if (method === "POST" && path === "/api/join") {
      if (this.tooManyMisses()) return fail(429, "Too many tries. Wait a minute and try again.");
      const b = await body(), name = oneLine(b.name, MAX_NAME), password = String(b.password || "");
      if (!name) return fail(400, "Please enter your name.");
      if (!password) return fail(400, "Please enter the project password.");
      // With a project link the password is checked against that project; without one, against each project in turn.
      const pool = okId(b.slug) ? [this.project(b.slug)].filter(Boolean) : this.sql.exec("SELECT * FROM projects ORDER BY created DESC").toArray();
      for (const p of pool) {
        if ((await hashPassword(password, p.salt)) !== p.hash) continue;
        const who = nameKey(name);
        this.sql.exec("INSERT INTO people(slug, who, name, seen) VALUES(?, ?, ?, ?) ON CONFLICT(slug, who) DO UPDATE SET name = excluded.name, seen = excluded.seen", p.slug, who, name, Date.now());
        return json({ token: await this.sign({ r: "rev", n: name, s: p.slug, v: p.pv, e: Date.now() + REVIEWER_DAYS * 86400e3 }), name, role: "reviewer", slug: p.slug });
      }
      this.misses.push(Date.now());
      return fail(403, "That password didn't match a project.");
    }

    const me = await this.caller(request);
    if (!me) return fail(401, "Please sign in again.");
    const admin = me.role === "admin";

    /* ---------- developer: projects ---------- */
    if (path === "/api/admin/projects" && method === "GET") {
      if (!admin) return fail(403, "Developer only.");
      const rows = this.sql.exec("SELECT * FROM projects ORDER BY created DESC").toArray();
      return json({ projects: rows.map((p) => ({
        slug: p.slug, name: p.name, created: p.created, tasks: this.tasksOf(p).length,
        reviewers: this.sql.exec("SELECT COUNT(*) AS n FROM people WHERE slug = ?", p.slug).one().n,
        comments: this.sql.exec("SELECT COUNT(*) AS n FROM comments WHERE slug = ?", p.slug).one().n,
        open: this.sql.exec("SELECT COUNT(*) AS n FROM threads WHERE slug = ? AND resolved = 0 AND kind = 'spot'", p.slug).one().n,
      })) });
    }
    if (path === "/api/admin/projects" && method === "POST") {
      if (!admin) return fail(403, "Developer only.");
      if (this.sql.exec("SELECT COUNT(*) AS n FROM projects").one().n >= MAX_PROJECTS) return fail(400, "Project limit reached.");
      const b = await body(), name = oneLine(b.name, MAX_TITLE), password = String(b.password || "");
      if (!name) return fail(400, "Give the project a name.");
      if (password.length < 6) return fail(400, "Use a reviewer password of at least 6 characters.");
      let slug = slugify(name) || randId(8);
      while (this.project(slug)) slug = (slug.slice(0, 42) + "-" + randId(4));
      const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
      this.sql.exec("INSERT INTO projects(slug, name, salt, hash, intro, tasks, created) VALUES(?, ?, ?, ?, ?, ?, ?)",
        slug, name, salt, await hashPassword(password, salt), clean(b.intro, MAX_INTRO).trim(), JSON.stringify(cleanTasks(b.tasks || [], new Set()) || []), Date.now());
      return json({ slug });
    }
    if ((m = path.match(/^\/api\/admin\/projects\/([a-z0-9-]{1,48})$/))) {
      if (!admin) return fail(403, "Developer only.");
      const p = this.project(m[1]);
      if (!p) return fail(404, "No such project.");
      if (method === "GET") {
        const tasks = this.tasksOf(p);
        const people = this.sql.exec("SELECT who, name, seen FROM people WHERE slug = ? ORDER BY seen DESC", p.slug).toArray();
        const opened = this.sql.exec("SELECT task, who FROM opens WHERE slug = ?", p.slug).toArray();
        const counts = this.sql.exec("SELECT task, who, COUNT(*) AS n FROM comments WHERE slug = ? GROUP BY task, who", p.slug).toArray();
        return json({ ...this.view(p, me), files: this.filesOf(p.slug), people: people.map((r) => ({
          name: r.name, seen: r.seen,
          tasks: Object.fromEntries(tasks.map((t) => [t.id, {
            opened: opened.some((o) => o.task === t.id && o.who === r.who),
            comments: counts.find((c) => c.task === t.id && c.who === r.who)?.n || 0,
          }])),
        })) });
      }
      if (method === "PATCH") {
        const b = await body();
        if (b.name !== undefined) { const name = oneLine(b.name, MAX_TITLE); if (!name) return fail(400, "Give the project a name."); this.sql.exec("UPDATE projects SET name = ? WHERE slug = ?", name, p.slug); }
        if (b.intro !== undefined) this.sql.exec("UPDATE projects SET intro = ? WHERE slug = ?", clean(b.intro, MAX_INTRO).trim(), p.slug);
        if (b.password !== undefined) {
          const password = String(b.password);
          if (password.length < 6) return fail(400, "Use a reviewer password of at least 6 characters.");
          const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
          this.sql.exec("UPDATE projects SET salt = ?, hash = ?, pv = pv + 1 WHERE slug = ?", salt, await hashPassword(password, salt), p.slug);
        }
        if (b.tasks !== undefined) {
          const tasks = cleanTasks(b.tasks, new Set(this.filesOf(p.slug).map((f) => f.id)));
          if (!tasks) return fail(400, "Bad task list.");
          this.sql.exec("UPDATE projects SET tasks = ? WHERE slug = ?", JSON.stringify(tasks), p.slug);
          this.sweepFiles(p.slug, tasks);
        }
        return json({ ok: true });
      }
      if (method === "DELETE") {
        for (const f of this.filesOf(p.slug)) this.dropFile(f.id);
        for (const t of ["comments", "threads", "opens", "people", "projects"]) this.sql.exec(`DELETE FROM ${t} WHERE slug = ?`, p.slug);
        return json({ ok: true });
      }
    }
    // Everything said about a project, for the developer to download and analyse.
    if ((m = path.match(/^\/api\/admin\/projects\/([a-z0-9-]{1,48})\/export$/)) && method === "GET") {
      if (!admin) return fail(403, "Developer only.");
      const p = this.project(m[1]);
      if (!p) return fail(404, "No such project.");
      const tasks = this.tasksOf(p);
      return json({
        name: p.name, slug: p.slug, intro: p.intro, exported: Date.now(),
        people: this.sql.exec("SELECT name, seen FROM people WHERE slug = ? ORDER BY name", p.slug).toArray(),
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, kind: t.kind, clips: t.clips, file: t.file, threads: this.threadsOf(p.slug, t.id) })),
      });
    }
    // Upload a model for a project. The file arrives as the request body and is kept in 1 MB pieces.
    if ((m = path.match(/^\/api\/admin\/projects\/([a-z0-9-]{1,48})\/files$/)) && method === "POST") {
      if (!admin) return fail(403, "Developer only.");
      const p = this.project(m[1]);
      if (!p) return fail(404, "No such project.");
      if (this.filesOf(p.slug).length >= MAX_FILES) return fail(400, "Too many model files in this project. Save the task list to clear unused ones.");
      const name = oneLine(url.searchParams.get("name"), 120) || "model.glb";
      if (!/\.(glb)$/i.test(name)) return fail(400, "Upload a .glb file.");
      const buf = new Uint8Array(await request.arrayBuffer());
      if (!buf.length) return fail(400, "The file was empty.");
      if (buf.length > MAX_FILE) return fail(413, "That file is larger than 40 MB.");
      if (!(buf[0] === 0x67 && buf[1] === 0x6c && buf[2] === 0x54 && buf[3] === 0x46)) return fail(400, "That doesn't look like a .glb file.");
      const id = randId(16);
      this.sql.exec("INSERT INTO files(id, slug, name, size, created) VALUES(?, ?, ?, ?, ?)", id, p.slug, name, buf.length, Date.now());
      for (let off = 0, seq = 0; off < buf.length; off += CHUNK, seq++)
        this.sql.exec("INSERT INTO chunks(file, seq, data) VALUES(?, ?, ?)", id, seq, buf.slice(off, off + CHUNK).buffer);
      return json({ id, name, size: buf.length });
    }

    /* ---------- everyone signed in: one project ---------- */
    if (!(m = path.match(/^\/api\/p\/([a-z0-9-]{1,48})(\/.*)?$/))) return fail(404, "Not found.");
    const p = this.project(m[1]), rest = m[2] || "";
    if (!p || (!admin && me.slug !== p.slug)) return fail(403, "You don't have access to that project.");
    const tasks = this.tasksOf(p), task = (id) => tasks.find((t) => t.id === id);

    if (rest === "" && method === "GET") return json(this.view(p, me));

    if ((m = rest.match(/^\/file\/([a-z0-9]{16})$/)) && method === "GET") {
      const f = this.sql.exec("SELECT * FROM files WHERE id = ? AND slug = ?", m[1], p.slug).toArray()[0];
      if (!f) return fail(404, "That model is no longer here.");
      const parts = this.sql.exec("SELECT data FROM chunks WHERE file = ? ORDER BY seq", f.id).toArray().map((r) => new Uint8Array(r.data));
      const out = new Uint8Array(f.size);
      let off = 0;
      for (const part of parts) { out.set(part, off); off += part.length; }
      return new Response(out, { headers: { "Content-Type": "model/gltf-binary", "Content-Length": String(f.size), "Cache-Control": "private, max-age=86400", "ETag": '"' + f.id + '"' } });
    }

    if (rest === "/open" && method === "POST") {
      const b = await body();
      if (!task(b.task)) return fail(404, "No such task.");
      this.sql.exec("INSERT INTO opens(slug, task, who, name, at) VALUES(?, ?, ?, ?, ?) ON CONFLICT(slug, task, who) DO UPDATE SET at = excluded.at", p.slug, b.task, me.who, me.name, Date.now());
      if (!admin) this.sql.exec("INSERT INTO people(slug, who, name, seen) VALUES(?, ?, ?, ?) ON CONFLICT(slug, who) DO UPDATE SET seen = excluded.seen", p.slug, me.who, me.name, Date.now());
      return json({ ok: true });
    }

    if (rest === "/threads" && method === "GET") {
      const id = url.searchParams.get("task");
      if (!task(id)) return fail(404, "No such task.");
      return json({ threads: this.threadsOf(p.slug, id) });
    }
    const addComment = (thread, taskId, text) => {
      const id = randId(14);
      this.sql.exec("INSERT INTO comments(id, thread, slug, task, author, who, role, body, created) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id, thread, p.slug, taskId, me.name, me.who, admin ? "developer" : "reviewer", text, Date.now());
      return id;
    };
    // Start a thread: a spot on the model, a general note on the task, or "reviewed, no issues".
    if (rest === "/threads" && method === "POST") {
      const b = await body(), t = task(b.task);
      if (!t) return fail(404, "No such task.");
      const kind = b.kind === "note" ? "note" : b.kind === "ok" ? "ok" : "spot";
      const text = kind === "ok" ? "Reviewed: no issues found." : clean(b.body, MAX_BODY).trim();
      if (!text) return fail(400, "Write a comment first.");
      const anchor = kind === "spot" ? cleanAnchor(b.anchor) : null;
      if (kind === "spot" && !anchor) return fail(400, "That spot could not be placed. Try again.");
      if (this.sql.exec("SELECT COUNT(*) AS n FROM threads WHERE slug = ? AND task = ?", p.slug, t.id).one().n >= MAX_THREADS) return fail(400, "This task has reached its comment limit.");
      const id = randId(14);
      this.sql.exec("INSERT INTO threads(id, slug, task, kind, anchor, clip, time, file, author, created) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        id, p.slug, t.id, kind, anchor ? JSON.stringify(anchor) : null, clean(b.clip, 120), b.time === null || b.time === undefined ? -1 : num(b.time, 0, 36000, 0), t.file || "", me.name, Date.now()); // time -1: about the whole animation
      addComment(id, t.id, text);
      return json({ id });
    }
    if ((m = rest.match(/^\/threads\/([a-z0-9]{14})(\/comments)?$/))) {
      const th = this.sql.exec("SELECT * FROM threads WHERE id = ? AND slug = ?", m[1], p.slug).toArray()[0];
      if (!th) return fail(404, "That comment was removed.");
      if (m[2] && method === "POST") {
        const text = clean((await body()).body, MAX_BODY).trim();
        if (!text) return fail(400, "Write a reply first.");
        if (this.sql.exec("SELECT COUNT(*) AS n FROM comments WHERE thread = ?", th.id).one().n >= MAX_REPLIES) return fail(400, "This thread is full.");
        return json({ id: addComment(th.id, th.task, text) });
      }
      if (!m[2] && method === "PATCH") {
        if (!admin) return fail(403, "Only the developer can resolve a comment.");
        this.sql.exec("UPDATE threads SET resolved = ? WHERE id = ?", (await body()).resolved ? 1 : 0, th.id);
        return json({ ok: true });
      }
      if (!m[2] && method === "DELETE") {
        if (!admin) return fail(403, "Only the developer can delete a thread.");
        this.sql.exec("DELETE FROM comments WHERE thread = ?", th.id);
        this.sql.exec("DELETE FROM threads WHERE id = ?", th.id);
        return json({ ok: true });
      }
    }
    // Remove one comment: your own, or any if you are the developer. An emptied thread goes with it.
    if ((m = rest.match(/^\/comments\/([a-z0-9]{14})$/)) && method === "DELETE") {
      const c = this.sql.exec("SELECT * FROM comments WHERE id = ? AND slug = ?", m[1], p.slug).toArray()[0];
      if (!c) return json({ ok: true });
      if (!admin && c.who !== me.who) return fail(403, "You can only delete your own comments.");
      this.sql.exec("DELETE FROM comments WHERE id = ?", c.id);
      if (!this.sql.exec("SELECT COUNT(*) AS n FROM comments WHERE thread = ?", c.thread).one().n) this.sql.exec("DELETE FROM threads WHERE id = ?", c.thread);
      return json({ ok: true });
    }
    return fail(404, "Not found.");
  }
}
