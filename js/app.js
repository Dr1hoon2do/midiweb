'use strict';
// Wires the classes to the page. No logic of its own beyond the UI loop.
const $ = id => document.getElementById(id);

const project = { notes: [], grid: CFG.DRUMS.map(() => Array(16).fill(false)) };
const bpm = () => clamp(+$('bpm').value || 120, 30, 300);

const engine = new AudioEngine(() => ({
  wave: $('wave').value, A: +$('a').value, D: +$('d').value, S: +$('s').value, R: +$('r').value,
}));
const scheduler = new Scheduler(engine, project, bpm);
const rack = new DrumRack($('drums'), project.grid, engine);
const roll = new PianoRoll(
  { roll: $('roll'), vel: $('vel'), rollWrap: $('rollwrap'), velWrap: $('velwrap') }, project.notes, engine);
new MidiInput(engine, $('midistat'));

function togglePlay() {
  const on = scheduler.toggle();
  $('play').classList.toggle('on', on);
  $('play').textContent = on ? '■ Stop' : '▶ Play';
  roll.dirty = true;
}
$('play').onclick = togglePlay;
addEventListener('keydown', e => {
  if (e.code === 'Space' && !/INPUT|SELECT/.test(e.target.tagName)) { e.preventDefault(); togglePlay(); }
});
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => engine.resume());   // browsers start audio muted until a gesture

$('zoom').oninput = e => roll.setZoom(+e.target.value);
$('snap').onchange = e => roll.setSnap(+e.target.value);
$('export').onclick = () => MidiFile.download(project, bpm());

(function frame() {
  const pos = scheduler.position();
  rack.highlight(pos ? pos.step % 16 : -1);
  roll.render(pos ? pos.step + pos.frac : null);
  requestAnimationFrame(frame);
})();

/* Self-check: open index.html#test, the page title becomes "TEST OK" (or "TEST FAIL"). */
if (location.hash === '#test') {
  const empty = CFG.DRUMS.map(() => Array(16).fill(false));
  const b = MidiFile.encode({ notes: [{ p: 60, t: 0, d: 1, v: 100 }, { p: 64, t: 1, d: 2, v: 80 }], grid: empty }, 120);
  const want = [0, 255, 0x51, 3, 7, 0xA1, 0x20, 0, 0x90, 60, 100, 120, 0x80, 60, 0, 0, 0x90, 64, 80, 0x81, 0x70, 0x80, 64, 0, 0, 255, 0x2F, 0];
  const ok = String.fromCharCode(...b.slice(0, 4)) === 'MThd'
    && b.slice(22).join() === want.join()
    && b[21] === want.length && b.length === 22 + want.length
    && MidiFile.vlq(0).join() === '0' && MidiFile.vlq(128).join() === '129,0' && MidiFile.vlq(240).join() === '129,112';
  document.title = ok ? 'TEST OK' : 'TEST FAIL';
}
