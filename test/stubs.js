// Throwaway stubs for testing game.js before the real patterns.js / audio.js exist.
(function () {
  'use strict';
  function rng(seed) { let a = seed >>> 0; return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  if (!window.CarpetPatterns) {
    const list = [{ id: 'stripes', name: '条纹' }, { id: 'medallion', name: '徽章' }];
    window.CarpetPatterns = {
      list,
      pickForLevel(l) { return list[(l - 1) % list.length].id; },
      render(id, w, h, seed) {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d');
        const cols = ['#2f6fb5', '#f2c14e', '#e8f1f2', '#3aa58f', '#f08a5d', '#6a4c93'];
        const band = Math.max(6, Math.round(h / 22));
        for (let y = 0, k = 0; y < h; y += band, k++) { x.fillStyle = cols[k % cols.length]; x.fillRect(0, y, w, band); }
        x.strokeStyle = '#fff'; x.lineWidth = Math.max(2, w / 60); x.strokeRect(w * 0.06, h * 0.04, w * 0.88, h * 0.92);
        x.fillStyle = '#1f4e79'; x.beginPath(); x.ellipse(w / 2, h / 2, w * 0.22, h * 0.14, 0, 0, Math.PI * 2); x.fill();
        x.fillStyle = '#ffd166'; x.beginPath(); x.ellipse(w / 2, h / 2, w * 0.12, h * 0.07, 0, 0, Math.PI * 2); x.fill();
        return c;
      },
      dirt(w, h, seed, level) {
        const r = rng(seed); const grime = new Float32Array(w * h), stain = new Float32Array(w * h);
        const blobs = []; for (let i = 0; i < 40; i++) blobs.push([r() * w, r() * h, 8 + r() * 40, r()]);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let g = 0.45 + 0.15 * Math.sin(x * 0.05 + y * 0.03) + 0.1 * r();
          for (const b of blobs) { const d = Math.hypot(x - b[0], y - b[1]); if (d < b[2]) g += 0.25 * b[3] * (1 - d / b[2]); }
          grime[y * w + x] = Math.min(1, Math.max(0, g));
        }
        const ns = 3 + Math.min(9, level);
        for (let s = 0; s < ns; s++) {
          const cx = r() * w, cy = r() * h, rad = 6 + r() * 10;
          for (let y = Math.max(0, cy - rad | 0); y < Math.min(h, cy + rad + 1); y++) for (let x = Math.max(0, cx - rad | 0); x < Math.min(w, cx + rad + 1); x++) {
            const d = Math.hypot(x - cx, y - cy) / rad; if (d < 1) stain[y * w + x] = Math.max(stain[y * w + x], Math.min(1, (1 - d * d) * 1.4));
          }
        }
        return { grime, stain, tint: [96, 84, 66] };
      }
    };
  }
  if (!window.CarpetAudio) {
    const log = window.__audioLog = {};
    const f = (n) => function () { log[n] = (log[n] || 0) + 1; };
    window.CarpetAudio = { muted: false, unlock: f('unlock'), setMuted(b) { this.muted = !!b; }, spray: f('spray'), scrub: f('scrub'), squeegee: f('squeegee'), stopAll: f('stopAll'), pop: f('pop'), coin: f('coin'), splash: f('splash'), reveal: f('reveal'), win: f('win'), tap: f('tap') };
  }
})();
