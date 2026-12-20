'use strict';
// Canvas piano roll + piano keyboard for ONE channel's notes of the selected pattern.
// Note = {p: pitch, t: start in 16th steps, d: length in steps, v: velocity 1..127}.
// Mouse / touch (pencil tool):
//   press on empty space   adds a note; keep holding and it follows the pointer, snapped to the grid
//                          (the brush tool instead keeps adding notes end to end without overlapping; the eraser sweeps)
//   drag a note            moves it (the whole selection moves together); drag its right edge to resize
//   double click / tap     opens the note settings (pitch, start, length, velocity)
//   right click            deletes (the eraser tool does the same with a left click)
// Selection: click a note, Ctrl/Shift+click adds or removes, Ctrl/Shift+drag on empty space boxes notes in.
// Keys: Ctrl+A select all, Ctrl+C/X/V copy/cut/paste, Delete, Esc (see handleKey).
class PianoRoll {
  // els = {roll, keys, rollWrap, keysWrap, ruler, rulerWrap, spacer}
  // The roll is virtual: `rollWrap` scrolls over an empty `spacer` that has the pattern's full size, and the canvases
  // are only as big as the visible area (drawn with the scroll offset), so long patterns stay cheap.
  // ctl = {getNotes() -> note array or null, getChannel() -> channel or undefined, onChange(),
  //        tool() -> 'free'|'draw'|'paint'|'erase'|'select'|'pan', onNoteDetail(note, clientX, clientY), isPlaying(), onSeek(step), getBars() -> pattern length in bars}
  constructor(els, ctl, engine) {
    this.ctl = ctl; this.engine = engine;
    this.rollCv = els.roll; this.keysCv = els.keys;
    this.rollWrap = els.rollWrap; this.keysWrap = els.keysWrap; this.spacer = els.spacer;
    this.vw = this.vh = 0;   // visible size of the roll in px, kept by the ResizeObserver
    this.bars = this.patBars = this.steps / 16; this.steps = this.bars * 16;   // shown bars (pattern + one empty bar to grow into) / pattern bars
    this.g = els.roll.getContext('2d'); this.kg = els.keys.getContext('2d');
    this.sw = 24;            // step width in px (zoom)
    this.rh = CFG.RH;        // row height in px (zoom)
    this.reach = 0;          // bars scrolled into: the roll keeps growing as you scroll right
    this.snap = 1;           // grid: notes sit on 16th steps
    this.lastLen = 2;        // length of newly added notes: 2 steps at first, then the note last selected / touched / resized
    this.hover = null;       // pitch under the pointer, highlighted on the keyboard
    this.lit = null;         // pitch just placed, lit on the keyboard for a moment
    this.dirty = true;
    this.drag = null; this.lastTap = null;
    this.sel = new Set();    // selected notes (may hold notes of other channels/patterns; they simply don't show)
    this.clip = null;        // clipboard: copied notes, kept across channels and patterns
    this.ptr = 0;            // last pointer position in steps, where Ctrl+V pastes
    this.rulerCv = els.ruler; this.rulerG = els.ruler.getContext('2d'); this.rulerWrap = els.rulerWrap;
    this.rollWrap.onscroll = () => { this.dirty = true; };   // the canvases redraw with the new scroll offset
    new ResizeObserver(() => this._viewport()).observe(this.rollWrap);
    this._bindRuler();
    this._bindKeys();
    this._bindRoll();
    this._viewport(); this._syncSteps();
  }

  get notes() { return this.ctl.getNotes() ?? []; }

  // Zoom both axes (null = keep that axis), keeping the point under (clientX, clientY) where it is on screen.
  zoomAt(sw, rh, clientX, clientY) {
    sw = sw == null ? this.sw : clamp(sw, 4, 48); rh = rh == null ? this.rh : clamp(rh, 6, CFG.RH * 2.5);
    if (sw === this.sw && rh === this.rh) return;
    const wrap = this.rollWrap, r = wrap.getBoundingClientRect(), ox = clientX - r.left, oy = clientY - r.top;
    const ax = (wrap.scrollLeft + ox) / this.sw, ay = (wrap.scrollTop + oy) / this.rh;
    this.sw = sw; this.rh = rh; this.dirty = true; this._syncSteps(true);
    wrap.scrollLeft = ax * sw - ox; wrap.scrollTop = ay * rh - oy;
  }

