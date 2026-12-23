import { MosaicEffect, makeCanvas, cellGrid } from './effect.js';
import { FPS, Cancelled, even, makeVideos, panoSlideSize, seekTo } from './export.js';

const MIN_ITEMS = 2;
const MAX_ITEMS = 20;         // Instagram and Threads carousels stop at 20
const MAX_VIDEOS = 10;        // every open video needs its own decoder, and phones run out
const MAX_SINGLE_SECONDS = 90;
const SHARE_MAX_FILES = 10;   // Chrome's limits for one share
const SHARE_MAX_BYTES = 50 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
let items = []; // { kind:'image'|'video', el, w, h, duration, thumb, live }
let seed = (Math.random() * 1e9) | 0;
let view = 'carousel';
let mode = 'carousel';
let ratio = [4, 5];
let busy = false;
let adding = false;
let cancelled = false;
let timeTouched = { dur: false, each: false };
const urls = [];

const ready = () => items.length >= MIN_ITEMS;

// Single mode: seconds per item, kept low enough for the whole video to stay under the limit.
const eachMax = () => Math.min(15, Math.floor((MAX_SINGLE_SECONDS / Math.max(MIN_ITEMS, items.length)) * 2) / 2);
const eachSeconds = () => Math.min(+$('each').value, eachMax());
const count = () => Math.max(MIN_ITEMS, items.length);

const settings = () => ({
  mode,
  fps: FPS,
  transition: +$('trans').value,
  duration: mode === 'single' ? eachSeconds() * count() : +$('dur').value,
  spread: +$('spread').value,
  flicker: +$('flick').value,
  grid: $('grid').checked,
  zoom: $('zoom').checked,
  quality: +$('quality').value,
});

function slideSize(short) {
  const [rw, rh] = ratio;
  return rw <= rh ? [even(short), even(short * rh / rw)] : [even(short * rw / rh), even(short)];
}

// ---------- media ----------
$('add').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  await addFiles(files);
});

async function addFiles(files, replaceAt = -1) {
  if (!files.length || adding || busy) return;
  adding = true;
  $('addTile').classList.add('loading');
  const notes = [];
  let failed = 0, overItems = 0, overVideos = 0;
  const compact = items.length + files.length > 8; // many pictures: keep each one smaller in memory
  for (let k = 0; k < files.length; k++) {
    const file = files[k];
    const isVideo = file.type.startsWith('video/');
    const old = replaceAt >= 0 ? items[replaceAt] : null;
    if (!old && items.length >= MAX_ITEMS) { overItems++; continue; }
    const videos = items.filter((s) => s !== old && s.kind === 'video').length;
    if (isVideo && videos >= MAX_VIDEOS) { overVideos++; continue; }
    if (files.length > 1) $('addText').textContent = `Adding ${k + 1} of ${files.length}`;
    try {
      const src = isVideo ? await loadVideo(file) : await loadImage(file, compact ? 2048 : 2600);
      if (old) { disposeSource(old); items[replaceAt] = src; } else items.push(src);
      renderMedia();
    } catch (err) {
      console.error(err);
      failed++;
    }
  }
  adding = false;
  $('addTile').classList.remove('loading');
  if (overItems) notes.push(`A carousel holds up to ${MAX_ITEMS}, so ${overItems} ${overItems > 1 ? 'files were' : 'file was'} left out.`);
  if (overVideos) notes.push(`Up to ${MAX_VIDEOS} videos fit in one project, so ${overVideos} ${overVideos > 1 ? 'were' : 'was'} left out.${items.length < MAX_ITEMS ? ' Photos can still be added.' : ''}`);
  if (failed) notes.push(`${failed} ${failed > 1 ? "files" : "file"} couldn't be opened. Try JPG, PNG, WebP, MP4 or WebM.`);
  $('mediaNote').textContent = notes.join(' ');
  $('mediaNote').hidden = !notes.length;
  suggestTimes();
  onItemsChanged();
}

// Videos set the length until the sliders are moved by hand.
function suggestTimes() {
  const longest = Math.max(0, ...items.filter((s) => s.kind === 'video' && isFinite(s.duration)).map((s) => s.duration));
  if (!longest) return;
  if (!timeTouched.dur) $('dur').value = String(Math.min(30, Math.max(3, Math.round(longest))));
  if (!timeTouched.each) $('each').value = String(Math.min(5, Math.max(3, Math.round(longest))));
}

