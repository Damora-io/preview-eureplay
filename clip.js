/* Film Room: one play as its own MP4. Nothing is re-encoded: the play's own pictures and sound are copied into a new small file on the device, full quality.
   A clip has to begin on a full picture, up to 7 before the play, so an edit list tells every player to start on the play's first picture. */
"use strict";
const Clip = {
  /* film, audio: sources with read(a, b); from, to: pictures; tell(0..1) */
  async make(film, audio, from, to, tell = () => {}) {
    const V = (await readTracks(film)).find(t => t.kind === "vide"), A = audio && (await readTracks(audio)).find(t => t.kind === "soun");
    if (!V || V.reordered) throw new Error("This film can't be cut into clips");
    let k = from; while (k > 0 && V.sync && !V.sync.has(k)) k--;
    const t0 = V.time[from], t1 = to < V.n ? V.time[to] : V.end, long = t1 - t0, tracks = [{ t: V, a: k, b: to, skip: t0 - V.time[k], id: 1 }];
    if (A) {
      const at = t => t / V.scale * A.scale + A.start, first = x => { let a = 0, b = A.n - 1; while (a < b) { const m = (a + b + 1) >> 1; if (A.time[m] <= x) a = m; else b = m - 1; } return a; };
      const a = Math.max(0, first(at(t0)) - 1), b = Math.min(A.n, first(at(t1)) + 1);          // one packet early: a sound decoder needs a run-up
      if (b - a > 1) tracks.push({ t: A, a, b, skip: Math.round(at(t0) - A.time[a]), id: 2 });
    }
    /* Half a second of pictures, then the sound that goes with it. */
    const src = { 1: film, 2: audio }, chunks = [], next = tracks.map(x => x.a);
    for (let s = 1; tracks.some((x, i) => next[i] < x.b); s++) tracks.forEach((x, i) => {
      const a = next[i]; let b = a; while (b < x.b && x.t.time[b] - x.t.time[x.a] < s * 0.5 * x.t.scale) b++;
      if (b > a) { let size = 0; for (let j = a; j < b; j++) size += x.t.size[j]; chunks.push({ x, a, b, size }); next[i] = b; }
    });
    const all = chunks.reduce((n, c) => n + c.size, 0), body = []; let had = 0;
    for (const c of chunks) {
      const { off, size } = c.x.t, parts = [];
      for (let j = c.a; j < c.b;) { const p = off[j]; let q = p + size[j++]; while (j < c.b && off[j] === q) q += size[j++]; parts.push(await src[c.x.id].read(p, q)); }
      const made = new Blob(parts); if (made.size !== c.size) throw new Error("Part of the clip didn't arrive. Try again");
      body.push(made); had += c.size; tell(had / all);
    }
    const top = atom("ftyp", "isom", u32(512), "isomiso2avc1mp41"), head = p => moov(tracks, chunks, V, long, p), p = top.length + head(0).length + 8;
    return new Blob([top, head(p), u32(all + 8), "mdat", ...body], { type: "video/mp4" });
  }
};

