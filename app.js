(function () {
  'use strict';
  const { TARGET_W: W, TARGET_H: H, TARGET_DPI: DPI } = BGCore;
  const $ = (id) => document.getElementById(id);
  const HISTORY_MAX = 30;
  const METHOD_LABEL = {
    simple: 'Metode: Kontras',
    edge: 'Metode: Latar mirip baju',
    both: 'Metode: Kontras + garis tepi',
  };
  const DEFAULTS = { mode: 'auto', tol: 28, shrink: 1, feather: 1, color: [255, 0, 0], manualRef: null };

  const els = {
    drop: $('drop'), file: $('file'), error: $('error'),
    editor: $('editor'), sourceName: $('sourceName'),
    before: $('before'), after: $('after'), info: $('info'), methodUsed: $('methodUsed'),
    color: $('color'), customSw: $('customSw'), colorLabel: $('colorLabel'),
    swatches: document.querySelectorAll('.sw[data-color]'),
    detected: $('detected'), autoBg: $('autoBg'), method: $('method'),
    tol: $('tol'), shrink: $('shrink'), feather: $('feather'),
    zoom: $('zoom'), posX: $('posX'), posY: $('posY'),
    download: $('download'), save: $('saveHistory'),
    examples: $('examples'),
    demoCompare: $('demoCompare'), demoBefore: $('demoBefore'), demoAfter: $('demoAfter'),
    historyGrid: $('historyGrid'), historyEmpty: $('historyEmpty'), historyClear: $('historyClear'),
    historyCount: $('historyCount'), historyBadge: $('historyBadge'), historyNote: $('historyNote'),
    toast: $('toast'),
  };
  const bctx = els.before.getContext('2d', { willReadFrequently: true });
  const actx = els.after.getContext('2d');

  const state = {
    bitmap: null,
    name: 'foto',
    srcData: null,     // ImageData of the cropped 472x709 original
    ycc: null,
    ref: null,         // background reference colour
    manualRef: false,
    sourceId: 0,
    savedKey: null,    // settings already stored in history, to avoid duplicates
    historyUrls: [],
    rafCrop: 0,
    rafRender: 0,
  };

  // ---- small helpers --------------------------------------------------------

  let toastTimer = 0;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2800);
  }

  function showError(msg) {
    els.error.textContent = msg || '';
    els.error.hidden = !msg;
    if (msg) toast(msg);
  }

  function hexToRgb(hex) {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }

  function safeName(name) {
    return name.replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'foto';
  }

  function canvasToJpeg(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', quality);
    });
  }

  async function resultJpeg() {
    const blob = await canvasToJpeg(els.after, 0.95);
    const bytes = BGCore.setJpegDpi(new Uint8Array(await blob.arrayBuffer()), DPI);
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---- conversion -----------------------------------------------------------

  function convert(rgba, ycc, opts) {
    const { mask, method } = BGCore.segment(rgba, ycc, W, H, {
      mode: opts.mode, tol: opts.tol, manualRef: opts.manualRef,
    });
    const alpha = BGCore.buildAlpha(mask, W, H, opts.shrink, opts.feather);
    const out = new ImageData(W, H);
    BGCore.composite(rgba, alpha, opts.color, out.data);
    return { out, method };
  }

  // Convert a 472x709 canvas with default settings (used for examples).
  function convertCanvas(src) {
    const data = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const { out } = convert(data, BGCore.toYCC(data, W * H), DEFAULTS);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d').putImageData(out, 0, 0);
    return c;
  }

  // ---- loading and cropping -------------------------------------------------

  async function decode(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
      catch (e) { /* fall through to <img> */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  }

  function srcSize(src) {
    return [src.naturalWidth || src.width, src.naturalHeight || src.height];
  }

  // Cover-crop the source to 472x709, halving step by step for a clean downscale.
  function cropToTarget() {
    const [iw, ih] = srcSize(state.bitmap);
    const zoom = Number(els.zoom.value) / 100;
    const scale = Math.max(W / iw, H / ih) * zoom;
    const sw = W / scale, sh = H / scale;
    const sx = (iw - sw) * (Number(els.posX.value) / 100);
    const sy = (ih - sh) * (Number(els.posY.value) / 100);

    let cur = document.createElement('canvas');
    cur.width = Math.max(1, Math.round(sw));
    cur.height = Math.max(1, Math.round(sh));
    let c = cur.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(state.bitmap, sx, sy, sw, sh, 0, 0, cur.width, cur.height);

    while (cur.width / 2 >= W && cur.height / 2 >= H) {
      const next = document.createElement('canvas');
      next.width = Math.round(cur.width / 2);
      next.height = Math.round(cur.height / 2);
      c = next.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(cur, 0, 0, next.width, next.height);
      cur = next;
    }

    bctx.imageSmoothingQuality = 'high';
    bctx.clearRect(0, 0, W, H);
    bctx.drawImage(cur, 0, 0, W, H);
    state.srcData = bctx.getImageData(0, 0, W, H);
    state.ycc = BGCore.toYCC(state.srcData.data, W * H);
    if (!state.manualRef) state.ref = BGCore.estimateBackground(state.srcData.data, W, H);
    updateDetected();
  }

  function updateDetected() {
    const [r, g, b] = state.ref.rgb.map(Math.round);
    els.detected.style.background = `rgb(${r},${g},${b})`;
    els.detected.title = `rgb(${r}, ${g}, ${b})`;
  }

  function loadSource(src, name) {
    showError('');
    state.bitmap = src;
    state.name = safeName(name);
    state.manualRef = false;
    state.savedKey = null;
    state.sourceId++;
    els.zoom.value = 100; els.posX.value = 50; els.posY.value = 50;
    syncOutputs();
    els.editor.hidden = false;
    els.sourceName.textContent = state.name;
    cropToTarget();
    render();
    requestAnimationFrame(() => els.editor.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  // ---- rendering ------------------------------------------------------------

  function currentOpts() {
    return {
      mode: els.method.value,
      tol: Number(els.tol.value),
      shrink: Number(els.shrink.value),
      feather: Number(els.feather.value),
      color: hexToRgb(els.color.value),
      manualRef: state.manualRef ? state.ref : null,
    };
  }

  function render() {
    if (!state.srcData) return;
    const { out, method } = convert(state.srcData.data, state.ycc, currentOpts());
    actx.putImageData(out, 0, 0);
    els.methodUsed.textContent = METHOD_LABEL[method];
    els.info.textContent = `${W} × ${H} px · ${DPI} DPI · JPG`;
    els.download.disabled = false;
    els.save.disabled = false;
  }

  function scheduleRender() {
    cancelAnimationFrame(state.rafRender);
    state.rafRender = requestAnimationFrame(render);
  }

  function scheduleCrop() {
    cancelAnimationFrame(state.rafCrop);
    state.rafCrop = requestAnimationFrame(() => { cropToTarget(); render(); });
  }

  // ---- controls -------------------------------------------------------------

  const outputs = [['tol', ''], ['shrink', ' px'], ['feather', ' px'], ['zoom', '%'], ['posX', '%'], ['posY', '%']];
  function syncOutputs() {
    for (const [id, unit] of outputs) $(id + 'Out').textContent = els[id].value + unit;
  }

  function markSwatch() {
    const hex = els.color.value.toLowerCase();
    let label = 'Warna lain';
    els.swatches.forEach((b) => {
      const on = b.dataset.color === hex;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
      if (on) label = b.title;
    });
    els.customSw.classList.toggle('active', label === 'Warna lain');
    els.colorLabel.textContent = `${label} · ${hex.toUpperCase()}`;
  }

  for (const id of ['tol', 'shrink', 'feather']) {
    els[id].addEventListener('input', () => { syncOutputs(); scheduleRender(); });
  }
  for (const id of ['zoom', 'posX', 'posY']) {
    els[id].addEventListener('input', () => { syncOutputs(); scheduleCrop(); });
  }
  els.method.addEventListener('change', scheduleRender);
  els.color.addEventListener('input', () => { markSwatch(); scheduleRender(); });
  els.swatches.forEach((b) => b.addEventListener('click', () => {
    els.color.value = b.dataset.color;
    markSwatch();
    scheduleRender();
  }));

  els.autoBg.addEventListener('click', () => {
    if (!state.srcData) return;
    state.manualRef = false;
    state.ref = BGCore.estimateBackground(state.srcData.data, W, H);
    updateDetected();
    scheduleRender();
    toast('Warna latar dideteksi ulang otomatis');
  });

  // Click on the original: average a 5x5 patch as the backdrop colour.
  els.before.addEventListener('click', (ev) => {
    if (!state.srcData) return;
    const rect = els.before.getBoundingClientRect();
    const cx = Math.round(((ev.clientX - rect.left) / rect.width) * W);
    const cy = Math.round(((ev.clientY - rect.top) / rect.height) * H);
    const d = state.srcData.data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.max(0, cy - 2); y <= Math.min(H - 1, cy + 2); y++) {
      for (let x = Math.max(0, cx - 2); x <= Math.min(W - 1, cx + 2); x++) {
        const p = (y * W + x) * 4;
        r += d[p]; g += d[p + 1]; b += d[p + 2]; n++;
      }
    }
    state.manualRef = true;
    state.ref = BGCore.refFromRgb(r / n, g / n, b / n);
    updateDetected();
    scheduleRender();
    toast('Warna latar dipilih manual');
  });

  // ---- file input -----------------------------------------------------------

  async function handleFile(file) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      showError('Format tidak didukung. Gunakan JPG, PNG, atau WebP.');
      return;
    }
    let bitmap;
    try { bitmap = await decode(file); }
    catch (e) { showError('Foto tidak dapat dibuka. Coba file lain.'); return; }
    loadSource(bitmap, file.name.replace(/\.[^.]+$/, ''));
  }

  els.file.addEventListener('change', () => {
    handleFile(els.file.files[0]);
    els.file.value = ''; // allow choosing the same file again
  });
  // Drop anywhere on the page; the drop zone only highlights.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    els.drop.classList.remove('over');
    if (e.dataTransfer && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });
  els.drop.addEventListener('dragenter', () => els.drop.classList.add('over'));
  els.drop.addEventListener('dragleave', (e) => {
    if (!els.drop.contains(e.relatedTarget)) els.drop.classList.remove('over');
  });

  // ---- history (IndexedDB, stays in this browser) ---------------------------

  const History = (() => {
    const STORE = 'history';
    let dbPromise = null;
    function open() {
      if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
          if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
          const req = indexedDB.open('latar-merah', 1);
          req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        dbPromise.catch(() => { dbPromise = null; });
      }
      return dbPromise;
    }
    function run(mode, fn) {
      return open().then((db) => new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }));
    }
    return {
      all: () => run('readonly', (st) => st.getAll()).then((list) => list.sort((a, b) => b.createdAt - a.createdAt)),
      put: (rec) => run('readwrite', (st) => st.put(rec)),
      remove: (id) => run('readwrite', (st) => st.delete(id)),
      clear: () => run('readwrite', (st) => st.clear()),
      async prune(max) {
        const list = await this.all();
        for (const rec of list.slice(max)) await this.remove(rec.id);
      },
    };
  })();

  function settingsKey() {
    const o = currentOpts();
    return JSON.stringify([state.sourceId, o, els.zoom.value, els.posX.value, els.posY.value]);
  }

  async function saveToHistory(blob, fromDownload) {
    const key = settingsKey();
    if (key === state.savedKey) {
      if (!fromDownload) toast('Hasil ini sudah ada di riwayat');
      return;
    }
    try {
      const rec = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: state.name,
        createdAt: Date.now(),
        color: els.color.value,
        original: await canvasToJpeg(els.before, 0.85),
        result: blob,
      };
      await History.put(rec);
      await History.prune(HISTORY_MAX);
      state.savedKey = key;
      toast(fromDownload ? 'Foto diunduh dan disimpan ke riwayat' : 'Disimpan ke riwayat');
      renderHistory();
    } catch (e) {
      toast(fromDownload ? 'Foto diunduh. Riwayat tidak tersedia di browser ini.' : 'Riwayat tidak tersedia di browser ini.');
    }
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }

  function historyCard(rec, fmt) {
    const card = el('article', 'h-card');
    const thumbs = el('div', 'h-thumbs');
    for (const [blob, label, tagCls] of [[rec.original, 'Asli', 'tag tag-l'], [rec.result, 'Hasil', 'tag tag-r red']]) {
      const wrap = el('div', 'h-img');
      const img = el('img');
      const url = URL.createObjectURL(blob);
      state.historyUrls.push(url);
      img.src = url;
      img.alt = `${label}: ${rec.name}`;
      img.loading = 'lazy';
      wrap.append(img, el('span', tagCls, label));
      thumbs.appendChild(wrap);
    }
    const meta = el('div', 'h-meta');
    meta.append(
      el('strong', '', rec.name),
      el('small', '', `${fmt.format(new Date(rec.createdAt))} · ${Math.max(1, Math.round(rec.result.size / 1024))} KB`),
    );
    const actions = el('div', 'h-actions');
    const dl = el('button', 'btn primary sm', 'Unduh');
    dl.type = 'button';
    dl.addEventListener('click', () => downloadBlob(rec.result, `${rec.name}-latar-merah.jpg`));
    const del = el('button', 'btn ghost sm', 'Hapus');
    del.type = 'button';
    del.addEventListener('click', async () => {
      try { await History.remove(rec.id); } catch (e) { /* ignore */ }
      if (state.savedKey) state.savedKey = null;
      renderHistory();
      toast('Dihapus dari riwayat');
    });
    actions.append(dl, del);
    card.append(thumbs, meta, actions);
    return card;
  }

  async function renderHistory() {
    let list;
    try { list = await History.all(); }
    catch (e) {
      els.historyNote.textContent = 'Riwayat tidak tersedia di browser ini (penyimpanan lokal diblokir atau mode privat).';
      return;
    }
    state.historyUrls.forEach((u) => URL.revokeObjectURL(u));
    state.historyUrls = [];
    els.historyGrid.textContent = '';
    const fmt = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
    for (const rec of list) els.historyGrid.appendChild(historyCard(rec, fmt));
    els.historyEmpty.hidden = list.length > 0;
    els.historyClear.hidden = list.length === 0;
    els.historyCount.textContent = list.length ? `· ${list.length} foto` : '';
    els.historyBadge.hidden = list.length === 0;
    els.historyBadge.textContent = String(list.length);
  }

  els.historyClear.addEventListener('click', async () => {
    if (!window.confirm('Hapus semua riwayat konversi di browser ini?')) return;
    try { await History.clear(); } catch (e) { /* ignore */ }
    state.savedKey = null;
    renderHistory();
    toast('Riwayat dihapus');
  });

  // ---- download / save ------------------------------------------------------

  els.download.addEventListener('click', async () => {
    let blob;
    try { blob = await resultJpeg(); }
    catch (e) { showError('Gagal membuat file JPG.'); return; }
    downloadBlob(blob, `${state.name}-latar-merah.jpg`);
    saveToHistory(blob, true);
  });

  els.save.addEventListener('click', async () => {
    try { saveToHistory(await resultJpeg(), false); }
    catch (e) { showError('Gagal membuat file JPG.'); }
  });

  // ---- before/after compare slider -----------------------------------------

  function setupCompare(root) {
    const range = root.querySelector('input[type=range]');
    const set = (v) => {
      v = Math.max(0, Math.min(100, v));
      range.value = String(Math.round(v));
      root.style.setProperty('--pos', v + '%');
    };
    const fromEvent = (e) => {
      const r = root.getBoundingClientRect();
      set(((e.clientX - r.left) / r.width) * 100);
    };
    let dragging = false;
    root.addEventListener('pointerdown', (e) => {
      dragging = true;
      root.setPointerCapture(e.pointerId);
      fromEvent(e);
    });
    root.addEventListener('pointermove', (e) => { if (dragging) fromEvent(e); });
    const stop = () => { dragging = false; };
    root.addEventListener('pointerup', stop);
    root.addEventListener('pointercancel', stop);
    range.addEventListener('input', () => set(Number(range.value)));
    set(Number(range.value));
  }

  // ---- examples -------------------------------------------------------------

  function buildExamples() {
    const cards = ExamplePhotos.list.map((ex) => {
      const card = el('article', 'card ex-card');
      const thumbs = el('div', 'ex-thumbs');
      const mk = (label, tagCls) => {
        const wrap = el('div', 'ex-img');
        const c = el('canvas');
        c.width = W; c.height = H;
        c.setAttribute('aria-label', `${label}: ${ex.label}`);
        wrap.append(c, el('span', tagCls, label));
        return [wrap, c];
      };
      const [bw, bc] = mk('Sebelum', 'tag tag-l');
      const [aw, ac] = mk('Sesudah', 'tag tag-r red');
      const arrow = el('span', 'arrow');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>';
      thumbs.append(bw, arrow, aw);
      const body = el('div', 'ex-body');
      const btn = el('button', 'btn ghost sm', 'Coba di editor');
      btn.type = 'button';
      btn.addEventListener('click', () => loadSource(ExamplePhotos.render(ex.id), `Contoh: ${ex.label}`));
      body.append(el('h3', '', ex.label), el('p', '', ex.desc), btn);
      card.append(thumbs, body);
      els.examples.appendChild(card);
      return { ex, bc, ac };
    });

    // Convert one example per tick so the page stays responsive.
    let i = 0;
    const step = () => {
      if (i >= cards.length) return;
      const { ex, bc, ac } = cards[i];
      const src = ExamplePhotos.render(ex.id);
      const res = convertCanvas(src);
      bc.getContext('2d').drawImage(src, 0, 0);
      ac.getContext('2d').drawImage(res, 0, 0);
      if (i === 0) {
        els.demoBefore.getContext('2d').drawImage(src, 0, 0);
        els.demoAfter.getContext('2d').drawImage(res, 0, 0);
      }
      i++;
      setTimeout(step, 16);
    };
    setTimeout(step, 0);
  }

  // ---- init -----------------------------------------------------------------

  syncOutputs();
  markSwatch();
  setupCompare(els.demoCompare);
  buildExamples();
  renderHistory();
})();
