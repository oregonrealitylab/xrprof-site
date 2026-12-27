// xrprof boards: real-time backend.
// One Durable Object per board relays changes between everyone on it and
// saves the sticky notes. The board page lives at xrprof.org/boards/.
import { DurableObject } from "cloudflare:workers";

const ALLOWED_ORIGINS = new Set(["https://xrprof.org", "https://www.xrprof.org"]);
const SHAPES = 10, CURSOR_COLORS = 10, NOTE_COLORS = 8;
const MAX_PEOPLE = 60, MAX_NOTES = 600, MAX_TEXT = 200, MAX_NAME = 8, MAX_MSG = 4096;
const MIN_SIZE = 90, MAX_SIZE = 520, WORLD = 20000;

function originAllowed(origin) {
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const h = new URL(origin).hostname;
    return h === "localhost" || h === "127.0.0.1";
  } catch { return false; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/room\/([a-z0-9-]{1,32})$/);
    if (!m) return new Response("xrprof boards backend", { status: 404 });
    if (request.headers.get("Upgrade") !== "websocket")
      return new Response("Expected a WebSocket", { status: 426 });
    if (!originAllowed(request.headers.get("Origin") || ""))
      return new Response("Forbidden", { status: 403 });
    return env.BOARD.get(env.BOARD.idFromName(m[1])).fetch(request);
  },
};

const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
const int = (v, n, d) => (Number.isInteger(v) && v >= 0 && v < n ? v : d);
const clean = (s, max) =>
  Array.from(String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")).slice(0, max).join("");
const cleanName = (s) => clean(String(s ?? "").replace(/\s+/g, " "), MAX_NAME).trim() || "anon";
const okId = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(s);
const rand = (n) => Math.floor(Math.random() * n);

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    this.notes = new Map();
    for (const row of this.sql.exec("SELECT id, data FROM notes")) {
      try { this.notes.set(row.id, JSON.parse(row.data)); } catch {}
    }
    // Keep-alive pings are answered without waking the board.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX_PEOPLE)
      return new Response("Board is full", { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  who(ws) { try { return ws.deserializeAttachment() || null; } catch { return null; } }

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
    const me = this.who(ws);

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
      ws.serializeAttachment(user);
      others.delete(user.uid);
      this.send(ws, { t: "init", you: user, users: [...others.values()], notes: [...this.notes.values()] });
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
          by: { uid: me.uid, name: me.name }, votes: [],
        };
        this.notes.set(n.id, n); this.save(n);
        this.broadcast({ t: "add", note: n }, ws);
        return;
      }

      case "upd": {
        const n = this.notes.get(m.id), p = m.p;
        if (!n || !p || typeof p !== "object") return;
        const mine = n.by.uid === me.uid, out = {};
        // Anyone can move a note; only its author can resize, recolor or rewrite it.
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
        if (!n || n.by.uid !== me.uid) return;
        this.notes.delete(n.id);
        this.sql.exec("DELETE FROM notes WHERE id = ?", n.id);
        this.broadcast({ t: "del", id: n.id }, ws);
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
