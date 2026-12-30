import test from 'node:test';
import assert from 'node:assert/strict';
import {rollup,minuteStudy,headlineStudy,buyConcern,intradayDesk} from '../desk-app/lib/intraday.js';
import {buildPrompt} from '../desk-app/lib/astra.js';
import {createFakeKis} from '../desk-app/lib/kis-fake.js';
const day='2026-12-29',symbol='005930';
const time=t=>new Date(day+'T'+t+':00+09:00');
const rows=Array.from({length:720},(_,i)=>({date:day,minute:480+i,open:100+i,close:101+i,low:99+i,high:102+i,volume:10}));
test('정규장 5구간 OHLC, 마감 체결과 장전·장후 분리, 거래량 보존',()=>{
  const bars=rollup(rows,'session',1200);
  assert.deepEqual(bars.map(b=>b.time),['09:00','10:15','11:30','12:45','14:00']);
  assert.deepEqual(bars.map(b=>b.volume),[750,750,750,750,910]);
  assert.deepEqual([bars[0].open,bars[0].high,bars[0].low,bars[0].close],[160,236,159,235]);
  assert.equal(rollup(rows,'session',615).at(-1).live,true);
  assert.equal(rollup([],1,600).length,0);
  assert.equal(rollup(rows,15,1200).length,48);
});
test('진행 중·미래·다른 날짜 제외, 1분 결측이면 연속 분봉 지표 차단',()=>{
  const at=time('10:00');
  const full=minuteStudy(rows,at);
  assert.equal(full.minuteReady,true);
  assert.equal(full.volume5mPct,100);
  assert.equal(full.closed15mBps,full.return15mBps);
  assert.deepEqual(full,minuteStudy(rows.slice(0,120),at));
  assert.equal(minuteStudy(rows.filter(x=>x.minute!==597),at).minuteReady,false);
  assert.equal(minuteStudy(rows,new Date(+at+86400000)).minuteReady,false);
  assert.equal(buyConcern({...full,newsCount:0,return1mBps:-5,return5mBps:-7,vwapDistanceBps:-1}),'');
  assert.match(buyConcern({minuteReady:false,newsCount:0}),/확인하지 못했습니다/);
});
test('뉴스 제목 시각·종목·중복·부인 처리, 원문은 모델 입력에서 제외',()=>{
  const item={data_dt:'20261229',data_tm:'091000',iscd1:symbol,hts_pbnt_titl_cntt:'신규 수주 사실무근',dorg:'가상'};
  const {items,signals}=headlineStudy([item,item,{...item,iscd1:'000660'},
    {...item,data_tm:'100001',hts_pbnt_titl_cntt:'미래 기사'},{...item,data_dt:'20261227',hts_pbnt_titl_cntt:'과거 기사'},
    {...item,hts_pbnt_titl_cntt:'거래정지 관련 확인'}],symbol,time('10:00'));
  assert.equal(items.length,2);assert.equal(signals.highRisk,1);assert.equal(signals.positive,0);
  assert.equal(signals.uncertain,1);assert.equal(signals.newsSources,1);
  // Astra가 이미 본 위험은 다시 막지 않고, 판단 뒤 늘어난 위험과 조회 실패만 막는다.
  const now={...signals,minuteReady:true};
  assert.equal(buyConcern(now),'');
  assert.equal(buyConcern(now,signals),'');
  assert.match(buyConcern(now,{newsCount:1,highRisk:0}),/새 중대 위험/);
  assert.match(buyConcern({minuteReady:true},signals),/다시 확인하지 못했습니다/);
  assert.equal(buyConcern({minuteReady:true},{newsCount:undefined}),'');
  const prompt=buildPrompt([{id:0,...signals,items,return1mBps:-15}]);
  assert.ok(!prompt.includes('거래정지 관련')&&!prompt.includes('"return1mBps":-15'));
  assert.match(prompt,/No day trading/);
});
test('표시용 말머리·긴 제목·중복 정리로 위험·정정 신호가 사라지지 않는다',()=>{
  const d={data_dt:'20261229',data_tm:'095900',iscd1:symbol,dorg:'가상'};
  const news=titles=>headlineStudy(titles.map(title=>({...d,hts_pbnt_titl_cntt:title})),symbol,time('10:00'));
  const neutral='신규 수주 공시';
  for(const pair of [[neutral,'[거래정지] '+neutral],['[거래정지] '+neutral,neutral]]){
    const {signals}=news(pair);
    assert.equal(signals.highRisk,1);
    assert.match(buyConcern({...signals,minuteReady:true},{newsCount:1,highRisk:0}),/중대 위험/);
  }
  const corrected=news(['[속보] '+neutral,'[정정] '+neutral,neutral]);
  assert.ok(corrected.signals.uncertain);
  assert.equal(corrected.signals.conflict,true);
  assert.equal(news(['[속보] '+neutral,neutral]).signals.newsCount,1);
  assert.equal(news(['[거래정지]']).signals.highRisk,1);
  const long=news(['상장사 관련 공시 '.repeat(28)+'거래 정지 안내']);
  assert.ok(long.items[0].title.length<=180);
  assert.equal(long.signals.highRisk,1);
});

