import test from 'node:test';
import assert from 'node:assert/strict';
import {commandRecord,koreanCommandDay,restoreCommandDraft,startCommandForm} from '../public/commands.js';

test('command exports exactly the shared schema and checks real calendar dates in KST',()=>{
  const today=koreanCommandDay(new Date('2026-12-04T15:00:00.000Z'));
  assert.equal(today,'2026-12-05');
  assert.throws(()=>commandRecord('bad','2026-12-05',''),/운용 모드/);
  assert.throws(()=>commandRecord('urgent-only','2026-02-29','',{today}),/종료일을 선택/);
  assert.throws(()=>commandRecord('observe-only','2026-12-04','',{today}),/오늘 또는 이후/);
  assert.throws(()=>commandRecord('normal',null,'a'.repeat(601)),/600자/);
  assert.deepEqual(commandRecord('urgent-only',today,'메모',{today}),{version:1,mode:'urgent-only',untilDate:today,note:'메모'});
  assert.deepEqual(commandRecord('normal',today,'메모',{today}),{version:1,mode:'normal',untilDate:null,note:'메모'});
});

test('restored text is data, expired draft remains editable, unexpected fields do not survive',()=>{
  const note='<script>alert(1)</script>\n&';
  const raw=JSON.stringify({version:1,mode:'observe-only',untilDate:'2020-02-29',note,__extra:'ignore'});
  assert.deepEqual(restoreCommandDraft(raw),{version:1,mode:'observe-only',untilDate:'2020-02-29',note});
  assert.throws(()=>restoreCommandDraft('{"version":2}'),/명령 형식/);
});

function fixture({deny=false}={}) {
  class Node extends EventTarget {
    dataset={};
    disabled=false;
    click(){this.dispatchEvent(new Event('click'))}
    remove(){this.removed=true}
    reportValidity(){return true}
  }
  const controls=new Map(['desk-command-form','command-mode','command-until','command-note','command-save',
    'command-download','command-status'].map(id=>[id,new Node()]));
  const memory=new Map(),downloads=[],revoked=[];
  const doc={getElementById:id=>controls.get(id),createElement:()=>new Node(),body:{append(link){downloads.at(-1).link=link;}}};
  const win={localStorage:{getItem:key=>memory.get(key)??null,setItem(key,value){
    if(deny) throw Error('blocked'); memory.set(key,value);
  }}, URL:{createObjectURL(blob){downloads.push({blob});return 'blob:local';},revokeObjectURL:url=>revoked.push(url)},
  setTimeout(fn){fn();}};
  startCommandForm(doc,win);
  return {get:name=>controls.get('command-'+name),memory,downloads,revoked,doc,win};
}

test('Save is local, download is a separate Blob, and the memo is restored as a textarea value',async()=>{
  const f=fixture(), note='<b>관찰</b>\n두 번째 줄';
  f.get('mode').value='urgent-only'; f.get('mode').dispatchEvent(new Event('change'));
  assert.equal(f.get('until').disabled,false);
  assert.equal(f.get('until').required,true);
  f.get('until').value='2099-12-31'; f.get('note').value=note;
  f.get('save').click();
  assert.equal(f.memory.size,1);
  assert.equal(f.downloads.length,0);
  f.get('download').click();
  const [{blob,link}]=f.downloads;
  assert.equal(link.download,'market-desk-command.json');
  assert.equal(link.removed,true);
  assert.deepEqual(f.revoked,['blob:local']);
  assert.deepEqual(JSON.parse(await blob.text()),{version:1,mode:'urgent-only',untilDate:'2099-12-31',note});
  f.get('note').value='changed';
  startCommandForm(f.doc,f.win);
  assert.equal(f.get('note').value,note);
});

test('storage denial is explicit and export remains available',()=>{
  const f=fixture({deny:true});
  f.get('save').click();
  assert.match(f.get('status').textContent,/저장하지 못했습니다/);
  assert.equal(f.memory.size,0);
  f.get('download').click();
  assert.equal(f.downloads.length,1);
});

