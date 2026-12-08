'use strict';
// Wires the classes to the page. No logic of its own beyond the UI loop.
const $ = id => document.getElementById(id);

const project = new Project();
const engine = new AudioEngine();
const store = new ProjectStore();
const scheduler = new Scheduler(engine, project);
const say = msg => { $('dbstat').textContent = msg; };
const dbFail = e => say('저장소 오류: ' + (e?.message || e));

const roll = new PianoRoll(
  { roll: $('roll'), vel: $('vel'), keys: $('keys'), rollWrap: $('rollwrap'), velWrap: $('velwrap'), keysWrap: $('keyswrap') },
  {
    getNotes: () => project.selChannel != null ? project.notes(project.selPattern, project.selChannel) : null,
    getChannel: () => project.channel(project.selChannel),
    onChange: () => rack.sync(),
  }, engine);

const synthPanel = new SynthPanel(project, $('synth'));
const rack = new ChannelRack($('rack'), project, engine, {
  onSelect: () => { synthPanel.load(); roll.dirty = true; },
  onChange: () => { roll.dirty = true; },
  onRemove: id => {
    if (!confirm(`"${project.channel(id).name}" 채널을 삭제할까요? (모든 패턴의 노트도 함께 삭제됩니다)`)) return;
    project.removeChannel(id); refreshAll();
  },
});
const patBar = new PatternBar(project, { sel: $('patsel'), name: $('patname'), add: $('patadd'), clone: $('patclone'), del: $('patdel') }, () => refreshAll());
new MidiInput(engine, project, $('midistat'));

// Everything that depends on the project's structure or selection.
function refreshAll() {
  rack.render(); patBar.render(); synthPanel.load(); roll.dirty = true;
}

/* ----- transport ----- */
function togglePlay() {
  const on = scheduler.toggle();
  $('play').classList.toggle('on', on);
  $('play').textContent = on ? '■ Stop' : '▶ Play';
  roll.dirty = true;
}
$('play').onclick = togglePlay;
addEventListener('keydown', e => {
  if (e.code === 'Space' && !/INPUT|SELECT|BUTTON/.test(e.target.tagName)) { e.preventDefault(); togglePlay(); }
});
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => engine.resume());   // browsers start audio muted until a gesture

$('bpm').oninput = e => { project.bpm = clamp(+e.target.value || 120, 30, 300); };
$('zoom').oninput = e => roll.setZoom(+e.target.value);
$('snap').onchange = e => roll.setSnap(+e.target.value);
$('export').onclick = () => MidiFile.download(project);

$('addch').onchange = e => {
  const v = e.target.value; e.target.value = '';
  if (v === '') return;
  const ch = v === 'synth' ? project.addChannel('synth') : project.addChannel('drum', { kind: +v });
  project.selChannel = ch.id; refreshAll();
};

(function frame() {
  const pos = scheduler.position();
  const step = pos && project.mode !== 'song' ? pos.step : null;
  rack.highlight(step ?? -1);
  roll.render(step == null ? null : step + pos.frac);
  requestAnimationFrame(frame);
})();

/* ----- project persistence (IndexedDB) ----- */
function setState(s) {
  project.load(s);
  $('bpm').value = project.bpm;
  refreshAll();
}

async function refreshList() {
  const names = await store.list();
  $('plist').replaceChildren(...names.map(n => new Option(n, n)));
}

let autosaveTimer;                                   // any edit event -> save the working state 0.5s later
for (const ev of ['pointerup', 'input', 'change', 'click'])
  document.addEventListener(ev, () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => store.put(ProjectStore.AUTOSAVE, project.toJSON()).catch(dbFail), 500);
  });

$('save').onclick = () => {
  const name = $('pname').value.trim();
  if (!name || name === ProjectStore.AUTOSAVE) { say('프로젝트 이름을 입력하세요'); return; }
  store.put(name, project.toJSON()).then(refreshList).then(() => { $('plist').value = name; say(`"${name}" 저장됨`); }, dbFail);
};
$('load').onclick = () => {
  const name = $('plist').value;
  if (name) store.get(name).then(s => { if (s) { setState(s); $('pname').value = name; say(`"${name}" 불러옴`); } }, dbFail);
};
$('del').onclick = () => {
  const name = $('plist').value;
  if (name && confirm(`"${name}" 프로젝트를 삭제할까요?`)) store.delete(name).then(refreshList).then(() => say(`"${name}" 삭제됨`), dbFail);
};

refreshAll();
store.get(ProjectStore.AUTOSAVE).then(s => s && setState(s)).then(refreshList).catch(dbFail);   // restore last session

/* Self-check: open index.html#test, the page title becomes "TEST OK" (or "TEST FAIL").
   Save-format validation and migration are covered by tests/project.test.js (node). */
if (location.hash === '#test') {
  const p = new Project();
  p.load({ v: 2, bpm: 120, channels: [{ id: 1, type: 'synth', name: 'A' }],
    patterns: [{ id: 2, name: 'P', notes: { 1: [{ p: 60, t: 0, d: 1, v: 100 }, { p: 64, t: 1, d: 2, v: 80 }] } }], playlist: [] });
  const b = MidiFile.encode(p);
  const want = [0, 255, 3, 1, 65, 0, 0x90, 60, 100, 120, 0x80, 60, 0, 0, 0x90, 64, 80, 0x81, 0x70, 0x80, 64, 0, 0, 255, 0x2F, 0];
  const ok = String.fromCharCode(...b.slice(0, 4)) === 'MThd' && b[9] === 1 && b[11] === 2   // format 1, 2 tracks
    && b.slice(14, 22).join() === [0x4D, 0x54, 0x72, 0x6B, 0, 0, 0, 11].join()               // tempo track
    && b.slice(41).join() === want.join() && b[40] === want.length && b.length === 41 + want.length
    && MidiFile.vlq(0).join() === '0' && MidiFile.vlq(128).join() === '129,0' && MidiFile.vlq(240).join() === '129,112';
  document.title = ok ? 'TEST OK' : 'TEST FAIL';
}
