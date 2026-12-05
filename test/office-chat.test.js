import test from 'node:test';
import assert from 'node:assert/strict';
import {createOfficeChat,mountOfficeChat} from '../public/office-chat.js';
import {officeDemoEvents} from '../public/office-state.js';

const at='2026-12-05T14:00:00.000Z';
const from='krx-review-coordinator', to='debate-triage';
const event=(overrides={})=>({at,run:'demo',role:from,target:to,kind:'handoff',...overrides});
const make=()=>createOfficeChat({now:()=>Date.parse(at)+2000});

test('demo handoffs become clearly artificial sender and recipient lines in team and either DM',()=>{
  const chat=make();chat.update({mode:'demo',events:officeDemoEvents(Date.parse(at),5)});
  const messages=chat.read().items.filter(x=>x.type==='demo');
  assert.equal(messages.length,2);
  assert.deepEqual(messages.map(x=>[x.sender,x.target]),[[from,to],[to,from]]);
  assert.ok(chat.openDM(to));
  assert.deepEqual(chat.read().items.filter(x=>x.type==='demo'),messages);
  assert.ok(chat.openDM('evidence-juror'));
  assert.equal(chat.read().items.length,0);
  assert.equal(chat.openDM('<script>'),false);
});

test('live and file notifications never become fictional replies and scrub all unrecognized contents',()=>{
  for(const mode of ['live','file','replay']){
    const chat=make();chat.update({mode,events:[
      event({run:'private-test-session',prompt:'account secret',text:'typed input',tool_result:{token:'unsafe internal output'}}),
      event({run:'private-test-session',target:'unknown'}),
      event({run:'private-test-session',role:'not-a-role'}),
      event({run:'private-test-session',kind:'credential'}),
    ]});
    const {items}=chat.read();
    assert.equal(items.length,1);
    assert.deepEqual(items.map(x=>[x.type,x.sender,x.target]),[['fact',from,to]]);
    assert.doesNotMatch(JSON.stringify(items),/private-test-session|account secret|typed input|unsafe internal output/);
  }
  const chat=make();chat.update({mode:'live',events:[event()]});
  assert.equal(chat.read().items[0].type,'fact','demo run marker does not override live mode');
  chat.update({mode:'waiting',events:[event()]});
  assert.deepEqual(chat.read().items,[]);
});

test('rooms are tab-local, distinctly named, and show only handoffs between members',()=>{
  const chat=make();
  const room=chat.createRoom('  리스크 검토  ');
  assert.ok(room);assert.equal(chat.read().channel.label,'리스크 검토');
  assert.equal(chat.createRoom('리스크 검토'),null);
  const second=chat.createRoom('장 마감');assert.ok(second);
  assert.ok(chat.select(room));
  chat.update({mode:'demo',events:[event()]});
  assert.ok(chat.setMember(room,from,true));
  assert.equal(chat.read().items.length,0);
  assert.ok(chat.setMember(room,to,true));
  assert.equal(chat.read().items.length,2);
  assert.ok(chat.setMember(room,to,false));
  assert.equal(chat.read().items.length,0);
  assert.ok(chat.removeRoom(room));
  assert.equal(chat.read().channel.id,'team');
  assert.equal(chat.select(room),false);
  assert.equal(make().read().rooms.length,0);
});

test('local notes are confined to the active channel and returned snapshots cannot alter stored data',()=>{
  const chat=make();assert.ok(chat.openDM(to));
  const text='<img src=x onerror=alert(1)>\n다음 검토';
  assert.ok(chat.post(text));
  assert.equal(chat.read().items[0].text,text,'plain text is retained');
  assert.equal(chat.read().items[0].type,'note');
  const items=chat.read().items;items[0].text='tampered';items.push({});
  assert.equal(chat.read().items[0].text,text);
  assert.ok(chat.openDM(from));
  assert.equal(chat.read().items.length,0);
  assert.ok(chat.select('team'));
  assert.equal(chat.read().items.length,0);
});

