/* Film Room: the wheel, the plays and the drawing. The film itself is in engine.js. */
"use strict";
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const press = (el, on) => el.setAttribute("aria-pressed", on);
const player = $("#player"), ink = $("#ink"), pen2d = ink.getContext("2d"), touch = $("#touch");
const DEG = 6;                                  // the wheel moves one picture every 6 degrees when turned slowly
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

let screen3, eng = null, film = null, plays = [], sound = null, opened = 0;
let pos = 0, vel = 0, goal = null, mode = "hold", speed = 1, dir = 1, loop = false;   // mode: hold, play, drag, coast
let angle = 0, zoom = 1, panX = 0, panY = 0, view = { x: 0, y: 0, w: 1, h: 1 }, shownFrame = -1, moved = 0;
let drawing = false, tool = "arrow", colour = "#ffd60a", live = null, pencil = false, passed = -1, faders = [];
let mine = { stars: [], draw: {}, loops: {} }, resume = 0, range = null, beats = 0, owed = 0;   // resume: he moved it while it was playing; range: the loop's in and out

/* ---------- games ---------- */
const hash = () => { const h = location.hash.slice(1); return h.includes("=") ? Object.fromEntries(new URLSearchParams(h)) : { film: h }; };
function setHash(film) { const h = new URLSearchParams(); if (team) h.set("team", team); else if (from) h.set("drive", from); if (film) h.set("film", film); history.replaceState(null, "", location.pathname + location.search + (h.size ? team || from ? "#" + h : "#" + film : "")); }
const link = x => x && x.drive ? Drive.url(x.drive) : x && x.url || x || "";
const complain = e => { $("#oops").textContent = e.message; $("#oops").hidden = false; };
let from = "", team = "", films = [];
/* One link, every tape: { sets: [{ set, films }] }, newest first. An older list with one set still opens. */
const shelves = d => d.sets || [{ set: d.set, films: d.films }];
function show(d) {
  const sets = shelves(d); films = []; $("#films").replaceChildren(); $("#setname").textContent = "";
  for (const s of sets) {
    const shelf = document.createElement("section"), head = document.createElement("h2"), row = document.createElement("div"); shelf.className = "shelf"; head.textContent = s.set || ""; shelf.append(head, row); $("#films").append(shelf);
    for (const x of s.films) {
      const f = { ...x, plays: (x.plays || []).map(p => ({ n: +p.n, side: p.side === "O" ? "O" : p.side === "D" ? "D" : "", a: +p.a, b: +p.b })) }; films.push(f);
      const b = document.createElement("button"); b.className = f.folder ? "film folder" : "film"; b.dataset.id = f.id;
      b.innerHTML = "<div><b></b><span></span><span></span></div>"; const [n, sub] = b.querySelectorAll("span");
      b.querySelector("b").textContent = f.title; n.textContent = f.folder ? "Folder" : f.plays.length ? `${f.plays.length} plays` : ""; sub.textContent = f.sub || "";
      if (!f.folder) { const i = new Image(); i.alt = ""; if (f.poster) i.src = link(f.poster); b.prepend(i); }
      b.onclick = () => f.folder ? fromDrive(f.id) : open(f); row.append(b);
    }
  }
}
/* Our own film host: the code in the link is the folder's name, long and random. Without it there is nothing to find. */
async function fromHost(code) {
  $("#setname").textContent = "Opening the games";
  try {
    if (!/^[\w-]{16,64}$/.test(code)) throw new Error("That link isn't complete. Copy the whole link and try again");
    const base = `${window.FILM_HOST}/${code}/`, at = f => f && { url: base + encodeURIComponent(f.file), size: f.size };
    let r; try { r = await fetch(base + "films.json", { cache: "no-cache" }); } catch { throw new Error("Can't reach the games. Check the internet and try again"); }
    if (!r.ok) throw new Error(r.status === 404 ? "Those games aren't here any more. Ask for a new link" : `The film host answered ${r.status}`);
    const d = { sets: shelves(await r.json()).map(s => ({ set: s.set, films: s.films.map(f => ({ ...f, video: at(f.video), audio: at(f.audio), poster: at(f.poster) })) })) };
    team = code; from = ""; show(d); setHash(); try { localStorage.setItem("film-team", code); } catch {} return true;
  } catch (e) { $("#setname").textContent = "Open a video to start"; complain(e); }
}
const hostPiece = url => async (a, b) => { const r = await fetch(url, { headers: { Range: `bytes=${a}-${b - 1}` }, cache: "no-store" }); if (r.status !== 206) throw new Error(`The film host answered ${r.status}`); return r.arrayBuffer(); };
async function fromDrive(id, quiet) {
  $("#oops").hidden = true; $("#setname").textContent = "Opening Google Drive";
  try { const d = await Drive.open(id); from = id; team = ""; show(d); setHash(); try { localStorage.setItem("film-drive", id); } catch {} if (d.one && !quiet) open(films[0]); return true; }
  catch (e) { $("#setname").textContent = films.length ? "" : "Open a video to start"; complain(e); }
}
async function home() {
  const h = hash(); let saved = ""; try { saved = localStorage.getItem("film-drive") || ""; } catch {}
  $("#drive").hidden = !Drive.key;
  let mate = ""; try { mate = localStorage.getItem("film-team") || ""; } catch {}
  if (window.FILM_HOST && h.team) await fromHost(h.team);
  else if (Drive.key && h.drive) await fromDrive(h.drive, true);
  else try { const r = await fetch("films/films.json", { cache: "no-cache" }); if (!r.ok) throw 0; show(await r.json()); }
  catch { if (window.FILM_HOST && mate) await fromHost(mate); else if (Drive.key && saved) await fromDrive(saved, true); else $("#setname").textContent = "Open a video to start"; }
  const f = films.find(f => f.id === h.film && !f.folder); if (f) open(f);
}
$("#drive").onsubmit = e => { e.preventDefault(); const id = Drive.idIn($("#link").value); if (id) { $("#link").blur(); fromDrive(id); } else complain(new Error("Paste the link from Google Drive: Share, then Copy link")); };
$("#file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) open({ id: `${f.name}-${f.size}`, title: f.name.replace(/\.[^.]+$/, ""), sub: "", file: f, plays: [] }); };

const sourceOf = (x, room) => x.drive ? new BlockSource(Drive.piece(x.drive), x.size, room) : x.url ? new BlockSource(hostPiece(x.url), x.size, room) : new HttpSource(x);
const speaker = new Audio();                    // one for every film: a phone only lets an element play once a finger has started it
async function open(f) {
  const turn = ++opened, url = f.file ? URL.createObjectURL(f.file) : link(f.video);
  film = f; $("#oops").hidden = true; $("#home").hidden = true; player.hidden = false; $("#wait").hidden = false;
  if (!f.file) setHash(f.id);
  pos = 0; vel = 0; goal = null; mode = "hold"; dir = 1; resume = 0; passed = shownFrame = -1; live = null; faders = []; fit(); setDraw(false); showPlays(false); setLoop(false); setSpeed(1);
  try { mine = { stars: [], draw: {}, loops: {}, ...JSON.parse(localStorage.getItem("film:" + f.id)) }; } catch { mine = { stars: [], draw: {}, loops: {} }; }
  resize();
  let next, why;
  try {
    screen3 ||= new Screen($("#screen"));
    const hand = matchMedia("(pointer: coarse)").matches, phone = hand && Math.min(screen.width, screen.height) < 500;
    const room = phone ? { memory: 200e6, wide: 1600, keep: 110e6 } : hand ? { memory: 340e6, keep: 200e6 } : { memory: 700e6, keep: 300e6 };
    const source = f.file ? new FileSource(f.file) : sourceOf(f.video, room);
    if (!location.search.includes("video")) try { next = await FrameEngine.open(source, screen3, room); } catch (e) { why = e; source.closed = true; if (e.final) throw e; console.warn("using the plain player:", e.message); }
    next ||= await VideoEngine.open(url, screen3, { fps: f.frames ? 60000 / 1001 : 0 });
  } catch (e) { if (turn === opened) { close(); complain(new Error(e.message + (f.file ? ". Try an MP4 or MOV file." : ""))); } return; }
  if (turn !== opened) return next.close();
  eng = next; film.why = why?.message;
  plays = f.plays.length ? f.plays : [{ n: 1, a: 0, b: eng.n }];
  const single = plays.length < 2;
  for (const id of ["#list", "#prev", "#next", "#star", "#get"]) $(id).hidden = single;
  $("#prev").parentElement.hidden = single;
  sound = speaker; sound.preload = f.video?.size ? "none" : "auto"; sound.src = f.audio ? link(f.audio) : url;
  sound.muted = $("#sound").getAttribute("aria-pressed") !== "true";
  Scrub.clear(); Scrub.owed = true; if (!sound.muted) scrubSound();
  pos = 0.5; panelPlay = null; rows(); marks(); resize(); wake();
}
function close() {
  opened++; closeClip(); Scrub.turn++; Scrub.clear(); eng?.close(); eng = null; if (sound) { sound.pause(); sound.removeAttribute("src"); sound.load(); } sound = null;
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  player.hidden = true; $("#home").hidden = false; setHash();
}
const keep = () => { try { localStorage.setItem("film:" + film.id, JSON.stringify(mine)); } catch {} };

/* ---------- the clock ---------- */
const beat = { last: 0, gaps: [], period: 1000 / 60 };
function tick(now) {
  requestAnimationFrame(tick);
  const gap = now - beat.last; beat.last = now;
  if (gap > 3 && gap < 40) { beat.gaps.push(gap); if (beat.gaps.length > 90) beat.gaps.shift(); if (beat.gaps.length % 15 === 0) beat.period = [...beat.gaps].sort((a, b) => a - b)[beat.gaps.length >> 1]; }
  if (!eng || player.hidden) return;
  const dt = Math.min(gap, 100) / 1000, was = pos, here = playAt(pos);
  if (mode === "play") {
    const rate = dir * speed * eng.fps;
    /* Lock to the screen when it fits a whole number of refreshes: every picture stays up equally long, no judder. */
    let step = rate * dt; const per = 1000 / beat.period / Math.abs(rate), whole = Math.round(per);
    if (whole >= 1 && Math.abs(per / whole - 1) < 0.02) step = dir / whole * Math.max(1, Math.round(gap / beat.period));
    vel = rate; eng.steady = true;
    if (eng.clock != null) pos = eng.clock;
    else if (eng.kind === "video" || eng.has(clamp(Math.floor(pos + step), 0, eng.n - 1))) pos += step;       // waits for the picture, never skips it
    if (range && dir > 0 && pos >= range.b) jump(range.a, true); else if (range && dir < 0 && pos < range.a) jump(range.b - 1, true);
    const f = Math.floor(pos);
    if (dir > 0 && !range && f !== passed) for (let i = Math.max(Math.floor(was) + 1, 0); i <= f; i++) if (mine.draw[i]?.length) { pos = i + 0.5; passed = i; hold(); break; }   // stops on your drawings
    if (pos >= eng.n - 0.5 && dir > 0) { pos = eng.n - 0.5; hold(); } else if (pos <= 0.5 && dir < 0) { pos = 0.5; hold(); }
    angle += (pos - was) * DEG / (Math.abs(pos - was) > 30 ? 1e9 : 1);
  } else if (mode === "coast") {
    vel *= Math.exp(-dt / 0.55); goal = clamp(goal + vel * dt, 0.5, eng.n - 0.5); angle += spin * dt; spin *= Math.exp(-dt / 0.55);
    if (Math.abs(vel) < (resume ? Math.max(7, eng.fps * speed) : 7)) { goal = Math.floor(goal) + 0.5; settle(); }
  }
  if (goal != null) {                                              // glide to where the hand is, through every picture on the way
    const k = 1 - Math.exp(-dt * 26); pos += (goal - pos) * k;
    if (mode !== "coast") vel = (goal - pos) * 26;
    if (Math.abs(goal - pos) < 0.02) { pos = goal; vel = 0; if (mode === "hold") goal = null; }
  } else if (mode === "hold") vel = 0;
  eng.update(pos, vel);
  if (sound) soundTick();
  if (sound && !sound.muted) { const v = mode === "play" ? dir * speed : (pos - was) / dt / eng.fps; Scrub.move(pos / eng.fps, v, mode === "play" ? dir < 0 : Math.abs(v) > 0.015); }   // under the hand and in rewind
  const f = eng.render({ x: view.x * dpr(), y: view.y * dpr(), w: view.w * dpr(), h: view.h * dpr() });
  const stuck = f !== clamp(Math.floor(pos), 0, eng.n - 1) ? f < 0 || mode === "play" || Math.abs(vel) < 1 : mode === "play" && pos === was;
  owed = stuck ? owed + dt : 0;
  $("#wait").hidden = f >= 0 && owed < 0.5; $("#wait").textContent = eng.source?.trouble || "Loading the film";
  if (++beats % 12 === 0) { const r = range || here; eng.focus?.(clamp(Math.floor(pos), 0, eng.n - 1), r.a, r.b); }
  if (f !== shownFrame || faders.length || live) { shownFrame = f; paintInk(); }
  panel(here);
  if (mode === "play" && now - moved > 2600 && !drawing && $("#plays").hidden) player.classList.add("quiet");
}
let spin = 0;
/* The hand is off: go on playing if it was playing, stay put if it was not. */
function settle() { if (resume) { if (goal != null) pos = goal; start(resume); } else hold(); }
function hold() { resume = 0; mode = "hold"; eng.steady = false; vel = 0; state(); }
function play(d = 1) {
  if (!eng) return;
  if (mode === "play" && dir === d) { pos = Math.floor(pos) + 0.5; return hold(); }
  start(d);
}
function start(d) {
  resume = 0; goal = null; dir = d; mode = "play"; pos = Math.floor(pos) + 0.5; passed = Math.floor(pos);
  if (d > 0 && pos >= eng.n - 1) pos = 0.5;
  if (loop && playAt(pos) !== range.p) setLoop(true);              // loop the play he is on now
  if (d > 0 && speed === 1 && sound && !sound.muted) { sound.currentTime = pos / eng.fps; sound.play().catch(() => {}); }   // inside the tap, or a phone stays silent
  if (drawing) setDraw(false); state();
}
function jump(i, on) { goal = null; pos = clamp(Math.floor(i), 0, eng.n - 1) + 0.5; passed = Math.floor(pos); eng.seek?.(pos); if (!on) { hold(); wake(); } }
function step(n) { if (mode !== "hold") hold(); goal = clamp(Math.floor(goal ?? pos) + n, 0, eng.n - 1) + 0.5; wake(); }
function state() { player.classList.toggle("playing", mode === "play" && dir > 0); player.classList.toggle("reverse", mode === "play" && dir < 0); $("#play").setAttribute("aria-label", mode === "play" && dir > 0 ? "Pause" : "Play"); wake(); }
function wake() { moved = performance.now(); player.classList.remove("quiet"); }
/* The sound for scrubbing: the game's own sound file; for a clip from the device, the clip itself unless it is a big one. */
function scrubSound() {
  Scrub.start(); if (!Scrub.owed || !film) return; Scrub.owed = false; const f = film;
  Scrub.load(async () => f.audio ? (f.audio.drive ? await Drive.get(link(f.audio)) : await fetch(link(f.audio))).arrayBuffer() : f.file && f.file.size < 150e6 ? f.file.arrayBuffer() : null);
}
function soundTick() {
  const want = mode === "play" && dir > 0 && speed === 1 && !sound.muted;
  if (!want) { if (!sound.paused) sound.pause(); return; }
  const t = pos / eng.fps;
  if (sound.paused) { sound.currentTime = t; sound.play().catch(() => {}); }
  else if (!sound.seeking && Math.abs(sound.currentTime - t) > 0.07) sound.currentTime = t + 0.03;
}

/* ---------- hands: the wheel, the picture, the bar ---------- */
/* One feel for all of them: move the goal, remember the speed, let go and it coasts. */
const hand = { v: 0, t: 0 };
function grab() { if (mode === "play") resume = dir; else if (mode === "hold") resume = 0; hand.v = 0; hand.t = performance.now(); spin = 0; mode = "drag"; eng.steady = false; goal = pos; state(); }
function move(frames) {
  const now = performance.now(), dt = Math.max(4, now - hand.t) / 1000; hand.t = now;
  hand.v += (frames / dt - hand.v) * Math.min(1, dt * 22);
  goal = clamp(goal + frames, 0.5, eng.n - 0.5); wake();
}
function letGo() {
  if (mode !== "drag") return;
  if (performance.now() - hand.t > 70 || Math.abs(hand.v) < 25 || still) { goal = Math.floor(goal) + 0.5; passed = Math.floor(goal); return settle(); }
  else { vel = clamp(hand.v, -900, 900); mode = "coast"; }
  passed = Math.floor(goal);
}

const wheel = $("#wheel"), turnAt = { id: null, a: 0, v: 0, t: 0 };
const bearing = e => { const r = wheel.getBoundingClientRect(); return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180 / Math.PI; };
wheel.addEventListener("pointerdown", e => {
  if (e.target.closest("button") || turnAt.id !== null) return;
  wheel.setPointerCapture(e.pointerId); Object.assign(turnAt, { id: e.pointerId, a: bearing(e), v: 0, t: performance.now() }); grab();
});
wheel.addEventListener("pointermove", e => {
  if (e.pointerId !== turnAt.id) return;
  const a = bearing(e), d = ((a - turnAt.a + 540) % 360) - 180, now = performance.now(), dt = Math.max(4, now - turnAt.t) / 1000;
  turnAt.a = a; turnAt.t = now; turnAt.v += (Math.abs(d) / dt - turnAt.v) * Math.min(1, dt * 14);
  const gear = 1 + 5 * clamp((turnAt.v - 160) / 900, 0, 1);         // slow = one picture a click, a fast turn covers ground
  angle += d; move(d / DEG * gear); spin = Math.sign(d) * turnAt.v;
});
for (const k of ["pointerup", "pointercancel"]) wheel.addEventListener(k, e => { if (e.pointerId === turnAt.id) { turnAt.id = null; letGo(); } });

const fingers = new Map(); let pinch = null, press0 = null;
touch.addEventListener("pointerdown", e => {
  if (!eng) return;
  if (!$("#plays").hidden) return showPlays(false);
  if (live && e.pointerType === "touch" && live.by === "pen") return;                  // a resting palm
  touch.setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (e.pointerType === "pen" && e.button <= 0) { pencil = true; if (!drawing) setDraw(true); }
  if (fingers.size === 2) { live = null; player.classList.remove("inking"); press0 = null; hand.v = 0; letGo(); const [a, b] = [...fingers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; return; }
  if (fingers.size > 2) return;
  if (drawing && (e.pointerType === "pen" || !pencil)) return startInk(e);
  press0 = { x: e.clientX, y: e.clientY, at: performance.now(), drag: false, was: mode, asleep: player.classList.contains("quiet") };
  /* Hold still for a moment and you are drawing, without looking for a button. */
  const held = press0, from0 = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
  if (!drawing) setTimeout(() => {
    if (press0 !== held || held.drag || fingers.size !== 1) return;
    press0 = null; setDraw(true); startInk(from0); navigator.vibrate?.(12);
  }, 420);
});
touch.addEventListener("pointermove", e => {
  const p = fingers.get(e.pointerId); if (!p) { if (e.pointerType === "mouse") wake(); return; }
  const dx = e.clientX - p.x; p.x = e.clientX; p.y = e.clientY;
  if (pinch && fingers.size === 2) {
    const [a, b] = [...fingers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    zoomAt(d / pinch.d, x, y, x - pinch.x, y - pinch.y); pinch = { d, x, y }; return;
  }
  if (live) return moreInk(e);
  if (!press0) return;
  if (!press0.drag && Math.hypot(e.clientX - press0.x, e.clientY - press0.y) > 8) { press0.drag = true; grab(); return; }
  if (press0.drag) move(dx * 260 / innerWidth * clamp(Math.abs(hand.v) / 260, 1, 3));
});
for (const k of ["pointerup", "pointercancel"]) touch.addEventListener(k, e => {
  if (!fingers.delete(e.pointerId)) return;
  if (pinch) { if (fingers.size < 2) pinch = null; return; }
  if (live) return endInk();
  if (press0?.drag) letGo();
  else if (press0 && k === "pointerup") { if (press0.was === "coast") { resume = 0; mode = "drag"; hand.v = 0; letGo(); } else if (press0.asleep) wake(); else play(mode === "play" ? dir : 1); }
  press0 = null;
});
touch.addEventListener("wheel", e => {
  e.preventDefault(); if (!eng) return;
  if (e.ctrlKey) return zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.004)), e.clientX, e.clientY, 0, 0);
  const d = (e.deltaY || e.deltaX) * (e.deltaMode ? 33 : 1), n = Math.abs(d) >= 50 ? Math.sign(d) * Math.max(1, Math.round(Math.abs(d) / 100)) : d / 14;
  const r = mode === "play" ? dir : resume; if (mode !== "hold") hold(); resume = r; goal = clamp((goal ?? pos) + n, 0.5, eng.n - 0.5); angle += n * DEG; wake(); clearTimeout(touch.end); touch.end = setTimeout(() => { if (mode !== "hold") return; if (goal != null) goal = Math.floor(goal) + 0.5; if (resume) settle(); }, 220);
}, { passive: false });
for (const k of ["gesturestart", "gesturechange", "dblclick", "contextmenu"]) document.addEventListener(k, e => { if (!player.hidden) e.preventDefault(); }, { passive: false });

