'use strict';
// The whole document: channels (instruments), patterns (notes per channel) and the playlist.
// Pure data + rules, no DOM/audio, so it can be saved, validated and tested on its own.
//   channel: {id, type:'synth'|'drum'|'sample', name, vol 0..1, gain 0..3, pan -1..1, mute, + synth{wave,A,D,S,R} | kind | sampleId,gate}
//   pattern: {id, name, notes:{[channelId]: [{p, t, d, v}]}}   p pitch, t start / d length in 16th steps, v velocity
//   playlist clip: {pattern: patternId, row, bar}               a clip is as long as its pattern (patternBars)
//   A pattern's length is not stored: it is its last note's end rounded up to whole bars (at least 4).
class Project {
  static WAVES = ['sawtooth', 'square', 'triangle', 'sine'];

  constructor() { this.reset(); }

  reset() {
    this.bpm = 120; this.nextId = 1; this.mode = 'pattern';
    this.channels = []; this.patterns = []; this.playlist = [];
    const syn = this.addChannel('synth');
    CFG.DRUMS.forEach((_, kind) => this.addChannel('drum', { kind }));
    const pat = this.addPattern();
    this.playlist.push({ pattern: pat.id, row: 0, bar: 0 });
    this.selChannel = syn.id; this.selPattern = pat.id;
  }

  /* ----- lookups ----- */
  channel(id) { return this.channels.find(c => c.id === id); }
  pattern(id) { return this.patterns.find(p => p.id === id); }
  notes(patId, chId) { return (this.pattern(patId).notes[chId] ??= []); }   // creates the list on first edit

  /* ----- channels ----- */
  addChannel(type, props = {}) {
    const ch = { id: this.nextId++, type, name: props.name || type, vol: 1, gain: 1, pan: 0, mute: false };
    if (type === 'synth') { ch.name = props.name || 'Synth'; ch.synth = { wave: 'sawtooth', A: 0.01, D: 0.15, S: 0.6, R: 0.2 }; }
    else if (type === 'drum') { ch.kind = props.kind; ch.name = CFG.DRUMS[props.kind]; ch.sample = newSample(); }
    else { ch.sampleId = props.sampleId; ch.gate = false; ch.sample = newSample(); }
    this.channels.push(ch);
    return ch;
  }

  removeChannel(id) {
    this.channels = this.channels.filter(c => c.id !== id);
    this.patterns.forEach(p => delete p.notes[id]);
    if (this.selChannel === id) this.selChannel = this.channels[0]?.id ?? null;
  }

  /* ----- patterns ----- */
  addPattern() {
    const p = { id: this.nextId++, name: 'Pattern ' + (this.patterns.length + 1), notes: {} };
    this.patterns.push(p);
    return p;
  }

  clonePattern(id) {
    const src = this.pattern(id), p = this.addPattern();
    p.name = src.name + ' copy';
    for (const k in src.notes) p.notes[k] = src.notes[k].map(n => ({ ...n }));
    return p;
  }

  removePattern(id) {                               // the last pattern can't be removed
    if (this.patterns.length <= 1) return false;
    this.patterns = this.patterns.filter(p => p.id !== id);
    this.playlist = this.playlist.filter(c => c.pattern !== id);
    if (this.selPattern === id) this.selPattern = this.patterns[0].id;
    return true;
  }

  /* ----- playlist / playback ----- */
  // Length of a pattern in bars: where its notes end, rounded up to a bar, never below the default 4 bars.
  patternBars(id = this.selPattern) {
    let end = 0;
    for (const list of Object.values(this.pattern(id)?.notes ?? {})) for (const n of list) end = Math.max(end, n.t + n.d);
    return Math.max(CFG.LEN / 16, Math.ceil(end / 16));
  }

