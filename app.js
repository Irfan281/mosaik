import { MosaicEffect, makeCanvas } from './effect.js';
import { Mp4Writer } from './mp4.js';

const FPS = 30;
const $ = (id) => document.getElementById(id);
const sources = [null, null]; // { kind:'image'|'video', el, w, h, duration, thumb }
let seed = (Math.random() * 1e9) | 0;
let view = 'carousel';
let mode = 'carousel';
let ratio = [4, 5];
let previewFx = null;
let previewFrame = 0;
let lastTick = 0;
let busy = false;
const urls = [];

const settings = () => ({
  mode,
  fps: FPS,
  transition: +$('trans').value,
  duration: +$('dur').value,
  spread: +$('spread').value,
  flicker: +$('flick').value,
  grid: $('grid').checked,
  zoom: $('zoom').checked,
  quality: +$('quality').value,
});

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
function slideSize(short) {
  const [rw, rh] = ratio;
  return rw <= rh ? [even(short), even(short * rh / rw)] : [even(short * rw / rh), even(short)];
}

// ---------- media picking ----------
document.querySelectorAll('.pick input').forEach((input) => {
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const idx = +input.dataset.idx;
    const label = input.closest('.pick');
    try {
      const src = file.type.startsWith('video/') ? await loadVideo(file) : await loadImage(file);
      if (sources[idx]) disposeSource(sources[idx]);
      sources[idx] = src;
    } catch (e) {
      console.error(e);
      alert("This file can't be opened. Try another photo (JPG/PNG/WebP) or video (MP4/WebM).");
      return;
    }
    renderThumb(label, sources[idx]);
    if (sources[idx].kind === 'video') {
      const longest = Math.max(...sources.filter(Boolean).filter((s) => s.kind === 'video').map((s) => s.duration));
      $('dur').value = String(Math.min(30, Math.max(3, Math.round(longest))));
      syncOutputs();
    }
    onSourcesChanged();
  });
});

async function loadImage(file) {
  let bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const max = 2600;
  const big = Math.max(bmp.width, bmp.height);
  if (big > max) {
    const s = max / big;
    const small = await createImageBitmap(bmp, {
      resizeWidth: Math.round(bmp.width * s), resizeHeight: Math.round(bmp.height * s), resizeQuality: 'high',
    });
    bmp.close();
    bmp = small;
  }
  return { kind: 'image', el: bmp, w: bmp.width, h: bmp.height, url: URL.createObjectURL(file) };
}

function loadVideo(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('playsinline', '');
    const url = URL.createObjectURL(file);
    const fail = () => reject(new Error('video could not be opened'));
    v.onerror = fail;
    v.onloadeddata = () => {
      if (!v.videoWidth) return fail();
      v.play().catch(() => {});
      resolve({ kind: 'video', el: v, w: v.videoWidth, h: v.videoHeight, duration: v.duration || 1, url });
    };
    v.src = url;
  });
}

function disposeSource(s) {
  if (s.kind === 'image') s.el.close?.();
  else { s.el.pause(); s.el.removeAttribute('src'); s.el.load(); }
  URL.revokeObjectURL(s.url);
}

function renderThumb(label, s) {
  label.classList.remove('img', 'vid');
  const img = label.querySelector('img');
  const vid = label.querySelector('video');
  if (s.kind === 'image') { img.src = s.url; vid.removeAttribute('src'); label.classList.add('img'); }
  else { vid.src = s.url; vid.play().catch(() => {}); label.classList.add('vid'); }
  label.querySelector('.tag').textContent = s.kind === 'image' ? 'PHOTO' : `VIDEO ${s.duration.toFixed(1)}S`;
}

$('swap').addEventListener('click', () => {
  sources.reverse();
  renderThumb($('pickA'), sources[0]);
  renderThumb($('pickB'), sources[1]);
  onSourcesChanged();
});