test('polling is idempotent for duplicates and rewinding drops future chat lines',()=>{
  const chat=make();const row=event();
  chat.update({mode:'demo',events:[row,row]});
  assert.equal(chat.read().items.length,2);
  chat.update({mode:'demo',events:[row,row]});
  assert.equal(chat.read().items.length,2);
  chat.update({mode:'replay',events:[event({kind:'start'})]});
  assert.equal(chat.read().items.length,1);
  assert.equal(chat.read().items[0].type,'demo-signal');
});

test('invalid text, control characters, and excessive retained content are bounded',()=>{
  const chat=make();
  assert.equal(chat.post('  '),false);
  assert.equal(chat.post('A'.repeat(501)),false);
  assert.equal(chat.post('A\u0000B'),false);
  assert.equal(chat.createRoom('A\u202eB'),null);
  assert.equal(chat.createRoom('A\nB'),null);
  assert.equal(chat.createRoom('A'.repeat(37)),null);
  for(let i=0;i<12;i++)assert.ok(chat.createRoom('검토방 '+i));
  assert.equal(chat.createRoom('하나 더'),null);
  assert.ok(chat.select('team'));
  for(let i=0;i<150;i++)assert.ok(chat.post('메모 '+i));
  assert.equal(chat.read().items.length,60);
  assert.equal(chat.read().items.at(-1).text,'메모 149');
});

test('optional chat mount gracefully leaves existing pages usable with no host',()=>{
  const empty=mountOfficeChat(null);
  empty.update({mode:'demo',events:[event()]});
  assert.equal(empty.openDM(from),false);
  empty.destroy();
});

test('mounted channel builds an actionable room form and renders hostile-looking text literally',()=>{
  class Element {
    constructor(tag,document){
      this.tagName=tag;this.ownerDocument=document;this.children=[];this.dataset={};this.value='';
      this.attrs={};this.callbacks={};this.scrollHeight=0;this.scrollTop=0;this.clientHeight=0;this.textContent='';
      const classes=new Set();this.classList={add:name=>classes.add(name),remove:name=>classes.delete(name)};
    }
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    setAttribute(key,value){this.attrs[key]=value;}
    addEventListener(name,fn){this.callbacks[name]=fn;}
    focus(){this.ownerDocument.activeElement=this;}
    // Simulate semantic operations without parsing any HTML.
    trigger(name){this.callbacks[name]?.({preventDefault(){}});}
  }
  const doc={createElement:tag=>new Element(tag,doc)};
  const host=doc.createElement('section');
  const all=node=>[node,...node.children.flatMap(all)];
  const get=(tag,attr,val)=>all(host).find(e=>e.tagName===tag&&e.attrs[attr]===val);
  const chat=mountOfficeChat(host,{now:()=>Date.parse(at)});
  const input=get('input','aria-label','새 채팅방 이름');
  input.value='<i>새 방</i>';
  all(host).find(e=>e.className==='office-chat-room-form').trigger('submit');
  assert.equal(all(host).find(e=>e.tagName==='h3').textContent,'<i>새 방</i>');
  assert.equal(all(host).some(e=>e.tagName==='i'),false);
  const note=get('textarea','aria-label','이 채널에 로컬 메모 남기기');
  note.value='<img src=x onerror=alert(1)>';
  all(host).find(e=>e.className==='office-chat-message-form').trigger('submit');
  assert.ok(all(host).some(e=>e.tagName==='p'&&e.textContent==='<img src=x onerror=alert(1)>'));
  assert.equal(all(host).some(e=>e.tagName==='img'),false);
  assert.ok(chat.openDM(to));
  assert.equal(all(host).find(e=>e.tagName==='h3').textContent.endsWith(' · DM'),true);
  assert.equal(all(host).some(e=>e.tagName==='p'&&e.textContent.startsWith('<img')),false);
  chat.destroy();assert.deepEqual(host.children,[]);
  assert.equal(chat.openDM(from),false);
});
