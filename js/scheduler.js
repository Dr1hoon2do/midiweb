'use strict';
// Transport: lookahead scheduler that plays a Project through an AudioEngine.
// Timing is based on AudioContext time, not setTimeout, so UI work can't make beats drift.
class Scheduler {
  constructor(engine, project) {
    this.engine = engine; this.project = project;
    this.playing = false;
    this.cursor = 0;                // step where playback starts (set by clicking a ruler)
    this.loop = true;               // at the end of the pattern / song: start again (on the bar) or stop
    this.onEnd = () => {};          // called when playback stopped by itself at the end
    this._step = 0; this._nextT = 0; this._timer = 0; this._q = [];
  }

  // Sound every note that starts in this step, at audio time t.
  static playStep(engine, project, step, t) {
    const sd = 60 / project.bpm / 4;
    for (const { pattern, local } of project.activeAt(step))
      for (const ch of project.channels) {
        if (ch.mute) continue;
        for (const n of pattern.notes[ch.id] ?? []) if (n.t >= local && n.t < local + 1) engine.play(ch, n, t + (n.t - local) * sd, n.d * sd);
      }
  }

  start() {
    this.engine.resume();
    this.playing = true;
    this._step = this.cursor % this.project.loopSteps(); this._nextT = this.engine.now + 0.05; this._q = []; this._endAt = null;
    this._timer = setInterval(() => this._tick(), 25);
  }

  stop() {
    this.playing = false;
    clearInterval(this._timer);
    this._q = [];
  }

  // Move the start position (and, while playing, jump there now). step is in steps of the current mode's loop.
  seek(step) {
    this.cursor = clamp(Math.floor(step), 0, this.project.loopSteps() - 1);
    if (this.playing) { this._step = this.cursor; this._nextT = this.engine.now + 0.05; this._q = []; this._endAt = null; }
  }

  toggle() { this.playing ? this.stop() : this.start(); return this.playing; }

  // Playhead for the UI: {step, frac} of what is audible right now, or null when stopped.
  // step is a step of the current loop: of the pattern in pattern mode, of the song in song mode.
  position() {
    if (!this.playing) return null;
    const now = this.engine.now, q = this._q;
    if (this._endAt != null && now >= this._endAt) { this.stop(); this.onEnd(); return null; }   // last step has finished sounding
    while (q.length > 1 && q[1].t <= now) q.shift();
    if (!q[0] || q[0].t > now) return null;
    return { step: q[0].step, frac: Math.min(1, (now - q[0].t) / q[0].sd) };
  }

  _tick() {
    const { engine, project } = this;
    while (this._nextT < engine.now + 0.1) {
      const loop = project.loopSteps(), step = this._step % loop, t = this._nextT, sd = 60 / project.bpm / 4;
      Scheduler.playStep(engine, project, step, t);
      this._q.push({ t, step, sd });
      this._nextT += sd; this._step = (step + 1) % loop;
      if (this._step === 0 && !this.loop) { this._endAt = this._nextT; return; }   // wrapped past the end: schedule nothing more
    }
  }
}
