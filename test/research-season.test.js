import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {kstToday,renderSeason,seasonView} from '../public/research-season.js';

function fakeDocument(ids) {
  const make=tag=>({tag,dataset:{},attrs:{},children:[],textContent:'',hidden:true,
    setAttribute(k,v){this.attrs[k]=v;},append(...n){this.children.push(...n);},replaceChildren(...n){this.children=n;}});
  const nodes=new Map(ids.map(id=>[id,make('div')]));
  return {nodes,createElement:make,getElementById:id=>nodes.get(id)??null};
}
const at=s=>new Date(s);

test('the season strip shows KRX dates and days left in Korean time',()=>{
  assert.equal(kstToday(at('2026-12-24T15:30:00Z')),'2026-12-25');
  const view=seasonView(at('2026-12-24T13:00:00Z'));
  assert.equal(view.headline,'배당락일은 12월 29일(화)이에요(5일 뒤 · 거래일로 2일).');
  assert.deepEqual(view.rows.map(r=>[r.day,r.left,r.state]),[
    ['12월 28일(월)','4일 뒤 · 거래일로 1일','next'],['12월 29일(화)','5일 뒤 · 거래일로 2일','later'],
    ['12월 30일(수)','6일 뒤 · 거래일로 3일','later'],['1월 4일(월)','11일 뒤 · 거래일로 4일','later'],
    ['1월 14일(목)','21일 뒤 · 거래일로 12일','later']]);
  assert.equal(view.rows[3].note,'오전 10시 개장');
  const open=seasonView(at('2026-12-31T03:00:00Z'));
  assert.match(open.headline,/관찰 창이 열려 있어요\. 1월 14일\(목\)/);
  assert.equal(open.rows[0].left,'지났어요');
  assert.equal(seasonView(at('2027-01-15T03:00:00Z')),null);
  assert.equal(seasonView(at('2026-11-20T03:00:00Z')),null);
  assert.ok(seasonView(at('2026-12-01T03:00:00Z')));
});

test('after New Year the strip does not call last December the last session of this year',()=>{
  const view=seasonView(at('2027-01-05T03:00:00Z'));
  assert.equal(view.rows[2].day,'12월 30일(수)');
  assert.equal(view.rows[2].name,'연말 마지막 거래일');
  for (const row of view.rows) assert.doesNotMatch(row.name,/올해/);
});

test('the strip renders with text nodes only and hides itself outside the season',()=>{
  const doc=fakeDocument(['season-window','season-headline','season-dates']);
  renderSeason(doc,at('2026-12-28T00:00:00Z'));
  assert.equal(doc.nodes.get('season-window').hidden,false);
  const rows=doc.nodes.get('season-dates').children;
  assert.equal(rows.length,5);
  assert.equal(rows[0].children[2].textContent,'오늘이에요');
  assert.equal(rows[0].children[1].attrs.datetime,'2026-12-28');
  renderSeason(doc,at('2026-06-01T00:00:00Z'));
  assert.equal(doc.nodes.get('season-window').hidden,true);
  assert.equal(renderSeason(fakeDocument([]),at('2026-12-28T00:00:00Z')),null);
});

test('the page keeps the dividend caveat, the sample and cost basis, and the no-order wording next to the number',async()=>{
  const html=await readFile(new URL('../public/research.html',import.meta.url),'utf8');
  const strip=html.match(/<section[^>]*id="season-window"[\s\S]*?<\/section>/)[0];
  for (const text of [/결산배당을 못 받을 수 있어요/,/배당기준일/,/2012~2025년 14번/,/비용을 빼고/,/배당은 빼고/,/30종목 이상/,/무작위/,/주문은 내지 않아요/,/앞으로의 수익을 뜻하지 않아요/])
    assert.match(strip,text);
  assert.doesNotMatch(strip,/레버리지|신용으로|사세요|추천/);
});

test('both lab pages lead back to the new dashboard and allow their own favicon',async()=>{
  for (const file of ['research.html','edge-lab.html']) {
    const html=await readFile(new URL('../public/'+file,import.meta.url),'utf8');
    assert.match(html,/<a class="ds-btn head-action"[^>]*href="\/">/,file);
    assert.match(html,/<p class="eyebrow"><a href="\/">대시보드<\/a>/,file);
    assert.match(html,/<p class="lab-back"><a href="\/">대시보드로 돌아가기<\/a>/,file);
    assert.match(html,/img-src 'self'/,file);
    assert.match(html,/<link rel="icon" href="\/favicon\.svg"/,file);
    assert.match(html,/connect-src 'none'/,file);
    const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
    assert.equal(new Set(ids).size,ids.length,file);
  }
});
