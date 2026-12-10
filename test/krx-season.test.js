import assert from 'node:assert/strict';
import test from 'node:test';
import {KRX_YEAR_END_SEASON,krxCapRanks,krxSeasonPacket,krxSeasonTag,krxYearEndSeason,krxYearEndWindow} from '../public/krx-season.js';

test('year-end ex-dividend dates match the KRX daily record, including weekend year-end closures',()=>{
  // 2012~2025 일봉의 마지막 거래일 전날과 그 10거래일 뒤(tools/research/krx-edge-2026-12b)에서 고른 해
  const known={2015:['2015-12-29','2016-01-14'],2016:['2016-12-28','2017-01-12'],2017:['2017-12-27','2018-01-12'],
    2022:['2022-12-28','2023-01-12'],2023:['2023-12-27','2024-01-12'],2024:['2024-12-27','2025-01-14'],2025:['2025-12-29','2026-01-14']};
  for (const [year,[ex,exit]] of Object.entries(known)) {
    const w=krxYearEndWindow(+year);
    assert.equal(w.exDate,ex,year);
    assert.equal(w.exitDate,exit,year);
  }
  const w=krxYearEndWindow(2026,{'2026-12-25':null,'2026-12-31':null,'2027-01-01':null});
  assert.deepEqual(w,{recordDate:'2026-12-31',lastSession:'2026-12-30',lastBuyDate:'2026-12-28',exDate:'2026-12-29',
    preStart:'2026-12-21',exitDate:'2027-01-14'});
  assert.equal(krxYearEndWindow(1999),null);
});

test('season phases cover five sessions before and ten sessions after the ex-date',()=>{
  assert.equal(krxYearEndSeason('2026-12-10').phase,'none');
  assert.equal(krxYearEndSeason('2026-12-21').phase,'pre');
  assert.equal(krxYearEndSeason('2026-12-28').phase,'pre');
  assert.equal(krxYearEndSeason('2026-12-29').phase,'rebound');
  assert.equal(krxYearEndSeason('2027-01-14').phase,'rebound');
  assert.equal(krxYearEndSeason('2027-01-15').phase,'none');
  assert.equal(krxYearEndSeason('12/29').phase,'unknown');
  // 달력에 추가 휴장이 있으면 창이 그만큼 밀린다
  assert.equal(krxYearEndSeason('2027-01-14',{closed:['2027-01-05']}).exitDate,'2027-01-15');
});

test('cap ranks use common direct equities only and mark only ranked small caps',()=>{
  const listings=[
    {symbol:'000010',market:'KOSPI',group:'ST',marketCapEok:900},
    {symbol:'000015',market:'KOSPI',group:'ST',marketCapEok:5000},  // 우선주
    {symbol:'000020',market:'KOSDAQ',group:'EF',marketCapEok:4000},  // ETF
    {symbol:'000030',market:'KOSDAQ',group:'ST',marketCapEok:300},
    {symbol:'000040',market:'KOSDAQ',group:'ST',marketCapEok:null},
  ];
  const ranks=krxCapRanks(listings);
  assert.deepEqual([...ranks],[['000010',1],['000030',2]]);
  const many=new Map([['A',10],['B',201],['C',450]]);
  const packet={season:krxSeasonPacket('2026-12-30',{ranks:many,symbols:['A','B','C','D']})};
  assert.equal(packet.season.phase,'rebound');
  assert.deepEqual(packet.season.smallCaps,['B','C']);
  assert.equal(packet.season.smallCapRank,KRX_YEAR_END_SEASON.smallCapRank);
  assert.deepEqual(krxSeasonTag(packet,'B'),{phase:'rebound',exDate:'2026-12-29',exitDate:'2027-01-14'});
  assert.equal(krxSeasonTag(packet,'A'),null);
  assert.equal(krxSeasonTag(packet,'D'),null);   // 순위를 모르면 표시하지 않는다
  assert.equal(krxSeasonPacket('2026-12-10',{ranks:many,symbols:['B']}),null);
  assert.equal(krxSeasonTag({},'B'),null);
});
