// run: node tests/midi.test.js   Exports a project to .mid bytes and parses them back.
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = ['config', 'project', 'midi-file'].map(f => fs.readFileSync(__dirname + '/../js/' + f + '.js', 'utf8')).join('\n') + ';this.Project=Project;this.MidiFile=MidiFile;this.CFG=CFG;';
const c = { TextEncoder }; vm.createContext(c); vm.runInContext(src, c);
const { Project, MidiFile, CFG } = c;

// Minimal SMF reader -> {format, ntrks, ppq, tracks:[{name, notes:[{tick, ch, pitch, vel, on}]}]}
function parse(b) {
  const u32 = i => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0, tag = i => String.fromCharCode(...b.slice(i, i + 4));
  assert.equal(tag(0), 'MThd'); const out = { format: b[9], ntrks: b[11], ppq: b[12] << 8 | b[13], tracks: [] };
  let i = 14;
  for (let t = 0; t < out.ntrks; t++) {
    assert.equal(tag(i), 'MTrk'); const end = i + 8 + u32(i + 4); i += 8;
    const tr = { name: '', notes: [], tempo: null }; let tick = 0;
    while (i < end) {
      let d = 0; do { d = d << 7 | b[i] & 127; } while (b[i++] & 128); tick += d;
      if (b[i] === 0xFF) {
        const type = b[i + 1], len = b[i + 2]; const data = b.slice(i + 3, i + 3 + len);
        if (type === 3) tr.name = new TextDecoder().decode(data);
        if (type === 0x51) tr.tempo = data[0] << 16 | data[1] << 8 | data[2];
        i += 3 + len;
      } else { const st = b[i] & 0xf0; tr.notes.push({ tick, ch: b[i] & 15, pitch: b[i + 1], vel: b[i + 2], on: st === 0x90 }); i += 3; }
    }
    assert.equal(i, end, 'track length matches'); out.tracks.push(tr);
  }
  assert.equal(i, b.length, 'no trailing bytes'); return out;
}

const p = new Project();                       // Synth + 4 drums, Pattern 1 clip at bar 0
const [syn, kick] = p.channels, pat1 = p.patterns[0];
p.notes(pat1.id, syn.id).push({ p: 60, t: 0, d: 2, v: 100 }, { p: 64, t: 4, d: 1, v: 80 });
p.notes(pat1.id, kick.id).push({ p: 60, t: 0, d: 1, v: 110 });
const pat2 = p.addPattern(); p.notes(pat2.id, syn.id).push({ p: 67, t: 8, d: 4, v: 90 });
p.playlist.push({ pattern: pat2.id, row: 0, bar: 8 });   // bar 8 = step 128

// pattern mode: only the selected pattern
let m = parse(MidiFile.encode(p));
assert.equal(m.format, 1); assert.equal(m.ppq, 480); assert.equal(m.ntrks, 1 + p.channels.length);
assert.equal(m.tracks[0].tempo, 500000);                                   // 120 bpm
assert.deepEqual(m.tracks[1].notes.filter(n => n.on).map(n => [n.tick, n.pitch]), [[0, 60], [480, 64]]);
assert.equal(m.tracks[1].notes.find(n => !n.on && n.pitch === 60).tick, 240);   // 2 steps = 240 ticks
assert.equal(m.tracks[1].name, 'Synth');
// drums: channel 10 (index 9), GM kick (36) regardless of the note's own pitch; melodic channels avoid 9
assert.deepEqual(m.tracks[2].notes.filter(n => n.on).map(n => [n.ch, n.pitch]), [[9, 36]]);
assert.equal(m.tracks[1].notes[0].ch, 0);

// song mode: both clips, second one offset by 128 steps = 15360 ticks
p.mode = 'song'; m = parse(MidiFile.encode(p));
assert.deepEqual(m.tracks[1].notes.filter(n => n.on).map(n => [n.tick, n.pitch]), [[0, 60], [480, 64], [128 * 120 + 8 * 120, 67]]);
assert.equal(m.tracks[1].notes.at(-1).tick, 128 * 120 + 12 * 120);          // its note-off, length 4 steps

// 10+ melodic channels: skip channel index 9, cap at 15
const q = new Project(); for (let k = 0; k < 12; k++) q.addChannel('synth');
const chans = parse(MidiFile.encode((q.channels.forEach(ch => q.notes(q.selPattern, ch.id).push({ p: 60, t: 0, d: 1, v: 100 })), q)))
  .tracks.slice(1).map(t => t.notes[0].ch);
assert.ok(chans.filter((_, i) => q.channels[i].type === 'synth').every(x => x !== 9), 'melodic channels skip channel 10');
assert.ok(chans.every(x => x <= 15));

// non-ASCII channel name survives as UTF-8
p.channels[0].name = '베이스'; assert.equal(parse(MidiFile.encode(p)).tracks[1].name, '베이스');
console.log('midi tests OK');
