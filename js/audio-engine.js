'use strict';
// Sound generation only: synth voices, synthesized drums and sample playback.
// Takes a channel + note and makes sound; knows nothing about UI or timing.
class AudioEngine {
  static MAX_VOICES = 48;                           // simultaneous synth/sample voices; phones glitch above this
  static SAMPLE_ROOT = 60;                          // MIDI pitch at which a sample plays at its original speed

  constructor(ctx = new (window.AudioContext || window.webkitAudioContext)(), plain = false) {   // plain: no limiter (the drum clips are rendered raw)   // an OfflineAudioContext renders to a file
    this.ctx = ctx; this.maxVoices = AudioEngine.MAX_VOICES;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    if (plain) this.master.connect(this.ctx.destination);
    else {                                          // protection against clipping: a gentle compressor, then a soft clipper that is transparent below 0.8
      const comp = this.ctx.createDynamicsCompressor(), pre = this.ctx.createGain(), sh = this.ctx.createWaveShaper();
      Object.entries({ threshold: -6, knee: 6, ratio: 6, attack: 0.003, release: 0.15 }).forEach(([k, v]) => comp[k].value = v);
      pre.gain.value = 0.5;                         // the curve's input -1..1 stands for a signal of -2..2
      sh.curve = Float32Array.from({ length: 2049 }, (_, i) => { const a = Math.abs((i / 1024 - 1) * 2), y = a <= 0.8 ? a : 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2); return i < 1024 ? -y : y; });
      sh.oversample = '2x';
      this.master.connect(comp).connect(pre).connect(sh).connect(this.ctx.destination);
    }
    this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    this.noiseBuf.getChannelData(0).forEach((_, i, a) => a[i] = Math.random() * 2 - 1);
    this.buffers = new Map();                       // sampleId -> decoded AudioBuffer
    this.shiftCache = new WeakMap();                // AudioBuffer -> Map(semitones -> shifted copy); shared with the offline renderer
    this.pending = new Set();
    this.dest = this.master; this.buses = new Map();   // dest = where the voices being made right now connect to (the playing channel's bus)
    this.live = 0;                                  // voices currently sounding
  }

  get now() { return this.ctx.currentTime; }
  resume() { return this.ctx.resume(); }

  // Decodes encoded audio (wav/mp3/ogg...). Rejects when the browser can't decode it.
  async loadSample(id, data) {
    this.buffers.set(id, await this.ctx.decodeAudioData(data.slice(0)));   // slice: decoding may detach the buffer
  }

  // Plays note n={p,v} on a channel at time t for dur seconds.
  // The channel's own gain (0..3, so it can boost past the 100% volume) and pan, in front of the master.
  bus(ch) {
    let b = this.buses.get(ch.id);
    if (!b) {
      b = { g: this.ctx.createGain(), p: this.ctx.createStereoPanner() };
      b.g.connect(b.p).connect(this.master); this.buses.set(ch.id, b);
    }
    b.g.gain.value = ch.gain ?? 1; b.p.pan.value = ch.pan ?? 0;
    return b.g;
  }

  play(ch, n, t, dur) {
    this.dest = this.bus(ch);
    const vel = n.v / 127 * ch.vol;
    if (ch.type === 'synth') this.voice(n.p, vel, t, ch.synth)(t + dur);
    else if (ch.type === 'drum' && !this.bufferOf(ch)) this.drum(ch.kind, t, vel);   // before the drum audio is rendered
    else this._sample(ch, ch.type === 'drum' && !ch.sample?.loop ? AudioEngine.SAMPLE_ROOT : n.p, vel, t, dur);   // drums only follow the pitch in loop (tone) mode
  }

  // The audio a sample / drum channel plays (decoded file, or the rendered drum hit).
  bufferOf(ch) { return this.buffers.get(ch.type === 'drum' ? 'drum:' + ch.kind : ch.sampleId); }

  // Renders each synthesized drum hit once into an audio buffer, so drums are audio clips like samples (start / end / loop / envelope).
  async initDrums() {
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    await Promise.all(CFG.DRUMS.map(async (_, k) => {
      const ctx = new Ctx(1, Math.ceil(0.5 * this.ctx.sampleRate), this.ctx.sampleRate), eng = new AudioEngine(ctx, true);
      eng.master.gain.value = 1; eng.maxVoices = Infinity; eng.drum(k, 0, 1);
      this.buffers.set('drum:' + k, await ctx.startRendering());
    }));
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
    o.connect(e).connect(this.dest);
    o.start(t);
    // never release before the decay ramp ends, or automation events overlap
    return end => {
      end = Math.max(end, t + A + D);
      e.gain.setTargetAtTime(0, end, R / 3);
      o.stop(end + R + 0.1);
    };
  }

  // A copy of buf shifted by semis at the same speed, or null while it is still being computed (the note then plays by plain resampling).
  shifted(buf, semis) {
    const key = Math.round(semis * 10) / 10, cache = this.shiftCache.get(buf) || this.shiftCache.set(buf, new Map()).get(buf);
    if (cache.has(key)) return cache.get(key);
    const make = () => {
      const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
      const out = this.ctx.createBuffer(chs.length, buf.length, buf.sampleRate);
      wsolaShift(chs, key).forEach((d, i) => out.copyToChannel(d, i));
      if (cache.size >= 48) cache.delete(cache.keys().next().value);
      cache.set(key, out); return out;
    };
    if (buf.duration <= 4 || this.syncShift) return make();
    if (!this.pending.has(buf)) { this.pending.add(buf); setTimeout(() => { make(); this.pending.delete(buf); }, 0); }
    return null;
  }

  // Time of the first upward zero crossing at or after t (within win seconds), so a loop edge lands where the wave is silent.
  static zeroAfter(buf, t, win) {
    const d = buf.getChannelData(0), a = Math.max(1, Math.floor(t * buf.sampleRate)), b = Math.min(d.length - 1, a + Math.ceil(win * buf.sampleRate));
    for (let i = a; i <= b; i++) if (d[i - 1] < 0 && d[i] >= 0) return i / buf.sampleRate;
    return t;
  }

  // Pitch shifts by playback speed (higher = shorter), or with sm.keep by time-preserving shifting within ±24 semitones.
  _sample(ch, pitch, vel, t, dur) {
    const buf = this.bufferOf(ch);
    if (!buf || this.live >= this.maxVoices) return;   // not decoded (yet / missing) or too busy: stay silent
    const { ctx } = this, s = ctx.createBufferSource(), g = ctx.createGain();
    this.live++; s.onended = () => this.live--;
    const sm = { ...newSample(), ...ch.sample }, semis = pitch - AudioEngine.SAMPLE_ROOT + sm.semi + sm.cents / 100;
    const kept = sm.keep && !sm.loop && semis && Math.abs(semis) <= 24 ? this.shifted(buf, semis) : null;
    s.buffer = kept || buf;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + 0.003);   // 3 ms fade-in: no click at the start point
    s.connect(g).connect(this.dest);
    const env = { ...newSample().env, ...ch.sample?.env }, total = buf.duration, off = sm.start * total;
    s.playbackRate.value = kept ? 1 : 2 ** (semis / 12);   // the channel's pitch offset on top of the note
    if (sm.loop) {                                  // a tiny loop turns the sample into a pitched tone (its length sets the pitch)
      let ls = Math.min(sm.loopStart * total, total - 0.0002), le = ls + Math.max(0.0002, Math.min(sm.loopLen, total - ls));
      if (sm.snap) {                                // both edges on upward zero crossings; shortcut: the loop length can change by up to half a loop (or 5 ms)
        const w = Math.min(0.005, (le - ls) / 2); ls = AudioEngine.zeroAfter(buf, ls, w); le = Math.min(total, Math.max(ls + 0.0002, AudioEngine.zeroAfter(buf, le, w)));
      }
      s.loop = true; s.loopStart = ls; s.loopEnd = le;
      s.start(t, off >= s.loopEnd ? ls : off);       // a start point past the loop would depend on the browser: begin at the loop instead
    } else s.start(t, off, Math.max(0.001, sm.end * total - off));
    const rate = s.playbackRate.value, len = (sm.end * total - off) / rate;      // how long a one-shot really sounds
    if (env.on) {                                   // ADSR: the release starts when the note ends
      const end = Math.max(t + dur, t + env.A + env.D);
      g.gain.cancelScheduledValues(0); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel, t + env.A); g.gain.linearRampToValueAtTime(vel * env.S, t + env.A + env.D);
      g.gain.setTargetAtTime(0, end, env.R / 3); s.stop(end + env.R + 0.1);
    } else if (!sm.loop && len > 0.01 && (!ch.gate || len < dur)) {   // the end point is a hard cut: fade the last 4 ms
      g.gain.setValueAtTime(vel, t + len - 0.004); g.gain.linearRampToValueAtTime(0, t + len);
    }
    if (!env.on && (ch.gate || sm.loop)) {          // looping never ends by itself: cut at the note's end with a short fade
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
      o.connect(e).connect(this.dest); o.start(t); o.stop(t + 0.4);
    } else if (k === 1) {                           // snare: noise + tone
      this._noise(t, 0.2, 'highpass', 1000, 0.6 * vol);
      const o = ctx.createOscillator(), e = ctx.createGain();
      o.type = 'triangle'; o.frequency.value = 180;
      e.gain.setValueAtTime(0.5 * vol, t);
      e.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      o.connect(e).connect(this.dest); o.start(t); o.stop(t + 0.12);
    } else if (k === 2) this._noise(t, 0.05, 'highpass', 7000, 0.4 * vol);   // hi-hat
    else this._noise(t, 0.15, 'bandpass', 1500, 0.8 * vol);                  // clap
  }

  _noise(t, dur, type, freq, vol) {
    const { ctx } = this;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), e = ctx.createGain();
    s.buffer = this.noiseBuf; f.type = type; f.frequency.value = freq;
    e.gain.setValueAtTime(Math.max(vol, 0.001), t);
    e.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(e).connect(this.dest);
    s.start(t); s.stop(t + dur);
  }
}
