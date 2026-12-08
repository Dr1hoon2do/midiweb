'use strict';
// Standard MIDI File writer (format 0, 480 PPQ, so one 16th step = 120 ticks).
class MidiFile {
  static TICKS_PER_STEP = 120;

  // Variable-length quantity used for MIDI delta times.
  static vlq(n) { const b = [n & 127]; while (n >>= 7) b.unshift(n & 127 | 128); return b; }

  // project = {notes, grid}; returns Uint8Array of a .mid file.
  static encode(project, bpm) {
    const T = MidiFile.TICKS_PER_STEP, ev = [];
    const add = (tick, order, bytes) => ev.push({ tick, order, bytes });
    for (const n of project.notes) {
      const a = Math.round(n.t * T);
      add(a, 1, [0x90, n.p, n.v]);
      add(a + Math.max(1, Math.round(n.d * T)), 0, [0x80, n.p, 0]);
    }
    project.grid.forEach((row, k) => row.forEach((on, i) => {
      if (on) for (let s = i; s < CFG.LEN; s += 16) {   // 16-step drum pattern repeats over the whole loop, channel 10
        add(s * T, 1, [0x99, CFG.DRUM_NOTE[k], 100]);
        add(s * T + T / 2, 0, [0x89, CFG.DRUM_NOTE[k], 0]);
      }
    }));
    ev.sort((x, y) => x.tick - y.tick || x.order - y.order);   // note-offs before note-ons on the same tick

    const us = Math.round(6e7 / bpm);                   // microseconds per quarter note
    const body = [0, 0xFF, 0x51, 3, us >> 16 & 255, us >> 8 & 255, us & 255];
    let last = 0;
    for (const e of ev) { body.push(...MidiFile.vlq(e.tick - last), ...e.bytes); last = e.tick; }
    body.push(0, 0xFF, 0x2F, 0);
    const L = body.length;
    return new Uint8Array([
      0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 480 >> 8, 480 & 255,      // MThd: format 0, 1 track, 480 PPQ
      0x4D, 0x54, 0x72, 0x6B, L >>> 24, L >> 16 & 255, L >> 8 & 255, L & 255,   // MTrk + length
      ...body]);
  }

  static download(project, bpm, filename = 'pattern.mid') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([MidiFile.encode(project, bpm)], { type: 'audio/midi' }));
    a.download = filename; a.click();
    URL.revokeObjectURL(a.href);
  }
}
