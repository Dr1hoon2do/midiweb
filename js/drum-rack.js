'use strict';
// 16-step drum grid (DOM buttons). Edits project.grid in place.
class DrumRack {
  constructor(container, grid, engine) {
    this.grid = grid; this.engine = engine; this.cur = -1;
    this.btns = CFG.DRUMS.map((name, k) => {
      const row = document.createElement('div');
      row.className = 'drumrow';
      const label = document.createElement('b');
      label.textContent = name;
      row.append(label);
      const btns = grid[k].map((_, i) => {
        const b = document.createElement('button');
        b.className = 'st' + (i % 4 === 0 ? ' q' : '');
        b.setAttribute('aria-label', `${name} step ${i + 1}`);
        b.onclick = () => this._toggle(k, i, b);
        row.append(b);
        return b;
      });
      container.append(row);
      return btns;
    });
  }

  _toggle(k, i, b) {
    this.grid[k][i] = !this.grid[k][i];
    b.classList.toggle('on', this.grid[k][i]);
    if (this.grid[k][i]) { this.engine.resume(); this.engine.drum(k, this.engine.now); }
  }

  // Redraw buttons after grid was replaced from outside (project load).
  sync() { this.btns.forEach((r, k) => r.forEach((b, i) => b.classList.toggle('on', this.grid[k][i]))); }

  // Highlight the playing column (0-15), or -1 for none.
  highlight(col) {
    if (col === this.cur) return;
    this.btns.forEach(r => { r[this.cur]?.classList.remove('cur'); r[col]?.classList.add('cur'); });
    this.cur = col;
  }
}
