import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backfillKrxDilutionFilings,fetchKrxDilutionFilings,krxDilutionBackfillFile} from '../lib/krx-disclosures.js';
import {loadKrxDilutionStates,loadKrxDilutionWatch} from '../lib/krx-share-history.js';

const key='X'.repeat(40);
const isolated=async t=>{const dir=await mkdtemp(join(tmpdir(),'krx-backfill-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;};
const row=(dt,serial,stock_code,report_nm,detail={})=>({rcept_no:dt+String(serial).padStart(6,'0'),rcept_dt:dt,
  corp_code:'0000'+stock_code.slice(0,4),corp_cls:'Y',stock_code,report_nm,corp_name:'테스트 회사',...detail});
const page=list=>({status:'000',page_no:1,page_count:Math.max(1,list.length),total_page:1,total_count:list.length,list});

test('backfill asks only main-event and exchange filings in 90-day chunks and keeps dilutive titles',async()=>{
  const asked=[];
  const byType={
    B:[row('20261020',1,'111111','주요사항보고서(전환사채권발행결정)'),row('20261021',2,'222222','주요사항보고서(자기주식소각결정)'),
      row('20261022',3,'333333','주요사항보고서(유상증자결정)',{rm:'철'})],
    I:[row('20261105',4,'444444','전환청구권ㆍ신주인수권ㆍ교환청구권행사(제3회차)'),row('20261106',5,'555555','신주인수권행사가액의조정'),
      row('20261107',6,'666666','추가상장(전환사채권 주식전환)',{corp_cls:'E',stock_code:''})]};
  const filings=await fetchKrxDilutionFilings('2026-06-13','2026-12-10',key,{get:async input=>{
    const q=new URL(input).searchParams;
    assert.equal(new URL(input).hostname,'opendart.fss.or.kr');
    asked.push([q.get('pblntf_ty'),q.get('bgn_de'),q.get('end_de')]);
    const list=byType[q.get('pblntf_ty')].filter(r=>r.rcept_dt>=q.get('bgn_de')&&r.rcept_dt<=q.get('end_de'));
    return Response.json(list.length?page(list):{status:'013'});
  }});
  assert.deepEqual(asked,[['B','20260613','20260910'],['I','20260613','20260910'],['B','20260911','20261209'],
    ['I','20260911','20261209'],['B','20261210','20261210'],['I','20261210','20261210']]);
  assert.deepEqual(filings.map(f=>f.symbol),['444444','111111'],'withdrawn, buyback, price reset and unlisted rows are left out');
});

test('a row outside the asked period or a provider failure leaves no backfill file',async t=>{
  const dir=await isolated(t);
  const clock=()=>new Date('2026-12-10T06:00:00Z');
  await assert.rejects(fetchKrxDilutionFilings('2026-11-01','2026-11-30',key,{get:async()=>
    Response.json(page([row('20261201',1,'111111','전환청구권행사')]))}),/일치하지 않습니다/);
  await assert.rejects(backfillKrxDilutionFilings(dir,key,{clock,load:async()=>{throw Object.assign(Error('x'),{code:'unavailable'});}}));
  await assert.rejects(readFile(join(dir,krxDilutionBackfillFile)),{code:'ENOENT'});
  await assert.rejects(backfillKrxDilutionFilings(dir,'short'),err=>err.code==='not-configured');
});

test('saved backfill feeds the guard and the watch reports which weekdays were never checked',async t=>{
  const root=await isolated(t),folder=join(root,'disclosures');
  const clock=()=>new Date('2026-12-10T06:00:00Z');
  const empty=await loadKrxDilutionWatch(root,'2026-12-10');
  assert.equal(empty.status,'none');
  const saved=await backfillKrxDilutionFilings(folder,key,{clock,load:async(from,to)=>{
    assert.deepEqual([from,to],['2026-06-13','2026-12-10']);
    return [{filingId:'20261105000004',corpCode:'00004444',symbol:'444444',publishedDate:'2026-11-05',title:'전환청구권행사'}];
  }});
  assert.equal(saved.mode,'backfilled');
  const states=await loadKrxDilutionStates(root,'2026-12-10',['444444','555555']);
  assert.equal(states['444444'].status,'dilution');
  assert.equal(states['555555'].status,'unknown');
  // 보충 조회 당일은 이후 공시를 못 봤으니 비어 있다.
  let watch=await loadKrxDilutionWatch(root,'2026-12-10');
  assert.deepEqual([watch.status,watch.missingWeekdays,watch.firstMissing],['partial',1,'2026-12-10']);
  await writeFile(join(folder,'2026-12-10.json'),JSON.stringify({version:1,day:'2026-12-10',complete:true,
    checkedAt:'2026-12-10T05:58:00.000Z',currentMaterial:[],alerts:[],known:[]}));
  watch=await loadKrxDilutionWatch(root,'2026-12-10');
  assert.deepEqual([watch.status,watch.missingWeekdays,watch.backfill.count],['full',0,1]);
  // 다음 날로 넘어가면 오전에만 본 12/10은 다 본 날이 아니다.
  watch=await loadKrxDilutionWatch(root,'2026-12-11');
  assert.deepEqual([watch.status,watch.firstMissing,watch.lastMissing],['partial','2026-12-10','2026-12-11']);
});

test('a broken backfill file counts as no coverage',async t=>{
  const root=await isolated(t);
  await mkdir(join(root,'disclosures'),{recursive:true});
  await writeFile(join(root,'disclosures',krxDilutionBackfillFile),JSON.stringify({version:1,complete:false,from:'2026-06-13',to:'2026-12-10',
    checkedAt:'2026-12-10T06:00:00Z',filings:[{filingId:'20261105000004',symbol:'444444',publishedDate:'2026-11-05',title:'전환청구권행사'}]}));
  assert.equal((await loadKrxDilutionWatch(root,'2026-12-10')).status,'none');
  assert.equal((await loadKrxDilutionStates(root,'2026-12-10',['444444']))['444444'].status,'unknown');
});
