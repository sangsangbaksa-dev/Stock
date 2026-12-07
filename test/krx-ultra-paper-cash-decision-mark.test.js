import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runComparison} from '../public/comparison.js';
import {paperPerformancePresentation,performanceAttribution} from '../public/performance-attribution.js';

const s='910001',capital=100000,stamp=t=>'2026-12-07T'+t+':00.000Z';
const frame=(t,close,volume=1000)=>({at:stamp(t),quotes:{[s]:{open:800,close,openVolume:volume,halted:false,corporateAction:false}}});
const decision=(t,at,ai,peer)=>({...frame(t,800),decidedAt:stamp(at),ai:ai===null?null:{[s]:ai},
  noDebate:peer===null?null:{[s]:peer},isolated:true});
const synthetic=frames=>({market:'KRX',symbols:[s],source:'synthetic discretionary fills',initialKrw:capital,
  initialWeights:{},feeBps:0,slippageBps:0,sellTaxBps:{[s]:0},participationBps:100,frames});
const compare=frames=>runComparison(synthetic(frames),[s],true);
const presentation=(report,book)=>paperPerformancePresentation(report,book,{now:Date.parse(stamp('03:00'))});

test('first discretionary buy from cash cannot use the earlier cash valuation as stock performance',()=>{
  for(const [vol,units] of [[1000,10],[100,1]]) for(const entry of ['01:00','01:30']){
    const report=compare([decision('00:00','00:30',800,null),frame('00:30',800),frame(entry,null,vol)]);
    const {ai,equal,noDebate}=report.strategies;
    assert.equal(report.initialStatus,'cash');assert.equal(report.appliedRounds,1);
    assert.equal(report.asOf,stamp('01:00'));assert.equal(report.unmarkedFrames,1);
    assert.deepEqual(ai.history.at(-1),{t:report.asOf,value:capital},'retain the real pre-buy observation');
    assert.equal(ai.fills.length,1);assert.equal(ai.fills[0].units,units);assert.equal(ai.fills[0].at,stamp(entry));
    assert.equal(ai.cash,capital-800*units);assert.equal(ai.positions[s].mark,null);assert.equal(ai.reconciled,true);
    assert.equal(ai.equity,null,'a cash mark at or before a later purchase cannot mark that exposure');
    assert.equal(ai.netReturn,null);assert.equal(ai.drawdown,null);assert.equal(ai.intrabarDrawdown,null);
    assert.equal(presentation(report,ai).canShowValuation,false);
    assert.equal(performanceAttribution(report,ai).aiDeltaPnl,null);
    for(const cash of [equal,noDebate]){
      assert.equal(cash.fills.length,0);assert.equal(cash.equity,capital);assert.equal(cash.netReturn,0);
      assert.equal(cash.drawdown,0);assert.equal(presentation(report,cash).canShowValuation,true);
    }
  }
});

test('independent no-debate entry does not borrow a cash mark or invalidate the actually cash AI book',()=>{
  const report=compare([decision('00:00','00:30',null,800),frame('00:30',800),frame('01:00',null)]);
  assert.equal(report.pairedRounds,1);
  const {ai,noDebate,equal}=report.strategies;
  assert.equal(noDebate.fills.length,1);assert.equal(noDebate.fills[0].side,'buy');assert.equal(noDebate.equity,null);
  assert.equal(noDebate.netReturn,null);assert.equal(noDebate.drawdown,null);
  assert.equal(presentation(report,noDebate).canShowValuation,false);
  for(const cash of [ai,equal]){
    assert.equal(cash.fills.length,0);assert.equal(cash.equity,capital);assert.equal(cash.netReturn,0);
  }
  assert.equal(performanceAttribution(report,ai).aiDeltaPnl,0);
});

