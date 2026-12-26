import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {isKrxSession} from '../public/krx-sessions.js';
import {portfolioBenchmarkSummary} from '../public/research-evidence.js';

const make=()=>{
  const basket=['900001','900002','900003'];
  const holdout={days:47,endValueMultiple:1.01,maxDrawdown:.017};
  return {kind:'krx-quant-benchmark-v1',inputKind:'synthetic',source:'<img src=x onerror=alert(1)>',
    trainingEnd:'2025-04-10',holdoutStart:'2025-04-11',chosenCount:3,feasibleBaskets:8,
    cashFraction:.2,sectorCap:.3,comparable:true,
    greedy:{name:'single-name-rank',basket:[...basket],trainingScore:.01,holdout:{...holdout}},
    exact:{name:'exact-covariance-search',basket:[basket[0],basket[1],'900004'],trainingScore:.02,holdout:{...holdout,endValueMultiple:.99}}};
};
test('basket result rejects inconsistent comparison, dates, model type, number or basket',()=>{
  assert.equal(portfolioBenchmarkSummary(make()).entries.length,2);
  const letters=make();letters.greedy.basket[0]=letters.exact.basket[0]='00A001';assert.ok(portfolioBenchmarkSummary(letters));
  const mutations=[
    x=>{x.exact.holdout=null;x.exact.missingDate='2025-05-15';},
    x=>{x.exact.holdout.days--;},
    x=>{x.exact.holdout.maxDrawdown=1.1;},
    x=>{x.greedy.basket[1]=x.greedy.basket[0];},
    x=>{x.holdoutStart='2024-02-30';},
    x=>{x.exact.name='fake';},
    x=>{x.exact.trainingScore=-.02;},
    x=>{x.exact.basket=[...x.greedy.basket];},
    x=>{x.exact.basket=[...x.greedy.basket];x.exact.trainingScore=x.greedy.trainingScore;},
    x=>{x.exact.basket=[...x.greedy.basket];x.exact.trainingScore=x.greedy.trainingScore;x.exact.holdout=null;x.exact.missingDate='2025-05-15';x.comparable=false;},
    x=>{x.source='';},
    x=>{x.inputKind='live';},
  ];
  for(const mutate of mutations){const r=make();mutate(r);assert.equal(portfolioBenchmarkSummary(r),null);}
  const same=make();same.exact.basket=[...same.greedy.basket].reverse();same.exact.trainingScore=same.greedy.trainingScore;
  same.exact.holdout.endValueMultiple=same.greedy.holdout.endValueMultiple+2e-15;
  assert.equal(portfolioBenchmarkSummary(same).comparable,true);
  const missing=make();missing.exact.holdout=null;missing.exact.missingDate='2025-05-15';missing.comparable=false;
  assert.equal(portfolioBenchmarkSummary(missing).comparable,false);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('PC and phone: evidence index opens reachable panels, compares local report without sending it', {skip:!driver,timeout:45_000},async t=>{
  const calls=[],server=createServer(async(req,res)=>{
    calls.push([req.method,req.url]);
    if(!/^\/[\w-]+\.(?:js|html|css|svg)$/.test(req.url))return res.writeHead(404).end();
    const bytes=await readFile(new URL('../public'+req.url,import.meta.url)).catch(()=>null);
    const mime={js:'text/javascript',css:'text/css',html:'text/html',svg:'image/svg+xml'};
    if(bytes)res.writeHead(200,{'content-type':mime[req.url.split('.').pop()]}).end(bytes);else res.writeHead(404).end();
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(done=>server.close(done)));
  const {chromium}=await import(driver),browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  const base='http://127.0.0.1:'+server.address().port;
  for(const width of [320,390,768,1440]){
    const page=await browser.newPage({viewport:{width,height:760}});
    const errors=[],external=[];
    page.on('pageerror',e=>errors.push(e.message));page.on('request',q=>{if(!q.url().startsWith(base+'/'))external.push(q.url());});
    try{
      await page.goto(base+'/research.html#portfolio-benchmark');
      const panel=page.locator('#portfolio-benchmark'), source=page.locator('#source-notes');
      assert.equal(await panel.getAttribute('open'),'');
      await panel.locator('summary').click();
      const nav=page.getByRole('navigation',{name:'실험실 바로가기'});
      await nav.getByRole('link',{name:/바스켓 비교/}).click();
      assert.equal(await panel.getAttribute('open'),'');
      for(const a of await nav.getByRole('link').all())assert.ok((await a.boundingBox()).height>=44);
      const file=page.locator('#research-benchmark-file'),status=page.locator('#research-benchmark-status');
      const set=async r=>file.setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(r))});
      await set(make());await status.getByText(/가상 자료 · 실적 아님/).waitFor();
      assert.equal(await panel.locator('article').count(),2);
      assert.equal(await panel.locator('img').count(),0);
      assert.match(await panel.innerText(),/47거래일.*1\.010배/s);
      assert.match(await panel.innerText(),/수수료·세금·슬리피지·배당/);
      const historical=make();historical.inputKind='historical-unverified';historical.trainingEnd='2026-12-23';historical.holdoutStart='2026-12-24';
      historical.greedy.holdout.days=historical.exact.holdout.days=40;
      const dates=[];for(let t=Date.parse('2026-12-24T00:00:00Z');dates.length<40;t+=86400000){const d=new Date(t).toISOString().slice(0,10);if(isKrxSession(d))dates.push(d);}
      historical.holdoutEnd=dates.at(-1);historical.holdoutCloseAt=historical.holdoutEnd+'T06:30:00Z';
      await page.clock.setFixedTime(new Date('2026-12-24T07:30:00Z'));
      await set(historical);await status.getByText(/불러오지 못했습니다/).waitFor();assert.equal(await panel.locator('article').count(),0);
      const legacy=structuredClone(historical);delete legacy.holdoutEnd;delete legacy.holdoutCloseAt;
      await set(legacy);await status.getByText(/불러오지 못했습니다/).waitFor();assert.equal(await panel.locator('article').count(),0);
      await page.clock.setFixedTime(new Date(historical.holdoutCloseAt));
      await set(historical);await status.getByText(/로컬 과거 결과/).waitFor();assert.equal(await panel.locator('article').count(),2);assert.match(await panel.innerText(),/40거래일/);
      await page.clock.setFixedTime(new Date());
      const broken=make();broken.comparable=false;broken.exact.holdout=null;broken.exact.missingDate='2025-05-15';
      await set(broken);await status.getByText(/비교 보류/).waitFor();
      assert.match(await panel.innerText(),/평가 보류 · 자료 누락일 2025-05-15/);
      await set({});await status.getByText(/불러오지 못했습니다/).waitFor();
      assert.equal(await panel.locator('article').count(),0);
      await nav.getByRole('link',{name:/근거 자료/}).click();assert.equal(await source.getAttribute('open'),'');
      assert.equal(await source.getByRole('link',{name:/OpenDART 필드 정의/}).isVisible(),true);
      await nav.getByRole('link',{name:/전략 비교/}).click();
      await page.locator('#research-demo').click();await page.locator('#research-output:not([hidden])').waitFor();
      assert.match(await page.locator('#research-input-source').innerText(),/가상 시장/);
      const details=page.locator('.metric-extra').first();
      assert.equal(await details.getAttribute('open'),null);
      await details.locator('summary').click();assert.match(await details.innerText(),/체결 기록/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    }finally{await page.close();}
  }
  assert.ok(calls.every(([method])=>method==='GET'));
});

test('fixed cash and initial high-water mark bound every imported benchmark outcome',()=>{
 const low=make();low.greedy.holdout.endValueMultiple=.1;low.greedy.holdout.maxDrawdown=.9;assert.equal(portfolioBenchmarkSummary(low),null);
 const loss=make();loss.exact.holdout.endValueMultiple=.8;loss.exact.holdout.maxDrawdown=.05;assert.equal(portfolioBenchmarkSummary(loss),null);
 const exact=make();exact.exact.holdout.endValueMultiple=.8;exact.exact.holdout.maxDrawdown=.2-2e-15;assert.ok(portfolioBenchmarkSummary(exact));
 const wrong=make();wrong.cashFraction=.1;assert.equal(portfolioBenchmarkSummary(wrong),null);
 const one=make();one.greedy.holdout.days=one.exact.holdout.days=1;one.greedy.holdout.maxDrawdown=0;one.exact.holdout.maxDrawdown=.01;assert.ok(portfolioBenchmarkSummary(one));
 one.exact.holdout.maxDrawdown=.05;assert.equal(portfolioBenchmarkSummary(one),null);
});
