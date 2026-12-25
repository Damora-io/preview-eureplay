/* Film Room engine (Damora, our own, 2026-12-24). No libraries.
   Reads the MP4 itself, decodes only the pictures around the playhead, both directions, and keeps them on the graphics card.
   Frame-exact in reverse because every group of pictures is decoded whole before it is needed.
   WebCodecs where the browser has it (Chrome, Edge, Safari 16.4+, and only on https, localhost or a local file);
   everywhere else VideoEngine drives a normal <video> by seeking. Same interface:
     n, fps, w, h, update(pos, vel), has(i), render(view) -> frame on screen, close() */
"use strict";

/* ---------- where the bytes come from ---------- */
class HttpSource {
  constructor(url) { this.url = url; this.size = 0; }
  async read(a, b) {
    /* no-store: pieces of a film are never reused from the browser's cache, and Chrome makes side-by-side requests for one cached file wait in line */
    const r = await fetch(this.url, { cache: "no-store", headers: { Range: `bytes=${a}-${b - 1}` } });
    if (r.status !== 206) throw new Error(`The server sent ${r.status} for part of the film`);
    this.size = +r.headers.get("Content-Range").split("/")[1];
    return r.arrayBuffer();
  }
}
class FileSource {
  constructor(file) { this.file = file; this.size = file.size; }
  read(a, b) { return this.file.slice(a, b).arrayBuffer(); }
}

/* A film far away (Google Drive): fetched in blocks, kept in memory, the current play first. After that the wheel never waits for the internet. */
class BlockSource {
  constructor(piece, size, { block = 2e6, keep = 160e6, lanes = 4 } = {}) { Object.assign(this, { piece, size, block, lanes, max: Math.ceil(keep / block), got: new Map(), done: new Set(), wish: [], urgent: [], busy: 0 }); }
  need(i, hurry) {
    let e = this.got.get(i);
    if (e) { this.got.delete(i); this.got.set(i, e); if (hurry && !e.on && !this.urgent.includes(e)) this.urgent.push(e); }
    else { e = { i }; e.p = new Promise((ok, no) => { e.ok = ok; e.no = no; }); e.p.catch(() => {}); this.got.set(i, e); if (hurry) this.urgent.push(e); }
    return e;
  }
  pump() {
    while (!this.closed) {
      let e = this.urgent.length && this.busy < this.lanes + 3 ? this.urgent.shift() : null;
      if (!e && this.busy < this.lanes) { const i = this.wish.find(i => !this.got.get(i)?.on); if (i != null) e = this.need(i); }
      if (!e) return;
      if (!e.on) { e.on = true; this.busy++; this.fetch(e); }
    }
  }
  async fetch(e) {
    const a = e.i * this.block, b = Math.min(this.size, a + this.block);
    for (let n = 0; ; n++) {
      try { const buf = await this.piece(a, b); if (buf.byteLength !== b - a) throw new Error("part of the film is missing"); this.done.add(e.i); e.ok(new Uint8Array(buf)); this.trouble = null; break; }
      catch (x) { this.trouble = x.message; if (n >= 3 || x.final || this.closed) { this.got.delete(e.i); e.no(x); break; } await new Promise(r => setTimeout(r, 500 * 2 ** n)); }
    }
    this.busy--; this.tidy(); this.pump();
  }
  tidy() { const want = new Set(this.wish); for (const [i, e] of this.got) { if (this.done.size <= this.max) return; if (this.done.has(i) && !want.has(i)) { this.got.delete(i); this.done.delete(i); } } }
  has(a, b) { for (let i = Math.floor(a / this.block); i * this.block < b; i++) if (!this.done.has(i)) return false; return true; }
  async read(a, b) {
    b = Math.min(b, this.size); const first = Math.floor(a / this.block), last = Math.floor((b - 1) / this.block), es = [];
    for (let i = first; i <= last; i++) es.push(this.need(i, true));
    this.pump(); const parts = await Promise.all(es.map(e => e.p)), out = new Uint8Array(b - a);
    parts.forEach((p, k) => { const at = (first + k) * this.block, from = Math.max(a, at); out.set(p.subarray(from - at, Math.min(b, at + p.length) - at), from - a); });
    return out.buffer;
  }
  /* What to have ready, best first: from the playhead on, then the rest of the play, then the start of the next one. */
  focus(here, from, to, next) {
    const B = this.block, l = [], add = (a, b) => { for (let i = Math.floor(a / B); i * B < b; i++) if (!l.includes(i)) l.push(i); };
    const far = this.max * B; add(here, Math.min(to, here + far * 0.6)); add(Math.max(from, here - far * 0.3), here); add(here, to); add(to, Math.min(this.size, to + next));
    this.wish = l.slice(0, this.max - 6); this.pump();
  }
}