  // Buttons: zoom around the middle of the view (fx / fy = factors, null keeps the axis); reset() goes back to the default size.
  zoomBy(fx, fy) { const r = this.rollWrap.getBoundingClientRect(); this.zoomAt(fx && this.sw * fx, fy && this.rh * fy, r.left + r.width / 2, r.top + r.height / 2); }
  resetZoom() { const r = this.rollWrap.getBoundingClientRect(); this.zoomAt(24, CFG.RH, r.left + r.width / 2, r.top + r.height / 2); }

  // Redraw when something changed or the playhead moved by a pixel. head = step position or null.
  render(head, cursor = null) {
    const hp = head == null ? null : Math.round(head * this.sw), cp = cursor == null ? null : Math.round(cursor * this.sw);
    if (!this.dirty && hp === this._lastHp && cp === this._lastCp) return;
    const full = this.dirty;
    this._lastHp = hp; this._lastCp = cp; this.dirty = false;
    if (!this.vw) this._viewport();
    this._syncSteps();
    if (!this._placed && this.vh) {                                // first time visible: start around C6, not at the top of the range
      this._placed = true; this.rollWrap.scrollTop = (CFG.HI - 76) * this.rh;
    }
    this._drawRoll(head, cursor); this._drawRuler(head, cursor);
    if (full) this._drawKeys();                                    // the keyboard doesn't change while only the playhead moves
  }

  /* ----- geometry ----- */
  // Canvases match the visible area of the roll.
  _viewport() {
    const w = this.rollWrap.clientWidth, h = this.rollWrap.clientHeight;
    if (w === this.vw && h === this.vh && this.rollCv.width) return;
    this.vw = w; this.vh = h;
    this.rollCv.width = this.rulerCv.width = w; this.rollCv.height = this.keysCv.height = h;
    this.rulerCv.height = CFG.COARSE ? 32 : 26; this.keysCv.width = CFG.KEYW;
    this.dirty = true;
  }

  // The pattern grows with its notes: show it plus one empty bar, so there is always room to place further right.
  _syncSteps(force) {
    const pat = this.ctl.getBars(), bars = Math.min(CFG.MAX_BARS, Math.max(pat + 1, this.reach));   // shortcut: reach isn't reset when another pattern is picked
    if (!force && pat === this.patBars && bars === this.bars) return;
    this.patBars = pat; this.bars = bars; this.steps = bars * 16; this.dirty = true;
    this.spacer.style.width = this.steps * this.sw + 'px';
    this.spacer.style.height = (CFG.HI - CFG.LO + 1) * this.rh + 'px';
  }

  // Pointer position in roll content coordinates (px from the start of the pattern / from the top pitch).
  _pos(e) { const r = this.rollWrap.getBoundingClientRect(); return [e.clientX - r.left + this.rollWrap.scrollLeft, e.clientY - r.top + this.rollWrap.scrollTop]; }
  _onScrollbar(e) { const r = this.rollWrap.getBoundingClientRect(); return e.clientX - r.left >= this.rollWrap.clientWidth || e.clientY - r.top >= this.rollWrap.clientHeight; }
  _pitchAt(y) { return clamp(CFG.HI - Math.floor(y / this.rh), CFG.LO, CFG.HI); }
  _hit(x, y) {
    const { sw } = this;
    return this.notes.findLast(n =>
      x >= n.t * sw && x < (n.t + n.d) * sw &&
      y >= (CFG.HI - n.p) * this.rh && y < (CFG.HI - n.p + 1) * this.rh);
  }