function onSourcesChanged() {
  const ready = sources[0] && sources[1];
  $('swap').disabled = !ready;
  $('go').disabled = !ready || busy;
  if (ready) buildPreview();
}

// ---------- mode ----------
document.querySelectorAll('#modes button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#modes button').forEach((x) => x.classList.toggle('on', x === b));
  mode = b.dataset.mode;
  const single = mode === 'single';
  document.querySelector('.nA').textContent = single ? 'First' : 'Left';
  document.querySelector('.nB').textContent = single ? 'Second' : 'Right';
  $('ratioTitle').textContent = single ? 'Video ratio' : 'Ratio per slide';
  $('tabs').hidden = single;
  $('transRow').hidden = !single;
  syncOutputs();
  if (sources[0] && sources[1]) buildPreview();
}));

// ---------- ratio ----------
document.querySelectorAll('#ratios button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#ratios button').forEach((x) => x.classList.toggle('on', x === b));
  ratio = b.dataset.r.split(':').map(Number);
  syncOutputs();
  if (sources[0] && sources[1]) buildPreview();
}));

// ---------- settings ----------
const spreadLabel = (v) => (v < 0.8 ? 'thin' : v > 1.3 ? 'wide' : 'normal');
const speedLabel = (v) => (v === 0 ? 'still' : v < 0.7 ? 'slow' : v > 1.4 ? 'fast' : 'normal');
function syncOutputs() {
  $('durOut').textContent = `${$('dur').value} s`;
  $('transOut').textContent = `${(+$('trans').value).toFixed(1)} s`;
  $('spreadOut').textContent = spreadLabel(+$('spread').value);
  $('flickOut').textContent = speedLabel(+$('flick').value);
  const [w, h] = slideSize(+$('quality').value);
  $('ratioNote').textContent = mode === 'single' ? `Video ${w}×${h}` : `Slide ${w}×${h} · Panorama ${w * 2}×${h}`;
}
['dur', 'trans', 'spread', 'flick', 'grid', 'zoom', 'quality'].forEach((id) => $(id).addEventListener('input', () => {
  syncOutputs();
  if (sources[0] && sources[1]) buildPreview();
}));
$('reseed').addEventListener('click', () => { seed = (Math.random() * 1e9) | 0; if (sources[0] && sources[1]) buildPreview(); });
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
  view = t.dataset.view;
  sizeViewCanvas();
}));
syncOutputs();

// ---------- preview ----------
let prevW = 360, prevH = 450, prevPano = null;
const GAP = 10;

function buildPreview() {
  const s = settings();
  const [w, h] = slideSize(1080);
  const k = 450 / Math.max(w, h);
  prevW = even(w * k); prevH = even(h * k);
  previewFx = new MosaicEffect({ slideW: prevW, slideH: prevH, sources, seed, ...s });
  prevPano = makeCanvas(previewFx.PW, prevH);
  previewFrame = 0;
  sources.forEach((src) => { if (src.kind === 'video') src.el.play().catch(() => {}); });
  $('stage').classList.add('ready');
  sizeViewCanvas();
}

function sizeViewCanvas() {
  const c = $('view');
  c.width = mode === 'single' ? prevW : view === 'carousel' ? prevW * 2 + GAP : prevW * 2;
  c.height = prevH;
}

function drawView() {
  const c = $('view');
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  if (mode === 'single' || view === 'pano') { ctx.drawImage(prevPano, 0, 0); return; }
  for (let i = 0; i < 2; i++) {
    const x = i * (prevW + GAP);
    ctx.drawImage(prevPano, i * prevW, 0, prevW, prevH, x, 0, prevW, prevH);
  }
}

function tick(now) {
  requestAnimationFrame(tick);
  if (!previewFx || busy) return;
  if (now - lastTick < 1000 / FPS - 1) return;
  lastTick = now;
  const total = settings().duration * FPS;
  if (previewFrame >= total) { previewFx.reset(); previewFrame = 0; }
  previewFx.render(prevPano.getContext('2d'), previewFrame, total);
  previewFrame++;
  drawView();
}
requestAnimationFrame(tick);

