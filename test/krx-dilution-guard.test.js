import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {KRX_DILUTION_GUARD,krxDilutionLabel,krxDilutionRelease,krxDilutionStatus,krxDilutiveTitle} from '../public/krx-dilution-guard.js';
import {loadKrxDilutionStates,saveKrxShareSnapshot} from '../lib/krx-share-history.js';
import {classifyDisclosure} from '../lib/krx-disclosures.js';
import {krxEntryPolicy,validateKrxEntryEligibility} from '../lib/krx-universe.js';
import {quietDaily} from './fixtures/krx-quiet-daily.js';

const days=n=>Array.from({length:n},(_,i)=>new Date(Date.UTC(2026,5,1)+i*864e5).toISOString().slice(0,10));

test('dilutive filing titles are recognised; bonus issues, withdrawals and buybacks are not',()=>{
  for (const title of ['주요사항보고서(유상증자결정)','주요사항보고서(전환사채권발행결정)','주요사항보고서 (신주인수권부사채권 발행결정)',
    '전환청구권행사','신주인수권행사','추가상장(전환사채권 전환)','[기재정정]주요사항보고서(교환사채권발행결정)',
    '전환청구권ㆍ신주인수권ㆍ교환청구권행사(제3회차)','[기재정정]전환청구권ㆍ신주인수권ㆍ교환청구권행사','신주인수권 · 전환청구권 행사'])
    assert.ok(krxDilutiveTitle(title),title);
  for (const title of ['주요사항보고서(무상증자결정)','주요사항보고서(자기주식소각결정)','유상증자결정 철회','감자결정',
    '신주인수권행사가액의조정','전환청구권 행사가액 조정','전환가액의조정',undefined])
    assert.equal(krxDilutiveTitle(title),false,String(title));
  assert.equal(classifyDisclosure('주요사항보고서(전환사채권발행결정)'),'dilution');
  assert.equal(classifyDisclosure('주요사항보고서(유상증자결정)'),'corporate-action','existing category is kept');
});

test('a 1% share-count rise inside the window is dilution; flat or short history is not a block',()=>{
  const d=days(KRX_DILUTION_GUARD.lookbackSessions+1), day=d.at(-1);
  const flat=d.map(x=>({day:x,shares:1_000_000}));
  assert.deepEqual(krxDilutionStatus({history:flat,day}),{status:'clear',sessions:KRX_DILUTION_GUARD.lookbackSessions});
  assert.equal(krxDilutionStatus({history:flat.slice(-10),day}).status,'partial');
  assert.equal(krxDilutionStatus({history:flat.slice(0,-1),day}).status,'unknown','today\'s count is required');
  const rise=flat.map((r,i)=>i>=60?{...r,shares:1_012_000}:r);
  const state=krxDilutionStatus({history:rise,day});
  assert.equal(state.status,'dilution');
  assert.equal(state.date,d[60]);
  assert.equal(state.riseBps,120);
  assert.match(krxDilutionLabel(state),/상장주식수 \+1\.2%/);
  const small=flat.map((r,i)=>i>=60?{...r,shares:1_009_000}:r);
  assert.equal(krxDilutionStatus({history:small,day}).status,'clear','below 1% is ignored');
  const fall=flat.map((r,i)=>i>=60?{...r,shares:900_000}:r);
  assert.equal(krxDilutionStatus({history:fall,day}).status,'clear','cancellation is not dilution');
});

test('a dilutive filing within 180 days blocks even without share history',()=>{
  const state=krxDilutionStatus({day:'2026-12-10',history:[{day:'2026-12-10',shares:5}],
    filings:[{publishedDate:'2026-07-01',title:'주요사항보고서(전환사채권발행결정)'}]});
  assert.equal(state.status,'dilution');
  assert.equal(state.source,'filing');
  assert.equal(krxDilutionStatus({day:'2026-12-10',history:[{day:'2026-12-10',shares:5}],
    filings:[{publishedDate:'2026-05-01',title:'주요사항보고서(전환사채권발행결정)'}]}).status,'partial','older filings expire');
  assert.equal(krxDilutionStatus({day:'2026-12-10',filings:[{publishedDate:'2026-12-11',title:'전환청구권행사'}]}).status,
    'unknown','a filing after the check day is ignored');
});