  // Can `clip` (or, for a new one, a clip of pattern `pat`) sit at bar/row without leaving the playlist or overlapping another clip?
  canPlace(clip, bar, row, pat = clip?.pattern ?? this.selPattern) {
    const len = this.patternBars(pat);
    return row >= 0 && row < CFG.ROWS && bar >= 0 && bar + len <= CFG.MAX_PL_BARS &&
      !this.playlist.some(c => c !== clip && c.row === row && c.bar < bar + len && bar < c.bar + this.patternBars(c.pattern));
  }
  get songBars() { return Math.max(CFG.LEN / 16, ...this.playlist.map(c => c.bar + this.patternBars(c.pattern))); }
  viewBars = 0;   // bars the user has scrolled into (not saved)
  get playlistBars() { return Math.min(CFG.MAX_PL_BARS, Math.max(CFG.BARS, this.songBars + 8, this.viewBars | 0)); }   // the timeline always has room to go on
  loopSteps() { return (this.mode === 'song' ? this.songBars : this.patternBars()) * 16; }

  // Patterns sounding at a global step, with the step inside that pattern.
  activeAt(step) {
    if (this.mode !== 'song') return [{ pattern: this.pattern(this.selPattern), local: step }];
    return this.playlist.filter(c => step >= c.bar * 16 && step < (c.bar + this.patternBars(c.pattern)) * 16)
      .map(c => ({ pattern: this.pattern(c.pattern), local: step - c.bar * 16 }));
  }
  // Same thing as a list for export: [{pattern, off}] with off in steps.
  segments() {
    if (this.mode !== 'song') return [{ pattern: this.pattern(this.selPattern), off: 0 }];
    return [...this.playlist].sort((a, b) => a.bar - b.bar).map(c => ({ pattern: this.pattern(c.pattern), off: c.bar * 16 }));
  }

  /* ----- save / load ----- */
  // live = true: skip the deep copy (the caller only stringifies it, e.g. undo snapshots)
  toJSON(live = false) {
    // notes() creates empty lists lazily just by being read; leave them out so reading never looks like an edit
    const patterns = this.patterns.map(p => ({ ...p, notes: Object.fromEntries(Object.entries(p.notes).filter(([, a]) => a.length)) }));
    const doc = { v: 2, bpm: this.bpm, channels: this.channels, patterns, playlist: this.playlist };
    return live ? doc : JSON.parse(JSON.stringify(doc));
  }

