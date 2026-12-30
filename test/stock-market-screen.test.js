import test from 'node:test';
import assert from 'node:assert/strict';
import {screen} from '../lib/stock-market-screen.js';

const at='2026-12-28T00:42:00.000Z';
const rows=[1.2,-0.5,0].map((rate,i)=>({
  rate,symbol:'90000'+i,name:'가상'+i,market:'KOSPI',day:'2026-12-28',
  price:10000+i,bars:[10000,10000+i,10000+i]
}));
test('market screen joins Astra by symbol, shows prices, counts and read-only charts',()=>{
  const view={at,rows:rows.map(({symbol},i)=>({symbol,side:['buy','sell','hold'][i]})).reverse()};
  const html=screen({at,rows},view,':root{--s-sans:sans-serif}');
  const cards=html.split('<article>').slice(1);
  assert.equal(cards.length,3);
  for(const [i,side] of ['매수','매도','관망'].entries()){
    assert.ok(cards[i].includes('Astra · '+side));
    assert.ok(cards[i].includes('10,00'+i+'원'));
    assert.match(cards[i],/<polyline/);
  }
  for(const text of ['상승 1','보합 1','하락 1','+1.20%','-0.50%','0.00%','조회 전용','KST'])
    assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/NaN|Infinity|<button|<form|<script/i);
});
test('untrusted names and labels render as text while waiting for Astra',()=>{
  const row={...rows[0],name:'A&B<script>X</script>',market:'<img>',symbol:'<svg>',day:'<iframe>'};
  const html=screen({at,rows:[row]},null,'');
  for(const text of ['A&amp;B&lt;script&gt;X&lt;/script&gt;','&lt;img&gt;','&lt;svg&gt;','&lt;iframe&gt;','Astra · 판단 대기'])
    assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/<script|<img|<iframe/i);
  assert.match(html,/default-src 'none'/);
});