test('관련 뉴스에 실재하지 않는 시각·비문자 제목이 있으면 0건으로 통과하지 않는다',async()=>{
  const d={data_dt:'20261229',data_tm:'095900',iscd1:symbol,hts_pbnt_titl_cntt:'가상 제목'};
  for(const patch of [{data_dt:'20260230'},{data_dt:'20261301'},{data_tm:'240000'},
    {data_tm:'120060'},{data_tm:100000},{hts_pbnt_titl_cntt:{}}]){
    const desk=intradayDesk({minuteBars:async()=>rows.slice(1,121),headlines:async()=>[{...d,...patch}]},()=>time('10:00'),()=>day);
    const study=await desk.read(symbol);
    assert.equal(study.minuteReady,true);
    assert.equal(study.newsCount,undefined);
    assert.match(buyConcern(study,{newsCount:0,highRisk:0}),/제목을 다시 확인하지 못했습니다/);
  }
});

test('장 마감 후 차트 전체 조회 및 같은 분 중복 방지, 사라진 분봉·뉴스 실패 시 매수 불가',async()=>{
  let count=0;
  const clock=()=>time('21:00'),kis=createFakeKis({clock});
  const desk=intradayDesk({...kis,minuteBars:async(...a)=>{count++;return kis.minuteBars(...a)}},clock,()=>day);
  const out=await desk.read(symbol,{full:true});
  assert.equal(out.frames.session.length,5);assert.equal(out.frames[1].length,60);
  await desk.read(symbol,{full:true});assert.equal(count,6);
  const fail=async()=>{throw Error('offline')};
  const bad=intradayDesk({minuteBars:fail,headlines:fail},clock,()=>day);
  const study=await bad.read(symbol);
  assert.equal(study.newsCount,undefined);assert.ok(buyConcern(study));
});

test('직전 고점 돌파와 분당 거래량 급증, 상반된 공시 제목 구분',()=>{
  const at=time('10:00');
  const values=rows.slice(0,120).map(b=>({...b}));
  Object.assign(values.at(-1),{high:260,close:240,volume:30});
  const s=minuteStudy(values,at);
  assert.equal(s.volume1mPct,300);assert.ok(s.priorHighBps>0);assert.equal(s.upMinutes5,5);
  const base={data_dt:'20261229',data_tm:'093000',iscd1:symbol,dorg:'가상'};
  const h=headlineStudy(['신규 수주','계약 해지'].map(title=>({...base,hts_pbnt_titl_cntt:title})),symbol,at);
  assert.ok(h.signals.conflict);assert.equal(h.signals.recentNews,2);
});
test('직전 조회에서 진행 중이던 봉이 재조회에서 누락되면 완료 봉으로 승격하지 않는다',async()=>{
  let at=time('10:00'),count=0;
  const desk=intradayDesk({minuteBars:async()=>count++?[]:rows.slice(1,121),headlines:async()=>[]},()=>at,()=>day);
  assert.ok((await desk.read(symbol)).minuteReady);
  at=time('10:01');
  assert.equal((await desk.read(symbol)).minuteReady,false);
});