function syncUi({role='owner',existing=true,date='2099-12-10',confirm=true}={}) {
  const ids=['desk-command-form','command-mode','command-until','command-note','command-save','command-download',
    'command-status','command-publish','command-unlock-form','command-access-code','command-unlock',
    'command-connected','command-sync-status','command-version','command-refresh','command-lock','command-load-draft',
    'command-summary','command-live-mode','command-live-until','command-live-note'];
  class Node extends EventTarget {
    dataset={};
    reportValidity(){return true}
    click(){this.dispatchEvent(new Event('click'))}
  }
  const controls=new Map(ids.map(id=>[id,new Node()]));
  const local={version:1,mode:'urgent-only',untilDate:date,note:'기존 기기 초안'};
  const shared={version:1,mode:'normal',untilDate:null,note:'서버에서 저장한 메모'};
  const apiCalls=[];
  const doc=new EventTarget();
  doc.getElementById=id=>controls.get(id);
  const win={
    confirm:()=>confirm,
    localStorage:{getItem:()=>existing?JSON.stringify(local):null},
    async fetch(_url,{method,body,headers}){
      apiCalls.push({method,body,headers});
      return {ok:true,json:async()=>({
        role,command:body?JSON.parse(body):shared,revision:'"rev1"',effectiveMode:'normal',updatedAt:'2026-12-04T05:55:00Z',
      })};
    }
  };
  startCommandForm(doc,win);
  return {note:local.note,inputs:name=>controls.get('command-'+name),apiCalls};
}

const rendered=()=>new Promise(resolve=>setImmediate(resolve));
test('the owner can load the previous device draft without publishing it',async()=>{
  const f=syncUi();
  await rendered();
  assert.equal(f.inputs('note').value,'서버에서 저장한 메모');
  assert.equal(f.inputs('load-draft').hidden,false);
  f.inputs('load-draft').click();
  assert.equal(f.inputs('until').value,'2099-12-10');
  assert.equal(f.inputs('note').value,f.note);
  assert.equal(f.inputs('live-note').textContent,'서버에서 저장한 메모');
  assert.deepEqual(f.apiCalls.map(c=>c.method),['GET']);
  f.inputs('publish').click();
  await rendered();
  assert.deepEqual(f.apiCalls.map(c=>c.method),['GET','PUT']);
  assert.equal(f.apiCalls[1].headers['If-Match'],'"rev1"');
  assert.equal(JSON.parse(f.apiCalls[1].body).note,f.note);
});

test('loading a device draft cannot be triggered by readers or with no saved draft',async()=>{
  for(const config of [{role:'reader'},{existing:false}]){
    const f=syncUi(config);
    await rendered();
    assert.equal(f.inputs('load-draft').hidden,true);
    f.inputs('load-draft').click();
    assert.equal(f.inputs('note').value,'서버에서 저장한 메모');
    assert.deepEqual(f.apiCalls.map(c=>c.method),['GET']);
  }
});

test('an expired local draft can be revised, but cannot be published as is',async()=>{
  const f=syncUi({date:'2020-12-10'});
  await rendered();
  f.inputs('load-draft').click();
  assert.match(f.inputs('status').textContent,/만료/);
  f.inputs('publish').click();
  assert.deepEqual(f.apiCalls.map(c=>c.method),['GET']);
});

