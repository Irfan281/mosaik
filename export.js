// Turns a job into finished video files.
// job: { s: effect settings, seed, sources, n, single, w, h, total, cells }
import { MosaicEffect, makeCanvas } from './effect.js';
import { Mp4Writer } from './mp4.js';

export const FPS = 30;
const MAX_PANO_SIDE = 3840; // wider H.264 files don't play on most phones
const SLIDES_PER_PASS = 3;  // encoders running at the same time

export class Cancelled extends Error {}

let setStatus = () => {};
let isCancelled = () => false;

// status(text, fraction) reports progress; cancelled() is asked before every frame.
// Resolves to { outs: [{ name, slide, w, h, blob }], panoFailed }.
export async function makeVideos(job, { status, cancelled }) {
  setStatus = status;
  isCancelled = cancelled;
  try {
    if (typeof VideoEncoder === 'undefined') throw new Error('WebCodecs not available');
    setStatus('Checking your device…', 0);
    return await exportWebCodecs(job);
  } catch (e) {
    if (e instanceof Cancelled) throw e;
    console.error(e);
    setStatus('Switching to backup mode (takes as long as the video)…', 0);
    return exportRecorder(job);
  }
}

export const even = (n) => Math.max(2, Math.round(n / 2) * 2);

// The panorama file holds every slide side by side, so slides shrink in it as it gets longer.
export function panoSlideSize(w, h, n, maxSide = MAX_PANO_SIDE) {
  const k = Math.min(1, maxSide / Math.max(w * n, h));
  if (k === 1) return [w, h];
  const pw = Math.floor((w * k) / 2) * 2;
  return [pw, even(pw * h / w)];
}

// Frame-accurate video seeking.
export function seekTo(v, t) {
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - t) < 0.002 && v.readyState >= 2) return resolve();
    let done = false;
    const finish = () => { if (done) return; done = true; v.removeEventListener('seeked', finish); resolve(); };
    v.addEventListener('seeked', finish);
    setTimeout(finish, 1500);
    v.currentTime = t;
  });
}

// Puts every video that this frame needs on the right moment. In single mode a video
// starts playing when the transition that brings it in starts.
async function prepareFrame(fx, f, total, from, to) {
  await Promise.all(fx.sourcesAt(f, total, from, to).map((i) => {
    const s = fx.o.sources[i];
    if (s.kind !== 'video') return null;
    const t = Math.max(0, f - fx.lifeOf(i, total).start) / FPS;
    return seekTo(s.el, t % Math.max(0.05, s.duration - 0.04) + 0.001); // just past the frame border, never just before
  }));
}

const makeFx = (job, slideW, slideH) => new MosaicEffect({ ...job.s, slideW, slideH, sources: job.sources, seed: job.seed, cells: job.cells });

const CODECS = ['avc1.640033', 'avc1.640034', 'avc1.640032', 'avc1.64002A', 'avc1.640028', 'avc1.4D4033', 'avc1.42E033', 'avc1.42E028', 'avc1.42E01F'];

async function findConfig(width, height) {
  const bitrate = Math.round(Math.min(24e6, Math.max(4e6, width * height * FPS * 0.2)));
  for (const codec of CODECS) {
    const cfg = { codec, width, height, bitrate, framerate: FPS, avc: { format: 'avc' } };
    try {
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r.supported) return r.config;
    } catch {}
  }
  return null;
}

