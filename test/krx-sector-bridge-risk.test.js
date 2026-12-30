import test from 'node:test';
import assert from 'node:assert/strict';
import {readSiteFile} from '../public/site-data.js';
import {riskBoard,limitSummary} from '../public/site-risk.js';
import {desktopState} from '../public/desktop.js';
import {portfolioXray} from '../public/krx-xray.js';
import {downsideScenarios} from '../lib/krx-downside-scenarios.js';
const checkedAt='2026-12-24T01:00:00.000Z',now=Date.parse(checkedAt);
function fixture(bridge=true){
 const rows=[
  {symbol:'900001',sector:'반도체',sectorCode:'261',sectorSource:'KRX KIND',currentBps:1400},
  {symbol:'900002',sector:'반도체 제조업',currentBps:1400},
  ...(bridge?[{symbol:'900003',sector:'반도체 제조업',sectorCode:'261',sectorSource:'KRX KIND',currentBps:0}]:[])
 ].map(r=>({...r,name:'가상 '+r.symbol,route:'skip',quoteAt:checkedAt,reason:'가상 자료',invalidate:'가상 자료'}));
 const symbols=rows.map(r=>r.symbol),initialWeights=Object.fromEntries(rows.map(r=>[r.symbol,r.currentBps]));
 const frames=[0,1].map((i)=>({at:i?'2026-12-24T00:30:00.000Z':'2026-12-24T00:00:00.000Z',
  quotes:Object.fromEntries(symbols.map(s=>[s,{open:10000,close:i&&s!=='900003'?20000:10000,openVolume:100000,halted:false,corporateAction:false}]))}));
 return {version:1,market:'KRX',state:'complete',checkedAt,rows,comparison:{symbols,initialWeights,initialKrw:1_000_000,feeBps:0,slippageBps:0,participationBps:100,sellTaxBps:Object.fromEntries(symbols.map(s=>[s,0])),frames,calendar:{'2026-12-24':{open:'09:00',close:'15:30'}}}};
}
test('an unheld official alias bridge preserves true marked sector concentration and stress',()=>{
 const raw=fixture(),view=readSiteFile(raw,{now}),state=desktopState(raw),r=riskBoard(view);
 assert.equal(view.equity,1_280_000);assert.equal(view.holdings.length,2);
 const sector=r.limits.find(x=>x.key==='sector');
 assert.equal(sector.state,'over');assert.equal(sector.text,'43.8%');assert.equal(limitSummary(r.limits).state,'over');
 const x=portfolioXray(state.comparison.strategies.ai,{capital:1_000_000,routing:state.snapshot.publication.routing,now});
 const xray=x.flags.find(f=>f.key==='sector');assert.equal(xray.status,'over');assert.match(JSON.stringify(xray),/43.8%/);
 const scenarios=downsideScenarios(raw.rows,{capitalKrw:1_000_000});
 assert.equal(scenarios.sectors.length,1);assert.equal(scenarios.sectors[0].portfolioLossPct,4.2);assert.equal(scenarios.sectors[0].lossKrw,42000);
 const split=fixture(false),splitView=readSiteFile(split,{now}),splitState=desktopState(split);
 assert.equal(riskBoard(splitView).limits.find(x=>x.key==='sector').state,'ok');
 assert.equal(portfolioXray(splitState.comparison.strategies.ai,{capital:1_000_000,routing:splitState.snapshot.publication.routing,now}).flags.find(f=>f.key==='sector').status,'ok');
 assert.equal(downsideScenarios(split.rows).sectors.length,2);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual dashboard and X-ray expose the bridged sector breach on phone and desktop',{skip:!driver,timeout:60000},async t=>{
 const {chromium}=await import(driver),{readFile}=await import('node:fs/promises');
 const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 for(const width of [390,1280]){
  const ctx=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'}),p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await ctx.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();
   let f=u.pathname;if(f==='/')f=u.searchParams.has('view')?'/index.html':'/home.html';
   if(f==='/api/market')return r.fulfill({status:200,json:{state:'off',reason:'keys'}});
   if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return r.abort();
   const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'},body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);
   return body?r.fulfill({body,contentType:types[f.split('.').at(-1)]}):r.fulfill({status:404,body:'missing'});
  });
  await p.clock.setFixedTime(new Date(now+60000));await p.goto('https://desk.test/');await p.waitForSelector('#h-risk');
  const file={name:'synthetic-bridge.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture()))};
  await p.locator('#site-file').setInputFiles(file);
  await p.waitForFunction(()=>document.querySelector('#h-limit')?.textContent.includes('43.8%'));
  assert.match(await p.locator('#h-limit').innerText(),/한도 밖.*업종/);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await p.goto('https://desk.test/?view=portfolio');await p.waitForFunction(()=>!!document.getElementById('mode')?.dataset.mode);
  await p.locator('#desktop-file').setInputFiles(file);
  await p.waitForFunction(()=>document.querySelector('#xray-flags')?.textContent.includes('43.8%'));
  assert.equal(await p.locator('#xray-flags li').filter({hasText:'업종 집중'}).getAttribute('data-state'),'over');
  assert.equal(await p.locator('#xray-verdict').textContent(),'점검 필요');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[]);await ctx.close();
 }
});