test('a genuine post-entry mark restores performance and remains valid history through a later unmarked fill',()=>{
  const frames=[decision('00:00','00:30',800,800),frame('00:30',800),frame('01:00',null),
    {...decision('01:30','02:00',1600,1600),quotes:frame('01:30',880).quotes}];
  for(const frameset of [frames,[...frames,frame('02:30',null)]]){
    const report=compare(frameset);
    assert.equal(report.asOf,stamp('02:00'));
    for(const book of [report.strategies.ai,report.strategies.noDebate]){
      assert.equal(book.fills.length,frameset===frames?1:2);
      assert.equal(book.equity,100800);
      assert.ok(Math.abs(book.netReturn-0.008)<1e-12);
      assert.equal(book.drawdown,0);
      assert.equal(presentation(report,book).canShowValuation,true);
      if(frameset!==frames){
        assert.equal(book.valuationCurrent,false);assert.equal(book.positions[s].mark,null);
        assert.equal(presentation(report,book).historical,true);
      }
    }
  }
});

test('a decision with no verified fill leaves a cash holding and real zero, not an invented stock entry',()=>{
  const report=compare([decision('00:00','00:30',800,800),frame('00:30',800),frame('01:00',null,0)]);
  const {ai,equal}=report.strategies;
  assert.equal(report.appliedRounds,0);
  for(const book of [ai,equal]){
    assert.equal(book.fills.length,0);assert.equal(book.equity,capital);
    assert.equal(book.netReturn,0);assert.equal(presentation(report,book).canShowValuation,true);
  }
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('desktop and phone dashboard separate a cash-start buy receipt from as-yet unverified performance',
  {skip:!driver,timeout:45000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});
    t.after(()=>browser.close());
    for(const [width,height] of [[1280,800],[390,844]]){
      const page=await browser.newPage({viewport:{width,height},isMobile:width===390,hasTouch:width===390});
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url()),name=url.pathname==='/'?'index.html':url.pathname.slice(1);
        if(url.origin!=='https://paper.test'||!/^[a-z0-9-]+\.(html|css|js)$/.test(name))return route.abort();
        const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);
        return body?route.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[name.split('.').at(-1)],body}):route.fulfill({status:404,body:''});
      });
      await page.clock.setFixedTime(new Date(stamp('02:30')));
      await page.goto('https://paper.test/?view=portfolio');
      const frames=[decision('00:00','00:30',800,null),frame('00:30',800),frame('01:00',null)];
      const load=(asOf='02:00')=>page.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
        version:1,market:'KRX',state:'complete',checkedAt:stamp(asOf),rows:[{symbol:s,route:'skip',currentBps:800,quoteAt:stamp(asOf)}],
        comparison:synthetic(frames)
      }))});
      await load();
      await page.getByRole('button',{name:'전체 모의 체결 기록 내보내기'}).waitFor({state:'visible'});
      assert.match(await page.locator('#fills').innerText(),/800/);
      for(const id of ['equity','return','drawdown','ai-delta-amount'])assert.equal(await page.locator('#'+id).textContent(),'—',id);
      frames.push(frame('01:30',880));
      await load();
      await page.waitForFunction(()=>document.querySelector('#equity')?.textContent?.includes('100,800'));
      assert.match(await page.locator('#return').textContent(),/^\+?0\.80*%$/);
      // Four accepted decisions span only three observed closes.
      const sparse=[...['00:00','00:30','01:00','01:30','02:00','02:30'].map((t,i)=>({
        ...frame(t,i<2?800:i===5?832:null),...(i<4?{decidedAt:stamp(['00:31','01:01','01:31','02:01'][i]),
          ai:{[s]:[800,1600,2400,3000][i]}}:{})
      }))];
      await page.clock.setFixedTime(new Date(stamp('03:01')));
      frames.splice(0,frames.length,...sparse);
      await load('03:00');
      await page.waitForFunction(()=>document.querySelector('#ai-delta-amount')?.textContent?.includes('1,184'));
      assert.equal(await page.locator('#ai-applied').textContent(),'4회');
      assert.equal(await page.locator('#ai-delta').textContent(),'+1.18%p');
      assert.match(await page.locator('#comparison-note').textContent(),/4회 반영.*\+1\.18%p/);
      await page.close();
    }
  });
