'use strict';
// <ui-knob min max step value default unit pct size>: a rotary control like FL Studio's. Press and drag up / down to change it,
// double click (or double tap) resets it. Behaves like <input type=range> for the rest of the code: .value, .disabled, 'input' / 'change' events.
class Knob extends HTMLElement {
  static PX_PER_RANGE = 160;                         // vertical drag distance for the full range (Shift = 4x finer)
  static SWEEP = 135;                                // degrees either side of straight up

  static tip = null;
  static _showTip(k, x, y) {
    const t = Knob.tip ??= Object.assign(document.createElement('div'), { className: 'knobtip' });
    if (!t.isConnected) document.body.append(t);
    t.textContent = k.text(); t.style.left = x + 'px'; t.style.top = y + 'px'; t.hidden = false;
  }

  static get observedAttributes() { return ['min', 'max', 'step', 'size', 'log']; }
  get min() { return +(this.getAttribute('min') ?? 0); } set min(v) { this.setAttribute('min', v); }
  get max() { return +(this.getAttribute('max') ?? 1); } set max(v) { this.setAttribute('max', v); }
  get step() { return +(this.getAttribute('step') ?? 0.01); } set step(v) { this.setAttribute('step', v); }
  get defaultValue() { return +(this.getAttribute('default') ?? this.getAttribute('value') ?? this.min); } set defaultValue(v) { this.setAttribute('default', v); }
  get disabled() { return this.hasAttribute('disabled'); }
  set disabled(b) { this.toggleAttribute('disabled', !!b); this.tabIndex = b ? -1 : 0; this.setAttribute('aria-disabled', !!b); }
  get value() { return this._v ?? +(this.getAttribute('value') ?? this.min); }
  set value(v) { this._v = this._snap(+v); this._draw(); }

  get log() { return this.hasAttribute('log'); }                // exponential scale (min > 0): fine control near the bottom
  _toT(v) { const { min, max } = this; return max > min ? (this.log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min)) : 0; }
  _fromT(t) { const { min, max } = this; t = Math.min(1, Math.max(0, t)); return this.log ? min * (max / min) ** t : min + t * (max - min); }

  _snap(v) {
    const { min, max, step } = this;
    if (this.log) return Math.min(max, Math.max(min, v));
    const s = Math.round((v - min) / step) * step + min;
    return Math.min(max, Math.max(min, +s.toFixed(6)));
  }
  text() {
    const v = this.value * +(this.getAttribute('scale') ?? 1), unit = this.getAttribute('unit') ?? '';
    if (this.hasAttribute('pct')) return Math.round(this._toT(this.value) * 100) + '%';
    if (this.log) return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + unit;   // scale: shown in ms while stored in seconds
    return v.toFixed((String(this.step).split('.')[1] ?? '').length) + unit;
  }

  connectedCallback() {
    if (this._built) return; this._built = true;
    this.tabIndex = this.disabled ? -1 : 0; this.setAttribute('role', 'slider');
    const px = this.getAttribute('size') ?? 32;
    this.style.setProperty('--ks', px + 'px');
    this.innerHTML = '<svg viewBox="0 0 40 40" aria-hidden="true"><path class="kt"/><path class="kv"/><circle class="kb" cx="20" cy="20" r="12"/><line class="kp"/></svg>';
    this.addEventListener('pointerdown', e => this._down(e));
    this.addEventListener('pointermove', e => this._move(e));
    this.addEventListener('pointerup', e => this._up(e));
    this.addEventListener('pointercancel', e => this._up(e));
    this.addEventListener('dblclick', () => this._set(this.defaultValue, true));
    this.addEventListener('keydown', e => {
      const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
      if (d && !this.disabled) { e.preventDefault(); this._set(this.log ? this._fromT(this._toT(this.value) + d * 0.02 * (e.shiftKey ? 5 : 1)) : this.value + d * this.step * (e.shiftKey ? 10 : 1), true); }
    });
    this._draw();
  }
  attributeChangedCallback() { if (this._built) this._draw(); }

  _set(v, commit) {
    v = this._snap(v);
    if (v !== this.value) { this._v = v; this._draw(); this.dispatchEvent(new Event('input', { bubbles: true })); }
    if (commit) this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  _down(e) {
    if (this.disabled || e.button > 0) return;
    this.setPointerCapture(e.pointerId); this.drag = { y: e.clientY, v: this.value, id: e.pointerId };
    this.classList.add('drag'); Knob._showTip(this, e.clientX, e.clientY - 34);
  }
  _move(e) {
    const d = this.drag; if (!d || d.id !== e.pointerId) return;
    this._set(this._fromT(this._toT(d.v) + (d.y - e.clientY) / Knob.PX_PER_RANGE / (e.shiftKey ? 4 : 1)), false);
    Knob._showTip(this, e.clientX, e.clientY - 34);
  }
  _up(e) {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    this.drag = null; this.classList.remove('drag'); if (Knob.tip) Knob.tip.hidden = true;
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  _draw() {
    if (!this._built) return;
    const { min, max } = this, t = this._toT(this.value), S = Knob.SWEEP;
    const pt = (a, r) => [20 + r * Math.sin(a * Math.PI / 180), 20 - r * Math.cos(a * Math.PI / 180)];
    const arc = (a0, a1) => { const [x0, y0] = pt(a0, 17), [x1, y1] = pt(a1, 17); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A17 17 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
    const a = -S + t * 2 * S, [px, py] = pt(a, 11), svg = this.firstChild;
    svg.querySelector('.kt').setAttribute('d', arc(-S, S));
    svg.querySelector('.kv').setAttribute('d', t > 0.001 ? arc(-S, a) : '');
    const l = svg.querySelector('.kp'); l.setAttribute('x1', 20); l.setAttribute('y1', 20); l.setAttribute('x2', px.toFixed(2)); l.setAttribute('y2', py.toFixed(2));
    this.setAttribute('aria-valuemin', min); this.setAttribute('aria-valuemax', max); this.setAttribute('aria-valuenow', this.value); this.setAttribute('aria-valuetext', this.text());
  }
}
customElements.define('ui-knob', Knob);
