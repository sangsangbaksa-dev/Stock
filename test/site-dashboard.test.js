import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {costBasis,demoInput,readSiteFile,currentView,save,storageKey} from '../public/site-data.js';
import {lastSessions} from '../public/home.js';
import {pickSymbol} from '../public/detail.js';

const now=Date.parse('2026-12-09T14:00:00Z');
const memory=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),m};};

test('the demo record passes the same KRX validator and its per-holding P&L adds up to the total converted return',()=>{
  const view=readSiteFile(demoInput(now),{now});
  assert.equal(view.demo,true);
  assert.equal(view.valued,true);
  assert.equal(view.capital,50_000_000);
  assert.ok(view.holdings.length>=4);
  const parts=view.holdings.reduce((n,h)=>n+h.unrealized,0)+view.realized;
  assert.ok(Math.abs(parts-view.pnl)<1,'holdings + realized = equity − capital');
  assert.equal(view.preCostPnl,view.pnl+view.costs.total);
  assert.ok(view.costs.fee>0&&view.costs.slippage>0&&view.costs.tax>0);
  assert.ok(Number.isFinite(view.aiDelta),'AI vs buy-and-hold comparison is available');
  for(const h of view.holdings){
    assert.ok(h.series.length>100,h.symbol);
    assert.equal(h.series.at(-1).v,h.mark,'last close is the valuation mark');
    assert.ok(h.avgCost>0);
  }
  // demo frames never land on weekends
  for(const h of view.holdings)for(const p of h.series)assert.ok(![0,6].includes(new Date(Date.parse(p.t)+9*3600000).getUTCDay()));
});

test('average cost includes buy fees and slippage, and sells realize against that average',()=>{
  const fills=[
    {symbol:'005930',side:'buy',units:10,price:1010,gross:10100,fee:10,tax:0,slippage:100},
    {symbol:'005930',side:'buy',units:10,price:1210,gross:12100,fee:12,tax:0,slippage:100},
    {symbol:'005930',side:'sell',units:5,price:1290,gross:6450,fee:6,tax:12,slippage:50},
  ];
  const row=costBasis(fills).get('005930');
  assert.equal(row.units,15);
  // 평단 = (10100+10+12100+12)/20 = 1111.1, 실현 = 6450−6−12−5×1111.1 = 876.5
  assert.ok(Math.abs(row.basis-15*1111.1)<1e-6);
  assert.ok(Math.abs(row.realized-876.5)<1e-6);
});

test('a file without holdings is rejected and a broken saved file falls back to the demo',()=>{
  assert.throws(()=>readSiteFile({kind:'nope'},{now}));
  const storage=memory();
  storage.setItem(storageKey,'{broken');
  assert.equal(currentView(storage,{now}).source,'demo');
  assert.ok(save(storage,demoInput(now)));
  assert.equal(currentView(storage,{now}).source,'file');
});

test('range trimming keeps whole trading days and the detail page falls back to the largest holding',()=>{
  const pts=['2026-12-03T01:00:00Z','2026-12-03T05:00:00Z','2026-12-04T01:00:00Z','2026-12-07T01:00:00Z'].map((t,i)=>({t,v:i}));
  assert.deepEqual(lastSessions(pts,2).map(p=>p.v),[2,3]);
  assert.equal(lastSessions(pts,0).length,4);
  const view=readSiteFile(demoInput(now),{now});
  assert.equal(pickSymbol(view,'nope').symbol,view.holdings[0].symbol);
  assert.equal(pickSymbol(view,view.holdings[2].symbol).symbol,view.holdings[2].symbol);
});

