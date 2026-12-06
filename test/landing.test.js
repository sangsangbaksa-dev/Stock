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

test('landing exposes the current dashboard screens in its top menu without a script',async()=>{
  const html=await readFile(new URL('../public/landing.html',import.meta.url),'utf8');
  const index=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const menu=html.match(/<nav[^>]*aria-label="데스크 메뉴"[^>]*>(.*?)<\/nav>/s)[1];
  const dashboardRoutes=[...index.matchAll(/data-desk-view="([^"]+)"/g)].map(match=>match[1]);
  const landingRoutes=[...menu.matchAll(/href="\/\?view=([^"]+)"/g)].map(match=>match[1]);
  assert.deepEqual(landingRoutes.sort(),dashboardRoutes.sort());
  assert.match(menu,/href="\/office.html">3D 사무실/);
  assert.match(menu,/<details class="desk-more"><summary>전체 메뉴/);
  assert.match(html,/button-secondary" href="\/office.html">3D 사무실 보기/);
  assert.doesNotMatch(html,/class="feature-grid"/);
  assert.equal((html.match(/<h1\b/g)||[]).length,1);
  assert.match(html,/href="#main"/);
  assert.match(html,/실제 시세나 운용 실적이 아닙니다/);
  assert.match(menu,/view=commands">운용 명령/);
  assert.match(menu,/view=account">계정/);
  assert.match(html,/name="theme-color" content="#090a09"/);
});

test('landing and desk styles do not initiate off-origin font requests',async()=>{
  const files=['landing.html','index.html','landing.css','style.css','guide.css','guide.html'];
  const source=(await Promise.all(files.map(file=>readFile(new URL('../public/'+file,import.meta.url),'utf8')))).join('\n');
  assert.doesNotMatch(source,/fonts\.(?:googleapis|gstatic)\.com/);
  assert.match(source,/font-family:Inter,system-ui/);
});