function accountUi({owner=false,allowPending=false,pending=false,authenticate=true,sharedState,failure,loseReply=false,supported=true}={}){
  const ids=['desk-command-form','command-mode','command-until','command-note','command-save','command-download',
    'command-status','command-publish','command-unlock-form','command-access-code','command-unlock',
    'command-connected','command-sync-status','command-version','command-refresh','command-lock','command-load-draft',
    'command-summary','command-live-mode','command-live-until','command-live-note','command-account-entry',
    'command-account-help','command-passkey','command-code','command-code-title','command-credential-label',
    'command-credential-help','command-keep-local'];
  class Node extends EventTarget {
    dataset={};
    open=false;
    reportValidity(){return true;}
    click(){this.dispatchEvent(new Event('click'));}
    focus(){this.focused=true;}
  }
  class FakePublicKey {
    static parseRequestOptionsFromJSON(value){return {...value,parsed:true};}
    toJSON(){return {id:'authenticator-assertion'};}
  }
  const controls=new Map(ids.map(id=>[id,new Node()]));
  const doc=new EventTarget();
  doc.getElementById=id=>controls.get(id);
  doc.visibilityState='visible';
  const form=doc.getElementById('desk-command-form');
  const panel={hidden:false};
  form.closest=()=>panel;
  const calls=[];
  const command=(note)=>({version:1,mode:'normal',untilDate:null,note});
  const state=sharedState??{revision:1,record:command('이미 기기 간에 공유한 메모')};
  let timer, online, leaving=null, signedIn=owner, confirmation=0;
  const win={
    addEventListener(type,fn){if(type==='online')online=fn;if(type==='beforeunload')leaving=fn;},
    removeEventListener(type,fn){if(type==='beforeunload'&&leaving===fn)leaving=null;},
    localStorage:{getItem:()=>null},...(supported?{PublicKeyCredential:FakePublicKey}:{}),
    setInterval(fn,ms){assert.equal(ms,30000);timer=fn;},
    confirm(){confirmation++;return allowPending;},
    navigator:{credentials:{async get({publicKey}){
      assert.equal(publicKey.parsed,true);
      if(!authenticate)throw new DOMException('cancelled','NotAllowedError');
      return new FakePublicKey();
    }}},
    async fetch(url,{method,body,headers,cache,credentials}){
      assert.equal(cache,'no-store');
      assert.equal(credentials,'same-origin');
      const payload=body?JSON.parse(body):null;
      calls.push({url,method,payload,revision:headers?.['If-Match']});
      if (url==='/api/owner-passkey') {
        if(method==='GET')return Response.json({enabled:true,active:!pending,pending});
        if(payload.action==='login-options')return Response.json({challenge:'fixture'});
        assert.deepEqual(payload,{action:'login-verify',response:{id:'authenticator-assertion'}});
        signedIn=true;
        return Response.json({loggedIn:true});
      }
      assert.equal(url,'/api/operator-command');
      if(failure?.offline)throw new TypeError('Failed to fetch');
      if(failure?.status)return Response.json({error:failure.error},{status:failure.status});
      if(!signedIn)return Response.json({error:'unauthorized'},{status:401});
      if(method==='PUT'){
        if(loseReply==='before')throw new TypeError('Failed to fetch');
        if(headers['If-Match']!=='"rev'+state.revision+'"')return Response.json({error:'conflict'},{status:409});
        state.record={...payload,note:payload.note.trim()};
        state.revision++;
        if(loseReply==='after')throw new TypeError('Failed to fetch');
      }
      if(method==='DELETE'){
        signedIn=false;
        return Response.json({ok:true});
      }
      return Response.json({role:'owner',command:state.record,revision:'"rev'+state.revision+'"',
        effectiveMode:state.record.mode,updatedAt:'2026-12-04T05:55:00Z'});
    },
  };
  startCommandForm(doc,win);
  return {get:name=>controls.get('command-'+name),calls,confirmation:()=>confirmation,form,doc,panel,poll:()=>timer(),online:()=>online(),guarded:()=>!!leaving,expire:()=>{signedIn=false;}};
}

