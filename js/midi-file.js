'use strict';
// Standard MIDI File writer: format 1, 480 PPQ (one 16th step = 120 ticks), a tempo track plus one track per channel.
// Exports what the current play mode plays: the selected pattern, or the whole playlist in song mode.
class MidiFile {
  static TICKS_PER_STEP = 120;

  // Variable-length quantity used for MIDI delta times.
  static vlq(n) { const b = [n & 127]; while (n >>= 7) b.unshift(n & 127 | 128); return b; }

  static _chunk(tag, body) {
    const L = body.length;
    return [...tag].map(c => c.charCodeAt(0)).concat([L >>> 24, L >> 16 & 255, L >> 8 & 255, L & 255], body);
  }

  static encode(project) {
    const T = MidiFile.TICKS_PER_STEP, segs = project.segments();
    const us = Math.round(6e7 / project.bpm);                   // microseconds per quarter note
    const tempo = MidiFile._chunk('MTrk', [0, 0xFF, 0x51, 3, us >> 16 & 255, us >> 8 & 255, us & 255, 0, 0xFF, 0x2F, 0]);
    let melodic = 0;
    const tracks = project.channels.map(ch => {
      let midiCh = 9;                                           // drums share channel 10 (index 9)
      if (ch.type !== 'drum') { const m = melodic++; midiCh = Math.min(m < 9 ? m : m + 1, 15); }   // others skip it (shortcut: 16+ instruments share channel 16)
      const ev = [];
      for (const { pattern, off } of segs) for (const n of pattern.notes[ch.id] ?? []) {
        const a = Math.round((off + n.t) * T), pitch = ch.type === 'drum' ? CFG.DRUM_NOTE[ch.kind] : n.p;
        ev.push({ tick: a, order: 1, bytes: [0x90 | midiCh, pitch, n.v] },
          { tick: a + Math.max(1, Math.round(n.d * T)), order: 0, bytes: [0x80 | midiCh, pitch, 0] });
      }
      ev.sort((x, y) => x.tick - y.tick || x.order - y.order);  // note-offs before note-ons on the same tick
      const name = [...new TextEncoder().encode(ch.name)];
      const body = [0, 0xFF, 3, ...MidiFile.vlq(name.length), ...name];
      let last = 0;
      for (const e of ev) { body.push(...MidiFile.vlq(e.tick - last), ...e.bytes); last = e.tick; }
      body.push(0, 0xFF, 0x2F, 0);
      return MidiFile._chunk('MTrk', body);
    });
    const n = tracks.length + 1;
    return new Uint8Array([0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, n >> 8, n & 255, 480 >> 8, 480 & 255,
      ...tempo, ...tracks.flat()]);
  }

  static download(project, filename = 'pattern.mid') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([MidiFile.encode(project)], { type: 'audio/midi' }));
    a.download = filename; a.click();
    URL.revokeObjectURL(a.href);
  }
}
