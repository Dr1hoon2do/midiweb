'use strict';
// Transport: lookahead scheduler that plays a project through an AudioEngine.
// Timing is based on AudioContext time, not setTimeout, so UI work can't make beats drift.
class Scheduler {
  // project = {notes, grid}; getBpm() is read every step so tempo changes apply live
  constructor(engine, project, getBpm) {
    this.engine = engine; this.project = project; this.getBpm = getBpm;
    this.playing = false;
    this._step = 0; this._nextT = 0; this._timer = 0; this._q = [];
  }

  start() {
    this.engine.resume();
    this.playing = true;
    this._step = 0; this._nextT = this.engine.now + 0.05; this._q = [];
    this._timer = setInterval(() => this._tick(), 25);
  }

  stop() {
    this.playing = false;
    clearInterval(this._timer);
    this._q = [];
  }

  toggle() { this.playing ? this.stop() : this.start(); return this.playing; }

  // Playhead for the UI: {step, frac} of what is audible right now, or null when stopped.
  position() {
    if (!this.playing) return null;
    const now = this.engine.now, q = this._q;
    while (q.length > 1 && q[1].t <= now) q.shift();
    if (!q[0] || q[0].t > now) return null;
    return { step: q[0].step, frac: Math.min(1, (now - q[0].t) / q[0].sd) };
  }

  _tick() {
    const { engine, project } = this;
    while (this._nextT < engine.now + 0.1) {
      const step = this._step, t = this._nextT, sd = 60 / this.getBpm() / 4;
      project.grid.forEach((row, k) => row[step % 16] && engine.drum(k, t));
      for (const n of project.notes) if (n.t >= step && n.t < step + 1) {
        const w = t + (n.t - step) * sd;
        engine.voice(n.p, n.v / 127, w)(w + n.d * sd);
      }
      this._q.push({ t, step, sd });
      this._nextT += sd; this._step = (step + 1) % CFG.LEN;
    }
  }
}
