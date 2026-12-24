/* 洗地毯 — close-up details for the zoomed view: hidden specks (藏渍) and a crisp pile texture.
 * Classic script, attaches ONE global: window.CarpetClose (see CONTRACT.md). No libs, all procedural.
 * Colours are chosen once per carpet in prepare(); drawing never reads pixels.
 */
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  function mulberry(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  let dims = null;                               // grid size of the current carpet, for drawPile

  // ------------------------------------------------------------------ colour (sRGB <-> CIE Lab, D65)
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const gam = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  const fwd = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const inv = (t) => t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787;
  function toLab(r, g, b) {
    r = lin(r); g = lin(g); b = lin(b);
    const x = fwd((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = fwd(0.2126 * r + 0.7152 * g + 0.0722 * b), z = fwd((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  function toRgb(c) {
    const fy = (c[0] + 16) / 116, x = 0.95047 * inv(fy + c[1] / 500), y = inv(fy), z = 1.08883 * inv(fy - c[2] / 200);
    return [3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.2040 * y + 1.0570 * z]
      .map(v => clamp(Math.round(gam(clamp(v, 0, 1))), 0, 255));
  }
  // CIE94: differences between strong colours count less than differences in lightness, as for the eye
  function dE(p, q) {
    const c1 = Math.hypot(p[1], p[2]), c2 = Math.hypot(q[1], q[2]), dL = p[0] - q[0], dC = c1 - c2;
    const dH2 = Math.max(0, (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 - dC * dC), cm = Math.sqrt(c1 * c2);
    return Math.sqrt(dL * dL + (dC / (1 + 0.045 * cm)) ** 2 + dH2 / (1 + 0.015 * cm) ** 2);
  }

  // ------------------------------------------------------------------ how busy the pattern is, per cell
  function detail(art, gw, gh) {
    dims = { gw, gh };
    const n = gw * gh, out = new Float32Array(n), W = gw + 1;
    const c = canvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = true;
    x.drawImage(art, 0, 0, gw, gh);
    const d = x.getImageData(0, 0, gw, gh).data;
    // summed-area tables: count, r, g, b, r²+g²+b²
    const T = [0, 1, 2, 3, 4].map(() => new Float64Array(W * (gh + 1)));
    for (let j = 0; j < gh; j++) {
      const row = [0, 0, 0, 0, 0];
      for (let i = 0; i < gw; i++) {
        const p = (j * gw + i) * 4;
        if (d[p + 3] > 200) {
          const r = d[p], g = d[p + 1], b = d[p + 2];
          row[0]++; row[1] += r; row[2] += g; row[3] += b; row[4] += r * r + g * g + b * b;
        }
        const k = (j + 1) * W + i + 1;
        for (let q = 0; q < 5; q++) T[q][k] = T[q][k - W] + row[q];
      }
    }
    for (let j = 0; j < gh; j++) {
      const y0 = Math.max(0, j - 3) * W, y1 = Math.min(gh, j + 4) * W;
      for (let i = 0; i < gw; i++) {
        const x0 = Math.max(0, i - 3), x1 = Math.min(gw, i + 4);
        const sum = (t) => t[y1 + x1] - t[y0 + x1] - t[y1 + x0] + t[y0 + x0];
        const m = sum(T[0]);
        if (m < 8) continue;
        const r = sum(T[1]) / m, g = sum(T[2]) / m, b = sum(T[3]) / m;
        out[j * gw + i] = Math.sqrt(Math.max(0, sum(T[4]) / m - r * r - g * g - b * b));
      }
    }
    // the busiest twentieth of this carpet counts as 1; plain carpets keep low values
    const s = out.slice().sort(), top = Math.max(24, s[Math.floor(n * 0.95)]);
    for (let i = 0; i < n; i++) out[i] = Math.min(1, out[i] / top);
    return out;
  }

  // ------------------------------------------------------------------ specks: colour
  // the few colours that make up a list of Lab pixels -> [[L,a,b],...], leaving out rare ones
  function mainColours(px) {
    let cen = [px[0]];
    while (cen.length < 5) {                     // start from colours far apart
      let best = null, bd = 11;
      for (const p of px) { let m = 1e9; for (const c of cen) m = Math.min(m, dE(p, c)); if (m > bd) { bd = m; best = p; } }
      if (!best) break;
      cen.push(best);
    }
    let cnt = [];
    for (let it = 0; it < 4; it++) {
      const acc = cen.map(() => [0, 0, 0]); cnt = cen.map(() => 0);
      for (const p of px) {
        let b = 0, bd = 1e9;
        for (let k = 0; k < cen.length; k++) { const e = dE(p, cen[k]); if (e < bd) { bd = e; b = k; } }
        cnt[b]++; for (let q = 0; q < 3; q++) acc[b][q] += p[q];
      }
      cen = cen.map((c, k) => cnt[k] ? acc[k].map(v => v / cnt[k]) : c);
    }
    const keep = cen.filter((c, k) => cnt[k] >= px.length * 0.07);
    return keep.length ? keep : cen;
  }
  // dirt colour at least `want` away from every main colour, as little beyond that as possible
  function stainFor(mains, avg, want) {
    let best = null, bc = 1e9;
    for (let L = 10; L <= 78; L += 2) for (let v = 0; v < 3; v++) {
      const k = L < 20 ? 0.6 : 1;                // grey-brown; a stays small so it never turns red
      const lab = [L, clamp(lerp([2.5, 3, 4][v], avg[1], 0.12), -3, 5) * k, clamp(lerp([7, 13, 20][v], avg[2], 0.12), 3, 21) * k];
      let m = 1e9;
      for (const c of mains) m = Math.min(m, dE(lab, c));
      // dirt reads best darker than the wool; a pale dried-mud tone only where dark would vanish
      // on near-black wool a dark stain would be hard to see even close up, so there it has to be clearly paler
      const side = avg[0] < 34 ? (L < avg[0] + 28 ? 200 : 0) : (L > avg[0] ? 14 : 0);
      const cost = Math.max(0, want - m) * 4 + Math.max(0, m - want) + side + Math.max(0, L - 58) * 0.5;
      if (cost < bc) { bc = cost; best = lab; best.d = m; }
    }
    return best;
  }

  // ------------------------------------------------------------------ specks: shape (unit = speck radius)
  function shapeFor(h) {
    const rnd = mulberry((h.seed ^ 0x3c6ef372) >>> 0), lobes = [], dots = [], hairs = [];
    function lobe(x, y, r, wob, die) {
      const n = 11, pts = [], a1 = rnd() * TAU, a2 = rnd() * TAU, sq = lerp(0.8, 1, rnd()), t = rnd() * TAU, ct = Math.cos(t), st = Math.sin(t);
      for (let k = 0; k < n; k++) {
        const a = k / n * TAU, q = r * (1 + wob * Math.sin(2 * a + a1) + wob * 0.8 * Math.sin(3 * a + a2) + wob * 0.9 * (rnd() - 0.5));
        const u = Math.cos(a) * q, v = Math.sin(a) * q * sq;
        pts.push([u * ct - v * st, u * st + v * ct]);
      }
      return { x, y, r, pts, die };
    }
    lobes.push(lobe(0, 0, 0.58, 0.15, 0.66));
    const n = 5 + (rnd() * 2 | 0), off = h.rot;
    for (let k = 0; k < n; k++) {
      const a = off + (k + 0.5 * rnd()) / n * TAU, d = lerp(0.4, 0.78, rnd());
      lobes.push(lobe(Math.cos(a) * d, Math.sin(a) * d, lerp(0.22, 0.42, rnd()), 0.17, 0.52 * rnd() - 0.1));
    }
    const m = 3 + (rnd() * 4 | 0);
    for (let k = 0; k < m; k++) {
      const a = off + rnd() * TAU, d = lerp(1.2, 1.75, rnd());
      dots.push(lobe(Math.cos(a) * d, Math.sin(a) * d, lerp(0.07, 0.17, rnd()), 0.12, 0.4 * rnd() - 0.1));
    }
    // dyed fibres: they lie the way the pile does, with some scatter
    for (let k = 0; k < 13; k++) {
      const a = off + (k + rnd()) / 13 * TAU, d = lerp(0.6, 0.86, rnd()), t = PILE_A + (rnd() - 0.5) * 0.7 + (rnd() < 0.5 ? Math.PI : 0);
      const l = lerp(0.2, 0.42, rnd()), x = Math.cos(a) * d, y = Math.sin(a) * d, b = (rnd() - 0.5) * 0.22;
      hairs.push({ x, y, x1: x + Math.cos(t) * l, y1: y + Math.sin(t) * l, mx: x + Math.cos(t) * l * 0.5 - Math.sin(t) * b, my: y + Math.sin(t) * l * 0.5 + Math.cos(t) * b, w: lerp(0.07, 0.12, rnd()), die: 0.45 * rnd() });
    }
    return { lobes, dots, hairs };
  }

  function prepare(art, hid, gw, gh, sneak) {
    dims = { gw, gh };
    pileTile();                                  // build it now, not on the first pinch
    if (!hid || !hid.length) return [];
    sneak = clamp(+sneak || 0, 0, 1);
    // all patches go into one strip, so the carpet picture is read back only once
    const ax = art.width / gw, ay = art.height / gh, RR = 2.4;
    const half = hid.map(h => Math.max(3, Math.ceil(h.r * RR * Math.max(ax, ay)))), H = 2 * Math.max(...half) + 1;
    const c = canvas(H * hid.length, H), x = c.getContext('2d', { willReadFrequently: true });
    hid.forEach((h, k) => {
      const sx = Math.round(h.x * ax - half[k]), sy = Math.round(h.y * ay - half[k]), S = 2 * half[k] + 1;
      x.save(); x.beginPath(); x.rect(k * H, 0, S, S); x.clip(); x.drawImage(art, k * H - sx, -sy); x.restore();
    });
    const d = x.getImageData(0, 0, c.width, H).data, want = lerp(38, 28, sneak);
    return hid.map((h, k) => {
      const S = 2 * half[k] + 1, inR = half[k] / RR * 1.25, near = [], avg = [0, 0, 0]; let m = 0;
      const step = S > 60 ? 2 : 1;
      for (let j = 0; j < S; j += step) for (let i = 0; i < S; i += step) {
        const q = Math.hypot(i - half[k], j - half[k]), p = (j * c.width + k * H + i) * 4;
        if (q > half[k] || d[p + 3] < 128) continue;
        const lab = toLab(d[p], d[p + 1], d[p + 2]);
        avg[0] += lab[0]; avg[1] += lab[1]; avg[2] += lab[2]; m++;
        if (q <= inR) near.push(lab);
      }
      if (m) for (let q = 0; q < 3; q++) avg[q] /= m; else avg[0] = 60;
      const mains = near.length ? mainColours(near) : [avg];
      const lab = stainFor(mains, avg, want), rgb = toRgb(lab);
      const rim = toRgb([Math.max(3, lab[0] - 7), lab[1], lab[2]]), hi = toRgb([lab[0] + 5, lab[1], lab[2]]);
      const css = (q) => 'rgb(' + q.join(',') + ')';
      return { h, col: css(rgb), rim: css(rim), hi: css(hi), rgb, dE: lab.d, faint: clamp(lerp(8.5, 5, sneak) / lab.d, 0.12, 0.3), shape: shapeFor(h) };
    });
  }

  // ------------------------------------------------------------------ specks: drawing
  function addLobe(c, o, s) {                    // closed smooth outline through edge midpoints
    const P = o.pts, n = P.length, X = (k) => o.x + P[k % n][0] * s, Y = (k) => o.y + P[k % n][1] * s;
    c.moveTo((X(n - 1) + X(0)) / 2, (Y(n - 1) + Y(0)) / 2);
    for (let k = 0; k < n; k++) c.quadraticCurveTo(X(k), Y(k), (X(k) + X(k + 1)) / 2, (Y(k) + Y(k + 1)) / 2);
    c.closePath();
  }
  const left = (o, p) => 1 - smooth((p - o.die) / 0.45);      // how much of a piece is still there
  function drawSpots(c, spots, L, zoom) {
    if (!spots || !spots.length) return;
    const z = smooth((zoom - 1) / 1.2);
    for (const s of spots) {
      const h = s.h;
      if (h.found) continue;
      const p = clamp(h.p || 0, 0, 1), alpha = lerp(s.faint, 1, z) * (1 - 0.5 * p);
      if (alpha <= 0.004 || p >= 1) continue;
      const R = h.r * L.sx, { lobes, dots, hairs } = s.shape;
      c.save();
      c.translate(L.cx + h.x * L.sx, L.cy + h.y * L.sy);
      c.scale(R, h.r * L.sy);
      c.globalAlpha = alpha;
      const fill = (list, grow, col) => {
        c.beginPath();
        for (const o of list) { const k = left(o, p); if (k > 0.12) addLobe(c, o, (0.35 + 0.65 * k) * (1 + grow / o.r)); }
        c.fillStyle = col; c.fill();
      };
      if (z > 0.02) {                            // fibres and rim are only there to be seen close up
        c.lineCap = 'round'; c.strokeStyle = s.col;
        for (const o of hairs) {
          const k = left(o, p); if (k <= 0.12) continue;
          c.lineWidth = o.w; c.globalAlpha = alpha * z * k;
          c.beginPath(); c.moveTo(o.x, o.y); c.quadraticCurveTo(o.mx, o.my, o.x1, o.y1); c.stroke();
        }
        c.globalAlpha = alpha * z * 0.22;        // a soft edge where the stain bled into the wool
        fill(lobes, 0.17, s.col); fill(lobes, 0.1, s.col);
        c.globalAlpha = alpha * z * 0.85;
        fill(lobes, 0.035, s.rim);
      }
      c.globalAlpha = alpha;
      fill(lobes, 0, s.col);
      fill(dots, 0, s.col);
      if (z > 0.3 && p < 0.7) {                  // a little fibre structure inside the blot
        c.strokeStyle = s.hi; c.lineWidth = 0.05; c.globalAlpha = alpha * 0.45 * (1 - p / 0.7);
        const ca = Math.cos(PILE_A), sa = Math.sin(PILE_A);
        c.beginPath();
        for (const o of lobes) { c.moveTo(o.x - ca * 0.13, o.y - sa * 0.13); c.lineTo(o.x + ca * 0.13, o.y + sa * 0.13); }
        c.stroke();
      }
      c.restore();
    }
  }

  // ------------------------------------------------------------------ wool pile seen close up
  const PILE_A = 1.12;                           // the way the fibres lie (radians)
  const TILE = 448, TILE_CELLS = 26;             // a crisp 4x picture on a 2x screen
  let tile = null, pat = null;
  function pileTile() {
    if (tile) return tile;
    tile = canvas(TILE, TILE);
    const c = tile.getContext('2d'), rnd = mulberry(20240607), u = TILE / TILE_CELLS;
    c.lineCap = 'round';
    // plump strands of yarn on a loose brick grid (so they cover evenly): soft shadow under, body, light along the top
    const N = 36, g = TILE / N, yarn = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) yarn.push([(i + (j & 1) * 0.5 + (rnd() - 0.5) * 0.9) * g, (j + (rnd() - 0.5) * 0.9) * g]);
    for (let k = yarn.length - 1; k > 0; k--) { const q = rnd() * (k + 1) | 0, t = yarn[k]; yarn[k] = yarn[q]; yarn[q] = t; }
    for (const [x, y] of yarn) {
      const a = PILE_A + (rnd() - 0.5) * 0.8, l = u * lerp(0.75, 1.25, rnd()), w = u * lerp(0.26, 0.4, rnd()), bend = (rnd() - 0.5) * u * 0.7;
      const ca = Math.cos(a), sa = Math.sin(a), tone = rnd();
      for (let oy = -TILE; oy <= TILE; oy += TILE) for (let ox = -TILE; ox <= TILE; ox += TILE) {   // wrap around the edges
        const X = x + ox, Y = y + oy;
        if (X < -2 * u || Y < -2 * u || X > TILE + 2 * u || Y > TILE + 2 * u) continue;
        const strand = (off, t0, t1, col, lw) => {   // off: sideways shift, towards the lower right
          const sx = X + sa * off, sy = Y - ca * off;
          c.strokeStyle = col; c.lineWidth = lw; c.beginPath();
          c.moveTo(sx + ca * l * t0, sy + sa * l * t0);
          c.quadraticCurveTo(sx - sa * bend, sy + ca * bend, sx + ca * l * t1, sy + sa * l * t1); c.stroke();
        };
        strand(w * 0.35, -0.5, 0.52, 'rgba(40,26,10,0.055)', w * 1.35);
        strand(w * 0.2, -0.45, 0.5, 'rgba(40,26,10,0.05)', w * 0.9);
        strand(0, -0.5, 0.45, 'rgba(255,252,244,' + lerp(0.04, 0.11, tone).toFixed(3) + ')', w);
        strand(-w * 0.12, -0.35, 0.2, 'rgba(255,255,255,' + lerp(0.05, 0.13, tone).toFixed(3) + ')', w * 0.4);
      }
    }
    return tile;
  }
  function drawPile(c, L, zoom, clip) {
    const a = smooth((zoom - 1.2) / 1);
    if (a <= 0.003) return;
    const gw = dims ? dims.gw : L.cw / L.sx, gh = dims ? dims.gh : L.ch / L.sy;
    let x0 = L.cx, y0 = L.cy + gh * L.sy * 0.04, x1 = L.cx + gw * L.sx, y1 = L.cy + gh * L.sy * 0.96;   // not on the fringe
    if (clip) { x0 = Math.max(x0, clip.x); y0 = Math.max(y0, clip.y); x1 = Math.min(x1, clip.x + clip.w); y1 = Math.min(y1, clip.y + clip.h); }
    if (!(x1 > x0 && y1 > y0)) return;
    if (!pat) pat = c.createPattern(pileTile(), 'repeat');
    const kx = L.sx * TILE_CELLS / TILE, ky = L.sy * TILE_CELLS / TILE;
    c.save();
    c.translate(L.cx, L.cy); c.scale(kx, ky);
    c.globalAlpha = 0.8 * a;
    c.fillStyle = pat;
    c.fillRect((x0 - L.cx) / kx, (y0 - L.cy) / ky, (x1 - x0) / kx, (y1 - y0) / ky);
    c.restore();
  }

  window.CarpetClose = { detail, prepare, drawSpots, drawPile };
})();
