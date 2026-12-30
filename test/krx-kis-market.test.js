import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createKisMarket,krxSession,kisQuoteConfig,openToken,readDays,readIndex,readPrice,reuseSeconds,routes,sealToken} from '../lib/krx-kis-market.js';
import {createMarketHandler} from '../api/market.js';
import {nextQuoteAt} from '../public/krx-sessions.js';
import {loadMarket,marketQuery,marketReason,marketTime,quoteOf,validMarketMove} from '../public/market-live.js';

const env={KIS_APP_KEY:'demo-key',KIS_APP_SECRET:'demo-secret',KIS_MODE:'real'};
const at=s=>Date.parse(s+'+09:00');
const open=at('2026-12-24T10:00:00');
const index=(price='2700.50',change='-13.50',rate='-0.50',sign='5')=>({bstp_nmix_prpr:price,bstp_nmix_prdy_vrss:change,bstp_nmix_prdy_ctrt:rate,
  prdy_vrss_sign:sign,ascn_issu_cnt:'300',down_issu_cnt:'500',stnr_issu_cnt:'80'});
const many=(code,price='71000',change='1000',rate='1.43',sign='2')=>({inter_shrn_iscd:code,inter2_prpr:price,inter2_prdy_vrss:change,prdy_ctrt:rate,
  prdy_vrss_sign:sign,inter2_oprc:'70100',inter2_hgpr:'71500',inter2_lwpr:'70000',acml_vol:'1234567'});
const auth=(value='test-token')=>({access_token:value,token_type:'Bearer',expires_in:86400});

function rig({answer,mode='real',start=open,store=null,vars=null}={}){
  const calls=[],logs=[];let clock=start;
  const market=createKisMarket({env:()=>vars??{...env,KIS_MODE:mode},store,now:()=>clock,pause:async ms=>{clock+=ms;},log:m=>logs.push(m),
    fetcher:async(url,options)=>{
      const u=new URL(url);calls.push({url:u,options,at:clock});
      const out=answer(u,options,calls.length);
      return out instanceof Response?out:Response.json(out);
    }});
  return {market,calls,logs,tick:ms=>{clock+=ms;},now:()=>clock};
}
const usual=(u)=>u.pathname==='/oauth2/tokenP'?auth():u.pathname===routes.index.path?{rt_cd:'0',output:index()}
  :u.pathname===routes.many.path?{rt_cd:'0',output:[many('000660'),many('005930')]}
  :{rt_cd:'0',output2:[{stck_bsop_date:'20261224',stck_oprc:'70100',stck_hgpr:'71500',stck_lwpr:'70000',stck_clpr:'71000',acml_vol:'10'},
    {stck_bsop_date:'20261223',stck_oprc:'70000',stck_hgpr:'70500',stck_lwpr:'69000',stck_clpr:'70000',acml_vol:'9'}]};

