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
  // els = {roll, keys, rollWrap, keysWrap, ruler, rulerWrap}
  // ctl = {getNotes() -> note array or null, getChannel() -> channel or undefined, onChange(),
  //        tool() -> 'free'|'draw'|'paint'|'erase'|'select'|'pan', onNoteDetail(note, clientX, clientY), isPlaying(), onSeek(step)}
  constructor(els, ctl, engine) {
    this.ctl = ctl; this.engine = engine;
    this.rollCv = els.roll; this.keysCv = els.keys;
    this.rollWrap = els.rollWrap; this.keysWrap = els.keysWrap;
    this.g = els.roll.getContext('2d'); this.kg = els.keys.getContext('2d');
    this.sw = 24;            // step width in px (zoom)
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
    this.rollWrap.onscroll = () => { this.keysWrap.scrollTop = this.rollWrap.scrollTop; this.rulerWrap.scrollLeft = this.rollWrap.scrollLeft; };   // keyboard follows vertical scroll, ruler horizontal
    this._bindRuler();
    this._bindKeys();
    this._bindRoll();
    this._resize();
  }

  get notes() { return this.ctl.getNotes() ?? []; }

  setZoom(sw) { this.sw = sw; this._resize(); }

  // Zoom horizontally, keeping the step under clientX where it is on screen.
  zoomAt(sw, clientX) {
    sw = clamp(sw, 8, 48);
    if (sw === this.sw) return;
    const wrap = this.rollWrap, off = clientX - wrap.getBoundingClientRect().left, at = (wrap.scrollLeft + off) / this.sw;
    this.setZoom(sw); wrap.scrollLeft = at * sw - off;
  }

  // Redraw when something changed or the playhead is moving. head = step position or null.
  render(head, cursor = null) {
    if (!this.dirty && head === this._lastHead && cursor === this._lastCursor) return;
    this._lastHead = head; this._lastCursor = cursor; this.dirty = false;
    // the roll's horizontal scrollbar shortens its viewport; match it or the keyboard drifts at the bottom
    const h = this.rollWrap.clientHeight + 'px';
    if (this.keysWrap.style.height !== h) { this.keysWrap.style.height = h; this.keysWrap.scrollTop = this.rollWrap.scrollTop; }
    if (!this._placed && this.rollWrap.clientHeight) {             // first time visible: start around C6, not at the top of the range
      this._placed = true; this.rollWrap.scrollTop = (CFG.HI - 76) * CFG.RH;
    }
    this.rulerWrap.style.marginRight = (this.rollWrap.offsetWidth - this.rollWrap.clientWidth) + 'px';   // match the roll's vertical scrollbar
    this.rulerWrap.scrollLeft = this.rollWrap.scrollLeft;
    this._drawRoll(head, cursor); this._drawKeys(); this._drawRuler(head, cursor);
  }

  /* ----- geometry ----- */
  _resize() {
    this.rollCv.width = this.rulerCv.width = CFG.LEN * this.sw; this.rulerCv.height = CFG.COARSE ? 32 : 26;
    this.rollCv.height = this.keysCv.height = (CFG.HI - CFG.LO + 1) * CFG.RH;
    this.keysCv.width = CFG.KEYW;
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
      c.strokeStyle = s % 16 === 0 ? '#0f1316' : s % 4 === 0 ? '#1d2227' : '#272d33';
      c.beginPath(); c.moveTo(s * this.sw + .5, 0); c.lineTo(s * this.sw + .5, h); c.stroke();
    }
  }

  _drawRoll(head, cursor) {
    const { g, sw } = this, { LO, HI, RH } = CFG, W = this.rollCv.width, H = this.rollCv.height;
    const hue = hueOf(this.ctl.getChannel()?.id ?? 1);
    for (let p = LO; p <= HI; p++) {
      g.fillStyle = [1, 3, 6, 8, 10].includes(p % 12) ? '#2a2f35' : '#343a41';
      g.fillRect(0, (HI - p) * RH, W, RH);
      if (p % 12 === 0) { g.fillStyle = '#1d2227'; g.fillRect(0, (HI - p + 1) * RH - 1, W, 1); }
    }
    this._gridLines(g, H);
    if (this.hover != null) { g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, (HI - this.hover) * RH, W, RH); }
    for (const n of this.notes) {
      const on = this.sel.has(n), x = n.t * sw, y = (HI - n.p) * RH;
      g.fillStyle = `hsl(${on ? 48 : hue},${on ? 95 : 62}%,${(on ? 48 : 38) + n.v / 127 * 20}%)`;   // brighter = louder
      g.fillRect(x, y + 1, n.d * sw - 1, RH - 2);
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x, y + 1, n.d * sw - 1, 1);                   // top highlight
      if (on) { g.strokeStyle = '#fff'; g.strokeRect(x + .5, y + 1.5, n.d * sw - 2, RH - 3); }
    }
    const m = this.drag?.mode === 'marquee' ? this.drag : null;
    if (m) {
      g.fillStyle = 'rgba(255,255,255,.12)'; g.strokeStyle = '#fff';
      g.fillRect(m.x0, m.y0, m.x - m.x0, m.y - m.y0); g.strokeRect(m.x0 + .5, m.y0 + .5, m.x - m.x0, m.y - m.y0);
    }
    if (cursor != null) { g.fillStyle = 'rgba(255,154,46,.55)'; g.fillRect(cursor * sw, 0, 1, H); }      // where play will start
    if (head != null) { g.fillStyle = '#ff9a2e'; g.fillRect(head * sw, 0, 2, H); }
  }

  // Bar ruler above the roll. Press or drag on it to choose where playback starts / jumps to (nearest beat).
  _drawRuler(head, cursor) {
    const g = this.rulerG, W = this.rulerCv.width, H = this.rulerCv.height, { sw } = this;
    g.fillStyle = '#505964'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#1b1f23'; g.fillRect(0, H - 1, W, 1);
    for (let s = 0; s <= CFG.LEN; s += 4) {
      const bar = s % 16 === 0, x = s * sw;
      g.fillStyle = bar ? '#ffffff' : '#9aa4af'; g.fillRect(x, bar ? 0 : H - 10, bar ? 2 : 1, bar ? H : 10);
      if (s >= CFG.LEN) break;
      if (bar) { g.font = 'bold 14px system-ui'; g.fillStyle = '#ffffff'; g.fillText(s / 16 + 1, x + 6, 16); }
      else if (sw >= 10) { g.font = '10px system-ui'; g.fillStyle = '#c4ccd4'; g.fillText(`${s / 16 + 1 | 0}.${s % 16 / 4 + 1}`, x + 3, H - 12); }   // beat: bar.beat
    }
    const mark = cursor ?? head;
    if (mark != null) { g.fillStyle = '#ff9a2e'; g.beginPath(); g.moveTo(mark * sw - 6, 0); g.lineTo(mark * sw + 6, 0); g.lineTo(mark * sw, 10); g.fill(); g.fillRect(mark * sw, 0, 1, H); }
    if (head != null) { g.fillStyle = '#7ed957'; g.fillRect(head * sw, 0, 2, H); }
  }

  _bindRuler() {
    const cv = this.rulerCv, seek = e => {
      const step = Math.round(this._pos(e, cv)[0] / this.sw / 4) * 4;
      this.ctl.onSeek(clamp(step, 0, CFG.LEN - 1));
    };
    cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); this.seeking = true; seek(e); };
    cv.onpointermove = e => { if (this.seeking) seek(e); };
    cv.onpointerup = cv.onpointercancel = () => { this.seeking = false; };
  }

  // Piano keyboard aligned with the roll rows (FL naming: MIDI 60 = C5). A black key fills its own row; a white key
  // runs from the middle of the black row above it to the middle of the black row below it (or the row edge when
  // there is no black neighbour, as at E-F and B-C), so the lines between white keys sit in the centre of the black keys.
  _drawKeys() {
    const k = this.kg, { LO, HI, RH, KEYW: W } = CFG, BW = W * 0.6, isBlack = p => [1, 3, 6, 8, 10].includes(p % 12);
    const row = p => (HI - p) * RH, lit = p => p === this.hover || p === this.lit;
    k.font = '10px system-ui';
    k.fillStyle = '#e6e9ec'; k.fillRect(0, 0, W, this.keysCv.height);
    for (let p = LO; p <= HI; p++) {
      if (isBlack(p)) continue;
      const top = p < HI && isBlack(p + 1) ? row(p + 1) + RH / 2 : row(p), bot = p > LO && isBlack(p - 1) ? row(p - 1) + RH / 2 : row(p) + RH;
      if (lit(p)) { k.fillStyle = '#ffb347'; k.fillRect(0, top, W, bot - top); }
      k.fillStyle = '#9aa1ad'; k.fillRect(0, Math.round(bot) - 1, W, 1);              // line between this white key and the next one down
      if (p % 12 === 0) { k.fillStyle = '#333'; k.fillText(noteName(p), W - 22, bot - 3); }
    }
    for (let p = LO; p <= HI; p++) {                                                   // black keys on top
      if (!isBlack(p)) continue;
      k.fillStyle = lit(p) ? '#c77a14' : '#1c1f22'; k.fillRect(0, row(p) + 1, BW, RH - 2);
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
    c.t = clamp(+c.t, 0, CFG.LEN - 0.5); c.d = clamp(+c.d, 0.5, CFG.LEN - c.t);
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
    while (dr.next < CFG.LEN && xStep >= dr.next) {
      const t = dr.next, d = this._fit(p, t, Math.min(dr.len, CFG.LEN - t));
      dr.next += dr.len;
      if (d > 0) { this.notes.push({ p, t, d, v: 100 }); this._ping(ch, p); }
    }
  }

  _bindRoll() {
    const cv = this.rollCv;
    cv.oncontextmenu = e => e.preventDefault();
    this.rollWrap.addEventListener('wheel', e => {          // Ctrl + wheel (also a trackpad pinch) zooms
      if (!e.ctrlKey) return;
      e.preventDefault(); this.zoomAt(this.sw * Math.exp(-e.deltaY * 0.01), e.clientX);
    }, { passive: false });
    this._bindTouch(cv);
    cv.onpointerleave = () => { this.hover = null; this.dirty = true; };
    cv.onpointerdown = e => {
      const tool = this.ctl.tool();
      if (!this.ctl.getChannel() || tool === 'pan' || this._isGesture(e)) return;   // scroll tool: let the page scroll
      const [x, y] = this._pos(e, cv), n = this._hit(x, y), { sw, snap } = this, multi = e.ctrlKey || e.metaKey || e.shiftKey;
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
      if (n) this._startMove(n, x, group => group.length === 1 && this._onEdge(n, x));
      else if (multi || tool === 'select') {                  // box select
        this.drag = { mode: 'marquee', x0: x, y0: y, x, y, base: e.shiftKey ? new Set(this.sel) : new Set() };
        this.sel = new Set(this.drag.base);                  // a plain tap on empty space clears the selection
      } else {
        this.sel.clear();
        const len = this.lastLen, p = this._pitchAt(y);
        if (tool === 'paint') {                              // brush: keeps stamping notes end to end while dragging
          this.drag = { mode: 'paint', len, next: clamp(Math.floor(x / sw / snap) * snap, 0, CFG.LEN - snap) };
          this._stamp(x / sw, p);
        } else {                                              // follow: new note under the pointer that keeps following it
          const t = clamp(Math.floor(x / sw / snap) * snap, 0, CFG.LEN - snap), d = this._fit(p, t, Math.min(len, CFG.LEN - t));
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
      if (this._isGesture(e)) return;
      const [x, y] = this._pos(e, cv), p = this._pitchAt(y);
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
    if (d.mode === 'erase') {                                // erase along the path, so a fast sweep skips nothing
      const n = Math.ceil(Math.hypot(x - d.lx, y - d.ly) / 4);
      for (let i = 1; i <= n; i++) this._eraseAt(d.lx + (x - d.lx) * i / n, d.ly + (y - d.ly) * i / n);
      d.lx = x; d.ly = y; return;
    }
    if (d.mode === 'paint') this._stamp(x / sw, p);
    else if (d.mode === 'marquee') this._marquee(d, x, y);
    else if (d.mode === 'size') d.n.d = clamp(Math.round((x / sw - d.n.t) / snap) * snap, snap, CFG.LEN - d.n.t);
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
      if (!this._isGesture(e) || !this.ctl.getChannel()) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cv.setPointerCapture(e.pointerId);
      if (fingers.size === 2) {                              // second finger: switch to pinch zoom
        cancel(); this.drag = null;
        const [a, b] = [...fingers.values()];
        this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, sw0: this.sw };
        return;
      }
      if (fingers.size > 2) return;
      const [x, y] = this._pos(e, cv), n = this._hit(x, y);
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
        this.zoomAt(this.pinch.sw0 * Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.d0, (a.x + b.x) / 2);
        return;
      }
      if (!g || g.id !== e.pointerId) return;
      const [x, y] = this._pos(e, cv);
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
    const now = performance.now(), ch = this.ctl.getChannel(), L = this.lastTap;
    this.ptr = x / this.sw;
    // double tap = a second tap soon after and near the first, even if it lands just beside a narrow note
    if (L && now - L.t < 500 && Math.hypot(cx - L.cx, cy - L.cy) < 30 && this.notes.includes(L.n)) {
      this.lastTap = null; this._remove([L.n]); this.ctl.onChange(); return;
    }
    if (n) { this.lastLen = n.d; this.lastTap = { n, t: now, cx, cy }; this.sel = new Set([n]); this.dirty = true; return; }
    this.sel.clear();
    const { snap } = this, p = this._pitchAt(y), t = clamp(Math.floor(x / this.sw / snap) * snap, 0, CFG.LEN - snap);
    const d = this._fit(p, t, Math.min(this.lastLen, CFG.LEN - t));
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
      orig: new Map(group.map(g => [g, { t: g.t, p: g.p }])), n0: { t: n.t, p: n.p },
      minT: Math.min(...group.map(g => g.t)), maxEnd: Math.max(...group.map(g => g.t + g.d)),
      minP: Math.min(...group.map(g => g.p)), maxP: Math.max(...group.map(g => g.p)) };
  }

  // Move the whole selection by the same offset, on the grid, never onto another note of the same pitch.
  _moveTo(d, x, p) {
    const dt = clamp(Math.round((x / this.sw - d.dx) / this.snap) * this.snap - d.n0.t, -d.minT, CFG.LEN - d.maxEnd);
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
}
