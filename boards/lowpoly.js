// Low-poly images for xrprof boards.
// A picture is reduced, in the browser, to at most 255 points and the flat-colored
// triangles between them. Only that triangle data (about 4 KB) is ever sent or saved.
//   bytes: [points][triangles lo][triangles hi] then x,y per point (0..255),
//          then 3 point numbers per triangle, then r,g,b per triangle. Sent as base64.
window.LowPoly = (() => {
  'use strict';
  const MAX_POINTS = 255, SIZE = 168;

  function rng(seed) { // small repeatable random source, so the same picture always converts the same way
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  // Bowyer-Watson Delaunay triangulation. pts: [[x, y], ...] -> [[a, b, c], ...]
  function triangulate(pts) {
    const n = pts.length, P = pts.concat([[-4000, -4000], [4000, -4000], [0, 6000]]);
    const circle = (a, b, c) => {
      const ax = P[a][0], ay = P[a][1], bx = P[b][0], by = P[b][1], cx = P[c][0], cy = P[c][1];
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) < 1e-9) return { a, b, c, x: 0, y: 0, r: Infinity };
      const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
      const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
      return { a, b, c, x: ux, y: uy, r: (ax - ux) * (ax - ux) + (ay - uy) * (ay - uy) };
    };
    let tris = [circle(n, n + 1, n + 2)];
    for (let i = 0; i < n; i++) {
      const px = P[i][0], py = P[i][1], bad = [], keep = [], edges = new Map();
      for (const t of tris) ((px - t.x) * (px - t.x) + (py - t.y) * (py - t.y) < t.r ? bad : keep).push(t);
      for (const t of bad) for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
        const k = u < v ? u * 1000 + v : v * 1000 + u;
        if (edges.has(k)) edges.set(k, null); else edges.set(k, [u, v]);
      }
      tris = keep;
      for (const e of edges.values()) if (e) tris.push(circle(e[0], e[1], i));
    }
    return tris.filter((t) => t.a < n && t.b < n && t.c < n).map((t) => [t.a, t.b, t.c]);
  }

  function toBase64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096)); return btoa(s); }
  function fromBase64(str) { const s = atob(str), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }

  // source: anything drawImage accepts; sw, sh: its size in pixels. Returns { p, ar }.
  function convert(source, sw, sh) {
    if (!(sw > 0 && sh > 0)) throw new Error('empty image');
    const k = SIZE / Math.max(sw, sh), w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#0c0f0d'; g.fillRect(0, 0, w, h); g.drawImage(source, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data, lum = new Float32Array(w * h);
    let seed = 7;
    for (let i = 0; i < w * h; i++) { lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]; if (i % 97 === 0) seed = (seed * 31 + px[i * 4] + px[i * 4 + 1] * 3) | 0; }
    // Edge strength: more points go where the picture has detail.
    const edge = new Float32Array(w * h); let total = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1];
      const gy = lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1];
      edge[i] = Math.pow(Math.hypot(gx, gy), 1.15) + 2; total += edge[i];
    }
    const cum = new Float32Array(w * h); let run = 0;
    for (let i = 0; i < w * h; i++) { run += edge[i]; cum[i] = run; }
    const rand = rng(seed), seen = new Set(), q = [];
    const add = (x, y) => { // points are stored on a 256 x 256 grid
      const qx = Math.max(0, Math.min(255, Math.round(x / (w - 1) * 255))), qy = Math.max(0, Math.min(255, Math.round(y / (h - 1) * 255)));
      const key = qx * 256 + qy; if (seen.has(key) || q.length >= MAX_POINTS) return false;
      seen.add(key); q.push([qx, qy]); return true;
    };
    const perSide = (len) => Math.max(3, Math.round(len / 24));
    for (let i = 0, m = perSide(w); i <= m; i++) { add(i / m * (w - 1), 0); add(i / m * (w - 1), h - 1); }
    for (let i = 1, m = perSide(h); i < m; i++) { add(0, i / m * (h - 1)); add(w - 1, i / m * (h - 1)); }
    const minGap = 5, near = (x, y) => q.some((p) => Math.hypot(p[0] / 255 * (w - 1) - x, p[1] / 255 * (h - 1) - y) < minGap);
    for (let tries = 0; tries < 4000 && q.length < MAX_POINTS; tries++) {
      let x, y;
      if (tries % 4 === 3 || total <= 0) { x = rand() * (w - 1); y = rand() * (h - 1); } // a share spread evenly
      else {
        const target = rand() * total; let lo = 0, hi = w * h - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < target) lo = mid + 1; else hi = mid; }
        x = lo % w; y = (lo - x) / w;
      }
      if (!near(x, y)) add(x, y);
    }
    // Triangulate in real proportions; a hair of jitter keeps points on a straight edge from confusing it.
    const real = q.map((p, i) => [p[0] / 255 * (w - 1) + ((i * 7919) % 13 - 6) * 0.004, p[1] / 255 * (h - 1) + ((i * 104729) % 11 - 5) * 0.004]);
    const tris = triangulate(real).filter(([a, b, c]) => Math.abs((real[b][0] - real[a][0]) * (real[c][1] - real[a][1]) - (real[c][0] - real[a][0]) * (real[b][1] - real[a][1])) > 0.6);
    const out = new Uint8Array(3 + q.length * 2 + tris.length * 6);
    out[0] = q.length; out[1] = tris.length & 255; out[2] = tris.length >> 8;
    let o = 3;
    for (const p of q) { out[o++] = p[0]; out[o++] = p[1]; }
    for (const t of tris) { out[o++] = t[0]; out[o++] = t[1]; out[o++] = t[2]; }
    for (const [a, b, c] of tris) { // each triangle takes the average color under it
      const cx = (real[a][0] + real[b][0] + real[c][0]) / 3, cy = (real[a][1] + real[b][1] + real[c][1]) / 3;
      let r = 0, gg = 0, bl = 0, cnt = 0;
      for (const [sx, sy] of [[cx, cy], [(cx + real[a][0]) / 2, (cy + real[a][1]) / 2], [(cx + real[b][0]) / 2, (cy + real[b][1]) / 2], [(cx + real[c][0]) / 2, (cy + real[c][1]) / 2]]) {
        const i = (Math.max(0, Math.min(h - 1, Math.round(sy))) * w + Math.max(0, Math.min(w - 1, Math.round(sx)))) * 4;
        r += px[i]; gg += px[i + 1]; bl += px[i + 2]; cnt++;
      }
      out[o++] = Math.round(r / cnt / 12) * 12 > 255 ? 255 : Math.round(r / cnt / 12) * 12;
      out[o++] = Math.round(gg / cnt / 12) * 12 > 255 ? 255 : Math.round(gg / cnt / 12) * 12;
      out[o++] = Math.round(bl / cnt / 12) * 12 > 255 ? 255 : Math.round(bl / cnt / 12) * 12;
    }
    return { p: toBase64(out), ar: w / h };
  }

  // Draws stored triangle data onto a canvas. Bad data draws nothing rather than failing.
  function draw(canvas, p, ar, long) {
    long = long || 640; ar = ar > 0 ? ar : 1;
    const W = canvas.width = Math.round(ar >= 1 ? long : long * ar), H = canvas.height = Math.round(ar >= 1 ? long / ar : long);
    const g = canvas.getContext('2d'); g.fillStyle = '#0c0f0d'; g.fillRect(0, 0, W, H);
    let b; try { b = fromBase64(p); } catch { return false; }
    const n = b[0], t = b[1] | (b[2] << 8);
    if (!n || b.length < 3 + n * 2 + t * 6) return false;
    const P = 3, T = P + n * 2, C = T + t * 3;
    g.lineJoin = 'round'; g.lineWidth = 1.2;
    for (let i = 0; i < t; i++) {
      const a = b[T + i * 3], bb = b[T + i * 3 + 1], c = b[T + i * 3 + 2];
      if (a >= n || bb >= n || c >= n) continue;
      const col = 'rgb(' + b[C + i * 3] + ',' + b[C + i * 3 + 1] + ',' + b[C + i * 3 + 2] + ')';
      g.beginPath();
      g.moveTo(b[P + a * 2] / 255 * W, b[P + a * 2 + 1] / 255 * H); g.lineTo(b[P + bb * 2] / 255 * W, b[P + bb * 2 + 1] / 255 * H); g.lineTo(b[P + c * 2] / 255 * W, b[P + c * 2 + 1] / 255 * H);
      g.closePath(); g.fillStyle = col; g.strokeStyle = col; g.fill(); g.stroke();
    }
    return true;
  }

  // file: a File or Blob holding a picture. Resolves to { p, ar }.
  async function fromFile(file) {
    if (window.createImageBitmap) {
      try { const bmp = await createImageBitmap(file); const r = convert(bmp, bmp.width, bmp.height); if (bmp.close) bmp.close(); return r; } catch {}
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      return convert(img, img.naturalWidth, img.naturalHeight);
    } finally { URL.revokeObjectURL(url); }
  }

  return { convert, draw, fromFile };
})();