test('only four read-only quotation routes exist, and none is an order, balance or account route',async()=>{
  assert.deepEqual(Object.values(routes).map(r=>r.path.split('/').at(-1)),['inquire-index-price','inquire-price','intstock-multprice','inquire-daily-itemchartprice']);
  assert.ok(Object.values(routes).every(r=>r.path.startsWith('/uapi/domestic-stock/v1/quotations/')&&/^FHP?[A-Z]+\d+$/.test(r.tr)));
  for(const file of ['../lib/krx-kis-market.js','../api/market.js','../public/market-live.js'])
    assert.doesNotMatch(await readFile(new URL(file,import.meta.url),'utf8'),/\/trading\/|order-cash|inquire-balance|KIS_ACCOUNT|CANO/);
  // 키 이름도 화면 쪽 파일에서는 안내 문구의 KIS_MODE만 나온다.
  assert.doesNotMatch(await readFile(new URL('../public/market-live.js',import.meta.url),'utf8'),/KIS_APP|appsecret|koreainvestment/i);
});
test('without keys nothing is called and the screen is told why',async()=>{
  const r=rig({answer:()=>assert.fail('no request expected'),vars:{}});
  const data=await r.market();
  assert.equal(data.state,'off');assert.equal(data.reason,'keys');
  assert.match(marketReason(data),/키를 넣으면/);
  assert.equal(kisQuoteConfig({...env,KIS_MODE:'live'}).reason,'mode');
  assert.equal(kisQuoteConfig({KIS_APP_KEY:'a',KIS_APP_SECRET:'b'}).mode,'real');
  assert.equal(kisQuoteConfig({...env,KIS_APP_SECRET:'two words'}).ready,false);
});
test('indices use one token, fixed hosts, spaced calls and never return credentials',async()=>{
  const r=rig({answer:usual});
  const data=await r.market();
  assert.equal(data.state,'ok');assert.equal(data.session,'open');
  assert.deepEqual(data.indices.map(i=>i.name),['코스피','코스닥','코스피200']);
  assert.deepEqual(data.indices[0],{code:'0001',name:'코스피',price:2700.5,change:-13.5,rate:-.5,up:300,down:500,flat:80});
  assert.deepEqual(r.calls.map(c=>[c.url.origin,c.options.method,c.options.redirect]),
    [['https://openapi.koreainvestment.com:9443','POST','error'],...Array(3).fill(['https://openapi.koreainvestment.com:9443','GET','error'])]);
  assert.ok(r.calls.slice(1).every((c,i)=>c.at-r.calls[i].at>=350));
  assert.doesNotMatch(JSON.stringify(data)+r.logs.join(),/demo-key|demo-secret|test-token/);
  await r.market();
  assert.equal(r.calls.length,4,'20초 안에는 다시 부르지 않는다');
  r.tick(21_000);await r.market();
  assert.equal(r.calls.length,7);assert.equal(r.calls.filter(c=>c.url.pathname==='/oauth2/tokenP').length,1);
});
test('simultaneous requests share one token and one set of calls',async()=>{
  const r=rig({answer:usual});
  await Promise.all([r.market(),r.market(),r.market()]);
  assert.equal(r.calls.length,4);
});
test('quotes come in one call, contradictory rows are dropped and missing codes are listed',async()=>{
  const r=rig({answer:u=>u.pathname===routes.many.path?{rt_cd:'0',output:[many('005930'),many('000660','71000','1000','9.99'),many('035420','71000','-1000','1.43','2'),many('999999')]}:usual(u)});
  const data=await r.market({codes:['000660','005930','035420']});
  assert.deepEqual(Object.keys(data.quotes),['005930']);assert.deepEqual(data.missing,['000660','035420']);
  assert.deepEqual(quoteOf(data,'005930'),{price:71000,change:1000,rate:1.43,prevClose:70000,open:70100,high:71500,low:70000,volume:1234567});
  assert.equal(r.calls.length,2);
  assert.equal(r.calls[1].url.searchParams.get('FID_INPUT_ISCD_2'),'005930');
  assert.equal(quoteOf(data,'000660'),null);
});
test('daily chart is ordered, adjusted and limited to valid rows',async()=>{
  const r=rig({answer:usual});
  const data=await r.market({chart:'005930'});
  assert.deepEqual(data.days.map(d=>[d.day,d.close]),[['2026-12-23',70000],['2026-12-24',71000]]);
  assert.equal(r.calls[1].url.searchParams.get('FID_ORG_ADJ_PRC'),'0');
  assert.deepEqual(readDays([{stck_bsop_date:'20261224',stck_oprc:'0',stck_hgpr:'0',stck_lwpr:'0',stck_clpr:'100',acml_vol:'0'},null]),[]);
});
test('paper keys use the paper host one stock at a time and say that indices need a real key',async()=>{
  const r=rig({mode:'paper',answer:u=>u.pathname===routes.price.path?{rt_cd:'0',output:{stck_prpr:'71000',prdy_vrss:'0',prdy_ctrt:'0.00',prdy_vrss_sign:'3',
    stck_oprc:'71000',stck_hgpr:'71000',stck_lwpr:'71000',acml_vol:'1'}}:auth()});
  const none=await r.market();
  assert.equal(none.reason,'paper');assert.match(marketReason(none),/실전투자 키/);assert.equal(r.calls.length,0);
  const data=await r.market({codes:['000660','005930']});
  assert.deepEqual(Object.keys(data.quotes),['000660','005930']);assert.equal(data.quotes['005930'].change,0);
  assert.ok(r.calls.every((c,i)=>c.url.origin==='https://openapivts.koreainvestment.com:29443'&&(i===0||c.at-r.calls[i-1].at>=1100)));
});
test('a refused token is not hammered and an expired token is renewed once',async()=>{
  const bad=rig({answer:()=>new Response(JSON.stringify({error_code:'EGW00103',error_description:'secret text'}),{status:403})});
  const first=await bad.market();
  assert.equal(first.state,'error');assert.equal(first.reason,'auth');assert.equal(first.indices,undefined);
  await bad.market();await bad.market({codes:['005930']});
  assert.equal(bad.calls.length,1);assert.deepEqual(bad.logs,['kis-market token EGW00103']);
  let issued=0;
  const old=rig({answer:(u,o)=>u.pathname==='/oauth2/tokenP'?auth('token-'+(++issued)):
    o.headers.authorization==='Bearer token-1'?new Response(JSON.stringify({rt_cd:'1',msg_cd:'EGW00123'}),{status:500}):usual(u)});
  assert.equal((await old.market()).state,'ok');assert.equal(issued,2);
  const loop=rig({answer:u=>u.pathname==='/oauth2/tokenP'?auth('t'+Math.random()):new Response(JSON.stringify({rt_cd:'1',msg_cd:'EGW00123'}),{status:500})});
  assert.equal((await loop.market()).reason,'auth');
  for(let i=0;i<9;i++){loop.tick(61_000);await loop.market();}
  assert.equal(loop.calls.filter(c=>c.url.pathname==='/oauth2/tokenP').length,2,'새 토큰도 거절되면 10분 동안 발급하지 않는다');
  const slow=rig({answer:()=>{throw Object.assign(Error('x'),{name:'TimeoutError'});}});
  await slow.market();await slow.market();
  assert.equal(slow.calls.length,1);assert.deepEqual(slow.logs,['kis-market network TIMEOUT']);
  const minuteLimit=rig({answer:()=>new Response(JSON.stringify({error_code:'EGW00133'}),{status:403})});
  assert.equal((await minuteLimit.market()).reason,'limit');assert.equal((await minuteLimit.market()).reason,'limit');assert.equal(minuteLimit.calls.length,1);
});
test('the call limit stops the rest of the round and keeps what already arrived',async()=>{
  let n=0;
  const r=rig({answer:u=>u.pathname===routes.index.path&&++n>1?new Response(JSON.stringify({rt_cd:'1',msg_cd:'EGW00201'}),{status:500}):usual(u)});
  const data=await r.market();
  assert.equal(data.state,'partial');assert.equal(data.reason,'limit');assert.equal(data.indices.length,1);assert.equal(n,2);
  const down=rig({answer:()=>{throw TypeError('fetch failed');}});
  const failed=await down.market();
  assert.equal(failed.reason,'provider');assert.equal(failed.indices,undefined);
});
test('the saved token is encrypted, shared between servers and useless after the key changes',async()=>{
  const files=new Map();let version=0;
  const store={read:async name=>files.has(name)?structuredClone(files.get(name)):null,
    write:async(name,value,etag)=>{if((files.get(name)?.etag??null)!==etag)return null;files.set(name,{value,etag:'v'+(++version)});return 'v'+version;}};
  const a=rig({answer:usual,store}),b=rig({answer:usual,store});
  await a.market();await b.market();
  assert.equal(b.calls.filter(c=>c.url.pathname==='/oauth2/tokenP').length,0);
  const [[,{value}]]=files;
  assert.doesNotMatch(JSON.stringify(value),/test-token|demo/);
  const config=kisQuoteConfig(env);
  assert.equal(openToken(value,config).value,'test-token');
  for(const other of [{...config,appSecret:'other'},{...config,appKey:'other'},{...config,mode:'paper'}])assert.equal(openToken(value,other),null);
  assert.equal(openToken({...sealToken({value:'x',expiresAt:1},config),tag:'AAAA'},config),null);
  // 저장소를 못 읽으면 발급하지 않고 멈추고, 쓰기만 실패하면 이번 값은 보여 준다.
  const broken=rig({answer:usual,store:{read:async()=>{throw Error('blob');},write:async()=>{throw Error('blob');}}});
  assert.equal((await broken.market()).state,'error');assert.equal(broken.calls.length,0);assert.deepEqual(broken.logs,['kis-market store READFAIL']);
  const readonly=rig({answer:usual,store:{read:async()=>null,write:async()=>{throw Error('blob');}}});
  assert.equal((await readonly.market()).state,'ok');assert.deepEqual(readonly.logs,['kis-market store WRITEFAIL']);
});
test('values with a wrong sign, zero price or broken arithmetic are not shown',()=>{
  const pair=['0001','코스피'];
  assert.equal(readIndex(index('2700.50','-13.50','-0.50','2'),pair),null);
  assert.equal(readIndex(index('0','0','0','3'),pair),null);
  assert.equal(readIndex(index('2700.50','13.50','0.50','9'),pair),null);
  assert.equal(readIndex(undefined,pair),undefined);
  assert.equal(readIndex(index('2713.50','13.50','0.50','2'),pair).change,13.5);
  // 하락 부호와 함께 절댓값으로 오는 경우도 같은 값으로 읽는다.
  assert.equal(readPrice({stck_prpr:'69000',prdy_vrss:'1000',prdy_ctrt:'1.43',prdy_vrss_sign:'5'}).change,-1000);
});
test('sessions follow the Korean calendar and cached values never cross the open or the close',async()=>{
  assert.deepEqual(['2026-12-24T08:59:59','2026-12-24T09:00:00','2026-12-24T15:29:59','2026-12-24T15:30:00','2026-12-25T10:00:00','2026-12-31T10:00:00','2027-01-02T10:00:00']
    .map(s=>krxSession(at(s))),['before','open','open','after','closed','closed','closed']);
  assert.deepEqual(['2026-12-24T08:00:00','2026-12-24T08:59:50','2026-12-24T10:00:00','2026-12-24T15:40:00','2026-12-24T20:00:00','2026-12-25T00:30:00'].map(s=>reuseSeconds(at(s))),[300,10,20,20,300,300]);
  // 새해 첫날은 10시에 연다.
  assert.deepEqual(['2027-01-04T09:30:00','2027-01-04T10:00:00','2027-01-04T15:30:00'].map(s=>krxSession(at(s))),['before','open','after']);
  assert.equal(reuseSeconds(at('2027-01-04T09:59:30')),30);
  assert.equal(nextQuoteAt('before',at('2027-01-04T09:05:00'),60_000),at('2027-01-04T10:00:05'));
  assert.equal(nextQuoteAt('before',at('2026-12-28T08:05:00'),60_000),at('2026-12-28T09:00:05'));
  for(const session of ['','before','after','closed'])assert.equal(nextQuoteAt(session,-Infinity,60_000),null);
  const r=rig({answer:usual,start:at('2026-12-24T15:29:58')});
  assert.equal((await r.market()).session,'open');
  r.tick(3000);
  const after=await r.market();
  const edge=rig({answer:usual,start:at('2026-12-24T08:59:59.900')});
  const opened=await edge.market({chart:'005930'});
  assert.equal(opened.session,krxSession(Date.parse(opened.fetchedAt)));
  assert.equal(after.session,'after');assert.ok(Date.parse(after.fetchedAt)>=at('2026-12-24T15:30:00'));
});
test('the route takes only clean lists and lets the edge keep an answer briefly',async()=>{
  const seen=[];
  const handler=createMarketHandler({now:()=>open,market:async ask=>{seen.push(ask);return {state:'ok',session:'open'};}});
  const run=async(query,method='GET')=>{
    const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(b){this.body=b;return this;},end(){return this;}};
    await handler({method,query},res);return res;
  };
  assert.equal((await run({})).headers['Cache-Control'],'public, max-age=0, s-maxage=20');
  assert.equal((await run({codes:'000660,005930'})).code,200);
  for(const q of [{codes:'005930,000660'},{codes:'005930,005930'},{codes:''},{codes:'abc'},{codes:['005930']},{chart:'../x'},{chart:'005930',codes:'005930'},{x:'1'},
    {codes:Array.from({length:31},(_,i)=>String(i).padStart(6,'0')).join(',')}])assert.equal((await run(q)).code,400);
  assert.equal((await run({},'POST')).code,405);assert.equal(seen.length,2);
  const off=createMarketHandler({market:async()=>({state:'off'})});
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(){return this;},json(){return this;}};
  await off({method:'GET',query:{}},res);assert.equal(res.headers['Cache-Control'],'no-store');
});
test('the browser side sends sorted codes, shows the query time and never says real time',async()=>{
  assert.equal(marketQuery({codes:['005930','000660','005930','bad']}),'/api/market?codes=000660,005930');
  assert.equal(marketQuery({codes:[]}),null);assert.equal(marketQuery({chart:'x'}),null);
  assert.equal(await loadMarket({},{fetcher:async()=>new Response('<html>',{status:200})}),null);
  assert.equal(await loadMarket({},{fetcher:async()=>new Response('{}',{status:404})}),null);
  const line=marketTime({fetchedAt:'2026-12-24T01:00:00.000Z',session:'open'});
  assert.match(line,/^12\/24 10:00 조회/);assert.match(line,/실시간은 아니에요/);
  assert.match(marketTime({fetchedAt:'2026-12-24T14:00:00.000Z',session:'after'}),/12\/24 23:00 조회 · 정규장이 끝난 뒤/);
  assert.equal(marketTime({fetchedAt:'x'}),'');
});

