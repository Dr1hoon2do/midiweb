'use strict';
// Channel list. Each row: select, mute, volume, delete and a step row (64 steps = the whole pattern).
// Steps are just a quick view/editor of the channel's notes: left-click (or drag) adds notes, right-click (or drag) deletes.
class ChannelRack {
  // hooks = {onSelect(), onChange(), onRemove(id), isErase(), isFree(), isPlaying(), onOpenRoll()}
  constructor(container, project, engine, hooks) {
    this.root = container; this.project = project; this.engine = engine; this.hooks = hooks;
    this.rows = new Map();                           // channel id -> step buttons
    this.rowEls = new Map();                         // channel id -> row element
    this.pat = null; this.reach = 0;                  // reach = bars scrolled into (the rack keeps growing as you scroll right)
    this.steps = 0;                                  // steps shown = the pattern's length
    this.cur = -1;
    container.addEventListener('scroll', () => this._onScroll(), { passive: true });
  }

  render() {
    const { project } = this;
    this.rows.clear(); this.rowEls.clear(); this.cur = -1;
    if (this.pat !== project.selPattern) { this.pat = project.selPattern; this.reach = 0; }
    this.steps = this._want() * 16;
    this.root.replaceChildren(...project.channels.map(ch => this._row(ch)));
    this.sync();
  }