// ---------- frame-accurate video seeking for export ----------
function seekTo(v, t) {
  return new Promise((resolve) => {
    if (Math.abs(v.currentTime - t) < 0.002 && v.readyState >= 2) return resolve();
    let done = false;
    const finish = () => { if (done) return; done = true; v.removeEventListener('seeked', finish); resolve(); };
    v.addEventListener('seeked', finish);
    setTimeout(finish, 1500);
    v.currentTime = t;
  });
}

// In single mode the second video starts playing when the transition starts.
async function prepareFrame(f, fx, total) {
  const startB = fx.single ? fx.transitionFrames(total).a : 0;
  await Promise.all(sources.map((s, i) => {
    if (s.kind !== 'video') return null;
    const t = Math.max(0, f - (i === 1 ? startB : 0)) / FPS;
    const d = Math.max(0.05, s.duration - 0.04);
    return seekTo(s.el, t % d);
  }));
}

function pauseVideos() { sources.forEach((s) => s && s.kind === 'video' && s.el.pause()); }
function playVideos() { sources.forEach((s) => s && s.kind === 'video' && s.el.play().catch(() => {})); }

// ---------- export ----------
$('go').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  $('go').disabled = true;
  $('progress').hidden = false;
  $('results').hidden = true;
  pauseVideos();
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    const outs = (typeof VideoEncoder !== 'undefined') ? await exportWebCodecs() : await exportRecorder();
    showResults(outs);
  } catch (e) {
    console.error(e);
    try {
      setStatus('Fast mode failed, trying backup mode (takes as long as the video)…', 0);
      showResults(await exportRecorder());
    } catch (e2) {
      console.error(e2);
      setStatus("Sorry, this browser can't make the video yet. Try the latest Chrome.", 0);
    }
  } finally {
    try { await lock?.release(); } catch {}
    busy = false;
    playVideos();
    $('go').disabled = !(sources[0] && sources[1]);
  }
});

function setStatus(text, frac) {
  $('status').textContent = text;
  if (frac != null) $('bar').style.width = `${Math.round(frac * 100)}%`;
}

const CODECS = ['avc1.640033', 'avc1.640034', 'avc1.640032', 'avc1.64002A', 'avc1.640028', 'avc1.4D4033', 'avc1.42E033', 'avc1.42E028', 'avc1.42E01F'];

async function findConfig(width, height, bitrate) {
  for (const codec of CODECS) {
    const cfg = { codec, width, height, bitrate, framerate: FPS, avc: { format: 'avc' } };
    try {
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r.supported) return r.config;
    } catch {}
  }
  return null;
}

function makeTrack(name, width, height, config) {
  const writer = new Mp4Writer({ width, height, fps: FPS });
  let error = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => writer.addChunk(chunk, meta),
    error: (e) => { error = e; },
  });
  encoder.configure(config);
  return { name, width, height, writer, encoder, get error() { return error; } };
}

const bitrateFor = (w, h) => Math.round(Math.min(24e6, Math.max(4e6, w * h * FPS * 0.2)));

