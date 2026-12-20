'use strict';
// Wires the classes to the page. No logic of its own beyond the UI loop.
const $ = id => document.getElementById(id);

const project = new Project();
const engine = new AudioEngine();
const store = new ProjectStore();
const scheduler = new Scheduler(engine, project);
// Tool shared by every editor. draw: click/tap adds; erase: click/tap deletes; select: pick notes (touch-friendly Ctrl+click);
// paint: brush (drag stamps notes end to end); free: touch gestures (tap add, double tap delete, long press move, edge drag resize, pinch zoom); on a mouse it acts like draw.
// pan: touches scroll the page instead of editing (default on touch screens so scrolling just works).
const tools = { mode: 'draw', get erase() { return this.mode === 'erase'; }, get pan() { return this.mode === 'pan'; }, get free() { return this.mode === 'free'; } };
$('build').textContent = BUILD;
const say = msg => { $('dbstat').textContent = msg; };
const dbFail = e => say('저장소 오류: ' + (e?.message || e));

// Windows: the layout is saved (debounced) and restored; phones get the same windows as full-screen tabs.
let layoutTimer;
const wm = new WindowManager($('desk'), $('wintoggles'), $('tabs'), () => {
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => store.put(ProjectStore.LAYOUT, { ...wm.toJSON(), barFolded: document.body.classList.contains('barfold'), sideFolded: document.body.classList.contains('sidefold') }).catch(dbFail), 400);
});
$('winreset').onclick = () => wm.resetLayout();
function foldBar(f) {
  document.body.classList.toggle('barfold', f);
  $('barfold').setAttribute('aria-expanded', !f); $('barfold').firstChild.src = `icons/ui/${f ? 'up' : 'down'}.png`;
}
$('barfold').onclick = () => { foldBar(!document.body.classList.contains('barfold')); wm.onChange(); };
function foldSide(f) {
  document.body.classList.toggle('sidefold', f);
  $('sidetab').setAttribute('aria-expanded', !f); $('sidetab').firstChild.src = `icons/ui/${f ? 'panel-open' : 'panel-close'}.png`;
}
$('sidetab').onclick = () => { foldSide(!document.body.classList.contains('sidefold')); wm.onChange(); };
foldSide(matchMedia(WindowManager.PHONE).matches);   // phones start with the panel closed
store.get(ProjectStore.LAYOUT).then(s => { if (s) { wm.restore(s); foldBar(s.barFolded === true); if (typeof s.sideFolded === 'boolean') foldSide(s.sideFolded); } }).catch(dbFail);

const roll = new PianoRoll(
  { roll: $('roll'), keys: $('keys'), rollWrap: $('rollwrap'), keysWrap: $('keyswrap'), ruler: $('ruler'), rulerWrap: $('rulerwrap'), spacer: $('rollspacer') },
  {
    getNotes: () => project.selChannel != null ? project.notes(project.selPattern, project.selChannel) : null,
    getChannel: () => project.channel(project.selChannel),
    getGhosts: () => project.channels.filter(c => c.id !== project.selChannel).map(c => ({ hue: chHue(c), notes: project.pattern(project.selPattern).notes[c.id] ?? [] })),
    onChange: () => { rack.sync(); playlist.dirty = true; },   // note edits can change the pattern's length, and so its clips
    tool: () => tools.mode,
    onNoteDetail: (n, x, y) => noteDlg.open(n, x, y),
    isPlaying: () => scheduler.playing,
    onSeek: step => seekTo('pattern', step),
    getBars: () => project.patternBars(),
  }, engine);
const noteDlg = new NoteDialog(roll);

const synthPanel = new SynthPanel(project, $('synth'));
const samplePanel = new SamplePanel(project, engine);
engine.initDrums().then(() => samplePanel.draw());   // drums are audio clips too: render them once
const rack = new ChannelRack($('rack'), project, engine, {
  onSelect: () => { synthPanel.load(); samplePanel.load(); roll.dirty = true; },
  onChange: () => { roll.dirty = true; },
  isErase: () => tools.erase,
  isFree: () => tools.free,
  isPlaying: () => scheduler.playing,
  onOpenRoll: () => wm.open('roll'),
  onRemove: id => {
    if (!confirm(`"${project.channel(id).name}" 채널을 삭제할까요? (모든 패턴의 노트도 함께 삭제됩니다)`)) return;
    project.removeChannel(id); refreshAll();
  },
});
const patList = new PatternList(project, { list: $('patlist'), add: $('patadd'), clone: $('patclone') }, () => refreshAll());
const playlist = new Playlist($('playlist'), project, tools, step => seekTo('song', step));
// canvases draw nothing while their window is hidden or being resized: redraw when their size changes
const sizeWatcher = new ResizeObserver(() => { roll.dirty = playlist.dirty = true; });
sizeWatcher.observe($('rollwrap')); sizeWatcher.observe($('plwrap'));
// Phones: never let the page itself zoom or scroll (that pushes the bottom tab bar off screen).
document.addEventListener('gesturestart', e => e.preventDefault());
addEventListener('scroll', () => scrollTo(0, 0));
for (const el of [$('work'), $('desk')]) el.addEventListener('scroll', () => { el.scrollTop = el.scrollLeft = 0; });
new MidiInput(engine, project, $('midistat'));

