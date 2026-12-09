import test from 'node:test';
import assert from 'node:assert/strict';
import {mountOfficePrompt} from '../public/office-command-wall.js';

function fixture(writeText){
  const doc={createElement(tag){
    return {tag,children:[],events:{},attrs:{},value:'',
      append(...args){this.children.push(...args);},
      setAttribute(k,v){this.attrs[k]=v;},
      addEventListener(k,v){this.events[k]=v;},
      focus(){this.focused=true;},select(){this.selected=true;}};
  }};
  const form=mountOfficePrompt(doc,{navigator:{clipboard:{writeText}}});
  const [,row,actions,status]=form.children;
  return {form, input:row.children[1],button:actions.children[0],link:actions.children[1],status};
}
test('office prompt copies only on explicit submit and never puts the draft into the external link',async()=>{
  const writes=[], f=fixture(async txt=>writes.push(txt));
  assert.equal(f.input.tag,'textarea');
  assert.equal(f.link.href,'https://claude.ai/code');
  assert.match(f.link.rel,/noreferrer/);
  f.input.value='PAPER REMOTE OK';
  f.input.events.input();
  assert.deepEqual(writes,[]);
  let prevented=false;
  await f.form.events.submit({preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.deepEqual(writes,['PAPER REMOTE OK']);
  assert.equal(f.input.value,'PAPER REMOTE OK');
  assert.doesNotMatch(f.link.href,/PAPER/);
  assert.match(f.status.textContent,/아직 전송되지/);
  assert.equal(f.button.disabled,false);
});
test('empty drafts do not copy and a failed copy leaves the text selected',async()=>{
  const attempts=[], f=fixture(async value=>{attempts.push(value);throw Error('denied');});
  await f.form.events.submit({preventDefault(){}});
  assert.deepEqual(attempts,[]);
  f.input.value='테스트';
  await f.form.events.submit({preventDefault(){}});
  assert.deepEqual(attempts,['테스트']);
  assert.equal(f.input.selected,true);
  assert.equal(f.input.value,'테스트');
  assert.match(f.status.textContent,/직접 복사/);
});
