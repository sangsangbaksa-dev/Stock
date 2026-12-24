import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {legacyLandingTarget} from '../public/landing.js';

const root='https://market-desk.test';

test('landing root forwards old dashboard bookmarks without accepting arbitrary destinations',()=>{
  const cases=[['performance','overview'],['flow','flow'],['commands','commands'],['guide','guide'],['account','account'],['member-landing','account']];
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
  assert.match(html,/button-secondary" href="\/office.html">3D 관제실 보기/);
  assert.doesNotMatch(html,/class="feature-grid"/);
  assert.equal((html.match(/<h1\b/g)||[]).length,1);
  assert.match(html,/href="#main"/);
  assert.match(html,/실제 시세나 운용 실적이 아닙니다/);
  assert.match(html,/name="theme-color" content="#efede9"/);
});

test('landing shares the new site frame, opens the dashboard first and says plainly that it places no orders',async()=>{
  const html=await readFile(new URL('../public/landing.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../public/landing.css',import.meta.url),'utf8');
  assert.match(html,/<link rel="stylesheet" href="\/site\.css">/);
  assert.doesNotMatch(html,/href="\/(?:ds|mobile|office-orbit)\.css"/);
  const actions=html.match(/<div class="hero-actions">(.*?)<\/div>/s)[1];
  assert.deepEqual([...actions.matchAll(/href="([^"]+)"/g)].map(m=>m[1]),['/','./stocks.html','/office.html']);
  const site=html.match(/<nav class="site-nav"[^>]*>(.*?)<\/nav>/s)[1];
  assert.deepEqual([...site.matchAll(/href="\.?\/([^"]*)"/g)].map(m=>m[1]),['','detail.html','stocks.html','upgrade.html']);
  assert.match(html,/모의 운용이며 실주문을 내지 않습니다/);
  assert.match(html,/수익을 약속하지 않아요/);
  assert.match(html,/<figcaption>[^]*?예시 숫자[^]*?<\/figcaption>/);
  // 비용 문턱 예시는 실제 규칙(비용 + max(10bp, 비용의 25% 올림))과 맞아야 한다.
  const [cost,cushion,need,edge]=[...html.matchAll(/<dd>(?:\+ )?(\d+)bp<\/dd>/g)].map(m=>Number(m[1]));
  assert.equal(cushion,Math.max(10,Math.ceil(cost*.25)));
  assert.equal(need,cost+cushion);
  assert.ok(edge<need);
  assert.doesNotMatch(css,/gradient\(|--ds-|border-radius:\s*(?!0)\d/);
});

test('landing and desk styles do not initiate off-origin font requests',async()=>{
  const files=['landing.html','index.html','landing.css','style.css','guide.css','guide.html'];
  const source=(await Promise.all(files.map(file=>readFile(new URL('../public/'+file,import.meta.url),'utf8')))).join('\n');
  assert.doesNotMatch(source,/fonts\.(?:googleapis|gstatic)\.com/);
  assert.match(source,/font-family:Inter,system-ui/);
});