test('daily provider rows with impossible dates or conflicting duplicates are not plotted',()=>{
  const row=(date,close)=>({stck_bsop_date:date,stck_oprc:'100',stck_hgpr:'150',stck_lwpr:'80',stck_clpr:String(close),acml_vol:'10'});
  assert.deepEqual(readDays([row('20260230',100),row('20261221',110),row('20261222',120),row('20261222',130),row('20261221',110),row('20261223',125)]).map(x=>[x.day,x.close]),[['2026-12-21',110],['2026-12-23',125]]);
});

test('daily API never admits a provider row later than the requested KST date',async()=>{
  const r=rig({answer:u=>{const b=usual(u);if(u.pathname===routes.daily.path)b.output2.push({...b.output2[0],stck_bsop_date:'20261225'});return b;}});
  const result=await r.market({chart:'005930'});assert.deepEqual(result.days.map(d=>d.day),['2026-12-23','2026-12-24']);
});

test('a changed mock quote configuration cannot reuse previous credentials, token or cached quotes',async()=>{
  const vars={...env};
  const r=rig({vars,answer:(u,o)=>{
    if(u.pathname==='/oauth2/tokenP')return auth('fixture-token-'+JSON.parse(o.body).appkey);
    assert.equal(o.headers.authorization,'Bearer fixture-token-'+o.headers.appkey);
    if(u.pathname===routes.many.path)return {rt_cd:'0',output:[o.headers.appkey==='demo-key'?many('005930'):many('005930','72000','2000','2.86')]};
    return usual(u);
  }});
  assert.equal(quoteOf(await r.market({codes:['005930']}),'005930').price,71000);
  vars.KIS_APP_KEY='changed-key';vars.KIS_APP_SECRET='changed-secret';
  assert.equal(quoteOf(await r.market({codes:['005930']}),'005930').price,72000);
  assert.equal(r.calls.filter(c=>c.url.pathname==='/oauth2/tokenP').length,2);
  delete vars.KIS_APP_SECRET;assert.equal((await r.market({codes:['005930']})).state,'off');
  vars.KIS_APP_SECRET='changed-secret';assert.equal(quoteOf(await r.market({codes:['005930']}),'005930').price,72000);
  assert.equal(r.calls.filter(c=>c.url.pathname==='/oauth2/tokenP').length,3);
});

