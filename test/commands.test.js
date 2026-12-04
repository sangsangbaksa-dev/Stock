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
