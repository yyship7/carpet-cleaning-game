/* 洗地毯 — procedural carpet patterns & dirt maps.
 * Classic script, attaches ONE global: window.CarpetPatterns
 * Canvas 2D only, no external assets. All designs are original. */
(function () {
  'use strict';

  // ---------------------------------------------------------------- utils
  function mulberry32(a) {
    a = a >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashSeed(seed, salt) {
    var h = (seed | 0) ^ Math.imul(salt | 0, 0x9E3779B1);
    h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
    h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
    return (h ^ (h >>> 16)) >>> 0;
  }
  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function hex(c) {
    var n = parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgb(a) {
    return 'rgb(' + (a[0] | 0) + ',' + (a[1] | 0) + ',' + (a[2] | 0) + ')';
  }
  function mix(c1, c2, t) {
    var a = hex(c1), b = hex(c2);
    return rgb([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }
  function shade(c, t) { return t >= 0 ? mix(c, '#ffffff', t) : mix(c, '#000000', -t); }
  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length]; }
  var TAU = Math.PI * 2;

  // ---------------------------------------------------------------- drawing helpers
  function frame(ctx, R, inset, width, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.rect(R.x + inset, R.y + inset, R.w - 2 * inset, R.h - 2 * inset);
    ctx.rect(R.x + inset + width, R.y + inset + width, R.w - 2 * (inset + width), R.h - 2 * (inset + width));
    ctx.fill('evenodd');
  }
  function inner(R, d) { return { x: R.x + d, y: R.y + d, w: R.w - 2 * d, h: R.h - 2 * d }; }
  // Place items evenly along the centre line of a frame band. fn(x, y, angle, index)
  function alongFrame(R, inset, width, spacing, fn, skipCorners) {
    var x0 = R.x + inset + width / 2, y0 = R.y + inset + width / 2;
    var x1 = R.x + R.w - inset - width / 2, y1 = R.y + R.h - inset - width / 2;
    var lw = x1 - x0, lh = y1 - y0;
    var nx = Math.max(1, Math.round(lw / spacing)), ny = Math.max(1, Math.round(lh / spacing));
    var i, k = 0, st = skipCorners ? 1 : 0;
    for (i = st; i < nx + (skipCorners ? 0 : 0); i++) {
      var t = (i + (skipCorners ? 0 : 0.5)) / nx;
      if (skipCorners && i === 0) continue;
      fn(x0 + lw * t, y0, 0, k++);
      fn(x1 - lw * t, y1, Math.PI, k++);
    }
    for (i = st; i < ny; i++) {
      var u = (i + (skipCorners ? 0 : 0.5)) / ny;
      if (skipCorners && i === 0) continue;
      fn(x1, y0 + lh * u, Math.PI / 2, k++);
      fn(x0, y1 - lh * u, -Math.PI / 2, k++);
    }
  }
  function corners(R, inset, width, fn) {
    var x0 = R.x + inset + width / 2, y0 = R.y + inset + width / 2;
    var x1 = R.x + R.w - inset - width / 2, y1 = R.y + R.h - inset - width / 2;
    fn(x0, y0); fn(x1, y0); fn(x0, y1); fn(x1, y1);
  }
  function mirror4(ctx, cx, cy, fn) {
    for (var sx = -1; sx <= 1; sx += 2) for (var sy = -1; sy <= 1; sy += 2) {
      ctx.save(); ctx.translate(cx, cy); ctx.scale(sx, sy); fn(); ctx.restore();
    }
  }
  function circle(ctx, x, y, r, col) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, Math.max(0.3, r), 0, TAU); ctx.fill();
  }
  function flower(ctx, x, y, r, petals, cp, cc, rot) {
    ctx.fillStyle = cp;
    ctx.beginPath();
    for (var i = 0; i < petals; i++) {
      var a = (rot || 0) + i * TAU / petals;
      ctx.moveTo(x, y);
      ctx.ellipse(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.48, r * 0.24, a, 0, TAU);
    }
    ctx.fill();
    circle(ctx, x, y, r * 0.3, cc);
  }
  function leaf(ctx, x, y, len, wid, ang, col, rib) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len * 0.5, -wid, len, 0);
    ctx.quadraticCurveTo(len * 0.5, wid, 0, 0);
    ctx.fill();
    if (rib) {
      ctx.strokeStyle = rib; ctx.lineWidth = Math.max(0.6, wid * 0.12);
      ctx.beginPath(); ctx.moveTo(len * 0.05, 0); ctx.lineTo(len * 0.9, 0); ctx.stroke();
    }
    ctx.restore();
  }
  function star(ctx, x, y, r, n, inner, col, rot) {
    ctx.fillStyle = col;
    ctx.beginPath();
    for (var i = 0; i < n * 2; i++) {
      var a = (rot || -Math.PI / 2) + i * Math.PI / n;
      var rr = i % 2 ? r * inner : r;
      var px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath(); ctx.fill();
  }
  function lobed(ctx, cx, cy, rx, ry, n, amp, col, phase) {
    ctx.fillStyle = col;
    ctx.beginPath();
    var steps = 160;
    for (var i = 0; i <= steps; i++) {
      var a = i / steps * TAU;
      var k = 1 + amp * Math.pow(Math.abs(Math.cos((a + (phase || 0)) * n / 2)), 0.6);
      var px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath(); ctx.fill();
  }
  function diamond(ctx, x, y, rx, ry, col) {
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(x, y - ry); ctx.lineTo(x + rx, y); ctx.lineTo(x, y + ry); ctx.lineTo(x - rx, y); ctx.closePath(); ctx.fill();
  }
  function steppedDiamond(ctx, cx, cy, u, layers, cols) {
    // nested stepped diamonds (kilim style); cols cycled from outside in
    for (var l = layers; l >= 0; l--) {
      ctx.fillStyle = cols[(layers - l) % cols.length];
      ctx.beginPath();
      for (var j = -l; j <= l; j++) {
        var hw = (l - Math.abs(j)) * u + u * 0.5;
        ctx.rect(Math.round(cx - hw), Math.round(cy + j * u - u * 0.5), Math.round(hw * 2), Math.ceil(u) + 0.5);
      }
      ctx.fill();
    }
  }
  function zigzagBand(ctx, x, y, w, h, period, col) {
    ctx.fillStyle = col;
    ctx.beginPath();
    var n = Math.max(1, Math.round(w / period)), p = w / n;
    ctx.moveTo(x, y + h);
    for (var i = 0; i < n; i++) { ctx.lineTo(x + p * (i + 0.5), y); ctx.lineTo(x + p * (i + 1), y + h); }
    ctx.closePath(); ctx.fill();
  }

  // ---------------------------------------------------------------- designs
  // Each design: draw(ctx, R, rng, s) where R = rug body rect, s = scale (R.w/360)

  function drawPersian(ctx, R, rng, s) {
    var P = pick(rng, [
      { field: '#b0172b', border: '#15296a', medal: '#15296a', acc: '#f2b42a', iv: '#f8f0da', g: '#1c8c74', b: '#3c92d6' },
      { field: '#15306e', border: '#b5192f', medal: '#b5192f', acc: '#f3c24e', iv: '#f7efdc', g: '#2a9d8f', b: '#5fb3e6' },
      { field: '#0e6d6d', border: '#1b2a5e', medal: '#c8202f', acc: '#f4b223', iv: '#f8f2df', g: '#8cc63f', b: '#ef7b21' },
      { field: '#f3e6c6', border: '#1d3a8a', medal: '#1d3a8a', acc: '#d4252f', iv: '#fff8e6', g: '#2e8b57', b: '#f0a020' },
      { field: '#1d4f91', border: '#0f2347', medal: '#e2a32b', acc: '#e63b2e', iv: '#f9f2df', g: '#27a37a', b: '#7cc9f0' }
    ]);
    ctx.fillStyle = P.border; ctx.fillRect(R.x, R.y, R.w, R.h);
    // outer guard
    frame(ctx, R, 5 * s, 7 * s, P.iv);
    alongFrame(R, 5 * s, 7 * s, 12 * s, function (x, y) { circle(ctx, x, y, 2 * s, P.acc); });
    // main border band
    var bi = 12 * s, bw = 36 * s;
    frame(ctx, R, bi, bw, P.border);
    // vine
    alongFrame(R, bi, bw, 30 * s, function (x, y, a, k) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(a);
      leaf(ctx, -4 * s, 0, 13 * s, 5 * s, -2.5, P.g, null);
      leaf(ctx, 4 * s, 0, 13 * s, 5 * s, -0.6, P.g, null);
      ctx.restore();
      flower(ctx, x, y, 11 * s, 8, k % 2 ? P.iv : P.acc, k % 2 ? P.acc : P.field);
      circle(ctx, x, y, 2.2 * s, P.iv);
    });
    corners(R, bi, bw, function (x, y) {
      star(ctx, x, y, 15 * s, 8, 0.55, P.acc); flower(ctx, x, y, 9 * s, 6, P.field, P.iv);
    });
    // inner guard
    frame(ctx, R, bi + bw, 6 * s, P.acc);
    alongFrame(R, bi + bw, 6 * s, 9 * s, function (x, y, a) { diamond(ctx, x, y, 2.2 * s, 2.2 * s, P.border); });
    frame(ctx, R, bi + bw + 6 * s, 2.5 * s, P.iv);
    var F = inner(R, bi + bw + 8.5 * s);
    ctx.fillStyle = P.field; ctx.fillRect(F.x, F.y, F.w, F.h);
    ctx.save(); ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
    var cx = F.x + F.w / 2, cy = F.y + F.h / 2;
    // field scatter (symmetric)
    var gx = 6, gy = Math.round(gx * F.h / F.w);
    for (var j = 0; j <= gy; j++) for (var i = 0; i <= gx; i++) {
      var px = F.x + F.w * i / gx, py = F.y + F.h * j / gy;
      var off = (j % 2) ? F.w / gx / 2 : 0;
      px += off;
      var dx = (px - cx) / (F.w * 0.36), dy = (py - cy) / (F.h * 0.28);
      if (dx * dx + dy * dy < 1.15) continue;
      flower(ctx, px, py, 7 * s, 6, (i + j) % 2 ? P.iv : P.acc, P.b);
      for (var q = 0; q < 4; q++) leaf(ctx, px, py, 9 * s, 3 * s, q * Math.PI / 2 + Math.PI / 4, P.g, null);
      flower(ctx, px, py, 7 * s, 6, (i + j) % 2 ? P.iv : P.acc, P.b);
    }
    // arabesque vines (mirrored)
    mirror4(ctx, cx, cy, function () {
      ctx.strokeStyle = P.acc; ctx.lineWidth = 2.4 * s; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(F.w * 0.08, F.h * 0.2);
      ctx.bezierCurveTo(F.w * 0.32, F.h * 0.18, F.w * 0.18, F.h * 0.36, F.w * 0.38, F.h * 0.4);
      ctx.stroke();
      flower(ctx, F.w * 0.38, F.h * 0.4, 8 * s, 5, P.iv, P.medal);
      leaf(ctx, F.w * 0.22, F.h * 0.27, 14 * s, 5 * s, 0.4, P.g, P.iv);
    });
    // corner quarter-medallions
    [[F.x, F.y], [F.x + F.w, F.y], [F.x, F.y + F.h], [F.x + F.w, F.y + F.h]].forEach(function (c) {
      lobed(ctx, c[0], c[1], F.w * 0.27, F.w * 0.27, 12, 0.12, P.iv);
      lobed(ctx, c[0], c[1], F.w * 0.24, F.w * 0.24, 12, 0.12, P.medal);
      lobed(ctx, c[0], c[1], F.w * 0.15, F.w * 0.15, 8, 0.15, P.acc);
      flower(ctx, c[0], c[1], F.w * 0.09, 8, P.iv, P.field);
    });
    // pendants
    for (var sy = -1; sy <= 1; sy += 2) {
      var py2 = cy + sy * F.h * 0.33;
      diamond(ctx, cx, py2, F.w * 0.09, F.w * 0.12, P.iv);
      diamond(ctx, cx, py2, F.w * 0.07, F.w * 0.1, P.medal);
      flower(ctx, cx, py2, F.w * 0.05, 6, P.acc, P.iv);
    }
    // central medallion
    var mr = F.w * 0.34, my = mr * 1.38;
    lobed(ctx, cx, cy, mr * 1.04, my * 1.04, 16, 0.1, P.iv);
    lobed(ctx, cx, cy, mr, my, 16, 0.1, P.medal);
    lobed(ctx, cx, cy, mr * 0.74, my * 0.74, 12, 0.12, P.iv);
    lobed(ctx, cx, cy, mr * 0.69, my * 0.69, 12, 0.12, P.field);
    for (var lf = 0; lf < 16; lf++) {
      var la = lf * TAU / 16;
      leaf(ctx, cx + Math.cos(la) * mr * 0.36, cy + Math.sin(la) * my * 0.36, mr * 0.26, mr * 0.07, la, P.g, null);
    }
    lobed(ctx, cx, cy, mr * 0.47, my * 0.47, 8, 0.18, P.border);
    for (var a = 0; a < 12; a++) {
      var an = a * TAU / 12;
      flower(ctx, cx + Math.cos(an) * mr * 0.52, cy + Math.sin(an) * my * 0.52, 6 * s, 6, P.acc, P.iv);
    }
    star(ctx, cx, cy, mr * 0.42, 8, 0.62, P.acc, 0);
    star(ctx, cx, cy, mr * 0.34, 8, 0.62, P.medal, Math.PI / 8);
    flower(ctx, cx, cy, mr * 0.26, 8, P.iv, P.acc);
    flower(ctx, cx, cy, mr * 0.13, 6, P.b, P.iv);
    ctx.restore();
  }

  function drawKilim(ctx, R, rng, s) {
    var P = pick(rng, [
      ['#d6452c', '#f5e6c4', '#1f3c88', '#f2b134', '#1a9e8f', '#2b2238'],
      ['#1f5f8b', '#f4e9cf', '#e8562a', '#f6c445', '#2aa876', '#16213e'],
      ['#2b8a74', '#f8efd8', '#e4572e', '#ffc93c', '#3a4fa0', '#1d2b36'],
      ['#f0aa2a', '#fbf1da', '#d1342c', '#21409a', '#13836f', '#2d1f3d'],
      ['#2c3e8f', '#f7eed6', '#f28c28', '#ffd24a', '#e0392b', '#141b3c']
    ]);
    var bg = P[0], cr = P[1], c2 = P[2], c3 = P[3], c4 = P[4], dk = P[5];
    var u = Math.max(2, Math.round(R.w / 60));
    ctx.fillStyle = dk; ctx.fillRect(R.x, R.y, R.w, R.h);
    // border: stripes + zigzag
    frame(ctx, R, 3 * u, 5 * u, cr);
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.rect(R.x + 3 * u, R.y + 3 * u, R.w - 6 * u, R.h - 6 * u); ctx.clip('evenodd');
    ctx.restore();
    // zigzag in border (top/bottom horizontal, left/right vertical)
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x + 3 * u, R.y + 3 * u, R.w - 6 * u, R.h - 6 * u); ctx.rect(R.x + 8 * u, R.y + 8 * u, R.w - 16 * u, R.h - 16 * u); ctx.clip('evenodd');
    var zz = 4 * u;
    zigzagBand(ctx, R.x, R.y + 4 * u, R.w, 3 * u, zz, c2);
    ctx.save(); ctx.translate(R.x + R.w, R.y + R.h); ctx.rotate(Math.PI);
    zigzagBand(ctx, 0, 4 * u, R.w, 3 * u, zz, c2); ctx.restore();
    ctx.save(); ctx.translate(R.x + R.w, R.y); ctx.rotate(Math.PI / 2);
    zigzagBand(ctx, 0, 4 * u, R.h, 3 * u, zz, c2); ctx.restore();
    ctx.save(); ctx.translate(R.x, R.y + R.h); ctx.rotate(-Math.PI / 2);
    zigzagBand(ctx, 0, 4 * u, R.h, 3 * u, zz, c2); ctx.restore();
    ctx.restore();
    frame(ctx, R, 8 * u, u, dk);
    frame(ctx, R, 9 * u, u, c3);
    var F = inner(R, 10 * u);
    ctx.fillStyle = bg; ctx.fillRect(F.x, F.y, F.w, F.h);
    ctx.save(); ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
    var cx = F.x + F.w / 2, cy = F.y + F.h / 2;
    // end bands: sawtooth rows
    for (var sgn = -1; sgn <= 1; sgn += 2) {
      ctx.save(); ctx.translate(cx, cy); ctx.scale(1, sgn); ctx.translate(-cx, -cy);
      var y = F.y;
      ctx.fillStyle = dk; ctx.fillRect(F.x, y, F.w, u * 1.2);
      zigzagBand(ctx, F.x, y + u, F.w, 3 * u, 4 * u, cr);
      ctx.fillStyle = c4; ctx.fillRect(F.x, y + 4 * u, F.w, u);
      for (var i = 0; i < 9; i++) {
        steppedDiamond(ctx, F.x + F.w * (i + 0.5) / 9, y + 8 * u, u * 0.62, 3, [dk, c3, c2, cr]);
      }
      ctx.fillStyle = c4; ctx.fillRect(F.x, y + 12 * u, F.w, u);
      ctx.restore();
    }
    // side columns of small diamonds
    var top = F.y + 15 * u, bot = F.y + F.h - 15 * u;
    for (var side = -1; side <= 1; side += 2) {
      var sx = cx + side * F.w * 0.39;
      var n = Math.round((bot - top) / (9 * u));
      for (var k = 0; k < n; k++) {
        var yy = top + (bot - top) * (k + 0.5) / n;
        steppedDiamond(ctx, sx, yy, u * 0.6, 4, k % 2 ? [cr, c4, dk, c3] : [cr, c2, dk, c3]);
      }
      // vertical zigzag line
      ctx.strokeStyle = cr; ctx.lineWidth = u * 0.8; ctx.lineJoin = 'miter';
      ctx.beginPath();
      var zx = cx + side * F.w * 0.25, steps = Math.round((bot - top) / (3 * u));
      for (var z = 0; z <= steps; z++) {
        var zy = top + (bot - top) * z / steps;
        var px = zx + (z % 2 ? 1.6 * u : -1.6 * u);
        if (z) ctx.lineTo(px, zy); else ctx.moveTo(px, zy);
      }
      ctx.stroke();
    }
    // central large stepped diamonds with hooks
    var cnt = 3, span = bot - top;
    for (var m = 0; m < cnt; m++) {
      var my = top + span * (m + 0.5) / cnt;
      var L = Math.min(Math.floor(F.w * 0.18 / u), Math.floor(span / cnt / 2 / u) - 1);
      var cols = m === 1 ? [dk, cr, c2, c3, c4, cr] : [dk, cr, c4, c3, c2, cr];
      // hooks
      ctx.fillStyle = dk;
      for (var hk = -1; hk <= 1; hk += 2) {
        ctx.fillRect(cx + hk * (L + 1) * u - u / 2, my - u / 2, u, u);
        ctx.fillRect(cx + hk * (L + 2) * u - u / 2, my - 1.5 * u, u, 3 * u);
      }
      steppedDiamond(ctx, cx, my, u, L, cols);
      steppedDiamond(ctx, cx, my, u, 1, [c3, dk]);
    }
    // little crosses scattered between
    for (var t = 0; t < cnt + 1; t++) {
      var ty = top + span * t / cnt;
      for (var sd = -1; sd <= 1; sd += 2) {
        var tx = cx + sd * F.w * 0.13;
        ctx.fillStyle = c3;
        ctx.fillRect(tx - 1.5 * u, ty - u / 2, 3 * u, u); ctx.fillRect(tx - u / 2, ty - 1.5 * u, u, 3 * u);
      }
    }
    ctx.restore();
  }

  function drawNordic(ctx, R, rng, s) {
    var P = pick(rng, [
      { bg: '#f6f1e4', c: ['#1e4b8f', '#e2513a', '#f2b33d', '#2a9d8f', '#123060'] },
      { bg: '#eaf2f6', c: ['#d7263d', '#1b998b', '#f46036', '#2e294e', '#ffc93c'] },
      { bg: '#24345c', c: ['#f4d35e', '#ee964b', '#f6f1e4', '#5fb49c', '#4a90d9'] },
      { bg: '#f7f0dc', c: ['#2d6a4f', '#e76f51', '#264653', '#e9c46a', '#3a86ff'] },
      { bg: '#1f6f78', c: ['#fbf3e0', '#f9c74f', '#f3722c', '#0b3c49', '#90be6d'] }
    ]);
    var C = P.c;
    ctx.fillStyle = P.bg; ctx.fillRect(R.x, R.y, R.w, R.h);
    var cx = R.x + R.w / 2, cy = R.y + R.h / 2;
    // build a half-sequence of rows from edge to centre
    var rows = [], y = 0, half = R.h / 2;
    var kinds = ['thin', 'thick', 'stars', 'thin', 'zig', 'thick', 'dots', 'thin', 'cross', 'thick', 'stars'];
    var ki = Math.floor(rng() * 3);
    while (y < half - 40 * s) {
      var kind = kinds[ki % kinds.length]; ki++;
      var col = C[Math.floor(rng() * C.length)];
      var hgt = kind === 'thin' ? (3 + Math.floor(rng() * 3)) * s : kind === 'thick' ? (14 + rng() * 22) * s : kind === 'stars' ? 34 * s : 18 * s;
      rows.push({ y: y, h: hgt, kind: kind, col: col, col2: C[(C.indexOf(col) + 2) % C.length] });
      y += hgt + (6 + rng() * 10) * s;
    }
    function drawRow(r, sy) {
      var yy = sy > 0 ? R.y + r.y : R.y + R.h - r.y - r.h;
      var mid = yy + r.h / 2;
      if (r.kind === 'thin' || r.kind === 'thick') {
        ctx.fillStyle = r.col; ctx.fillRect(R.x, yy, R.w, r.h);
        if (r.kind === 'thick' && r.h > 22 * s) {
          ctx.fillStyle = r.col2; ctx.fillRect(R.x, mid - 2 * s, R.w, 4 * s);
        }
      } else if (r.kind === 'stars') {
        var n = Math.round(R.w / (46 * s));
        for (var i = 0; i < n; i++) {
          var x = R.x + R.w * (i + 0.5) / n;
          for (var k = 0; k < 8; k++) {
            var a = k * Math.PI / 4;
            ctx.save(); ctx.translate(x, mid); ctx.rotate(a);
            diamond(ctx, r.h * 0.24, 0, r.h * 0.22, r.h * 0.085, i % 2 ? r.col : r.col2);
            ctx.restore();
          }
          circle(ctx, x, mid, r.h * 0.06, P.bg);
          if (i < n - 1) diamond(ctx, R.x + R.w * (i + 1) / n, mid, 3 * s, 3 * s, r.col);
        }
      } else if (r.kind === 'zig') {
        ctx.strokeStyle = r.col; ctx.lineWidth = 4 * s; ctx.lineJoin = 'miter';
        ctx.beginPath();
        var p = 14 * s, nn = Math.ceil(R.w / p);
        for (var z = 0; z <= nn; z++) {
          var zx = R.x + z * R.w / nn, zy = z % 2 ? yy + r.h * 0.15 : yy + r.h * 0.85;
          if (z) ctx.lineTo(zx, zy); else ctx.moveTo(zx, zy);
        }
        ctx.stroke();
      } else if (r.kind === 'dots') {
        var m = Math.round(R.w / (16 * s));
        for (var d = 0; d < m; d++) circle(ctx, R.x + R.w * (d + 0.5) / m, mid, r.h * 0.24, d % 2 ? r.col : r.col2);
      } else if (r.kind === 'cross') {
        var q = Math.round(R.w / (24 * s)), u = r.h * 0.2;
        ctx.fillStyle = r.col;
        for (var c = 0; c < q; c++) {
          var x2 = R.x + R.w * (c + 0.5) / q;
          ctx.fillRect(x2 - u * 2, mid - u / 2, u * 4, u); ctx.fillRect(x2 - u / 2, mid - u * 2, u, u * 4);
        }
      }
    }
    rows.forEach(function (r) { drawRow(r, 1); drawRow(r, -1); });
    // central panel: large nordic star
    var lastY = rows.length ? rows[rows.length - 1].y + rows[rows.length - 1].h : 0;
    var ph = Math.max(40 * s, R.h - 2 * lastY - 24 * s);
    var big = Math.min(R.w * 0.3, ph * 0.42);
    if (big > 12 * s) {
      for (var k2 = 0; k2 < 8; k2++) {
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(k2 * Math.PI / 4);
        diamond(ctx, big * 0.5, 0, big * 0.46, big * 0.19, C[0]);
        diamond(ctx, big * 0.5, 0, big * 0.26, big * 0.08, P.bg);
        ctx.restore();
      }
      diamond(ctx, cx, cy, big * 0.12, big * 0.12, C[1]);
      for (var sd = -1; sd <= 1; sd += 2) {
        var sx = cx + sd * R.w * 0.36;
        for (var k3 = 0; k3 < 8; k3++) {
          ctx.save(); ctx.translate(sx, cy); ctx.rotate(k3 * Math.PI / 4);
          diamond(ctx, big * 0.22, 0, big * 0.2, big * 0.08, C[1]);
          ctx.restore();
        }
      }
    }
    // side selvedge
    ctx.fillStyle = C[4 % C.length];
    ctx.fillRect(R.x, R.y, 4 * s, R.h); ctx.fillRect(R.x + R.w - 4 * s, R.y, 4 * s, R.h);
  }

  function drawMoroccan(ctx, R, rng, s) {
    var P = pick(rng, [
      { f: '#0f5c8c', l: '#f6efe0', a: '#f2a541', b: '#0a3a5c' },
      { f: '#f5efe2', l: '#1d4e89', a: '#e2703a', b: '#1d4e89' },
      { f: '#1a7f6e', l: '#f9f3e6', a: '#f4c430', b: '#0f4b42' },
      { f: '#e9a23b', l: '#fff6e5', a: '#264653', b: '#264653' },
      { f: '#3d3a8f', l: '#f8f0e0', a: '#33c3b0', b: '#1f1d55' }
    ]);
    ctx.fillStyle = P.b; ctx.fillRect(R.x, R.y, R.w, R.h);
    frame(ctx, R, 6 * s, 3 * s, P.l);
    // border band with diamond chain
    var bi = 13 * s, bw = 22 * s;
    frame(ctx, R, bi, bw, P.f);
    alongFrame(R, bi, bw, 18 * s, function (x, y, a, k) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(a);
      diamond(ctx, 0, 0, 9 * s, 8 * s, P.l);
      diamond(ctx, 0, 0, 5 * s, 4.5 * s, k % 2 ? P.a : P.b);
      ctx.restore();
    });
    frame(ctx, R, bi + bw, 3 * s, P.l);
    frame(ctx, R, bi + bw + 3 * s, 6 * s, P.b);
    alongFrame(R, bi + bw + 3 * s, 6 * s, 10 * s, function (x, y) { circle(ctx, x, y, 1.6 * s, P.a); });
    frame(ctx, R, bi + bw + 9 * s, 3 * s, P.l);
    var F = inner(R, bi + bw + 12 * s);
    ctx.fillStyle = P.f; ctx.fillRect(F.x, F.y, F.w, F.h);
    ctx.save(); ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
    var cols = 4 + Math.floor(rng() * 2);
    var cw = F.w / cols, ch = cw * 1.5;
    var nrows = Math.ceil(F.h / ch) + 2;
    var cy0 = F.y + F.h / 2 - Math.round(F.h / 2 / ch) * ch;
    var A = cw * 0.5;
    ctx.strokeStyle = P.l; ctx.lineWidth = 5 * s; ctx.lineCap = 'round';
    for (var k = 0; k <= cols; k++) {
      var kx = F.x + k * cw;
      for (var sg = -1; sg <= 1; sg += 2) {
        ctx.beginPath();
        for (var y = cy0 - ch; y <= F.y + F.h + ch; y += 2 * s) {
          var t = (y - cy0) / ch;
          var c = Math.cos(t * TAU);
          // sharpened ogee profile
          var v = Math.sign(c) * Math.pow(Math.abs(c), 0.7);
          var x = kx + sg * A * 0.5 * (1 + v) * 0.98;
          if (y === cy0 - ch) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
    // accents: 4-point stars in cell centres, dots at joints
    for (var r = -1; r < nrows; r++) {
      for (var q = 0; q <= cols; q++) {
        var jy = cy0 + r * ch + ch * 0.5;
        // joints where curves meet: c = -1 → x = kx, y at half period
        circle(ctx, F.x + q * cw, jy, 4.5 * s, P.a);
        circle(ctx, F.x + q * cw, jy, 1.8 * s, P.l);
        var sy = cy0 + r * ch;
        var sx = F.x + (q + 0.5) * cw;
        star(ctx, sx, sy + ch * 0.5, cw * 0.17, 4, 0.35, P.l, 0);
        circle(ctx, sx, sy + ch * 0.5, cw * 0.05, P.a);
      }
    }
    // central medallion overlay
    var cx = F.x + F.w / 2, cy = F.y + F.h / 2;
    var rr = F.w * 0.2;
    diamond(ctx, cx, cy, rr * 1.25, rr * 1.7, P.b);
    diamond(ctx, cx, cy, rr * 1.05, rr * 1.45, P.l);
    diamond(ctx, cx, cy, rr * 0.9, rr * 1.25, P.f);
    star(ctx, cx, cy, rr * 0.75, 8, 0.55, P.a, 0);
    star(ctx, cx, cy, rr * 0.45, 8, 0.55, P.l, Math.PI / 8);
    circle(ctx, cx, cy, rr * 0.16, P.b);
    ctx.restore();
  }

  function drawRainbow(ctx, R, rng, s) {
    var P = pick(rng, [
      { sky: ['#8fd3ff', '#d8f1ff'], r: ['#ff4b3e', '#ff9f1c', '#ffd23f', '#3ecf6e', '#2f9bff', '#7a5cff'], cloud: '#ffffff', st: '#ffd23f', b: '#2f6fd6' },
      { sky: ['#fff1cf', '#fffaf0'], r: ['#f94144', '#f8961e', '#f9c74f', '#43aa8b', '#277da1', '#5b4bd6'], cloud: '#ffffff', st: '#f8961e', b: '#277da1' },
      { sky: ['#283a8f', '#4e6fd8'], r: ['#ff5a4e', '#ffa62b', '#ffe14d', '#4cd97b', '#45b6ff', '#a68bff'], cloud: '#f4f7ff', st: '#ffe14d', b: '#18235c' },
      { sky: ['#b9f0dd', '#eafff7'], r: ['#ef476f', '#ff9f1c', '#ffd166', '#06d6a0', '#118ab2', '#6a4cff'], cloud: '#ffffff', st: '#ff9f1c', b: '#118ab2' }
    ]);
    var g = ctx.createLinearGradient(0, R.y, 0, R.y + R.h);
    g.addColorStop(0, P.sky[0]); g.addColorStop(0.5, P.sky[1]); g.addColorStop(1, P.sky[0]);
    ctx.fillStyle = P.b; ctx.fillRect(R.x, R.y, R.w, R.h);
    // candy border
    var bw = 18 * s;
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x + 5 * s, R.y + 5 * s, R.w - 10 * s, R.h - 10 * s);
    ctx.rect(R.x + 5 * s + bw, R.y + 5 * s + bw, R.w - 10 * s - 2 * bw, R.h - 10 * s - 2 * bw); ctx.clip('evenodd');
    var step = 10 * s, ci = 0;
    for (var d = -R.h; d < R.w + R.h; d += step) {
      ctx.fillStyle = P.r[ci++ % P.r.length];
      ctx.beginPath(); ctx.moveTo(R.x + d, R.y); ctx.lineTo(R.x + d + step, R.y); ctx.lineTo(R.x + d + step + R.h, R.y + R.h); ctx.lineTo(R.x + d + R.h, R.y + R.h); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    var F = inner(R, 5 * s + bw);
    frame(ctx, R, 5 * s + bw, 3 * s, '#ffffff');
    F = inner(F, 3 * s);
    ctx.fillStyle = g; ctx.fillRect(F.x, F.y, F.w, F.h);
    ctx.save(); ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
    var cx = F.x + F.w / 2, cy = F.y + F.h / 2;
    var rnd = mulberry32(Math.floor(rng() * 1e9));
    // stars + dots (mirrored left/right and top/bottom)
    for (var i = 0; i < 16; i++) {
      var x = rnd() * F.w / 2, y = rnd() * F.h / 2, rs = (4 + rnd() * 7) * s, cc = P.r[Math.floor(rnd() * P.r.length)];
      var isStar = rnd() < 0.6;
      mirror4(ctx, cx, cy, function () {
        if (isStar) star(ctx, x, y, rs, 5, 0.45, i % 3 ? P.st : cc);
        else circle(ctx, x, y, rs * 0.45, cc);
      });
    }
    function cloud(x, y, r) {
      circle(ctx, x - r * 0.9, y + r * 0.15, r * 0.6, P.cloud);
      circle(ctx, x + r * 0.9, y + r * 0.15, r * 0.6, P.cloud);
      circle(ctx, x - r * 0.3, y - r * 0.2, r * 0.75, P.cloud);
      circle(ctx, x + r * 0.35, y - r * 0.1, r * 0.65, P.cloud);
      ctx.fillStyle = P.cloud; ctx.fillRect(x - r * 0.9, y, r * 1.8, r * 0.75);
    }
    function rainbow(x, y, rad, band, flip) {
      ctx.save(); ctx.translate(x, y); if (flip) ctx.scale(1, -1);
      for (var k = 0; k < P.r.length; k++) {
        ctx.fillStyle = P.r[k];
        ctx.beginPath(); ctx.arc(0, 0, rad - k * band, Math.PI, 0); ctx.arc(0, 0, rad - (k + 1) * band, 0, Math.PI, true); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      var cyc = flip ? y - band * 0.2 : y + band * 0.2;
      cloud(x - rad + band * 3, cyc, band * 2.3);
      cloud(x + rad - band * 3, cyc, band * 2.3);
    }
    var big = F.w * 0.4;
    // sun above the big rainbow
    var sunY = cy - big * 0.72;
    star(ctx, cx, sunY, big * 0.26, 12, 0.72, P.st, 0);
    circle(ctx, cx, sunY, big * 0.17, mix(P.r[2], '#ffffff', 0.35));
    rainbow(cx, cy + big * 0.5, big, big * 0.1, false);
    star(ctx, cx, cy + big * 0.32, big * 0.16, 5, 0.45, P.st);
    var sm = F.w * 0.2;
    rainbow(cx - F.w * 0.2, F.y + F.h * 0.2, sm, sm * 0.11, false);
    rainbow(cx + F.w * 0.2, F.y + F.h * 0.86, sm, sm * 0.11, false);
    star(ctx, cx + F.w * 0.24, F.y + F.h * 0.12, F.w * 0.06, 5, 0.45, P.st);
    star(ctx, cx - F.w * 0.24, F.y + F.h * 0.76, F.w * 0.06, 5, 0.45, P.st);
    ctx.restore();
  }

  function drawWaves(ctx, R, rng, s) {
    var P = pick(rng, [
      { c: ['#0b2a5b', '#124e8c', '#1f7fc4', '#3fb3e0', '#a7e6f7'], w: '#ffffff', a: '#f6c445' },
      { c: ['#073b4c', '#0a6c74', '#13998e', '#4fd1c1', '#c6f7ee'], w: '#ffffff', a: '#ffb347' },
      { c: ['#1b1f6b', '#2e3fb0', '#3f7be0', '#6fb4ff', '#d3ecff'], w: '#ffffff', a: '#ffd23f' },
      { c: ['#003a52', '#00688b', '#0096c7', '#48cae4', '#caf0f8'], w: '#ffffff', a: '#ff9f43' }
    ]);
    var C = P.c;
    ctx.fillStyle = C[0]; ctx.fillRect(R.x, R.y, R.w, R.h);
    // border with wave curls
    var bi = 6 * s, bw = 24 * s;
    frame(ctx, R, bi - 3 * s, 2.5 * s, P.a);
    frame(ctx, R, bi, bw, C[1]);
    ctx.strokeStyle = P.w; ctx.lineWidth = 2.4 * s; ctx.lineCap = 'round';
    alongFrame(R, bi, bw, 22 * s, function (x, y, a) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(a);
      ctx.beginPath();
      ctx.arc(0, 1 * s, 6.5 * s, Math.PI * 0.9, Math.PI * 2.25);
      ctx.moveTo(-11 * s, 3 * s); ctx.quadraticCurveTo(-6 * s, 9 * s, 0, 6 * s);
      ctx.stroke();
      circle(ctx, 0, 1 * s, 1.8 * s, P.a);
      ctx.restore();
    });
    frame(ctx, R, bi + bw, 3 * s, P.w);
    frame(ctx, R, bi + bw + 3 * s, 3 * s, C[0]);
    var F = inner(R, bi + bw + 6 * s);
    ctx.fillStyle = C[2]; ctx.fillRect(F.x, F.y, F.w, F.h);
    ctx.save(); ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
    var cols = 5, r = F.w / cols / 2 * 1.02, rh = r * 0.55;
    var cy = F.y + F.h / 2;
    var n = Math.ceil(F.h / rh) + 3;
    var y0 = cy - Math.ceil(n / 2) * rh;
    for (var j = 0; j < n; j++) {
      var y = y0 + j * rh;
      var dist = Math.abs(y - cy) / (F.h / 2); // 0 center .. 1 edges
      var base = Math.min(C.length - 1, Math.max(0, Math.round(1 + dist * 3) % C.length));
      var off = (j % 2) ? r : 0;
      for (var i = -1; i <= cols + 1; i++) {
        var x = F.x + i * 2 * r + off;
        for (var k = 0; k < 4; k++) {
          var rad = r * (1 - k * 0.22);
          var col = k % 2 === 0 ? C[(base + (k >> 1)) % C.length] : P.w;
          if (k % 2 === 1) col = mix(C[(base + 2) % C.length], '#ffffff', 0.55);
          ctx.fillStyle = k === 0 ? C[Math.max(0, base - 1)] : col;
          ctx.beginPath(); ctx.arc(x, y, rad, Math.PI, 0); ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = P.w; ctx.lineWidth = 1.4 * s;
        ctx.beginPath(); ctx.arc(x, y, r * 0.98, Math.PI, 0); ctx.stroke();
      }
    }
    // central round sun-medallion with rays (gold)
    var mr = F.w * 0.2, cx = F.x + F.w / 2;
    circle(ctx, cx, cy, mr * 1.15, P.w);
    circle(ctx, cx, cy, mr * 1.05, C[0]);
    for (var q = 0; q < 3; q++) {
      ctx.strokeStyle = q % 2 ? P.a : P.w; ctx.lineWidth = 3 * s;
      ctx.beginPath();
      for (var t = 0; t <= 120; t++) {
        var a = t / 120 * TAU, rr = mr * (0.85 - q * 0.22) * (1 + 0.08 * Math.sin(a * 8));
        var px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
        if (t) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
    circle(ctx, cx, cy, mr * 0.16, P.a);
    ctx.restore();
  }

  function drawDots(ctx, R, rng, s) {
    var P = pick(rng, [
      { bg: '#f4b942', c: ['#1e5aa8', '#e84a27', '#2a9d8f', '#fff4e0'] },
      { bg: '#1b4965', c: ['#ffb703', '#fb8500', '#8ecae6', '#fefae0'] },
      { bg: '#2a9d8f', c: ['#f4a261', '#e9c46a', '#264653', '#fff8e7'] },
      { bg: '#fff1d8', c: ['#e63946', '#1d3557', '#f4a261', '#2a9d8f'] },
      { bg: '#5b3cc4', c: ['#ffd23f', '#3ee0c9', '#ff8a3d', '#fdf6ff'] }
    ]);
    var C = P.c, bg = P.bg;
    var dark = C[1], light = C[3];
    ctx.fillStyle = dark; ctx.fillRect(R.x, R.y, R.w, R.h);
    // scalloped border
    var bi = 6 * s, bw = 20 * s;
    frame(ctx, R, bi, bw, C[0]);
    alongFrame(R, bi, bw, 16 * s, function (x, y, a, k) {
      circle(ctx, x, y, 6 * s, light); circle(ctx, x, y, 3 * s, C[2]);
    });
    var F = inner(R, bi + bw);
    ctx.fillStyle = light; ctx.fillRect(F.x, F.y, F.w, F.h);
    // scallop edge into field
    ctx.save(); ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
    var F2 = inner(F, 4 * s);
    ctx.fillStyle = bg; ctx.fillRect(F2.x, F2.y, F2.w, F2.h);
    alongFrame(F, 0, 0, 14 * s, function (x, y) { circle(ctx, x, y, 6.5 * s, light); });
    ctx.beginPath(); ctx.rect(F2.x, F2.y, F2.w, F2.h); ctx.clip();
    var cols = 5, cw = F2.w / cols;
    var rows = Math.round(F2.h / cw);
    var ch = F2.h / rows;
    var cx = F2.x + F2.w / 2, cy = F2.y + F2.h / 2;
    for (var j = 0; j <= rows; j++) for (var i = 0; i <= cols; i++) {
      var x = F2.x + i * cw, y = F2.y + j * ch;
      // symmetric choice: based on distance from centre
      var di = Math.abs(i - cols / 2), dj = Math.abs(j - rows / 2);
      var kind = (Math.round(di + dj) % 2);
      if (kind === 0) {
        circle(ctx, x, y, cw * 0.3, C[0]);
        circle(ctx, x, y, cw * 0.2, light);
        circle(ctx, x, y, cw * 0.12, C[2]);
      } else {
        flower(ctx, x, y, cw * 0.36, 6, C[2], light, Math.PI / 6);
        circle(ctx, x, y, cw * 0.07, C[0]);
      }
      // half-step small dots
      circle(ctx, x + cw / 2, y + ch / 2, cw * 0.06, (i + j) % 2 ? light : C[0]);
    }
    ctx.restore();
  }

  function drawForest(ctx, R, rng, s) {
    var P = pick(rng, [
      { f: '#14532d', l: ['#2e9d5a', '#4fbf5a', '#8fd14f', '#cde86a'], be: ['#ff8c1a', '#ffd23f'], iv: '#f3efd8', b: '#0b3a20' },
      { f: '#f4efdc', l: ['#1f7a4d', '#2fa36b', '#6cc36b', '#a7d65b'], be: ['#e8572a', '#f2b134'], iv: '#ffffff', b: '#1e3a5f' },
      { f: '#0f3d4a', l: ['#2a9d8f', '#57cc99', '#80ed99', '#c7f9cc'], be: ['#ffb703', '#fb8500'], iv: '#f1fff8', b: '#082a33' },
      { f: '#1e2f5a', l: ['#3aa76d', '#5cc98a', '#a3e07c', '#e3f59a'], be: ['#ff9f1c', '#ffd23f'], iv: '#f4f1e6', b: '#121c3b' }
    ]);
    var L = P.l;
    ctx.fillStyle = P.b; ctx.fillRect(R.x, R.y, R.w, R.h);
    var bi = 6 * s, bw = 26 * s;
    frame(ctx, R, bi, 2.5 * s, P.iv);
    alongFrame(R, bi, bw, 20 * s, function (x, y, a, k) {
      leaf(ctx, x - 8 * s * Math.cos(a), y - 8 * s * Math.sin(a), 17 * s, 6 * s, a + (k % 2 ? 0.5 : -0.5), L[k % 2 ? 1 : 2], P.b);
      circle(ctx, x - 9 * s * Math.cos(a), y - 9 * s * Math.sin(a), 2.4 * s, P.be[0]);
    });
    frame(ctx, R, bi + bw, 2.5 * s, P.iv);
    var F = inner(R, bi + bw + 2.5 * s);
    ctx.fillStyle = P.f; ctx.fillRect(F.x, F.y, F.w, F.h);
    ctx.save(); ctx.beginPath(); ctx.rect(F.x, F.y, F.w, F.h); ctx.clip();
    var cx = F.x + F.w / 2, cy = F.y + F.h / 2;
    var rnd = mulberry32(Math.floor(rng() * 1e9));
    // background tiny leaves scattered symmetric
    for (var i = 0; i < 34; i++) {
      var x = rnd() * F.w / 2, y = rnd() * F.h / 2, an = rnd() * TAU, sz = (10 + rnd() * 9) * s, col = L[Math.floor(rnd() * L.length)];
      mirror4(ctx, cx, cy, function () { leaf(ctx, x, y, sz, sz * 0.42, an, col, null); });
    }
    // branches: stems curving from centre line, leaves along
    function branch(ox, oy, dir, len, depth) {
      var segs = 7;
      var px = ox, py = oy, ang = dir;
      ctx.strokeStyle = P.iv; ctx.lineWidth = Math.max(1, 2.6 * s * (depth ? 0.7 : 1)); ctx.lineCap = 'round';
      for (var k = 0; k < segs; k++) {
        var nx = px + Math.cos(ang) * len / segs, ny = py + Math.sin(ang) * len / segs;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(nx, ny); ctx.stroke();
        var ls = (34 - k * 2.2) * s * (depth ? 0.8 : 1);
        leaf(ctx, nx, ny, ls, ls * 0.44, ang - 0.8, L[k % L.length], P.f);
        leaf(ctx, nx, ny, ls, ls * 0.44, ang + 0.8, L[(k + 2) % L.length], P.f);
        if (k % 3 === 1) { circle(ctx, nx, ny, 3 * s, P.be[0]); circle(ctx, nx - 1 * s, ny - 1 * s, 1 * s, P.be[1]); }
        px = nx; py = ny; ang += 0.08;
      }
      leaf(ctx, px, py, 26 * s, 11 * s, ang, L[3], P.f);
    }
    mirror4(ctx, cx, cy, function () {
      branch(0, F.h * 0.06, Math.PI / 2 - 0.05, F.h * 0.42, 0);
      branch(0, F.h * 0.1, 0.35, F.w * 0.4, 1);
      branch(0, F.h * 0.27, 0.5, F.w * 0.4, 1);
      branch(0, F.h * 0.4, 0.7, F.w * 0.36, 1);
    });
    // central ring wreath
    var rr = F.w * 0.15;
    circle(ctx, cx, cy, rr * 1.25, P.f);
    for (var k2 = 0; k2 < 16; k2++) {
      var a2 = k2 * TAU / 16;
      leaf(ctx, cx + Math.cos(a2) * rr, cy + Math.sin(a2) * rr, 20 * s, 8 * s, a2 + 1.9, L[k2 % L.length], P.f);
    }
    flower(ctx, cx, cy, rr * 0.62, 6, P.be[1], P.be[0]);
    ctx.restore();
  }

  function drawGradient(ctx, R, rng, s) {
    var P = pick(rng, [
      { g: ['#2b5cff', '#00c2d6', '#7cf0c8'], sh: ['#ffd23f', '#ff7a3d', '#1a2a7a', '#ffffff'] },
      { g: ['#ff6a3d', '#ffb23f', '#ffe27a'], sh: ['#1e4fd8', '#13a89e', '#3a1d6e', '#fff8ea'] },
      { g: ['#5b2bd6', '#2f8cff', '#38e0d0'], sh: ['#ffcf3f', '#ff7b54', '#ffffff', '#16195e'] },
      { g: ['#0f8b6f', '#3fcf8e', '#d4f56e'], sh: ['#1b3a8a', '#ff8a2a', '#fff5dc', '#0b3d3a'] },
      { g: ['#1a3a8f', '#7a4fe0', '#f08a3a'], sh: ['#ffd84a', '#38d1c8', '#ffffff', '#101a4a'] }
    ]);
    var G = P.g, S = P.sh;
    var g = ctx.createLinearGradient(R.x, R.y, R.x + R.w * 0.6, R.y + R.h);
    g.addColorStop(0, G[0]); g.addColorStop(0.5, G[1]); g.addColorStop(1, G[2]);
    ctx.fillStyle = g; ctx.fillRect(R.x, R.y, R.w, R.h);
    var cx = R.x + R.w / 2, cy = R.y + R.h / 2;
    var rnd = mulberry32(Math.floor(rng() * 1e9));
    // big soft shapes, point-symmetric (rotate 180°)
    function both(fn) {
      fn();
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.PI); ctx.translate(-cx, -cy); fn(); ctx.restore();
    }
    ctx.globalAlpha = 0.9;
    both(function () {
      // arch
      var ax = R.x + R.w * 0.3, ay = R.y + R.h * 0.3, ar = R.w * 0.22;
      ctx.fillStyle = S[0];
      ctx.beginPath(); ctx.arc(ax, ay, ar, Math.PI, 0); ctx.lineTo(ax + ar, ay + ar * 0.9); ctx.lineTo(ax - ar, ay + ar * 0.9); ctx.closePath(); ctx.fill();
      ctx.fillStyle = S[1];
      ctx.beginPath(); ctx.arc(ax, ay, ar * 0.55, Math.PI, 0); ctx.lineTo(ax + ar * 0.55, ay + ar * 0.9); ctx.lineTo(ax - ar * 0.55, ay + ar * 0.9); ctx.closePath(); ctx.fill();
      // circle
      circle(ctx, R.x + R.w * 0.74, R.y + R.h * 0.14, R.w * 0.13, S[2]);
      circle(ctx, R.x + R.w * 0.74, R.y + R.h * 0.14, R.w * 0.07, S[0]);
      // half disc
      ctx.fillStyle = S[3];
      ctx.beginPath(); ctx.arc(R.x + R.w * 0.78, R.y + R.h * 0.4, R.w * 0.16, Math.PI / 2, Math.PI * 1.5); ctx.closePath(); ctx.fill();
      // arcs
      ctx.strokeStyle = S[3]; ctx.lineWidth = 3 * s;
      for (var k = 0; k < 4; k++) {
        ctx.beginPath(); ctx.arc(R.x, R.y + R.h * 0.12, R.w * (0.12 + k * 0.05), -Math.PI / 2, Math.PI / 2); ctx.stroke();
      }
      // dots line
      for (var d = 0; d < 7; d++) circle(ctx, R.x + R.w * (0.15 + d * 0.06), R.y + R.h * 0.47, 3.2 * s, S[d % 2 ? 0 : 3]);
    });
    ctx.globalAlpha = 1;
    // central ring
    ctx.strokeStyle = S[3]; ctx.lineWidth = 5 * s;
    ctx.beginPath(); ctx.arc(cx, cy, R.w * 0.12, 0, TAU); ctx.stroke();
    circle(ctx, cx, cy, R.w * 0.06, S[1]);
    // simple border
    frame(ctx, R, 0, 10 * s, S[2]);
    frame(ctx, R, 10 * s, 3 * s, S[3]);
    frame(ctx, R, 16 * s, 1.5 * s, S[3]);
    rnd();
  }

  var DESIGNS = [
    { id: 'persian', name: '波斯风大花毯', draw: drawPersian },
    { id: 'kilim', name: '几何基里姆', draw: drawKilim },
    { id: 'nordic', name: '北欧条纹', draw: drawNordic },
    { id: 'moroccan', name: '摩洛哥格纹', draw: drawMoroccan },
    { id: 'rainbow', name: '童趣彩虹', draw: drawRainbow },
    { id: 'waves', name: '海浪蓝', draw: drawWaves },
    { id: 'dots', name: '复古波点花瓣', draw: drawDots },
    { id: 'forest', name: '森林叶片', draw: drawForest },
    { id: 'gradient', name: '渐变抽象', draw: drawGradient }
  ];
  var BY_ID = {};
  DESIGNS.forEach(function (d) { BY_ID[d.id] = d; });

  // ---------------------------------------------------------------- fringe & texture
  function drawFringe(ctx, w, h, fh, R, rng) {
    var s = w / 360;
    var creams = ['#f4ecd6', '#efe4c8', '#f8f1df', '#e9ddbf'];
    for (var end = 0; end < 2; end++) {
      var edge = end === 0 ? R.y : R.y + R.h;
      var dir = end === 0 ? -1 : 1;
      var step = Math.max(2, 3.2 * s);
      ctx.lineCap = 'round';
      for (var x = R.x + step * 0.6; x < R.x + R.w; x += step) {
        var len = fh * (0.78 + rng() * 0.2);
        var wig = (rng() - 0.5) * 3 * s;
        ctx.strokeStyle = creams[Math.floor(rng() * creams.length)];
        ctx.lineWidth = Math.max(1, step * 0.72);
        ctx.beginPath();
        ctx.moveTo(x, edge);
        ctx.quadraticCurveTo(x + wig * 0.3, edge + dir * len * 0.5, x + wig, edge + dir * len);
        ctx.stroke();
      }
      // shadowed binding band + knots
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(R.x, end === 0 ? edge - 2 * s : edge, R.w, 2 * s);
      var kb = end === 0 ? edge - fh * 0.32 : edge + fh * 0.32;
      for (var k = R.x + step * 2; k < R.x + R.w; k += step * 4) {
        ctx.fillStyle = '#e6d8b8';
        ctx.beginPath(); ctx.ellipse(k, kb, step * 1.6, step * 0.9, 0, 0, TAU); ctx.fill();
      }
    }
  }

  var NOISE = null;
  function noiseTable() {
    if (NOISE) return NOISE;
    var r = mulberry32(12345), t = new Float32Array(65536);
    for (var i = 0; i < 65536; i++) t[i] = r() * 2 - 1;
    NOISE = t; return t;
  }

  function applyTexture(ctx, w, h, R, seed) {
    var img = ctx.getImageData(0, 0, w, h), d = img.data;
    var T = noiseTable();
    var sc = Math.max(1, Math.round(w / 360));
    var rnd = mulberry32(hashSeed(seed, 77));
    var colOff = new Int32Array(w + 1), colLen = new Int32Array(w + 1);
    for (var c = 0; c <= w; c++) { colOff[c] = Math.floor(rnd() * 1000); colLen[c] = Math.max(2, Math.round((4 + rnd() * 9) * sc)); }
    // low-frequency pile shading grid
    var gw = 9, gh = 15, G = new Float32Array(gw * gh);
    for (var gi = 0; gi < G.length; gi++) G[gi] = rnd() * 2 - 1;
    var knot = 3 * sc;
    var y0 = R.y, y1 = R.y + R.h;
    var p = 0;
    for (var y = 0; y < h; y++) {
      var inRug = y >= y0 && y < y1;
      var gy = y / h * (gh - 1), gyi = Math.min(gh - 2, gy | 0), fy = gy - gyi;
      fy = fy * fy * (3 - 2 * fy);
      var ky = (y % knot) === 0;
      var rowH = Math.imul(y, 668265263);
      for (var x = 0; x < w; x++, p += 4) {
        var n = T[((Math.imul(x, 374761393) + rowH) >>> 15) & 65535];
        var m;
        if (inRug) {
          var cx = (x / sc) | 0;
          var seg = ((y + colOff[cx]) / colLen[cx]) | 0;
          var fib = T[(Math.imul(cx, 7919) + Math.imul(seg, 104729)) & 65535];
          var fib2 = T[(Math.imul(cx + 1, 7919) + Math.imul(((y + colOff[cx + 1]) / colLen[cx + 1]) | 0, 104729)) & 65535];
          var gx = x / w * (gw - 1), gxi = Math.min(gw - 2, gx | 0), fx = gx - gxi;
          var a = G[gyi * gw + gxi], b = G[gyi * gw + gxi + 1], cc = G[(gyi + 1) * gw + gxi], dd = G[(gyi + 1) * gw + gxi + 1];
          var low = (a + (b - a) * fx) + ((cc + (dd - cc) * fx) - (a + (b - a) * fx)) * fy;
          var wv = (ky || (x % knot) === 0) ? -0.022 : 0.008;
          m = 1 + n * 0.03 + fib * 0.045 + fib2 * 0.015 + low * 0.035 + wv;
        } else {
          m = 1 + n * 0.05;
        }
        var r = d[p] * m, g = d[p + 1] * m, bl = d[p + 2] * m;
        d[p] = r > 255 ? 255 : r; d[p + 1] = g > 255 ? 255 : g; d[p + 2] = bl > 255 ? 255 : bl;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function render(id, w, h, seed) {
    w = Math.max(16, w | 0); h = Math.max(16, h | 0); seed = (seed | 0) >>> 0;
    var des = BY_ID[id] || DESIGNS[0];
    var cv = makeCanvas(w, h), ctx = cv.getContext('2d');
    var rng = mulberry32(hashSeed(seed, 1 + DESIGNS.indexOf(des)));
    var fh = Math.max(4, Math.round(h * 0.038));
    var R = { x: 0, y: fh, w: w, h: h - 2 * fh };
    // floor behind tassels (soft neutral slate)
    // fringe gaps stay transparent so the page background shows through
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    des.draw(ctx, R, rng, R.w / 360);
    ctx.restore();
    // subtle edge binding
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(R.x, R.y, Math.max(1, R.w * 0.006), R.h);
    ctx.fillRect(R.x + R.w - Math.max(1, R.w * 0.006), R.y, Math.max(1, R.w * 0.006), R.h);
    drawFringe(ctx, w, h, fh, R, mulberry32(hashSeed(seed, 999)));
    applyTexture(ctx, w, h, R, seed);
    return cv;
  }

  // ---------------------------------------------------------------- dirt
  function valueNoise(w, h, cell, rng) {
    var gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
    var g = new Float32Array(gw * gh);
    for (var i = 0; i < g.length; i++) g[i] = rng();
    var out = new Float32Array(w * h), p = 0;
    var fxs = new Float32Array(w), ixs = new Int32Array(w);
    for (var x = 0; x < w; x++) { var gx = x / cell, ix = gx | 0, f = gx - ix; ixs[x] = ix; fxs[x] = f * f * (3 - 2 * f); }
    for (var y = 0; y < h; y++) {
      var gy = y / cell, iy = gy | 0, fy = gy - iy; fy = fy * fy * (3 - 2 * fy);
      var r0 = iy * gw, r1 = r0 + gw;
      for (x = 0; x < w; x++, p++) {
        var ix2 = ixs[x], fx = fxs[x];
        var a = g[r0 + ix2], b = g[r0 + ix2 + 1], c = g[r1 + ix2], d = g[r1 + ix2 + 1];
        var top = a + (b - a) * fx, bot = c + (d - c) * fx;
        out[p] = top + (bot - top) * fy;
      }
    }
    return out;
  }

  function stamp(map, w, h, cx, cy, rad, fn) {
    var x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(w - 1, Math.ceil(cx + rad));
    var y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(h - 1, Math.ceil(cy + rad));
    for (var y = y0; y <= y1; y++) {
      var row = y * w;
      for (var x = x0; x <= x1; x++) {
        var v = fn(x - cx, y - cy);
        if (v > 0) { var i = row + x; if (v > map[i]) map[i] = v; }
      }
    }
  }
  function addStamp(map, w, h, cx, cy, rad, fn) {
    var x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(w - 1, Math.ceil(cx + rad));
    var y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(h - 1, Math.ceil(cy + rad));
    for (var y = y0; y <= y1; y++) {
      var row = y * w;
      for (var x = x0; x <= x1; x++) {
        var v = fn(x - cx, y - cy);
        if (v > 0) map[row + x] += v;
      }
    }
  }
  function smooth01(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }

  function dirt(w, h, seed, level) {
    w = Math.max(4, w | 0); h = Math.max(4, h | 0);
    level = Math.max(1, level | 0 || 1);
    var rng = mulberry32(hashSeed(seed | 0, 4242 + level));
    var N = w * h, m = Math.min(w, h);
    // --- grime: fbm (3 octaves)
    var n1 = valueNoise(w, h, m / 2.6, rng), n2 = valueNoise(w, h, m / 7, rng), n3 = valueNoise(w, h, m / 18, rng);
    var f = new Float32Array(N);
    var p = 0;
    var edgeW = m * 0.2;
    // traffic path: a soft diagonal-ish band through the rug
    var pa = rng() * 0.6 - 0.3, pb = 0.35 + rng() * 0.3; // x = (pb + pa*(y/h - .5)) * w
    for (var y = 0; y < h; y++) {
      var pathX = (pb + pa * (y / h - 0.5) + 0.06 * Math.sin(y / h * 6 + seed)) * w;
      var ey = Math.min(y, h - 1 - y);
      for (var x = 0; x < w; x++, p++) {
        var v = n1[p] * 0.55 + n2[p] * 0.3 + n3[p] * 0.15;
        var e = Math.min(x, w - 1 - x, ey);
        v += (1 - smooth01(e / edgeW)) * 0.28;
        var dpx = (x - pathX) / (w * 0.16);
        v += Math.exp(-dpx * dpx) * 0.12;
        f[p] = v;
      }
    }
    // footprint tracks (shoe soles), added to raw field
    var tracks = 1 + (level > 3 ? 1 : 0) + (level > 7 ? 1 : 0);
    var fp = new Float32Array(N);
    for (var t = 0; t < tracks; t++) {
      var sx = rng() * w, sy = rng() < 0.5 ? -m * 0.05 : h + m * 0.05;
      var ang = sy < 0 ? Math.PI / 2 : -Math.PI / 2;
      ang += (rng() - 0.5) * 0.8;
      var stride = m * 0.2, footL = m * 0.105, footW = m * 0.04;
      var steps = Math.ceil(h / stride * 1.3);
      var strength = 0.35 + rng() * 0.2;
      for (var k = 0; k < steps; k++) {
        ang += (rng() - 0.5) * 0.35;
        sx += Math.cos(ang) * stride; sy += Math.sin(ang) * stride;
        var side = k % 2 ? 1 : -1;
        var fx = sx + Math.cos(ang + Math.PI / 2) * side * footW * 1.3;
        var fy = sy + Math.sin(ang + Math.PI / 2) * side * footW * 1.3;
        var ca = Math.cos(ang), sa = Math.sin(ang);
        var fade = strength * (1 - k / steps * 0.5);
        (function (fade, ca, sa, side) {
          stamp(fp, w, h, fx, fy, footL * 0.75, function (dx, dy) {
            var u = (dx * ca + dy * sa) / footL;      // along foot (-0.5 heel .. +0.5 toe)
            var vv = (-dx * sa + dy * ca) / footW;   // across
            var sole;
            if (u > -0.12) { var uu = (u - 0.18) / 0.33, wv2 = vv / (0.55 + 0.1 * side * u); sole = 1 - (uu * uu + wv2 * wv2); }
            else { var uh = (u + 0.33) / 0.17, wh = vv / 0.42; sole = 1 - (uh * uh + wh * wh); }
            if (sole <= 0) return 0;
            // tread lines
            var tread = 0.75 + 0.25 * Math.cos(u * 60);
            return Math.min(1, sole * 3) * fade * tread;
          });
        })(fade, ca, sa, side);
      }
    }
    // shoe-sole blotches / heavy patches
    var blot = 3 + Math.floor(rng() * 3) + Math.floor(level / 3);
    for (var b = 0; b < blot; b++) {
      var bx = rng() * w, by = rng() * h, br = m * (0.07 + rng() * 0.12), bs = 0.12 + rng() * 0.12;
      addStamp(f, w, h, bx, by, br, function (dx, dy) {
        var d = Math.sqrt(dx * dx + dy * dy) / br; return d < 1 ? (1 - d * d) * (1 - d * d) * bs : 0;
      });
    }
    // normalise
    var mn = 1e9, mx = -1e9;
    for (p = 0; p < N; p++) { var q = f[p]; if (q < mn) mn = q; if (q > mx) mx = q; }
    var span = mx - mn || 1;
    var target = Math.min(0.84, 0.73 + 0.01 * level);
    // find gamma so that mean(0.45 + 0.55*t^g) ≈ target (on a sample)
    var want = (target - 0.45) / 0.55;
    var sample = [], stepS = Math.max(1, Math.floor(N / 3000));
    for (p = 0; p < N; p += stepS) sample.push((f[p] - mn) / span);
    var lo = 0.2, hi = 5, gam = 1;
    for (var it = 0; it < 18; it++) {
      gam = (lo + hi) / 2;
      var sm = 0;
      for (var si = 0; si < sample.length; si++) sm += Math.pow(sample[si], gam);
      sm /= sample.length;
      if (sm > want) lo = gam; else hi = gam;
    }
    var grime = new Float32Array(N);
    for (p = 0; p < N; p++) {
      var tt = Math.pow((f[p] - mn) / span, gam);
      var gv = 0.45 + 0.55 * tt + fp[p] * 0.45;
      grime[p] = gv > 1 ? 1 : gv;
    }
    // --- stains
    var stain = new Float32Array(N);
    var count = 3 + Math.floor((level - 1) * 0.95) + (rng() < 0.5 ? 0 : 1);
    count = Math.min(count, 16);
    var placed = [];
    for (var sIdx = 0; sIdx < count; sIdx++) {
      var r = m * (0.045 + rng() * 0.05);
      var cx, cy, tries = 0;
      do {
        cx = w * (0.1 + rng() * 0.8); cy = h * (0.08 + rng() * 0.84); tries++;
        var ok = true;
        for (var pi = 0; pi < placed.length; pi++) {
          var ddx = placed[pi][0] - cx, ddy = placed[pi][1] - cy;
          if (ddx * ddx + ddy * ddy < Math.pow((placed[pi][2] + r) * 1.4, 2)) { ok = false; break; }
        }
      } while (!ok && tries < 12);
      placed.push([cx, cy, r]);
      var type = sIdx % 3 === 0 ? 0 : sIdx % 3 === 1 ? 1 : 2;
      if (sIdx > 2) type = Math.floor(rng() * 3);
      var ph = [rng() * TAU, rng() * TAU, rng() * TAU];
      if (type === 0) {
        // coffee ring
        (function (r, ph) {
          stamp(stain, w, h, cx, cy, r * 1.3, function (dx, dy) {
            var a = Math.atan2(dy, dx), d = Math.sqrt(dx * dx + dy * dy);
            var rr = r * (1 + 0.06 * Math.sin(a * 3 + ph[0]) + 0.04 * Math.sin(a * 5 + ph[1]));
            var ring = (d - rr) / (r * 0.16);
            var v = Math.exp(-ring * ring) * (0.88 + 0.12 * Math.sin(a * 2 + ph[2]));
            if (d < rr) v = Math.max(v, 0.5 + 0.12 * Math.sin(a * 4 + ph[1]) * (d / rr));
            return v;
          });
        })(r, ph);
      } else if (type === 1) {
        // mud splat with satellites
        (function (r, ph) {
          var rb = r * 0.85;
          stamp(stain, w, h, cx, cy, rb * 1.5, function (dx, dy) {
            var a = Math.atan2(dy, dx), d = Math.sqrt(dx * dx + dy * dy);
            var rr = rb * (1 + 0.12 * Math.sin(a * 3 + ph[0]) + 0.07 * Math.sin(a * 7 + ph[1]) + 0.04 * Math.sin(a * 11 + ph[2]));
            var core = 1 - smooth01((d - rr * 0.7) / (rr * 0.4));
            return core * (0.88 + 0.12 * Math.sin(dx / rb * 2.3 + ph[1]) * Math.sin(dy / rb * 1.9 + ph[2]));
          });
          var sats = 5 + Math.floor(rng() * 6);
          for (var q2 = 0; q2 < sats; q2++) {
            var aa = rng() * TAU, dist = rb * (1.3 + rng() * 1.1), sr = rb * (0.1 + rng() * 0.18);
            (function (sr) {
              stamp(stain, w, h, cx + Math.cos(aa) * dist, cy + Math.sin(aa) * dist, sr + 1, function (dx, dy) {
                var d = Math.sqrt(dx * dx + dy * dy); return 1 - smooth01((d - sr * 0.7) / (sr * 0.4 + 0.5));
              });
            })(sr);
          }
        })(r, ph);
      } else {
        // spilled juice: irregular lobes, lighter
        (function (r) {
          var lobes = 3 + Math.floor(rng() * 3), L = [];
          for (var l = 0; l < lobes; l++) L.push([(rng() - 0.5) * r * 1.4, (rng() - 0.5) * r * 1.4, r * (0.45 + rng() * 0.45)]);
          var strength = 0.72 + rng() * 0.2;
          stamp(stain, w, h, cx, cy, r * 2.1, function (dx, dy) {
            var best = 0;
            for (var l2 = 0; l2 < L.length; l2++) {
              var ex = dx - L[l2][0], ey = dy - L[l2][1];
              var d = Math.sqrt(ex * ex + ey * ey) / L[l2][2];
              var v = 1 - smooth01((d - 0.75) / 0.35);
              if (v > best) best = v;
            }
            // darker tide-line at the rim
            var rim = best > 0 && best < 1 ? 0.25 * (1 - Math.abs(best - 0.5) * 2) : 0;
            return Math.min(1, best * strength + rim);
          });
        })(r);
      }
    }
    var tints = [[96, 84, 66], [92, 86, 70], [100, 90, 72], [88, 84, 72], [98, 86, 68]];
    var tint = tints[Math.floor(rng() * tints.length)].slice();
    return { grime: grime, stain: stain, tint: tint };
  }

  var ORDER = ['persian', 'rainbow', 'kilim', 'waves', 'moroccan', 'forest', 'nordic', 'dots', 'gradient'];
  function cycleOrder(c) {
    var o = ORDER.slice();
    if (c === 0) return o;
    var r = mulberry32(hashSeed(c, 31337));
    for (var i = o.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = o[i]; o[i] = o[j]; o[j] = t; }
    var prev = cycleOrder(c - 1);
    if (o[0] === prev[prev.length - 1]) { var t2 = o[0]; o[0] = o[1]; o[1] = t2; }
    return o;
  }
  function pickForLevel(level) {
    level = Math.max(1, level | 0 || 1);
    var c = Math.floor((level - 1) / ORDER.length);
    return cycleOrder(Math.min(c, 50))[(level - 1) % ORDER.length];
  }

  window.CarpetPatterns = {
    list: DESIGNS.map(function (d) { return { id: d.id, name: d.name }; }),
    render: render,
    dirt: dirt,
    pickForLevel: pickForLevel
  };
})();