function makeThumb(el, w, h) {
  const c = document.createElement('canvas');
  const k = Math.min(1, 360 / Math.min(w, h));
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(el, 0, 0, c.width, c.height);
  return c;
}

const isBlank = (c) => c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3] === 0;

async function loadImage(file, max) {
  let bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const big = Math.max(bmp.width, bmp.height);
  if (big > max) {
    const s = max / big;
    const small = await createImageBitmap(bmp, {
      resizeWidth: Math.round(bmp.width * s), resizeHeight: Math.round(bmp.height * s), resizeQuality: 'high',
    });
    bmp.close();
    bmp = small;
  }
  return { kind: 'image', el: bmp, w: bmp.width, h: bmp.height, thumb: makeThumb(bmp, bmp.width, bmp.height) };
}

function loadVideo(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('playsinline', '');
    const url = URL.createObjectURL(file);
    let timer = 0;
    const fail = () => {
      clearTimeout(timer);
      v.onerror = v.onloadeddata = null;
      v.removeAttribute('src'); v.load();
      URL.revokeObjectURL(url);
      reject(new Error('video could not be opened'));
    };
    timer = setTimeout(fail, 20000);
    v.onerror = fail;
    v.onloadeddata = async () => {
      if (!v.videoWidth) return fail();
      clearTimeout(timer);
      v.onerror = v.onloadeddata = null;
      const duration = v.duration || 1;
      await seekTo(v, isFinite(duration) ? Math.min(0.3, duration / 2) : 0); // first frames are often black
      // Right after loading, some decoders say they are ready a moment before a frame can be drawn.
      let thumb = makeThumb(v, v.videoWidth, v.videoHeight);
      for (let tries = 0; tries < 10 && isBlank(thumb); tries++) {
        await new Promise((r) => setTimeout(r, 80));
        thumb = makeThumb(v, v.videoWidth, v.videoHeight);
      }
      resolve({ kind: 'video', el: v, w: v.videoWidth, h: v.videoHeight, duration, url, live: false, thumb });
    };
    v.src = url;
  });
}

function disposeSource(s) {
  if (s.kind === 'image') { s.el.close?.(); return; }
  s.el.pause(); s.el.removeAttribute('src'); s.el.load();
  URL.revokeObjectURL(s.url);
}

function button(text, label, onClick, disabled = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}

