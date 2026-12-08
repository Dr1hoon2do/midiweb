'use strict';
// Shared constants. Change the pattern size or pitch range here only.
const CFG = {
  LEN: 64,                          // pattern length in 16th-note steps (4 bars)
  LO: 36, HI: 83,                   // piano roll pitch range (C3..B6 in FL naming, MIDI 60 = C5)
  RH: 12,                           // piano roll row height in px
  KEYW: 64,                         // piano keyboard width in px
  ROWS: 6, BARS: 32,                // playlist: tracks and length in bars (a pattern clip is LEN/16 = 4 bars)
  DRUMS: ['Kick', 'Snare', 'HiHat', 'Clap'],
  DRUM_NOTE: [36, 38, 42, 39],      // General MIDI drum notes, used on export
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
