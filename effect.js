// Mosaic-seam panorama effect.
// Two sources (photo or video) sit side by side as one wide panorama of two slides.
// Around the seam, square cells randomly show source A or B; some borrowed cells
// are drawn as a flat average colour, and the cells keep re-shuffling (flicker).
// A thin dark grid sits over everything.

export const CELLS_ON_SHORT_SIDE = 30;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export class MosaicEffect {
  // opts: { slideW, slideH, sources:[{el,w,h}, {el,w,h}], seed, spread, flicker, zoom, grid }
  constructor(opts) {
    this.o = opts;
    this.W = opts.slideW;
    this.H = opts.slideH;
    this.PW = this.W * 2;
    const roughCell = Math.min(this.W, this.H) / CELLS_ON_SHORT_SIDE;
    this.colsPerSlide = Math.max(4, Math.round(this.W / roughCell));
    this.cs = this.W / this.colsPerSlide;
    this.cols = this.colsPerSlide * 2;
    this.rows = Math.ceil(this.H / this.cs);
    this.layers = [makeCanvas(this.PW, this.H), makeCanvas(this.PW, this.H)];
    this.small = [makeCanvas(this.cols, this.rows), makeCanvas(this.cols, this.rows)];
    this.reset();
  }

  reset() {
    const n = this.cols * this.rows;
    this.rand = mulberry32(this.o.seed || 1);
    this.u = new Float32Array(n);
    this.f = new Float32Array(n);
    for (let i = 0; i < n; i++) { this.u[i] = this.rand(); this.f[i] = this.rand(); }
  }

  // Probability that a cell shows source B, by horizontal position.
  pB(col) {
    const cx = (col + 0.5) * this.cs;
    const d = (cx - this.W) / this.W; // distance from the seam, in slide widths
    const s = 0.1 * (this.o.spread || 1);
    return 1 / (1 + Math.exp(-d / s));
  }

  _drawLayer(idx, t01) {
    const src = this.o.sources[idx];
    const ctx = this.layers[idx].getContext('2d');
    const W = this.W, H = this.H;
    // Soft backdrop so cells far from the source's box still get its colours.
    ctx.save();
    ctx.filter = 'blur(24px)';
    ctx.drawImage(src.el, 0, 0, src.w, src.h, -40, -40, this.PW + 80, H + 80);
    ctx.restore();
    // Each source fills a box wider than its slide so it can show through the seam.
    const boxW = W * 1.6, boxH = H;
    const centerX = idx === 0 ? W * 0.5 : W * 1.5;
    const z = 1 + (this.o.zoom ? 0.07 * t01 : 0);
    const scale = Math.max(boxW / src.w, boxH / src.h) * z;
    const dw = src.w * scale, dh = src.h * scale;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src.el, centerX - dw / 2, H / 2 - dh / 2, dw, dh);
    // Average colour per cell.
    const sctx = this.small[idx].getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(this.layers[idx], 0, 0, this.cols * this.cs, this.rows * this.cs, 0, 0, this.cols, this.rows);
    return sctx.getImageData(0, 0, this.cols, this.rows).data;
  }

  // Draws frame `frame` (of `totalFrames`) onto ctx, which is PW x H.
  render(ctx, frame, totalFrames) {
    const t01 = totalFrames > 1 ? frame / (totalFrames - 1) : 0;
    const avgA = this._drawLayer(0, t01);
    const avgB = this._drawLayer(1, t01);

    const rate = 0.12 * (this.o.flicker ?? 1);
    const n = this.cols * this.rows;
    if (frame > 0 && rate > 0) {
      for (let i = 0; i < n; i++) {
        if (this.rand() < rate) { this.u[i] = this.rand(); this.f[i] = this.rand(); }
      }
    }

    ctx.drawImage(this.layers[0], 0, 0);
    const cs = this.cs;
    for (let c = 0; c < this.cols; c++) {
      const p = this.pB(c);
      const homeB = c >= this.colsPerSlide;
      for (let r = 0; r < this.rows; r++) {
        const i = r * this.cols + c;
        const useB = this.u[i] < p;
        const foreign = useB !== homeB;
        const x = c * cs, y = r * cs;
        if (foreign && this.f[i] < 0.5) {
          const a = useB ? avgB : avgA;
          const k = i * 4;
          ctx.fillStyle = `rgb(${a[k]},${a[k + 1]},${a[k + 2]})`;
          ctx.fillRect(Math.floor(x), Math.floor(y), Math.ceil(cs) + 1, Math.ceil(cs) + 1);
        } else if (useB) {
          ctx.drawImage(this.layers[1], x, y, cs, cs, x, y, cs, cs);
        }
      }
    }

    if (this.o.grid !== false) {
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = Math.max(1, cs * 0.06);
      ctx.beginPath();
      for (let c = 1; c < this.cols; c++) { const x = Math.round(c * cs) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, this.H); }
      for (let r = 1; r < this.rows; r++) { const y = Math.round(r * cs) + 0.5; ctx.moveTo(0, y); ctx.lineTo(this.PW, y); }
      ctx.stroke();
      ctx.restore();
    }
  }
}
