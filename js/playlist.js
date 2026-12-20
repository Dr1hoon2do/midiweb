'use strict';
// Arrangement timeline: pattern clips on rows of bars (Canvas). Edits project.playlist in place.
// Left click on empty space places the selected pattern, drag a clip to move it,
// right click (or the eraser tool) deletes. Clips can't overlap on a row.
class Playlist {
  static BW = 28;        // px per bar
  static RH = CFG.COARSE ? 44 : 32;   // px per row
  static RULER = CFG.COARSE ? 28 : 22;   // px of bar numbers on top (also the seek strip)

  // tools = {erase, pan} (getters on the shared tool state); onSeek(step) = the ruler was pressed (step = song position in 16th steps)
  constructor(canvas, project, tools, onSeek) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.project = project; this.tools = tools; this.onSeek = onSeek;
    this.dirty = true; this.drag = null;
    this.sel = new Set(); this.clipboard = null; this.ptr = { bar: 0, row: 0 };   // selected clips, copied clips, last pointer cell (where paste lands)
    this.bw = Playlist.BW; this.rh = Playlist.RH;   // px per bar / per row (zoom)
    this.wrap = canvas.parentElement; this.fingers = new Map(); this.pinch = null; this.scroll = null;
    this._fit();
    canvas.oncontextmenu = e => e.preventDefault();
    canvas.onpointerdown = e => this._touchDown(e);
    canvas.onpointermove = e => this._touchMove(e);
    canvas.onpointerup = e => this._touchUp(e);
    canvas.onpointercancel = e => { this.fingers.delete(e.pointerId); this.pinch = this.scroll = this.tapDown = null; };
    this.wrap.addEventListener('scroll', () => {    // near the right end: the timeline grows with the scrolling
      const need = Math.ceil((this.wrap.scrollLeft + this.wrap.clientWidth) / this.bw) + 4;
      if (need > project.playlistBars) { project.viewBars = need; this._fit(); }
    }, { passive: true });
    this.wrap.addEventListener('wheel', e => {      // Ctrl + wheel (or trackpad pinch): both axes, +Shift horizontal only, +Alt vertical only
      if (!e.ctrlKey) return;
      e.preventDefault(); const f = wheelFactor(e);
      this.zoomAt(e.altKey ? null : this.bw * f, e.shiftKey ? null : this.rh * f, e.clientX, e.clientY);
    }, { passive: false });
  }

  _fit() {
    const W = this.project.playlistBars * this.bw, H = Playlist.RULER + CFG.ROWS * this.rh;
    if (this.cv.width === W && this.cv.height === H) return;
    this.cv.width = W; this.cv.height = H; this.dirty = true;   // resizing clears the canvas
  }

  // Zoom both axes (null = keep), keeping the point under (clientX, clientY) fixed on screen.
  zoomAt(bw, rh, clientX, clientY) {
    bw = bw == null ? this.bw : clamp(bw, 6, 96); rh = rh == null ? this.rh : clamp(rh, 16, Playlist.RH * 2.5);
    if (bw === this.bw && rh === this.rh) return;
    const w = this.wrap, r = w.getBoundingClientRect(), ox = clientX - r.left, oy = clientY - r.top;
    const ax = (w.scrollLeft + ox) / this.bw, ay = (w.scrollTop + oy) / this.rh;
    this.bw = bw; this.rh = rh; this._fit();
    w.scrollLeft = ax * bw - ox; w.scrollTop = ay * rh - oy;
  }

  zoomBy(fx, fy) { const r = this.wrap.getBoundingClientRect(); this.zoomAt(fx && this.bw * fx, fy && this.rh * fy, r.left + r.width / 2, r.top + r.height / 2); }
  resetZoom() { const r = this.wrap.getBoundingClientRect(); this.zoomAt(Playlist.BW, Playlist.RH, r.left + r.width / 2, r.top + r.height / 2); }

  // Touch: two fingers pinch-zoom, one finger on empty space scrolls (free / hand tool); everything else goes to the mouse handlers.
  _touchDown(e) {
    if (e.pointerType === 'touch') {
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.fingers.size === 2) {
        this.drag = this.tapDown = this.scroll = null;
        const [a, b] = [...this.fingers.values()];
        this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, bw0: this.bw, rh0: this.rh, axis: pinchAxis(a, b) };
        return;
      }
      if (this.fingers.size > 2) return;
    }
    this._down(e);
    if (e.pointerType === 'touch' && !this.drag && (this.tools.free || this.tools.pan))
      this.scroll = { x: e.clientX, y: e.clientY, l: this.wrap.scrollLeft, t: this.wrap.scrollTop };
  }
  _touchMove(e) {
    if (e.pointerType === 'touch' && this.fingers.has(e.pointerId)) {
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch) {
        if (this.fingers.size < 2) return;
        const [a, b] = [...this.fingers.values()], f = Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.d0;
        const ax = this.pinch.axis;
        this.zoomAt(ax.includes('x') ? this.pinch.bw0 * f : null, ax.includes('y') ? this.pinch.rh0 * f : null, (a.x + b.x) / 2, (a.y + b.y) / 2);
        return;
      }
      const d = this.tapDown;
      if (d?.clip && !this.drag && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 14) {   // dragging a clip moves it at once
        if (!this.sel.has(d.clip)) this.sel = new Set([d.clip]);
        this._startMove(d.clip, d.dx); this.scroll = this.tapDown = this.lastTap = null; this.dirty = true;
      }
      if (this.drag) { this._move(e); return; }
      if (this.scroll) { this.wrap.scrollLeft = this.scroll.l - (e.clientX - this.scroll.x); this.wrap.scrollTop = this.scroll.t - (e.clientY - this.scroll.y); return; }
    }
    this._move(e);
  }
  _touchUp(e) {
    this.fingers.delete(e.pointerId);
    if (this.pinch) { if (!this.fingers.size) this.pinch = null; return; }
    this.scroll = null; this.drag = null; this._tap(e);
  }

  // head = playhead in bars (song mode) or null.
  render(head, cursor = null) {
    const { RULER } = Playlist, BW = this.bw, RH = this.rh, hp = head == null ? null : Math.round(head * BW), cp = cursor == null ? null : Math.round(cursor * BW);
    if (!this.dirty && hp === this._lastHp && cp === this._lastCp) return;
    this._lastHp = hp; this._lastCp = cp; this.dirty = false;
    const { g, project } = this, bars = project.playlistBars;
    this._fit();                                   // the timeline grows with the song
    const W = this.cv.width, H = this.cv.height;
    g.clearRect(0, 0, W, H);
    for (let r = 0; r < CFG.ROWS; r++) { g.fillStyle = r % 2 ? '#2a2f35' : '#31373d'; g.fillRect(0, RULER + r * RH, W, RH); }
    g.font = '10px system-ui';
    g.fillStyle = '#505964'; g.fillRect(0, 0, W, RULER);
    for (let b = 0; b <= bars; b++) {
      g.fillStyle = b % 4 === 0 ? '#0f1316' : '#232830'; g.fillRect(b * BW, b % 4 === 0 ? 0 : RULER, 1, H);
      g.fillStyle = b % 4 === 0 ? '#fff' : '#9aa4af'; g.fillRect(b * BW, b % 4 === 0 ? 0 : RULER - 8, b % 4 === 0 ? 2 : 1, b % 4 === 0 ? RULER : 8);
      if (b < bars && (b % 4 === 0 || BW >= 28)) { g.font = b % 4 === 0 ? 'bold 12px system-ui' : '10px system-ui'; g.fillStyle = b % 4 === 0 ? '#fff' : '#c4ccd4'; g.fillText(b + 1, b * BW + 4, RULER - 8); }
    }
    for (const c of project.playlist) {
      const pat = project.pattern(c.pattern), x = c.bar * BW + 1, y = RULER + c.row * RH + 2, w = project.patternBars(c.pattern) * BW - 2;
      g.fillStyle = `hsl(${hueOf(pat.id)},55%,40%)`; g.fillRect(x, y, w, RH - 4);
      if (c.pattern === project.selPattern) { g.strokeStyle = '#fff'; g.strokeRect(x + .5, y + .5, w - 1, RH - 5); }
      if (this.sel.has(c)) { g.strokeStyle = '#ffb347'; g.lineWidth = 3; g.strokeRect(x + 1.5, y + 1.5, w - 3, RH - 7); g.lineWidth = 1; }
      g.save(); g.beginPath(); g.rect(x, y, w, RH - 4); g.clip();
      g.fillStyle = '#fff'; g.fillText(pat.name, x + 4, y + RH / 2 + 2); g.restore();
    }
    const m = this.drag?.marquee ? this.drag : null;
    if (m) { g.fillStyle = 'rgba(255,255,255,.12)'; g.strokeStyle = '#fff'; g.fillRect(m.x0, m.y0, m.x - m.x0, m.y - m.y0); g.strokeRect(m.x0 + .5, m.y0 + .5, m.x - m.x0, m.y - m.y0); }
    if (cursor != null) { g.fillStyle = '#ff9a2e'; g.beginPath(); g.moveTo(cursor * BW - 5, 0); g.lineTo(cursor * BW + 5, 0); g.lineTo(cursor * BW, 9); g.fill(); g.fillRect(cursor * BW, 0, 1, H); }
    if (head != null) { g.fillStyle = '#7ed957'; g.fillRect(head * BW, 0, 2, H); }
  }

  _cell(e) {
    const r = this.cv.getBoundingClientRect(), { RULER } = Playlist;
    return { bar: Math.floor((e.clientX - r.left) / this.bw), row: Math.floor((e.clientY - r.top - RULER) / this.rh) };
  }
  // Place the selected pattern at this cell when it fits (so the next stamp lands right after the previous clip).
  _stamp(bar, row) {
    const { project } = this;
    if (row < 0 || row >= CFG.ROWS || bar < 0 || bar > project.playlistBars - project.patternBars() || !project.canPlace(null, bar, row)) return;
    project.playlist.push({ pattern: project.selPattern, row, bar }); this.dirty = true;
  }
  _clipAt(bar, row) { return this.project.playlist.find(c => c.row === row && bar >= c.bar && bar < c.bar + this.project.patternBars(c.pattern)); }

  // Free mode on touch: only a tap (no scrolling) edits. Tap empty = place, tap a clip twice quickly = delete.
  _tap(e) {
    const d = this.tapDown; this.tapDown = null;
    if (!d) return;
    const { project } = this, { bar, row } = this._cell(e), now = performance.now();
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 14 || row < 0 || row >= CFG.ROWS) return;
    const clip = this._clipAt(bar, row);
    this.ptr = { bar, row };
    if (clip && this.lastTap?.clip === clip && now - this.lastTap.t < 500) { project.playlist.splice(project.playlist.indexOf(clip), 1); this.sel.delete(clip); this.lastTap = null; }
    else if (clip) { this.lastTap = { clip, t: now }; this.sel = new Set([clip]); }
    else {
      const b = clamp(bar, 0, project.playlistBars - project.patternBars());
      if (!project.canPlace(null, b, row)) return;
      const c = { pattern: project.selPattern, row, bar: b };
      project.playlist.push(c); this.lastTap = { clip: c, t: now }; this.sel.clear();
    }
    this.dirty = true;
  }

  // Press / drag on the bar ruler: jump the play position to the nearest beat.
  _seek(e) {
    const r = this.cv.getBoundingClientRect(), beat = Math.round((e.clientX - r.left) / this.bw * 4);
    this.onSeek(clamp(beat, 0, this.project.playlistBars * 4 - 1) * 4);
  }

  _down(e) {
    if (e.button === 0 && e.clientY - this.cv.getBoundingClientRect().top < Playlist.RULER) {
      this.drag = { seek: true }; this.cv.setPointerCapture(e.pointerId); this._seek(e); return;
    }
    if (this.tools.pan) return;                      // scroll tool: let the page scroll
    if (this.tools.free && e.pointerType === 'touch') {      // like the piano roll's free mode: a tap edits, dragging a clip moves it, dragging empty space scrolls
      const { bar, row } = this._cell(e), clip = row >= 0 && row < CFG.ROWS ? this._clipAt(bar, row) : null;
      this.tapDown = { x: e.clientX, y: e.clientY, clip, dx: clip ? bar - clip.bar : 0 };
      return;
    }
    const { bar, row } = this._cell(e), { project } = this, multi = e.ctrlKey || e.shiftKey;
    if (row >= 0 && row < CFG.ROWS) this.ptr = { bar, row };
    if (e.button === 0 && this.tools.mode === 'select' && !this._clipAt(bar, row)) {      // select tool on empty space: rubber band
      const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (!multi) this.sel.clear();
      this.drag = { marquee: true, x0: x, y0: y, x, y, base: new Set(this.sel) }; this.cv.setPointerCapture(e.pointerId); this.dirty = true;
      return;
    }
    if (row < 0 || row >= CFG.ROWS) return;
    let clip = this._clipAt(bar, row);
    if (e.button === 2 || (e.button === 0 && this.tools.erase)) {
      this.drag = { erase: true };                    // sweep with the button/finger down to erase several clips
      if (clip) { project.playlist.splice(project.playlist.indexOf(clip), 1); this.sel.delete(clip); this.dirty = true; }
      this.cv.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    if (this.tools.mode === 'paint') {                // brush: drag stamps the pattern end to end (same as the piano roll's brush)
      this.drag = { paint: true, last: bar }; this._stamp(bar, row); this.cv.setPointerCapture(e.pointerId);
      return;
    }
    if (!clip) {
      const b = clamp(bar, 0, project.playlistBars - project.patternBars());
      if (!project.canPlace(null, b, row)) return;
      clip = { pattern: project.selPattern, row, bar: b };
      project.playlist.push(clip); this.sel.clear();
    } else if (multi) { this.sel.has(clip) ? this.sel.delete(clip) : this.sel.add(clip); }
    else if (!this.sel.has(clip)) this.sel = new Set([clip]);
    this._startMove(clip, bar - clip.bar);
    this.cv.setPointerCapture(e.pointerId);
    this.dirty = true;
  }

  // Dragging a clip moves it, and every other selected clip with it.
  _startMove(clip, dx) {
    const group = this.sel.has(clip) ? this._selected() : [clip];
    this.drag = { clip, dx, orig: new Map(group.map(c => [c, { bar: c.bar, row: c.row }])) };
  }

  _selected() { return this.project.playlist.filter(c => this.sel.has(c)); }

  _move(e) {
    if (!this.drag) return;
    if (this.drag.seek) { this._seek(e); return; }
    const { bar, row } = this._cell(e);
    if (this.drag.paint) {                             // every bar passed since the last event, so a fast drag still lines the clips up
      const d = this.drag, step = Math.sign(bar - d.last) || 1;
      for (let b = d.last + step; step > 0 ? b <= bar : b >= bar; b += step) this._stamp(b, row);
      d.last = bar; return;
    }
    if (this.drag.erase) {
      const hit = this._clipAt(bar, row);
      if (hit) { this.project.playlist.splice(this.project.playlist.indexOf(hit), 1); this.dirty = true; }
      return;
    }
    if (this.drag.marquee) { this._marquee(e); return; }
    const { clip, dx, orig } = this.drag, { project } = this, o = orig.get(clip);
    if (row >= 0 && row < CFG.ROWS) this.ptr = { bar, row };
    let dBar = clamp(bar - dx, 0, project.playlistBars - project.patternBars(clip.pattern)) - o.bar, dRow = clamp(row, 0, CFG.ROWS - 1) - o.row;
    for (const [c, p] of orig) {                       // keep every clip of the group inside the timeline
      dBar = clamp(dBar, -p.bar, project.playlistBars - project.patternBars(c.pattern) - p.bar); dRow = clamp(dRow, -p.row, CFG.ROWS - 1 - p.row);
    }
    if (dBar === clip.bar - o.bar && dRow === clip.row - o.row) return;
    for (const [c, p] of orig) {                       // blocked by a clip outside the group: stay where it was
      const len = project.patternBars(c.pattern), nb = p.bar + dBar, nr = p.row + dRow;
      if (project.playlist.some(k => !orig.has(k) && k.row === nr && k.bar < nb + len && nb < k.bar + project.patternBars(k.pattern))) return;
    }
    for (const [c, p] of orig) { c.bar = p.bar + dBar; c.row = p.row + dRow; }
    this.dirty = true;
  }

  // Rubber band: select the clips the rectangle touches.
  _marquee(e) {
    const r = this.cv.getBoundingClientRect(), d = this.drag, { RULER } = Playlist;
    d.x = e.clientX - r.left; d.y = e.clientY - r.top;
    const l = Math.min(d.x0, d.x), rt = Math.max(d.x0, d.x), t = Math.min(d.y0, d.y), b = Math.max(d.y0, d.y);
    this.sel = new Set(d.base);
    for (const c of this.project.playlist) {
      const x = c.bar * this.bw, w = this.project.patternBars(c.pattern) * this.bw, y = RULER + c.row * this.rh;
      if (x < rt && x + w > l && y < b && y + this.rh > t) this.sel.add(c);
    }
    this.dirty = true;
  }

  /* ----- selection and clipboard (same names as the piano roll, so one set of buttons drives both) ----- */
  selectAll() { this.sel = new Set(this.project.playlist); this.dirty = true; }
  copy() {
    const list = this._selected();
    if (list.length) this.clipboard = list.map(c => ({ ...c }));
    return list.length > 0;
  }
  cut() { if (!this.copy()) return false; return this.deleteSelected(); }
  deleteSelected() {
    const list = new Set(this._selected());
    if (!list.size) return false;
    const pl = this.project.playlist; pl.splice(0, pl.length, ...pl.filter(c => !list.has(c)));
    this.sel.clear(); this.dirty = true;
    return true;
  }
  // Pastes at the last pointer cell (the copied clips keep their layout); clips that don't fit are skipped.
  paste() {
    const clip = this.clipboard; if (!clip) return false;
    const { project } = this, b0 = Math.min(...clip.map(c => c.bar)), r0 = Math.min(...clip.map(c => c.row)), added = [];
    for (const c of clip) {
      const n = { pattern: c.pattern, bar: this.ptr.bar + c.bar - b0, row: this.ptr.row + c.row - r0 };
      if (project.pattern(n.pattern) && project.canPlace(null, n.bar, n.row, n.pattern)) { project.playlist.push(n); added.push(n); }
    }
    if (added.length) this.sel = new Set(added);
    this.dirty = true;
    return true;
  }
  handleKey(e) {
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'a') { this.selectAll(); return true; }
    if (mod && k === 'c') return this.copy();
    if (mod && k === 'x') return this.cut();
    if (mod && k === 'v') return this.paste();
    if (k === 'delete' || k === 'backspace') return this.deleteSelected();
    return false;
  }
}
