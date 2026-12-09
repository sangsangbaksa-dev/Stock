import test from 'node:test';
import assert from 'node:assert/strict';
import {officeAllRuns,officeDemoEvents,officeIsLoopback,officeRuns,readOfficeSnapshot,reduceOffice,makeOfficeReplay,readOfficeReplay,pinOfficeReplay} from '../public/office-state.js';
const start=Date.parse('2026-12-05T12:30:00.000Z');
const at=seconds=>new Date(start+1000*seconds).toISOString();
const event=(sec,role,kind,run='fixture',target)=>({at:at(sec),role,kind,run,...(target?{target}:{})});
const state=(events,sec,extra)=>reduceOffice(events,{mode:'live',run:'fixture',now:start+sec*1000,...extra});
const role=(s,n)=>s.agents.find(a=>a.role===n);
test('loopback only, reject protocol lookalikes and ignore unknown or future private payloads',()=>{
  for(const link of ['https://stock-market-desk-phi.vercel.app/office.html','http://localhost:4397/',
    'http://127.0.0.1:4398/','https://127.0.0.1:4397/','http://127.0.0.1.evil.test:4397/']){
    assert.equal(officeIsLoopback(new URL(link)),false);
  }
  assert.equal(officeIsLoopback(new URL('http://127.0.0.1:4397/office.html')),true);
  const piece=event(1,'session','work');
  const raw={version:1,mode:'live',source:'claude-code-hooks',serverAt:at(5),events:[
    {...piece,tool_input:{account:'NEVER DISPLAY'},transcript_path:'PRIVATE.TXT'},
    event(6,'fake-role','work'),event(5,'session','fake'),
    event(12,'session','work'),event(3,'session','handoff','fixture','unknown'),
  ]};
  assert.deepEqual(readOfficeSnapshot(raw)?.events,[piece]);
  assert.equal(readOfficeSnapshot({...raw,mode:'demo'}),null);
  assert.equal(readOfficeSnapshot({...raw,serverAt:'bad'}),null);
});
test('observed role motion, actual handoff, and uncertain or ended runs render differently',()=>{
  const events=[event(0,'session','start'),event(2,'evidence-juror','start'),
    event(5,'evidence-juror','work'),event(7,'evidence-juror','handoff','fixture','session')];
  assert.equal(role(state(events,3),'evidence-juror').status,'walking');
  assert.equal(role(state(events,6),'evidence-juror').status,'working');
  assert.deepEqual(state(events,8).lastHandoff,{from:'evidence-juror',to:'session',at:at(7)});
  assert.equal(role(state(events,8),'evidence-juror').status,'talking');
  assert.equal(role(state(events,8,{stale:true}),'evidence-juror').status,'stale');
  assert.equal(state(events,8,{stale:true}).lastHandoff,null);
  assert.equal(state(events,70).lastHandoff,null);
  assert.equal(role(state(events,100),'session').status,'idle');
  assert.equal(role(state([...events,event(9,'session','work')],100),'session').status,'stale');
  const ended=state([...events,event(15,'session','end')],18,{stale:true});
  assert.equal(role(ended,'session').status,'stopped');
  assert.equal(role(ended,'evidence-juror').status,'stopped');
});
test('session scoping prevents other runs and replay future events contaminating a snapshot',()=>{
  const first='fixture',next='later';
  const e=[event(8,'evidence-juror','work',first),event(9,'scheduled-normal','start',next),
    event(10,'scheduled-normal','end',next)];
  assert.deepEqual(officeRuns(e).map(row=>row[0]),[next,first]);
  assert.equal(role(state(e,10),'scheduled-normal').status,'idle');
  assert.equal(role(state(e,9,{run:next}),'scheduled-normal').status,'walking');
  assert.equal(role(reduceOffice(e.slice(0,2),{mode:'replay',run:next,now:start+9000}),'scheduled-normal').status,'walking');
});
test('no demo work before opt-in and every demo record is confined to a dedicated run',()=>{
  assert.deepEqual(reduceOffice([],{mode:'waiting'}).events,[]);
  assert.equal(reduceOffice([],{mode:'waiting'}).agents.every(a=>a.status==='idle'),true);
  const e=officeDemoEvents(start,40);
  assert.ok(e.some(row=>row.kind==='handoff'));
  assert.ok(e.every(row=>row.run==='demo'));
  assert.deepEqual(officeDemoEvents(start,-1),[]);
  assert.equal(e.at(-1)?.kind,'end');
});