test('a new device signs in on the command page and receives the latest shared record without code entry',async()=>{
  const f=accountUi();
  await rendered();
  assert.equal(f.get('passkey').hidden,false);
  assert.equal(f.get('code').open,false);
  assert.equal(f.get('publish').hidden,true);
  assert.equal(f.get('summary').hidden,true);
  f.get('passkey').click();
  await rendered();
  assert.equal(f.get('passkey').hidden,true);
  assert.equal(f.get('code').hidden,true);
  assert.equal(f.get('publish').hidden,false);
  assert.equal(f.get('note').value,'이미 기기 간에 공유한 메모');
  assert.equal(f.get('refresh').focused,true);
  assert.deepEqual(f.calls.map(e=>[e.url,e.method,e.payload?.action]),[
    ['/api/operator-command','GET',undefined],['/api/owner-passkey','GET',undefined],
    ['/api/owner-passkey','POST','login-options'],['/api/owner-passkey','POST','login-verify'],['/api/operator-command','GET',undefined],
  ]);
});

test('passkey cancellation and the first-activation confirmation never unlock records',async()=>{
  const pending=accountUi({pending:true});
  await rendered();
  assert.match(pending.get('code-title').textContent,/초기 계정 설정/);
  pending.get('passkey').click();
  await rendered();
  assert.equal(pending.confirmation(),1);
  assert.deepEqual(pending.calls.map(e=>e.method),['GET','GET']);
  const cancelled=accountUi({authenticate:false});
  await rendered();
  cancelled.get('passkey').click();
  await rendered();
  assert.match(cancelled.get('sync-status').textContent,/인증을 완료하지 않았습니다/);
  assert.equal(cancelled.get('summary').hidden,true);
  assert.equal(cancelled.get('publish').hidden,true);
  assert.equal(cancelled.calls.length,3);
});

test('two account sessions sync the complete record; a dirty or hidden editor is not overwritten',async(t)=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const sharedState={revision:1,record:{version:1,mode:'normal',untilDate:null,note:'변경 전'}};
  const desktop=accountUi({owner:true,sharedState});
  const mobile=accountUi({owner:true,sharedState});
  await rendered();
  assert.deepEqual(desktop.calls.map(e=>e.method),['GET']);
  assert.deepEqual(mobile.calls.map(e=>e.method),['GET']);
  desktop.get('mode').value='urgent-only';
  desktop.get('until').value='2099-12-10';
  desktop.get('note').value='첫 번째 줄\n두 번째 줄';
  desktop.get('publish').click();
  await rendered();

  now+=30000;
  await mobile.poll();
  assert.equal(mobile.get('mode').value,'urgent-only');
  assert.equal(mobile.get('until').value,'2099-12-10');
  assert.equal(mobile.get('note').value,'첫 번째 줄\n두 번째 줄');
  assert.match(mobile.get('sync-status').textContent,/반영/);

  mobile.get('note').value='다른 기기에서 쓰는 중';
  mobile.form.dispatchEvent(new Event('input'));
  desktop.get('mode').value='observe-only';
  desktop.get('until').value='2099-12-20';
  desktop.get('note').value='데스크톱에서 다시 저장';
  desktop.get('publish').click();
  await rendered();

  now+=30000;
  await mobile.poll();
  assert.equal(mobile.get('note').value,'다른 기기에서 쓰는 중');
  assert.equal(mobile.get('mode').value,'urgent-only');
  assert.equal(mobile.get('until').value,'2099-12-10');
  assert.equal(mobile.get('live-note').textContent,'데스크톱에서 다시 저장');
  assert.equal(mobile.get('keep-local').hidden,false);
  assert.equal(mobile.get('publish').disabled,true);
  assert.match(mobile.get('sync-status').textContent,/다른 기기에서 공유 명령을 변경/);
  mobile.get('publish').click(); // A stale editor cannot send any write.
  mobile.get('refresh').click(); // Confirmation denies discarding unsaved changes.
  await rendered();
  assert.deepEqual(mobile.calls.map(e=>e.method),['GET','GET','GET']);
  desktop.panel.hidden=true;
  await desktop.poll();
  assert.deepEqual(desktop.calls.map(e=>e.method),['GET','PUT','PUT']);

  mobile.get('keep-local').click(); // Explicitly keeping the draft checks the latest version again.
  await rendered();
  assert.equal(mobile.get('note').value,'다른 기기에서 쓰는 중');
  assert.equal(mobile.get('mode').value,'observe-only');
  assert.equal(mobile.get('until').value,'2099-12-20');
  assert.equal(mobile.get('publish').disabled,false);
  assert.equal(mobile.get('keep-local').hidden,true);
  assert.equal(sharedState.record.note,'데스크톱에서 다시 저장');
  mobile.get('publish').click();
  await rendered();
  assert.deepEqual(mobile.calls.map(e=>e.method),['GET','GET','GET','GET','PUT']);
  assert.equal(mobile.calls.at(-1).revision,'"rev3"');
  assert.deepEqual(sharedState.record,{version:1,mode:'observe-only',untilDate:'2099-12-20',note:'다른 기기에서 쓰는 중'});
});