/* ---------- MP4 / MOV index: where every picture sits in the file ---------- */
async function readMoov(src) {
  let at = 0, moov = null;
  await src.read(0, 16);
  while (at + 8 <= src.size) {
    const v = new DataView(await src.read(at, Math.min(at + 16, src.size)));
    let size = v.getUint32(0); const type = fourcc(v, 4);
    if (size === 1) size = Number(v.getBigUint64(8));
    if (size === 0) size = src.size - at;
    if (size < 8) break;
    if (type === "moov") { moov = new DataView(await src.read(at, at + size)); break; }
    at += size;
  }
  if (!moov) throw new Error("This file has no film index");
  return moov;
}
async function readIndex(src) {
  const moov = await readMoov(src);
  for (const trak of boxes(moov, 8, moov.byteLength, "trak")) {
    const mdia = box(moov, trak, "mdia"), hdlr = box(moov, mdia, "hdlr");
    if (fourcc(moov, hdlr.a + 8) !== "vide") continue;
    return videoTrack(moov, mdia);
  }
  throw new Error("There is no picture in this file");
}
const fourcc = (v, p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
function* boxes(v, a, b, want) {
  while (a + 8 <= b) {
    let size = v.getUint32(a), head = 8; const type = fourcc(v, a + 4);
    if (size === 1) { size = Number(v.getBigUint64(a + 8)); head = 16; }
    if (size === 0) size = b - a;
    if (size < head) return;
    if (!want || type === want) yield { type, a: a + head, b: a + size };
    a += size;
  }
}
const box = (v, p, type, skip = 0) => p && (boxes(v, p.a + skip, p.b, type).next().value || null);

/* Where each stored picture (or bit of sound) is in the file, and how big. */
function sampleTable(v, stbl) {
  const u32 = (b, i) => v.getUint32(b.a + 4 + i * 4);
  const stsz = box(v, stbl, "stsz"), one = u32(stsz, 0), n = u32(stsz, 1);
  if (!n) throw new Error("This film is stored in pieces, which the player can't jump through");
  const size = new Uint32Array(n);
  for (let i = 0; i < n; i++) size[i] = one || u32(stsz, 2 + i);

  const co = box(v, stbl, "stco"), co64 = co ? null : box(v, stbl, "co64"), chunks = u32(co || co64, 0);
  const chunkAt = c => co ? u32(co, 1 + c) : Number(v.getBigUint64(co64.a + 8 + c * 8));
  const stsc = box(v, stbl, "stsc"), rows = u32(stsc, 0), off = new Float64Array(n);
  for (let c = 0, s = 0, r = 0; c < chunks && s < n; c++) {
    while (r + 1 < rows && u32(stsc, 1 + (r + 1) * 3) <= c + 1) r++;
    let p = chunkAt(c);
    for (let k = u32(stsc, 2 + r * 3); k-- && s < n; s++) { off[s] = p; p += size[s]; }
  }
  return { n, size, off };
}
function videoTrack(v, mdia) {
  const mdhd = box(v, mdia, "mdhd"), long = v.getUint8(mdhd.a) === 1;
  const scale = v.getUint32(mdhd.a + (long ? 20 : 12));
  const stbl = box(v, box(v, mdia, "minf"), "stbl");
  const u32 = (b, i) => v.getUint32(b.a + 4 + i * 4);          // i-th number after version and flags
  const entry = boxes(v, box(v, stbl, "stsd").a + 8, box(v, stbl, "stsd").b).next().value;
  const w = v.getUint16(entry.a + 24), h = v.getUint16(entry.a + 26);
  const conf = box(v, entry, "avcC", 78) || box(v, entry, "hvcC", 78);
  if (!conf) throw new Error(`This kind of film (${entry.type}) can't be read picture by picture`);
  const description = new Uint8Array(v.buffer.slice(conf.a, conf.b));
  const codec = conf.type === "avcC"
    ? "avc1." + [1, 2, 3].map(i => description[i].toString(16).padStart(2, "0")).join("")
    : hevcCodec(description, entry.type);

  const { n, size, off } = sampleTable(v, stbl);
  const pts = new Float64Array(n), stts = box(v, stbl, "stts"), ctts = box(v, stbl, "ctts");
  let t = 0;
  for (let e = 0, s = 0; e < u32(stts, 0); e++) for (let k = u32(stts, 1 + e * 2), d = u32(stts, 2 + e * 2); k-- && s < n; s++) { pts[s] = t; t += d; }
  if (ctts) for (let e = 0, s = 0; e < u32(ctts, 0); e++) for (let k = u32(ctts, 1 + e * 2), d = v.getInt32(ctts.a + 4 + (2 + e * 2) * 4); k-- && s < n; s++) pts[s] += d;

  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => pts[a] - pts[b]);   // order[shown] = stored
  const shown = new Uint32Array(n); order.forEach((d, i) => shown[d] = i);
  const stss = box(v, stbl, "stss"), groups = [];
  if (stss) for (let i = 0; i < u32(stss, 0); i++) groups.push(u32(stss, 1 + i) - 1);
  else for (let i = 0; i < n; i++) groups.push(i);
  if (groups[0] !== 0) groups.unshift(0);
  const groupOf = new Uint32Array(n);                          // by shown number
  /* Overlapping groups (phones, HEVC): pictures stored after a full picture but shown before it need the group before as well.
     They belong to that group, and ends[g] is where decoding it has to stop. */
  const ends = groups.map((_, g) => groups[g + 1] ?? n);
  groups.forEach((d0, g) => {
    for (let d = d0, e = groups[g + 1] ?? n; d < e; d++) {
      const early = g > 0 && shown[d] < shown[d0];
      groupOf[shown[d]] = early ? g - 1 : g;
      if (early) ends[g - 1] = d + 1;
    }
  });
  return { codec, description, w, h, n, fps: n * scale / t, off, size, order, shown, groups, groupOf, ends, full: new Set(groups) };
}
function hevcCodec(d, type) {
  const space = ["", "A", "B", "C"][d[1] >> 6], tier = d[1] & 32 ? "H" : "L", profile = d[1] & 31;
  let compat = 0; const raw = (d[2] << 24 | d[3] << 16 | d[4] << 8 | d[5]) >>> 0;
  for (let i = 0; i < 32; i++) if (raw & (1 << i)) compat |= 1 << (31 - i);
  const extra = [...d.slice(6, 12)]; while (extra.length && !extra[extra.length - 1]) extra.pop();
  return [type === "hev1" ? "hev1" : "hvc1", space + profile, (compat >>> 0).toString(16), tier + d[12], ...extra.map(x => x.toString(16))].join(".");
}

