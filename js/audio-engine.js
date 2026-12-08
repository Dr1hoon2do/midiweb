'use strict';
// Sound generation only: synth voices and synthesized drums. Knows nothing about UI or timing.
class AudioEngine {
  // getSynth() -> {wave, A, D, S, R}, read at every note start
  constructor(getSynth) {
    this.getSynth = getSynth;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    this.noiseBuf.getChannelData(0).forEach((_, i, a) => a[i] = Math.random() * 2 - 1);
  }

  get now() { return this.ctx.currentTime; }
  resume() { return this.ctx.resume(); }

  // Starts a note at time t. Returns release(endTime).
  // shortcut: no voice limit, add voice stealing if CPU spikes with dense chords.
  voice(pitch, vel, t) {
    const { ctx } = this, { wave, A, D, S, R } = this.getSynth();
    const o = ctx.createOscillator(), e = ctx.createGain();
    o.type = wave;
    o.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(vel * 0.25, t + A);
    e.gain.linearRampToValueAtTime(vel * 0.25 * S, t + A + D);
    o.connect(e).connect(this.master);
    o.start(t);
    // never release before the decay ramp ends, or automation events overlap
    return end => {
      end = Math.max(end, t + A + D);
      e.gain.setTargetAtTime(0, end, R / 3);
      o.stop(end + R + 0.1);
    };
  }

  // Short audition of a note (piano roll clicks).
  preview(pitch, vel = 100) {
    this.resume();
    this.voice(pitch, vel / 127, this.now)(this.now + 0.2);
  }

  drum(k, t) {
    const { ctx } = this;
    if (k === 0) {                                  // kick: pitch-dropping sine
      const o = ctx.createOscillator(), e = ctx.createGain();
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      e.gain.setValueAtTime(1, t);
      e.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(e).connect(this.master); o.start(t); o.stop(t + 0.4);
    } else if (k === 1) {                           // snare: noise + tone
      this._noise(t, 0.2, 'highpass', 1000, 0.6);
      const o = ctx.createOscillator(), e = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = 180;
      e.gain.setValueAtTime(0.5, t);
      e.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      o.connect(e).connect(this.master); o.start(t); o.stop(t + 0.12);
    } else if (k === 2) this._noise(t, 0.05, 'highpass', 7000, 0.4);   // hi-hat
    else this._noise(t, 0.15, 'bandpass', 1500, 0.8);                  // clap
  }

  _noise(t, dur, type, freq, vol) {
    const { ctx } = this;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), e = ctx.createGain();
    s.buffer = this.noiseBuf; f.type = type; f.frequency.value = freq;
    e.gain.setValueAtTime(vol, t);
    e.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(e).connect(this.master);
    s.start(t); s.stop(t + dur);
  }
}
