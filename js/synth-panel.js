'use strict';
// Wave + ADSR controls bound to the selected synth channel.
class SynthPanel {
  static KEYS = { wave: 'wave', a: 'A', d: 'D', s: 'S', r: 'R' };   // input id -> channel.synth key

  constructor(project, root) {
    this.project = project; this.root = root;
    for (const id in SynthPanel.KEYS) $(id).oninput = e => {
      const ch = this._synth();
      if (ch) ch.synth[SynthPanel.KEYS[id]] = id === 'wave' ? e.target.value : +e.target.value;
      this.draw();
    };
    this.draw();
  }

  // ADSR envelope y={A,D,S,R} on canvas c (also used by the sample panel). Segment widths grow with the square root of their time,
  // so a 10 ms attack is still visible next to a 1 s decay.
  static drawEnv(c, y, on = true) {
    const g = c.getContext('2d'), W = c.width, H = c.height, m = 10;
    g.fillStyle = '#1b1f23'; g.fillRect(0, 0, W, H); g.fillStyle = '#14181b'; g.fillRect(0, H / 2, W, 1);
    if (!y) return;
    g.globalAlpha = on ? 1 : 0.35; g.strokeStyle = '#ff9a2e'; g.lineWidth = 3; g.lineJoin = 'round';
    const seg = [Math.sqrt(y.A / 1), Math.sqrt(y.D / 1), 0.55, Math.sqrt(y.R / 2)], sum = seg.reduce((a, b) => a + b), px = W - 2 * m;
    const xs = [0]; for (const s of seg) xs.push(xs.at(-1) + s / sum * px);
    const top = m, bot = H - m, py = v => bot - v * (bot - top);
    const pts = [[m, bot], [m + xs[1], top], [m + xs[2], py(y.S)], [m + xs[3], py(y.S)], [m + xs[4], bot]];
    g.beginPath(); pts.forEach(([x, yy], i) => i ? g.lineTo(x, yy) : g.moveTo(x, yy));
    g.lineTo(pts[4][0], bot); g.closePath(); g.fillStyle = 'rgba(255,154,46,.25)'; g.fill();
    g.beginPath(); pts.forEach(([x, yy], i) => i ? g.lineTo(x, yy) : g.moveTo(x, yy)); g.stroke();
    g.fillStyle = '#fff'; for (const [x, yy] of pts.slice(1, 4)) { g.beginPath(); g.arc(x, yy, 4, 0, 7); g.fill(); }
    g.globalAlpha = 1;
  }

  // Waveform (two cycles) and the ADSR envelope of the selected synth, drawn like FL Studio's channel settings.
  draw() {
    const y = this._synth()?.synth, orange = '#ff9a2e', grid = '#14181b';
    for (const cv of [$('wavegraph'), $('envgraph')]) {
      const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      g.fillStyle = '#1b1f23'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = grid; g.fillRect(0, cv.height / 2, cv.width, 1);
    }
    if (!y) return;
    let c = $('wavegraph'), g = c.getContext('2d'), W = c.width, H = c.height, m = 10;
    g.strokeStyle = orange; g.lineWidth = 3; g.lineJoin = 'round'; g.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const ph = (x / W * 2) % 1;                      // two cycles across the width
      const v = y.wave === 'sine' ? Math.sin(ph * 2 * Math.PI) : y.wave === 'square' ? (ph < .5 ? 1 : -1)
        : y.wave === 'triangle' ? 1 - 4 * Math.abs(ph - .5) : 2 * ph - 1;   // sawtooth: rises from -1 to +1
      const yy = H / 2 - v * (H / 2 - m);
      x ? g.lineTo(x, yy) : g.moveTo(x, yy);
    }
    g.stroke();
    SynthPanel.drawEnv($('envgraph'), y);
  }

  _synth() { const ch = this.project.channel(this.project.selChannel); return ch?.type === 'synth' ? ch : null; }

  // Call when the selection changes or a project loads.
  load() {
    const ch = this._synth();
    this.root.classList.toggle('off', !ch);
    for (const id in SynthPanel.KEYS) { $(id).disabled = !ch; if (ch) $(id).value = ch.synth[SynthPanel.KEYS[id]]; }
    this.draw();
  }
}