/* ---------- the picture on the graphics card ---------- */
class Screen {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser has no graphics support for the player");
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const p = this.prog = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, `#version 300 es
      uniform vec4 r; uniform float up; out vec2 uv;
      void main(){ vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1); uv=vec2(q.x,up>0.?q.y:1.-q.y); gl_Position=vec4(r.xy+q*r.zw,0,1); }`));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float; uniform sampler2D t; in vec2 uv; out vec4 c; void main(){ c=vec4(texture(t,uv).rgb,1); }`));
    gl.linkProgram(p); gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray());
    this.r = gl.getUniformLocation(p, "r"); this.up = gl.getUniformLocation(p, "up");
    this.fbo = gl.createFramebuffer();
  }
  tex(w, h) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    if (w) gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    return t;
  }
  upload(t, img) { const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); }
  copy(from, to, w, h) {                                       // shrink a full picture into its place in the cache
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
    gl.viewport(0, 0, w, h); gl.bindTexture(gl.TEXTURE_2D, from);
    gl.uniform4f(this.r, -1, -1, 2, 2); gl.uniform1f(this.up, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  show(t, view) {                                              // view = picture box in canvas pixels
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
    gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!t) return;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform4f(this.r, view.x / W * 2 - 1, 1 - (view.y + view.h) / H * 2, view.w / W * 2, view.h / H * 2);
    gl.uniform1f(this.up, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  free(t) { this.gl.deleteTexture(t); }
}

/* ---------- the frame engine ---------- */
class FrameEngine {
  static async open(source, screen, opts = {}) {
    const ix = await readIndex(source);
    const config = { codec: ix.codec, description: ix.description, codedWidth: ix.w, codedHeight: ix.h, optimizeForLatency: true };
    if (!("VideoDecoder" in window) || !(await VideoDecoder.isConfigSupported(config)).supported) throw new Error("no frame decoder");
    return new FrameEngine(ix, config, source, screen, opts);
  }
  constructor(ix, config, source, screen, { memory = 340e6, wide = 1920 }) {
    Object.assign(this, { ix, config, source, screen, n: ix.n, fps: ix.fps, w: ix.w, h: ix.h, kind: "frames" });
    const k = Math.min(1, wide / ix.w);
    this.cw = Math.round(ix.w * k / 2) * 2; this.ch = Math.round(ix.h * k / 2) * 2;
    this.slots = Array.from({ length: Math.max(20, Math.min(120, Math.floor(memory / (this.cw * this.ch * 4)))) }, () => ({ i: -1, t: null }));
    this.at = new Map();                                       // shown number -> slot
    this.raw = screen.tex(); this.sharp = { i: -1, t: screen.tex() };
    this.jobs = []; this.bytes = new Map(); this.held = 0; this.pos = 0; this.vel = 0; this.rest = 0; this.stats = { frames: 0, resets: 0, stalls: 0 };
    this.start();
  }
  start() {
    this.gen = (this.gen || 0) + 1; this.turn = Promise.resolve(); this.jobs = []; this.want = -1;
    const dec = this.dec = new VideoDecoder({ output: f => dec === this.dec ? this.got(f) : f.close(), error: e => { if (!this.closed && dec === this.dec) { console.warn("decoder restarted:", e.message); this.start(); } } });
    this.dec.configure(this.config);
  }
  has(i) { return this.at.has(i) || this.sharp.i === i; }
  /* The first pictures of a loop stay in hand, so the jump back never waits or shows a neighbour. */
  pinned(i) { return this.pin != null && i >= this.pin && i < this.pin + 14; }
  /* A fresh decoder, not reset(): on a busy graphics card Chrome's decoder went silent for good after reset() (2026-12-24). */
  renew() { const old = this.dec; this.start(); try { old.close(); } catch {} }
  /* No picture for a second while some are owed: start again; the second time, decode on the processor instead of the graphics card. */
  watch() {
    if (this.source.has && this.source.busy) this.heard = performance.now();     // waiting for the internet is not a silent decoder
    if (!this.jobs.length || performance.now() - Math.max(this.jobs[0].t, this.heard || 0) < 1000) return;
    if (++this.stats.stalls >= 2 && this.soft === undefined) {
      this.soft = false; const c = { ...this.config, hardwareAcceleration: "prefer-software" };
      VideoDecoder.isConfigSupported(c).then(r => { if (r.supported && !this.closed) { this.config = c; this.soft = true; this.renew(); this.plan(); } }).catch(() => {});
    }
    this.renew();
  }
  /* He jumped somewhere else: drop what is still being decoded for the old place. */
  drop() {
    this.stats.resets++; this.renew();
  }

  update(pos, vel) {
    this.pos = pos; this.vel = vel;
    this.rest = Math.abs(vel) < 0.01 ? this.rest + 1 : 0;
    this.watch(); this.plan();
  }
  /* Where in the file a stretch of the film sits. */
  bytesOf(i) { return this.ix.off[this.ix.groups[this.ix.groupOf[Math.min(this.n - 1, Math.max(0, i))]]]; }
  focus(i, a, b) { this.source.focus?.(this.bytesOf(i), this.bytesOf(a), b >= this.n ? this.source.size : this.bytesOf(b), 12e6); }
  /* How far ahead of picture i the film is already here. */
  ready(i, b) { const s = this.source; if (!s.has) return b; const { groups, groupOf, shown, ends, off, size } = this.ix; let g = groupOf[i]; while (g < groups.length && shown[groups[g]] < b && s.has(off[groups[g]], off[ends[g] - 1] + size[ends[g] - 1])) g++; return g < groups.length ? Math.min(b, Math.max(i, shown[groups[g]])) : b; }
  /* What to decode next. Slow: every picture ahead, then a few behind. Fast: only the full pictures, so a hard spin still shows the play. */
  plan() {
    if (this.closed) return;
    if (this.jobs.length) {
      const g = this.ix.groupOf[Math.min(this.n - 1, Math.max(0, Math.floor(this.pos)))], far = this.slots.length / Math.max(1, this.n / this.ix.groups.length) + 2 + Math.abs(this.vel) / 60;
      if (this.jobs.every(j => !j.pin && Math.abs((j.g < 0 ? -1 - j.g : j.g) - g) > far)) this.drop();
    }
    if (this.jobs.length >= 2) return;
    const { ix, n } = this, here = Math.min(n - 1, Math.max(0, Math.floor(this.pos))), dir = this.vel < 0 ? -1 : 1;
    const len = Math.max(1, Math.round(n / ix.groups.length)), fast = Math.abs(this.vel) > this.fps * (len > 20 ? 6 : 3.2);
    const busy = g => this.jobs.some(j => j.g === g);
    if (fast) {
      const g0 = ix.groupOf[here], skip = Math.max(1, Math.round(Math.abs(this.vel) / 60 / len));
      const keys = [];
      for (let k = 0; k < 10 && keys.length < 4; k++) {
        const g = g0 + dir * k * skip;
        if (g < 0 || g >= ix.groups.length || this.has(ix.shown[ix.groups[g]]) || busy(-1 - g)) continue;
        const d = ix.groups[g]; if (!this.source.has || this.source.has(ix.off[d], ix.off[d] + ix.size[d])) keys.push(g);
      }
      if (keys.length) this.runKeys(keys);
      return;
    }
    const room = this.slots.length - 2 - (this.pin != null ? 14 : 0), back = Math.min(len + 2, Math.floor(room * 0.3)), ahead = room - back;
    this.lo = dir > 0 ? here - back : here - ahead; this.hi = dir > 0 ? here + ahead : here + back;
    const look = len > 20 ? Math.floor(ahead * 0.6) : Math.min(ahead, Math.max(len * 3, 24));   // long groups: wait until a good few are missing
    for (const [step, far] of [[dir, look], [-dir, back]])
      for (let k = 0; k <= far; k++) {
        const i = here + step * k;
        if (i < 0 || i >= n) break;
        if (!this.has(i) && !busy(ix.groupOf[i])) { this.runGroup(ix.groupOf[i]); return; }
        if (!this.has(i)) break;                               // on its way: do not decode further ahead first
      }
    if (this.pin != null) for (let i = this.pin; i < Math.min(n, this.pin + 14); i++) if (!this.has(i) && !busy(ix.groupOf[i])) { this.runGroup(ix.groupOf[i], true); return; }   // marked, or the far-away rule above would drop it and start it again for ever
    if (this.rest > 6 && this.cw < ix.w && this.sharp.i !== here && !this.jobs.length) this.runSharp(here);
  }
  span(g) { const { groups, off, size, ends } = this.ix, a = groups[g], b = ends[g]; return { a, b, own: groups[g + 1] ?? b, from: off[a], to: off[b - 1] + size[b - 1] }; }
  load(g) {
    let p = this.bytes.get(g);
    if (p) { this.bytes.delete(g); this.bytes.set(g, p); return p; }
    const s = this.span(g); p = this.source.read(s.from, s.to); p.catch(() => this.bytes.delete(g));
    this.bytes.set(g, p); this.held += p.len = s.to - s.from;
    for (const [k, q] of this.bytes) { if (this.held < 60e6 || this.bytes.size < 5) break; this.bytes.delete(k); this.held -= q.len; }
    return p;
  }
  feed(buf, base, d, gen) {
    if (gen !== this.gen || this.closed) return;                // dropped or restarted while the bytes were coming
    const { ix } = this;
    this.dec.decode(new EncodedVideoChunk({ type: ix.full.has(d) ? "key" : "delta", timestamp: ix.shown[d] * 1000, data: new Uint8Array(buf, ix.off[d] - base, ix.size[d]) }));
  }
  async run(job, work) {
    job.t = performance.now(); this.jobs.push(job);
    try { const gen = this.gen; await (this.turn = this.turn.catch(() => {}).then(() => work(gen))); if (gen === this.gen) await this.dec.flush(); }
    catch (e) { if (!this.closed && e.name !== "AbortError") { this.fault = e.message; await new Promise(r => setTimeout(r, 200)); } }
    this.jobs = this.jobs.filter(j => j !== job);
    this.plan();
  }
  runGroup(g, pin) {
    const next = g + (this.vel < 0 ? -1 : 1), s = this.span(g), bytes = this.load(g);
    if (next >= 0 && next < this.ix.groups.length) this.load(next);
    this.run({ g, pin }, async gen => { const buf = await bytes; for (let d = s.a; d < s.b; d++) if (d >= s.own || this.ix.groupOf[this.ix.shown[d]] === g) this.feed(buf, s.from, d, gen); });
  }
  runKeys(gs) {
    this.run({ g: -1 - gs[0] }, async gen => {
      const got = await Promise.all(gs.map(g => { const d = this.ix.groups[g], a = this.ix.off[d]; return this.source.read(a, a + this.ix.size[d]); }));
      gs.forEach((g, k) => { const d = this.ix.groups[g]; this.feed(got[k], this.ix.off[d], d, gen); });
    });
  }
  runSharp(i) {
    const g = this.ix.groupOf[i], s = this.span(g), bytes = this.load(g);
    this.want = i;
    this.run({ g }, async gen => { const buf = await bytes; for (let d = s.a; d < s.b; d++) if (d >= s.own || this.ix.groupOf[this.ix.shown[d]] === g) this.feed(buf, s.from, d, gen); });
  }
  got(f) {
    const i = Math.round(f.timestamp / 1000), here = Math.floor(this.pos);
    this.stats.frames++; this.heard = performance.now();
    const sharp = i === this.want && this.sharp.i !== i, cache = !this.at.has(i) && (Math.abs(this.vel) > this.fps * 3.2 || (i >= this.lo && i <= this.hi) || this.pinned(i));
    if (sharp || cache) this.screen.upload(sharp ? this.sharp.t : this.raw, f);
    f.close();
    if (sharp) { this.sharp.i = i; this.want = -1; }
    if (!cache) return;
    let slot = null, worst = -1;
    for (const s of this.slots) {                              // reuse the picture furthest from the playhead, behind counts double
      if (s.i < 0) { slot = s; break; }
      if (this.pinned(s.i)) continue;
      const d = s.i - here, far = Math.abs(d) * (d * (this.vel < 0 ? -1 : 1) < 0 ? 2 : 1);
      if (far > worst) { worst = far; slot = s; }
    }
    if (slot.i >= 0) this.at.delete(slot.i);
    slot.t ||= this.screen.tex(this.cw, this.ch);
    this.screen.copy(sharp ? this.sharp.t : this.raw, slot.t, this.cw, this.ch);
    slot.i = i; this.at.set(i, slot);
  }
  /* The picture for this moment, or the closest one we hold. */
  render(view) {
    const here = Math.min(this.n - 1, Math.max(0, Math.floor(this.pos)));
    let i = here, t = this.sharp.i === here ? this.sharp.t : this.at.get(here)?.t;
    if (!t) {
      let best = Infinity;
      for (const [k, s] of this.at) if (Math.abs(k - here) < best) { best = Math.abs(k - here); i = k; t = s.t; }
      if (this.last != null && this.at.has(this.last) && Math.abs(this.vel) < this.fps * 3.2 && Math.abs(this.last - here) <= 6) { i = this.last; t = this.at.get(i).t; }
    }
    this.screen.show(t, view);
    return this.last = t ? i : -1;
  }
  close() {
    this.closed = this.source.closed = true; try { this.dec.close(); } catch {}
    this.slots.forEach(s => s.t && this.screen.free(s.t)); this.screen.free(this.raw); this.screen.free(this.sharp.t);
    this.bytes.clear(); this.at.clear();
  }
}

/* ---------- the plan B: a normal <video>, moved by seeking ---------- */
class VideoEngine {
  static open(url, screen, { fps = 0 } = {}) {
    return new Promise((ok, no) => {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; if (/^https:/.test(url)) v.crossOrigin = "anonymous"; v.src = url;
      v.onerror = () => no(new Error("This browser can't open that video"));
      v.onloadeddata = () => ok(new VideoEngine(v, screen, fps || 30));
    });
  }
  constructor(v, screen, fps) {
    Object.assign(this, { v, screen, fps, n: Math.max(1, Math.round(v.duration * fps)), w: v.videoWidth, h: v.videoHeight, kind: "video", t: screen.tex(), shown: 0, dirty: true });
    v.onseeked = () => { this.dirty = true; this.shown = Math.floor(v.currentTime * fps); };
  }
  has(i) { return Math.abs(this.shown - i) < 2; }
  /* Forward at a steady speed the browser plays by itself, which is smooth; everything else is seeking. */
  update(pos, vel) {
    const v = this.v, native = vel > 0 && vel <= this.fps * 1.01 && this.steady;
    this.vel = vel;
    if (native) {
      if (v.seeking) { this.clock = pos; return; }
      if (v.paused && Math.abs(v.currentTime * this.fps - pos) > 1.5) return this.seek(pos);
      if (v.paused) { v.playbackRate = Math.max(0.1, vel / this.fps); v.play().catch(() => {}); }
      else if (Math.abs(v.playbackRate - vel / this.fps) > 0.01) v.playbackRate = Math.max(0.1, vel / this.fps);
      this.dirty = true; this.shown = Math.floor(v.currentTime * this.fps); this.clock = v.paused ? pos : v.currentTime * this.fps;
      return;
    }
    this.clock = null;
    if (!v.paused) v.pause();
    const want = Math.min(this.n - 1, Math.max(0, Math.floor(pos)));
    if (!v.seeking && want !== this.asked) { this.asked = want; v.currentTime = (want + 0.5) / this.fps; }
  }
  seek(pos) { this.asked = Math.floor(pos); this.clock = pos; this.v.currentTime = pos / this.fps; }
  render(view) {
    if (this.dirty && this.v.readyState >= 2) { this.screen.upload(this.t, this.v); this.dirty = false; this.up = true; }
    this.screen.show(this.up ? this.t : null, view);
    return this.shown;
  }
  close() { this.v.pause(); this.v.removeAttribute("src"); this.v.load(); this.screen.free(this.t); }
}
