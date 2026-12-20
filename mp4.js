// Minimal MP4 (H.264) muxer, written from scratch.
// Takes EncodedVideoChunks (avc format, length-prefixed NALs) + avcC description
// and produces a "faststart" MP4 (moov before mdat) that plays on Android/Threads/IG.

export class Mp4Writer {
  constructor({ width, height, fps }) {
    this.width = width;
    this.height = height;
    this.fps = fps;
    this.samples = []; // { data: Uint8Array, key: bool }
    this.avcC = null;
  }

  addChunk(chunk, meta) {
    if (meta && meta.decoderConfig && meta.decoderConfig.description && !this.avcC) {
      const d = meta.decoderConfig.description;
      this.avcC = new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
    }
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.samples.push({ data, key: chunk.type === 'key' });
  }

  finish() {
    if (!this.avcC) throw new Error('Encoder gave no H.264 config (avcC).');
    const ftyp = box('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('avc1'), str('mp41'));
    const mdatPayload = this.samples.reduce((n, s) => n + s.data.length, 0);
    const mdatHeader = 8;
    // First pass to learn moov size (stco uses fixed 32-bit entries, so size doesn't change).
    let moov = this._moov(0);
    const firstOffset = ftyp.length + moov.length + mdatHeader;
    moov = this._moov(firstOffset);

    const total = ftyp.length + moov.length + mdatHeader + mdatPayload;
    const out = new Uint8Array(total);
    let p = 0;
    out.set(ftyp, p); p += ftyp.length;
    out.set(moov, p); p += moov.length;
    out.set(u32(mdatHeader + mdatPayload), p); p += 4;
    out.set(str('mdat'), p); p += 4;
    for (const s of this.samples) { out.set(s.data, p); p += s.data.length; }
    return new Blob([out], { type: 'video/mp4' });
  }

  _moov(firstOffset) {
    const n = this.samples.length;
    const mediaTimescale = this.fps * 1000;
    const delta = 1000;
    const mediaDuration = n * delta;
    const movieTimescale = 1000;
    const movieDuration = Math.round((n / this.fps) * 1000);
    const W = this.width, H = this.height;

    const matrix = concat(u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000));

    const mvhd = fullbox('mvhd', 0, 0,
      u32(0), u32(0), u32(movieTimescale), u32(movieDuration),
      u32(0x00010000), u16(0x0100), u16(0), u32(0), u32(0),
      matrix, zeros(24), u32(2));

    const tkhd = fullbox('tkhd', 0, 3,
      u32(0), u32(0), u32(1), u32(0), u32(movieDuration),
      u32(0), u32(0), u16(0), u16(0), u16(0), u16(0),
      matrix, u32(W << 16), u32(H << 16));

    const mdhd = fullbox('mdhd', 0, 0, u32(0), u32(0), u32(mediaTimescale), u32(mediaDuration), u16(0x55c4), u16(0));
    const hdlr = fullbox('hdlr', 0, 0, u32(0), str('vide'), zeros(12), str('VideoHandler'), new Uint8Array([0]));
    const vmhd = fullbox('vmhd', 0, 1, zeros(8));
    const dref = fullbox('dref', 0, 0, u32(1), fullbox('url ', 0, 1));
    const dinf = box('dinf', dref);

    const avc1 = box('avc1',
      zeros(6), u16(1),           // reserved, data_reference_index
      zeros(16),                  // pre_defined + reserved
      u16(W), u16(H),
      u32(0x00480000), u32(0x00480000),
      u32(0), u16(1),             // reserved, frame_count
      zeros(32),                  // compressorname
      u16(0x0018), u16(0xffff),   // depth, pre_defined
      box('avcC', this.avcC));
    const stsd = fullbox('stsd', 0, 0, u32(1), avc1);
    const stts = fullbox('stts', 0, 0, u32(1), u32(n), u32(delta));

    const keys = [];
    this.samples.forEach((s, i) => { if (s.key) keys.push(i + 1); });
    const stss = fullbox('stss', 0, 0, u32(keys.length), ...keys.map(u32));
    const stsc = fullbox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
    const stsz = fullbox('stsz', 0, 0, u32(0), u32(n), ...this.samples.map(s => u32(s.data.length)));
    const offsets = [];
    let off = firstOffset;
    for (const s of this.samples) { offsets.push(u32(off)); off += s.data.length; }
    const stco = fullbox('stco', 0, 0, u32(n), ...offsets);

    const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, mdia);
    return box('moov', mvhd, trak);
  }
}

function u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0); return b; }
function u16(v) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v & 0xffff); return b; }
function str(s) { return new TextEncoder().encode(s); }
function zeros(n) { return new Uint8Array(n); }
function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function box(type, ...payload) {
  const body = concat(...payload);
  return concat(u32(8 + body.length), str(type), body);
}
function fullbox(type, version, flags, ...payload) {
  return box(type, new Uint8Array([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...payload);
}
