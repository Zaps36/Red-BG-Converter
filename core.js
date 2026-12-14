/*
 * Background replacement core. No AI, no dependencies.
 *
 * Idea: graduation photos are shot against a plain studio backdrop. We
 *   1. fit a smooth model of the backdrop (colour + vignette/gradient) from the
 *      top and side borders,
 *   2. flood-fill from the top/sides over pixels that match the local backdrop
 *      colour and are not on an outline (edge map), so a white shirt or pale
 *      skin on a white/grey backdrop is stopped by its contour,
 *   3. shrink + feather the resulting mask and paint the new colour into it.
 */
(function (root) {
  'use strict';

  const TARGET_W = 472;
  const TARGET_H = 709;
  const TARGET_DPI = 150;
  const Y_WEIGHT = 0.5;
  const SHADOW_WEIGHT = 0.4;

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

  // ---- Method 1 (original): colour-only flood fill from all four borders ----
  // Best when the person clearly contrasts with the backdrop. Returns 1 = backdrop.
  function floodSimple(ycc, w, h, ref, tol) {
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

  // Share of the "body zone" (bottom centre, where the shirt always is in a
  // graduation portrait) that a mask marks as backdrop. A high value means the
  // fill leaked into the person.
  function bodyLeak(mask, w, h) {
    const x0 = Math.round(w * 0.35), x1 = Math.round(w * 0.65);
    const y0 = Math.round(h * 0.8);
    let bg = 0, all = 0;
    for (let y = y0; y < h; y++) {
      for (let x = x0; x < x1; x++) { bg += mask[y * w + x]; all++; }
    }
    return bg / all;
  }

  // Where the colour-only fill says "backdrop" but the edge-aware fill says
  // "person", decide who is right per region:
  //   - colour close to the local backdrop (e.g. darker corners) → backdrop
  //   - thin strips along outlines (halo) → backdrop (keep colour-only result)
  //   - thick blobs with a colour unlike the backdrop (e.g. blond hair or a
  //     face on yellow, even when the body touches the photo edge) → person
  // Mutates `simple`, removing the protected blobs from the backdrop.
  // far[i] = 1 where the pixel's colour is clearly unlike the backdrop model.
  function protectBlobs(simple, edge, w, h, far) {
    const n = w * h;
    const D = new Float32Array(n);
    for (let i = 0; i < n; i++) D[i] = simple[i] && !edge[i] ? 1 : 0;
    const P = new Float32Array(n);
    for (let i = 0; i < n; i++) P[i] = D[i] && far[i] ? 1 : 0;

    // Smooth and threshold: thin halo strips along outlines fade below the
    // threshold, while speckled blobs (a colour-only fill eats hair in noisy
    // patches) merge into one solid region.
    const R = 3;
    const S = boxBlur(boxBlur(P, w, h, 2), w, h, 2);
    const core = new Uint8Array(n);
    for (let i = 0; i < n; i++) core[i] = S[i] > 0.6 ? 1 : 0;

    const minSize = n * 0.002;
    const seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    const keep = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (!core[s] || seen[s]) continue;
      let head = 0, tail = 0, border = false;
      queue[tail++] = s; seen[s] = 1;
      while (head < tail) {
        const i = queue[head++];
        const x = i % w, y = (i / w) | 0;

        const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
        for (const j of nb) if (j >= 0 && core[j] && !seen[j]) { seen[j] = 1; queue[tail++] = j; }
      }
      if (!border && tail >= minSize) for (let k = 0; k < tail; k++) keep[queue[k]] = 1;
    }
    // grow the kept cores back by the erosion radius, staying inside D
    const back = dilate(Float32Array.from(keep), w, h, R);
    let changed = 0;
    for (let i = 0; i < n; i++) if (back[i] && D[i]) { simple[i] = 0; changed++; }
    return changed;
  }

  const LEAK_LIMIT = 0.03;
  const FAR_CHROMA = 0.1;

  // 1 where a pixel clearly is not backdrop-coloured: its chromaticity
  // (chroma divided by brightness) differs from the backdrop's, or it is
  // clearly brighter (a white shirt on grey). Chromaticity stays the same when
  // the backdrop gets darker towards the corners or in a shadow.
  function unlikeBackdrop(ycc, ref, n) {
    const chroma = (y, cb, cr) => [(cb - 128) / (y + 24), (cr - 128) / (y + 24)];
    const [rc1, rc2] = chroma(ref.y, ref.cb, ref.cr);
    const far = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const [c1, c2] = chroma(ycc.Y[i], ycc.Cb[i], ycc.Cr[i]);
      far[i] = Math.hypot(c1 - rc1, c2 - rc2) > FAR_CHROMA || ycc.Y[i] - ref.y > 30 ? 1 : 0;
    }
    return far;
  }
  const EDGE_TOL_MAX = 45; // above this the edge-aware method starts eating white shirts

  // mode: 'auto' | 'simple' | 'edge'. manualRef: colour the user clicked, or null.
  // Returns { mask, method } where method is the one actually used.
  function segment(rgba, ycc, w, h, opts) {
    const { mode = 'auto', tol = 28, manualRef = null } = opts || {};
    const runSimple = () => floodSimple(ycc, w, h, manualRef || estimateBackground(rgba, w, h), tol);
    const runEdge = () => floodBackground(ycc, w, h, manualRef, Math.min(tol, EDGE_TOL_MAX));
    if (mode === 'simple') return { mask: runSimple(), method: 'simple' };
    if (mode === 'edge') return { mask: runEdge(), method: 'edge' };
    const edge = runEdge();
    // If the colour-only fill leaks into the body at this tolerance, retry it
    // with lower tolerances, so raising the slider never gives a worse result
    // than a lower setting would.
    const ref = manualRef || estimateBackground(rgba, w, h);
    let simple = null;
    for (let t = tol; t >= 10; t = Math.floor(t * 0.85)) {
      const m = floodSimple(ycc, w, h, ref, t);
      if (bodyLeak(m, w, h) <= LEAK_LIMIT) { simple = m; break; }
    }
    if (!simple) return { mask: edge, method: 'edge' };
    // Only pixels whose colour is clearly unlike the local backdrop can be
    // protected; this keeps leftover backdrop (similar colour, maybe darker)
    // from joining a face or hair region into one big blob.
    const n = w * h;
    const far = unlikeBackdrop(ycc, ref, n);
    protectBlobs(simple, edge, w, h, far);
    // Add backdrop the edge-aware fill found (e.g. darker corners), but only
    // where the colour matches the backdrop hue, so a body part it got wrong
    // (e.g. a blouse touching the photo side) is never added.
    for (let i = 0; i < n; i++) if (edge[i] && !far[i]) simple[i] = 1;
    // Close the thin leftover ring along outlines (blend pixels between hair
    // and backdrop) with a few grow passes, again only over backdrop hue.
    for (let pass = 0; pass < 3; pass++) {
      const add = [];
      for (let i = 0; i < n; i++) {
        if (simple[i] || far[i]) continue;
        const x = i % w;
        if ((x > 0 && simple[i - 1]) || (x < w - 1 && simple[i + 1]) ||
            (i >= w && simple[i - w]) || (i < n - w && simple[i + w])) add.push(i);
      }
      for (const i of add) simple[i] = 1;
    }
    return { mask: simple, method: 'both' };
  }

  // ---- Method 2: edge-aware fill for backdrops that look like the person ----

  // Colour gradient magnitude (Sobel) of a lightly smoothed image, taken as the
  // max over a 3x3 window so thin outlines have no 1px gaps for the fill to leak through.
  function edgeMap(ycc, w, h) {
    const n = w * h;
    const ch = [ycc.Y, ycc.Cb, ycc.Cr].map((c) => boxBlur(boxBlur(c, w, h, 1), w, h, 1));
    const chromaW = 2; // chroma edges are faint in numbers but meaningful (skin vs grey)
    const g = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        let s = 0;
        for (let c = 0; c < 3; c++) {
          const a = ch[c];
          const gx = (a[i - w + 1] + 2 * a[i + 1] + a[i + w + 1]) - (a[i - w - 1] + 2 * a[i - 1] + a[i + w - 1]);
          const gy = (a[i + w - 1] + 2 * a[i + w] + a[i + w + 1]) - (a[i - w - 1] + 2 * a[i - w] + a[i - w + 1]);
          const k = c === 0 ? 1 : chromaW;
          s += k * k * (gx * gx + gy * gy);
        }
        g[i] = Math.sqrt(s) / 8; // Sobel kernels sum to 8: roughly "colour change per px"
      }
    }
    return dilate(g, w, h, 1);
  }

  // Solve a small dense linear system (Gaussian elimination, partial pivot).
  function solve(A, b) {
    const m = b.length;
    for (let c = 0; c < m; c++) {
      let p = c;
      for (let r = c + 1; r < m; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      const d = A[c][c] || 1e-9;
      for (let r = c + 1; r < m; r++) {
        const f = A[r][c] / d;
        for (let k = c; k < m; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const x = new Array(m).fill(0);
    for (let r = m - 1; r >= 0; r--) {
      let s = b[r];
      for (let k = r + 1; k < m; k++) s -= A[r][k] * x[k];
      x[r] = s / (A[r][r] || 1e-9);
    }
    return x;
  }

  // Studio backdrops are not one flat colour: they have vignetting and a
  // top-to-bottom gradient. Fit a quadratic surface per channel to the border
  // samples (top strip + upper sides), dropping outliers, and evaluate it for
  // every pixel. Comparing to the *local* backdrop colour is what separates a
  // white shirt from a light-grey backdrop.
  // pick (optional): a colour the user clicked. Only border samples close to it
  // are used, which fixes cases where hair or a prop touches the top edge.
  function fitBackground(ycc, w, h, pick) {
    let idx = [];
    const topRows = Math.max(2, Math.round(h * 0.05));
    const sideCols = Math.max(2, Math.round(w * 0.05));
    // Full-height side strips: the backdrop often darkens towards the bottom
    // corners, and a model fitted only on the upper half extrapolates badly
    // there. Body pixels touching the sides are removed by the outlier pass.
    const sideRows = h;
    for (let y = 0; y < topRows; y += 2) for (let x = 0; x < w; x += 2) idx.push(y * w + x);
    for (let y = topRows; y < sideRows; y += 2) {
      for (let x = 0; x < sideCols; x += 2) { idx.push(y * w + x); idx.push(y * w + w - 1 - x); }
    }
    if (pick) {
      const near = idx.filter((i) => {
        const dy = (ycc.Y[i] - pick.y) * Y_WEIGHT, db = ycc.Cb[i] - pick.cb, dr = ycc.Cr[i] - pick.cr;
        return Math.sqrt(dy * dy + db * db + dr * dr) < 30;
      });
      if (near.length < 50) return null;
      idx = near;
    }
    const feat = (x, y) => {
      const u = x / w - 0.5, v = y / h - 0.5;
      return [1, u, v, u * u, u * v, v * v];
    };
    const chans = [ycc.Y, ycc.Cb, ycc.Cr];
    let keep = idx;
    let coef = null;
    for (let iter = 0; iter < 3; iter++) {
      coef = chans.map((ch) => {
        const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
        const b = new Array(6).fill(0);
        for (const i of keep) {
          const f = feat(i % w, (i / w) | 0);
          for (let r = 0; r < 6; r++) {
            b[r] += f[r] * ch[i];
            for (let c = 0; c < 6; c++) A[r][c] += f[r] * f[c];
          }
        }
        for (let r = 0; r < 6; r++) A[r][r] += 1e-3; // ridge: stable with few samples
        return solve(A, b);
      });
      const res = idx.map((i) => {
        const f = feat(i % w, (i / w) | 0);
        let s = 0;
        for (let c = 0; c < 3; c++) {
          let p = 0;
          for (let k = 0; k < 6; k++) p += coef[c][k] * f[k];
          s += (chans[c][i] - p) ** 2;
        }
        return Math.sqrt(s);
      });
      const sorted = Float32Array.from(res).sort();
      // Lenient floor: real shading is not exactly quadratic, and rejecting it
      // leaves too few samples. Person pixels are far further away than this.
      const cut = Math.max(12, sorted[sorted.length >> 1] * 3);
      keep = idx.filter((_, k) => res[k] < cut);
      if (keep.length < 50) keep = idx;
    }
    const n = w * h;
    const out = { Y: new Float32Array(n), Cb: new Float32Array(n), Cr: new Float32Array(n) };
    const names = ['Y', 'Cb', 'Cr'];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const f = feat(x, y);
        const i = y * w + x;
        for (let c = 0; c < 3; c++) {
          let p = 0;
          for (let k = 0; k < 6; k++) p += coef[c][k] * f[k];
          out[names[c]][i] = p;
        }
      }
    }
    return out;
  }

  function flatBackground(ref, n) {
    return { Y: new Float32Array(n).fill(ref.y), Cb: new Float32Array(n).fill(ref.cb), Cr: new Float32Array(n).fill(ref.cr) };
  }

  // Returns Uint8Array, 1 where the pixel is backdrop connected to the top/sides.
  //
  // The fill is seeded from the top and side borders only: in a portrait the
  // body always touches the bottom edge, so seeding there floods the shirt.
  // It spreads through pixels that are near the backdrop colour AND not on an
  // outline. The outline test is what keeps a white shirt or pale skin from
  // turning red on a white/grey backdrop, where colour alone cannot separate them.
  //
  // ref: null → fit a smooth backdrop model automatically; an object from
  // refFromRgb → treat the backdrop as that single colour (manual pick).
  function floodBackground(ycc, w, h, ref, tol) {
    const n = w * h;
    const { Y, Cb, Cr } = ycc;
    const mask = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;

    const fitted = fitBackground(ycc, w, h, ref);
    const flat = !fitted;
    const bg = fitted || flatBackground(ref || { y: 128, cb: 128, cr: 128 }, n);
    const edges = edgeMap(ycc, w, h);
    // Default tol 28 → max 14 levels from the local backdrop, 2.8 levels/px edge.
    const edgeThr = tol * 0.1;
    const colorCap = tol * 0.5;

    // Brightness counts fully (relative to the local backdrop, so vignetting is
    // already removed); chroma is doubled because skin vs grey differs mainly there.
    // Darker than the backdrop with the same hue is usually a cast shadow, so it
    // is penalised less; brighter (a white shirt on grey) is penalised fully.
    const distRef = (i) => {
      const ly = Y[i] - bg.Y[i];
      const dy = flat ? ly * Y_WEIGHT : (ly < 0 ? ly * SHADOW_WEIGHT : ly);
      const dcb = (Cb[i] - bg.Cb[i]) * 2;
      const dcr = (Cr[i] - bg.Cr[i]) * 2;
      return Math.sqrt(dy * dy + dcb * dcb + dcr * dcr);
    };
    const ok = (i) => edges[i] < edgeThr && distRef(i) < colorCap;

    const seed = (i) => {
      if (!mask[i] && distRef(i) < tol && edges[i] < edgeThr * 2) { mask[i] = 1; queue[tail++] = i; }
    };
    for (let x = 0; x < w; x++) seed(x);
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }

    const visit = (j) => {
      if (!mask[j] && ok(j)) { mask[j] = 1; queue[tail++] = j; }
    };
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < n - w) visit(i + w);
    }

    // The outline band (a few px wide after smoothing) is excluded above. Grow
    // the mask back into it where pixels still look like backdrop, so no grey
    // halo is left around the person.
    for (let pass = 0; pass < 3; pass++) {
      const add = [];
      for (let i = 0; i < n; i++) {
        if (mask[i] || distRef(i) >= tol * 0.6) continue;
        const x = i % w;
        if ((x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) ||
            (i >= w && mask[i - w]) || (i < n - w && mask[i + w])) add.push(i);
      }
      for (const i of add) mask[i] = 1;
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
    toYCC, estimateBackground, refFromRgb, floodBackground, floodSimple, bodyLeak, protectBlobs, segment,
    buildAlpha, composite, setJpegDpi,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BGCore = api;
})(typeof self !== 'undefined' ? self : this);