test('an old in-flight mock quote cannot populate the cache or use a new credential after rotation',async()=>{
  const vars={...env};let clock=open,release,oldSent;const waitOld=new Promise(r=>oldSent=r);
  const calls=[];
  const market=createKisMarket({env:()=>vars,now:()=>clock,pause:async ms=>{clock+=ms;},fetcher:async(url,options)=>{
    const u=new URL(url);calls.push({u,options});
    if(u.pathname==='/oauth2/tokenP')return Response.json(auth('fixture-token-'+JSON.parse(options.body).appkey));
    assert.equal(options.headers.authorization,'Bearer fixture-token-'+options.headers.appkey);
    if(options.headers.appkey==='demo-key'){oldSent();await new Promise(r=>release=r);return Response.json({rt_cd:'0',output:[many('005930')]});}
    return Response.json({rt_cd:'0',output:[many('005930','72000','2000','2.86')]});
  }});
  const first=market({codes:['005930']});await waitOld;
  vars.KIS_APP_KEY='new-key';vars.KIS_APP_SECRET='new-secret';
  const second=market({codes:['005930']});
  // Old fetch can finish; only the new context may supply the new result.
  release();assert.equal((await first).state,'error');
  assert.equal(quoteOf(await second,'005930').price,72000);
  assert.equal(quoteOf(await market({codes:['005930']}),'005930').price,72000);
  assert.equal(calls.filter(c=>c.u.pathname==='/oauth2/tokenP').length,2);
});


