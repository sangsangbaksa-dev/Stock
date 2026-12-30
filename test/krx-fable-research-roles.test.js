import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {krxReviewRoles,krxReviewTeamGroups} from '../public/krx-review-roles.js';
import {officeRole,readOfficeSnapshot} from '../public/office-state.js';
import {stationById} from '../public/agents-state.js';
const keys=['scenario','news','outcome','strategy'];
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('four Fable research roles share the same model across project definitions and the office',()=>{
  const coordinator=read('.claude/agents/krx-review-coordinator.md');
  const agentTools=coordinator.match(/^tools: Agent\(([^)]+)\)/m)[1].split(', ');
  const docs=read('public/market-desk-guide.md');
  const optional=krxReviewTeamGroups.at(-1).roles;
  for(const key of keys){
    const role=krxReviewRoles[key];
    const config=read('.claude/agents/'+role.name+'.md').split('---')[1];
    assert.equal(role.model,'Fable');
    assert.equal(role.effort,'high');
    assert.match(config,/^model: claude-fable-5-2$/m);
    assert.match(config,/^effort: high$/m);
    assert.match(config,/^maxTurns: 1$/m);
    assert.match(config,/^tools: TodoWrite$/m);
    assert.ok(agentTools.includes(role.name));
    assert.ok(docs.includes(role.name));
    assert.ok(optional.includes(role));
    assert.equal(officeRole.get(role.name),role);
    assert.equal(stationById.get(role.name).model,'Fable');
    assert.ok(krxReviewTeamGroups.slice(0,-1).every(group=>!group.roles.includes(role)));
  }
});

test('research station shows only allowlisted hook metadata, never raw prompt content',()=>{
  const at='2026-12-09T03:30:00.000Z';
  const events=keys.map(key=>({at,run:'research',role:krxReviewRoles[key].name,kind:'start',prompt:'private prompt',order:'not an order'}));
  const received=readOfficeSnapshot({version:1,mode:'live',source:'claude-code-hooks',events});
  assert.deepEqual(received.events,events.map(({prompt,order,...safe})=>safe));
});

test('midterm Fable opinion sits in the ordinary flow but never votes or reaches urgent reviews',async()=>{
  const role=krxReviewRoles.midterm;
  const config=read('.claude/agents/'+role.name+'.md').split('---')[1];
  assert.equal(role.name,'krx-midterm-analyst');
  assert.equal(role.model,'Fable');
  assert.match(config,/^model: claude-fable-5-2$/m);
  assert.match(config,/^effort: high$/m);
  assert.match(config,/^maxTurns: 1$/m);
  assert.match(config,/^tools: TodoWrite$/m);
  const coordinator=read('.claude/agents/krx-review-coordinator.md');
  assert.ok(coordinator.match(/^tools: Agent\(([^)]+)\)/m)[1].split(', ').includes(role.name));
  assert.ok(read('public/market-desk-guide.md').includes(role.name));
  assert.ok(krxReviewTeamGroups.find(g=>g.label.startsWith('의견 갈릴 때만')).roles.includes(role));
  assert.equal(stationById.get(role.name).model,'Fable');
  const {juryRoles}=await import('../public/trade-case.js');
  assert.ok(!juryRoles.includes('중기'));
  const {FLOW}=await import('../public/engine-tools.js');
  assert.ok(FLOW.find(c=>c.stage==='토론').ids.includes(role.name));
});
