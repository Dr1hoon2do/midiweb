'use strict';
// Canvas piano roll, piano keyboard and velocity lane for ONE channel's notes of the selected pattern.
// Note = {p: pitch, t: start in 16th steps, d: length in steps, v: velocity 1..127}.
// Mouse: left click adds a note, left drag on empty space paints notes end to end (never overlapping),
// drag a note to move it, drag its right edge to resize, right click deletes.
// Selection: click a note, Ctrl/Shift+click adds or removes, Ctrl/Shift+drag on empty space boxes notes in.
// Selected notes move together. Keys: Ctrl+A select all, Ctrl+C/X/V copy/cut/paste, Delete, Esc (see handleKey).
class PianoRoll {
  // els = {roll, vel, keys, rollWrap, velWrap, keysWrap}
  // ctl = {getNotes() -> note array or null, getChannel() -> channel or undefined, onChange(), tool() -> 'draw'|'erase'|'select'|'pan'}
  constructor(els, ctl, engine) {
    this.ctl = ctl; this.engine = engine;
    this.rollCv = els.roll; this.velCv = els.vel; this.keysCv = els.keys;
    this.rollWrap = els.rollWrap; this.velWrap = els.velWrap; this.keysWrap = els.keysWrap;
    this.g = els.roll.getContext('2d'); this.vg = els.vel.getContext('2d'); this.kg = els.keys.getContext('2d');
    this.sw = 24;            // step width in px (zoom)
    this.snap = 1;           // snap size in steps
    this.lastLen = null;     // length of newly painted notes: last resized note, else the snap size
    this.hover = null;       // pitch under the pointer, highlighted on the keyboard
    this.dirty = true;
    this.drag = null; this.vdrag = null;
    this.sel = new Set();    // selected notes (may hold notes of other channels/patterns; they simply don't show)
    this.clip = null;        // clipboard: copied notes, kept across channels and patterns
    this.ptr = 0;            // last pointer position in steps, where Ctrl+V pastes
    this.rollWrap.onscroll = () => {
      this.velWrap.scrollLeft = this.rollWrap.scrollLeft;
      this.keysWrap.scrollTop = this.rollWrap.scrollTop;     // keyboard follows vertical scroll only
    };
    this._bindKeys();
    this._bindRoll();
    this._bindVel();
    this._resize();
  }

  get notes() { return this.ctl.getNotes() ?? []; }