test('session expiry stops displaying a previously shared command and restores the account entry',async(t)=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=accountUi({owner:true});
  await rendered();
  f.expire();
  now+=30000;
  await f.poll();
  assert.equal(f.get('passkey').hidden,false);
  assert.equal(f.get('publish').hidden,true);
  assert.equal(f.get('summary').hidden,true);
  assert.equal(f.get('note').value,'');
  assert.match(f.get('sync-status').textContent,/연결이 끝났습니다/);
});


test('a write conflict retrieves the latest version and cannot be cleared against a newer unseen revision',async()=>{
  const command=note=>({version:1,mode:'normal',untilDate:null,note});
  const sharedState={revision:1,record:command('편집 시작 기준')};
  const f=accountUi({owner:true,sharedState});
  await rendered();
  f.get('mode').value='observe-only';
  f.get('until').value='2099-11-01';
  f.get('note').value='내 초안';
  f.form.dispatchEvent(new Event('input'));
  sharedState.revision++;
  sharedState.record=command('다른 기기 변경');
  f.get('publish').click();
  await rendered();
  assert.deepEqual(f.calls.map(e=>e.method),['GET','PUT','GET']);
  assert.equal(f.calls[1].revision,'"rev1"');
  assert.equal(f.get('note').value,'내 초안');
  assert.equal(f.get('live-note').textContent,'다른 기기 변경');
  assert.equal(f.get('publish').disabled,true);

  sharedState.revision++;
  sharedState.record=command('새로운 다른 기기 변경');
  f.get('keep-local').click();
  await rendered();
  assert.equal(f.get('live-note').textContent,'새로운 다른 기기 변경');
  assert.equal(f.get('publish').disabled,true);
  assert.match(f.get('sync-status').textContent,/공유본이 다시 바뀌었습니다/);
  assert.equal(f.get('note').value,'내 초안');
  f.get('keep-local').click();
  await rendered();
  assert.equal(f.get('publish').disabled,false);

  sharedState.revision++;
  sharedState.record=command('마지막 순간에 저장');
  f.get('publish').click();
  await rendered();
  assert.equal(f.calls.at(-2).revision,'"rev3"');
  assert.deepEqual(f.calls.at(-2).payload,{version:1,mode:'observe-only',untilDate:'2099-11-01',note:'내 초안'});
  assert.equal(f.get('mode').value,'observe-only');
  assert.equal(f.get('until').value,'2099-11-01');
  assert.equal(f.get('live-note').textContent,'마지막 순간에 저장');
  assert.equal(f.get('publish').disabled,true);
  assert.equal(sharedState.record.note,'마지막 순간에 저장');
});

