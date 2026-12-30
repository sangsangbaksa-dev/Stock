import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {runComparison} from '../public/comparison.js';
const A='900001',B='900002',at=t=>'2026-12-07T'+t+':00+09:00';
const q=(volume,close=1000)=>({open:1000,close,openVolume:volume,halted:false,corporateAction:false});
function fixture({aiCap=100000,peerCap=1000,aiWeight=1000,peerWeight=3000}={}){
 const frames=['09:00','09:30','10:00','10:30'].map((t,i)=>({at:at(t),quotes:{[A]:q(aiCap),[B]:q(peerCap,i>=2?1100:1000)},...(i===0?{decidedAt:at('09:31'),ai:{[A]:aiWeight,[B]:0},noDebate:{[A]:0,[B]:peerWeight},isolated:true}:{})}));
 return {market:'KRX',source:'synthetic unequal execution',symbols:[A,B],initialKrw:100000,initialWeights:{},feeBps:0,slippageBps:0,sellTaxBps:{[A]:0,[B]:0},participationBps:100,frames};
}
test('partially executed independent peer is not a fully completed pair, but its realized simulated return is retained',()=>{
 const out=runComparison(fixture(),[A,B],true);
 assert.equal(out.appliedRounds,1);assert.equal(out.pairedRounds,1);assert.equal(out.fullyPairedRounds,0);assert.equal(out.partialRounds,0);assert.equal(out.peerPartialRounds,1);
 assert.equal(out.strategies.ai.positions[A].units,10);assert.equal(out.strategies.noDebate.positions[B].units,10);
 assert.ok(Math.abs(out.strategies.noDebate.netReturn-.01)<1e-12);
 const ai=runComparison(fixture({aiCap:1000,peerCap:100000,aiWeight:3000,peerWeight:1000}),[A,B],true);
 assert.equal(ai.partialRounds,1);assert.equal(ai.peerPartialRounds,0);assert.equal(ai.fullyPairedRounds,0);
 const full=runComparison(fixture({peerCap:100000}),[A,B],true);assert.equal(full.partialRounds,0);assert.equal(full.peerPartialRounds,0);assert.equal(full.fullyPairedRounds,1);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('comparison screen explicitly discloses peer partial fills and limits difference to actual simulated execution',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Seoul'});
 await p.route('**/*',async r=>{const u=new URL(r.request().url()),n=u.pathname==='/'?'index.html':u.pathname.slice(1);if(u.origin!=='https://paper.test'||!/^[a-z0-9-]+\.(html|css|js)$/.test(n))return r.abort();const body=await readFile(new URL('../public/'+n,import.meta.url)).catch(()=>null);return body?r.fulfill({contentType:({html:'text/html',css:'text/css',js:'text/javascript'})[n.split('.').at(-1)],body}):r.fulfill({status:404,body:''});});
 await p.clock.setFixedTime(new Date(at('11:01')));await p.goto('https://paper.test/?view=comparison');
 const rows=[A,B].map(symbol=>({symbol,route:'skip',currentBps:0,quoteAt:new Date(at('11:00')).toISOString()}));
 await p.locator('#desktop-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({version:1,market:'KRX',state:'complete',checkedAt:new Date(at('11:00')).toISOString(),rows,comparison:fixture()}))});
 await p.locator('#comparison-results .comparison-card').filter({hasText:'토론 생략 전략'}).getByText(/일부 체결 1회/).waitFor({timeout:5000});
 assert.match(await p.locator('#comparison-note').innerText(),/토론 생략 전략 일부 체결 1회.*목표 비중 모두 체결.*아닙니다/);
});
