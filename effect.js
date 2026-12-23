// Mosaic-seam effect for any number of sources (photos or videos).
//
// carousel: the sources sit side by side as one wide panorama, one slide each.
//           Every seam between two neighbours is a band of square cells.
// single:   one frame. Each source fills it in turn, and a mosaic seam sweeps
//           across to bring in the next one.
//
// Around a seam, cells randomly show one side or the other; some borrowed cells are
// drawn as a flat average colour, and the cells keep re-shuffling (flicker).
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

// Cells per slide. Work this out once from the full-size slide and pass it on, so the
// preview, the slides and a scaled-down panorama all share the same mosaic.
export function cellGrid(w, h) {
  const cols = Math.max(4, Math.round(w / (Math.min(w, h) / CELLS_ON_SHORT_SIDE)));
  return { cols, rows: Math.ceil(h / (w / cols)) };
}

const logistic = (x) => 1 / (1 + Math.exp(-x));

export class MosaicEffect {
  // opts: { mode:'carousel'|'single', slideW, slideH, sources:[{el,w,h}, ...], seed, spread, flicker,
  //         zoom, grid, transition (seconds, single mode), fps, cells:{cols,rows} }
  constructor(opts) {
    this.o = opts;
    this.single = opts.mode === 'single';
    this.n = opts.sources.length;
    this.W = opts.slideW;
    this.H = opts.slideH;
    const cells = opts.cells || cellGrid(this.W, this.H);
    this.cps = cells.cols; // columns per slide
    this.rows = cells.rows;
    this.cs = this.W / this.cps;
    this.cols = this.single ? this.cps : this.cps * this.n;
    this.PW = this.single ? this.W : this.W * this.n;
    this.softness = 0.1 * (opts.spread || 1);
    // Only two layers are ever alive, however many sources there are. A layer covers a
    // source's own slide plus one neighbour on each side, the furthest its cells can reach.
    const reach = this.single ? 1 : Math.min(3, this.n);
    this.layers = [0, 1].map(() => ({
      canvas: makeCanvas(this.W * reach, this.H),
      small: makeCanvas(this.cps * reach, this.rows),
      idx: -1, first: 0, avg: null,
    }));
    this.reset();
  }

  reset() {
    const n = this.cols * this.rows;
    this.rand = mulberry32(this.o.seed || 1);
    this.u = new Float32Array(n);
    this.f = new Float32Array(n);
    for (let i = 0; i < n; i++) { this.u[i] = this.rand(); this.f[i] = this.rand(); }
  }

  // ---- timeline ----

  // Single mode, transition k (source k -> k+1) as frames [a, b]. Every source gets an equal
  // share of the video and each transition is centred on the border between two shares.
  transitionAt(k, total) {
    const share = total / this.n;
    const wanted = Math.round((this.o.transition || 1.5) * (this.o.fps || 30));
    const len = Math.max(1, Math.min(wanted, this.n === 2 ? total - 2 : Math.floor(share)));
    const a = Math.round((k + 1) * share - len / 2);
    return { a, b: a + len };
  }

  // Single mode: which source is on screen, and how far the change to the next one is (0..1).
  sceneAt(frame, total) {
    for (let k = 0; k < this.n - 1; k++) {
      const { a, b } = this.transitionAt(k, total);
      if (frame < a) return { i: k, p: 0 };
      if (frame < b) return { i: k, p: (frame - a) / (b - a) };
    }
    return { i: this.n - 1, p: 0 };
  }

  // First and last frame a source can be seen in. A video starts playing at the first one.
  lifeOf(i, total) {
    if (!this.single) return { start: 0, end: total - 1 };
    return {
      start: i === 0 ? 0 : this.transitionAt(i - 1, total).a,
      end: i === this.n - 1 ? total - 1 : this.transitionAt(i, total).b - 1,
    };
  }

  // Sources needed to draw a frame. In carousel mode only slides [from, to) are drawn.
  sourcesAt(frame, total, from = 0, to = this.n) {
    const list = [];
    if (this.single) {
      const { i, p } = this.sceneAt(frame, total);
      list.push(i);
      if (p > 0) list.push(i + 1);
    } else {
      for (let i = Math.max(0, from - 1); i <= Math.min(this.n - 1, to); i++) list.push(i);
    }
    return list;
  }

  // ---- drawing ----

  // Paints source i into a layer and measures its average colour per cell.
  _paint(layer, i, frame, total) {
    const src = this.o.sources[i];
    const { W, H } = this;
    const ctx = layer.canvas.getContext('2d');
    const first = this.single ? 0 : Math.max(0, i - 1);
    const slides = this.single ? 1 : Math.min(this.n, i + 2) - first;
    const LW = slides * W;
    const { start, end } = this.lifeOf(i, total);
    const t = end > start ? (frame - start) / (end - start) : 0;
    // Carousel: a source fills a box wider than its slide so it can show through the seams.
    const boxW = this.single ? W : W * 1.6;
    const centerX = this.single ? W / 2 : (i - first + 0.5) * W;
    const scale = Math.max(boxW / src.w, H / src.h) * (1 + (this.o.zoom ? 0.07 * t : 0));
    const dw = src.w * scale, dh = src.h * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#000'; // see-through pictures sit on black, not on the last source painted here
    ctx.fillRect(0, 0, LW, H);
    if (centerX - dw / 2 > 0 || centerX + dw / 2 < LW) {
      // Soft backdrop, so cells far from the source's box still get its colours.
      // Shrinking and enlarging gives the same look as a blur for a fraction of the work.
      const tiny = (this.tiny ||= makeCanvas(48, 32));
      const tctx = tiny.getContext('2d');
      tctx.imageSmoothingQuality = 'high';
      tctx.fillStyle = '#000';
      tctx.fillRect(0, 0, 48, 32);
      tctx.drawImage(src.el, 0, 0, src.w, src.h, 0, 0, 48, 32);
      ctx.drawImage(tiny, 0, 0, 48, 32, -40, -40, LW + 80, H + 80);
    }
    ctx.drawImage(src.el, centerX - dw / 2, H / 2 - dh / 2, dw, dh);

    const cols = slides * this.cps;
    const sctx = layer.small.getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(layer.canvas, 0, 0, LW, this.rows * this.cs, 0, 0, cols, this.rows);
    layer.avg = sctx.getImageData(0, 0, cols, this.rows).data;
    layer.avgCols = cols;
    layer.idx = i;
    layer.first = first;
    return layer;
  }

