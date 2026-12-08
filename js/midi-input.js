'use strict';
// Plays a connected MIDI keyboard (Web MIDI API) through the selected channel. Not recorded into the pattern.
class MidiInput {
  constructor(engine, project, statusEl) {
    this.engine = engine; this.project = project; this.status = statusEl;
    this.held = new Map();                           // pitch -> release fn (synth channels)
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
    const ch = this.project.channel(this.project.selChannel);
    if (!ch) return;
    const on = (status & 0xf0) === 0x90 && vel > 0, off = (status & 0xf0) === 0x80 || ((status & 0xf0) === 0x90 && vel === 0);
    const now = this.engine.now;
    if (ch.type !== 'synth') { if (on) this.engine.play(ch, { p: pitch, v: vel }, now, 0.25); return; }   // drums/samples: one-shot
    this.held.get(pitch)?.(now);                     // retrigger or release the previous voice of this pitch
    if (on) this.held.set(pitch, this.engine.voice(pitch, vel / 127 * ch.vol, now, ch.synth));
    else if (off) this.held.delete(pitch);
  }
}