const u32 = (...n) => { const v = new DataView(new ArrayBuffer(n.length * 4)); n.forEach((x, i) => v.setUint32(i * 4, x)); return new Uint8Array(v.buffer); };
const u16 = (...n) => { const v = new DataView(new ArrayBuffer(n.length * 2)); n.forEach((x, i) => v.setUint16(i * 2, x)); return new Uint8Array(v.buffer); };
function atom(type, ...parts) {
  const enc = new TextEncoder(), p = parts.flat().map(x => typeof x === "string" ? enc.encode(x) : x), size = p.reduce((n, x) => n + x.length, 8), out = new Uint8Array(size);
  out.set(u32(size)); out.set(enc.encode(type), 4); let at = 8; for (const x of p) { out.set(x, at); at += x.length; } return out;
}
const runs = list => { const r = []; for (const x of list) if (r.length && r.at(-1)[1] === x) r.at(-1)[0]++; else r.push([1, x]); return r; };
function moov(tracks, chunks, V, long, at) {
  const square = u32(65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000), spot = new Map(); for (const c of chunks) { spot.set(c, at); at += c.size; }
  return atom("moov", atom("mvhd", u32(0, 0, 0, V.scale, long, 65536), u16(256, 0), u32(0, 0), square, u32(0, 0, 0, 0, 0, 0, 3)), tracks.map(({ t, a, b, skip, id }) => {
    const pic = t.kind === "vide", mine = chunks.filter(c => c.x.id === id), n = b - a, gaps = []; for (let i = a; i < b; i++) gaps.push((i + 1 < t.n ? t.time[i + 1] : t.end) - t.time[i]);
    const keys = []; if (t.sync) for (let i = a; i < b; i++) if (t.sync.has(i)) keys.push(i - a + 1);
    const step = runs(gaps);
    return atom("trak",
      atom("tkhd", u32(3, 0, 0, id, 0, long, 0, 0), u16(0, 0, pic ? 0 : 256, 0), square, u32(pic ? t.w * 65536 : 0, pic ? t.h * 65536 : 0)),
      atom("edts", atom("elst", u32(0, 1, long, skip, 65536))),
      atom("mdia",
        atom("mdhd", u32(0, 0, 0, t.scale, gaps.reduce((x, y) => x + y, 0)), u16(0x55c4, 0)),
        atom("hdlr", u32(0, 0), t.kind, u32(0, 0, 0), "\0"),
        atom("minf", pic ? atom("vmhd", u32(1, 0, 0)) : atom("smhd", u32(0, 0)), atom("dinf", atom("dref", u32(0, 1), atom("url ", u32(1)))),
          atom("stbl", t.stsd,
            atom("stts", u32(0, step.length, ...step.flat())), keys.length && keys.length < n ? atom("stss", u32(0, keys.length, ...keys)) : [],
            atom("stsc", u32(0, mine.length, ...mine.flatMap((c, i) => [i + 1, c.b - c.a, 1]))), atom("stsz", u32(0, 0, n, ...t.size.slice(a, b))), atom("stco", u32(0, mine.length, ...mine.map(c => spot.get(c))))))));
  }));
}
/* Every track's tables, as they are stored. */
async function readTracks(src) {
  const v = await readMoov(src), out = [];
  for (const trak of boxes(v, 8, v.byteLength, "trak")) {
    const mdia = box(v, trak, "mdia"), kind = fourcc(v, box(v, mdia, "hdlr").a + 8); if (kind !== "vide" && kind !== "soun") continue;
    const mdhd = box(v, mdia, "mdhd"), scale = v.getUint32(mdhd.a + (v.getUint8(mdhd.a) === 1 ? 20 : 12)), stbl = box(v, box(v, mdia, "minf"), "stbl"), sd = box(v, stbl, "stsd"), { n, size, off } = sampleTable(v, stbl);
    const g = (b, i) => v.getUint32(b.a + 4 + i * 4), stts = box(v, stbl, "stts"), stss = box(v, stbl, "stss"), time = new Float64Array(n); let end = 0;
    for (let e = 0, s = 0; e < g(stts, 0); e++) for (let k = g(stts, 1 + e * 2), d = g(stts, 2 + e * 2); k-- && s < n; s++) { time[s] = end; end += d; }
    const elst = box(v, box(v, trak, "edts"), "elst"); let start = 0;
    if (elst && v.getUint8(elst.a) === 0) for (let i = 0; i < g(elst, 0); i++) { const m = v.getInt32(elst.a + 12 + i * 12); if (m >= 0) { start = m; break; } }
    out.push({ kind, scale, n, size, off, time, end, start, reordered: kind === "vide" && !!box(v, stbl, "ctts"), sync: stss && new Set(Array.from({ length: g(stss, 0) }, (_, i) => g(stss, 1 + i) - 1)),
      stsd: new Uint8Array(v.buffer.slice(sd.a - 8, sd.b)), w: kind === "vide" ? v.getUint16(sd.a + 8 + 8 + 24) : 0, h: kind === "vide" ? v.getUint16(sd.a + 8 + 8 + 26) : 0 });
  }
  return out;
}
