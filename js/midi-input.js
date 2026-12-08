'use strict';
// Plays a connected MIDI keyboard (Web MIDI API) through the synth. Not recorded into the pattern.
class MidiInput {
  constructor(engine, statusEl) {
    this.engine = engine; this.status = statusEl;
    this.held = new Map();                           // pitch -> release fn
    if (!navigator.requestMIDIAccess) {
      statusEl.textContent = 'MIDI 키보드: 이 브라우저는 Web MIDI 미지원 (Chrome/Edge 사용)';
      return;
    }
    statusEl.textContent = 'MIDI 키보드: 확인 중…';
    navigator.requestMIDIAccess().then(
      acc => { acc.onstatechange = () => this._attach(acc); this._attach(acc); },
      () => { statusEl.textContent = 'MIDI 키보드: 권한 거부됨'; });
  }

  _attach(acc) {
    acc.inputs.forEach(i => i.onmidimessage = m => this._onMessage(m));
    this.status.textContent = `MIDI 키보드: ${acc.inputs.size}개 연결됨`;
  }

  _onMessage({ data: [status, pitch, vel] }) {
    const cmd = status & 0xf0, now = this.engine.now;
    this.held.get(pitch)?.(now);                     // retrigger or release the previous voice of this pitch
    if (cmd === 0x90 && vel > 0) this.held.set(pitch, this.engine.voice(pitch, vel / 127, now));
    else if (cmd === 0x80 || cmd === 0x90) this.held.delete(pitch);
  }
}