test('combined office view shows simultaneous validated roles without ending unrelated runs',()=>{
  const manual='fixture',automatic='other';
  const events=[event(0,'session','start',manual),event(5,'risk-juror','work',manual),
    event(6,'scheduled-normal','start',automatic),event(7,'scheduled-normal','end',automatic)];
  const all=state(events,8,{run:officeAllRuns});
  assert.equal(role(all,'scheduled-normal').status,'stopped');
  assert.equal(role(all,'risk-juror').status,'working');
  assert.equal(all.events.length,4);
  assert.equal(role(state(events,98,{run:officeAllRuns}),'risk-juror').status,'stale');
  const e=[...events,event(9,'evidence-juror','start','third'),event(10,'session','end',manual)];
  assert.equal(role(state(e,10,{run:officeAllRuns}),'evidence-juror').status,'walking');
  assert.equal(role(state(e,10,{run:officeAllRuns}),'risk-juror').status,'stopped');
});


test('portable metadata drops raw fields, changes run identifiers and rejects invalid frames',()=>{
  const privateId='deadbeefdeadbeef';
  const data=makeOfficeReplay({serverAt:at(20),events:[
    {...event(2,'session','start',privateId),prompt:'never export',cwd:'/not-a-public-file',account:'secret'},
    event(7,'session','handoff',privateId,'risk-juror'),
    event(8,'scheduled-normal','start','abc123'),
    event(30,'risk-juror','work',privateId),
  ]});
  assert.deepEqual(data.events.map(e=>e.run),['run-1','run-1','run-2']);
  assert.deepEqual(readOfficeReplay(data),data);
  assert.doesNotMatch(JSON.stringify(data),/deadbeef|never export|not-a-public-file|secret/);
  assert.equal(readOfficeReplay({...data,events:[...data.events,event(21,'session','work')]}),null);
  assert.equal(readOfficeReplay({...data,events:[...data.events,event(8,'session','handoff','fixture','unknown-role')]}),null);
  assert.equal(readOfficeReplay({...data,events:[]}),null);
  assert.equal(readOfficeReplay({...data,kind:'unrecognized'}),null);
});

test('same-role concurrent actors stay independently active until each actor or the whole session ends',()=>{
  const name='krx-debate-pro',actorA='aaaaaaaaaaaaaaaa',actorB='bbbbbbbbbbbbbbbb';
  const actor=(n,id,kind)=>({...event(n,name,kind),actor:id});
  const events=[event(0,'session','start'),actor(2,actorA,'start'),actor(3,actorB,'start'),
    actor(4,actorB,'work'),actor(5,actorA,'end')];
  assert.equal(role(state(events,5),name).status,'working');
  assert.equal(role(state(events,95),name).status,'stale');
  assert.equal(role(state([...events,actor(6,actorB,'end')],7),name).status,'stopped');
  assert.equal(role(state([...events,event(6,'session','end')],7),name).status,'stopped');
});

