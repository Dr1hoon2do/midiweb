'use strict';
// Canvas piano roll plus velocity lane. Edits project.notes in place.
// Note = {p: pitch, t: start in 16th steps, d: length in steps, v: velocity 1..127}.
class PianoRoll {
  // els = {roll, vel, keys, rollWrap, velWrap, keysWrap}
  constructor(els, notes, engine) {
    this.notes = notes; this.engine = engine;
    this.rollCv = els.roll; this.velCv = els.vel; this.keysCv = els.keys;
    this.rollWrap = els.rollWrap; this.velWrap = els.velWrap; this.keysWrap = els.keysWrap;
    this.g = els.roll.getContext('2d'); this.vg = els.vel.getContext('2d'); this.kg = els.keys.getContext('2d');
    this.hover = null;       // pitch under the pointer, highlighted on the keyboard
    this.sw = 24;            // step width in px (zoom)
    this.snap = 1;           // snap size in steps
    this.dirty = true;
    this.drag = null; this.vdrag = null;
    this.rollWrap.onscroll = () => {
      this.velWrap.scrollLeft = this.rollWrap.scrollLeft;
      this.keysWrap.scrollTop = this.rollWrap.scrollTop;     // keyboard follows vertical scroll only
    };
    this._bindKeys();
    this._bindRoll();
    this._bindVel();
    this._resize();
  }

  setZoom(sw) { this.sw = sw; this._resize(); }
  setSnap(s) { this.snap = s; }

  // Redraw when something changed or the playhead is moving. head = step position or null.
  render(head) {
    if (!this.dirty && head === this._lastHead) return;
    this._lastHead = head; this.dirty = false;
    // the roll's horizontal scrollbar shortens its viewport; match it or the keyboard drifts at the bottom
    const h = this.rollWrap.clientHeight + 'px';
    if (this.keysWrap.style.height !== h) { this.keysWrap.style.height = h; this.keysWrap.scrollTop = this.rollWrap.scrollTop; }
    this._drawRoll(head); this._drawVel(); this._drawKeys();
  }

