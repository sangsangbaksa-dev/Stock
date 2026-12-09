import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {startMemberLanding} from '../public/member.js';

test('landing native submit can only log in and requires explicit, valid account creation',async()=>{
  const markup=await readFile(new URL('../public/landing.html',import.meta.url),'utf8');
  assert.match(markup,/id="member-operator-signin" href="\/\?view=account"/);
  const match=markup.match(/<form id="member-form"[^>]*>[\s\S]*?<\/form>/);
  assert.ok(match);
  assert.equal((match[0].match(/type="submit"/g)||[]).length,1);
  assert.match(match[0],/type="submit">로그인<\/button>/);
  assert.match(match[0],/id="member-create" type="button">계정 만들기<\/button>/);
  const el=()=>({value:'',handlers:new Map(),addEventListener(type,fn){this.handlers.set(type,fn);}});
  const elements=new Map(['member-form','member-id','member-password','member-form-state',
    'member-open-guide','member-create','member-form-controls'].map(id=>[id,el()]));
  const form=elements.get('member-form'),login=el(),create=elements.get('member-create');
  const pass=elements.get('member-password'),id=elements.get('member-id');
  let valid=false;
  form.reportValidity=()=>valid;
  form.querySelectorAll=()=>[login];
  const requests=[],jumps=[];
  startMemberLanding({getElementById:id=>elements.get(id)},{location:{assign:x=>jumps.push(x)}},async(_url,opts)=>{
    if(!opts.body)return new Response(JSON.stringify({status:'signed-out'}));
    const body=JSON.parse(opts.body);requests.push(body.action);
    return new Response(JSON.stringify({error:'credentials'}),{status:401});
  });
  id.value='fake-account';pass.value='synthetic-password';
  create.handlers.get('click')();
  assert.deepEqual(requests,[]);
  let prevented=false;
  form.handlers.get('submit')({preventDefault(){prevented=true;},submitter:{value:'signup'}});
  assert.equal(prevented,true);
  assert.deepEqual(requests,['login']);
  await new Promise(r=>setImmediate(r));
  assert.equal(pass.value,'');
  valid=true;pass.value='synthetic-password';
  create.handlers.get('click')();create.handlers.get('click')();
  assert.deepEqual(requests,['login','signup']);
  await new Promise(r=>setImmediate(r));
  id.value=' WaLdO ';pass.value='synthetic-password';
  id.handlers.get('blur')();
  assert.match(elements.get('member-form-state').textContent,/패스키 로그인/);
  form.handlers.get('submit')({preventDefault(){}});
  assert.deepEqual(requests,['login','signup']);
  assert.deepEqual(jumps,[]);
});