test('market mode changes separate in-memory tokens and use only the newly selected read-only host',async()=>{
  const vars={...env};
  const r=rig({vars,answer:(u,o)=>{
    if(u.pathname==='/oauth2/tokenP')return auth(u.hostname.includes('vts')?'paper-fixture':'real-fixture');
    if(u.pathname===routes.many.path){assert.equal(o.headers.authorization,'Bearer real-fixture');return {rt_cd:'0',output:[many('005930')]};}
    assert.equal(u.origin,'https://openapivts.koreainvestment.com:29443');assert.equal(o.headers.authorization,'Bearer paper-fixture');
    return {rt_cd:'0',output:{stck_prpr:'72000',prdy_vrss:'2000',prdy_ctrt:'2.86',prdy_vrss_sign:'2'}};
  }});
  assert.equal(quoteOf(await r.market({codes:['005930']}),'005930').price,71000);
  vars.KIS_MODE='paper';
  assert.equal(quoteOf(await r.market({codes:['005930']}),'005930').price,72000);
  assert.equal(r.calls.filter(c=>c.url.pathname==='/oauth2/tokenP').length,2);
});

test('a backward wall-clock adjustment does not reuse later quotes or stall the read-only request queue',async()=>{
  const r=rig({answer:usual});
  await r.market({codes:['005930']});const before=r.calls.length;
  r.tick(-10_000);const rolledBack=r.now();
  const result=await r.market({codes:['005930']});
  assert.equal(result.state,'ok');assert.equal(r.calls.length,before+1);
  assert.ok(r.now()-rolledBack<=1100,'clock adjustment must not delay queue for ten seconds');
});