test('portable replay replaces actor aliases, keeps same-role state, and rejects arbitrary actor text',()=>{
  const name='krx-debate-pro',run='deadbeefdeadbeef';
  const actor=(n,id,kind,r=run)=>({...event(n,name,kind,r),actor:id});
  const first='aaaaaaaaaaaaaaaa',second='bbbbbbbbbbbbbbbb';
  const events=[actor(2,first,'start'),actor(3,second,'start'),actor(4,first,'end'),
    actor(5,first,'start','other-run')];
  const data=makeOfficeReplay({serverAt:at(5),events});
  assert.deepEqual(data.events.map(e=>e.actor),['actor-1','actor-2','actor-1','actor-3']);
  assert.doesNotMatch(JSON.stringify(data),/aaaaaaaa|bbbbbbbb|deadbeef/);
  const imported=readOfficeReplay(data);
  assert.deepEqual(imported,data);
  assert.equal(role(state(imported.events,5,{run:'run-1'}),name).status,'walking');
  assert.equal(readOfficeReplay({...data,events:[...data.events,actor(5,'raw/private-name','work')]}),null);
  assert.equal(readOfficeReplay({...data,events:[...data.events,{...event(5,'session','work'),actor:first}]}),null);
});

test('pinned replay does not include later arrivals, change session, or auto-exit when live window rolls',()=>{
  const time=n=>new Date(Date.UTC(2026,11,6,0,0,n)).toISOString();
  const first={run:'old',at:time(1),role:'session',kind:'start'};
  const target={run:'old',at:time(2),role:'risk-juror',kind:'work'};
  const future={run:'old',at:time(2),role:'final-judge',kind:'work'};
  const before=reduceOffice([first,target,future],{mode:'live',run:'old',now:Date.parse(time(3))});
  const pinned=pinOfficeReplay(before,'old',target);
  assert.deepEqual(pinned.visible.events,[first,target]);
  assert.equal(pinned.visible.agents.find(a=>a.role==='final-judge').at,null);
  const fresh=reduceOffice([{run:'new',at:time(4),role:'session',kind:'start'}],{mode:'live',run:'new',now:Date.parse(time(5))});
  assert.equal(pinOfficeReplay(fresh,'new',target),null);
  assert.deepEqual(pinned.visible.events,[first,target]);
  assert.equal(pinned.visible.mode,'replay');
});

test('aggregate replay preserves exact append position, and can seek earlier without switching sessions',()=>{
  const at=new Date(Date.UTC(2026,11,6)).toISOString();
  const a={run:'a',at,role:'krx-debate-pro',kind:'work'};
  const duplicate={...a};
  const b={run:'b',at,role:'krx-debate-con',kind:'work'};
  const state=reduceOffice([a,b,duplicate],{mode:'live',run:officeAllRuns,now:Date.parse(at)});
  assert.deepEqual(pinOfficeReplay(state,officeAllRuns,a).visible.events,[a]);
  const later=pinOfficeReplay(state,officeAllRuns,duplicate);
  assert.deepEqual(later.visible.events,[a,b,duplicate]);
  assert.deepEqual(pinOfficeReplay(later.visible,officeAllRuns,b).visible.events,[a,b]);
});

test('shared office setup stays reachable from both views without a second setup card', async () => {
  const {readFile} = await import('node:fs/promises');
  const html = await readFile(new URL('../public/office.html', import.meta.url), 'utf8');
  const region = html.slice(html.indexOf('id="office-scene-view"'));
  assert.match(region, /<\/section>\s*<\/div>\s*<details class="office-panel office-setup">\s*<summary>내 Claude Code 연결/);
  const setup = region.match(/<details class="office-panel office-setup">[\s\S]*?<\/details>/)[0];
  assert.match(setup, /id="office-copy-address"/);
  assert.match(setup, /href="\/\?view=guide"/);
  assert.doesNotMatch(setup, /krx-automation-benchmarks/);
  assert.equal((html.match(/id="office-file-open"/g)||[]).length,1);
});

test('the 3D elevator floor directory counts only corroborated active signals by floor', async () => {
  const {officeFloorDirectory}=await import('../public/office-scene.js');
  assert.deepEqual(officeFloorDirectory().map(row=>[row.level,row.seats,row.active]),[[1,4,0],[2,4,0],[3,5,0]]);
  const at='2026-12-06T09:26:00.000Z';
  const rows=officeFloorDirectory({mode:'demo',agents:[
    {role:'scheduled-normal',status:'working',at},
    {role:'scheduled-urgent',status:'working',at,error:true},
    {role:'krx-debate-con',status:'talking',at},
    {role:'krx-debate-pro',status:'working'},
    {role:'evidence-juror',status:'stale',at},
    {role:'unknown',status:'working',at},
  ]});
  assert.deepEqual(rows.map(({active})=>active),[1,1,0]);
  assert.ok(rows.every(({source})=>source==='예시 회차'));
});

