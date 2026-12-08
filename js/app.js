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
  { roll: $('roll'), vel: $('vel'), keys: $('keys'), rollWrap: $('rollwrap'), velWrap: $('velwrap'), keysWrap: $('keyswrap') }, project.notes, engine);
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

/* ----- project persistence (IndexedDB) ----- */
const SYNTH_IDS = ['wave', 'a', 'd', 's', 'r'];
const store = new ProjectStore();
const dbFail = e => { $('dbstat').textContent = '저장소 오류: ' + (e?.message || e); };

const getState = () => ({
  bpm: bpm(),
  synth: Object.fromEntries(SYNTH_IDS.map(id => [id, $(id).value])),
  notes: project.notes.map(n => ({ ...n })),
  grid: project.grid.map(r => [...r]),
});

// Data comes from disk, so validate and clamp instead of trusting it.
function setState(s) {
  $('bpm').value = clamp(+s.bpm || 120, 30, 300);
  for (const id of SYNTH_IDS) if (s.synth?.[id] != null) $(id).value = s.synth[id];
  const notes = (Array.isArray(s.notes) ? s.notes : [])
    .filter(n => [n?.p, n?.t, n?.d, n?.v].every(Number.isFinite))
    .map(n => { const t = clamp(n.t, 0, CFG.LEN - 0.5); return { p: clamp(Math.round(n.p), CFG.LO, CFG.HI), t, d: clamp(n.d, 0.5, CFG.LEN - t), v: clamp(Math.round(n.v), 1, 127) }; });
  project.notes.splice(0, project.notes.length, ...notes);
  project.grid.forEach((row, k) => row.forEach((_, i) => row[i] = !!s.grid?.[k]?.[i]));
  rack.sync(); roll.dirty = true;
}

async function refreshList() {
  const names = await store.list();
  $('plist').replaceChildren(...names.map(n => new Option(n, n)));
}

let autosaveTimer;                                   // any edit event -> save the working state 0.5s later
for (const ev of ['pointerup', 'input', 'change', 'click'])
  document.addEventListener(ev, () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => store.put(ProjectStore.AUTOSAVE, getState()).catch(dbFail), 500);
  });

$('save').onclick = () => {
  const name = $('pname').value.trim();
  if (!name || name === ProjectStore.AUTOSAVE) { $('dbstat').textContent = '프로젝트 이름을 입력하세요'; return; }
  store.put(name, getState()).then(refreshList).then(() => { $('plist').value = name; $('dbstat').textContent = `"${name}" 저장됨`; }, dbFail);
};
$('load').onclick = () => {
  const name = $('plist').value;
  if (name) store.get(name).then(s => { if (s) { setState(s); $('pname').value = name; $('dbstat').textContent = `"${name}" 불러옴`; } }, dbFail);
};
$('del').onclick = () => {
  const name = $('plist').value;
  if (name && confirm(`"${name}" 프로젝트를 삭제할까요?`)) store.delete(name).then(refreshList).then(() => $('dbstat').textContent = `"${name}" 삭제됨`, dbFail);
};

store.get(ProjectStore.AUTOSAVE).then(s => s && setState(s)).then(refreshList).catch(dbFail);   // restore last session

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
