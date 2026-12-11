'use strict';
// Small floating panel with one note's settings (opened by double click / double tap on a note).
// Edits go through roll.updateNote, which rejects overlaps; a rejected field snaps back.
class NoteDialog {
  constructor(roll) {
    this.roll = roll; this.note = null;
    const el = this.el = document.createElement('div');
    el.id = 'notedlg'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '노트 설정');
    const field = (label, input) => { const l = document.createElement('label'); l.append(label, input); return l; };
    const num = (min, step) => Object.assign(document.createElement('input'), { type: 'number', min, step, inputMode: 'decimal' });
    const pitch = this.pitch = document.createElement('select');
    for (let p = CFG.HI; p >= CFG.LO; p--) pitch.append(new Option(`${noteName(p)}  (${p})`, p));
    this.t = num(1, 0.25); this.d = num(0.5, 0.25);
    const v = this.v = Object.assign(document.createElement('ui-knob'), { min: 1, max: 127, step: 1, defaultValue: 100 });
    v.setAttribute('size', 36); v.setAttribute('aria-label', '세기');
    this.vout = document.createElement('output');
    const del = document.createElement('button');
    del.textContent = '노트 삭제'; del.className = 'danger';
    del.onclick = () => { roll.removeNote(this.note); this.close(); };
    const x = document.createElement('button');
    x.textContent = '×'; x.className = 'dlgx'; x.setAttribute('aria-label', '닫기'); x.onclick = () => this.close();
    el.append(x, field('음높이', pitch), field('시작 (스텝)', this.t), field('길이 (스텝)', this.d), field('세기', v), this.vout, del);
    document.body.append(el);
    const apply = (k, get) => () => {
      if (!this.note) return;
      const val = get();
      if (Number.isFinite(val)) roll.updateNote(this.note, { [k]: val });
      this._fill();                                  // show the value that actually stuck
    };
    pitch.onchange = apply('p', () => +pitch.value);
    this.t.onchange = apply('t', () => +this.t.value - 1);
    this.d.onchange = apply('d', () => +this.d.value);
    v.oninput = apply('v', () => +v.value);
    addEventListener('pointerdown', e => { if (!el.hidden && !el.contains(e.target) && e.target !== roll.rollCv) this.close(); }, true);
    addEventListener('keydown', e => { if (!el.hidden && e.key === 'Escape') this.close(); });
  }

  _fill() {
    const n = this.note;
    this.pitch.value = n.p; this.t.value = n.t + 1; this.d.value = n.d; this.v.value = n.v; this.vout.textContent = n.v;
  }

  open(note, x, y) {
    this.note = note; this._fill();
    const el = this.el; el.hidden = false;
    const w = el.offsetWidth, h = el.offsetHeight;   // keep it on screen (phones: CSS docks it to the bottom)
    el.style.left = clamp(x + 12, 4, innerWidth - w - 4) + 'px'; el.style.top = clamp(y + 12, 4, innerHeight - h - 4) + 'px';
    this.pitch.focus({ preventScroll: true });
  }

  close() { this.el.hidden = true; this.note = null; }
}