const bar = $("#bar"); let barOn = null, end = null, barX = 0, slip = 0;                  // end: the in or out marker under the finger
/* A finger is wide and a drawing is one picture: near a dot means the dot. A tap reaches further than a drag. */
const dots = p => Object.keys(mine.draw).map(Number).filter(i => i >= p.a && i < p.b);
const nearDot = (x, w, reach) => {
  let best = null, d = reach;
  for (const i of dots(barOn)) { const k = Math.abs((i + 0.5 - barOn.a) / (barOn.b - barOn.a) * w - x); if (k < d) { d = k; best = i; } }
  return best;
};
const barTo = (e, reach) => {
  const r = bar.getBoundingClientRect(), dot = end ? null : nearDot(e.clientX - r.left, r.width, reach);
  goal = clamp(barOn.a + (e.clientX - slip - r.left) / r.width * (barOn.b - barOn.a), barOn.a + 0.5, barOn.b - 0.5);
  if (dot != null) { goal = dot + 0.5; if (reach > 12) resume = 0; }          // a tap on a dot stays there, even if it was playing
  if (end) setEnd(end, Math.floor(goal)); wake(); };
bar.addEventListener("pointerdown", e => { if (!eng) return; bar.setPointerCapture(e.pointerId); barOn = playAt(pos); end = e.target.closest("#in") ? "a" : e.target.closest("#out") ? "b" : null; barX = e.clientX; const r = bar.getBoundingClientRect(); slip = end ? e.clientX - r.left - ((end === "a" ? range.a : range.b - 1) + 0.5 - barOn.a) / (barOn.b - barOn.a) * r.width : 0; grab(); barTo(e, 24); pos = goal; });            // a tap is there at once, no glide
bar.addEventListener("pointermove", e => { if (barOn && (barX === null || Math.abs(e.clientX - barX) > 5)) { barX = null; barTo(e, 9); } });
for (const k of ["pointerup", "pointercancel"]) bar.addEventListener(k, () => { if (barOn) { barOn = null; if (end) keep(); end = null; goal = Math.floor(goal) + 0.5; settle(); } });

