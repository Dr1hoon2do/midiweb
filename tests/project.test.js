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
const id=q.channels[0].id, n=q.notes(q.selPattern,id)[0]; assert.deepEqual([n.p,n.t,n.d,n.v],[24,0,64,127]);
assert.equal(q.playlist.length,1); assert.equal(q.playlist[0].bar,28);
assert.equal(Object.keys(q.patterns[0].notes).length,1);          // note list for unknown channel dropped
q.load(null); assert.equal(q.patterns.length,1);                   // empty input still gives a usable project
// playlist rules
p=new Project(); assert.equal(p.canPlace(null,2,0),false); assert.equal(p.canPlace(null,4,0),true); assert.equal(p.canPlace(null,0,1),true); assert.equal(p.canPlace(null,29,1),false);
assert.equal(p.removePattern(p.selPattern),false);
const p2=p.addPattern(); p.selPattern=p2.id; assert.equal(p.removePattern(p2.id),true); assert.equal(p.selPattern,p.patterns[0].id);
console.log('project tests OK');
// reading notes() must not change the saved form (undo compares snapshots)
{ const p = new Project(), before = JSON.stringify(p.toJSON()); p.notes(p.selPattern, p.selChannel); assert.equal(JSON.stringify(p.toJSON()), before); console.log('snapshot stable OK'); }
