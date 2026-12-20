'use strict';
// Renders the project (the current PAT / SONG loop, once) to a 16-bit stereo .wav, faster than real time.
class WavFile {
  static RATE = 44100;
  static TAIL = 3;                                  // seconds after the last step so releases and drum tails aren't cut

  // live = the playing AudioEngine (its decoded samples are reused). Resolves to a Blob.
  static async render(project, live) {
    const steps = project.loopSteps(), sd = 60 / project.bpm / 4, secs = steps * sd + WavFile.TAIL;
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Ctx(2, Math.ceil(secs * WavFile.RATE), WavFile.RATE), engine = new AudioEngine(ctx);
    engine.maxVoices = Infinity;                    // 'ended' events only fire after rendering, so the live-voice count can't be used
    engine.buffers = live.buffers; engine.shiftCache = live.shiftCache; engine.syncShift = true;
    for (let s = 0; s < steps; s++) Scheduler.playStep(engine, project, s, s * sd);
    return WavFile.encode(await ctx.startRendering());
  }

  // AudioBuffer -> RIFF/WAVE blob (16-bit PCM, interleaved; clips beyond full scale).
  static encode(buf) {
    const ch = buf.numberOfChannels, n = buf.length, data = n * ch * 2, v = new DataView(new ArrayBuffer(44 + data));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + data, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, ch, true); v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, data, true);
    const chans = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
    for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 2) { const x = Math.max(-1, Math.min(1, chans[c][i])); v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    return new Blob([v], { type: 'audio/wav' });
  }

  static async download(project, live, name = 'midiweb') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await WavFile.render(project, live)); a.download = name.replace(/[^\w\-가-힣 ]/g, '_') + '.wav';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
}
