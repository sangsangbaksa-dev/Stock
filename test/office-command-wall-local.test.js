import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {linkWallToSite,saveWallReplay} from '../public/office-command-wall.js';
import {replaySummary} from '../public/engine-tools.js';

const at='2026-12-24T00:32:00.000Z';
const snapshot={serverAt:at,events:[{at:'2026-12-24T00:31:00.000Z',run:'installation-run',role:'session',kind:'start'}]};
const anchor=href=>({attributes:{href},getAttribute(k){return this.attributes[k];},setAttribute(k,v){this.attributes[k]=v;}});

test('내 PC 관제에서는 메뉴가 관제 서버가 아니라 실제 사이트로 간다',()=>{
  const links=[anchor('/'),anchor('/upgrade.html'),anchor('/?view=flow'),anchor('#office-command-wall')];
  const doc={querySelectorAll:selector=>{assert.equal(selector,'.cw-nav a[href^="/"]');return links.filter(l=>l.attributes.href.startsWith('/'));}};
  linkWallToSite(doc,{protocol:'https:',hostname:'stock-market-desk-phi.vercel.app',port:''});
  assert.equal(links[0].attributes.href,'/');
  linkWallToSite(doc,{protocol:'http:',hostname:'127.0.0.1',port:'4397'});
  const site='https://stock-market-desk-phi.vercel.app';
  assert.deepEqual(links.map(l=>l.attributes.href),[site+'/',site+'/upgrade.html',site+'/?view=flow','#office-command-wall']);
});

test('관제에서 저장한 관측 기록을 엔진 화면이 그대로 읽고, 설치별 회차 이름은 빠진다',async()=>{
  const blobs=[],clicks=[],revoked=[];
  const win={Blob:class{constructor(parts){this.text=parts.join('');}},
    URL:{createObjectURL:b=>{blobs.push(b);return 'blob:test';},revokeObjectURL:u=>revoked.push(u)},setTimeout:fn=>fn()};
  const doc={body:{append(){}},createElement:()=>({click(){clicks.push([this.href,this.download]);},remove(){}})};
  assert.equal(saveWallReplay(doc,win,snapshot),true);
  assert.deepEqual(clicks,[['blob:test','market-desk-office-replay.json']]);
  assert.deepEqual(revoked,['blob:test']);
  assert.doesNotMatch(blobs[0].text,/installation-run/);
  assert.equal(replaySummary(JSON.parse(blobs[0].text)).count,1);
  assert.equal(saveWallReplay(doc,win,{serverAt:at,events:[]}),false);
  assert.equal(saveWallReplay(doc,win,null),false);
  assert.equal(blobs.length,1);
});

test('엔진 화면이 안내하는 저장 단추가 관제 화면에 실제로 있다',async()=>{
  const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
  assert.match(await read('engine-tools.js'),/사장실 관제의 "관측 기록 저장"/);
  assert.match(await read('office-command-wall.js'),/button\('관측 기록 저장'/);
  assert.match(await read('command-center.html'),/<nav aria-label="관제 메뉴"><a href="\/">대시보드<\/a>/);
});