/* ---------- size and zoom ---------- */
const dpr = () => Math.min(devicePixelRatio || 1, 2);
function resize() {
  for (const c of [$("#screen"), ink]) { const w = Math.round(innerWidth * dpr()), h = Math.round(innerHeight * dpr()); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } }
  place();
}
function place() {
  const W = innerWidth, H = innerHeight, r = eng ? eng.w / eng.h : 16 / 9, w = Math.min(W, H * r), h = w / r;
  const spare = H - h, top = spare > 90 ? Math.min(spare * 0.3, 74) : spare / 2;                  // room to spare goes under the film, where the controls are
  panX = clamp(panX, -(zoom - 1) * w, 0); panY = clamp(panY, -(zoom - 1) * h, 0);
  view = { x: (W - w) / 2 + panX, y: top + panY, w: w * zoom, h: h * zoom };
  if (zoom > 1 && w < W) { const extra = Math.min(W, w * zoom); view.x = clamp(view.x, W - Math.max((W - extra) / 2, 0) - w * zoom, Math.max((W - extra) / 2, 0)); }
  player.classList.toggle("over", spare - top < 150 || zoom > 1); $("#fit").hidden = zoom === 1; paintInk();
}
function fit() { zoom = 1; panX = panY = 0; place(); }
function zoomAt(k, x, y, dx, dy) {
  const z = clamp(zoom * k, 1, 6), f = z / zoom, bx = view.x - panX, by = view.y - panY;
  panX = (panX - (x - bx)) * f + (x - bx) + dx; panY = (panY - (y - by)) * f + (y - by) + dy; zoom = z < 1.02 ? 1 : z; place(); wake();
}
addEventListener("resize", resize);