  // One cell of a layer onto ctx: the picture itself, or its flat average colour.
  _cell(ctx, layer, c, r, offset, flat) {
    const cs = this.cs;
    const lc = c - layer.first * this.cps; // column inside the layer
    const x = c * cs - offset, y = r * cs;
    if (flat) {
      const k = (r * layer.avgCols + lc) * 4;
      ctx.fillStyle = `rgb(${layer.avg[k]},${layer.avg[k + 1]},${layer.avg[k + 2]})`;
      ctx.fillRect(Math.floor(x), Math.floor(y), Math.ceil(cs) + 1, Math.ceil(cs) + 1);
    } else {
      ctx.drawImage(layer.canvas, lc * cs, y, cs, cs, x, y, cs, cs);
    }
  }

  // Cells of `slide` that borrow from the neighbour held in `layer`.
  _borrow(ctx, layer, slide, offset) {
    const fromRight = layer.idx > slide;
    for (let c = slide * this.cps; c < (slide + 1) * this.cps; c++) {
      const d = (c + 0.5) / this.cps - slide; // 0..1 across the slide
      const p = fromRight ? logistic((d - 1) / this.softness) : logistic(-d / this.softness);
      for (let r = 0; r < this.rows; r++) {
        const i = r * this.cols + c;
        if (fromRight ? this.u[i] < p : this.u[i] >= 1 - p) this._cell(ctx, layer, c, r, offset, this.f[i] < 0.5);
      }
    }
  }

  // Draws one frame. ctx is the whole frame (single) or slides [from, to) of the panorama.
  // Call it once per frame, in order: the flicker builds on the frame before.
  render(ctx, frame, total, from = 0, to = this.n) {
    const rate = 0.12 * (this.o.flicker ?? 1);
    if (frame > 0 && rate > 0) {
      for (let i = 0; i < this.u.length; i++) {
        if (this.rand() < rate) { this.u[i] = this.rand(); this.f[i] = this.rand(); }
      }
    }
    if (this.single) this._renderSingle(ctx, frame, total);
    else this._renderSlides(ctx, frame, total, from, to);
    if (this.o.grid !== false) this._gridLines(ctx, from, to);
  }

  _renderSlides(ctx, frame, total, from, to) {
    const { W, H } = this;
    const offset = from * W;
    let prev = null;
    for (const i of this.sourcesAt(frame, total, from, to)) {
      const layer = this._paint(this.layers[i % 2], i, frame, total);
      if (i >= from && i < to) {
        ctx.drawImage(layer.canvas, (i - layer.first) * W, 0, W, H, i * W - offset, 0, W, H);
        if (prev) this._borrow(ctx, prev, i, offset);
      }
      if (prev && prev.idx >= from) this._borrow(ctx, layer, prev.idx, offset);
      prev = layer;
    }
  }

  _renderSingle(ctx, frame, total) {
    const { W, H, cs } = this;
    const { i, p } = this.sceneAt(frame, total);
    const A = this._paint(this.layers[0], i, frame, total);
    ctx.drawImage(A.canvas, 0, 0);
    if (!(p > 0)) return;
    const B = this._paint(this.layers[1], i + 1, frame, total);
    // The seam travels from beyond the right edge to beyond the left edge, eased in and out.
    const e = p * p * (3 - 2 * p);
    const margin = 4.5 * this.softness * W;
    const seam = W + margin - e * (W + 2 * margin);
    for (let c = 0; c < this.cps; c++) {
      const cx = (c + 0.5) * cs;
      const pB = logistic((cx - seam) / W / this.softness);
      if (pB < 1e-4) continue;
      if (pB > 1 - 1e-4) { ctx.drawImage(B.canvas, c * cs, 0, cs, H, c * cs, 0, cs, H); continue; }
      const homeB = cx >= seam;
      for (let r = 0; r < this.rows; r++) {
        const k = r * this.cps + c;
        const useB = this.u[k] < pB;
        const flat = useB !== homeB && this.f[k] < 0.5;
        if (useB || flat) this._cell(ctx, useB ? B : A, c, r, 0, flat);
      }
    }
  }

  _gridLines(ctx, from, to) {
    const { cs, cps, H } = this;
    const start = this.single ? 0 : from * cps;
    const end = this.single ? cps : to * cps;
    const width = (end - start) * cs;
    ctx.save();
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = Math.max(1, cs * 0.06);
    ctx.beginPath();
    for (let c = Math.max(1, start); c <= Math.min(this.cols - 1, end); c++) {
      const x = Math.round((c - start) * cs) + 0.5;
      ctx.moveTo(x, 0); ctx.lineTo(x, H);
    }
    for (let r = 1; r < this.rows; r++) { const y = Math.round(r * cs) + 0.5; ctx.moveTo(0, y); ctx.lineTo(width, y); }
    ctx.stroke();
    ctx.restore();
  }
}