  /* ----- geometry ----- */
  _resize() {
    this.rollCv.width = this.velCv.width = CFG.LEN * this.sw;
    this.rollCv.height = this.keysCv.height = (CFG.HI - CFG.LO + 1) * CFG.RH;
    this.keysCv.width = CFG.KEYW;
    this.velCv.height = 84;
    this.dirty = true;
  }
  _pos(e, el) { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  _pitchAt(y) { return clamp(CFG.HI - Math.floor(y / CFG.RH), CFG.LO, CFG.HI); }
  _hit(x, y) {
    const { sw } = this;
    return this.notes.findLast(n =>
      x >= n.t * sw && x < (n.t + n.d) * sw &&
      y >= (CFG.HI - n.p) * CFG.RH && y < (CFG.HI - n.p + 1) * CFG.RH);
  }

  /* ----- drawing ----- */
  _gridLines(c, h) {
    for (let s = 0; s <= CFG.LEN; s++) {
      if (this.sw < 12 && s % 4) continue;
      c.strokeStyle = s % 16 === 0 ? '#667' : s % 4 === 0 ? '#3a4150' : '#2a2f3a';
      c.beginPath(); c.moveTo(s * this.sw + .5, 0); c.lineTo(s * this.sw + .5, h); c.stroke();
    }
  }

  _drawRoll(head) {
    const { g, sw } = this, { LO, HI, RH } = CFG, W = this.rollCv.width, H = this.rollCv.height;
    for (let p = LO; p <= HI; p++) {
      g.fillStyle = [1, 3, 6, 8, 10].includes(p % 12) ? '#1b1e25' : '#242830';
      g.fillRect(0, (HI - p) * RH, W, RH);
      if (p % 12 === 0) { g.fillStyle = '#4a5265'; g.fillRect(0, (HI - p + 1) * RH - 1, W, 1); }
    }
    this._gridLines(g, H);
    for (const n of this.notes) {
      g.fillStyle = `hsl(190,70%,${30 + n.v / 127 * 30}%)`;
      g.fillRect(n.t * sw, (HI - n.p) * RH + 1, n.d * sw - 1, RH - 2);
    }
    if (this.hover != null) { g.fillStyle = 'rgba(102,204,255,.12)'; g.fillRect(0, (HI - this.hover) * RH, W, RH); }
    if (head != null) { g.fillStyle = '#6cf'; g.fillRect(head * sw, 0, 2, H); }
  }

  // Piano keys, one row per pitch, aligned with the roll rows. FL naming: MIDI 60 = C5.
  _drawKeys() {
    const k = this.kg, { LO, HI, RH, KEYW: W } = CFG;
    k.font = '10px system-ui';
    for (let p = LO; p <= HI; p++) {
      const y = (HI - p) * RH, black = [1, 3, 6, 8, 10].includes(p % 12), on = p === this.hover;
      k.fillStyle = on ? '#6cf' : '#e9ecf1'; k.fillRect(0, y, W, RH);          // every row starts as a white key
      if (black) { k.fillStyle = on ? '#2b8fc9' : '#20232a'; k.fillRect(0, y + 1, W * 0.62, RH - 2); }
      else { k.fillStyle = '#9aa1ad'; k.fillRect(0, y + RH - 1, W, 1); }
      if (p % 12 === 0) { k.fillStyle = '#333'; k.fillText('C' + p / 12, W - 22, y + RH - 3); }
    }
  }

  _drawVel() {
    const { vg, sw } = this, W = this.velCv.width, H = this.velCv.height;
    vg.clearRect(0, 0, W, H);
    this._gridLines(vg, H);
    vg.fillStyle = '#e0a030';
    for (const n of this.notes) {
      const h = n.v / 127 * (H - 4);
      vg.fillRect(n.t * sw, H - h, 5, h);
    }
  }

  /* ----- keyboard: click a key to hear it ----- */
  _bindKeys() {
    const cv = this.keysCv;
    cv.onpointerdown = e => { this.hover = this._pitchAt(this._pos(e, cv)[1]); this.engine.preview(this.hover); this.dirty = true; };
    cv.onpointerleave = () => { this.hover = null; this.dirty = true; };
  }

  /* ----- piano roll mouse editing ----- */
  _bindRoll() {
    const cv = this.rollCv;
    cv.oncontextmenu = e => e.preventDefault();
    cv.onpointerleave = () => { this.hover = null; this.dirty = true; };
    cv.onpointerdown = e => {
      const [x, y] = this._pos(e, cv), n = this._hit(x, y), { sw, snap } = this;
      if (e.button === 2) {                        // right click deletes
        if (n) { this.notes.splice(this.notes.indexOf(n), 1); this.dirty = true; }
        return;
      }
      if (n) this.drag = { n, mode: x > (n.t + n.d) * sw - 6 ? 'size' : 'move', dx: x / sw - n.t };
      else {                                       // empty space: new note, drag to set length
        const m = { p: this._pitchAt(y), t: clamp(Math.floor(x / sw / snap) * snap, 0, CFG.LEN - snap), d: snap, v: 100 };
        this.notes.push(m);
        this.drag = { n: m, mode: 'size' };
        this.engine.preview(m.p);
      }
      cv.setPointerCapture(e.pointerId);
      this.dirty = true;
    };
    cv.onpointermove = e => {
      const [x, y] = this._pos(e, cv), hp = this._pitchAt(y);
      if (hp !== this.hover) { this.hover = hp; this.dirty = true; }
      if (!this.drag) return;
      const { n, mode, dx } = this.drag, { sw, snap } = this;
      if (mode === 'size') n.d = clamp(Math.round((x / sw - n.t) / snap) * snap, snap, CFG.LEN - n.t);
      else {
        n.t = clamp(Math.round((x / sw - dx) / snap) * snap, 0, CFG.LEN - n.d);
        const p = this._pitchAt(y);
        if (p !== n.p) { n.p = p; this.engine.preview(p, n.v); }
      }
      this.dirty = true;
    };
    cv.onpointerup = () => { this.drag = null; };
  }

  /* ----- velocity lane ----- */
  // Grabs the note whose start is nearest the pointer (shortcut: notes stacked at one start can't be told apart).
  _bindVel() {
    const cv = this.velCv;
    const set = e => {
      const [, y] = this._pos(e, cv);
      this.vdrag.v = clamp(Math.round((1 - y / cv.height) * 127), 1, 127);
      this.dirty = true;
    };
    cv.onpointerdown = e => {
      const [x] = this._pos(e, cv);
      this.vdrag = this.notes
        .filter(n => Math.abs(n.t * this.sw + 2 - x) < 12)
        .sort((a, b) => Math.abs(a.t * this.sw - x) - Math.abs(b.t * this.sw - x))[0] ?? null;
      if (!this.vdrag) return;
      cv.setPointerCapture(e.pointerId); set(e);
    };
    cv.onpointermove = e => { if (this.vdrag) set(e); };
    cv.onpointerup = () => { this.vdrag = null; };
  }
}
