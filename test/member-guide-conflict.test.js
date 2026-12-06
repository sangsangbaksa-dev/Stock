import test from 'node:test';
import assert from 'node:assert/strict';
import {startHumanGuide} from '../public/member.js';

const stamp='2025-12-05T08:00:00.000Z';
const member=(id,text,revision)=>({status:'member',id,text,revision,updatedAt:stamp});
function fixture(){
  const map=new Map('editor status text signin save refresh use-latest keep-draft logout copy download conflict remote-text remote-time restore-draft'
    .split(' ').map(id=>['human-guide-'+id,{hidden:false,textContent:'',value:'',handlers:{},
      addEventListener(event,fn){this.handlers[event]=fn;},focus(){this.focused=true;}}]));
  let response=member('first','initial','r1'),writes=[];
  const $=id=>map.get('human-guide-'+id), read= id=>$(id).textContent;
  const idle=()=>new Promise(resolve=>setImmediate(resolve));
  const click=async id=>{await $(id).handlers.click();await idle();};
  const edit=s=>{$('text').value=s;$('text').handlers.input();};
  startHumanGuide({getElementById:id=>map.get(id)},{setInterval(){}}, async(_,opts)=>{
    if(opts.body){
      const data=JSON.parse(opts.body);writes.push(data);
      if(data.action==='logout')return new Response('{"status":"signed-out"}');
    }
    return new Response(JSON.stringify(response));
  });
  return {$,read,idle,click,edit,writes,remote:r=>response=r};
}
test('same-account conflict previews latest as text and preserves local draft until explicit selection',async()=>{
  const { $,read,idle,click,edit,writes,remote }=fixture();await idle();
  assert.equal($('conflict').hidden,true);edit('local draft');
  remote(member('first','<b>latest version</b>','r2'));await click('refresh');
  assert.equal($('conflict').hidden,false);assert.equal(read('remote-text'),'<b>latest version</b>');
  assert.equal($('text').value,'local draft');assert.equal($('save').disabled,true);
  await click('use-latest');
  assert.equal($('text').value,'<b>latest version</b>');assert.equal($('restore-draft').hidden,false);
  assert.equal(read('remote-text'),'');assert.equal($('conflict').hidden,true);
  await click('restore-draft');
  assert.equal($('text').value,'local draft');assert.equal($('save').disabled,false);
  assert.deepEqual(writes,[]);
  await click('save');
  assert.deepEqual(writes,[{action:'guide-save',accountId:'first',text:'local draft',revision:'r2'}]);
});
test('account change and logout discard preview and prior draft rather than reusing it',async()=>{
  const { $,read,idle,click,edit,writes,remote }=fixture();await idle();
  edit('private previous draft');remote(member('first','remote v2','r2'));await click('refresh');await click('use-latest');
  assert.equal($('restore-draft').hidden,false);
  remote(member('second','second account','new-r1'));await click('refresh');
  assert.equal($('restore-draft').hidden,true);assert.equal($('text').value,'second account');
  assert.equal(read('remote-text'),'');assert.equal(read('remote-time'),'');
  await click('logout');
  assert.equal($('editor').hidden,true);assert.equal($('text').value,'');
  assert.equal($('restore-draft').hidden,true);assert.deepEqual(writes,[{action:'logout'}]);
});
