'use strict';
// Shared constants. Change the pattern size or pitch range here only.
// Touch screens get bigger targets: taller piano rows, a wider note-resize edge, taller playlist rows.
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const BUILD = '20261220e';                  // keep equal to the ?v= on the script tags in index.html; shown in the Project window
const CFG = {
  COARSE,
  EDGE: COARSE ? 9 : 5,             // px at a note's right end that grabs the resize handle
  LEN: 64,                          // shortest pattern, in 16th-note steps (4 bars); patterns grow with their notes
  MAX_BARS: 64,                     // longest pattern (bars)
  LO: 24, HI: 107,                  // piano roll pitch range (C2..B8 in FL naming, MIDI 60 = C5)
  RH: COARSE ? 20 : 12,             // piano roll row height in px
  KEYW: 52,                         // piano keyboard width in px
  ROWS: 6, BARS: 32,                // playlist: tracks, and its minimum length in bars (it grows with the clips, up to MAX_PL_BARS)
  MAX_PL_BARS: 256,
  DRUMS: ['Kick', 'Snare', 'HiHat', 'Clap'],
  DRUM_NOTE: [36, 38, 42, 39],      // General MIDI drum notes, used on export
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// Colour per channel / pattern (stable, from its id) and FL-style note names (MIDI 60 = C5).
// per sample / drum channel: the part of the audio that plays (fractions of its length), an optional loop (loopLen in seconds), a pitch offset (semi + cents, optionally keeping the speed) and an ADSR envelope
const newSample = () => ({ start: 0, end: 1, loop: false, loopStart: 0, loopLen: 0.01, snap: false, semi: 0, cents: 0, keep: false, env: { on: false, A: 0.005, D: 0.2, S: 0.7, R: 0.2 } });
// Zoom helpers shared by the piano roll and the playlist.
// A mouse wheel notch (|delta| ~100) zooms ~13%, a trackpad pinch (tiny deltas) stays smooth.
const wheelFactor = e => { const d = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 33 : 1); return Math.exp(-d * (Math.abs(d) >= 50 ? 0.0012 : 0.01)); };
// Two-finger pinch: fingers side by side zoom only the horizontal axis, one above the other only the vertical axis, diagonal = both.
const pinchAxis = (a, b) => { const ang = Math.atan2(Math.abs(a.y - b.y), Math.abs(a.x - b.x)) * 180 / Math.PI; return ang < 30 ? 'x' : ang > 60 ? 'y' : 'xy'; };
const hueOf = id => (id * 67) % 360;
const chHue = ch => ch?.hue ?? hueOf(ch?.id ?? 1);   // a channel's colour: picked by the user, else derived from its id
const hueToHex = h => {                              // hsl(h, 65%, 48%) as #rrggbb, for the colour picker
  const a = 0.65 * 0.48, f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (0.48 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return '#' + f(0) + f(8) + f(4);
};
const hexToHue = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round(h * 60) % 360;
};
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = p => NOTE_NAMES[p % 12] + Math.floor(p / 12);
