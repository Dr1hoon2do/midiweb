// run: node tests/pitch.test.js   wsolaShift keeps the length and moves the pitch by the ratio.
const { wsolaShift } = require('../js/pitch-shift.js'), assert = require('assert');
const sr = 44100, N = sr, sine = Float32Array.from({ length: N }, (_, i) => Math.sin(2 * Math.PI * 440 * i / sr));
const freq = y => { let z = 0; for (let i = 1; i < y.length; i++) if (y[i - 1] < 0 && y[i] >= 0) z++; return z * sr / y.length; };
for (const [semis, want] of [[12, 880], [-12, 220], [7, 440 * 2 ** (7 / 12)], [-24, 110], [24, 1760]]) {
  const [y] = wsolaShift([sine], semis), rms = Math.sqrt(y.reduce((a, v) => a + v * v, 0) / y.length);
  assert.equal(y.length, N); assert.ok(Math.abs(freq(y) - want) / want < 0.03, `${semis}: ${freq(y)} vs ${want}`); assert.ok(rms > 0.5 && rms < 0.9, 'level kept ' + rms);
}
// a click at the start keeps its attack (the first frame is not faded in)
const click = new Float32Array(N); click[10] = 1; assert.ok(Math.abs(wsolaShift([click], 5)[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0)) > 0.3, 'transient survives');
console.log('pitch shift OK');
