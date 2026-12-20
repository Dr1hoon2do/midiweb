const fs=require('fs'),vm=require('vm');
const src=['config','project'].map(f=>fs.readFileSync(''+__dirname+'/../js/'+f+'.js','utf8')).join('\n')+';this.Project=Project;this.CFG=CFG;';
const c={}; vm.createContext(c); vm.runInContext(src,c);
const {Project,CFG}=c, assert=require('assert'); // run: node tests/project.test.js
// default project
let p=new Project(); assert.equal(p.channels.length,5); assert.equal(p.songBars,4);
// v1 migration
const grid=CFG.DRUMS.map(()=>Array(16).fill(false)); grid[0][0]=grid[0][4]=true; grid[1][4]=true;
p.load({bpm:'140',synth:{wave:'square',a:'0.02',d:'0.1',s:'0.5',r:'0.3'},notes:[{p:60,t:0,d:1,v:100},{p:'x'}],grid});
assert.equal(p.bpm,140); assert.equal(p.channels[0].synth.wave,'square'); assert.equal(p.channels[0].synth.A,0.02);
assert.equal(p.notes(p.selPattern,p.channels[0].id).length,1);
assert.equal(p.notes(p.selPattern,p.channels[1].id).length,8);   // kick: 2 steps x 4 repeats
assert.equal(p.notes(p.selPattern,p.channels[2].id).length,4);
assert.equal(p.playlist.length,1);
// v2 round trip
const j=p.toJSON(), q=new Project(); q.load(j); assert.deepEqual(q.toJSON(),j);
// garbage input is clamped / dropped
q.load({v:2,bpm:9999,channels:[{id:1,type:'bad'},{id:1,type:'drum',kind:99,vol:5},{id:1,type:'sample',sampleId:7}],patterns:[{id:5,notes:{1:[{p:1,t:-5,d:999,v:999}],77:[{p:60,t:0,d:1,v:1}]}}],playlist:[{pattern:5,row:99,bar:99},{pattern:123,row:0,bar:0}]});
assert.equal(q.bpm,300); assert.equal(q.channels.length,2); assert.equal(q.channels[0].kind,3); assert.equal(q.channels[0].vol,1);
const id=q.channels[0].id, n=q.notes(q.selPattern,id)[0]; assert.deepEqual([n.p,n.t,n.d,n.v],[24,0,999,127]);
assert.equal(q.playlist.length,1); assert.equal(q.playlist[0].bar,99);
assert.equal(Object.keys(q.patterns[0].notes).length,1);          // note list for unknown channel dropped
q.load(null); assert.equal(q.patterns.length,1);                   // empty input still gives a usable project
// playlist rules
p=new Project(); assert.equal(p.canPlace(null,2,0),false); assert.equal(p.canPlace(null,4,0),true); assert.equal(p.canPlace(null,0,1),true); assert.equal(p.canPlace(null,CFG.MAX_PL_BARS-3,1),false); assert.equal(p.canPlace(null,CFG.MAX_PL_BARS-4,1),true);
assert.equal(p.removePattern(p.selPattern),false);
const p2=p.addPattern(); p.selPattern=p2.id; assert.equal(p.removePattern(p2.id),true); assert.equal(p.selPattern,p.patterns[0].id);
// pattern length follows its notes; clips are as long as their pattern
{ const q=new Project(), ch=q.channels[0].id, pid=q.selPattern; assert.equal(q.patternBars(),4); assert.equal(q.loopSteps(),64);
  q.notes(pid,ch).push({p:60,t:70,d:2,v:100}); assert.equal(q.patternBars(),5); assert.equal(q.loopSteps(),80);
  assert.equal(q.playlist.length,1); assert.equal(q.songBars,5); assert.equal(q.canPlace(null,4,0),false,'a 5-bar clip overlaps bar 5'); assert.equal(q.canPlace(null,5,0),true);
  q.mode='song'; assert.equal(q.activeAt(79).length,1); assert.equal(q.activeAt(80).length,0);
  assert.ok(q.playlistBars>=CFG.BARS); q.notes(pid,ch).push({p:60,t:CFG.MAX_BARS*16-1,d:1,v:100}); assert.equal(q.patternBars(),CFG.MAX_BARS);
  const r=new Project(); r.load(q.toJSON()); assert.equal(r.patternBars(),CFG.MAX_BARS); assert.equal(r.playlist.length,1); }
console.log('project tests OK');
// reading notes() must not change the saved form (undo compares snapshots)
{ const p = new Project(), before = JSON.stringify(p.toJSON()); p.notes(p.selPattern, p.selChannel); assert.equal(JSON.stringify(p.toJSON()), before); console.log('snapshot stable OK'); }
// sample start / end / loop settings survive a save and a load, and bad values are clamped
{ const p = new Project(), ch = p.addChannel('sample', { sampleId: 's1', name: 'x' }); Object.assign(ch.sample, { start: 0.2, end: 0.6, loop: true, loopStart: 0.3, loopLen: 0.002, semi: 7, cents: -20, keep: true });
  const r = new Project(); r.load(JSON.parse(JSON.stringify(p.toJSON()))); const s = r.channels.find(c => c.type === 'sample').sample;
  assert.deepEqual(s, { start: 0.2, end: 0.6, loop: true, loopStart: 0.3, loopLen: 0.002, snap: false, semi: 7, cents: -20, keep: true, env: { on: false, A: 0.005, D: 0.2, S: 0.7, R: 0.2 } });
  { const q = new Project(), c = q.addChannel('sample', { sampleId: 's2', name: 'y' }); Object.assign(c.sample, { semi: -72 }); Object.assign(c, { gain: 1.6, pan: -0.5 });
    const t = new Project(); t.load(JSON.parse(JSON.stringify(q.toJSON()))); const u = t.channels.find(x => x.type === 'sample');
    assert.equal(u.sample.semi, -72); assert.equal(u.gain, 1.6); assert.equal(u.pan, -0.5);
    const j2 = JSON.parse(JSON.stringify(q.toJSON())); Object.assign(j2.channels.find(x => x.type === 'sample'), { gain: 9, pan: -7 }); j2.channels.find(x => x.type === 'sample').sample.semi = 500;
    const w = new Project(); w.load(j2); const v = w.channels.find(x => x.type === 'sample'); assert.ok(v.gain === 3 && v.pan === -1 && v.sample.semi === 72, 'gain, pan and semitones are clamped'); }
  assert.ok(r.channels.filter(c => c.type === 'drum').every(c => c.sample && c.sample.env), 'drums carry audio settings too');
  const j = JSON.parse(JSON.stringify(p.toJSON())); Object.assign(j.channels.find(c => c.type === 'sample').sample, { start: 5, end: -1, loopLen: 0 });
  const bad = new Project(); bad.load(j); const b = bad.channels.find(c => c.type === 'sample').sample; assert.ok(b.start < b.end && b.loopLen >= 0.0002 && b.start <= 0.999);
  console.log('sample settings OK'); }
