import test from 'node:test';
import assert from 'node:assert/strict';
import {parseKindIndustries,listingIndustry} from '../lib/krx-industries.js';

const header='<tr><th>회사명</th><th>시장구분</th><th>종목코드</th><th>업종</th></tr>';
const row=(market,code,industry)=>'<tr><td>ignored</td><td>'+market+'</td><td style="mso-number-format:000000">'+code+'</td><td>'+industry+'</td><td>do not store</td></tr>';

test('KIND parser maps industry across all three markets and preserves original code',()=>{
  const r=parseKindIndustries(header+row('유가','005930','반도체 제조업')+
    row('코스닥','0061P0','소프트웨어&nbsp;개발')+row('코넥스','229500','연구 &amp; 개발')+
    row('코넥스','000001','-'));
  assert.deepEqual(r.counts,{KOSPI:1,KOSDAQ:1,KONEX:1});
  assert.deepEqual(r.bySymbol['0061P0'],{market:'KOSDAQ',industry:'소프트웨어 개발'});
  assert.equal(r.bySymbol['229500'].industry,'연구 & 개발');
  assert.ok(!JSON.stringify(r).includes('do not store'));
  assert.deepEqual(listingIndustry({symbol:'005930',market:'KOSDAQ'},{},r),{sector:null,sectorSource:null});
  assert.deepEqual(listingIndustry({symbol:'005930',market:'KOSPI'},{'005930':'수동 기준'},r),
    {sector:'반도체 제조업',sectorSource:'KRX KIND'});
  assert.deepEqual(listingIndustry({symbol:'005930',market:'KOSDAQ'},{'005930':'  수동　 기준  '},r),
    {sector:'수동 기준',sectorSource:'사용자 지정'});
  r.bySymbol['005930'].industryCode=' Ｃ-２６ ';
  assert.deepEqual(listingIndustry({symbol:'005930',market:'KOSPI'},{},r),
    {sector:'반도체 제조업',sectorSource:'KRX KIND',sectorCode:'C-26'});
});
test('KIND parser rejects duplicate and malformed exports rather than guessing a group',()=>{
  assert.throws(()=>parseKindIndustries('<tr></tr>'),/형식/);
  assert.throws(()=>parseKindIndustries(header+row('유가','005930','업종')+row('코넥스','005930','업종')),/중복/);
});
