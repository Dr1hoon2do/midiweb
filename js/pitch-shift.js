'use strict';
// Pitch shift that keeps the duration: WSOLA time-stretch by the pitch ratio, then resample back to the original length.
// shortcut: plain (not normalised) correlation and linear resampling, so it is rough beyond about ±12 semitones; the engine stops using it past ±24.
function wsolaShift(chs, semis, F = 1024, D = 256) {
  const r = 2 ** (semis / 12), N = chs[0].length, Hs = F >> 1, M = Math.ceil(N * r);
  const win = Float32Array.from({ length: F }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / F));
  const st = chs.map(() => new Float32Array(M + F));
  const x0 = chs[0], clampPos = p => Math.max(0, Math.min(N - F, p));
  let prev = 0;
  for (let k = 0; k * Hs < M; k++) {
    const nominal = Math.round(k * Hs / r);
    let pos = clampPos(nominal);
    if (k > 0) {
      const ref = prev + Hs;                          // where the previous frame would have continued
      if (ref + F <= N) {
        let best = -Infinity;
        for (let c = Math.max(0, nominal - D); c <= Math.min(N - F, nominal + D); c++) {
          let s = 0;
          for (let i = 0; i < F; i += 2) s += x0[ref + i] * x0[c + i];
          if (s > best) { best = s; pos = c; }
        }
      }
    }
    const o = k * Hs;
    chs.forEach((x, ci) => {
      const out = st[ci];
      for (let i = 0; i < F && o + i < out.length; i++) out[o + i] += (k === 0 && i < Hs ? 1 : win[i]) * (pos + i < N ? x[pos + i] : 0);   // frame 0 keeps its attack un-faded
    });
    prev = pos;
  }
  return st.map(s => {                                // resample by r: same length as the input, pitch × r
    const y = new Float32Array(N);
    for (let i = 0; i < N; i++) { const p = i * r, j = Math.floor(p), f = p - j; y[i] = (s[j] || 0) * (1 - f) + (s[j + 1] || 0) * f; }
    return y;
  });
}
if (typeof module !== 'undefined') module.exports = { wsolaShift };
