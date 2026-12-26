// Optional browser check: input, output and requests stay on a local fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {makeKrxResearchDemo} from '../public/krx-research-demo.js';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;

test('research flags synthetic gaps and then clears warnings on a complete run', {skip:!driver,timeout:30_000},async t=>{
  const calls=[], mime={js:'text/javascript',html:'text/html',css:'text/css'};
  const server=createServer(async(req,res)=>{
    calls.push([req.method,req.url]);
    const file=req.url?.slice(1);
    if(req.method!=='GET'||!/^[a-z0-9-]+\.(js|html|css)$/.test(file))return res.writeHead(404).end();
    const bytes=await readFile(new URL('../public/'+file,import.meta.url)).catch(()=>null);
    if(!bytes)return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':mime[file.split('.').at(-1)]}).end(bytes);
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  for(const width of [320,1440]){
    const context=await browser.newContext({viewport:{width,height:740}});
    try{
      const page=await context.newPage(), errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto('http://127.0.0.1:'+server.address().port+'/research.html');
      await page.getByText('근거 자료와 채택하지 않은 주장',{exact:true}).click();
      const references=page.locator('[aria-labelledby="observatory-references"]');
      assert.equal(await references.getByRole('link',{name:'X 게시물 ↗'}).getAttribute('href'),'https://x.com/guangGitHub/status/2032841684954779772');
      assert.match(await references.innerText(),/외부 그림과 캐릭터는 가져오지 않았습니다.*실제로 들어온 로컬 훅 신호/s);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.getByText('근거 자료와 채택하지 않은 주장',{exact:true}).click();
      const data=makeKrxResearchDemo();
      // Holdout day 63 offers no opening trades; remove another close after
      // the momentum baskets are established, then render a complete fixture.
      for(const q of Object.values(data.sessions[63].quotes))q.openVolume=0;
      for(const q of Object.values(data.sessions[79].quotes))q.close=null;
      await page.locator('#research-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
      const quality=page.locator('#research-quality');
      await quality.waitFor({state:'visible'});
      assert.match(await quality.innerText(),/공통 종가만 반영.*미체결.*첫 바스켓이 체결되지 않아/);
      assert.match(await page.locator('#research-pair').innerText(),/비교 보류.*공통 종가 누락/s);
      assert.match(await page.locator('#research-sample').innerText(),/가상 자료 · 실적 아님/);
      const gate=page.locator('#rq-gate-h').locator('..');await gate.waitFor();
      assert.equal(await gate.getByText('판단 보류',{exact:true}).count(),3);assert.equal(await gate.getByText('탈락 조건 통과',{exact:true}).count(),0);
      assert.match(await gate.innerText(),/기본·2배 비용 체결 또는 평가 미확인/);
      const halved=makeKrxResearchDemo();
      for(const q of Object.values(halved.sessions[70].quotes))q.halted=true;
      for(const day of halved.sessions.slice(71))for(const q of Object.values(day.quotes)){q.open=Math.floor(q.open/2);q.close=Math.floor(q.close/2);q.signalClose=Math.floor(q.signalClose/2);}
      await page.locator('#research-file').setInputFiles({name:'gap-loss.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(halved))});
      await page.locator('#research-output').waitFor({state:'visible'});
      const sheet=page.locator('#rq-sheet-h1').locator('..');
      await sheet.getByText('평가 누락일 / 누락 구간',{exact:true}).waitFor();
      assert.equal(await sheet.locator('tr').filter({hasText:'비용 차감 누적 수익률'}).locator('td').first().textContent(),'—');
      assert.equal(await sheet.locator('tr').filter({hasText:'최대 낙폭'}).locator('td').first().textContent(),'—');
      assert.equal(await sheet.locator('tr').filter({hasText:'평가 누락일 / 누락 구간'}).locator('td').first().textContent(),'1 / 1');
      const orphan=makeKrxResearchDemo();
      orphan.sessions.at(-1).universe={};
      for(const q of Object.values(orphan.sessions.at(-1).quotes))q.close*=2;
      await page.locator('#research-file').setInputFiles({name:'orphan-terminal-quotes.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(orphan))});
      await page.getByText(/공통 종가 74 \/ 75거래일/).waitFor();
      assert.match(await quality.innerText(),/보유 종목 목록과 가격이 모두 확인/);
      assert.match(await page.locator('#research-pair').innerText(),/비교 보류.*공통 종가 누락/s);
      assert.equal(await page.locator('#rq-sheet-h1').locator('..').locator('tr').filter({hasText:'비용 차감 누적 수익률'}).locator('td').first().textContent(),'—');
      const complete=makeKrxResearchDemo();
      complete.feeBps=1;complete.slippageBps=0;
      for(const day of complete.sessions)for(const item of Object.values(day.universe))item.sellTaxBps=0;
      await page.locator('#research-file').setInputFiles({name:'complete.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(complete))});
      await page.locator('#research-output').waitFor({state:'visible'});
      assert.equal(await quality.isVisible(),false);
      const evidence=page.locator('#research-evidence');
      assert.equal(await evidence.isVisible(),true);
      assert.match(await evidence.innerText(),/같은 기간으로 다시 평가하면 탐색용.*독립 검증을 인증하지 않습니다/);
      assert.equal(await page.getByText(/비용 차감 가격 수익률 차이/).count(),2);
      assert.equal(await page.getByText(/평균 주식 비중 차이/).count(),2);
      assert.equal(await page.locator('#research-results article').count(),8);
      const factor=page.locator('#rq-factor-h').locator('..');
      await factor.getByText('첫 확인 신호일',{exact:true}).waitFor();
      const cell=factor.locator('.rq-heat-cell').nth(2);
      await cell.click();
      assert.equal(await cell.getAttribute('aria-pressed'),'true');
      for(const label of ['마지막 탐색 수익일','경계에서 제외한 회차','상위 분위 수익 확인','하위 분위 수익 확인','동점이 분위 경계를 가른 회차']){
        assert.equal(await factor.getByText(label,{exact:true}).isVisible(),true);
      }
      await factor.getByText('검증 근거와 한계',{exact:true}).click();
      assert.equal(await factor.getByRole('link',{name:/Argona0x/}).getAttribute('href'),'https://x.com/Argona0x/status/2129222602782601277');
      assert.match(await factor.locator('.rq-source').innerText(),/재사용 여부를 인증하지 않으며 자동 채택하지 않습니다/);
      assert.match(await factor.locator('.rq-source').innerText(),/실행 가능한 매매 수익이 아닙니다/);
      assert.equal(await factor.getByRole('link',{name:/옥영경/}).count(),1);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,24).map(e=>[e.tagName,e.className?.baseVal??e.className,e.getBoundingClientRect().right,innerWidth]))));
      const basis=page.locator('#research-return-basis');
      assert.equal(await basis.isVisible(),true);
      assert.match(await basis.innerText(),/배당·예수금 이자를 제외.*총수익률이 아닙니다/);
      const [download]=await Promise.all([
        page.waitForEvent('download'),page.locator('#research-download').click()
      ]);
      const report=JSON.parse(await readFile(await download.path(),'utf8'));
      assert.equal(report.returnBasis,'net-price-excluding-dividends-and-cash-interest');
      assert.equal(Object.hasOwn(report,'source'),false);
      assert.equal(typeof report.factorCheck.factors.momentum63[20].split.excludedOverlapping,'number');
      const tickers=page.locator('#research-ticker-window');
      await tickers.getByText(/종목당 100회 목표 · 75 \/ 100거래일 확보/).click();
      assert.equal(report.tickerWindowCoverage.scheduled,75);
      await tickers.getByRole('searchbox').fill(report.tickerWindowCoverage.rows[0].symbol);
      assert.equal(await tickers.locator('tbody tr').count(),1);
      assert.match(await tickers.locator('tbody').textContent(),/75 \/ 100/);
      await page.evaluate(async()=>{const {renderTickerWindows}=await import('/research-evidence.js');renderTickerWindows(document.querySelector('#research-ticker-window'),{kind:'paper-ticker-window-coverage',scheduled:75,reachedTarget:0,tickerCount:1,shortfall:25,target:100,rows:[{symbol:'00A001',measured:75,missing:25,costKnown:75,meanGrossBps:0,meanNetBps:0,meanNet2xBps:0}]});});
      await tickers.getByRole('searchbox').fill('00a001');assert.equal(await tickers.locator('tbody tr').count(),1);assert.match(await tickers.locator('tbody').textContent(),/00A001/);assert.equal(await tickers.getByRole('searchbox').getAttribute('inputmode'),'text');
      const marks={events:1,scored:1,pending:0,unavailable:0,excluded:0};
      await page.getByText('뉴스·공시 뒤 가격 반응',{exact:true}).click();
      const diary={kind:'krx-disclosure-study-v1',observationDay:'2026-12-01',inputKind:'synthetic',
        counts:{input:1,exactDuplicates:0,quarantined:0,events:1},
        coverage:{1:marks,5:marks,20:marks},byCategory:{고정: {1:marks,5:marks,20:marks}},
        events:[{symbol:'00A001',category:'고정',title:'<img src=x onerror=alert(1)>',
          outcomes:{1:{status:'scored',entryDay:'2026-12-02',exitDay:'2026-12-02',grossBps:14},5:{status:'scored',entryDay:'2026-12-02',exitDay:'2026-12-08',grossBps:30},20:{status:'scored',entryDay:'2026-12-02',exitDay:'2026-12-29',grossBps:60}}}]};
      await page.locator('#research-disclosure-report').setInputFiles({name:'disclosure-study.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(diary))});
      await page.getByText(/가상 가격 자료 · 실적 아님/).waitFor();
      const news=page.locator('#research-disclosure-result');
      assert.match(await news.textContent(),/고정 · 1 \/ 1건/);
      assert.match(await news.textContent(),/<img src=x onerror=alert\(1\)>/);
      assert.equal(await news.locator('img').count(),0);assert.match(await news.textContent(),/00A001/);
      const shifted=structuredClone(diary);shifted.inputKind='historical-unverified';
      for(const [h,end] of [[1,'2026-12-03'],[5,'2026-12-09'],[20,'2026-12-30']]){const x=shifted.events[0].outcomes[h];x.entryDay='2026-12-03';x.exitDay=end;x.grossBps=5000;}
      await page.locator('#research-disclosure-report').setInputFiles({name:'contradictory-known-calendar.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(shifted))});
      await page.getByText(/지원하는 공시 분석 JSON/).waitFor();assert.equal(await news.locator('li').count(),0);
	  // Actual browser import: unclosed historical next-session return cannot look measured.
      const pendingMarks={events:1,scored:0,pending:1,unavailable:0,excluded:0};
      const historical={...diary,inputKind:'historical-unverified',observationDay:'2026-12-24',coverage:{1:marks,5:pendingMarks,20:pendingMarks},byCategory:{고정:{1:marks,5:pendingMarks,20:pendingMarks}},
        events:[{...diary.events[0],outcomes:{1:{status:'scored',entryDay:'2026-12-28',exitDay:'2026-12-28',grossBps:500},5:{status:'pending',entryDay:'2026-12-28',exitDay:null,grossBps:null},20:{status:'pending',entryDay:'2026-12-28',exitDay:null,grossBps:null}}}]};
      const importHistorical=()=>page.locator('#research-disclosure-report').setInputFiles({name:'historical-close.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(historical))});
      await page.clock.setFixedTime(new Date('2026-12-28T06:29:59Z'));
      await importHistorical();await page.getByText(/지원하는 공시 분석 JSON/).waitFor();assert.equal(await news.locator('li').count(),0);
      await page.clock.setFixedTime(new Date('2026-12-28T06:30:00Z'));
      await importHistorical();await page.getByText(/고정 · 1 \/ 1건/).waitFor();assert.match(await news.textContent(),/\+500\.0bp/);
      await page.clock.setFixedTime(new Date());
      // Canonical receipt identity must use classification of its actual title.
      const {studyKrxDisclosures}=await import('../lib/krx-news-study.js');
      const alerts=[1,2].map(n=>{const filingId='2026120100000'+n;return {filingId,corpCode:'00000001',symbol:'00A001',publishedDate:'2026-12-01',firstSeenAt:'2026-12-01T06:05:00Z',priceStatus:'unconfirmed',modelEligible:false,title:'회생절차개시신청',category:'continuity',url:'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='+filingId};});
      const actual=studyKrxDisclosures({version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',day:'2026-12-01',complete:true,checkedAt:'2026-12-01T07:00:00Z',hasPublicationTime:false,alerts},
        {inputKind:'synthetic',source:'fixture',calendar:{'2026-12-02':{open:'09:00',close:'15:30'}},sessions:[{date:'2026-12-02',quotes:{'00A001':{open:100,close:105,halted:false,corporateAction:false}}}]},{asOf:Date.parse('2026-12-03T07:00:00Z')});
      const canonicalFile=data=>page.locator('#research-disclosure-report').setInputFiles({name:'canonical-study.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
      await canonicalFile(actual);await news.getByText("continuity · 1 / 2건",{exact:true}).waitFor();assert.match(await news.textContent(),/평가 1건 · 대기 0건 · 자료 부족 0건 · 제외 1건/);
      const forged=structuredClone(actual), first=forged.events[0],second=forged.events[1];
      second.category='earnings';second.status='study';second.outcomes=structuredClone(first.outcomes);
      for(const h of [1,5,20]){const status=first.outcomes[h].status;const group={events:1,scored:0,pending:0,unavailable:0,excluded:0,[status]:1};forged.coverage[h].excluded--;forged.coverage[h][status]++;forged.byCategory.continuity[h]={...group};forged.byCategory.earnings??={};forged.byCategory.earnings[h]={...group};}
      await canonicalFile(forged);await page.getByText(/지원하는 공시 분석 JSON/).waitFor();assert.equal(await news.locator('li').count(),0);
      const independent=studyKrxDisclosures({version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',day:'2026-12-01',complete:true,checkedAt:'2026-12-01T07:00:00Z',hasPublicationTime:false,alerts:[alerts[0],{...alerts[1],title:'유상증자결정',category:'corporate-action'}]},
        {inputKind:'synthetic',source:'fixture',calendar:{'2026-12-02':{open:'09:00',close:'15:30'}},sessions:[{date:'2026-12-02',quotes:{'00A001':{open:100,close:105,halted:false,corporateAction:false}}}]},{asOf:Date.parse('2026-12-03T07:00:00Z')});
      await canonicalFile(independent);await news.getByText("corporate-action · 1 / 1건",{exact:true}).waitFor();assert.match(await news.textContent(),/평가 2건/);
      const inconsistent=structuredClone(independent);inconsistent.events[1].outcomes[1].grossBps=-500;await canonicalFile(inconsistent);await page.getByText(/지원하는 공시 분석 JSON/).waitFor();assert.equal(await news.locator('li').count(),0);
      const historicalDiary={version:1,source:'OpenDART',scope:'domestic-listed-official-filings-only',day:'2026-12-01',complete:true,checkedAt:'2026-12-01T07:00:00Z',hasPublicationTime:false,alerts:[alerts[0]]};
      const shortPrices={inputKind:'historical-unverified',source:'fixture',calendar:{'2026-12-02':{open:'09:00',close:'15:30'}},sessions:[{date:'2026-12-02',quotes:{'00A001':{open:100,close:105,halted:false,corporateAction:false}}}]};
      const earlyReport=studyKrxDisclosures(historicalDiary,shortPrices,{asOf:Date.parse('2026-12-03T07:00:00Z')});
      await canonicalFile(earlyReport);await news.getByText(/5거래일: 평가 0건 · 대기 1건 · 자료 부족 0건/).waitFor();assert.match(await page.locator('#research-disclosure-status').innerText(),/평가 기준 2026-12-03/);
      await canonicalFile({...earlyReport,evaluatedAt:'2026-12-24T07:00:00Z'});await page.getByText(/지원하는 공시 분석 JSON/).waitFor();assert.equal(await news.locator('li').count(),0);
      const lateReport=studyKrxDisclosures(historicalDiary,shortPrices,{asOf:Date.parse('2026-12-24T07:00:00Z')});await canonicalFile(lateReport);await news.getByText(/5거래일: 평가 0건 · 대기 0건 · 자료 부족 1건/).waitFor();
      const broken=structuredClone(diary);broken.events[0].outcomes[1].entryDay=broken.observationDay;
      await page.locator('#research-disclosure-report').setInputFiles({name:'broken-disclosure.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(broken))});
      await page.getByText(/지원하는 공시 분석 JSON/).waitFor();assert.equal(await news.locator('li').count(),0);

      const unsupported=makeKrxResearchDemo();
      Object.values(unsupported.sessions.at(-1).quotes)[0].cashDividendPerShareKrw=1000;
      await page.locator('#research-file').setInputFiles({name:'dividends.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(unsupported))});
      await page.getByText(/현금배당 금액 입력은 지원하지 않습니다/).waitFor();
      assert.equal(await page.locator('#research-output').isVisible(),false);

      const shift=date=>'2990'+date.slice(4);
      complete.inputKind='historical-unverified';
      complete.calendar=Object.fromEntries(Object.entries(complete.calendar).map(([date,hours])=>[shift(date),hours]));
      complete.holdoutStart=shift(complete.holdoutStart);
      for(const day of complete.sessions)day.date=shift(day.date);
      await page.locator('#research-file').setInputFiles({name:'future.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(complete))});
      await page.getByText(/과거 자료는 한국시간 기준 장 마감/).waitFor();
      assert.equal(await page.locator('#research-output').isVisible(),false);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.deepEqual(errors,[]);
    }finally{await context.close();}
  }
  assert.ok(calls.every(([method,url])=>method==='GET'&&!url.startsWith('/api/')));
});
