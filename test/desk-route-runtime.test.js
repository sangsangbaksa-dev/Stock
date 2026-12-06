import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeskRuntime} from '../public/navigation.js';
import {startDeskMenu} from '../public/desk-menu.js';
import {cleanupNotice} from '../public/desktop-legacy.js';

function fixture() {
  const removed=[],actions={},mode={},error={hidden:true},feedback={hidden:true};
  const button={addEventListener(k,fn){actions[k]=fn;}};
  return {removed,actions,mode,error,feedback,doc:{getElementById(id){return {mode,'desk-runtime-error':error,'desk-runtime-reload':button,'import-feedback':feedback}[id];}},
    win:{location:{reload(){actions.reloaded=true;}},localStorage:{getItem(){throw new Error('must not read');},removeItem(k){removed.push(k);}}}};
}

test('lightweight entries do not start the trading desk or poll, and only retire obsolete records',()=>{
  for(const first of ['guide','human-guide','commands','account','universe']){
    const f=fixture(),run=createDeskRuntime(f.doc,f.win,()=>assert.fail('unexpected load'));
    assert.equal(run(first),null);assert.equal(run('guide'),null);
    assert.deepEqual(f.removed,['market-desk.desktop.v1','market-desk.desktop.debates.v1']);
    assert.equal(f.mode.textContent,'운용 상태 미조회');assert.equal(f.error.hidden,true);
  }
});

test('every operational entry requests the core once even with two views in flight',async()=>{
  for(const first of ['overview','latest-decision','comparison','portfolio','team','ops','flow']){
    const f=fixture();let loads=0;
    const run=createDeskRuntime(f.doc,f.win,async()=>{loads++;});
    const pending=run(first);assert.equal(pending,run('overview'));
    assert.equal(await pending,true);assert.equal(run('flow'),null);assert.equal(loads,1);
    // The first full core still owns its original import-store cleanup.
    assert.deepEqual(f.removed,[]);
  }
});

test('blocked storage cannot stop navigation or disclose the exception',async()=>{
  const f=fixture();
  Object.defineProperty(f.win,'localStorage',{get(){throw new Error('sensitive message');}});
  const run=createDeskRuntime(f.doc,f.win,async()=>{});
  assert.equal(run('guide'),null);assert.equal(f.feedback.textContent,cleanupNotice);
  assert.equal(f.feedback.hidden,false);assert.equal(await run('portfolio'),true);
});

test('module failure is actionable only on the active operational screen and retryable',async()=>{
  const f=fixture();let attempts=0;
  const run=createDeskRuntime(f.doc,f.win,async()=>{if(++attempts<3)throw new Error('connection failed');});
  assert.equal(await run('overview'),false);
  assert.equal(f.error.hidden,false);
  f.actions.click();assert.equal(f.actions.reloaded,true);
  const retry=run('flow');assert.equal(run('commands'),null);
  assert.equal(await retry,false);assert.equal(f.error.hidden,true);
  assert.equal(f.mode.textContent,'운용 상태 미조회');assert.equal(await run('flow'),true);
  assert.equal(f.error.hidden,true);assert.equal(attempts,3);
});

test('native menu closes on Escape, outside click/focus, history traversal, and page caching',()=>{
  const de={},we={};let focus=null,prevent=0;
  const child={},other={},trigger={focus(opts){focus=opts;}},menu={open:true,querySelector:()=>trigger,contains:t=>t===child||t===trigger};
  startDeskMenu({querySelector:()=>menu,addEventListener:(k,fn)=>{de[k]=fn;}},{addEventListener:(k,fn)=>{we[k]=fn;}});
  de.click({target:child});assert.equal(menu.open,true);
  de.keydown({key:'Enter',target:child});de.keydown({key:'Escape',target:other});
  de.keydown({key:'Escape',target:child,defaultPrevented:true});assert.equal(menu.open,true);
  de.keydown({key:'Escape',target:child,preventDefault(){prevent++;}});
  assert.equal(menu.open,false);assert.deepEqual(focus,{preventScroll:true});assert.equal(prevent,1);
  for(const close of [()=>de.click({target:other}),()=>de.focusin({target:other}),we.pagehide,we.popstate]){
    menu.open=true;close();assert.equal(menu.open,false);
  }
});
