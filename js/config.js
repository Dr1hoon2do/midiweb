'use strict';
// Shared constants. Change the pattern size or pitch range here only.
// Touch screens get bigger targets: taller piano rows, a wider note-resize edge, taller playlist rows.
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const BUILD = '20261210d';                  // keep equal to the ?v= on the script tags in index.html; shown in the Project window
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
const hueOf = id => (id * 67) % 360;
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = p => NOTE_NAMES[p % 12] + Math.floor(p / 12);
