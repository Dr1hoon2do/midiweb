'use strict';
// Floating windows on a desk: drag the title bar to move, drag edges/corners to resize, buttons to
// minimize / maximize / close, click to bring to front. On phones (<= 900px) the same windows become
// full-screen tabs instead. Knows nothing about what is inside a window.
// Markup: <section class="win" id="win-NAME" data-title="..." data-label="..." data-icon="..."> content </section>
class WindowManager {
  static PHONE = '(max-width: 900px), (max-height: 500px)';   // narrow screens and landscape phones get full-screen tabs
  static MIN_W = 260; static MIN_H = 140; static BAR = 34;     // BAR = title bar height
  static DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

  // toggles: element for the header open/close buttons; tabs: element for the phone tab bar.
  // onChange(): called after any layout change so the app can save it.
  constructor(desk, toggles, tabs, onChange) {
    this.desk = desk; this.onChange = onChange;
    this.wins = new Map(); this.z = 1; this.active = null;
    this.mq = matchMedia(WindowManager.PHONE); this.mobile = this.mq.matches;
    desk.querySelectorAll('.win').forEach(el => this._build(el, toggles, tabs));
    this.active = 'rack';                         // phone: start on the channel rack
    this.resetLayout(false);
    this.mq.onchange = e => { this.mobile = e.matches; this.applyAll(); };
    new ResizeObserver(() => { this._fit(); this.applyAll(); }).observe(desk);   // window resize and the side panel opening
  }

  /* ----- building ----- */
  _build(el, toggles, tabs) {
    const id = el.id.replace(/^win-/, '');
    const w = { id, el, x: 0, y: 0, w: 400, h: 300, open: true, min: false, max: false, z: 0 };
    const title = document.createElement('div');
    title.className = 'win-title';
    const name = document.createElement('span');
    name.className = 'win-name'; name.textContent = el.dataset.title;
    title.append(name);
    for (const [act, text, label] of [['min', '–', '최소화'], ['max', '▢', '최대화 / 복원'], ['close', '×', '닫기']]) {
      const b = document.createElement('button');
      b.className = 'win-btn'; b.textContent = text; b.title = label; b.setAttribute('aria-label', `${el.dataset.label} ${label}`);
      b.onclick = () => this[act === 'min' ? 'minimize' : act === 'max' ? 'maximize' : 'close'](id);
      title.append(b);
    }
    const body = document.createElement('div');
    body.className = 'win-body';
    body.append(...el.childNodes);
    el.append(title, body, ...WindowManager.DIRS.map(d => Object.assign(document.createElement('div'), { className: 'win-h win-h-' + d })));

    el.addEventListener('pointerdown', () => { if (this.focused !== id) this.focus(id); }, true);   // any press brings the window up (no relayout when it already is)
    title.ondblclick = e => { if (!e.target.closest('button')) this.maximize(id); };
    title.onpointerdown = e => this._drag(e, w, 'move', title);
    el.querySelectorAll('.win-h').forEach(h => { h.onpointerdown = e => this._drag(e, w, h.className.split('win-h-')[1], h); });

    for (const [host, cls] of [[toggles, 'wintoggle'], [tabs, 'tabbtn']]) {
      const b = document.createElement('button');
      b.className = cls; b.dataset.win = id; b.textContent = `${el.dataset.icon} ${host === tabs ? el.dataset.short ?? el.dataset.label : el.dataset.label}`;
      b.onclick = () => this.toggle(id, host === tabs);
      host.append(b);
    }
    this.wins.set(id, w);
  }

  /* ----- state changes ----- */
  focus(id) { const w = this.wins.get(id); w.z = ++this.z; this.focused = id; this.applyAll(false); }

  open(id) { const w = this.wins.get(id); w.open = true; w.min = false; this.active = id; this.focus(id); this.onChange(); }
  close(id) { this.wins.get(id).open = false; this.applyAll(); this.onChange(); }
  minimize(id) { const w = this.wins.get(id); w.min = !w.min; this.applyAll(); this.onChange(); }
  maximize(id) { const w = this.wins.get(id); w.max = !w.max; w.min = false; this.focus(id); this.onChange(); }

  // Header button: open/close. Phone tab: always show that window.
  toggle(id, fromTab) {
    const w = this.wins.get(id);
    if (this.mobile || fromTab) { this.open(id); return; }
    if (w.open && !w.min) this.close(id); else this.open(id);
  }

  resetLayout(notify = true) {
    const W = this.desk.clientWidth || 1200, H = this.desk.clientHeight || 700, g = 8;
    const pw = WindowManager.MIN_W, X = pw + 2 * g, RW = W - X - g;          // patterns panel on the left, the rest to its right
    const topH = Math.round(H * 0.30), midH = Math.round(H * 0.17), rackW = Math.round(RW * 0.62);
    const set = (id, x, y, w, h, open = true) => Object.assign(this.wins.get(id), { x, y, w, h, open, min: false, max: false });
    set('patterns', g, g, pw, H - 2 * g);
    set('rack', X, g, rackW, topH);
    set('synth', X + rackW + g, g, Math.max(WindowManager.MIN_W, RW - rackW - g), topH);
    set('playlist', X, topH + 2 * g, RW, midH);
    set('roll', X, topH + midH + 3 * g, RW, Math.max(220, H - topH - midH - 4 * g));
    set('project', Math.max(g, W - 360), topH + 2 * g, 350, 300, false);
    this._fit(); this.applyAll();
    if (notify) this.onChange();
  }

