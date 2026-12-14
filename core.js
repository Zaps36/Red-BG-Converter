/*
 * Background replacement core. No AI, no dependencies.
 *
 * Idea: graduation photos are shot against a plain studio backdrop. We
 *   1. estimate the backdrop colour from the photo's border,
 *   2. flood-fill from the border over every pixel that is close to that colour
 *      (so the same colour inside the subject, e.g. a white shirt, is kept),
 *   3. shrink + feather the resulting mask and paint the new colour into it.
 *
 * Colour distance is measured in YCbCr with luminance down-weighted, so shadows
 * and vignetting on the backdrop matter less than the actual hue.
 */
(function (root) {
  'use strict';

  const TARGET_W = 472;
  const TARGET_H = 709;
  const TARGET_DPI = 150;
  const Y_WEIGHT = 0.5;

  function toYCC(rgba, n) {
    const Y = new Float32Array(n);
    const Cb = new Float32Array(n);
    const Cr = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      Y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      Cb[i] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      Cr[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    }
    return { Y, Cb, Cr };
  }

  function median(values) {
    const a = Float32Array.from(values).sort();
    return a[a.length >> 1];
  }

  function refFromRgb(r, g, b) {
    return {
      y: 0.299 * r + 0.587 * g + 0.114 * b,
      cb: 128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
      cr: 128 + 0.5 * r - 0.418688 * g - 0.081312 * b,
      rgb: [r, g, b],
    };
  }

  // Median colour of the top strip and the upper part of the side strips.
  function estimateBackground(rgba, w, h) {
    const rs = [], gs = [], bs = [];
    const topRows = Math.max(2, Math.round(h * 0.05));
    const sideCols = Math.max(2, Math.round(w * 0.04));
    const sideRows = Math.round(h * 0.6);
    const add = (x, y) => {
      const p = (y * w + x) * 4;
      rs.push(rgba[p]); gs.push(rgba[p + 1]); bs.push(rgba[p + 2]);
    };
    for (let y = 0; y < topRows; y++) for (let x = 0; x < w; x++) add(x, y);
    for (let y = topRows; y < sideRows; y++) {
      for (let x = 0; x < sideCols; x++) add(x, y);
      for (let x = w - sideCols; x < w; x++) add(x, y);
    }
    return refFromRgb(median(rs), median(gs), median(bs));
  }

  // Returns Uint8Array, 1 where the pixel is backdrop connected to the border.
  function floodBackground(ycc, w, h, ref, tol) {
    const n = w * h;
    const { Y, Cb, Cr } = ycc;
    const mask = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;

    const strict = tol;          // close enough to the reference: always backdrop
    const loose = tol * 2;       // further away: only if it blends in with its neighbour
    const stepTol = tol * 0.35;

    const distRef = (i) => {
      const dy = (Y[i] - ref.y) * Y_WEIGHT;
      const dcb = Cb[i] - ref.cb;
      const dcr = Cr[i] - ref.cr;
      return Math.sqrt(dy * dy + dcb * dcb + dcr * dcr);
    };
    const distPair = (i, j) => {
      const dy = (Y[i] - Y[j]) * Y_WEIGHT;
      const dcb = Cb[i] - Cb[j];
      const dcr = Cr[i] - Cr[j];
      return Math.sqrt(dy * dy + dcb * dcb + dcr * dcr);
    };

    const seed = (i) => {
      if (!mask[i] && distRef(i) < strict) { mask[i] = 1; queue[tail++] = i; }
    };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }

    const visit = (from, j) => {
      if (mask[j]) return;
      const d = distRef(j);
      if (d < strict || (d < loose && distPair(from, j) < stepTol)) {
        mask[j] = 1;
        queue[tail++] = j;
      }
    };

    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      if (x > 0) visit(i, i - 1);
      if (x < w - 1) visit(i, i + 1);
      if (i >= w) visit(i, i - w);
      if (i < n - w) visit(i, i + w);
    }
    return mask;
  }

  // Separable max filter (square dilation), clamped at the borders.
  function dilate(src, w, h, r) {
    if (r <= 0) return src;
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let m = 0;
        const a = Math.max(0, x - r), b = Math.min(w - 1, x + r);
        for (let k = a; k <= b; k++) if (src[row + k] > m) m = src[row + k];
        tmp[row + x] = m;
      }
    }
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - r), b = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        let m = 0;
        for (let k = a; k <= b; k++) if (tmp[k * w + x] > m) m = tmp[k * w + x];
        out[y * w + x] = m;
      }
    }
    return out;
  }

  // Separable box blur, edge pixels are replicated so the border stays solid.
  function boxBlur(src, w, h, r) {
    if (r <= 0) return src;
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    const size = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const xx = Math.min(w - 1, Math.max(0, x + k));
          s += src[row + xx];
        }
        tmp[row + x] = s / size;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const yy = Math.min(h - 1, Math.max(0, y + k));
          s += tmp[yy * w + x];
        }
        out[y * w + x] = s / size;
      }
    }
    return out;
  }

  // shrink: how many px the backdrop mask is grown into the subject (removes the
  // old-colour fringe). feather: blur radius of the mask edge.
  function buildAlpha(mask, w, h, shrink, feather) {
    let a = Float32Array.from(mask);
    a = dilate(a, w, h, shrink);
    a = boxBlur(a, w, h, feather);
    a = boxBlur(a, w, h, feather);
    return a;
  }

  function composite(rgba, alpha, color, out) {
    const n = alpha.length;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const a = alpha[i];
      out[p] = rgba[p] * (1 - a) + color[0] * a;
      out[p + 1] = rgba[p + 1] * (1 - a) + color[1] * a;
      out[p + 2] = rgba[p + 2] * (1 - a) + color[2] * a;
      out[p + 3] = 255;
    }
    return out;
  }

  // Canvas JPEGs carry no real DPI. Write 150 DPI into the JFIF header
  // (units = 1 → dots per inch), adding the header if the encoder omitted it.
  function setJpegDpi(bytes, dpi) {
    if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) throw new Error('Bukan file JPEG');
    const hi = (dpi >> 8) & 0xFF, lo = dpi & 0xFF;
    const isJfif =
      bytes[2] === 0xFF && bytes[3] === 0xE0 &&
      bytes[6] === 0x4A && bytes[7] === 0x46 && bytes[8] === 0x49 &&
      bytes[9] === 0x46 && bytes[10] === 0x00;
    if (isJfif) {
      const out = bytes.slice();
      out[13] = 1;
      out[14] = hi; out[15] = lo;
      out[16] = hi; out[17] = lo;
      return out;
    }
    const seg = [
      0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00,
      0x01, 0x01, 0x01, hi, lo, hi, lo, 0x00, 0x00,
    ];
    const out = new Uint8Array(bytes.length + seg.length);
    out.set(bytes.subarray(0, 2), 0);
    out.set(seg, 2);
    out.set(bytes.subarray(2), 2 + seg.length);
    return out;
  }

  const api = {
    TARGET_W, TARGET_H, TARGET_DPI,
    toYCC, estimateBackground, refFromRgb, floodBackground,
    buildAlpha, composite, setJpegDpi,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BGCore = api;
})(typeof self !== 'undefined' ? self : this);
