(function () {
  'use strict';
  const { TARGET_W: W, TARGET_H: H, TARGET_DPI: DPI } = BGCore;
  const $ = (id) => document.getElementById(id);

  const els = {
    drop: $('drop'), file: $('file'), error: $('error'), workspace: $('workspace'),
    before: $('before'), after: $('after'),
    color: $('color'), detected: $('detected'), autoBg: $('autoBg'),
    tol: $('tol'), shrink: $('shrink'), feather: $('feather'),
    zoom: $('zoom'), posX: $('posX'), posY: $('posY'),
    download: $('download'), info: $('info'),
    presetBright: $('presetBright'), presetDark: $('presetDark'),
    method: $('method'), methodUsed: $('methodUsed'),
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
    rafCrop: 0,
    rafRender: 0,
  };

  function showError(msg) {
    els.error.textContent = msg || '';
    els.error.hidden = !msg;
  }

  function hexToRgb(hex) {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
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
    const base = Math.max(W / iw, H / ih);
    const scale = base * zoom;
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
      const nc = next.getContext('2d');
      nc.imageSmoothingQuality = 'high';
      nc.drawImage(cur, 0, 0, next.width, next.height);
      cur = next;
    }

    bctx.imageSmoothingQuality = 'high';
    bctx.clearRect(0, 0, W, H);
    bctx.drawImage(cur, 0, 0, W, H);
    state.srcData = bctx.getImageData(0, 0, W, H);
    state.ycc = BGCore.toYCC(state.srcData.data, W * H);
    if (!state.manualRef) state.ref = BGCore.estimateBackground(state.srcData.data, W, H);
    updateSwatch();
  }

  function updateSwatch() {
    const [r, g, b] = state.ref.rgb.map(Math.round);
    els.detected.style.background = `rgb(${r},${g},${b})`;
    els.detected.title = `rgb(${r}, ${g}, ${b})`;
  }

  // ---- rendering ------------------------------------------------------------

  function render() {
    if (!state.srcData) return;
    const tol = Number(els.tol.value);
    const { mask, method } = BGCore.segment(state.srcData.data, state.ycc, W, H, {
      mode: els.method.value,
      tol,
      manualRef: state.manualRef ? state.ref : null,
    });
    els.methodUsed.textContent = {
      simple: 'Dipakai: Kontras (metode awal)',
      edge: 'Dipakai: Latar mirip baju (deteksi garis tepi)',
      both: 'Dipakai: Kontras + pelengkap garis tepi',
    }[method];
    const alpha = BGCore.buildAlpha(mask, W, H, Number(els.shrink.value), Number(els.feather.value));
    const out = actx.createImageData(W, H);
    BGCore.composite(state.srcData.data, alpha, hexToRgb(els.color.value), out.data);
    actx.putImageData(out, 0, 0);
    els.download.disabled = false;
    els.info.textContent = `${W} × ${H} px · ${DPI} DPI · JPG`;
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

  const outputs = [
    ['tol', ''], ['shrink', ' px'], ['feather', ' px'],
    ['zoom', '%'], ['posX', '%'], ['posY', '%'],
  ];
  function syncOutputs() {
    for (const [id, unit] of outputs) $(id + 'Out').textContent = els[id].value + unit;
  }
  syncOutputs();

  for (const id of ['tol', 'shrink', 'feather']) {
    els[id].addEventListener('input', () => { syncOutputs(); scheduleRender(); });
  }
  for (const id of ['zoom', 'posX', 'posY']) {
    els[id].addEventListener('input', () => { syncOutputs(); scheduleCrop(); });
  }
  els.color.addEventListener('input', scheduleRender);
  els.method.addEventListener('change', scheduleRender);
  els.presetBright.addEventListener('click', () => { els.color.value = '#ff0000'; scheduleRender(); });
  els.presetDark.addEventListener('click', () => { els.color.value = '#b00000'; scheduleRender(); });

  els.autoBg.addEventListener('click', () => {
    if (!state.srcData) return;
    state.manualRef = false;
    state.ref = BGCore.estimateBackground(state.srcData.data, W, H);
    updateSwatch();
    scheduleRender();
  });

  // Click on the original: average a 5x5 patch as the backdrop colour.
  els.before.addEventListener('click', (ev) => {
    if (!state.srcData) return;
    const rect = els.before.getBoundingClientRect();
    const cx = Math.round(((ev.clientX - rect.left) / rect.width) * W);
    const cy = Math.round(((ev.clientY - rect.top) / rect.height) * H);
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.max(0, cy - 2); y <= Math.min(H - 1, cy + 2); y++) {
      for (let x = Math.max(0, cx - 2); x <= Math.min(W - 1, cx + 2); x++) {
        const p = (y * W + x) * 4;
        r += state.srcData.data[p]; g += state.srcData.data[p + 1]; b += state.srcData.data[p + 2];
        n++;
      }
    }
    state.manualRef = true;
    state.ref = BGCore.refFromRgb(r / n, g / n, b / n);
    updateSwatch();
    scheduleRender();
  });

  // ---- file input -----------------------------------------------------------

  async function handleFile(file) {
    showError('');
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      showError('Format tidak didukung. Gunakan JPG, PNG, atau WebP.');
      return;
    }
    try {
      state.bitmap = await decode(file);
    } catch (e) {
      showError('Foto tidak dapat dibuka. Coba file lain.');
      return;
    }
    state.name = file.name.replace(/\.[^.]+$/, '') || 'foto';
    state.manualRef = false;
    els.zoom.value = 100; els.posX.value = 50; els.posY.value = 50;
    syncOutputs();
    els.workspace.hidden = false;
    cropToTarget();
    render();
  }

  els.file.addEventListener('change', () => handleFile(els.file.files[0]));
  els.drop.addEventListener('dragover', (e) => { e.preventDefault(); els.drop.classList.add('over'); });
  els.drop.addEventListener('dragleave', () => els.drop.classList.remove('over'));
  els.drop.addEventListener('drop', (e) => {
    e.preventDefault();
    els.drop.classList.remove('over');
    handleFile(e.dataTransfer.files[0]);
  });

  // ---- download -------------------------------------------------------------

  els.download.addEventListener('click', async () => {
    const blob = await new Promise((res) => els.after.toBlob(res, 'image/jpeg', 0.95));
    if (!blob) { showError('Gagal membuat file JPG.'); return; }
    const bytes = BGCore.setJpegDpi(new Uint8Array(await blob.arrayBuffer()), DPI);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.name}-latar-merah.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
})();
