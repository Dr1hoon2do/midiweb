'use strict';
// Wave + ADSR controls bound to the selected synth channel.
class SynthPanel {
  static KEYS = { wave: 'wave', a: 'A', d: 'D', s: 'S', r: 'R' };   // input id -> channel.synth key

  constructor(project, root) {
    this.project = project; this.root = root;
    for (const id in SynthPanel.KEYS) $(id).oninput = e => {
      const ch = this._synth();
      if (ch) ch.synth[SynthPanel.KEYS[id]] = id === 'wave' ? e.target.value : +e.target.value;
    };
  }

  _synth() { const ch = this.project.channel(this.project.selChannel); return ch?.type === 'synth' ? ch : null; }

  // Call when the selection changes or a project loads.
  load() {
    const ch = this._synth();
    this.root.classList.toggle('off', !ch);
    for (const id in SynthPanel.KEYS) { $(id).disabled = !ch; if (ch) $(id).value = ch.synth[SynthPanel.KEYS[id]]; }
  }
}
