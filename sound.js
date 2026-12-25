/* Film Room: loads one game's sound (about 6 MB) the first time the sound is on, and hands it to tape.js. */
"use strict";
const Scrub = {
  tag: (document.currentScript.src.match(/\?.*/) || [""])[0], ctx: null, node: null, turn: 0, ready: false, last: false,
  /* Has to be called from a tap: a phone keeps sound off until then. */
  start() {
    if (this.ctx) return void this.ctx.resume?.();
    const C = window.AudioContext || window.webkitAudioContext; if (!C || !window.AudioWorkletNode) return;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}          // plays with the ring switch on silent, like any video
    this.ctx = new C({ latencyHint: "interactive" }); this.ctx.resume();
    this.up = this.ctx.audioWorklet.addModule("tape.js" + this.tag).then(() => { this.node = new AudioWorkletNode(this.ctx, "tape", { numberOfInputs: 0, outputChannelCount: [2] }); this.node.connect(this.ctx.destination); });
    this.up.catch(e => console.warn("no scrub sound:", e.message));
  },
  /* get: gives the bytes of the sound file */
  async load(get) {
    const turn = ++this.turn; this.ready = false; this.clear();
    try {
      await this.up; if (!this.node) return;
      const bytes = await get(); if (turn !== this.turn || !bytes) return;
      let buf; try { buf = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(bytes.slice(0)); } catch { buf = await this.ctx.decodeAudioData(bytes); }
      if (turn !== this.turn) return;
      const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, pcm = new Int16Array(a.length);
      for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-1, Math.min(1, (a[i] + b[i]) / 2)) * 32767;
      this.node.port.postMessage({ pcm, sr: buf.sampleRate }, [pcm.buffer]); this.ready = true;
    } catch (e) { console.warn("no scrub sound:", e.message); }
  },
  clear() { this.ready = false; this.node?.port.postMessage({ pcm: null }); },
  /* t: seconds into the film, v: speed against real time (minus is backwards), on: make sound */
  move(t, v, on) { if (!this.ready || (!on && !this.last)) return; this.node.port.postMessage({ t, v, on }); this.last = on; }
};
