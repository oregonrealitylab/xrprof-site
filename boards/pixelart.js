// Pixel images for xrprof boards, in the same treatment as the Deep Contact page:
// the picture is drawn small, local contrast is lifted (each pixel compared with its
// neighbourhood), and it is reduced to the site's four tones with a gentle 4x4 dither.
// This happens in the browser; only the small four-tone picture is sent or saved.
//   bytes: [0][width lo][width hi][height lo][height hi] then 2 bits per pixel, row by row. Sent as base64.
// Boards made earlier may hold triangle pictures (first byte not 0); those still draw.
window.BoardImage = (() => {
  'use strict';
  const PAL = [[12, 15, 13], [82, 88, 83], [160, 166, 159], [242, 245, 238]];
  const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const MAX_PIXELS = 30000, MAX_SIDE = 224;

  function toBase64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096)); return btoa(s); }
  function fromBase64(str) { const s = atob(str), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }

  function blur(src, dst, tmp, w, h, r) { // box blur: across, then down
    const k = 2 * r + 1; let x, y, s;
    for (y = 0; y < h; y++) {
      s = 0; for (x = -r; x <= r; x++) s += src[y * w + (x < 0 ? 0 : x > w - 1 ? w - 1 : x)];
      for (x = 0; x < w; x++) { tmp[y * w + x] = s / k; s += src[y * w + (x + r + 1 > w - 1 ? w - 1 : x + r + 1)] - src[y * w + (x - r < 0 ? 0 : x - r)]; }
    }
    for (x = 0; x < w; x++) {
      s = 0; for (y = -r; y <= r; y++) s += tmp[(y < 0 ? 0 : y > h - 1 ? h - 1 : y) * w + x];
      for (y = 0; y < h; y++) { dst[y * w + x] = s / k; s += tmp[(y + r + 1 > h - 1 ? h - 1 : y + r + 1) * w + x] - tmp[(y - r < 0 ? 0 : y - r) * w + x]; }
    }
  }

  // source: anything drawImage accepts; sw, sh: its size in pixels. Returns { p, ar }.
  function convert(source, sw, sh) {
    if (!(sw > 0 && sh > 0)) throw new Error('empty image');
    const k = Math.min(MAX_SIDE / Math.max(sw, sh), Math.sqrt(MAX_PIXELS / (sw * sh)));
    const w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k)), n = w * h;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#0c0f0d'; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; g.drawImage(source, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, L = new Float32Array(n), A = new Float32Array(n), T = new Float32Array(n), hist = new Uint32Array(256);
    let i, c, a, b, x;
    for (i = 0; i < n; i++) L[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    const r = Math.max(2, Math.round(7 * Math.max(w, h) / 250));
    blur(L, A, T, w, h, r); blur(A, A, T, w, h, r);
    for (i = 0; i < n; i++) { x = L[i] + 0.9 * (L[i] - A[i]); x = x < 0 ? 0 : x > 255 ? 255 : x; L[i] = x; hist[x | 0]++; }
    for (c = 0, a = 0; a < 256; a++) { c += hist[a]; if (c > n * 0.015) break; }
    for (c = 0, b = 255; b >= 0; b--) { c += hist[b]; if (c > n * 0.015) break; }
    if (b - a < 40) { c = (a + b) / 2; a = c - 20; b = c + 20; }
    const out = new Uint8Array(5 + Math.ceil(n / 4));
    out[1] = w & 255; out[2] = w >> 8; out[3] = h & 255; out[4] = h >> 8;
    for (i = 0; i < n; i++) {
      x = (L[i] - a) / (b - a); x = x < 0 ? 0 : x > 1 ? 1 : x; x = Math.pow(x, 0.95) * 3;
      let q = x | 0; const t = 0.5 + ((B4[(((i / w) | 0) & 3) * 4 + ((i % w) & 3)] + 0.5) / 16 - 0.5) * 0.7;
      if (q < 3 && x - q > t) q++;
      out[5 + (i >> 2)] |= q << ((i & 3) * 2);
    }
    return { p: toBase64(out), ar: w / h };
  }

  function drawTriangles(canvas, b, ar) { // pictures saved by the earlier triangle version
    const long = 640, W = canvas.width = Math.round(ar >= 1 ? long : long * ar), H = canvas.height = Math.round(ar >= 1 ? long / ar : long);
    const g = canvas.getContext('2d'); g.fillStyle = '#0c0f0d'; g.fillRect(0, 0, W, H);
    const n = b[0], t = b[1] | (b[2] << 8);
    if (!n || b.length < 3 + n * 2 + t * 6) return false;
    const P = 3, T = P + n * 2, C = T + t * 3;
    g.lineJoin = 'round'; g.lineWidth = 1.2;
    for (let i = 0; i < t; i++) {
      const a = b[T + i * 3], bb = b[T + i * 3 + 1], c = b[T + i * 3 + 2];
      if (a >= n || bb >= n || c >= n) continue;
      const col = 'rgb(' + b[C + i * 3] + ',' + b[C + i * 3 + 1] + ',' + b[C + i * 3 + 2] + ')';
      g.beginPath(); g.moveTo(b[P + a * 2] / 255 * W, b[P + a * 2 + 1] / 255 * H); g.lineTo(b[P + bb * 2] / 255 * W, b[P + bb * 2 + 1] / 255 * H); g.lineTo(b[P + c * 2] / 255 * W, b[P + c * 2 + 1] / 255 * H);
      g.closePath(); g.fillStyle = col; g.strokeStyle = col; g.fill(); g.stroke();
    }
    return true;
  }

  // Draws a stored picture onto a canvas at its own small size (the page scales it up with crisp pixels).
  // Bad data draws a blank dark picture rather than failing.
  function draw(canvas, p, ar) {
    let b; try { b = fromBase64(p); } catch { b = new Uint8Array(0); }
    if (b.length && b[0] !== 0) return drawTriangles(canvas, b, ar > 0 ? ar : 1);
    const w = b[1] | (b[2] << 8), h = b[3] | (b[4] << 8), n = w * h;
    if (!(w >= 1 && h >= 1 && n <= 4 * MAX_PIXELS) || b.length < 5 + Math.ceil(n / 4)) { canvas.width = 8; canvas.height = 8; return false; }
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d'), im = g.createImageData(w, h), d = im.data;
    for (let i = 0; i < n; i++) { const c = PAL[(b[5 + (i >> 2)] >> ((i & 3) * 2)) & 3]; d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255; }
    g.putImageData(im, 0, 0);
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
