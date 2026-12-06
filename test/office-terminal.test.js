import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOfficeTerminal,filterOfficeTerminalSignals} from '../public/office-terminal.js';
import {officeDemoEvents,officeRoles,reduceOffice,officeAllRuns} from '../public/office-state.js';

const epoch=Date.parse('2026-12-05T00:00:00Z');
const sample=officeDemoEvents(epoch,39);
const at=s=>new Date(epoch+s*1000).toISOString();
const stateAt=s=>reduceOffice(sample,{now:epoch+s*1000,mode:'demo',run:'demo'});

test('terminal groups each actual Market Desk role once; without observations no role is shown as completed',()=>{
  const view=buildOfficeTerminal(reduceOffice([]));
  assert.deepEqual(view.groups.flatMap(g=>g.rows.map(r=>r.role)).sort(),officeRoles.map(r=>r.name).sort());
  assert.ok(view.groups.every(g=>g.rows.every(r=>r.code==='none'&&r.status==='미관측')));
  assert.equal(view.observed,0);assert.equal(view.first,null);assert.equal(view.last,null);
});

test('terminal consumes the identical replay slice and labels counts as hook signals',()=>{
  const t=buildOfficeTerminal(stateAt(16));
  assert.equal(t.last,at(16));
  assert.equal(t.count,stateAt(16).events.length);
  assert.equal(t.watchCount,stateAt(16).events.filter(e=>e.kind==='work').length);
  assert.equal(t.groups.find(g=>g.key==='portfolio').events.length,0);
  assert.equal(t.groups.find(g=>g.key==='debate').events.at(-1).role,'krx-debate-con');
  assert.equal(t.recent[0].at,t.last);
  assert.equal(buildOfficeTerminal(stateAt(39)).recent.length,12);
});

test('urgent signals do not imply ordinary debate or portfolio judgment',()=>{
  const rows=[
    {at:at(0),run:'urgent',role:'scheduled-urgent',kind:'start'},
    {at:at(2),run:'urgent',role:'scheduled-urgent',kind:'error'},
    {at:at(3),run:'urgent',role:'krx-urgent-risk',kind:'start'},
  ];
  const view=buildOfficeTerminal(reduceOffice(rows,{now:epoch+3000,run:'urgent'}));
  assert.equal(view.observed,2);
  assert.equal(view.groups[0].rows.find(r=>r.role==='scheduled-urgent').code,'error');
  assert.deepEqual(view.groups.find(g=>g.key==='debate').events,[]);
  assert.deepEqual(view.groups.find(g=>g.key==='portfolio').events,[]);
});

test('switching or aggregating sessions preserves their actual signals and excludes later data',()=>{
  const rows=[{at:at(1),run:'a',role:'scheduled-normal',kind:'work'},
    {at:at(2),run:'b',role:'risk-juror',kind:'error'},
    {at:at(3),run:'b',role:'final-judge',kind:'work'}];
  const take=run=>buildOfficeTerminal(reduceOffice(rows,{run,now:epoch+2000,stale:true}));
  assert.equal(take('a').count,1);assert.equal(take('b').count,1);
  const all=take(officeAllRuns);
  assert.equal(all.count,2);assert.equal(all.last,at(2));
  assert.equal(all.groups[0].rows.find(r=>r.role==='scheduled-normal').code,'stale');
  assert.equal(all.groups[4].rows.find(r=>r.role==='final-judge').code,'none');
});

test('filters inspect the whole visible window before applying the 12-row limit',()=>{
  const entries=[{at:at(1),role:'krx-debate-pro',target:'risk-juror',kind:'handoff'},
    ...Array.from({length:14},(_,i)=>({at:at(i+2),role:'krx-debate-con',kind:'work'}))];
  assert.deepEqual(filterOfficeTerminalSignals(entries,{role:'risk-juror',kind:'handoff'}),{total:1,rows:[entries[0]]});
  assert.deepEqual(filterOfficeTerminalSignals(entries,{role:'krx-debate-pro',kind:'work'}),{total:0,rows:[]});
  const recent=filterOfficeTerminalSignals(entries);
  assert.equal(recent.total,15);assert.equal(recent.rows.length,12);
  assert.equal(recent.rows.at(0),entries.at(-1));
});

test('filter ignores stray targets on events other than handoff and cannot include outside-session data',()=>{
  const events=[{at:at(1),run:'red',role:'risk-juror',kind:'work',target:'final-judge'},
    {at:at(2),run:'blue',role:'final-judge',kind:'error'}];
  const red=buildOfficeTerminal(reduceOffice(events,{run:'red',now:Date.parse(at(2))}));
  assert.equal(red.count,1);
  assert.deepEqual(filterOfficeTerminalSignals(red.signals,{role:'final-judge'}),{total:0,rows:[]});
});
