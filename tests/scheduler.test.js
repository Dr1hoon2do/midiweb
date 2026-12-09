const fs=require('fs'),vm=require('vm'),assert=require('assert');   // run: node tests/scheduler.test.js
const src=['config','project','scheduler'].map(f=>fs.readFileSync(__dirname+'/../js/'+f+'.js','utf8')).join('\n')+';this.Project=Project;this.Scheduler=Scheduler;';
const c={setInterval:()=>1,clearInterval(){}}; vm.createContext(c); vm.runInContext(src,c);
const played=[], eng={now:0,resume(){},play(ch,n,t){played.push(n.t)}};
const p=new c.Project(), s=new c.Scheduler(eng,p), ch=p.channels[0];
p.notes(p.selPattern,ch.id).push({p:60,t:20,d:1,v:100});
s.seek(20); assert.equal(s.cursor,20); s.start(); s._tick(); assert.ok(played.includes(20),'starts at the cursor');   // note at step 20 plays first
s.seek(1000); assert.equal(s.cursor,63,'clamped to the pattern');
s.seek(8); assert.equal(s._step,8,'jumps while playing'); s.stop();
p.mode='song'; s.seek(100); assert.equal(s.cursor,63,'song loop is 4 bars = 64 steps by default');
s.loop=false; s.seek(0); s.start(); eng.now=0; for(let i=0;i<200;i++){eng.now+=0.05;s._tick();if(s._endAt!=null)break;} assert.ok(s._endAt!=null,'stops after the last step');
console.log('scheduler tests OK');