const edits = new UndoStack(project, h => {
  $('undo').disabled = !h.canUndo; $('redo').disabled = !h.canRedo;
});
// Undo/redo changed the project from the outside: bring the page back in line with it.
function afterTimeTravel() { $('bpm').value = project.bpm; refreshAll(); }
const undo = () => edits.undo() && afterTimeTravel();
const redo = () => edits.redo() && afterTimeTravel();
$('undo').onclick = undo; $('redo').onclick = redo;

// Everything that depends on the project's structure or selection.
function refreshAll() {
  $('curpat').textContent = project.pattern(project.selPattern).name; noteDlg.close(); rack.render(); patList.render(); synthPanel.load(); samplePanel.load(); roll.dirty = playlist.dirty = true;
}

/* ----- transport ----- */
function showPlaying(on) { $('play').classList.toggle('on', on); roll.dirty = true; }
function togglePlay() { showPlaying(scheduler.toggle()); }
scheduler.onEnd = () => showPlaying(false);       // reached the end with repeat off
$('loop').onclick = () => {
  scheduler.loop = !scheduler.loop;
  $('loop').classList.toggle('on', scheduler.loop); $('loop').setAttribute('aria-pressed', scheduler.loop);
};
$('play').onclick = togglePlay;
$('stop').onclick = () => { if (scheduler.playing) togglePlay(); };
// Shortcuts must work wherever the focus happens to be, except while typing in a text field.
const typing = el => el.isContentEditable || el.tagName === 'TEXTAREA' ||
  (el.tagName === 'INPUT' && !['range', 'checkbox', 'button', 'file'].includes(el.type));
// A button/select the user reached with Tab keeps its own Space/Enter behaviour (keyboard accessibility).
const keyboardFocused = el => /^(BUTTON|SELECT)$/.test(el.tagName) && el.matches(':focus-visible');

// A mouse/touch click must not leave focus on the control, or Space and the other shortcuts would act on
// that control instead of the app. (e.detail is 0 for keyboard-triggered clicks, so Tab users are unaffected.)
document.addEventListener('click', e => {
  const c = e.target.closest('button, ui-knob, input[type=range], input[type=checkbox]');
  if (c && e.detail > 0) c.blur();
});
document.addEventListener('change', e => { if (e.target.matches('select')) e.target.blur(); });   // after picking an option

addEventListener('keydown', e => {
  if (e.code === 'Space' && !typing(e.target) && !keyboardFocused(e.target)) { e.preventDefault(); togglePlay(); }
});
addEventListener('keydown', e => {                   // piano roll shortcuts; plain text fields keep their own Ctrl+A/C/X/V
  if (typing(e.target)) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (editor().handleKey(e)) e.preventDefault();
});
// Copy / paste / select-all / delete go to whichever of the two editors is in front (phone: the open tab, PC: the focused window).
const editor = () => (wm.mobile ? wm.active : wm.focused) === 'playlist' ? playlist : roll;
for (const act of ['selectAll', 'copy', 'cut', 'paste', 'deleteSelected']) {
  $('act-' + act).onclick = () => roll[act]();
  $('pl-act-' + act).onclick = () => playlist[act]();
  $('bar-' + act).onclick = () => editor()[act]();
}
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => engine.resume());   // browsers start audio muted until a gesture

// Zoom buttons of the piano roll and the playlist toolbars (PC): data-zoom="target:factorX:factorY" or "target:reset".
document.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => {
  const [who, x, y] = b.dataset.zoom.split(':'), t = who === 'roll' ? roll : playlist, f = v => v === 'null' ? null : +v;
  x === 'reset' ? t.resetZoom() : t.zoomBy(f(x), f(y));
});

