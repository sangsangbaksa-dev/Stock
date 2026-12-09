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
    assert.match(config,/^model: claude-opus-5-5$/m); // 2026-12-10 하루 대체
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
