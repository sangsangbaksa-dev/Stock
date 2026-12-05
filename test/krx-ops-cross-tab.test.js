import test from 'node:test';
import assert from 'node:assert/strict';
import {startKrxHealthPanel} from '../public/krx-health.js';

const key='market-desk.krx-health.v1';
const now=Date.parse('2026-12-04T04:00:00.000Z');
const health=(source,state,minute)=>({version:1,kind:'krx-auto-health',market:'KRX',source,state,
  startedAt:'2026-12-04T03:00:00.000Z',finishedAt:'2026-12-04T03:'+minute+':00.000Z'});
const file=value=>{const json=JSON.stringify(value);return {size:Buffer.byteLength(json),text:async()=>json};};
const delayed=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});
  return {file:{size:512,text:()=>promise},finish(value){resolve(JSON.stringify(value));}};};

function sharedBrowser(){
  const values=new Map(),windows=[],events=[];
  const emit=(sender,key,oldValue,newValue)=>{
    if(oldValue===newValue)return;
    for(const target of windows){
      if(target!==sender)events.push(()=>target.listeners.storage?.({key,oldValue,newValue,storageArea:target.localStorage}));
    }
  };
  const node=()=>({dataset:{},listeners:{},textContent:'',
    addEventListener(name,fn){this.listeners[name]=fn;},focus(){},replaceChildren(){}});
  function open({canWrite=true}={}){
    const ui=new Map(),get=id=>{if(!ui.has(id))ui.set(id,node());return ui.get(id);};
    const doc={getElementById:get,createElement:node}, win=node();
    win.localStorage={getItem:key=>values.get(key)??null,setItem(key,value){
      if(!canWrite)throw Error('quota');
      const before=values.get(key)??null;values.set(key,value);emit(win,key,before,value);
    },removeItem(key){
      if(!canWrite)throw Error('quota');
      const before=values.get(key)??null;values.delete(key);emit(win,key,before,null);
    }};
    windows.push(win);
    startKrxHealthPanel(doc,win,{clock:()=>now});
    const row=source=>get('ops-health-'+source),input=row('file');
    return {row,win,choose(f){input.files=[f];return input.listeners.change();},
      clear(){row('clear').listeners.click();}};
  }
  return {open,events,values,stored:()=>JSON.parse(values.get(key)??'{}'),
    flush(){while(events.length)events.shift()();}};
}

test('a clear removes evidence in the other tab and later unrelated uploads cannot restore it',async()=>{
  const browser=sharedBrowser(),a=browser.open(),b=browser.open();
  await a.choose(file(health('scheduled','rules','30')));
  browser.flush();
  assert.equal(b.row('scheduled').dataset.healthState,'rules');

  a.clear();
  assert.deepEqual(Object.keys(browser.stored()),['clearId']);
  browser.flush();
  assert.equal(b.row('scheduled').dataset.healthState,'');
  assert.match(b.row('message').textContent,/다른 탭에서 지운/);
  await b.choose(file(health('provided','stale','40')));
  browser.flush();
  assert.equal(a.row('provided').dataset.healthState,'stale');
  assert.equal(a.row('scheduled').dataset.healthState,'');
  assert.equal(browser.stored().scheduled,undefined);
});

test('an older pending read cannot cross a clear, and an upload explicitly started after it survives queued events',async()=>{
  const browser=sharedBrowser(),a=browser.open(),b=browser.open();
  await a.choose(file(health('scheduled','rules','30')));
  browser.flush();
  const pre=delayed(),waiting=b.choose(pre.file);
  a.clear();
  await a.choose(file(health('provided','stale','40')));
  // No native events delivered yet, and the current storage key already has a new report.
  pre.finish(health('scheduled','rules','45'));
  await waiting;
  assert.equal(browser.stored().scheduled,undefined);
  assert.equal(browser.stored().provided.state,'stale');

  const post=delayed(),staged=b.choose(post.file);
  browser.flush();
  post.finish(health('scheduled','no-data','50'));
  await staged;
  assert.equal(browser.stored().scheduled.state,'no-data');
  assert.equal(browser.stored().provided.state,'stale');
});

test('unrelated imports merge even before storage events are delivered; quota failure keeps local-only evidence',async()=>{
  const browser=sharedBrowser(),a=browser.open(),b=browser.open();
  const hold=delayed(),loading=b.choose(hold.file);
  await a.choose(file(health('scheduled','rules','30')));
  hold.finish(health('provided','stale','40'));
  await loading;
  assert.equal(browser.stored().scheduled.state,'rules');
  assert.equal(browser.stored().provided.state,'stale');

  const quota=sharedBrowser(),tab=quota.open({canWrite:false});
  await tab.choose(file(health('scheduled','rules','30')));
  await tab.choose(file(health('provided','stale','40')));
  assert.equal(tab.row('scheduled').dataset.healthState,'rules');
  assert.equal(tab.row('provided').dataset.healthState,'stale');
  assert.equal(quota.values.size,0);
  assert.match(tab.row('message').textContent,/브라우저에 저장하지 못했습니다/);
});