test('snapshots and local OpenDART records feed the packet states',async()=>{
  const root=await mkdtemp(join(tmpdir(),'krx-dil-'));
  try {
    const listing=(symbol,listedShares)=>({symbol,listedShares});
    await saveKrxShareSnapshot(root,{KOSPI:'2026-12-08',KOSDAQ:'2026-12-08'},[listing('005930',100),listing('111111',1000)]);
    await saveKrxShareSnapshot(root,{KOSPI:'2026-12-09',KOSDAQ:'2026-12-09'},[listing('005930',100),listing('111111',1030),listing('222222',50)]);
    assert.equal(await saveKrxShareSnapshot(root,{KOSPI:'2026-12-09',KOSDAQ:'2026-12-08'},[listing('005930',1)]),null,
      'mixed master days are not stored');
    await mkdir(join(root,'disclosures'),{recursive:true});
    await writeFile(join(root,'disclosures','2026-12-01.json'),JSON.stringify({version:1,currentMaterial:[
      {filingId:'20261201000001',symbol:'222222',publishedDate:'2026-12-01',title:'주요사항보고서(신주인수권부사채권발행결정)'}],alerts:[]}));
    const states=await loadKrxDilutionStates(root,'2026-12-09',['005930','111111','222222','333333']);
    assert.equal(states['005930'].status,'partial');
    assert.equal(states['111111'].status,'dilution');
    assert.equal(states['222222'].source,'filing');
    assert.equal(states['333333'].status,'unknown');
    assert.match(await readFile(join(root,'shares','2026-12-09.json'),'utf8'),/"222222":50/);
  } finally {await rm(root,{recursive:true,force:true});}
});

test('kr:validate refuses an increase after confirmed dilution but allows hold and reduce',()=>{
  const symbol='005930',day='2026-12-04',row={symbol,currentBps:800,listingMarket:'KOSPI'};
  const packet=dilution=>({draft:{checkedAt:day+'T01:00:00.000Z',rows:[row]},universe:{dates:{KOSPI:day}},
    daily:[quietDaily(symbol)],dilution,
    entryEligibility:{[symbol]:{policy:krxEntryPolicy,market:'KOSPI',group:'ST',day,block:null}}});
  const change=(p,targetBps)=>validateKrxEntryEligibility(p,{rows:[{...row,targetBps}]});
  const diluted=packet({[symbol]:{status:'dilution',source:'shares',date:'2026-11-20',riseBps:300}});
  assert.throws(()=>change(diluted,900),/신주 상장·희석/);
  assert.doesNotThrow(()=>change(diluted,800));
  assert.doesNotThrow(()=>change(diluted,500));
  assert.doesNotThrow(()=>change(packet({[symbol]:{status:'partial',sessions:3}}),900),'short history is not a block');
  assert.doesNotThrow(()=>change(packet(undefined),900),'older packets without the field keep the existing checks');
});

test('filing release day is the first day the same filing no longer blocks; share listings give no date',()=>{
  const filings=[{publishedDate:'2026-12-01',title:'주요사항보고서(유상증자결정)'}];
  const on=day=>krxDilutionStatus({filings,day}).status;
  const release=krxDilutionRelease({status:'dilution',source:'filing',date:'2026-12-01'});
  assert.equal(release,'2027-05-31');
  assert.equal(on('2027-05-30'),'dilution');assert.notEqual(on(release),'dilution');
  assert.equal(krxDilutionRelease({status:'dilution',source:'shares',date:'2026-12-01'}),null);
  assert.equal(krxDilutionRelease({status:'clear'}),null);
});
