import test from 'node:test';
import assert from 'node:assert/strict';
import {validOfficeEvent} from '../lib/krx-office-events.js';
import {readOfficeReplay,readOfficeSnapshot,reduceOffice} from '../public/office-state.js';
import {buildOfficeTerminal} from '../public/office-terminal.js';

const at='2026-12-07T00:30:00.000Z';
const run='0123456789abcdef';
const signal=(role,kind,extra={})=>({at,run,role,kind,...extra});
const snapshot=events=>readOfficeSnapshot({version:1,mode:'live',source:'claude-code-hooks',serverAt:at,events});
const replay=events=>readOfficeReplay({version:1,kind:'market-desk-office-replay',recordedAt:at,events});

test('scheduled browser signals and replays enforce the local writer lifecycle and handoff constraints',()=>{
  const names=['scheduled-normal','scheduled-urgent'];
  const accepted=names.flatMap(role=>['start','end','error'].map(kind=>signal(role,kind)));
  accepted.push(signal('session','handoff',{target:'risk-juror'}),signal('risk-juror','handoff',{actor:'abcd1234abcd1234',target:'session'}));
  const rejected=names.flatMap(role=>[
    ...['work','idle'].map(kind=>signal(role,kind)),
    signal(role,'handoff',{target:'risk-juror'}),
    signal('session','handoff',{target:role}),
  ]);
  assert.ok(accepted.every(validOfficeEvent));
  assert.ok(rejected.every(row=>validOfficeEvent(row)===null));
  assert.deepEqual(snapshot([...accepted,...rejected]).events,accepted);
  const legitimate=replay(accepted);
  assert.equal(legitimate.events.length,accepted.length);
  assert.equal(legitimate.events.at(-1).actor,'actor-1');
  assert.equal(buildOfficeTerminal(reduceOffice(legitimate.events,{run:'run-1',now:Date.parse(at)})).watchCount,0);
  for(const row of rejected) assert.equal(replay([...accepted,row]),null);
});

test('an inadmissible receipt cannot be laundered into a scheduled start by browser import',()=>{
  const good=signal('scheduled-urgent','start');
  const bad=[{...good,target:'risk-juror'},{...good,target:null},{...good,run:[run]},
    {...good,run:1234567890123456},{...good,kind:['start']},{...good,role:'risk-juror',kind:['start']}];
  for(const candidate of bad){
    assert.equal(validOfficeEvent(candidate),null);
    const actual=snapshot([candidate]);
    assert.deepEqual(actual.events,[],'an impossible receipt must not light up a desk');
    assert.equal(replay([good,candidate]),null,'an invalid file must not be partially accepted');
  }
  assert.deepEqual(snapshot([good]).events,[good]);
});