async function exportWebCodecs() {
  const s = settings();
  const [slideW, slideH] = slideSize(s.quality);
  const total = s.duration * FPS;

  setStatus('Checking your device…', 0);
  let sW = slideW, sH = slideH;
  let slideCfg = await findConfig(sW, sH, bitrateFor(sW, sH));
  if (!slideCfg) { // shrink until the encoder accepts it
    const k = 1920 / Math.max(sW, sH);
    if (k < 1) { sW = even(sW * k); sH = even(sH * k); slideCfg = await findConfig(sW, sH, bitrateFor(sW, sH)); }
  }
  if (!slideCfg) throw new Error('H.264 not supported');
  const fx = new MosaicEffect({ slideW: sW, slideH: sH, sources, seed, ...s });
  if (fx.single) {
    const frame = makeCanvas(sW, sH);
    const fctx = frame.getContext('2d');
    const t = makeTrack('video', sW, sH, slideCfg);
    for (let f = 0; f < total; f++) {
      await prepareFrame(f, fx, total);
      fx.render(fctx, f, total);
      if (t.error) throw t.error;
      const vf = new VideoFrame(frame, { timestamp: Math.round(f * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
      t.encoder.encode(vf, { keyFrame: f % (FPS * 2) === 0 });
      vf.close();
      while (t.encoder.encodeQueueSize > 3) await new Promise((r) => setTimeout(r, 4));
      if (f % 5 === 0) setStatus(`Rendering frame ${f + 1} of ${total}…`, (f + 1) / total * 0.95);
    }
    setStatus('Saving video…', 0.97);
    await t.encoder.flush();
    t.encoder.close();
    if (t.error) throw t.error;
    setStatus('Done!', 1);
    return [{ name: 'video', blob: t.writer.finish(), w: sW, h: sH, ext: 'mp4' }];
  }

  let panoW = sW * 2, panoH = sH;
  let panoCfg = await findConfig(panoW, panoH, bitrateFor(panoW, panoH));
  for (const maxSide of [1920, 1280]) { // hardware encoders often cap the width
    if (panoCfg) break;
    const k = Math.min(1, maxSide / Math.max(sW * 2, sH));
    panoW = even(sW * 2 * k); panoH = even(sH * k);
    panoCfg = await findConfig(panoW, panoH, bitrateFor(panoW, panoH));
  }

  const pano = makeCanvas(sW * 2, sH);
  const panoCtx = pano.getContext('2d');
  const panoOut = panoW === sW * 2 ? pano : makeCanvas(panoW, panoH);
  const slides = [makeCanvas(sW, sH), makeCanvas(sW, sH)];
  const slideSrc = (i) => () => { slides[i].getContext('2d').drawImage(pano, i * sW, 0, sW, sH, 0, 0, sW, sH); return slides[i]; };

  const tracks = [
    { src: slideSrc(0), t: makeTrack('slide-1', sW, sH, slideCfg) },
    { src: slideSrc(1), t: makeTrack('slide-2', sW, sH, slideCfg) },
  ];
  if (panoCfg) tracks.push({ src: () => {
    if (panoOut !== pano) panoOut.getContext('2d').drawImage(pano, 0, 0, panoW, panoH);
    return panoOut;
  }, t: makeTrack('panorama', panoW, panoH, panoCfg) });

  for (let f = 0; f < total; f++) {
    await prepareFrame(f, fx, total);
    fx.render(panoCtx, f, total);
    for (const tr of tracks) {
      if (tr.t.error) throw tr.t.error;
      const vf = new VideoFrame(tr.src(), { timestamp: Math.round(f * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
      tr.t.encoder.encode(vf, { keyFrame: f % (FPS * 2) === 0 });
      vf.close();
    }
    while (tracks.some((tr) => tr.t.encoder.encodeQueueSize > 3)) await new Promise((r) => setTimeout(r, 4));
    if (f % 5 === 0) setStatus(`Rendering frame ${f + 1} of ${total}…`, (f + 1) / total * 0.95);
  }
  setStatus('Saving videos…', 0.97);
  await Promise.all(tracks.map((tr) => tr.t.encoder.flush()));
  tracks.forEach((tr) => tr.t.encoder.close());
  for (const tr of tracks) if (tr.t.error) throw tr.t.error;
  const outs = tracks.map((tr) => ({ name: tr.t.name, blob: tr.t.writer.finish(), w: tr.t.width, h: tr.t.height, ext: 'mp4' }));
  setStatus('Done!', 1);
  return outs;
}

// Fallback: real-time recording with MediaRecorder (slower, may give WebM).
async function exportRecorder() {
  if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder not available');
  const s = settings();
  const [slideW, slideH] = slideSize(Math.min(s.quality, 720));
  const total = s.duration * FPS;
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const ext = mime.includes('mp4') ? 'mp4' : 'webm';

  const fx = new MosaicEffect({ slideW, slideH, sources, seed, ...s });
  const pano = document.createElement('canvas'); pano.width = fx.PW; pano.height = slideH;
  const slides = fx.single ? [] : [0, 1].map(() => { const c = document.createElement('canvas'); c.width = slideW; c.height = slideH; return c; });
  const targets = fx.single ? [{ name: 'video', canvas: pano }]
    : [{ name: 'slide-1', canvas: slides[0] }, { name: 'slide-2', canvas: slides[1] }, { name: 'panorama', canvas: pano }];
  const outs = targets.map((o) => {
    const stream = o.canvas.captureStream(0);
    const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 8e6 });
    const parts = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const done = new Promise((r) => { rec.onstop = () => r(new Blob(parts, { type: mime || 'video/webm' })); });
    rec.start();
    return { ...o, track: stream.getVideoTracks()[0], rec, done };
  });
  const pctx = pano.getContext('2d');
  let next = performance.now();
  for (let f = 0; f < total; f++) {
    await prepareFrame(f, fx, total);
    fx.render(pctx, f, total);
    slides.forEach((c, i) => c.getContext('2d').drawImage(pano, i * slideW, 0, slideW, slideH, 0, 0, slideW, slideH));
    outs.forEach((o) => o.track.requestFrame && o.track.requestFrame());
    setStatus(`Recording frame ${f + 1} of ${total}…`, (f + 1) / total);
    next += 1000 / FPS;
    await new Promise((r) => setTimeout(r, Math.max(0, next - performance.now())));
  }
  outs.forEach((o) => o.rec.stop());
  const res = [];
  for (const o of outs) res.push({ name: o.name, blob: await o.done, w: o.canvas.width, h: o.canvas.height, ext });
  setStatus('Done!', 1);
  return res;
}

function showResults(outs) {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  const box = $('files');
  box.innerHTML = '';
  const nice = { 'slide-1': 'Slide 1 · left', 'slide-2': 'Slide 2 · right', panorama: 'Full panorama', video: 'Video' };
  const files = [];
  for (const o of outs) {
    const fname = `mosaik-${o.name}.${o.ext}`;
    const file = new File([o.blob], fname, { type: o.blob.type || 'video/mp4' });
    if (o.name.startsWith('slide') || o.name === 'video') files.push(file);
    const url = URL.createObjectURL(file);
    urls.push(url);
    const div = document.createElement('div');
    div.className = 'file';
    div.innerHTML = `<video src="${url}" muted loop autoplay playsinline></video>
      <div class="row"><span><b>${nice[o.name]}</b>${o.w}×${o.h} · ${(o.blob.size / 1e6).toFixed(1)} MB</span>
      <a href="${url}" download="${fname}">Download</a></div>`;
    box.appendChild(div);
  }
  const hasMp4 = outs.every((o) => o.ext === 'mp4');
  const single = outs.length === 1;
  $('resultHint').textContent = (single ? 'Your video is ready to post.'
    : 'Post Slide 1 then Slide 2 as a carousel. On Threads, pinch the carousel to see it as one panorama.') +
    (hasMp4 ? '' : " This browser can only make WebM; if an app won't take it, try the latest Chrome.");
  const share = $('shareCarousel');
  share.textContent = single ? 'Share video' : 'Share both slides (carousel)';
  share.hidden = !(navigator.canShare && navigator.canShare({ files }));
  share.onclick = async () => { try { await navigator.share({ files }); } catch {} };
  $('results').hidden = false;
  $('results').scrollIntoView({ behavior: 'smooth' });
}