test('the new site has exactly four screens in its menu and loads nothing off-origin',async()=>{
  const nav=['<a href="/"','<a href="/detail.html"','<a href="/stocks.html"','<a href="/upgrade.html"'];
  for(const [file,current] of [['home.html','/'],['detail.html','/detail.html'],['upgrade.html','/upgrade.html']]){
    const html=await readFile(new URL('../public/'+file,import.meta.url),'utf8');
    const menu=html.match(/<nav class="site-nav"[^>]*>(.*?)<\/nav>/s)[1];
    assert.equal([...menu.matchAll(/<a /g)].length,4,file);
    for(const link of nav)assert.ok(menu.includes(link),file+' '+link);
    assert.match(menu,new RegExp(`href="${current.replace('.','\\.')}" aria-current="page"`),file);
    assert.doesNotMatch(html,/(?:src|href)="https?:/,file);
    assert.doesNotMatch(html,/<script(?![^>]*\bsrc=)[^>]*>/,file+' has no inline script');
  }
  const config=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
  assert.ok(config.routes.some(r=>r.src==='^/$'&&!r.has&&r.dest==='/home.html'));
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('dashboard opens with labeled demo data, takes a terminal file, and the detail page keeps it in the same tab',{skip:!driver,timeout:60_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
  t.after(()=>browser.close());
  const open='2026-12-04T00:00:00.000Z',checked='2026-12-04T00:30:00.000Z',symbol='005930';
  const input={version:1,market:'KRX',state:'complete',checkedAt:checked,
    rows:[{symbol,name:'삼성전자',route:'skip',currentBps:800,quoteAt:checked,reason:'유지',invalidate:'근거 변경'}],
    comparison:{symbols:[symbol],initialWeights:{[symbol]:800},initialKrw:50000000,feeBps:8,slippageBps:15,sellTaxBps:{[symbol]:15},participationBps:100,
      frames:[{at:open,quotes:{[symbol]:{open:13000,close:13100,openVolume:100000,halted:false,corporateAction:false}}}]}};
  for(const width of [390,1440]){
    const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
    const page=await context.newPage();
    const reads=new Set(),errors=[],marketRequests=[],external=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await context.route('**/*',route=>{external.push(route.request().url());return route.abort();});
    await context.route('https://desk.test/**',async route=>{
      const url=new URL(route.request().url());let path=url.pathname;if(path==='/')path='/home.html';
      if(path.startsWith('/api/'))reads.add(path);
      if(path==='/api/market'){
        marketRequests.push({method:route.request().method(),query:url.search,body:route.request().postData()});
        return route.fulfill({status:200,json:{state:'off',reason:'keys'}});
      }
      // 모의매매·모의 판단 카드의 읽기 주소. 이 검사는 기록이 아직 없는 상태를 본다.
      if(path==='/api/stock-paper')return route.fulfill({status:200,json:{kind:'stock-paper',version:1,status:'waiting'}});
      if(path==='/api/astra-review')return route.fulfill({status:200,json:{state:'waiting',submission:false}});
      if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(path))return route.abort();
      const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[path.split('.').at(-1)];
      const body=await readFile(new URL('../public'+path,import.meta.url)).catch(()=>null);
      return body?route.fulfill({body,contentType:type}):route.fulfill({status:404,body:'missing'});
    });
    await page.clock.setFixedTime(new Date('2026-12-04T00:31:00.000Z'));
    await page.goto('https://desk.test/');
    await page.waitForSelector('#h-rows tr[data-symbol]');
    await page.getByText('첫 장중 판단을 기다리고 있습니다.',{exact:true}).waitFor();
    await page.locator('#stock-paper p').filter({hasText:'첫 판단 대기'}).waitFor();
    assert.deepEqual(reads,new Set(['/api/market','/api/stock-paper','/api/astra-review']));
    assert.equal(await page.locator('#astra-content button').count(),0);
    assert.equal(await page.locator('#site-chip').textContent(),'예시 데이터');
    assert.match(await page.locator('#site-note').textContent(),/예시/);
    assert.match(await page.locator('#h-total').textContent(),/원$/);
    const json=JSON.stringify(input),buffer=width===390?Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(json,'utf16le')]):Buffer.from(json);
    await page.locator('#site-file').setInputFiles({name:'result.json',mimeType:'application/json',buffer});
    await page.waitForFunction(()=>document.getElementById('site-chip').dataset.source==='file');
    assert.equal(await page.locator('#h-rows tr[data-symbol]').count(),1);
    assert.match(await page.locator('#h-rows').innerText(),/삼성전자/);
    // 307주 × 13,100 − (307 × 13,020 + 수수료) = 총 환산 수익
    const total=await page.locator('#h-total').textContent();
    assert.match(total,/^\+[\d,]+원$/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no sideways scroll');
    await page.locator('#h-rows a.h-name').first().click();
    await page.waitForURL(/detail\.html\?code=005930/);
    await page.waitForSelector('#d-stats div');
    assert.equal(await page.locator('#site-chip').getAttribute('data-source'),'file');
    assert.equal(await page.locator('#d-name').textContent(),'삼성전자');
    assert.match(await page.locator('.site-foot').textContent(),/시세 조회에는 선택한 종목코드만 서버에 전달/);
    assert.match(await page.locator('#d-fills').innerText(),/초기 배분/);
    assert.match(await page.locator('#d-recon').innerText(),new RegExp(total.replace('+','\\+')));
    const gap=structuredClone(input);gap.checkedAt='2026-12-04T01:00:00.000Z';gap.rows[0].quoteAt=gap.checkedAt;
    gap.comparison.frames.push({at:'2026-12-04T00:30:00.000Z',quotes:{[symbol]:{open:13100,close:26200,openVolume:100000,halted:true,corporateAction:false}}});
    await page.clock.setFixedTime(new Date('2026-12-04T01:01:00.000Z'));
    await page.locator('#site-file').setInputFiles({name:'gap.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(gap))});
    await page.waitForFunction(()=>document.getElementById('d-recon').textContent.includes('현재 원장 합산 보류'));
    assert.match(await page.locator('#d-range').textContent(),/13,100/);
    assert.doesNotMatch(await page.locator('#d-range').textContent(),/26,200/);
    assert.equal(await page.locator('#d-key-band').isHidden(),true);
    await page.locator('#site-reset').click();
    assert.equal(await page.locator('#site-chip').textContent(),'예시 데이터');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no sideways scroll on detail');
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    assert.ok(marketRequests.some(q=>q.query===''));assert.ok(marketRequests.some(q=>q.query==='?codes=005930'));
    assert.ok(marketRequests.every(q=>q.method==='GET'&&q.body===null&&(q.query===''||q.query==='?codes=005930')),'only ticker codes, never the imported file or account data, reach the market fixture');
    await context.close();
  }
});

test('example produces 11 rather than 13 half-hour bars on the known delayed opening day',()=>{
  const now=Date.parse('2027-01-06T00:00:00Z'),raw=demoInput(now,2);
  const bars=raw.comparison.frames.filter(f=>f.at.startsWith('2027-01-04'));
  assert.equal(bars.length,11);
  assert.equal(bars[0].at,'2027-01-04T01:00:00.000Z');
  const h=readSiteFile(raw,{now}).holdings[0];
  const series=h.series.filter(p=>p.t.startsWith('2027-01-04'));
  assert.equal(series.length,11);assert.equal(series[0].t,'2027-01-04T01:30:00.000Z');
});
