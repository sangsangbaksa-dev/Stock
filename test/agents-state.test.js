import test from 'node:test';
import assert from 'node:assert/strict';
import {STATIONS,ROUTES,stationById,demoEvents,DEMO_SECONDS,stateAt,eventsFromSnapshot,agentLiveFrame} from '../public/agents-state.js';
import {officeRoles} from '../public/office-state.js';
import {stationPosition} from '../public/agents-scene.js';

test('every observed office role has a station, plus the local validate step',()=>{
  for(const r of officeRoles)assert.ok(stationById.has(r.name),r.name);
  assert.equal(stationById.get('kr:validate').model,'local');
  assert.equal(new Set(STATIONS.map(s=>s.id)).size,STATIONS.length);
});

test('routes and demo events only name known stations, in time order',()=>{
  for(const [a,b] of ROUTES){assert.ok(stationById.has(a));assert.ok(stationById.has(b));}
  const events=demoEvents();
  let last=-1;
  for(const e of events){
    assert.ok(stationById.has(e.role),e.role);
    if(e.kind==='handoff')assert.ok(stationById.has(e.target));
    assert.ok(e.t>=last);last=e.t;
    assert.ok(e.t<DEMO_SECONDS);
  }
});

test('urgent path never hands off to general debate or jury roles',()=>{
  const general=new Set(['debate-triage','krx-debate-pro','krx-debate-con','evidence-juror','risk-juror','countercase-juror']);
  for(const e of demoEvents())if(e.role==='krx-urgent-risk'&&e.kind==='handoff')assert.ok(!general.has(e.target));
  for(const [a,b] of ROUTES)if(a==='krx-urgent-risk'||a==='scheduled-urgent')assert.ok(!general.has(b));
});

test('stateAt follows the playhead and ends with every touched role done',()=>{
  const events=demoEvents();
  const early=stateAt(events,5.3);
  assert.equal(early.status.get('debate-triage').status,'active');
  assert.equal(early.status.get('final-judge').status,'idle');
  assert.ok(early.flights.some(f=>f.from==='krx-review-coordinator'&&f.to==='debate-triage'));
  const end=stateAt(events,DEMO_SECONDS);
  assert.equal(end.flights.length,0);
  for(const s of STATIONS){
    const v=end.status.get(s.id).status;
    assert.ok(['done','idle'].includes(v),s.id+':'+v);
  }
  assert.equal(end.count,events.length);
});

test('live snapshots go through the office allowlist',()=>{
  assert.equal(eventsFromSnapshot({version:1,mode:'live'}),null);
  const rows=eventsFromSnapshot({version:1,mode:'live',source:'claude-code-hooks',events:[
    {at:'2026-12-09T00:00:00.000Z',run:'abc',role:'krx-review-coordinator',kind:'start'},
    {at:'2026-12-09T00:00:02.000Z',run:'abc',role:'krx-review-coordinator',kind:'handoff',target:'debate-triage'},
    {at:'2026-12-09T00:00:03.000Z',run:'abc',role:'not-a-role',kind:'work'},
  ]});
  assert.deepEqual(rows.map(r=>r.t),[0,2]);
});

test('3D positions are finite and stations do not overlap',()=>{
  const pts=STATIONS.map(stationPosition);
  for(const p of pts)assert.ok(p.every(Number.isFinite));
  for(let i=0;i<pts.length;i++)for(let j=i+1;j<pts.length;j++)
    assert.ok(Math.hypot(pts[i][0]-pts[j][0],pts[i][1]-pts[j][1],pts[i][2]-pts[j][2])>1,STATIONS[i].id+' '+STATIONS[j].id);
});

test('a fresh unrelated session cannot reactivate an expired role or terminate another session',()=>{
  const epoch=Date.parse('2026-12-09T01:00:00Z'),at=s=>new Date(epoch+s*1000).toISOString();
  const event=(s,run,role,kind)=>({at:at(s),run,role,kind});
  const snapshot={version:1,mode:'live',source:'claude-code-hooks',serverAt:at(100),events:[
    event(1,'older','risk-juror','work'),event(98,'new','debate-triage','work'),event(99,'third','session','end')
  ]};
  const frame=agentLiveFrame(snapshot,epoch+100000),state=stateAt(frame.events,100,frame.stations);
  assert.equal(frame.stale,false);assert.equal(state.active,1);
  assert.equal(state.status.get('risk-juror').status,'stale');
  assert.equal(state.status.get('debate-triage').status,'working');
});