test('expiry during editing hides the shared command without losing the draft or resetting its original revision',async(t)=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const sharedState={revision:1,record:{version:1,mode:'normal',untilDate:null,note:'최초 공유본'}};
  const f=accountUi({owner:true,sharedState});
  await rendered();
  f.get('note').value='만료 전부터 작성한 메모';
  f.form.dispatchEvent(new Event('input'));
  f.expire();
  now+=30000;
  await f.poll();
  assert.equal(f.get('passkey').hidden,false);
  assert.equal(f.get('publish').hidden,true);
  assert.equal(f.get('live-note').textContent,'');
  assert.equal(f.get('note').value,'만료 전부터 작성한 메모');
  sharedState.revision++;
  sharedState.record={...sharedState.record,note:'다시 로그인하기 전 변경'};
  f.get('passkey').click();
  await rendered();
  assert.equal(f.get('note').value,'만료 전부터 작성한 메모');
  assert.equal(f.get('live-note').textContent,'다시 로그인하기 전 변경');
  assert.equal(f.get('publish').disabled,true);
  assert.equal(f.get('keep-local').hidden,false);
});


test('keeping a locally changed mode treats the date as part of that rule while retaining the latest untouched note',async()=>{
  const record={version:1,mode:'urgent-only',untilDate:'2099-10-11',note:'초기 메모'};
  const sharedState={revision:1,record};
  const f=accountUi({owner:true,sharedState});
  await rendered();
  f.get('mode').value='observe-only';
  f.form.dispatchEvent(new Event('input'));
  sharedState.revision++;
  sharedState.record={...record,untilDate:'2099-10-21',note:'다른 기기 메모'};
  f.get('publish').click();
  await rendered();
  f.get('keep-local').click();
  await rendered();
  assert.equal(f.get('mode').value,'observe-only');
  assert.equal(f.get('until').value,'2099-10-11');
  assert.equal(f.get('note').value,'다른 기기 메모');
  assert.equal(sharedState.record.mode,'urgent-only');
  assert.deepEqual(f.calls.map(e=>e.method),['GET','PUT','GET','GET']);
});

test('an unconfigured deployment names the next step on the command page without an error tone',async()=>{
  const f=accountUi({owner:true,failure:{status:503,error:'not-configured'}});
  await rendered();
  assert.match(f.get('sync-status').textContent,/Vercel.*Blob.*MARKET_DESK_SESSION_SECRET.*다시 배포/);
  assert.equal(f.get('sync-status').dataset.error,'false');
  assert.equal(f.get('save').disabled,false);
  const outage=accountUi({owner:true,failure:{status:503,error:'store-unavailable'}});
  await rendered();
  assert.doesNotMatch(outage.get('sync-status').textContent,/MARKET_DESK/);
  assert.equal(outage.get('sync-status').dataset.error,'true');
  const alias=accountUi({owner:true,failure:{status:403,error:'origin'}});
  await rendered();
  assert.match(alias.get('sync-status').textContent,/https:\/\/stock-market-desk-phi\.vercel\.app\//);
});

test('a save whose reply was lost is recognised as saved on the next read, not as another device\'s change',async(t)=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const sharedState={revision:1,record:{version:1,mode:'normal',untilDate:null,note:'이전 메모'}};
  const f=accountUi({owner:true,sharedState,loseReply:'after'});
  await rendered();
  f.get('mode').value='observe-only';
  f.get('until').value='2099-12-31';
  f.get('note').value='연말 관찰만 ';
  f.form.dispatchEvent(new Event('input'));
  f.get('publish').click();
  await rendered();
  assert.equal(sharedState.revision,2);
  assert.match(f.get('sync-status').textContent,/저장됐는지 확인하지 못했습니다/);
  assert.equal(f.get('note').value,'연말 관찰만 ');
  now+=30000;
  await f.poll();
  assert.match(f.get('sync-status').textContent,/저장돼 있습니다/);
  assert.equal(f.get('sync-status').dataset.error,'false');
  assert.equal(f.get('keep-local').hidden,true);
  assert.equal(f.get('publish').disabled,false);
  assert.equal(f.get('live-until').textContent,'2099-12-31');
});

test('coming back online rechecks the shared command at once',async(t)=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=accountUi({owner:true});
  await rendered();
  now+=5000;
  f.online();
  await rendered();
  assert.deepEqual(f.calls.map(e=>e.method),['GET','GET']);
});

