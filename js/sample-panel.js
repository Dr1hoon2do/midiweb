'use strict';
// Settings of the selected sample or drum channel (both are audio clips): which part plays, an optional loop and an ADSR envelope.
// A very short loop turns the sample into a pitched tone (the loop length sets the pitch), like FL Studio's sampler.
class SamplePanel {
  static PEAKS = 640;                               // columns in the waveform picture
  static GRAB = 18;                                 // css px around a marker that still grabs it

  constructor(project, engine) {
    this.project = project; this.engine = engine; this.cv = $('sampgraph'); this.drag = null;
    this.knobs = { start: $('sstart'), end: $('send'), loopStart: $('slstart'), loopLen: $('sllen'), semi: $('spitch'), cents: $('scents') };
    this.envKnobs = { A: $('sea'), D: $('sed'), S: $('ses'), R: $('ser') };
    for (const k in this.knobs) this.knobs[k].oninput = e => this._set(k, +e.target.value);
    for (const k in this.envKnobs) this.envKnobs[k].oninput = e => { const s = this._sample(); if (s) { s.env[k] = +e.target.value; this.draw(); } };
    $('senv').onclick = () => { const s = this._sample(); if (s) { s.env.on = !s.env.on; this.load(); } };
    $('skeep').onclick = () => { const s = this._sample(); if (s) { s.keep = !s.keep; this.load(); } };
    this.mix = { gain: $('cgain'), pan: $('cpan') };   // gain / pan exist on every channel type, so they live here with the other per-channel knobs
    for (const k in this.mix) this.mix[k].oninput = e => { const ch = this.project.channel(this.project.selChannel); if (ch) ch[k] = +e.target.value; };
    $('ssnap').onclick = () => { const s = this._sample(); if (s) { s.snap = !s.snap; this.load(); } };
    $('sloop').onclick = () => { const s = this._sample(); if (s) { s.loop = !s.loop; this.load(); } };
    this.cv.onpointerdown = e => {
      const s = this._sample(); if (!s) return;
      const x = this._frac(e), r = this.cv.getBoundingClientRect(), tol = SamplePanel.GRAB / r.width;
      const marks = [['start', s.start], ['end', s.end]]; if (s.loop) marks.push(['loopStart', s.loopStart]);
      const [key, at] = marks.reduce((a, b) => Math.abs(b[1] - x) < Math.abs(a[1] - x) ? b : a);
      if (Math.abs(at - x) > tol) return;
      this.drag = key; this.cv.setPointerCapture(e.pointerId); this._set(key, x);
    };
    this.cv.onpointermove = e => { if (this.drag) this._set(this.drag, this._frac(e)); };
    this.cv.onpointerup = this.cv.onpointercancel = () => { this.drag = null; };
  }

  _channel() { const ch = this.project.channel(this.project.selChannel); return ch && ch.type !== 'synth' ? ch : null; }
  _sample() { const ch = this._channel(); return ch ? (ch.sample ??= newSample()) : null; }
  _frac(e) { const r = this.cv.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1); }

  _set(key, v) {
    const s = this._sample(); if (!s) return;
    const gap = 0.001;
    if (key === 'start') v = Math.min(v, s.end - gap); else if (key === 'end') v = Math.max(v, s.start + gap);
    s[key] = v;
    if (this.knobs[key] && +this.knobs[key].value !== v) this.knobs[key].value = v;
    this.draw();
  }

  // Call when the selection changes, a project loads or a sample finishes decoding.
  load() {
    const ch = this._channel(), s = this._sample(), cur = this.project.channel(this.project.selChannel);
    if (cur) for (const k in this.mix) this.mix[k].value = cur[k] ?? (k === 'gain' ? 1 : 0);
    $('synth').hidden = !!ch; $('sample').hidden = !ch;
    if (!s) return;
    for (const k in this.knobs) this.knobs[k].value = s[k];
    $('skeep').classList.toggle('on', !!s.keep); $('skeep').setAttribute('aria-pressed', !!s.keep);
    $('ssnap').classList.toggle('on', !!s.snap); $('ssnap').setAttribute('aria-pressed', !!s.snap); $('ssnap').disabled = !s.loop;
    $('sloop').classList.toggle('on', s.loop); $('sloop').setAttribute('aria-pressed', s.loop);
    for (const k of ['slstart', 'sllen']) $(k).disabled = !s.loop;
    for (const k in this.envKnobs) { this.envKnobs[k].value = s.env[k]; this.envKnobs[k].disabled = !s.env.on; }
    $('senv').classList.toggle('on', s.env.on); $('senv').setAttribute('aria-pressed', s.env.on);
    this.draw();
  }

  _peaks(buf) {
    this._cache ??= new WeakMap();
    let p = this._cache.get(buf);
    if (!p) {
      const d = buf.getChannelData(0), n = SamplePanel.PEAKS, size = Math.max(1, Math.floor(d.length / n)); p = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { let lo = 0, hi = 0; for (let j = i * size, e = Math.min(d.length, j + size); j < e; j++) { if (d[j] < lo) lo = d[j]; if (d[j] > hi) hi = d[j]; } p[i * 2] = lo; p[i * 2 + 1] = hi; }
      this._cache.set(buf, p);
    }
    return p;
  }

  draw() {
    const ch = this._channel(), s = this._sample(), cv = this.cv, g = cv.getContext('2d'), W = cv.width, H = cv.height;
    g.fillStyle = '#1b1f23'; g.fillRect(0, 0, W, H); g.fillStyle = '#14181b'; g.fillRect(0, H / 2, W, 1);
    SynthPanel.drawEnv($('sampenv'), s?.env, !!s?.env.on);
    if (!ch) return;
    const buf = this.engine.bufferOf(ch);
    if (!buf) { g.fillStyle = '#9aa4af'; g.font = '24px system-ui'; g.fillText('샘플 불러오는 중…', 16, H / 2 + 8); return; }
    const p = this._peaks(buf), n = SamplePanel.PEAKS, sx = s.start * W, ex = s.end * W;
    g.fillStyle = '#7c8794';
    for (let i = 0; i < n; i++) { const x = i / n * W, y0 = H / 2 - p[i * 2 + 1] * (H / 2 - 4), y1 = H / 2 - p[i * 2] * (H / 2 - 4); g.fillRect(x, y0, Math.max(1, W / n), Math.max(1, y1 - y0)); }
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, sx, H); g.fillRect(ex, 0, W - ex, H);        // the unused parts
    if (s.loop) {                                                                                   // loop region (a thin line when tiny)
      const lx = s.loopStart * W, lw = Math.max(3, s.loopLen / buf.duration * W);
      g.fillStyle = 'rgba(80,170,255,.35)'; g.fillRect(lx, 0, lw, H); g.fillStyle = '#5ab0ff'; g.fillRect(lx, 0, 3, H);
    }
    for (const x of [sx, ex]) { g.fillStyle = '#ff9a2e'; g.fillRect(x - 1.5, 0, 3, H); g.beginPath(); g.arc(x, 10, 8, 0, 7); g.fill(); }
  }
}