test('the browser rejects impossible quote arithmetic and malformed market dates',()=>{
  const code='005930',q={price:71000,change:1000,rate:1.43,prevClose:70000};
  const data=extra=>({state:'ok',quotes:{[code]:{...q,...extra}}});
  assert.deepEqual(quoteOf(data({}),code),q);
  for(const extra of [{price:0},{price:-1},{change:71000},{rate:-1.43},{rate:90},{prevClose:1}])assert.equal(quoteOf(data(extra),code),null,JSON.stringify(extra));
  assert.equal(marketTime({fetchedAt:'2026-02-30T03:00:00Z',session:'open'}),'');
  assert.equal(marketTime({fetchedAt:'+275760-09-12T23:59:59Z',session:'open'}),'');
  assert.doesNotThrow(()=>marketQuery({codes:{symbol:'005930'}}));
  assert.equal(marketQuery({codes:{symbol:'005930'}}),null);
});

test('won change and rate must agree before accepting KRX prices',()=>{
  const make=(price,change,rate,sign='2')=>readPrice({stck_prpr:String(price),prdy_vrss:String(change),prdy_ctrt:String(rate),prdy_vrss_sign:sign});
  assert.equal(make(10000,0,.05),null);
  assert.equal(make(5001000,1000,.07),null);
  assert.ok(make(5001000,1000,.02));assert.ok(make(5001000,1,0));
  assert.ok(make(4999999,1,0,'5'));
  for(const q of [{price:10000,change:0,rate:.05},{price:5001000,change:1000,rate:-.02},{price:5001000,change:1000,rate:.07}]){
    assert.equal(validMarketMove(q),false);assert.equal(quoteOf({quotes:{'900001':q}},'900001'),null);
  }
  assert.equal(validMarketMove({price:5001000,change:1000,rate:.02}),true);
  assert.equal(validMarketMove({price:5001000,change:1,rate:0}),true);
});

