import test from 'node:test';
import assert from 'node:assert/strict';
import {readKotcCatalog,buildSearchUniverse} from '../lib/krx-market-catalog.js';
import {selectCoverage} from '../lib/krx-universe.js';
import {createUniverseHandler} from '../api/universe.js';
import {findStocks,indexStocks,startUniverse} from '../public/universe.js';

const day='2026-12-04';
const clock=()=>new Date('2026-12-03T15:01:00Z');
const source=overrides=>JSON.stringify({version:1,source:'KOFIA_KOTC',asOf:day,
  items:[{symbol:'A00006',name:' 참고기업 '}],...overrides});
const exchange={dates:{KOSPI:day,KOSDAQ:day,KONEX:day},listings:[
  {market:'KOSPI',symbol:'005930',name:'삼성전자',basePrice:100,previousVolume:100,blocked:null,group:'ST',entryBlock:null},
  {market:'KONEX',symbol:'004570',name:'코넥스 기업',basePrice:50,previousVolume:100,blocked:null,group:'ST',entryBlock:null},
  {market:'KOSDAQ',symbol:'062770',name:'코스닥 기업',basePrice:60,previousVolume:100,blocked:null,group:'ST',entryBlock:null},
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

test('partial domestic lists are searchable but unavailable counts remain unknown and response is not cached',async()=>{
  const exchangePartial={dates:{KOSDAQ:day},listings:[exchange.listings[2]]};
  const saved={};
  await createUniverseHandler({load:async()=>exchangePartial,readCatalog:()=>source(),clock})({method:'GET'},{
    setHeader(key,value){saved[key]=value;},
    status(code){saved.code=code;return this;},json(value){saved.body=value;},
  });
  assert.equal(saved.code,200);
  assert.equal(saved['Cache-Control'],'no-store');
  assert.equal(saved.body.exchangeStatus,'partial');
  assert.deepEqual(saved.body.counts,{KOSPI:null,KOSDAQ:1,KONEX:null});
  assert.equal(saved.body.listings.length,1);
  assert.equal(saved.body.scope.find(row=>row.market==='KONEX').status,'unavailable');
  assert.equal(saved.body.referenceListings.length,1);
});

function domFixture(){
  const makeNode=()=>({
    children:[],handlers:{},value:'',append(...xs){this.children.push(...xs)},
    addEventListener(name,fn){this.handlers[name]=fn;},replaceChildren(...xs){this.children=xs;},
  });
  const ids=['stock-search','stock-matches','more-stocks','universe-status','stock-count','retry-stocks','universe-coverage-list'];
  const nodes=new Map(ids.map(id=>[id,makeNode()]));
  return {doc:{createElement:makeNode,getElementById:id=>nodes.get(id)},get:id=>nodes.get(id)};
}

test('Korean search has no market filter, shows all connected stocks and labels reference data separately',async()=>{
  const {doc,get}=domFixture();
  await startUniverse(doc,async()=>Response.json(buildSearchUniverse(exchange,source(),clock())));
  assert.equal(get('stock-count').textContent,'검색 결과 4종목');
  assert.match(get('universe-status').textContent,/국내 상장 주식 3종목/);
  assert.doesNotMatch(get('universe-status').textContent,/코스피|코스닥|코넥스/);
  assert.equal(get('universe-coverage-list').children.length,5);
  assert.match(get('universe-coverage-list').children[3].children.join(''),/합산하지 않음/);
  const search=get('stock-search');
  search.value='참 고 기 업';search.handlers.input();
  assert.match(get('stock-count').textContent,/1종목/);
  assert.match(get('stock-matches').children[0].children[1].textContent,/장외 참고 · 시세 미연결/);
  assert.equal(get('retry-stocks').hidden,true);
});

test('outage says search could not run, offers retry and restores connected results',async()=>{
  const {doc,get}=domFixture();
  let fetchCount=0;
  await startUniverse(doc,async()=>++fetchCount===1
    ?Response.json(buildSearchUniverse(null,undefined,clock()),{status:503})
    :Response.json(buildSearchUniverse(exchange,source(),clock())));
  assert.match(get('stock-count').textContent,/받지 못해 검색할 수 없어요/);
  assert.equal(get('retry-stocks').hidden,false);
  await get('retry-stocks').onclick();
  assert.equal(get('stock-count').textContent,'검색 결과 4종목');
  assert.equal(get('retry-stocks').hidden,true);
});

test('exact, short and full-width codes work; exact name comes before partial matches',()=>{
  const stocks=indexStocks([...exchange.listings,{market:'KOSDAQ',symbol:'003001',name:'삼성전자우'},{market:'KONEX',symbol:'0061P0',name:'영문 코드'}],[
    {symbol:'005930',market:'K-OTC',name:'duplicate',eligibility:'reference-only'},
  ]);
  assert.equal(stocks.length,5);
  assert.equal(findStocks(stocks,'5930')[0].name,'삼성전자');
  assert.equal(findStocks(stocks,'００５９３０')[0].symbol,'005930');
  assert.equal(findStocks(stocks,'0061p0')[0].name,'영문 코드');
  assert.deepEqual(findStocks(stocks,'삼성 전자').map(row=>row.name),['삼성전자','삼성전자우']);
});

test('partial source results stay searchable without promising complete domestic coverage',async()=>{
  const {doc,get}=domFixture();
  const data=buildSearchUniverse({dates:{KONEX:day},listings:[exchange.listings[1]]},source(),clock());
  await startUniverse(doc,async()=>Response.json(data));
  assert.match(get('universe-status').textContent,/일부 목록만 연결/);
  assert.equal(get('stock-count').textContent,'검색 결과 2종목');
  assert.equal(get('retry-stocks').hidden,false);
  const search=get('stock-search');
  search.value='삼성전자';search.handlers.input();
  assert.equal(get('stock-count').textContent,'연결된 목록에서 일치하는 종목이 없어요.');
  search.value='004570';search.handlers.input();
  assert.equal(get('stock-count').textContent,'검색 결과 1종목');
  assert.match(get('stock-matches').children[0].children.join(''),/기업/);
});