  /* ----- drawing (only what is visible) ----- */
  _drawRoll(head, cursor) {
    const { g, sw } = this, { LO, HI } = CFG, RH = this.rh, W = this.vw, H = this.vh, sx = Math.round(this.rollWrap.scrollLeft), sy = Math.round(this.rollWrap.scrollTop);
    const hue = chHue(this.ctl.getChannel()), pTop = Math.min(HI, HI - Math.floor(sy / RH)), pBot = Math.max(LO, HI - Math.floor((sy + H) / RH));
    g.save(); g.translate(-sx, -sy);
    for (let p = pBot; p <= pTop; p++) {
      g.fillStyle = [1, 3, 6, 8, 10].includes(p % 12) ? '#2a2f35' : '#343a41';
      g.fillRect(sx, (HI - p) * RH, W, RH);
      if (p % 12 === 0) { g.fillStyle = '#1d2227'; g.fillRect(sx, (HI - p + 1) * RH - 1, W, 1); }
    }
    const endX = this.patBars * 16 * sw;                                   // past the pattern's end: dimmed, not played
    if (endX < sx + W) { g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(Math.max(endX, sx), sy, sx + W - Math.max(endX, sx), H); }
    for (let s = Math.floor(sx / sw), last = Math.ceil((sx + W) / sw); s <= last; s++) {
      if (sw < 12 && s % 4) continue;
      g.fillStyle = s % 16 === 0 ? '#0f1316' : s % 4 === 0 ? '#1d2227' : '#272d33';
      g.fillRect(s * sw, sy, 1, H);
    }
    if (this.hover != null) { g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(sx, (HI - this.hover) * RH, W, RH); }
    for (const gh of this.ctl.getGhosts?.() ?? []) {                        // other channels of this pattern: see-through, in their own colour
      g.fillStyle = `hsla(${gh.hue},62%,52%,.32)`;
      for (const n of gh.notes) {
        const x = n.t * sw, y = (HI - n.p) * RH;
        if (x + n.d * sw < sx || x > sx + W || y + RH < sy || y > sy + H) continue;
        g.fillRect(x, y + 1, n.d * sw - 1, RH - 2);
      }
    }
    for (const n of this.notes) {
      const x = n.t * sw, w = n.d * sw, y = (HI - n.p) * RH;
      if (x + w < sx || x > sx + W || y + RH < sy || y > sy + H) continue;   // off screen
      const on = this.sel.has(n);
      g.fillStyle = `hsl(${on ? 48 : hue},${on ? 95 : 62}%,${(on ? 48 : 38) + n.v / 127 * 20}%)`;   // brighter = louder
      g.fillRect(x, y + 1, w - 1, RH - 2);
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x, y + 1, w - 1, 1);                          // top highlight
      if (on) { g.strokeStyle = '#fff'; g.strokeRect(x + .5, y + 1.5, w - 2, RH - 3); }
    }
    const m = this.drag?.mode === 'marquee' ? this.drag : null;
    if (m) {
      g.fillStyle = 'rgba(255,255,255,.12)'; g.strokeStyle = '#fff';
      g.fillRect(m.x0, m.y0, m.x - m.x0, m.y - m.y0); g.strokeRect(m.x0 + .5, m.y0 + .5, m.x - m.x0, m.y - m.y0);
    }
    if (cursor != null) { g.fillStyle = 'rgba(255,154,46,.55)'; g.fillRect(cursor * sw, sy, 1, H); }      // where play will start
    if (head != null) { g.fillStyle = '#ff9a2e'; g.fillRect(head * sw, sy, 2, H); }
    g.restore();
  }

  // Bar ruler above the roll. Press or drag on it to choose where playback starts / jumps to (nearest beat).
  _drawRuler(head, cursor) {
    const g = this.rulerG, W = this.vw, H = this.rulerCv.height, { sw } = this, sx = Math.round(this.rollWrap.scrollLeft);
    g.fillStyle = '#505964'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#1b1f23'; g.fillRect(0, H - 1, W, 1);
    g.save(); g.translate(-sx, 0);
    const end = this.steps, endX = this.patBars * 16 * sw;
    if (endX < sx + W) { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(Math.max(endX, sx), 0, sx + W - Math.max(endX, sx), H - 1); }
    for (let s = Math.floor(sx / sw / 4) * 4, last = Math.ceil((sx + W) / sw); s <= last && s <= end; s += 4) {
      const bar = s % 16 === 0, x = s * sw;
      g.fillStyle = bar ? '#ffffff' : '#9aa4af'; g.fillRect(x, bar ? 0 : H - 10, bar ? 2 : 1, bar ? H : 10);
      if (s >= end) break;
      if (bar) { g.font = 'bold 14px system-ui'; g.fillStyle = '#ffffff'; g.fillText(s / 16 + 1, x + 6, 16); }
      else if (sw >= 10) { g.font = '10px system-ui'; g.fillStyle = '#c4ccd4'; g.fillText(`${s / 16 + 1 | 0}.${s % 16 / 4 + 1}`, x + 3, H - 12); }   // bar.beat
    }
    const mark = cursor ?? head;
    if (mark != null) { g.fillStyle = '#ff9a2e'; g.beginPath(); g.moveTo(mark * sw - 6, 0); g.lineTo(mark * sw + 6, 0); g.lineTo(mark * sw, 10); g.fill(); g.fillRect(mark * sw, 0, 1, H); }
    if (head != null) { g.fillStyle = '#7ed957'; g.fillRect(head * sw, 0, 2, H); }
    g.restore();
  }

  _bindRuler() {
    const cv = this.rulerCv, seek = e => {
      const x = e.clientX - cv.getBoundingClientRect().left + this.rollWrap.scrollLeft;
      this.ctl.onSeek(clamp(Math.round(x / this.sw / 4) * 4, 0, this.patBars * 16 - 1));
    };
    cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); this.seeking = true; seek(e); };
    cv.onpointermove = e => { if (this.seeking) seek(e); };
    cv.onpointerup = cv.onpointercancel = () => { this.seeking = false; };
  }

  // Piano keyboard aligned with the roll rows (FL naming: MIDI 60 = C5). A black key fills its own row; a white key
  // runs from the middle of the black row above it to the middle of the black row below it (or the row edge when
  // there is no black neighbour, as at E-F and B-C), so the lines between white keys sit in the centre of the black keys.
  _drawKeys() {
    const k = this.kg, { LO, HI, KEYW: W } = CFG, RH = this.rh, BW = W * 0.6, isBlack = p => [1, 3, 6, 8, 10].includes(p % 12);
    const row = p => (HI - p) * RH, lit = p => p === this.hover || p === this.lit, sy = Math.round(this.rollWrap.scrollTop), H = this.vh;
    const pTop = Math.min(HI, HI - Math.floor(sy / RH) + 1), pBot = Math.max(LO, HI - Math.floor((sy + H) / RH) - 1);   // one extra key each side: white keys reach into neighbouring rows
    k.font = '10px system-ui';
    k.fillStyle = '#1b1f23'; k.fillRect(0, 0, W, H);
    k.save(); k.translate(0, -sy);
    k.fillStyle = '#e6e9ec'; k.fillRect(0, sy, W, H);
    for (let p = pBot; p <= pTop; p++) {
      if (isBlack(p)) continue;
      const top = p < HI && isBlack(p + 1) ? row(p + 1) + RH / 2 : row(p), bot = p > LO && isBlack(p - 1) ? row(p - 1) + RH / 2 : row(p) + RH;
      if (lit(p)) { k.fillStyle = '#ffb347'; k.fillRect(0, top, W, bot - top); }
      k.fillStyle = '#9aa1ad'; k.fillRect(0, Math.round(bot) - 1, W, 1);              // line between this white key and the next one down
      if (p % 12 === 0) { k.fillStyle = '#333'; k.fillText(noteName(p), W - 22, bot - 3); }
    }
    for (let p = pBot; p <= pTop; p++) {                                               // black keys on top
      if (!isBlack(p)) continue;
      k.fillStyle = lit(p) ? '#c77a14' : '#1c1f22'; k.fillRect(0, row(p) + 1, BW, RH - 2);
    }
    k.restore();
  }

  /* ----- keyboard: click a key to hear it ----- */
  _bindKeys() {
    const cv = this.keysCv;
    cv.onpointerdown = e => {
      this.hover = this._pitchAt(e.clientY - cv.getBoundingClientRect().top + this.rollWrap.scrollTop); this.dirty = true;
      const ch = this.ctl.getChannel();
      if (ch) this.engine.preview(ch, this.hover);
    };
    cv.onpointerleave = () => { this.hover = null; this.dirty = true; };
  }

  // Feedback for an edited note: its key lights up; the sound is skipped while the song is playing.
  _ping(ch, p, v) {
    this.lit = p; this.dirty = true;
    clearTimeout(this._litTimer); this._litTimer = setTimeout(() => { this.lit = null; this.dirty = true; }, 200);
    if (!this.ctl.isPlaying()) this.engine.preview(ch, p, v);
  }

  /* ----- note rules ----- */
  // Would a note (p, t, d) overlap a note of the same pitch that is not in `ignore`?
  _collides(p, t, d, ignore) {
    return this.notes.some(o => !ignore.has(o) && o.p === p && o.t < t + d && o.t + o.d > t);
  }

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

  // Change a note from the settings window. Values are clamped; returns false (and changes nothing) if the
  // result would overlap another note of the same pitch.
  updateNote(n, patch) {
    const c = { ...n, ...patch };
    c.p = clamp(Math.round(c.p), CFG.LO, CFG.HI); c.v = clamp(Math.round(c.v), 1, 127);
    this._syncSteps();
    c.t = clamp(+c.t, 0, this.steps - 0.5); c.d = clamp(+c.d, 0.5, this.steps - c.t);
    if ([c.t, c.d].some(x => !Number.isFinite(x))) return false;
    if (this._collides(c.p, c.t, c.d, new Set([n]))) return false;
    Object.assign(n, { p: c.p, t: c.t, d: c.d, v: c.v });
    this.lastLen = c.d;
    this.dirty = true; this.ctl.onChange();
    return true;
  }

  removeNote(n) { this._remove([n]); this.ctl.onChange(); }

  /* ----- piano roll mouse editing ----- */
  // Paint mode: add a note every time the pointer reaches the end of the previous one.
  _stamp(xStep, p) {
    const dr = this.drag, ch = this.ctl.getChannel();
    while (dr.next < this.steps && xStep >= dr.next) {
      const t = dr.next, d = this._fit(p, t, Math.min(dr.len, this.steps - t));
      dr.next += dr.len;
      if (d > 0) { this.notes.push({ p, t, d, v: 100 }); this._ping(ch, p); }
    }
  }

  _bindRoll() {
    const cv = this.rollWrap;                                // events come from the scroll area, the canvas only paints
    cv.oncontextmenu = e => e.preventDefault();
    this.rollWrap.addEventListener('wheel', e => {          // Ctrl + wheel (also a trackpad pinch) zooms
      if (!e.ctrlKey) return;
      e.preventDefault(); const f = wheelFactor(e);   // Ctrl = both axes, +Shift = horizontal only, +Alt = vertical only
      this.zoomAt(e.altKey ? null : this.sw * f, e.shiftKey ? null : this.rh * f, e.clientX, e.clientY);
    }, { passive: false });
    this._bindTouch(cv);
    cv.addEventListener('scroll', () => {                   // near the right end: show one more bar
      const need = Math.ceil((cv.scrollLeft + cv.clientWidth) / (16 * this.sw)) + 1;
      if (need > this.bars) { this.reach = need; this._syncSteps(true); }
    }, { passive: true });
    cv.onpointerleave = () => { this.hover = null; this.dirty = true; };
    cv.onpointerdown = e => {
      const tool = this.ctl.tool();
      if (!this.ctl.getChannel() || tool === 'pan' || this._isGesture(e) || this._onScrollbar(e)) return;   // scroll tool: let the page scroll
      this._syncSteps();
      const [x, y] = this._pos(e), n = this._hit(x, y), { sw, snap } = this, multi = e.ctrlKey || e.metaKey || e.shiftKey;
      this.ptr = x / sw;                                      // where Paste goes (also set by taps, which don't move)
      if (e.button === 2 || tool === 'erase') {               // right click (or eraser tool) deletes
        this.drag = { mode: 'erase', lx: x, ly: y };             // keep the button/finger down and sweep to erase like a brush
        this._eraseAt(x, y); cv.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      if (n) this.lastLen = n.d;                              // new notes follow the length of the note last touched
      // second press on the same note within 0.4 s: open its settings instead of starting another drag
      const now = performance.now();
      if (n && !multi && this.lastTap?.n === n && now - this.lastTap.t < 400) { this.lastTap = null; this.ctl.onNoteDetail(n, e.clientX, e.clientY); return; }
      this.lastTap = n ? { n, t: now } : null;
      // multi-select by Ctrl/Shift (mouse) or the select tool (touch): tapping a selected note still drags the group
      if (n && (multi || (tool === 'select' && !this.sel.has(n)))) {
        if (multi && this.sel.has(n)) this.sel.delete(n); else this.sel.add(n);
        this.dirty = true; return;
      }
      if (n) this._startMove(n, x, () => this._onEdge(n, x));
      else if (multi || tool === 'select') {                  // box select
        this.drag = { mode: 'marquee', x0: x, y0: y, x, y, base: e.shiftKey ? new Set(this.sel) : new Set() };
        this.sel = new Set(this.drag.base);                  // a plain tap on empty space clears the selection
      } else {
        this.sel.clear();
        const len = this.lastLen, p = this._pitchAt(y);
        if (tool === 'paint') {                              // brush: keeps stamping notes end to end while dragging
          this.drag = { mode: 'paint', len, next: clamp(Math.floor(x / sw / snap) * snap, 0, this.steps - snap) };
          this._stamp(x / sw, p);
        } else {                                              // follow: new note under the pointer that keeps following it
          const t = clamp(Math.floor(x / sw / snap) * snap, 0, this.steps - snap), d = this._fit(p, t, Math.min(len, this.steps - t));
          if (d <= 0) return;                                 // that spot is taken
          const note = { p, t, d, v: 100 };
          this.notes.push(note);
          this._startMove(note, x, () => false);
          this.drag.created = true;
          this._ping(this.ctl.getChannel(), p);
        }
      }
      cv.setPointerCapture(e.pointerId);
      this.dirty = true;
    };
    cv.onpointermove = e => {
      if (this._isGesture(e) || this._onScrollbar(e)) return;
      const [x, y] = this._pos(e), p = this._pitchAt(y);
      this.ptr = x / this.sw;
      if (p !== this.hover) { this.hover = p; this.dirty = true; }
      this._dragTo(x, y);
    };
    cv.onpointerup = e => { if (!this._isGesture(e)) this._endDrag(); };
  }

  // Continue the current drag (paint / box select / resize / move) with the pointer at canvas x, y.
  _dragTo(x, y) {
    const d = this.drag, p = this._pitchAt(y), { sw, snap } = this;
    if (!d) return;
    this._syncSteps();
    if (d.mode === 'erase') {                                // erase along the path, so a fast sweep skips nothing
      const n = Math.ceil(Math.hypot(x - d.lx, y - d.ly) / 4);
      for (let i = 1; i <= n; i++) this._eraseAt(d.lx + (x - d.lx) * i / n, d.ly + (y - d.ly) * i / n);
      d.lx = x; d.ly = y; return;
    }
    if (d.mode === 'paint') this._stamp(x / sw, p);
    else if (d.mode === 'marquee') this._marquee(d, x, y);
    else if (d.mode === 'size') {                            // every selected note grows / shrinks by the same amount, like FL Studio
      const delta = clamp(Math.round((x / sw - d.n.t) / snap) * snap, snap, this.steps - d.n.t) - d.orig.get(d.n).d;
      for (const [g, o] of d.orig) g.d = clamp(o.d + delta, snap, this.steps - g.t);
    }
    else this._moveTo(d, x, p);
    this.dirty = true;
  }

  _endDrag() {
    if (this.drag?.mode === 'size') this.lastLen = this.drag.n.d;   // next added notes use this length
    if (this.drag?.created) this.sel.clear();                       // a freshly placed note isn't left selected
    if (this.drag && this.drag.mode !== 'marquee') this.ctl.onChange();
    this.drag = null; this.dirty = true;
  }

  _eraseAt(x, y) { const n = this._hit(x, y); if (n) { this._remove([n]); } }

  _onEdge(n, x) { return x > (n.t + n.d) * this.sw - Math.min(CFG.EDGE, n.d * this.sw / 3); }   // right end of a note = resize grip

  /* ----- free mode: finger gestures. Mouse pointers never come here (they act like the pencil). -----
     tap empty = add · tap note = select · double tap note = delete · drag empty = scroll
     drag a note = move · long press a note + release = note settings · long press empty + drag = box select
     drag a note's right end = resize · two fingers = zoom */
  _isGesture(e) { return e.pointerType === 'touch' && this.ctl.tool() === 'free'; }

  _bindTouch(cv) {
    const fingers = new Map();                               // pointerId -> {x, y} in client px
    let g = null;                                            // single-finger state
    const wrap = this.rollWrap, HOLD = 450, SLOP = 14;      // fingers jitter: a wobbly tap must not turn into a scroll
    const cancel = () => { clearTimeout(g?.timer); g = null; };
    cv.addEventListener('pointerdown', e => {
      if (!this._isGesture(e) || !this.ctl.getChannel() || this._onScrollbar(e)) return;
      this._syncSteps();
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cv.setPointerCapture(e.pointerId);
      if (fingers.size === 2) {                              // second finger: switch to pinch zoom
        cancel(); this.drag = null;
        const [a, b] = [...fingers.values()];
        this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, sw0: this.sw, rh0: this.rh, axis: pinchAxis(a, b) };
        return;
      }
      if (fingers.size > 2) return;
      const [x, y] = this._pos(e), n = this._hit(x, y);
      g = { id: e.pointerId, cx: e.clientX, cy: e.clientY, lx: e.clientX, ly: e.clientY, x, y, n, mode: 'pending', moved: false };
      g.edge = !!n && this._onEdge(n, x);                    // resize only once the finger drags; a quick tap there is still a tap
      g.timer = setTimeout(() => {                           // long press
        if (!g) return;
        navigator.vibrate?.(15);
        if (n) { this._startMove(n, x, () => false); g.mode = 'drag'; g.held = true; }
        else {
          this.drag = { mode: 'marquee', x0: g.x, y0: g.y, x: g.x, y: g.y, base: new Set() }; this.sel = new Set(); g.mode = 'drag';
        }
        this.dirty = true;
      }, HOLD);
    });
    cv.addEventListener('pointermove', e => {
      if (!this._isGesture(e) || !fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch) {
        if (fingers.size < 2) return;
        const [a, b] = [...fingers.values()];
        const f = Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.d0;
        const ax = this.pinch.axis;
        this.zoomAt(ax.includes('x') ? this.pinch.sw0 * f : null, ax.includes('y') ? this.pinch.rh0 * f : null, (a.x + b.x) / 2, (a.y + b.y) / 2);
        return;
      }
      if (!g || g.id !== e.pointerId) return;
      const [x, y] = this._pos(e);
      if (g.mode === 'pending') {
        if (Math.hypot(e.clientX - g.cx, e.clientY - g.cy) < SLOP) return;
        clearTimeout(g.timer);
        if (g.edge) { this._startMove(g.n, g.x, () => true); g.mode = 'drag'; }   // dragging a note's right end: resize
        else if (g.n) { this._startMove(g.n, g.x, () => false); g.mode = 'drag'; }   // dragging a note moves it right away
        else g.mode = 'scroll';                                // dragging empty space scrolls the roll
      }
      if (g.mode === 'scroll') { wrap.scrollLeft -= e.clientX - g.lx; wrap.scrollTop -= e.clientY - g.ly; g.lx = e.clientX; g.ly = e.clientY; return; }
      if (Math.hypot(e.clientX - g.cx, e.clientY - g.cy) >= SLOP) g.moved = true;
      this._dragTo(x, y);
    });
    const end = (e, cancelled) => {
      if (!this._isGesture(e) || !fingers.delete(e.pointerId)) return;
      if (this.pinch) { if (!fingers.size) this.pinch = null; return; }
      if (!g || g.id !== e.pointerId) return;
      clearTimeout(g.timer);
      const { n, mode, held, moved, x, y } = g; g = null;
      if (cancelled) { this._endDrag(); return; }
      if (mode === 'drag') {
        if (held && !moved) { this.drag = null; this.sel = new Set([n]); this.dirty = true; this.ctl.onNoteDetail(n, e.clientX, e.clientY); }   // long press, no move: settings
        else this._endDrag();
      } else if (mode === 'pending') this._tap(n, x, y, e.clientX, e.clientY);
    };
    cv.addEventListener('pointerup', e => end(e, false));
    cv.addEventListener('pointercancel', e => end(e, true));
  }

  _tap(n, x, y, cx, cy) {
    this._syncSteps();
    const now = performance.now(), ch = this.ctl.getChannel(), L = this.lastTap;
    this.ptr = x / this.sw;
    // double tap = a second tap soon after and near the first, even if it lands just beside a narrow note
    if (L && now - L.t < 500 && Math.hypot(cx - L.cx, cy - L.cy) < 30 && this.notes.includes(L.n)) {
      this.lastTap = null; this._remove([L.n]); this.ctl.onChange(); return;
    }
    if (n) { this.lastLen = n.d; this.lastTap = { n, t: now, cx, cy }; this.sel = new Set([n]); this.dirty = true; return; }
    this.sel.clear();
    const { snap } = this, p = this._pitchAt(y), t = clamp(Math.floor(x / this.sw / snap) * snap, 0, this.steps - snap);
    const d = this._fit(p, t, Math.min(this.lastLen, this.steps - t));
    if (d <= 0) return;
    const note = { p, t, d, v: 100 };
    this.notes.push(note); this.lastTap = { n: note, t: now, cx, cy };
    this._ping(ch, p); this.dirty = true; this.ctl.onChange();
  }

  // Start moving the selection (or resizing, when isResize(group) says the press was on the right edge).
  _startMove(n, x, isResize) {
    this.lastLen = n.d;
    if (!this.sel.has(n)) this.sel = new Set([n]);          // pressing an unselected note selects just it
    const group = this._selected();
    this.drag = { n, mode: isResize(group) ? 'size' : 'move', dx: x / this.sw - n.t,
      orig: new Map(group.map(g => [g, { t: g.t, p: g.p, d: g.d }])), n0: { t: n.t, p: n.p },
      minT: Math.min(...group.map(g => g.t)), maxEnd: Math.max(...group.map(g => g.t + g.d)),
      minP: Math.min(...group.map(g => g.p)), maxP: Math.max(...group.map(g => g.p)) };
  }

  // Move the whole selection by the same offset, on the grid, never onto another note of the same pitch.
  _moveTo(d, x, p) {
    const dt = clamp(Math.round((x / this.sw - d.dx) / this.snap) * this.snap - d.n0.t, -d.minT, this.steps - d.maxEnd);
    const dp = clamp(p - d.n0.p, CFG.LO - d.minP, CFG.HI - d.maxP), group = new Set(d.orig.keys());
    for (const [g, o] of d.orig) if (this._collides(o.p + dp, o.t + dt, g.d, group)) return;   // blocked: stay where it was
    const pitchChanged = d.n.p !== d.n0.p + dp;
    for (const [g, o] of d.orig) { g.t = o.t + dt; g.p = o.p + dp; }
    if (pitchChanged) this._ping(this.ctl.getChannel(), d.n.p, d.n.v);
  }

  _marquee(d, x, y) {
    d.x = x; d.y = y;
    const [l, r] = [Math.min(d.x0, x), Math.max(d.x0, x)], [t, b] = [Math.min(d.y0, y), Math.max(d.y0, y)], { sw } = this;
    this.sel = new Set(d.base);
    for (const n of this.notes) {
      const ny = (CFG.HI - n.p) * this.rh;
      if (n.t * sw < r && (n.t + n.d) * sw > l && ny < b && ny + this.rh > t) this.sel.add(n);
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
    this._syncSteps();
    const base = Math.min(...this.clip.map(n => n.t)), span = Math.max(...this.clip.map(n => n.t + n.d)) - base;
    const at = clamp(Math.round(this.ptr / this.snap) * this.snap, 0, Math.max(0, this.steps - span));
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
}