  // Step buttons from..to for one channel.
  _btns(ch, from, to) {
    return Array.from({ length: to - from }, (_, k) => {
      const i = from + k;
      const b = document.createElement('button');
      b.className = 'st' + (i % 4 === 0 ? ' q' : '') + (i % 16 === 0 && i ? ' bar' : '');
      b.setAttribute('aria-label', `${ch.name} step ${i + 1}`);
      b.oncontextmenu = e => e.preventDefault();
      const paint = e => {                           // used for press and for dragging over steps
        if (e.buttons & 2 || (e.buttons & 1 && this.hooks.isErase())) this._remove(ch, i, b);
        else if (e.buttons & 1) this._add(ch, i, b);
      };
      // Mouse: press and drag-over paint. Touch: only a tap counts, so scrolling the long row never adds notes.
      let touched = false;
      b.onpointerdown = e => { touched = e.pointerType === 'touch'; if (!touched) paint(e); };
      b.onpointerenter = e => { if (e.pointerType !== 'touch') paint(e); };
      b.onclick = () => { if (touched) this.hooks.isErase() || (this.hooks.isFree() && b.classList.contains('on')) ? this._remove(ch, i, b) : this._add(ch, i, b); };   // free mode: tapping a lit step turns it off
      b.onkeydown = e => { touched = false; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this._add(ch, i, b); } };   // keyboard users
      return b;
    });
  }

  _row(ch) {
    const { project, hooks } = this;
    const row = document.createElement('div');
    row.style.setProperty('--c', chHue(ch));
    row.className = 'chrow' + (ch.id === project.selChannel ? ' sel' : '');
    const head = document.createElement('div');
    head.className = 'chhead';

    const color = document.createElement('input');       // channel colour: steps, piano roll notes and the ghost notes of other channels use it
    color.type = 'color'; color.className = 'chcolor'; color.title = '채널 색상'; color.setAttribute('aria-label', `${ch.name} color`);
    color.value = hueToHex(chHue(ch));
    color.oninput = () => { ch.hue = hexToHue(color.value); row.style.setProperty('--c', ch.hue); hooks.onChange(); };

    const name = document.createElement('button');
    name.className = 'chname'; name.textContent = ch.name; name.title = ch.name;
    name.onclick = e => {                              // click selects, double click also opens the piano roll
      project.selChannel = ch.id; this._markSelected(); hooks.onSelect();   // no rebuild: just move the highlight
      if (e.detail >= 2) hooks.onOpenRoll();
    };

    const mute = document.createElement('button');
    mute.textContent = 'M'; mute.title = '뮤트'; mute.className = 'mute' + (ch.mute ? ' on' : '');
    mute.onclick = () => { ch.mute = !ch.mute; mute.classList.toggle('on', ch.mute); };

    const vol = document.createElement('ui-knob');       // volume knob: drag up / down, double click = 100%
    vol.min = 0; vol.max = 1; vol.step = 0.01; vol.defaultValue = 1; vol.setAttribute('pct', ''); vol.setAttribute('size', CFG.COARSE ? 34 : 26);
    vol.value = ch.vol; vol.title = '볼륨'; vol.setAttribute('aria-label', `${ch.name} 볼륨`);
    vol.oninput = () => { ch.vol = +vol.value; };

    const del = document.createElement('button');
    del.textContent = '×'; del.title = '채널 삭제'; del.setAttribute('aria-label', `${ch.name} 삭제`);
    del.onclick = () => hooks.onRemove(ch.id);

    head.append(color, name, mute, vol);
    if (ch.type === 'sample') {
      const gate = document.createElement('label');
      gate.title = '노트 길이에 맞춰 자르기'; gate.className = 'gate';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = ch.gate; cb.onchange = () => { ch.gate = cb.checked; };
      gate.append(cb, 'Gate');
      head.append(gate);
    }
    head.append(del);

    const btns = this._btns(ch, 0, this.steps);
    this.rows.set(ch.id, btns); this.rowEls.set(ch.id, row);
    const steps = document.createElement('div');       // own element so phones can put it under the header line
    steps.className = 'steps';
    steps.append(...btns);
    row.append(head, steps);
    return row;
  }

  // Bars to show: the pattern plus one empty bar, or as far as the user has scrolled.
  _want() { return Math.min(CFG.MAX_BARS, Math.max(this.project.patternBars() + 1, this.reach)); }

  // Scrolled near the right end: append more bars without rebuilding (a rebuild would stop a touch fling).
  _onScroll() {
    const first = this.root.querySelector('.steps'); if (!first || !this.steps) return;
    const bars = this.steps / 16, barPx = first.scrollWidth / bars, need = Math.ceil((this.root.scrollLeft + this.root.clientWidth) / barPx) + 1;
    if (need <= this.reach || need <= bars) return;
    this.reach = need; const to = this._want() * 16;
    if (to <= this.steps) return;
    for (const ch of this.project.channels) {
      const btns = this.rows.get(ch.id), add = this._btns(ch, this.steps, to);
      btns.push(...add); this.rowEls.get(ch.id).querySelector('.steps').append(...add);
    }
    this.steps = to; this.sync();
  }

  _markSelected() { for (const [id, row] of this.rowEls) row.classList.toggle('sel', id === this.project.selChannel); }

  _notes(ch) { return this.project.notes(this.project.selPattern, ch.id); }

  _add(ch, i, b) {
    const notes = this._notes(ch);
    if (notes.some(n => Math.floor(n.t) === i)) return;           // already has a note here
    notes.push({ p: 60, t: i, d: 1, v: 100 });
    b.classList.add('on');
    if (!this.hooks.isPlaying()) this.engine.preview(ch, 60);   // silent while the song plays
    this.hooks.onChange();
  }

  _remove(ch, i, b) {
    const notes = this._notes(ch), keep = notes.filter(n => Math.floor(n.t) !== i);
    if (keep.length === notes.length) return;
    notes.splice(0, notes.length, ...keep);
    b.classList.remove('on');
    this.hooks.onChange();
  }

  // Refresh step buttons from the selected pattern's notes (after piano roll edits, pattern switch, load).
  sync() {
    if (this._want() * 16 !== this.steps) { this.render(); return; }   // the pattern grew or shrank: more / fewer step buttons
    const pat = this.project.pattern(this.project.selPattern);
    for (const [id, btns] of this.rows) {
      const starts = new Set((pat.notes[id] ?? []).map(n => Math.floor(n.t)));
      btns.forEach((b, i) => b.classList.toggle('on', starts.has(i)));
    }
  }

  // Highlight the playing step (0..63), or -1 for none.
  highlight(col) {
    if (col === this.cur) return;
    for (const btns of this.rows.values()) { btns[this.cur]?.classList.remove('cur'); btns[col]?.classList.add('cur'); }
    this.cur = col;
  }
}
