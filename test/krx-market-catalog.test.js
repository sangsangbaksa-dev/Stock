import test from 'node:test';
import assert from 'node:assert/strict';
import {readKotcCatalog,buildSearchUniverse} from '../lib/krx-market-catalog.js';
import {selectCoverage} from '../lib/krx-universe.js';
import {createUniverseHandler} from '../api/universe.js';
import {startUniverse} from '../public/universe.js';

const day='2026-12-04';
const clock=()=>new Date('2026-12-03T15:01:00Z');
const source=overrides=>JSON.stringify({version:1,source:'KOFIA_KOTC',asOf:day,
  items:[{symbol:'A00006',name:' 참고기업 '}],...overrides});
const exchange={dates:{KOSPI:day,KOSDAQ:day,KONEX:day},listings:[
  {market:'KOSPI',symbol:'005930',name:'삼성전자',basePrice:100,previousVolume:100,blocked:null},
  {market:'KONEX',symbol:'004570',name:'코넥스 기업',basePrice:50,previousVolume:100,blocked:null},
  {market:'KOSDAQ',symbol:'062770',name:'코스닥 기업',basePrice:60,previousVolume:100,blocked:null},
]};

test('current K-OTC catalog is separate from exchange screening and carries no trade data',()=>{
  const result=buildSearchUniverse(exchange,source(),clock());
  assert.deepEqual(result.counts,{KOSPI:1,KOSDAQ:1,KONEX:1});
  assert.equal(result.listings.length,3);
  assert.deepEqual(result.referenceListings,[{market:'K-OTC',symbol:'A00006',name:'참고기업',eligibility:'reference-only'}]);
  assert.deepEqual(result.scope.map(row=>row.market),['KOSPI','KOSDAQ','KONEX','K-OTC','K-OTCBB','NXT','PRIVATE']);
  const rows=[...exchange.listings,{...result.referenceListings[0],basePrice:99999999,previousVolume:99999999,blocked:null}];
  assert.deepEqual(selectCoverage(rows,{},1).map(row=>row.market),['KOSPI','KOSDAQ','KONEX']);
  assert.throws(()=>selectCoverage(rows,{A00006:400},1),/장외 종목은 자동 분석에서 제외/);
});

test('unavailable, stale, unapproved-format and overlapping catalogs never create eligible rows or a false zero',()=>{
  for (const [raw,status] of [
    [undefined,'source-required'],
    [source({asOf:'2026-11-26'}),'stale'],
    [source({asOf:'2026-12-05'}),'invalid'],
    [source({asOf:'2026-11-31'}),'invalid'],
    [source({source:'unknown'}),'invalid'],
    [source({items:[]}),'invalid'],
    [source({items:[{symbol:'005930',name:'numeric overlap'}]}),'invalid'],
    [source({items:[{symbol:'AAAAAA',name:'first'},{symbol:'AAAAAA',name:'second'}]}),'invalid'],
    [source({items:[{symbol:'AAAAAA',name:'test',price:5000}]}),'invalid'],
    [source({items:[{symbol:'AAAAAA',name:'test\u202E'}]}),'invalid'],
    ['x'.repeat(60*1024+1),'invalid'],
  ]) {
    const result=buildSearchUniverse(exchange,raw,clock());
    const scope=result.scope.find(x=>x.market==='K-OTC');
    assert.equal(scope.status,status);
    assert.equal(scope.count,null);
    assert.deepEqual(result.referenceListings,[]);
    assert.equal(result.listings.length,3);
  }
  assert.equal(readKotcCatalog(source({asOf:'2026-11-27'}),day).status,'available');
});

test('catalog and live master health are independent; errors are not day-zero coverage',async()=>{
  const unavailable=async()=>{throw Error('offline');};
  const invoke=async(load,raw,method='GET')=>{
    const saved={};
    await createUniverseHandler({load,readCatalog:()=>raw,clock})({method},{
      setHeader(key,value){saved[key]=value;},
      status(code){saved.code=code;return this;},
      json(value){saved.body=value;},
      end(){},
    });
    return saved;
  };
  assert.equal((await invoke(async()=>exchange,source(),'POST')).code,405);
  const full=await invoke(async()=>exchange,source());
  assert.equal(full.code,200);
  assert.match(full['Cache-Control'],/public/);
  const partial=await invoke(unavailable,source());
  assert.equal(partial.code,200);
  assert.equal(partial.body.counts,null);
  assert.equal(partial.body.scope[0].count,null);
  assert.equal(partial.body.scope[0].status,'unavailable');
  assert.equal(partial.body.referenceListings.length,1);
  assert.equal(partial['Cache-Control'],'no-store');
  const missing=await invoke(unavailable,undefined);
  assert.equal(missing.code,503);
  assert.equal(missing.body.scope.find(x=>x.market==='K-OTC').status,'source-required');
});

test('dashboard keeps primary and OTC references searchable and labels scope separately',async()=>{
  const makeNode=()=>({
    children:[],handlers:{},value:'',append(...xs){this.children.push(...xs)},
    prepend(...xs){this.children.unshift(...xs)},after(x){this.next=x},
    addEventListener(name,fn){this.handlers[name]=fn;},replaceChildren(...xs){this.children=xs;},
    querySelector(){return this.children.find(node=>node.value==='K-OTC')??null;}
  });
  const nodes=new Map(['stock-market','stock-search','stock-matches','more-stocks','universe-status','stock-count','universe-title'].map(id=>[id,makeNode()]));
  const holder=makeNode();
  const doc={createElement:makeNode,getElementById:id=>nodes.get(id),querySelector:()=>holder};
  const get=id=>nodes.get(id);
  await startUniverse(doc,async()=>Response.json(buildSearchUniverse(exchange,source(),clock())));
  assert.equal(get('universe-title').textContent,'한국 주식 시장 검색');
  const market=get('stock-market');
  assert.equal(market.children[0].value,'K-OTC');
  market.value='K-OTC';market.handlers.input();
  assert.match(get('stock-count').textContent,/1종목/);
  assert.match(get('stock-matches').children[0].children[1].textContent,/참고만 · 시세 연결 안 됨/);
  const [scope]=holder.children;
  assert.equal(scope.children[1].children.length,7);
  assert.match(scope.children[1].children[5].children.join(''),/중복 집계 안 함/);
}); 