test('office circulation: bounded shared landing model, adjacent switchbacks and reversible multi-floor lift',async()=>{
  const {officeTrip,officeTripPose}=await import('../public/office-scene.js');
  for(const args of [[0,1,'stairs'],[1,4,'lift'],[1,1,'lift'],[1,3,'stairs'],[1.5,2,'stairs'],[1,2,'warp']])assert.equal(officeTrip(...args),null);
  for(const method of ['stairs','lift'])for(const [a,b] of [[1,2],[2,3],...(method==='lift'?[[1,3]]:[])]){
    const up=officeTrip(a,b,method),down=officeTrip(b,a,method);
    let last=-1;
    for(let i=0;i<=100;i++){
      const p=officeTripPose(up,up.duration*i/100),rev=officeTripPose(down,down.duration*(1-i/100));assert.ok(p.elevation>=last-1e-8);last=p.elevation;
      for(const axis of ['x','z','elevation'])assert.ok(Math.abs(p[axis]-rev[axis])<1e-7,axis);
      for(const v of Object.values(p))assert.ok(Number.isFinite(v));
    }
    assert.equal(officeTripPose(up,-24).progress,0);assert.equal(officeTripPose(up,up.duration+24).progress,1);
    assert.ok(Math.abs(last-3.12*(b-a))<1e-8);
  }
  const plan=officeTrip(1,2,'stairs'),pose=t=>officeTripPose(plan,t*plan.duration);
  assert.ok(pose(.41).z<pose(0).z);assert.ok(pose(.59).x>pose(.41).x);assert.ok(pose(1).z>pose(.59).z);
  assert.ok(Math.abs(pose(.44).elevation-pose(.56).elevation)<1e-7);
});

test('office entrance admits the continuous front aisle, not the shaft, the stair void or the guardrail',async()=>{
  const {officeWalkable}=await import('../public/office-scene.js');
  for(const floor of [1,2,3]){
    for(let i=0;i<=108;i++)assert.ok(officeWalkable(.28+i/10,3.92,floor),'open approach '+floor+'/'+i);
    for(const [x,z] of [[7.25,2.5],[8.18,0],[9.62,1],[11.13,2.15],[11.13,4.6],[12,3.5],[-8,3],[0,5],[NaN,3],[11,Infinity]])assert.equal(officeWalkable(x,z,floor),false);
    assert.equal(officeWalkable(11.13,3.55,floor),true);
  }
  assert.equal(officeWalkable(0,3.92,4),false);
});

test('collector and receipt clocks both bound liveness; fixed snapshots never stay fresh',()=>{
  const rows=[event(20,'session','end'),event(1,'session','start'),event(20,'risk-juror','end')];
  const raw={version:1,mode:'live',source:'claude-code-hooks',stale:false,serverAt:at(20),events:rows};
  const read=(s,changes={})=>readOfficeSnapshot({...raw,...changes},start+s*1000);
  const fresh=read(25);
  assert.equal(fresh.stale,false);
  assert.deepEqual(fresh.events.map(e=>[e.role,e.kind]),[['session','start'],['session','end'],['risk-juror','end']]);
  assert.equal(rows[0].kind,'end');
  assert.equal(read(110).stale,false);assert.equal(read(111).stale,true);
  assert.equal(read(22,{stale:true}).stale,true);
  assert.equal(read(121,{serverAt:at(121)}).stale,true);
  assert.equal(read(10).stale,true);
  assert.equal(read(22,{serverAt:undefined}).stale,true);
  assert.equal(read(22,{events:[event(22,'session','work')]}).events.length,0);
  assert.equal(read(22,{events:[]}).stale,true);
});