  /* ----- save / restore ----- */
  toJSON() {
    return { v: 2, wins: Object.fromEntries([...this.wins].map(([id, w]) => [id, { x: w.x, y: w.y, w: w.w, h: w.h, open: w.open, min: w.min, max: w.max }])) };
  }

  // Layout comes from disk: ignore unknown windows and non-numbers, then keep everything on screen.
  restore(s) {
    if (s?.v !== 2) return;                         // older layouts predate the patterns window
    for (const [id, v] of Object.entries(s?.wins ?? {})) {
      const w = this.wins.get(id);
      if (!w || !v) continue;
      for (const k of ['x', 'y', 'w', 'h']) if (Number.isFinite(v[k])) w[k] = v[k];
      for (const k of ['open', 'min', 'max']) if (typeof v[k] === 'boolean') w[k] = v[k];
    }
    this._fit(); this.applyAll();
  }

  /* ----- geometry ----- */
  _fit() {                                          // keep every window reachable inside the desk
    const W = this.desk.clientWidth, H = this.desk.clientHeight, { MIN_W, MIN_H, BAR } = WindowManager;
    if (!W || !H) return;
    for (const w of this.wins.values()) {
      w.w = clamp(w.w, MIN_W, Math.max(MIN_W, W)); w.h = clamp(w.h, MIN_H, Math.max(MIN_H, H));
      w.x = clamp(w.x, 40 - w.w, W - 40); w.y = clamp(w.y, 0, Math.max(0, H - BAR));
    }
  }

  applyAll(rerender = true) {
    const W = this.desk.clientWidth, H = this.desk.clientHeight;
    for (const w of this.wins.values()) {
      const { el, id } = w, s = el.style;
      el.hidden = this.mobile ? this.active !== id : !w.open;   // phone: exactly one window, whatever was closed on a bigger screen
      el.classList.toggle('min', w.min && !this.mobile);
      el.classList.toggle('max', w.max && !this.mobile);
      el.classList.toggle('focused', this.focused === id);
      s.zIndex = w.z;
      if (this.mobile) { s.left = s.top = s.width = s.height = ''; continue; }   // CSS makes it full screen
      const full = w.max;
      s.left = (full ? 0 : w.x) + 'px'; s.top = (full ? 0 : w.y) + 'px';
      s.width = (full ? W : w.w) + 'px'; s.height = (w.min ? WindowManager.BAR : full ? H : w.h) + 'px';
    }
    document.querySelectorAll('.wintoggle').forEach(b => { const w = this.wins.get(b.dataset.win); b.classList.toggle('on', w.open && !w.min); b.setAttribute('aria-pressed', w.open && !w.min); });
    document.querySelectorAll('.tabbtn').forEach(b => b.classList.toggle('on', b.dataset.win === this.active));
    document.body.dataset.tab = this.active;                // lets the phone CSS show the tool bar only on the piano roll and the playlist
    document.getElementById('actbar')?.classList.remove('fly');
  }

  // Move (dir 'move') or resize (dir = n/s/e/w combination) with the pointer.
  _drag(e, w, dir, handle) {
    if (this.mobile || e.button !== 0 || (w.max && dir === 'move') || (dir === 'move' && e.target.closest('button'))) return;
    if (w.max || w.min) { if (dir !== 'move') return; }
    e.preventDefault();
    const start = { x: w.x, y: w.y, w: w.w, h: w.h }, px = e.clientX, py = e.clientY;
    const { MIN_W, MIN_H } = WindowManager, W = this.desk.clientWidth, H = this.desk.clientHeight;
    handle.setPointerCapture(e.pointerId);
    const move = ev => {
      const dx = ev.clientX - px, dy = ev.clientY - py;
      if (dir === 'move') { w.x = start.x + dx; w.y = start.y + dy; }
      else {
        if (dir.includes('e')) w.w = Math.max(MIN_W, start.w + dx);
        if (dir.includes('s')) w.h = Math.max(MIN_H, start.h + dy);
        if (dir.includes('w')) { w.w = Math.max(MIN_W, start.w - dx); w.x = start.x + start.w - w.w; }
        if (dir.includes('n')) { w.h = Math.max(MIN_H, start.h - dy); w.y = start.y + start.h - w.h; }
      }
      w.x = clamp(w.x, 40 - w.w, W - 40); w.y = clamp(w.y, 0, Math.max(0, H - WindowManager.BAR));
      this.applyAll(false);
    };
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); this.onChange(); };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  }
}
