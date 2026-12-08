import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {legacyLandingTarget} from '../public/landing.js';

const root='https://market-desk.test';

test('landing root forwards old dashboard bookmarks without accepting arbitrary destinations',()=>{
  const cases=[['performance','overview'],['flow','flow'],['commands','commands'],['guide','guide'],['account','account']];
  for(const [hash,view] of cases){
    assert.equal(legacyLandingTarget(root+'/#'+hash),root+'/?view='+view);
  }
  assert.equal(legacyLandingTarget(root+'/?from=note#commands'),root+'/?from=note&view=commands');
  for(const path of ['/','/#main','/#https://other.test','/?view=overview#flow','/landing.html#commands']){
    assert.equal(legacyLandingTarget(root+path),null);
  }
});

test('landing and dashboard offer the same seven destinations without an overflow menu',async()=>{
  const html=await readFile(new URL('../public/landing.html',import.meta.url),'utf8');
  const index=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const menu=html.match(/<nav[^>]*aria-label="데스크 메뉴"[^>]*>(.*?)<\/nav>/s)[1];
  const deskNav=index.match(/<nav class="desk-nav"[^>]*>(.*?)<\/nav>/s)[1];
  const anchors=markup=>[...markup.matchAll(/href="([^"]+)"(?: aria-current="page")?>([^<]+)<\/a>/g)].map(m=>[m[1],m[2]]);
  assert.deepEqual(anchors(menu),anchors(deskNav));
  assert.deepEqual(anchors(menu).map(pair=>pair[0]),['/?view=overview','/?view=universe','/?view=portfolio',
    '/?view=comparison','/?view=flow','/office.html','/?view=guide']);
  assert.doesNotMatch(menu,/<details/);
  assert.match(html,/button-secondary" href="\/office.html">3D 사무실 보기/);
  assert.doesNotMatch(html,/class="feature-grid"/);
  assert.equal((html.match(/<h1\b/g)||[]).length,1);
  assert.match(html,/href="#main"/);
  assert.match(html,/실제 시세나 운용 실적이 아닙니다/);
  assert.match(html,/name="theme-color" content="#0a0c10"/);
});

test('landing and desk styles do not initiate off-origin font requests',async()=>{
  const files=['landing.html','index.html','landing.css','style.css','guide.css','guide.html'];
  const source=(await Promise.all(files.map(file=>readFile(new URL('../public/'+file,import.meta.url),'utf8')))).join('\n');
  assert.doesNotMatch(source,/fonts\.(?:googleapis|gstatic)\.com/);
  assert.match(source,/font-family:Inter,system-ui/);
});