test('provider daily rows exclude KRX closures and weekends',()=>{
  const raw=['20261224','20261225','20261226','20261228'].map((date,i)=>({stck_bsop_date:date,stck_oprc:'10000',stck_hgpr:'20000',stck_lwpr:'9000',stck_clpr:String(10000+i*1000),acml_vol:'100'}));
  assert.deepEqual(readDays(raw).map(x=>x.day),['2026-12-24','2026-12-28']);
});
test('contradictory optional quote OHLC is withheld, independent current price remains',()=>{
  const raw={stck_prpr:'10000',prdy_vrss:'0',prdy_ctrt:'0.00',prdy_vrss_sign:'3',stck_oprc:'10000',stck_hgpr:'9000',stck_lwpr:'11000',acml_vol:'100'};
  const got=readPrice(raw);assert.equal(got.price,10000);assert.equal(got.open,null);assert.equal(got.high,null);assert.equal(got.low,null);assert.equal(got.volume,100);
  const valid=readPrice({...raw,stck_hgpr:'11000',stck_lwpr:'9000'});assert.equal(valid.open,10000);assert.equal(valid.high,11000);
  const partial=readPrice({...raw,stck_oprc:'0',stck_lwpr:'0',stck_hgpr:'11000'});assert.equal(partial.open,null);assert.equal(partial.high,11000);assert.equal(partial.low,null);
  const fromUi=quoteOf({state:'ok',quotes:{'900001':{...got,open:10000,high:9000,low:11000}}},'900001');
  assert.deepEqual([fromUi.open,fromUi.high,fromUi.low,fromUi.price,fromUi.volume],[null,null,null,10000,100]);
  const outside=quoteOf({quotes:{'900001':{...got,open:12000,high:11000,low:9000}}},'900001');
  assert.deepEqual([outside.open,outside.high,outside.low],[null,null,null]);
  const noExtendedAssumption=quoteOf({quotes:{'900001':{...got,open:8000,high:9000,low:7000}}},'900001');
  assert.equal(noExtendedAssumption.high,9000);
});