test('an end date beyond what the server accepts is refused before saving or exporting',()=>{
  assert.throws(()=>commandRecord('observe-only','2126-12-31','',{today:'2026-12-24'}),/2099년까지/);
  assert.equal(commandRecord('observe-only','2099-12-31','',{today:'2026-12-24'}).untilDate,'2099-12-31');
});

test('year-end limits last through Dec 31 in Seoul and end at midnight',()=>{
  const day=at=>koreanCommandDay(new Date(at));
  assert.equal(day('2026-12-31T14:59:59.999Z'),'2026-12-31');
  assert.equal(day('2026-12-31T15:00:00.000Z'),'2027-01-01');
  assert.equal(commandRecord('observe-only','2026-12-31','',{today:'2026-12-31'}).untilDate,'2026-12-31');
  assert.throws(()=>commandRecord('observe-only','2026-12-31','',{today:'2027-01-01'}),/오늘 또는 이후/);
});

test('a save that never arrived says so, and edits after a lost reply continue from our own version',async(t)=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const record={version:1,mode:'normal',untilDate:null,note:'이전 메모'};
  const missed=accountUi({owner:true,sharedState:{revision:1,record},loseReply:'before'});
  await rendered();
  missed.get('note').value='보낸 메모';
  missed.form.dispatchEvent(new Event('input'));
  missed.get('publish').click();
  await rendered();
  now+=30000;
  await missed.poll();
  assert.match(missed.get('sync-status').textContent,/반영되지 않았습니다.*공유 저장을 다시/);
  assert.equal(missed.get('note').value,'보낸 메모');
  assert.equal(missed.get('publish').disabled,false);

  const landed=accountUi({owner:true,sharedState:{revision:1,record},loseReply:'after'});
  await rendered();
  landed.get('note').value='보낸 메모';
  landed.form.dispatchEvent(new Event('input'));
  landed.get('publish').click();
  await rendered();
  landed.get('note').value='보낸 뒤 고친 메모';
  landed.form.dispatchEvent(new Event('input'));
  now+=30000;
  await landed.poll();
  assert.match(landed.get('sync-status').textContent,/앞서 보낸 저장이 완료됐습니다/);
  assert.equal(landed.get('note').value,'보낸 뒤 고친 메모');
  assert.equal(landed.get('publish').disabled,false);
  landed.get('publish').click();
  await rendered();
  assert.equal(landed.calls.at(-1).revision,'"rev2"');
});

test('a first read that fails offline is retried without a page reload',async(t)=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const failure={offline:true};
  const f=accountUi({owner:true,failure});
  await rendered();
  assert.match(f.get('sync-status').textContent,/인터넷 연결을 확인/);
  assert.equal(f.get('connected').hidden,true);
  failure.offline=false;
  now+=30000;
  await f.poll();
  await rendered();
  assert.equal(f.get('publish').hidden,false);
  assert.equal(f.get('note').value,'이미 기기 간에 공유한 메모');
});

test('leaving the page warns only while an edit is unsaved',async()=>{
  const f=accountUi({owner:true});
  await rendered();
  assert.equal(f.guarded(),false);
  f.get('note').value='아직 저장하지 않은 메모';
  f.form.dispatchEvent(new Event('input'));
  assert.equal(f.guarded(),true);
  f.get('publish').click();
  await rendered();
  assert.equal(f.guarded(),false);
});

test('a browser without passkey support is told why there is no sign-in button',async()=>{
  const f=accountUi({supported:false});
  await rendered();
  assert.equal(f.get('passkey').hidden,true);
  assert.match(f.get('sync-status').textContent,/패스키를 지원하지 않습니다.*Chrome.*Safari/);
  const ready=accountUi();
  await rendered();
  assert.match(ready.get('sync-status').textContent,/패스키로 로그인하면/);
});
