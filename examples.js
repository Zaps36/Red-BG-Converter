/*
 * Example portraits drawn on a canvas (no external images, no licensing
 * issues). Each one mimics a typical graduation photo situation so users can
 * see before → after without uploading anything.
 */
(function (root) {
  'use strict';

  const W = 472;
  const H = 709;
  const hasFilter = typeof CanvasRenderingContext2D !== 'undefined' &&
    'filter' in CanvasRenderingContext2D.prototype;

  const LIST = [
    {
      id: 'biru',
      label: 'Latar biru studio',
      desc: 'Jas gelap di latar biru. Orang kontras dengan latar, jadi metode Kontras langsung bekerja.',
      bg: ['#4b8be0', '#1f4f98'], skin: ['#f0c9a8', '#d49b77'], hair: '#1b1717',
      hairStyle: 'short', outfit: 'jacket', cloth: '#1e2430', shirt: '#f4f4f4', tie: '#2d4373',
    },
    {
      id: 'abu',
      label: 'Latar abu-abu, kemeja putih',
      desc: 'Latar mirip warna baju. Situs otomatis beralih ke deteksi garis tepi agar kemeja tidak ikut merah.',
      bg: ['#f4f4f4', '#c6c6ca'], skin: ['#f1cdb4', '#d6a585'], hair: '#141313',
      hairStyle: 'short', outfit: 'shirt', cloth: '#f7f7f7', shirt: '#ffffff', tie: '#5d93db',
    },
    {
      id: 'kuning',
      label: 'Latar kuning, rambut pirang',
      desc: 'Pojok latar lebih gelap dan rambut mirip warna latar. Rambut dan wajah tetap dilindungi.',
      bg: ['#f5d43f', '#c49812'], skin: ['#f3cfb9', '#d9a487'], hair: '#c49a60',
      hairStyle: 'long', outfit: 'blouse', cloth: '#e9d0c7',
    },
  ];

  function backdrop(x, p) {
    const g = x.createRadialGradient(W * 0.5, H * 0.34, 40, W * 0.5, H * 0.42, H * 0.8);
    g.addColorStop(0, p.bg[0]);
    g.addColorStop(1, p.bg[1]);
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    if (hasFilter) { // soft cast shadow behind the person
      x.save();
      x.filter = 'blur(24px)';
      x.fillStyle = 'rgba(0,0,0,0.13)';
      x.beginPath();
      x.ellipse(W * 0.54, H * 0.8, 225, 235, 0, 0, Math.PI * 2);
      x.fill();
      x.restore();
    }
  }

  function bodyPath(x) {
    x.beginPath();
    x.moveTo(18, H);
    x.bezierCurveTo(26, 500, 80, 440, 176, 418);
    x.lineTo(296, 418);
    x.bezierCurveTo(392, 440, 446, 500, 454, H);
    x.closePath();
  }

  function longHairBack(x, p) {
    x.fillStyle = p.hair;
    x.beginPath();
    x.moveTo(150, 250);
    x.bezierCurveTo(140, 140, 200, 118, 236, 118);
    x.bezierCurveTo(272, 118, 334, 140, 322, 250);
    x.bezierCurveTo(330, 330, 332, 400, 316, 452);
    x.lineTo(156, 452);
    x.bezierCurveTo(140, 400, 142, 330, 150, 250);
    x.fill();
  }

  function neck(x, p) {
    const g = x.createLinearGradient(0, 300, 0, 440);
    g.addColorStop(0, p.skin[1]);
    g.addColorStop(0.35, p.skin[0]);
    g.addColorStop(1, p.skin[0]);
    x.fillStyle = g;
    x.fillRect(208, 300, 56, 140);
  }

  function outfit(x, p) {
    bodyPath(x);
    x.fillStyle = p.cloth;
    x.fill();
    // shading towards the sides of the body
    const shade = p.outfit === 'jacket' ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.09)';
    const g = x.createLinearGradient(18, 0, 454, 0);
    g.addColorStop(0, shade);
    g.addColorStop(0.18, 'rgba(0,0,0,0)');
    g.addColorStop(0.82, 'rgba(0,0,0,0)');
    g.addColorStop(1, shade);
    bodyPath(x);
    x.fillStyle = g;
    x.fill();

    if (p.outfit === 'blouse') {
      // scoop neckline and soft fabric folds
      x.fillStyle = p.skin[0];
      x.beginPath();
      x.ellipse(236, 418, 54, 28, 0, 0, Math.PI);
      x.fill();
      x.strokeStyle = 'rgba(120,80,70,0.13)';
      x.lineWidth = 3;
      for (const [a, b, c, d] of [[150, 480, 170, 640], [322, 470, 302, 650], [236, 520, 252, 700]]) {
        x.beginPath();
        x.moveTo(a, b);
        x.quadraticCurveTo((a + c) / 2 + 12, (b + d) / 2, c, d);
        x.stroke();
      }
      return;
    }

    if (p.outfit === 'jacket') {
      x.fillStyle = p.shirt; // shirt visible in the V of the jacket
      x.beginPath();
      x.moveTo(196, 414); x.lineTo(276, 414); x.lineTo(236, 590);
      x.closePath();
      x.fill();
      x.fillStyle = 'rgba(255,255,255,0.07)'; // lapels
      x.beginPath();
      x.moveTo(176, 420); x.lineTo(200, 414); x.lineTo(236, 590); x.lineTo(204, 560);
      x.closePath();
      x.fill();
      x.beginPath();
      x.moveTo(296, 420); x.lineTo(272, 414); x.lineTo(236, 590); x.lineTo(268, 560);
      x.closePath();
      x.fill();
      x.strokeStyle = 'rgba(0,0,0,0.4)';
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(200, 414); x.lineTo(236, 590); x.lineTo(272, 414);
      x.stroke();
      x.fillStyle = '#0d1018';
      for (const yy of [624, 672]) { x.beginPath(); x.arc(236, yy, 5, 0, Math.PI * 2); x.fill(); }
    } else {
      x.strokeStyle = 'rgba(0,0,0,0.08)'; // placket, buttons, pocket
      x.lineWidth = 2;
      x.beginPath(); x.moveTo(236, 450); x.lineTo(236, H); x.stroke();
      x.fillStyle = '#dcdcdc';
      for (const yy of [612, 662]) { x.beginPath(); x.arc(236, yy, 4, 0, Math.PI * 2); x.fill(); }
      x.strokeStyle = 'rgba(0,0,0,0.07)';
      x.strokeRect(292, 500, 56, 60);
    }

    // collar
    x.fillStyle = p.shirt;
    x.strokeStyle = 'rgba(0,0,0,0.12)';
    x.lineWidth = 1.5;
    x.beginPath();
    x.moveTo(204, 396); x.lineTo(236, 430); x.lineTo(214, 452); x.lineTo(196, 414);
    x.closePath(); x.fill(); x.stroke();
    x.beginPath();
    x.moveTo(268, 396); x.lineTo(236, 430); x.lineTo(258, 452); x.lineTo(276, 414);
    x.closePath(); x.fill(); x.stroke();

    // tie
    x.fillStyle = p.tie;
    x.beginPath();
    x.moveTo(228, 428); x.lineTo(244, 428); x.lineTo(248, 447); x.lineTo(224, 447);
    x.closePath(); x.fill();
    x.beginPath();
    x.moveTo(226, 447); x.lineTo(246, 447); x.lineTo(256, 570); x.lineTo(236, 596); x.lineTo(216, 570);
    x.closePath(); x.fill();
    x.fillStyle = 'rgba(0,0,0,0.18)';
    x.fillRect(224, 445, 24, 3);
  }

  function head(x, p) {
    x.fillStyle = p.skin[1]; // ears
    x.beginPath(); x.ellipse(170, 268, 12, 22, 0, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(302, 268, 12, 22, 0, 0, Math.PI * 2); x.fill();

    const g = x.createRadialGradient(226, 236, 10, 236, 262, 100);
    g.addColorStop(0, p.skin[0]);
    g.addColorStop(1, p.skin[1]);
    x.fillStyle = g;
    x.beginPath(); x.ellipse(236, 258, 66, 86, 0, 0, Math.PI * 2); x.fill();

    x.fillStyle = '#2b1d17'; // eyes
    x.beginPath(); x.ellipse(212, 262, 6, 4.5, 0, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(260, 262, 6, 4.5, 0, 0, Math.PI * 2); x.fill();
    x.lineCap = 'round';
    x.strokeStyle = 'rgba(40,25,20,0.7)'; // brows
    x.lineWidth = 3;
    x.beginPath(); x.moveTo(199, 246); x.quadraticCurveTo(212, 239, 224, 245); x.stroke();
    x.beginPath(); x.moveTo(248, 245); x.quadraticCurveTo(260, 239, 273, 246); x.stroke();
    x.strokeStyle = 'rgba(150,90,70,0.45)'; // nose
    x.lineWidth = 2.5;
    x.beginPath(); x.moveTo(236, 272); x.quadraticCurveTo(230, 290, 239, 294); x.stroke();
    x.strokeStyle = '#b5615a'; // smile
    x.lineWidth = 3.5;
    x.beginPath(); x.moveTo(216, 312); x.quadraticCurveTo(236, 326, 256, 312); x.stroke();
  }

  function hairFront(x, p) {
    x.fillStyle = p.hair;
    x.beginPath();
    if (p.hairStyle === 'short') {
      x.moveTo(168, 268);
      x.bezierCurveTo(150, 160, 210, 150, 236, 150);
      x.bezierCurveTo(268, 150, 324, 162, 304, 268);
      x.bezierCurveTo(300, 222, 286, 206, 250, 204);
      x.bezierCurveTo(226, 214, 196, 206, 182, 222);
      x.bezierCurveTo(172, 236, 170, 252, 168, 268);
    } else {
      x.moveTo(170, 300);
      x.bezierCurveTo(150, 170, 210, 156, 240, 158);
      x.bezierCurveTo(290, 160, 322, 190, 304, 300);
      x.bezierCurveTo(300, 240, 284, 214, 256, 206);
      x.bezierCurveTo(228, 226, 196, 226, 184, 250);
      x.bezierCurveTo(178, 266, 174, 282, 170, 300);
    }
    x.fill();
  }

  // Fixed-seed sensor grain, so examples look like photos and stay identical.
  function grain(ctx, amount) {
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    let s = 7;
    for (let i = 0; i < d.length; i += 4) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const n = ((s >>> 24) / 255 - 0.5) * amount;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    ctx.putImageData(img, 0, 0);
  }

  function render(id) {
    const p = LIST.find((e) => e.id === id) || LIST[0];
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d');
    backdrop(x, p);
    if (p.hairStyle === 'long') longHairBack(x, p);
    neck(x, p);
    outfit(x, p);
    head(x, p);
    hairFront(x, p);

    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const o = out.getContext('2d', { willReadFrequently: true });
    if (hasFilter) o.filter = 'blur(0.7px)'; // lens softness
    o.drawImage(c, 0, 0);
    if (hasFilter) o.filter = 'none';
    grain(o, 7);
    return out;
  }

  root.ExamplePhotos = {
    list: LIST.map(({ id, label, desc }) => ({ id, label, desc })),
    render,
  };
})(typeof self !== 'undefined' ? self : this);