// Sinks turn canvases into a file: { add(canvas, f), wait(), finish() -> Blob, close() }.
function h264Sink(width, height, config) {
  const writer = new Mp4Writer({ width, height, fps: FPS });
  let error = null;
  const encoder = new VideoEncoder({ output: (chunk, meta) => writer.addChunk(chunk, meta), error: (e) => { error = e; } });
  encoder.configure(config);
  return {
    add(canvas, f) {
      if (error) throw error;
      const vf = new VideoFrame(canvas, { timestamp: Math.round(f * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
      try { encoder.encode(vf, { keyFrame: f % (FPS * 2) === 0 }); } finally { vf.close(); }
    },
    async wait() { while (!error && encoder.encodeQueueSize > 3) await new Promise((r) => setTimeout(r, 4)); },
    async finish() {
      await encoder.flush();
      if (error) throw error;
      return writer.finish();
    },
    close() { if (encoder.state !== 'closed') encoder.close(); },
  };
}

// Renders slides [from, to) once and feeds each track: one slide, or the whole picture (slide: null).
async function runPass(job, { fx, from, to, tracks, canvas, label, pace }, progress) {
  const ctx = canvas.getContext('2d');
  const { W, H } = fx;
  let next = performance.now();
  try {
    for (let f = 0; f < job.total; f++) {
      if (isCancelled()) throw new Cancelled();
      await prepareFrame(fx, f, job.total, from, to);
      fx.render(ctx, f, job.total, from, to);
      for (const t of tracks) {
        if (t.canvas !== canvas) t.canvas.getContext('2d').drawImage(canvas, (t.slide - from) * W, 0, W, H, 0, 0, W, H);
        t.sink.add(t.canvas, f);
      }
      for (const t of tracks) await t.sink.wait();
      if (pace) { // real-time recording
        next += 1000 / FPS;
        await new Promise((r) => setTimeout(r, Math.max(0, next - performance.now())));
      }
      progress.step(label, f, job.total);
    }
    const outs = [];
    for (const t of tracks) outs.push({ name: t.name, slide: t.slide, w: t.canvas.width, h: t.canvas.height, blob: await t.sink.finish() });
    return outs;
  } finally {
    tracks.forEach((t) => { try { t.sink.close(); } catch {} });
  }
}

function makeProgress(frames) {
  let done = 0, last = 0;
  const t0 = performance.now();
  return {
    step(label, f, total) {
      done++;
      const now = performance.now();
      if (now - last < 200 && f < total - 1) return;
      last = now;
      const frac = Math.min(0.99, done / frames);
      const left = (now - t0) / 1000 * (frames - done) / done;
      const eta = now - t0 < 3000 || left < 5 ? '' : left < 90 ? ` · about ${Math.round(left / 5) * 5} s left` : ` · about ${Math.round(left / 60)} min left`;
      setStatus(`${label} · frame ${f + 1} of ${total}${eta}`, frac);
    },
  };
}

const slideName = (i, n) => `slide-${String(i + 1).padStart(n > 9 ? 2 : 1, '0')}`;
const slidesLabel = (from, to, n) => (to - from === 1 ? `Slide ${from + 1} of ${n}` : `Slides ${from + 1}–${to} of ${n}`);

async function exportWebCodecs(job) {
  let { w, h } = job;
  let cfg = await findConfig(w, h);
  if (!cfg && Math.max(w, h) > 1920) { // shrink until the encoder accepts it
    const k = 1920 / Math.max(w, h);
    w = even(w * k); h = even(h * k);
    cfg = await findConfig(w, h);
  }
  if (!cfg) throw new Error('H.264 not supported');

  if (job.single) {
    const canvas = makeCanvas(w, h);
    const tracks = [{ name: 'video', slide: null, canvas, sink: h264Sink(w, h, cfg) }];
    const outs = await runPass(job, { fx: makeFx(job, w, h), from: 0, to: job.n, tracks, canvas, label: 'Rendering' }, makeProgress(job.total));
    return { outs };
  }

  // Biggest panorama that this device can encode.
  let pano = null;
  for (const side of [MAX_PANO_SIDE, 2560, 1920, 1280]) {
    const [pw, ph] = panoSlideSize(w, h, job.n, side);
    const pcfg = await findConfig(pw * job.n, ph);
    if (pcfg) { pano = { pw, ph, cfg: pcfg }; break; }
  }

  const slidePass = (from, to, withPano) => {
    const canvas = makeCanvas(w * (to - from), h);
    const tracks = [];
    for (let i = from; i < to; i++) {
      tracks.push({ name: slideName(i, job.n), slide: i, canvas: to - from === 1 ? canvas : makeCanvas(w, h), sink: h264Sink(w, h, cfg) });
    }
    if (withPano) tracks.push({ name: 'panorama', slide: null, canvas, sink: h264Sink(canvas.width, h, pano.cfg) });
    return { fx: makeFx(job, w, h), from, to, tracks, canvas, label: withPano ? 'Rendering' : slidesLabel(from, to, job.n) };
  };

  // Two slides and their panorama come out of a single pass. If that is too much for the
  // device, fall through to the pass-by-pass route.
  if (job.n === 2 && pano && pano.pw === w) {
    try {
      return { outs: await runPass(job, slidePass(0, 2, true), makeProgress(job.total)) };
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      console.error(e);
    }
  }

  // Long carousels: a few slides at a time, then the panorama. Each pass redraws the same mosaic.
  const passes = [];
  for (let i = 0; i < job.n; i += SLIDES_PER_PASS) passes.push([i, Math.min(job.n, i + SLIDES_PER_PASS)]);
  const progress = makeProgress(job.total * (passes.length + (pano ? 1 : 0)));
  const outs = [];
  while (passes.length) {
    const [from, to] = passes.shift();
    try {
      outs.push(...await runPass(job, slidePass(from, to, false), progress));
    } catch (e) {
      if (e instanceof Cancelled || to - from === 1) throw e;
      console.error(e); // too much at once for this phone: go one slide at a time
      for (let i = to - 1; i >= from; i--) passes.unshift([i, i + 1]);
    }
  }

  let panoFailed = !pano;
  if (pano) {
    try {
      const canvas = makeCanvas(pano.pw * job.n, pano.ph);
      const tracks = [{ name: 'panorama', slide: null, canvas, sink: h264Sink(canvas.width, canvas.height, pano.cfg) }];
      outs.push(...await runPass(job, { fx: makeFx(job, pano.pw, pano.ph), from: 0, to: job.n, tracks, canvas, label: 'Full panorama' }, progress));
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      console.error(e);
      panoFailed = true;
    }
  }
  return { outs, panoFailed };
}

// Fallback: real-time recording with MediaRecorder (slower, may give WebM).
function recorderSink(canvas, mime) {
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 8e6 });
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const done = new Promise((r) => { rec.onstop = () => r(new Blob(parts, { type: (mime || 'video/webm').split(';')[0] })); });
  rec.start();
  return {
    add() { track.requestFrame?.(); },
    async wait() {},
    finish() { rec.stop(); return done; },
    close() { if (rec.state !== 'inactive') rec.stop(); track.stop(); },
  };
}

async function exportRecorder(job) {
  if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder not available');
  const k = Math.min(1, 720 / Math.min(job.w, job.h));
  const w = even(job.w * k), h = even(job.h * k);
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const domCanvas = (cw, ch) => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; c.getContext('2d'); return c; };
  const pass = (name, slideW, slideH, from, to, label) => {
    const canvas = domCanvas(job.single ? slideW : slideW * (to - from), slideH);
    const slides = name ? [null] : Array.from({ length: to - from }, (_, k) => from + k);
    const tracks = slides.map((slide) => {
      const c = slide === null || slides.length === 1 ? canvas : domCanvas(slideW, slideH);
      return { name: name || slideName(slide, job.n), slide, canvas: c, sink: recorderSink(c, mime) };
    });
    return { fx: makeFx(job, slideW, slideH), from, to, tracks, canvas, label, pace: true };
  };
  const outs = [];
  if (job.single) {
    outs.push(...await runPass(job, pass('video', w, h, 0, job.n, 'Recording'), makeProgress(job.total)));
    return { outs };
  }
  const progress = makeProgress(job.total * (Math.ceil(job.n / SLIDES_PER_PASS) + 1));
  for (let i = 0; i < job.n; i += SLIDES_PER_PASS) {
    const to = Math.min(job.n, i + SLIDES_PER_PASS);
    outs.push(...await runPass(job, pass('', w, h, i, to, slidesLabel(i, to, job.n)), progress));
  }
  const [pw, ph] = panoSlideSize(w, h, job.n, 1920);
  let panoFailed = false;
  try {
    outs.push(...await runPass(job, pass('panorama', pw, ph, 0, job.n, 'Full panorama'), progress));
  } catch (e) {
    if (e instanceof Cancelled) throw e;
    console.error(e);
    panoFailed = true;
  }
  return { outs, panoFailed };
}
