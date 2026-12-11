'use strict';
// Sound generation only: synth voices, synthesized drums and sample playback.
// Takes a channel + note and makes sound; knows nothing about UI or timing.
class AudioEngine {
  static MAX_VOICES = 48;                           // simultaneous synth/sample voices; phones glitch above this
  static SAMPLE_ROOT = 60;                          // MIDI pitch at which a sample plays at its original speed

  constructor(ctx = new (window.AudioContext || window.webkitAudioContext)()) {   // an OfflineAudioContext renders to a file
    this.ctx = ctx; this.maxVoices = AudioEngine.MAX_VOICES;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    this.noiseBuf.getChannelData(0).forEach((_, i, a) => a[i] = Math.random() * 2 - 1);
    this.buffers = new Map();                       // sampleId -> decoded AudioBuffer
    this.live = 0;                                  // voices currently sounding
  }

  get now() { return this.ctx.currentTime; }
  resume() { return this.ctx.resume(); }

  // Decodes encoded audio (wav/mp3/ogg...). Rejects when the browser can't decode it.
  async loadSample(id, data) {
    this.buffers.set(id, await this.ctx.decodeAudioData(data.slice(0)));   // slice: decoding may detach the buffer
  }

  // Plays note n={p,v} on a channel at time t for dur seconds.
  play(ch, n, t, dur) {
    const vel = n.v / 127 * ch.vol;
    if (ch.type === 'synth') this.voice(n.p, vel, t, ch.synth)(t + dur);
    else if (ch.type === 'drum') this.drum(ch.kind, t, vel);       // drums ignore pitch
    else this._sample(ch, n.p, vel, t, dur);
  }

  // Short audition (piano roll clicks, keyboard clicks).
  preview(ch, pitch, v = 100) {
    this.resume();
    this.play(ch, { p: pitch, v }, this.now, 0.2);
  }

  // Starts a held synth note at time t. Returns release(endTime).
  // Over MAX_VOICES the new note is dropped (shortcut: no voice stealing of the oldest note).
  voice(pitch, vel, t, { wave, A, D, S, R }) {
    if (this.live >= this.maxVoices) return () => {};
    const { ctx } = this;
    const o = ctx.createOscillator(), e = ctx.createGain();
    this.live++; o.onended = () => this.live--;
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

  // Pitch shifts by playback speed, so higher notes are also shorter (no time-stretching).
  _sample(ch, pitch, vel, t, dur) {
    const buf = this.buffers.get(ch.sampleId);
    if (!buf || this.live >= this.maxVoices) return;   // not decoded (yet / missing) or too busy: stay silent
    const { ctx } = this, s = ctx.createBufferSource(), g = ctx.createGain();
    this.live++; s.onended = () => this.live--;
    s.buffer = buf;
    s.playbackRate.value = 2 ** ((pitch - AudioEngine.SAMPLE_ROOT) / 12);
    g.gain.value = vel;
    s.connect(g).connect(this.master);
    const sm = { ...CFG.SAMPLE, ...ch.sample }, total = buf.duration, off = sm.start * total;
    if (sm.loop) {                                  // a tiny loop turns the sample into a pitched tone (its length sets the pitch)
      const ls = Math.min(sm.loopStart * total, total - 0.0002);
      s.loop = true; s.loopStart = ls; s.loopEnd = ls + Math.max(0.0002, Math.min(sm.loopLen, total - ls));
      s.start(t, off >= s.loopEnd ? ls : off);       // a start point past the loop would depend on the browser: begin at the loop instead
    } else s.start(t, off, Math.max(0.001, sm.end * total - off));
    if (ch.gate || sm.loop) {                       // looping never ends by itself: cut at the note's end with a short fade
      g.gain.setValueAtTime(vel, t + dur);
      g.gain.linearRampToValueAtTime(0, t + dur + 0.02);
      s.stop(t + dur + 0.03);
    }
  }

  drum(k, t, vol = 1) {
    const { ctx } = this;
    if (k === 0) {                                  // kick: pitch-dropping sine
      const o = ctx.createOscillator(), e = ctx.createGain();
      o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      e.gain.setValueAtTime(vol, t);
      e.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(e).connect(this.master); o.start(t); o.stop(t + 0.4);
    } else if (k === 1) {                           // snare: noise + tone
      this._noise(t, 0.2, 'highpass', 1000, 0.6 * vol);
      const o = ctx.createOscillator(), e = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = 180;
      e.gain.setValueAtTime(0.5 * vol, t);
      e.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      o.connect(e).connect(this.master); o.start(t); o.stop(t + 0.12);
    } else if (k === 2) this._noise(t, 0.05, 'highpass', 7000, 0.4 * vol);   // hi-hat
    else this._noise(t, 0.15, 'bandpass', 1500, 0.8 * vol);                  // clap
  }

  _noise(t, dur, type, freq, vol) {
    const { ctx } = this;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), e = ctx.createGain();
    s.buffer = this.noiseBuf; f.type = type; f.frequency.value = freq;
    e.gain.setValueAtTime(Math.max(vol, 0.001), t);
    e.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(e).connect(this.master);
    s.start(t); s.stop(t + dur);
  }
}