/* ---------- plays ---------- */
const playAt = p => { let a = 0, b = plays.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (plays[m].a <= p) a = m; else b = m - 1; } return plays[a]; };
const side = p => p.side === "O" ? "Offence" : p.side === "D" ? "Defence" : "";
const clock = s => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`; };
let panelPlay = null, panelKey = "";
function panel(p) {
  p = barOn || playAt(pos);
  const f = clamp((pos - p.a) / (p.b - p.a), 0, 1), w = bar.clientWidth;
  $("#fill").style.transform = `scaleX(${f})`; $("#knob").style.transform = `translateX(${f * w}px)`;
  $("#dial").style.transform = `rotate(${angle}deg)`;
  if (eng.ready && beats % 12 === 0) { const i = clamp(Math.floor(pos), p.a, p.b - 1); $("#have").style.transform = `translateX(${f * 100}%) scaleX(${(eng.ready(i, p.b) - i) / (p.b - p.a)})`; }
  const key = `${p.n}|${Math.floor(pos)}`; if (key === panelKey) return; panelKey = key; lightDot();
  $("#name span").textContent = `${side(p) ? side(p) + "  ·  " : ""}${clock((Math.floor(pos) - p.a) / eng.fps)}  ·  ${film.title} ${film.sub}`;
  if (p === panelPlay) return; panelPlay = p;
  $("#name b").textContent = plays.length > 1 ? `Play ${p.n} of ${plays.length}` : "Film Room";
  press($("#star"), mine.stars.includes(p.n)); marks(); ends();
  $$("#rows [data-n]").forEach(b => b.classList.toggle("now", +b.dataset.n === p.n));
}
function go(by) {
  const i = plays.indexOf(playAt(pos)), on = mode === "play";
  jump(plays[clamp(by < 0 && pos - plays[i].a > eng.fps * 0.8 ? i : i + by, 0, plays.length - 1)].a, on); if (loop) setLoop(true); wake();
}
function rows() {
  panelPlay = null; panelKey = "";
  const show = $("#filter .now")?.dataset.show || "all", list = plays.filter(p => show === "all" || p.side === show || (show === "star" && (mine.stars.includes(p.n) || dots(p).length)));
  $("#rows").innerHTML = list.map(p => `<li><button data-n="${p.n}"><b>${p.n}</b><span>${side(p)}</span>${dots(p).length ? '<svg class="drew" viewBox="0 0 24 24" aria-label="Has a drawing"><path d="M4 17c3-9 6-9 7-5s3 4 9-5"/></svg>' : ""}${mine.stars.includes(p.n) ? "<em>★</em>" : ""}<span class="len">${((p.b - p.a) / eng.fps).toFixed(0)} s</span></button><button class="get" data-get="${p.n}" aria-label="Save play ${p.n} as a clip"><svg viewBox="0 0 24 24"><path d="M12 4v11M7.500 10.500L12 15l4.500-4.500M5 19.500h14"/></svg></button></li>`).join("") || `<p>${show === "star" ? "Nothing marked yet. Star a play or draw on it." : "None in this game."}</p>`;
}
$("#rows").onclick = e => { const b = e.target.closest("button"); if (b?.dataset.get) return getClip(plays.find(p => p.n === +b.dataset.get)); if (b) { jump(plays.find(p => p.n === +b.dataset.n).a); if (loop) setLoop(true); showPlays(false); start(1); } };
$("#filter").onclick = e => { const b = e.target.closest("button"); if (b) { $$("#filter button").forEach(x => x.classList.toggle("now", x === b)); rows(); } };
function showPlays(on) { $("#plays").hidden = !on; if (on) { rows(); wake(); panel(playAt(pos)); $("#rows .now")?.scrollIntoView({ block: "center" }); } }
/* Loop: the whole play, or between the in and out markers. The markers are remembered for each play. */
function setLoop(on) {
  loop = on; press($("#loop"), on); player.classList.toggle("looping", on); $("#ends").hidden = !on; range = null;
  if (on) { const p = playAt(pos), s = mine.loops[p.n]; range = s ? { a: s[0], b: s[1], p } : { a: p.a, b: p.b, p }; }
  ends();
}
function setEnd(which, i = Math.floor(pos)) {
  if (!loop || playAt(i) !== range.p) setLoop(true);
  const p = range.p, least = 3;
  if (which === "a") { range.a = end ? Math.min(i, range.b - least) : i; if (range.b - range.a < least) range.b = p.b; range.a = Math.min(range.a, p.b - least); }
  else { range.b = end ? Math.max(i + 1, range.a + least) : i + 1; if (range.b - range.a < least) range.a = p.a; range.b = Math.max(range.b, p.a + least); }
  mine.loops[p.n] = [range.a, range.b]; if (!end) keep(); ends();
}
function ends() {
  if (eng) eng.pin = range ? range.a : null;
  const p = playAt(pos), on = !!range && range.p === p, at = x => `${(x - p.a) / (p.b - p.a) * 100}%`;
  for (const id of ["#in", "#out", "#range"]) $(id).hidden = !on;
  if (on) { $("#in").style.left = $("#range").style.left = at(range.a); $("#out").style.left = at(range.b); $("#range").style.width = `${(range.b - range.a) / (p.b - p.a) * 100}%`; }
}
function setSpeed(s) { speed = s; $$("#speeds button").forEach(b => b.classList.toggle("now", +b.dataset.speed === s)); }
function star() { const n = playAt(pos).n, i = mine.stars.indexOf(n); i < 0 ? mine.stars.push(n) : mine.stars.splice(i, 1); keep(); rows(); wake(); }
function marks() { const p = playAt(pos); $("#marks").innerHTML = dots(p).map(i => `<i data-i="${i}" style="left:${(i + 0.5 - p.a) / (p.b - p.a) * 100}%"></i>`).join(""); litDot = null; lightDot(); }
let litDot = null;
function lightDot() { const i = Math.floor(pos), on = mine.draw[i] ? i : -1; if (on === litDot) return; litDot = on; $$("#marks i").forEach(d => d.classList.toggle("now", +d.dataset.i === on)); }

/* ---------- drawing: kept on the exact picture it was drawn on ---------- */
const toFilm = e => [(e.clientX - view.x) / view.w, (e.clientY - view.y) / view.w];     // both by width, so a circle stays a circle
function setDraw(on) {
  drawing = on; press($("#draw"), on); $("#tools").hidden = !on; $("#row").hidden = on; player.classList.toggle("drawing", on);
  if (on && eng) { if (mode !== "hold") { goal = null; pos = Math.floor(pos) + 0.5; hold(); } wake(); }
}
function setTool(t) { tool = t; $$("[data-tool]").forEach(b => b.classList.toggle("now", b.dataset.tool === t)); }
function setInk(c) { colour = c; $$("[data-ink]").forEach(b => b.classList.toggle("now", b.dataset.ink === c)); }
function startInk(e) { if (mode !== "hold") hold(); live = { t: tool, c: colour, p: [toFilm(e)], by: e.pointerType }; player.classList.add("inking"); paintInk(); }
function moreInk(e) {
  const evs = e.getCoalescedEvents?.() || []; for (const x of evs.length ? evs : [e]) {
    const q = toFilm(x), l = live.p[live.p.length - 1];
    if (Math.hypot(q[0] - l[0], q[1] - l[1]) * view.w > 2) live.p.push(q);
  }
}
function endInk() {
  const s = live; live = null; player.classList.remove("inking");
  const [a, b] = [s.p[0], s.p[s.p.length - 1]], far = Math.max(...s.p.map(q => Math.hypot(q[0] - a[0], q[1] - a[1])));
  if (s.t === "ring" || s.t === "light") { s.r = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), 0); if (s.r < 0.008) s.r = s.t === "ring" ? 0.035 : 0.06; s.p = [a]; }
  else if (far < 0.004) return paintInk();
  else if (s.t === "arrow") { const len = Math.hypot(b[0] - a[0], b[1] - a[1]), off = Math.max(...s.p.map(q => Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / (len || 1))); if (off < len * 0.045) s.p = [a, b]; }
  s.p = s.p.map(q => q.map(x => +x.toFixed(4))); delete s.by;
  if (s.t === "fade") { s.until = performance.now() + 1700; faders.push(s); return; }
  const i = Math.floor(pos); (mine.draw[i] ||= []).push(s); passed = i; keep(); marks(); paintInk();
}
function paintInk() {
  const c = pen2d, k = dpr(); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, ink.width, ink.height); if (!eng) return;
  const now = performance.now(); faders = faders.filter(s => s.until > now);
  const list = [...(mine.draw[shownFrame] || []), ...faders, ...(live ? [live] : [])];
  if (list.length) sketch(c, list, { x: view.x * k, y: view.y * k, w: view.w * k, h: view.h * k }, now);
}
function sketch(c, list, v, now = 0) {
  const X = q => v.x + q[0] * v.w, Y = q => v.y + q[1] * v.w, radius = s => (s.r ?? Math.hypot(s.p.at(-1)[0] - s.p[0][0], s.p.at(-1)[1] - s.p[0][1])) * v.w;
  const lights = list.filter(s => s.t === "light" && radius(s) > 1);
  if (lights.length) {
    c.save(); c.beginPath(); c.rect(v.x, v.y, v.w, v.h); c.clip(); c.beginPath(); c.rect(v.x, v.y, v.w, v.h);
    for (const s of lights) { c.moveTo(X(s.p[0]) + radius(s), Y(s.p[0])); c.arc(X(s.p[0]), Y(s.p[0]), radius(s), 0, Math.PI * 2, true); c.closePath(); }
    c.fillStyle = "#000000a0"; c.fill("evenodd"); c.restore();
  }
  c.lineCap = c.lineJoin = "round";
  for (const s of list) {
    if (s.t === "light") continue;
    c.globalAlpha = s.until ? clamp((s.until - now) / 600, 0, 1) : 1;
    const W = Math.max(3, v.w * 0.0042), path = new Path2D(), P = s.p;
    if (s.t === "ring") path.ellipse(X(P[0]), Y(P[0]), radius(s), radius(s) * 0.42, 0, 0, 7);
    else {
      path.moveTo(X(P[0]), Y(P[0]));
      for (let i = 1; i < P.length - 1; i++) path.quadraticCurveTo(X(P[i]), Y(P[i]), (X(P[i]) + X(P[i + 1])) / 2, (Y(P[i]) + Y(P[i + 1])) / 2);
      if (P.length > 1) path.lineTo(X(P.at(-1)), Y(P.at(-1)));
      if (s.t === "arrow" && P.length > 1) {
        const e = P.at(-1); let j = P.length - 2; while (j > 0 && Math.hypot(P[j][0] - e[0], P[j][1] - e[1]) < 0.018) j--;
        const a = Math.atan2(Y(e) - Y(P[j]), X(e) - X(P[j])), L = W * 5.2;
        path.moveTo(X(e) - L * Math.cos(a - 0.55), Y(e) - L * Math.sin(a - 0.55)); path.lineTo(X(e), Y(e)); path.lineTo(X(e) - L * Math.cos(a + 0.55), Y(e) - L * Math.sin(a + 0.55));
      }
    }
    c.strokeStyle = "#00000073"; c.lineWidth = W * 1.7; c.stroke(path); c.strokeStyle = s.c; c.lineWidth = W; c.stroke(path);
  }
  c.globalAlpha = 1;
}
function undo() { const i = Math.floor(pos), d = mine.draw[i]; if (!d) return; d.pop(); if (!d.length) delete mine.draw[i]; keep(); marks(); paintInk(); }
async function savePicture() {
  const c = document.createElement("canvas"), s = $("#screen"), k = dpr(); eng.render({ x: view.x * k, y: view.y * k, w: view.w * k, h: view.h * k });
  const x = Math.max(0, view.x * k), y = Math.max(0, view.y * k), w = Math.min(s.width, (view.x + view.w) * k) - x, h = Math.min(s.height, (view.y + view.h) * k) - y;
  c.width = w; c.height = h; const g = c.getContext("2d"); g.drawImage(s, -x, -y); g.drawImage(ink, -x, -y);
  const name = `${film.title} play ${playAt(pos).n}.png`, blob = await new Promise(r => c.toBlob(r, "image/png")), f = new File([blob], name, { type: "image/png" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => {});
  download(f);
}
const handheld = matchMedia("(pointer: coarse)").matches;
function download(f) { const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(f), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

/* ---------- one play as its own video ---------- */
let clipTurn = 0, clipFile = null;
function closeClip() { clipTurn++; clipFile = null; $("#clip").hidden = true; }
async function getClip(p) {
  const turn = ++clipTurn, box = $("#clip"), say = t => { box.querySelector("p").textContent = t; }, fill = x => { box.querySelector("i").style.transform = `scaleX(${x})`; }, what = `${side(p) ? side(p) + ", " : ""}${((p.b - p.a) / eng.fps).toFixed(0)} seconds.`;
  if (mode !== "hold") { goal = null; pos = Math.floor(pos) + 0.5; hold(); }
  clipFile = null; $("#clipsave").disabled = true; box.querySelector("b").textContent = `${film.title}, play ${p.n}`; say(`${what} Getting the clip.`); fill(0); box.hidden = false;
  try {
    const sound = film.audio && sourceOf(film.audio, { keep: 40e6 }), blob = await Clip.make(eng.source || sourceOf(film.video, { keep: 60e6 }), sound, p.a, p.b, x => turn === clipTurn && fill(x));
    if (turn !== clipTurn) return;
    clipFile = new File([blob], `${film.title} play ${p.n}${side(p) ? " " + side(p).toLowerCase() : ""}.mp4`, { type: "video/mp4" });
    say(`${what} Ready, ${(blob.size / 1e6).toFixed(0)} MB at full quality.`); $("#clipsave").disabled = false;
  } catch (e) { if (turn === clipTurn) say(`${e.message}.`.replace("..", ".")); }
}
/* A phone or iPad gets its own share sheet: Save Video, AirDrop, Messages. The file is ready before the tap, or the phone refuses to open it. */
async function saveClip() {
  const f = clipFile; if (!f) return;
  if (handheld && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); closeClip(); } catch (e) { if (e.name !== "AbortError") download(f); } return; }
  download(f); closeClip();
}

/* ---------- buttons and keys ---------- */
const on = (id, f) => $(id).addEventListener("click", () => { if (eng || id === "#back") { wake(); f(); } });
on("#back", close); on("#play", () => play(1)); on("#rev", () => play(-1)); on("#prev", () => go(-1)); on("#next", () => go(1)); on("#star", star); on("#fit", fit); on("#get", () => getClip(playAt(pos))); on("#clipsave", saveClip); on("#clipclose", closeClip);
on("#list", () => showPlays($("#plays").hidden)); on("#loop", () => setLoop(!loop)); on("#setin", () => setEnd("a")); on("#setout", () => setEnd("b")); on("#draw", () => setDraw(true)); on("#done", () => setDraw(false)); on("#gotit", () => { $("#tip").hidden = true; }); on("#undo", undo); on("#save", savePicture);
on("#clear", () => { delete mine.draw[Math.floor(pos)]; keep(); marks(); paintInk(); });
on("#sound", () => { sound.muted = !sound.muted; if (!sound.muted) scrubSound(); else Scrub.move(0, 0, false); press($("#sound"), !sound.muted); if (!sound.muted) sound.play().then(() => mode !== "play" && sound.pause()).catch(() => {}); });
/* Buttons act when the finger lifts. A browser can swallow the click when a stroke or a swipe came just before (found 2026-12-24: Done right after drawing). */
player.addEventListener("touchend", e => {
  const b = e.target.closest?.(".ui button, .sheet button"), t = e.changedTouches[0]; if (!b || b.disabled) return;
  if (document.elementFromPoint(t.clientX, t.clientY)?.closest("button") !== b) return;
  e.preventDefault(); b.click();
}, { passive: false });
$("#speeds").onclick = e => { const b = e.target.closest("button"); if (b) { setSpeed(+b.dataset.speed); wake(); } };
$$("[data-tool]").forEach(b => b.onclick = () => setTool(b.dataset.tool));
$$("[data-ink]").forEach(b => { b.style.setProperty("--c", b.dataset.ink); b.onclick = () => setInk(b.dataset.ink); });
const root = document.documentElement, goFull = root.requestFullscreen || root.webkitRequestFullscreen;
const alone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
if (alone) $("#full").hidden = true;                             // opened from the home screen: it already has the whole screen
/* iPhone and iPad save the page they are on, code included, when there is no manifest; with one they may save the bare address. */
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) document.querySelector("link[rel=manifest]")?.remove();
const full = () => !goFull ? void ($("#tip").hidden = false) : (document.fullscreenElement || document.webkitFullscreenElement) ? (document.exitFullscreen || document.webkitExitFullscreen).call(document) : goFull?.call(root);
on("#full", full);
addEventListener("keydown", e => {
  if (!eng || e.metaKey || (e.ctrlKey && e.key !== "z") || e.altKey) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const act = { " ": () => play(mode === "play" ? dir : 1), k: () => mode === "play" ? hold() : play(1), l: () => play(1), j: () => play(-1), ArrowRight: () => step(e.shiftKey ? 10 : 1), ArrowLeft: () => step(e.shiftKey ? -10 : -1),
    ArrowDown: () => plays.length > 1 && go(1), ArrowUp: () => plays.length > 1 && go(-1), 1: () => setSpeed(1), 2: () => setSpeed(0.5), 3: () => setSpeed(0.25), 4: () => setSpeed(0.125),
    d: () => setDraw(!drawing), z: undo, f: full, s: () => plays.length > 1 && star(), r: () => setLoop(!loop), i: () => setEnd("a"), o: () => setEnd("b"), Escape: () => !$("#clip").hidden ? closeClip() : !$("#plays").hidden ? showPlays(false) : drawing ? setDraw(false) : zoom > 1 ? fit() : null }[k];
  if (!act || (e.repeat && !k.startsWith("Arrow"))) return;
  e.preventDefault(); if (document.activeElement?.blur && k === " ") document.activeElement.blur(); act(); wake();
});
document.addEventListener("visibilitychange", () => { if (document.hidden && eng && mode === "play") hold(); });

/* the wheel's face */
$("#dial").innerHTML = `<circle r="107" fill="#1b1b1b" stroke="#3a3a3a" stroke-width="1.500"/><circle r="50" fill="#0c0c0c" stroke="#303030" stroke-width="1"/>`
  + Array.from({ length: 60 }, (_, i) => `<path d="M0 ${i % 5 ? -101 : -102}V${i % 5 ? -95 : -91}" stroke="${i % 5 ? "#5c5c5c" : "#b5b5b5"}" stroke-width="${i % 5 ? 1.2 : 2}" transform="rotate(${i * 6})"/>`).join("")
  + `<circle cy="-71" r="13" fill="#0a0a0a" stroke="#4a4a4a" stroke-width="1.200"/>`;
setTool(tool); setInk(colour); setSpeed(1); $("#filter button").classList.add("now");
requestAnimationFrame(tick);
home();
/* for tests */
window.__film = { get plays() { return plays; }, get s() { return { pos, vel, mode, shownFrame, kind: eng?.kind, n: eng?.n, fps: eng?.fps, zoom, view, held: eng?.at?.size, slots: eng?.slots?.length, stats: eng?.stats, fault: eng?.fault, why: film?.why, period: beat.period, range: range && [range.a, range.b], dir, speed, resume, waiting: eng?.source?.busy, blocks: eng?.source?.done?.size, trouble: eng?.source?.trouble, drawn: mine.draw, stars: mine.stars, sharp: eng?.sharp?.i, soft: eng?.soft }; }, get eng() { return eng; }, jump: i => jump(i), play, step };
