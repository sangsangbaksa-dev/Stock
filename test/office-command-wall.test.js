import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('the old office URL is rewritten before filesystem and the standalone wall needs no building',async ()=>{
  const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
  const cfg=JSON.parse(await read('vercel.json'));
  const route=cfg.routes.find(r=>r.dest==='/command-center.html');
  assert.ok(cfg.routes.indexOf(route)<cfg.routes.findIndex(r=>r.handle==='filesystem'));
  assert.equal(new RegExp(route.src).test('/office.html'),true);
  assert.equal(new RegExp(route.src).test('/office'),true);
  assert.equal(new RegExp(route.src).test('/office-state'),false);
  const retired=cfg.routes.find(r=>r.status===404);
  assert.ok(cfg.routes.indexOf(retired)<cfg.routes.findIndex(r=>r.handle==='filesystem'));
  for(const file of ['/office.js','/office-scene.js','/office-blender-model.json','/office-makehuman-people.json']){
    assert.equal(new RegExp(retired.src).test(file),true,file);
  }
  for(const file of ['/office-state.js','/office-command-wall.js','/office-orbit.js']){
    assert.equal(new RegExp(retired.src).test(file),false,file);
  }
  const html=await read('public/command-center.html');
  assert.match(html,/<script type="module" src="\.\/office-command-wall\.js"/);
  assert.doesNotMatch(html,/office\.js|office-scene|office-blender|office-makehuman/);
  assert.match(html,/id="office-command-wall"/);
  for(const name of ['index','landing','agents','research','edge-lab','guide']){
    const source=await read('public/'+name+'.html');
    assert.match(source,/href="\/office\.html">사장실 관제/);
    assert.doesNotMatch(source,/view=stack|>3D 사무실/);
  }
});