  // Replaces this project's content. Input comes from disk, so everything is validated and clamped.
  load(s) {
    if (s?.v !== 2) s = Project.migrate(s ?? {});
    const num = (v, a, b, d) => { const x = +v; return Number.isFinite(x) ? clamp(x, a, b) : d; };
    const rawIds = [...(s.channels ?? []), ...(s.patterns ?? [])].map(x => x?.id).filter(Number.isInteger);
    this.nextId = Math.max(0, ...rawIds) + 1;
    const used = new Set(), uid = v => { const i = Number.isInteger(v) && v > 0 && !used.has(v) ? v : this.nextId++; used.add(i); return i; };
    const cleanNotes = a => (Array.isArray(a) ? a : [])
      .filter(n => [n?.p, n?.t, n?.d, n?.v].every(Number.isFinite))
      .map(n => { const max = CFG.MAX_BARS * 16, t = clamp(n.t, 0, max - 0.5); return { p: clamp(Math.round(n.p), CFG.LO, CFG.HI), t, d: clamp(n.d, 0.5, max - t), v: clamp(Math.round(n.v), 1, 127) }; });

    this.bpm = num(s.bpm, 30, 300, 120);
    this.mode = 'pattern';
    this.channels = []; this.patterns = []; this.playlist = [];
    const chMap = new Map(), patMap = new Map();
    for (const c of Array.isArray(s.channels) ? s.channels : []) {
      if (!['synth', 'drum', 'sample'].includes(c?.type)) continue;
      const ch = { id: uid(c.id), type: c.type, name: String(c.name || c.type).slice(0, 40), vol: num(c.vol, 0, 1, 1), gain: num(c.gain, 0, 3, 1), pan: num(c.pan, -1, 1, 0), mute: !!c.mute };
      if (Number.isFinite(c.hue)) ch.hue = ((Math.round(c.hue) % 360) + 360) % 360;
      if (c.type === 'synth') {
        const y = c.synth ?? {};
        ch.synth = { wave: Project.WAVES.includes(y.wave) ? y.wave : 'sawtooth', A: num(y.A, 0.001, 1, 0.01), D: num(y.D, 0.01, 1, 0.15), S: num(y.S, 0, 1, 0.6), R: num(y.R, 0.01, 2, 0.2) };
      } else if (c.type === 'drum') ch.kind = Math.round(num(c.kind, 0, CFG.DRUMS.length - 1, 0));
      else { ch.sampleId = String(c.sampleId ?? ''); ch.gate = !!c.gate; }
      if (c.type !== 'synth') {                       // audio settings of sample and drum channels
        const y = c.sample ?? {}, e = y.env ?? {}, d = newSample(), st = num(y.start, 0, 0.999, 0);
        ch.sample = { start: st, end: num(y.end, st + 0.001, 1, 1), loop: !!y.loop, snap: !!y.snap, loopStart: num(y.loopStart, 0, 1, 0), loopLen: num(y.loopLen, 0.0002, 4, d.loopLen), semi: Math.round(num(y.semi, -72, 72, 0)), keep: !!y.keep, cents: Math.round(num(y.cents, -100, 100, 0)),
          env: { on: !!e.on, A: num(e.A, 0.001, 2, d.env.A), D: num(e.D, 0.01, 2, d.env.D), S: num(e.S, 0, 1, d.env.S), R: num(e.R, 0.01, 3, d.env.R) } };
      }
      if (!chMap.has(c.id)) chMap.set(c.id, ch.id);   // duplicate ids in bad data: first one wins
      this.channels.push(ch);
    }
    for (const p of Array.isArray(s.patterns) ? s.patterns : []) {
      const pat = { id: uid(p?.id), name: String(p?.name || 'Pattern').slice(0, 40), notes: {} };
      for (const k in p?.notes ?? {}) if (chMap.has(+k)) pat.notes[chMap.get(+k)] = cleanNotes(p.notes[k]);
      if (!patMap.has(p?.id)) patMap.set(p?.id, pat.id);
      this.patterns.push(pat);
    }
    if (!this.patterns.length) this.addPattern();
    for (const c of Array.isArray(s.playlist) ? s.playlist : []) {
      const clip = { pattern: patMap.get(c?.pattern), row: Math.round(num(c?.row, 0, CFG.ROWS - 1, 0)), bar: Math.round(num(c?.bar, 0, CFG.MAX_PL_BARS - 1, 0)) };
      if (clip.pattern != null && this.canPlace(null, clip.bar, clip.row, clip.pattern)) this.playlist.push(clip);
    }
    this.selChannel = this.channels[0]?.id ?? null;
    this.selPattern = this.patterns[0].id;
  }

  // v1 (single pattern: synth notes + 16-step drum grid) -> v2. The 16-step grid repeats over the whole pattern.
  static migrate(o) {
    const y = o.synth ?? {};
    const channels = [{ id: 1, type: 'synth', name: 'Synth', synth: { wave: y.wave, A: y.a, D: y.d, S: y.s, R: y.r } },
      ...CFG.DRUMS.map((name, kind) => ({ id: 2 + kind, type: 'drum', kind, name }))];
    const notes = { 1: o.notes };
    CFG.DRUMS.forEach((_, k) => {
      notes[2 + k] = [];
      (o.grid?.[k] ?? []).forEach((on, i) => { if (on) for (let t = i; t < CFG.LEN; t += 16) notes[2 + k].push({ p: 60, t, d: 1, v: 100 }); });
    });
    return { v: 2, bpm: o.bpm, channels, patterns: [{ id: 100, name: 'Pattern 1', notes }], playlist: [{ pattern: 100, row: 0, bar: 0 }] };
  }
}
