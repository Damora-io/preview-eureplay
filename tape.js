/* Film Room: the sound under the hand. Runs on the audio thread. Reads the game's sound at the speed the film is moving, like tape. */
class Tape extends AudioWorkletProcessor {
  constructor() {
    super(); this.pcm = null; this.at = 0; this.old = null; this.fade = 1; this.aim = 0; this.v = 0; this.rate = 0; this.gain = 0; this.loud = 0; this.quiet = 0; this.low = 0;
    this.port.onmessage = ({ data: d }) => { if (d.pcm !== undefined) { this.pcm = d.pcm; this.sr = d.sr; } else { this.aim = d.t; this.v = d.v; this.loud = d.on; this.quiet = 0; } };
  }
  read(p) { const s = this.pcm, i = Math.floor(p), f = p - i; return i < 1 || i > s.length - 3 ? 0 : (s[i] + (s[i + 1] - s[i]) * f) / 32768; }
  process(_, [out]) {
    const o = out[0], n = o.length; if (!this.pcm) return true;
    if (++this.quiet > 40) this.loud = 0;                                   // no word from the player for 0.1 s: silence, never a stuck note
    if (!this.loud && this.gain < 0.0005) { this.gain = 0; this.at = this.aim * this.sr; this.rate = 0; return true; }
    this.aim += this.v * n / sampleRate;
    const err = this.aim - this.at / this.sr;
    if (Math.abs(err) > 0.12) { this.old = this.at; this.at = this.aim * this.sr; this.fade = 0; }     // too far behind the picture: cross over to the right place
    const want = Math.max(-3, Math.min(3, this.v + (this.fade < 1 ? 0 : err * 6))), k = this.sr / sampleRate, cut = Math.min(1, 1.6 / Math.max(1, Math.abs(this.rate)));
    const level = this.loud ? Math.min(1, Math.abs(this.v) / 0.18) : 0;
    for (let i = 0; i < n; i++) {
      this.rate += (want - this.rate) * 0.004; this.gain += (level - this.gain) * 0.002;
      let x = this.read(this.at); this.at += this.rate * k;
      if (this.fade < 1) { x = x * this.fade + this.read(this.old) * (1 - this.fade); this.old += this.rate * k; this.fade += 1 / 480; }
      this.low += (x - this.low) * cut; o[i] = this.low * this.gain;
    }
    for (let c = 1; c < out.length; c++) out[c].set(o);
    return true;
  }
}
registerProcessor("tape", Tape);