// A ruler was pressed: the piano roll's ruler means pattern time, the playlist's means song time, so switch to that mode.
function seekTo(mode, step) {
  if (project.mode !== mode) setMode(mode);
  scheduler.seek(step); roll.dirty = playlist.dirty = true;
}
function setMode(m) {
  project.mode = m; scheduler.seek(0);                 // positions of the two modes are not comparable
  for (const k of ['pattern', 'song']) { $('mode-' + k).classList.toggle('on', k === m); $('mode-' + k).setAttribute('aria-pressed', k === m); }
  roll.dirty = playlist.dirty = true;
}
$('mode-pattern').onclick = () => setMode('pattern'); $('mode-song').onclick = () => setMode('song');
function setTool(mode) {
  tools.mode = mode;
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === mode));
  document.body.classList.toggle('pan', mode === 'pan'); document.body.classList.toggle('free', mode === 'free');
  $('bar-toolimg').src = `icons/ui/${mode === 'paint' ? 'brush' : mode}.png`; $('actbar').classList.remove('fly'); $('bar-tool').setAttribute('aria-expanded', false);
}
// Phone: the tool bar holds just the current tool; tapping it opens the row of all tools above it.
$('bar-tool').onclick = () => { const on = $('actbar').classList.toggle('fly'); $('bar-tool').setAttribute('aria-expanded', on); };
document.addEventListener('pointerdown', e => { if (!e.target.closest('#actbar')) $('actbar').classList.remove('fly'); }, true);
document.querySelectorAll('[data-tool]').forEach(b => { b.onclick = () => setTool(b.dataset.tool); });
setTool(CFG.COARSE ? 'free' : 'draw');

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const had = !!navigator.serviceWorker.controller;      // first install must not reload
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });   // a new version took over: reload so phones don't keep running old code
}   // offline + installable
$('bpm').oninput = e => { project.bpm = clamp(+e.target.value || 120, 30, 300); };
$('export').onclick = () => MidiFile.download(project);
$('exportwav').onclick = async e => {            // renders the current PAT / SONG once, then downloads it
  const b = e.currentTarget, old = b.textContent; b.disabled = true; b.textContent = '렌더링 중…';
  try { await WavFile.download(project, engine, $('pname').value || 'midiweb'); } catch (err) { alert('WAV 내보내기 실패: ' + err.message); }
  b.disabled = false; b.textContent = old;
};

$('addch').onchange = e => {
  const v = e.target.value; e.target.value = '';
  if (v === '') return;
  if (v === 'sample') { $('samplefile').click(); return; }
  const ch = v === 'synth' ? project.addChannel('synth') : project.addChannel('drum', { kind: +v });
  project.selChannel = ch.id; refreshAll();
};

/* ----- uploaded audio samples ----- */
const MAX_SAMPLE = 50e6;                             // bytes per file
$('samplefile').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';   // reset so the same file can be picked again
  if (!file) return;
  if (!file.type.startsWith('audio/')) return say('오디오 파일만 올릴 수 있습니다');
  if (file.size > MAX_SAMPLE) return say('파일은 50MB 이하만 가능합니다');
  try {
    const data = await file.arrayBuffer(), id = Date.now().toString(36) + Math.random().toString(36).slice(2);
    await engine.loadSample(id, data);               // decode first: a file that can't be decoded never reaches the DB
    await store.putSample(id, { name: file.name, data });
    const ch = project.addChannel('sample', { sampleId: id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) });
    project.selChannel = ch.id; refreshAll(); say(`"${file.name}" 추가됨`);
  } catch (err) { say('샘플을 불러오지 못했습니다: ' + (err?.message || '지원하지 않는 형식')); }
};

// Decode the samples a loaded project refers to (the audio itself lives in IndexedDB, not in the project).
function loadSamples() {
  for (const ch of project.channels) if (ch.type === 'sample' && !engine.buffers.has(ch.sampleId))
    store.getSample(ch.sampleId)
      .then(rec => rec ? engine.loadSample(ch.sampleId, rec.data).then(() => samplePanel.draw()) : say(`샘플 파일을 찾을 수 없습니다: ${ch.name}`))
      .catch(err => say(`샘플 오류 (${ch.name}): ${err?.message || err}`));
}

(function frame() {
  const pos = scheduler.position();
  const step = pos && project.mode !== 'song' ? pos.step : null;
  rack.highlight(step ?? -1);
  const stopped = !scheduler.playing, song = project.mode === 'song';
  roll.render(step == null ? null : step + pos.frac, stopped && !song ? scheduler.cursor : null);
  playlist.render(pos && song ? (pos.step + pos.frac) / 16 : null, stopped && song ? scheduler.cursor / 16 : null);   // playhead in bars
  requestAnimationFrame(frame);
})();

/* ----- project persistence (IndexedDB) ----- */
function setState(s) {
  project.load(s);
  $('bpm').value = project.bpm;
  refreshAll(); loadSamples();
  edits.reset();                                   // opening a project starts a fresh undo history
}

async function refreshList() {
  const names = await store.list();
  $('plist').replaceChildren(...names.map(n => new Option(n, n)));
}

let autosaveTimer;                                   // any edit event -> save the working state 0.5s later
for (const ev of ['pointerup', 'input', 'change', 'click', 'keyup'])
  document.addEventListener(ev, () => {
    edits.touch();
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => store.put(ProjectStore.AUTOSAVE, project.toJSON()).catch(dbFail), 500);
  });

$('save').onclick = () => {
  const name = $('pname').value.trim();
  if (!name || name.startsWith('__')) { say('프로젝트 이름을 입력하세요'); return; }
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
