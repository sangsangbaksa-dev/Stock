import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {fetchKrxDisclosures,pollKrxDisclosures} from '../lib/krx-disclosures.js';
import {loadStock} from '../lib/krx-feed.js';

const day='2026-12-04',key='X'.repeat(40),clock=time=>()=>new Date(time);
const row=(serial,stock_code,report_nm,detail={})=>({rcept_no:'20261204'+String(serial).padStart(6,'0'),
  rcept_dt:'20261204',corp_code:'000000'+String(serial).padStart(2,'0'),corp_cls:'K',stock_code,
  report_nm,corp_name:'테스트 회사',...detail});
const page=(list,{number=1,total=list.length,size=Math.max(1,list.length),pages=Math.ceil(total/size)}={})=>
  ({status:'000',page_no:number,page_count:size,total_page:pages,total_count:total,list});
const provider=payload=>async input=>{assert.equal(new URL(input).hostname,'opendart.fss.or.kr');return Response.json(payload);};
const isolated=async t=>{const dir=await mkdtemp(join(tmpdir(),'stock-disclosures-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;};
const disc=row(2,'000660','횡령ㆍ배임혐의발생');
const original=row(1,'005930','유상증자결정');
const response=(rows,queryDay=day)=>rows.length?page(rows.map(x=>({...x,rcept_dt:queryDay.replaceAll('-','')}))):{status:'013'};

test('official list pages all corporate categories without a ticker filter and links the true disclosure code',async()=>{
  const unlisted=row(5,'','횡령·배임혐의발생',{corp_cls:'E'});
  let calls=0;
  const values=await fetchKrxDisclosures(day,key,{get:async(input,options)=>{
    const url=new URL(input);
    assert.equal(url.origin,'https://opendart.fss.or.kr');
    assert.equal(url.pathname,'/api/list.json');
    assert.equal(url.searchParams.get('bgn_de'),'20261204');
    assert.equal(url.searchParams.get('end_de'),'20261204');
    assert.equal(url.searchParams.has('corp_cls'),false);
    assert.equal(url.searchParams.has('corp_code'),false);
    assert.equal(options.redirect,'error');
    assert.equal(Number(url.searchParams.get('page_no')),++calls);
    return Response.json(calls===1?page([original],{total:2,size:1}):page([unlisted],{number:2,total:2,size:1}));
  }});
  assert.equal(calls,2);
  assert.equal(values[0].symbol,'005930');
  assert.equal(values[0].category,'corporate-action');
  assert.equal(values[1].symbol,null);
  assert.equal(values[1].publishedDate,day);
  assert.equal(values[0].url,'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261204000001');
});

test('material filings found after the close report first observed time without price or model eligibility',async t=>{
  const dir=await isolated(t);
  const doPoll=(rows,time)=>pollKrxDisclosures(dir,key,{clock:clock(time),load:d=>fetchKrxDisclosures(d,key,{get:provider(response(rows,d))})});
  const first=await doPoll([original],'2026-12-04T15:01:00+09:00');
  assert.equal(first.mode,'baseline');
  assert.deepEqual(first.newAlerts,[]);
  assert.equal(first.material,1);
  const after=await doPoll([disc,original],'2026-12-04T15:35:00+09:00');
  assert.equal(after.mode,'polled');
  assert.equal(after.hasPublicationTime,false);
  const {newAlerts:[found]}=after;
  assert.equal(after.newAlerts.length,1);
  assert.equal(found.symbol,'000660');
  assert.equal(found.firstSeenAt,'2026-12-04T06:35:00.000Z');
  assert.equal(found.publishedDate,day);
  assert.equal(found.category,'misconduct');
  assert.equal(found.priceStatus,'unconfirmed');
  assert.equal(found.modelEligible,false);
  assert.equal('publishedAt' in found,false);
  await doPoll([],'2026-12-04T15:40:00+09:00');
  assert.deepEqual((await doPoll([disc,original],'2026-12-04T15:45:00+09:00')).newAlerts,[]);
  assert.deepEqual(JSON.parse(await readFile(after.file,'utf8')).alerts,[found]);
});

test('receipt with a conflicting issuer, withdrawn filing, or clearing a charge does not become a new alert',async t=>{
  const dir=await isolated(t);
  const doPoll=(rows,time)=>pollKrxDisclosures(dir,key,{clock:clock(time),load:d=>fetchKrxDisclosures(d,key,{get:provider(response(rows,d))})});
  await doPoll([],'2026-12-03T16:00:00+09:00');
  const filings=[disc,row(3,'000660','유상증자결정'),row(4,'000111','매매거래정지',{rm:'철'}),
    row(5,'000222','횡령·배임혐의 없음'),row(6,'000333','분기보고서')];
  const result=await doPoll(filings,'2026-12-04T16:00:00+09:00');
  assert.equal(result.mode,'polled');
  assert.equal(result.unlinked,2);
  assert.deepEqual(result.conflicts,['000660']);
  assert.equal(result.material,0);
  assert.deepEqual(result.newAlerts,[]);
});

test('missing, repeated, or drifting pages fail closed; key does not surface on network failure',async t=>{
  const dir=await isolated(t);
  const initial=await pollKrxDisclosures(dir,key,{clock:clock('2026-12-04T15:01:00+09:00'),
    load:d=>fetchKrxDisclosures(d,key,{get:provider(response([original],d))})});
  const content=await readFile(initial.file,'utf8');
  for(const bad of [{status:'013'},page([original],{number:2,total:2,size:1}),
    page([disc],{number:2,total:3,size:1})]){
    await assert.rejects(pollKrxDisclosures(dir,key,{clock:clock('2026-12-04T15:20:00+09:00'),
      load:d=>fetchKrxDisclosures(d,key,{get:async input=>new URL(input).searchParams.get('page_no')==='1'?
        Response.json(page([original],{total:2,size:1})):Response.json(bad)})}));
    assert.equal(await readFile(initial.file,'utf8'),content);
  }
  await assert.rejects(fetchKrxDisclosures(day,key,{get:async input=>{throw Error('sensitive '+input);}}),
    err=>err.code==='unavailable'&&!err.message.includes(key));
  await assert.rejects(fetchKrxDisclosures(day,key,{get:provider({status:'020',message:key})}),
    err=>err.code==='provider-restricted'&&!err.message.includes(key));
  await assert.rejects(fetchKrxDisclosures(day,'missing'),err=>err.code==='not-configured');
  await assert.rejects(fetchKrxDisclosures('2026-02-30',key),err=>err.code==='invalid');
});

test('narrowly adds issuer-matched misconduct to price-window news without tagging unrelated or cleared claims',async t=>{
  const titles=['삼성전자 대표 횡령 혐의','삼성전자 대표 횡령 혐의 없음','다른회사 대표 횡령 혐의','삼성전자 특별한 횡령 예방 교육'];
  t.mock.method(globalThis,'fetch',async input=>{
    const p=new URL(input).pathname;
    return Response.json(p.startsWith('/news/')?[{items:titles.map((title,i)=>({id:'test'+i,
      datetime:'202612041505',title,officeName:'테스트 매체',mobileNewsUrl:'https://n.news.naver.com/test'+i}))}]:[]);
  });
  const stock=await loadStock({symbol:'005930',name:'삼성전자'},{day,slot:Date.parse('2026-12-04T15:30:00+09:00')});
  assert.deepEqual(stock.news.map(x=>x.material),[true,false,false,false]);
});

test('known historical official title variants are found without tokenizing an issuer name',async()=>{
  const {classifyDisclosure}=await import('../lib/krx-disclosures.js');
  // Archived originals are listed in docs/krx-disclosures.md. These are positively
  // labeled narrowly for a reported allegation, not proof of guilt or a full market sample.
  for(const title of ['횡령ㆍ배임 혐의발생','횡령ㆍ배임혐의발생','[기재정정]횡령ㆍ배임혐의발생']){
    assert.equal(classifyDisclosure(title),'misconduct');
  }
  assert.equal(classifyDisclosure('횡령 예방 내부 통제 교육'),null);
  assert.equal(classifyDisclosure('대표 배임 혐의 없음'),null);
});

test('local CLI schedules a stand-alone, no-model receipt state without contacting a real service',async t=>{
  const dir=await isolated(t);
  const url=new URL('../scripts/krx-events.mjs',import.meta.url);
  const preload='data:text/javascript,'+encodeURIComponent(`
    globalThis.fetch=async input=>{
      if(new URL(input).origin!=='https://opendart.fss.or.kr') throw Error('Unexpected external service');
      return Response.json({status:'013'});
    };
  `);
  const result=spawnSync(process.execPath,['--import',preload,fileURLToPath(url)],{
    encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:dir,MARKET_DESK_DART_KEY:key},
  });
  assert.equal(result.status,0,result.stderr);
  const data=JSON.parse(result.stdout);
  assert.equal(data.mode,'baseline');
  assert.deepEqual(data.newAlerts,[]);
  assert.equal(data.hasPublicationTime,false);
  assert.ok(data.file.startsWith(join(dir,'kr','disclosures')));
});

test('a killed kr:events run does not leave later polls or backfills busy forever',async t=>{
  const dir=await isolated(t),folder=join(dir,'kr','disclosures');
  const run=(body,...args)=>spawnSync(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(
    `globalThis.fetch=async()=>{${body}};`),fileURLToPath(new URL('../scripts/krx-events.mjs',import.meta.url)),...args],
    {encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:dir,MARKET_DESK_DART_KEY:key}});
  for(const args of [[],['--backfill']]) {
    assert.equal(run('process.exit(86)',...args).status,86);
    const next=run("return Response.json({status:'013'})",...args);
    assert.equal(next.status,0,next.stderr);
    assert.equal(JSON.parse(next.stdout).mode,args.length?'backfilled':'baseline');
  }
  // 이전 버전이 남긴 표시는 함부로 지우지 않고, 무엇을 지우면 되는지 알려 준다.
  await mkdir(join(folder,'.poll'));
  const stale=JSON.parse(run("return Response.json({status:'013'})").stdout);
  assert.equal(stale.mode,'busy');
  assert.match(stale.reason,/disclosures[\\/]\.poll/);
});

test('mixed receipt day and provider date cannot replace the last verified filing snapshot',async t=>{
  const dir=await isolated(t);
  const saveAt=(time,payload)=>pollKrxDisclosures(dir,key,{clock:clock(time),load:d=>fetchKrxDisclosures(d,key,{get:provider(payload)})});
  const initial=await saveAt('2026-12-04T15:01:00+09:00',page([original]));
  const previous=await readFile(initial.file,'utf8');
  const mixed={...disc,rcept_no:'20261203000002'};
  await assert.rejects(saveAt('2026-12-04T15:03:00+09:00',page([mixed,original])),/공시 기본 정보/);
  assert.equal(await readFile(initial.file,'utf8'),previous);
  const recovered=await saveAt('2026-12-04T15:05:00+09:00',page([disc,original]));
  assert.deepEqual(recovered.newAlerts.map(x=>x.filingId),[disc.rcept_no]);
});