function renderMedia() {
  const box = $('media');
  box.querySelectorAll('.item').forEach((el) => el.remove());
  items.forEach((s, i) => {
    const el = document.createElement('div');
    el.className = 'item';
    const pick = document.createElement('label');
    pick.className = 'pick';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,video/*';
    input.setAttribute('aria-label', `Replace item ${i + 1}`);
    input.addEventListener('change', () => addFiles([...input.files].slice(0, 1), items.indexOf(s)));
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = i + 1;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = s.kind === 'image' ? 'PHOTO' : isFinite(s.duration) ? `VIDEO ${s.duration.toFixed(1)}S` : 'VIDEO';
    pick.append(input, s.thumb, num, tag);
    const ctl = document.createElement('div');
    ctl.className = 'ctl';
    ctl.append(
      button('←', `Move item ${i + 1} earlier`, () => move(i, -1), i === 0),
      button('✕', `Remove item ${i + 1}`, () => remove(i)),
      button('→', `Move item ${i + 1} later`, () => move(i, 1), i === items.length - 1),
    );
    el.append(pick, ctl);
    box.insertBefore(el, $('addTile'));
  });
  box.classList.toggle('none', !items.length);
  box.classList.toggle('many', items.length > 2);
  $('addTile').hidden = items.length >= MAX_ITEMS;
  $('addText').textContent = items.length ? 'Add more' : 'Add media';
  $('count').textContent = items.length ? `${items.length} / ${MAX_ITEMS}` : '';
  $('reverse').textContent = items.length > 2 ? '⇄ Reverse order' : '⇄ Swap order';
  $('reverse').disabled = items.length < 2;
  $('clear').hidden = items.length < 2;
}

function move(i, step) {
  const j = i + step;
  if (busy || adding || j < 0 || j >= items.length) return;
  [items[i], items[j]] = [items[j], items[i]];
  renderMedia();
  const buttons = $('media').querySelectorAll('.item')[j].querySelectorAll('.ctl button');
  const same = buttons[step < 0 ? 0 : 2];
  (same.disabled ? buttons[step < 0 ? 2 : 0] : same).focus({ preventScroll: true });
  onItemsChanged();
}

function remove(i) {
  if (busy || adding) return;
  const [gone] = items.splice(i, 1);
  renderMedia();
  onItemsChanged();
  disposeSource(gone);
}

$('reverse').addEventListener('click', () => {
  if (busy || adding) return;
  items.reverse();
  renderMedia();
  onItemsChanged();
});

$('clear').addEventListener('click', () => {
  if (busy || adding) return;
  const gone = items;
  items = [];
  $('mediaNote').hidden = true;
  renderMedia();
  onItemsChanged();
  gone.forEach(disposeSource);
});

function onItemsChanged() {
  $('go').disabled = !ready() || busy;
  syncOutputs();
  if (ready()) buildPreview();
  else { stopVideos(); previewFx = null; $('stage').classList.remove('ready'); }
}

// ---------- mode ----------
document.querySelectorAll('#modes button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#modes button').forEach((x) => x.classList.toggle('on', x === b));
  mode = b.dataset.mode;
  const single = mode === 'single';
  $('ratioTitle').textContent = single ? 'Video ratio' : 'Ratio per slide';
  $('tabs').hidden = single;
  $('transRow').hidden = !single;
  $('eachRow').hidden = !single;
  $('durRow').hidden = single;
  $('scroller').scrollLeft = 0;
  refresh();
}));

// ---------- ratio ----------
document.querySelectorAll('#ratios button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#ratios button').forEach((x) => x.classList.toggle('on', x === b));
  ratio = b.dataset.r.split(':').map(Number);
  refresh();
}));

// ---------- settings ----------
const spreadLabel = (v) => (v < 0.8 ? 'thin' : v > 1.3 ? 'wide' : 'normal');
const speedLabel = (v) => (v === 0 ? 'still' : v < 0.7 ? 'slow' : v > 1.4 ? 'fast' : 'normal');
const secs = (v) => `${+v.toFixed(1)} s`;
function syncOutputs() {
  const n = count();
  const each = eachSeconds();
  $('durOut').textContent = `${$('dur').value} s`;
  $('eachOut').textContent = `${secs(each)} × ${n} = ${secs(each * n)}${+$('each').value > each ? ' (max)' : ''}`;
  $('transOut').textContent = secs(n > 2 ? Math.min(+$('trans').value, each) : Math.min(+$('trans').value, each * n));
  $('spreadOut').textContent = spreadLabel(+$('spread').value);
  $('flickOut').textContent = speedLabel(+$('flick').value);
  const [w, h] = slideSize(+$('quality').value);
  const [pw, ph] = panoSlideSize(w, h, n);
  $('ratioNote').textContent = mode === 'single' ? `Video ${w}×${h}` : `${n} slides ${w}×${h} · Panorama ${pw * n}×${ph}`;
  $('panoNote').hidden = mode === 'single' || pw === w;
}
function refresh() {
  syncOutputs();
  if (ready()) buildPreview();
}
['dur', 'each', 'trans', 'spread', 'flick', 'grid', 'zoom', 'quality'].forEach((id) => $(id).addEventListener('input', () => {
  if (id in timeTouched) timeTouched[id] = true;
  refresh();
}));
$('reseed').addEventListener('click', () => { seed = (Math.random() * 1e9) | 0; refresh(); });
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  if (busy) return;
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
  view = t.dataset.view;
  sizeViewCanvas();
}));

// ---------- preview ----------
let previewFx = null, previewFrame = 0, previewTotal = 0, lastTick = 0;
let prevW = 360, prevH = 450, prevPano = null;
const GAP = 10;

function buildPreview() {
  const s = settings();
  const n = items.length;
  const [w, h] = slideSize(1080);
  // Phones can't hold canvases much wider than 8000 px.
  const k = Math.min(450 / Math.max(w, h), 7800 / (n * w));
  prevW = even(w * k); prevH = even(h * k);
  previewFx = new MosaicEffect({ slideW: prevW, slideH: prevH, sources: items.slice(), seed, ...s, cells: cellGrid(w, h) });
  prevPano = makeCanvas(previewFx.PW, prevH);
  previewFrame = 0;
  previewTotal = Math.round(s.duration * FPS);
  stopVideos();
  $('stage').classList.add('ready');
  sizeViewCanvas();
}

const viewGap = () => (mode === 'carousel' && view === 'carousel' ? GAP : 0);

function sizeViewCanvas() {
  if (!previewFx) return;
  const c = $('view');
  const n = previewFx.n;
  const gap = viewGap();
  c.width = mode === 'single' ? prevW : n * prevW + (n - 1) * gap;
  c.height = prevH;
  // Up to two slides fit the frame; a longer panorama scrolls sideways.
  const scrolls = mode === 'carousel' && n > 2;
  const shown = ratio[0] > ratio[1] ? 1.3 : 1.9;
  c.style.width = scrolls ? `${(n / shown) * 100}%` : '100%';
  $('swipe').hidden = !scrolls;
  $('swipe').textContent = `Swipe the preview to see all ${n} slides`;
}

// Slides currently visible in the sideways scroller, as [from, to).
function visibleSlides() {
  const n = previewFx.n;
  if (mode === 'single' || n <= 2) return [0, n];
  const box = $('scroller');
  const slide = $('view').clientWidth / n || 1;
  const from = Math.max(0, Math.min(n - 1, Math.floor(box.scrollLeft / slide)));
  return [from, Math.max(from + 1, Math.min(n, Math.ceil((box.scrollLeft + box.clientWidth) / slide)))];
}

// Only the videos in view play, so a phone never decodes more than a few at once.
function playOnly(active, restart) {
  items.forEach((s) => {
    if (s.kind !== 'video') return;
    if (!active.includes(s)) {
      if (s.live) { s.el.pause(); s.live = false; }
    } else if (!s.live) {
      s.live = true;
      if (restart) s.el.currentTime = 0;
      s.el.play().catch(() => {});
    }
  });
}
const stopVideos = () => playOnly([], false);

function tick(now) {
  requestAnimationFrame(tick);
  if (!previewFx || busy) return;
  if (now - lastTick < 1000 / FPS - 1) return;
  lastTick = now;
  const r = $('stage').getBoundingClientRect();
  if (r.bottom < 0 || r.top > innerHeight) { stopVideos(); return; }

  if (previewFrame >= previewTotal) { previewFx.reset(); previewFrame = 0; if (mode === 'single') stopVideos(); }
  const [from, to] = visibleSlides();
  playOnly(previewFx.sourcesAt(previewFrame, previewTotal, from, to).map((i) => previewFx.o.sources[i]), mode === 'single');
  const pctx = prevPano.getContext('2d');
  pctx.save();
  if (mode === 'carousel') pctx.translate(from * prevW, 0);
  previewFx.render(pctx, previewFrame, previewTotal, from, to);
  pctx.restore();
  previewFrame++;

  const ctx = $('view').getContext('2d');
  if (mode === 'single') { ctx.drawImage(prevPano, 0, 0); return; }
  const gap = viewGap();
  for (let i = from; i < to; i++) {
    ctx.drawImage(prevPano, i * prevW, 0, prevW, prevH, i * (prevW + gap), 0, prevW, prevH);
  }
}

// ---------- export ----------
function setBusy(on) {
  busy = on;
  document.querySelectorAll('.lock').forEach((el) => { el.inert = on; });
  $('go').hidden = on;
  $('cancel').hidden = !on;
  $('go').disabled = !ready();
}

$('cancel').addEventListener('click', () => { cancelled = true; setStatus('Stopping…'); });

$('go').addEventListener('click', async () => {
  if (busy || adding || !ready()) return;
  setBusy(true);
  cancelled = false;
  $('progress').hidden = false;
  $('results').hidden = true;
  stopVideos();
  let lock = null;
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  try {
    const job = makeJob();
    const result = await makeVideos(job, { status: setStatus, cancelled: () => cancelled });
    setStatus('Done!', 1);
    showResults(result, job);
  } catch (e) {
    if (e instanceof Cancelled) $('progress').hidden = true;
    else {
      console.error(e);
      setStatus("Sorry, this browser can't make the video. Try fewer videos, Light quality, or the latest Chrome.", 0);
    }
  } finally {
    try { await lock?.release(); } catch {}
    setBusy(false);
  }
});

function setStatus(text, frac) {
  $('status').textContent = text;
  if (frac != null) $('bar').style.width = `${Math.round(frac * 100)}%`;
}

// Everything an export needs, frozen at the moment the button is pressed.
function makeJob() {
  const s = settings();
  const [w, h] = slideSize(s.quality);
  return { s, seed, sources: items.slice(), n: items.length, single: mode === 'single', w, h, total: Math.round(s.duration * FPS), cells: cellGrid(w, h) };
}

// ---------- results ----------
// Result videos only play while they are on screen.
const onScreen = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (e.isIntersecting) e.target.play().catch(() => {}); else e.target.pause();
}), { threshold: 0.25 });

// Splits files into groups that the phone's share sheet accepts.
function shareGroups(files) {
  const groups = [];
  let size = 0;
  for (const f of files) {
    const g = groups[groups.length - 1];
    if (!g || g.length >= SHARE_MAX_FILES || size + f.size > SHARE_MAX_BYTES) { groups.push([f]); size = f.size; }
    else { g.push(f); size += f.size; }
  }
  return groups;
}

function showResults({ outs, panoFailed }, job) {
  urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  onScreen.disconnect();
  const strip = $('slides'), rest = $('files');
  strip.innerHTML = '';
  rest.innerHTML = '';
  const files = [], links = [];
  for (const o of outs) {
    const ext = o.blob.type.includes('webm') ? 'webm' : 'mp4';
    const fname = `mosaik-${o.name}.${ext}`;
    const file = new File([o.blob], fname, { type: o.blob.type || 'video/mp4' });
    const url = URL.createObjectURL(file);
    urls.push(url);
    const title = o.slide !== null ? `Slide ${o.slide + 1}` : o.name === 'panorama' ? 'Full panorama' : 'Video';
    const div = document.createElement('div');
    div.className = 'file';
    div.innerHTML = `<video src="${url}" muted loop playsinline preload="metadata"></video>
      <div class="row"><span><b>${title}</b>${o.w}×${o.h} · ${(o.blob.size / 1e6).toFixed(1)} MB</span>
      <a href="${url}" download="${fname}">Download</a></div>`;
    (o.slide !== null ? strip : rest).appendChild(div);
    onScreen.observe(div.querySelector('video'));
    if (o.name !== 'panorama') { files.push(file); links.push(div.querySelector('a')); }
  }
  strip.hidden = job.single;
  strip.classList.toggle('two', job.n === 2);
  strip.scrollLeft = 0;

  const notes = [job.single ? 'Your video is ready to post.'
    : `Post ${job.n === 2 ? 'slide 1, then slide 2' : `slides 1 to ${job.n} in order`} as a carousel. On Threads, pinch the carousel to see it as one panorama.`];
  if (panoFailed) notes.push("The full panorama file was too big for this device, but every slide is here.");
  if (outs.some((o) => o.blob.type.includes('webm'))) notes.push("This browser can only make WebM; if an app won't take it, try the latest Chrome.");
  $('resultHint').textContent = notes.join(' ');

  const box = $('shares');
  box.innerHTML = '';
  if (navigator.canShare && navigator.canShare({ files: files.slice(0, 1) })) {
    let first = 1;
    const groups = shareGroups(files);
    for (const g of groups) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'primary';
      const last = first + g.length - 1;
      b.textContent = job.single ? 'Share video' : groups.length === 1 ? `Share all ${job.n} slides` : first === last ? `Share slide ${first}` : `Share slides ${first}–${last}`;
      first = last + 1;
      b.addEventListener('click', async () => {
        try { await navigator.share({ files: g }); } catch (e) {
          if (e.name !== 'AbortError') $('resultHint').textContent = "Your phone didn't accept these files for sharing. Use Download, then pick them in the app.";
        }
      });
      box.appendChild(b);
    }
  }
  $('saveAll').hidden = links.length < 2;
  $('saveAll').textContent = `↓ Download all ${links.length} slides`;
  $('saveAll').onclick = async () => {
    for (const a of links) { a.click(); await new Promise((r) => setTimeout(r, 500)); }
  };
  $('results').hidden = false;
  $('results').scrollIntoView({ behavior: 'smooth' });
}

renderMedia();
syncOutputs();
requestAnimationFrame(tick);