  setZoom(sw) { this.sw = sw; this._resize(); }
  setSnap(s) { this.snap = s; this.lastLen = null; }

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
    this.velCv.height = CFG.VELH;
    this.velWrap.style.height = CFG.VELH + 'px';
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
    if (this.hover != null) { g.fillStyle = 'rgba(102,204,255,.12)'; g.fillRect(0, (HI - this.hover) * RH, W, RH); }
    for (const n of this.notes) {
      const on = this.sel.has(n);
      g.fillStyle = on ? `hsl(45,95%,${45 + n.v / 127 * 20}%)` : `hsl(190,70%,${30 + n.v / 127 * 30}%)`;
      g.fillRect(n.t * sw, (HI - n.p) * RH + 1, n.d * sw - 1, RH - 2);
      if (on) { g.strokeStyle = '#fff'; g.strokeRect(n.t * sw + .5, (HI - n.p) * RH + 1.5, n.d * sw - 2, RH - 3); }
    }
    const m = this.drag?.mode === 'marquee' ? this.drag : null;
    if (m) {
      g.fillStyle = 'rgba(255,255,255,.12)'; g.strokeStyle = '#fff';
      g.fillRect(m.x0, m.y0, m.x - m.x0, m.y - m.y0); g.strokeRect(m.x0 + .5, m.y0 + .5, m.x - m.x0, m.y - m.y0);
    }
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
    cv.onpointerdown = e => {
      this.hover = this._pitchAt(this._pos(e, cv)[1]); this.dirty = true;
      const ch = this.ctl.getChannel();
      if (ch) this.engine.preview(ch, this.hover);
    };
    cv.onpointerleave = () => { this.hover = null; this.dirty = true; };
  }

  /* ----- piano roll mouse editing ----- */
  // Longest length <= len that fits at (p, t) without overlapping a note of the same pitch; 0 if blocked.
  _fit(p, t, len) {
    let d = len;
    for (const n of this.notes) {
      if (n.p !== p || n.t + n.d <= t || n.t >= t + len) continue;
      if (n.t <= t) return 0;
      d = Math.min(d, n.t - t);
    }
    return d;
  }

  // Paint mode: add a note every time the pointer reaches the end of the previous one.
  _stamp(xStep, p) {
    const dr = this.drag, ch = this.ctl.getChannel();
    while (dr.next < CFG.LEN && xStep >= dr.next) {
      const t = dr.next, d = this._fit(p, t, Math.min(dr.len, CFG.LEN - t));
      dr.next += dr.len;
      if (d > 0) { this.notes.push({ p, t, d, v: 100 }); this.engine.preview(ch, p); }
    }
  }

  _bindRoll() {
    const cv = this.rollCv;
    cv.oncontextmenu = e => e.preventDefault();
    cv.onpointerleave = () => { this.hover = null; this.dirty = true; };
    cv.onpointerdown = e => {
      const tool = this.ctl.tool();
      if (!this.ctl.getChannel() || tool === 'pan') return;   // scroll tool: let the page scroll
      const [x, y] = this._pos(e, cv), n = this._hit(x, y), { sw, snap } = this, multi = e.ctrlKey || e.metaKey || e.shiftKey;
      this.ptr = x / sw;                                      // where Paste goes (also set by taps, which don't move)
      if (e.button === 2 || tool === 'erase') {               // right click (or eraser tool) deletes
        if (n) { this._remove([n]); this.ctl.onChange(); }
        return;
      }
      if (e.button !== 0) return;
      // multi-select by Ctrl/Shift (mouse) or the select tool (touch): tapping a selected note still drags the group
      if (n && (multi || (tool === 'select' && !this.sel.has(n)))) {
        if (multi && this.sel.has(n)) this.sel.delete(n); else this.sel.add(n);
        this.dirty = true; return;
      }
      if (n) {
        if (!this.sel.has(n)) this.sel = new Set([n]);        // clicking an unselected note selects just it
        const group = this._selected();
        this.drag = { n, mode: x > (n.t + n.d) * sw - CFG.EDGE && group.length === 1 ? 'size' : 'move', dx: x / sw - n.t,
          orig: new Map(group.map(g => [g, { t: g.t, p: g.p }])), n0: { t: n.t, p: n.p },
          minT: Math.min(...group.map(g => g.t)), maxEnd: Math.max(...group.map(g => g.t + g.d)),
          minP: Math.min(...group.map(g => g.p)), maxP: Math.max(...group.map(g => g.p)) };
      } else if (multi || tool === 'select') {               // box select
        this.drag = { mode: 'marquee', x0: x, y0: y, x, y, base: e.shiftKey ? new Set(this.sel) : new Set() };
        this.sel = new Set(this.drag.base);                  // a plain tap on empty space clears the selection
      } else {
        this.sel.clear();
        this.drag = { mode: 'paint', len: this.lastLen ?? snap, next: clamp(Math.floor(x / sw / snap) * snap, 0, CFG.LEN - snap) };
        this._stamp(x / sw, this._pitchAt(y));
      }
      cv.setPointerCapture(e.pointerId);
      this.dirty = true;
    };
    cv.onpointermove = e => {
      const [x, y] = this._pos(e, cv), p = this._pitchAt(y), { sw, snap } = this;
      this.ptr = x / sw;
      if (p !== this.hover) { this.hover = p; this.dirty = true; }
      const d = this.drag;
      if (!d) return;
      if (d.mode === 'paint') this._stamp(x / sw, p);
      else if (d.mode === 'marquee') this._marquee(d, x, y);
      else if (d.mode === 'size') d.n.d = clamp(Math.round((x / sw - d.n.t) / snap) * snap, snap, CFG.LEN - d.n.t);
      else {                                                 // move the whole selection by the same offset
        const dt = clamp(Math.round((x / sw - d.dx) / snap) * snap - d.n0.t, -d.minT, CFG.LEN - d.maxEnd);
        const dp = clamp(p - d.n0.p, CFG.LO - d.minP, CFG.HI - d.maxP);
        const moved = d.n.p !== d.n0.p + dp;
        for (const [g, o] of d.orig) { g.t = o.t + dt; g.p = o.p + dp; }
        if (moved) this.engine.preview(this.ctl.getChannel(), d.n.p, d.n.v);
      }
      this.dirty = true;
    };
    cv.onpointerup = () => {
      if (this.drag?.mode === 'size') this.lastLen = this.drag.n.d;   // next painted notes use this length
      if (this.drag && this.drag.mode !== 'marquee') this.ctl.onChange();
      this.drag = null; this.dirty = true;
    };
  }

  _marquee(d, x, y) {
    d.x = x; d.y = y;
    const [l, r] = [Math.min(d.x0, x), Math.max(d.x0, x)], [t, b] = [Math.min(d.y0, y), Math.max(d.y0, y)], { sw } = this;
    this.sel = new Set(d.base);
    for (const n of this.notes) {
      const ny = (CFG.HI - n.p) * CFG.RH;
      if (n.t * sw < r && (n.t + n.d) * sw > l && ny < b && ny + CFG.RH > t) this.sel.add(n);
    }
  }

  /* ----- selection and clipboard ----- */
  _selected() { return this.notes.filter(n => this.sel.has(n)); }

  _remove(list) {
    const notes = this.notes, gone = new Set(list);
    notes.splice(0, notes.length, ...notes.filter(n => !gone.has(n)));
    list.forEach(n => this.sel.delete(n));
    this.dirty = true;
  }

  selectAll() { this.sel = new Set(this.notes); this.dirty = true; }
  clearSelection() { this.sel.clear(); this.dirty = true; }

  copy() {
    const list = this._selected();
    if (list.length) this.clip = list.map(n => ({ ...n }));
    return list.length > 0;
  }

  cut() {
    if (!this.copy()) return false;
    this._remove(this._selected()); this.ctl.onChange();
    return true;
  }

  deleteSelected() {
    const list = this._selected();
    if (!list.length) return false;
    this._remove(list); this.ctl.onChange();
    return true;
  }

  // Pastes at the last pointer position (snapped), keeping pitches. Notes that would overlap an existing
  // note of the same pitch are skipped. The pasted notes become the selection.
  paste() {
    if (!this.clip || !this.ctl.getChannel()) return false;
    const base = Math.min(...this.clip.map(n => n.t)), span = Math.max(...this.clip.map(n => n.t + n.d)) - base;
    const at = clamp(Math.round(this.ptr / this.snap) * this.snap, 0, Math.max(0, CFG.LEN - span));
    const added = [];
    for (const c of this.clip) {
      const note = { ...c, t: at + c.t - base };
      if (this._fit(note.p, note.t, note.d) === note.d) { this.notes.push(note); added.push(note); }
    }
    if (added.length) this.sel = new Set(added);            // everything skipped (pasted onto itself): keep the selection
    this.dirty = true; this.ctl.onChange();
    return true;
  }

  // Keyboard shortcuts. Returns true when the key was used (caller then cancels the browser default).
  handleKey(e) {
    if (!this.ctl.getChannel()) return false;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'a') { this.selectAll(); return true; }
    if (mod && k === 'c') return this.copy();
    if (mod && k === 'x') return this.cut();
    if (mod && k === 'v') return this.paste();
    if (k === 'delete' || k === 'backspace') return this.deleteSelected();
    if (k === 'escape') { this.clearSelection(); return true; }
    return false;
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