test('직전 완료 15분봉만 있어도 분석 가능, 오래된 봉·진행 봉·위험 뉴스는 제외',()=>{
  const prev=rows.filter(r=>r.minute>=585&&r.minute<600);
  const s={...minuteStudy(prev,time('10:08')),newsCount:0};
  assert.equal(s.minuteReady,false);
  assert.equal(buyConcern(s),'');
  assert.ok(buyConcern({...s,highRisk:1},s));
  assert.equal(buyConcern({...s,closed15mBps:-50},s),'');
  assert.ok(buyConcern({...minuteStudy(prev,time('10:15')),newsCount:0}));
  assert.ok(buyConcern({...minuteStudy(prev.slice(0,14),time('10:08')),newsCount:0}));
});

test('늦게 끝난 차트가 새 매수 검토에서 찾은 위험 공시를 덮지 않는다',async()=>{
  const at=time('10:00');
  let started,release,requests=0;
  const entered=new Promise(done=>{started=done;});
  const old=new Promise(done=>{release=done;});
  const desk=intradayDesk({minuteBars:async()=>rows.slice(1,121),headlines:async()=>{
    if(!requests++){started();return old;}
    return [{iscd1:symbol,data_dt:'20261229',data_tm:'095958',hts_pbnt_titl_cntt:'가상 거래정지'}];
  }},()=>at,()=>day);
  const chart=desk.read(symbol,{full:true});
  await entered;
  const review=desk.read(symbol,{force:true});
  await new Promise(done=>setImmediate(done));
  release([]);
  const [view,checked]=await Promise.all([chart,review]);
  assert.equal(requests,2);
  assert.equal(view.day,day);
  assert.equal(checked.highRisk,1);
  assert.equal(desk.peek(symbol).highRisk,1);
  assert.match(buyConcern(desk.peek(symbol),{newsCount:0,highRisk:0}),/중대 위험/);
});

test('한 종목의 조회는 서로 순서를 지키고 다른 종목의 검토를 막지 않는다',async()=>{
  let started,release,first=true;
  const entered=new Promise(done=>{started=done;});
  const pending=new Promise(done=>{release=done;});
  const desk=intradayDesk({minuteBars:async s=>{
    if(s===symbol&&first){first=false;started();await pending;throw Error('가상 지연');}
    return rows.slice(1,121);
  },headlines:async()=>[]},()=>time('10:00'),()=>day);
  const old=desk.read(symbol,{full:true});
  await entered;
  const check=desk.read(symbol,{force:true});
  const other=await desk.read('000660',{force:true});
  assert.equal(other.minuteReady,true);
  release();
  assert.equal((await old).failed,true);
  assert.equal((await check).minuteReady,true);
  assert.equal(desk.peek(symbol).minuteReady,true);
});

test('뉴스 조회 중 날짜나 시계가 바뀌면 이전 분봉과 기사를 새 검토에 남기지 않는다',async()=>{
  for(const shift of [-1000,86400000]){
    let at=time('10:00');
    const today=()=>new Date(+at+32400000).toISOString().slice(0,10);
    const desk=intradayDesk({minuteBars:async()=>rows.slice(1,121),headlines:async()=>{
      at=new Date(+at+shift);return [];
    }},()=>at,today);
    const check=await desk.read(symbol,{force:true});
    assert.equal(check.minuteReady,false);
    assert.equal(check.newsCount,undefined);
    assert.ok(buyConcern(check));
    assert.equal(desk.peek(symbol),undefined);
  }
});

test('같은 구간에서만 앞서 확인한 완료 15분봉 재사용',async()=>{
  let at=time('10:00'),calls=0;
  const desk=intradayDesk({minuteBars:async()=>calls++?[]:rows.slice(0,120),headlines:async()=>[]},()=>at,()=>day);
  const first=await desk.read(symbol);
  at=time('10:08');
  const next=await desk.read(symbol);
  assert.equal(next.closed15mBps,first.closed15mBps);
  assert.equal(buyConcern(next),'');
  at=time('10:15');
  assert.ok(buyConcern(await desk.read(symbol)));
});
