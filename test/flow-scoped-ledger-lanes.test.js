import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {parseFlowImport} from '../public/flow-observation.js';
const at='2026-12-24T02:00:00.000Z',recordedAt='2026-12-24T02:02:00.000Z',now=Date.parse('2026-12-24T02:05:00.000Z');
const a='900001',b='900002',tc={horizonSessions:5,roundTripCostBps:20,grossEdgeBps:50,basis:'가상 근거'};
const base=(symbol,sector)=>({symbol,sector,quoteAt:at,currentBps:1000,targetBps:500,reason:'가상 검토',invalidate:'가상 조건',tradeCase:tc});
const debate=(symbol,sector)=>({...base(symbol,sector),route:'debate',votes:['증거','위험'].map(voter=>({voter,action:'sell',origins:['krx:price:'+symbol]}))});
const urgent=(symbol,sector)=>({...base(symbol,sector),route:'urgent',trigger:'price',riskReview:{role:'독립 위험',verdict:'allow',targetBps:500,origin:'krx:price:'+symbol,note:'가상 검토'}});
const untouched={symbol:b,sector:'가상 B',quoteAt:at,currentBps:1000,route:'urgent',trigger:'price'};
const wrap=(rows,claimedSymbols=rows.map(r=>r.symbol),time=recordedAt)=>({version:2,recordedAt:time,claimId:String(Math.floor(Date.parse(at)/1800000))+'-1',packetHash:'a'.repeat(64),claimedSymbols,result:{version:1,market:'KRX',state:'complete',reviewPolicy:4,checkedAt:at,rows}});
const mixed=wrap([debate(a,'가상 A'),urgent(b,'가상 B')]),full=wrap([debate(a,'가상 A'),debate(b,'가상 B')]);
const plain=(input)=>parseFlowImport(input.result,{now}).record;
test('one scoped manual ledger cannot save both lanes, even when each standalone row is valid',()=>{
 assert.equal(plain(mixed).kind,'result');assert.throws(()=>parseFlowImport(mixed,{now}),/수동 판정 원장/);
 const parse=input=>parseFlowImport(input,{now}).record;
 assert.deepEqual(parse(full).rows.map(r=>r.ledgerScope),['decision','decision']);
 assert.deepEqual(parse(wrap([debate(a,'가상 A'),untouched],[a])).rows.map(r=>r.ledgerScope),['decision','outside-claim']);
 assert.deepEqual(parse(wrap([urgent(a,'가상 A'),untouched],[a])).rows.map(r=>r.ledgerScope),['decision','outside-claim']);
 assert.throws(()=>parse(wrap([urgent(a,'가상 A'),urgent(b,'가상 B')])),/수동 판정 원장/);
 // Checked-at quote is still fresh then, but not at saved time.
 const stale=wrap([{...debate(a,'가상 A'),quoteAt:'2026-12-24T01:31:00.000Z'},untouched],[a]);
 assert.equal(plain(stale).kind,'result');assert.throws(()=>parse(stale),/수동 판정 원장/);
});
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual phone flow rejects incompatible claimed ledger and retains prior valid file',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}});
 await p.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!=='https://desk.test')return route.abort();const name=url.pathname==='/'?'index.html':url.pathname.slice(1);if(!/^[-\w.]+\.(?:html|css|js|json)$/.test(name))return route.fulfill({status:404});const body=await readFile(new URL('../public/'+name,import.meta.url)).catch(()=>null);return body?route.fulfill({contentType:({js:'text/javascript',css:'text/css',html:'text/html',json:'application/json'})[name.split('.').at(-1)],body}):route.fulfill({status:404});});
 await p.clock.setFixedTime(new Date(now));await p.goto('https://desk.test/?view=flow');
 const load=(name,data)=>p.locator('#desktop-file').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
 await load('valid.json',full);await p.locator('#import-feedback').filter({hasText:'불러왔습니다'}).waitFor({state:'attached'});await p.locator('.krx-records').evaluate(el=>el.open=true);
 const before=await p.locator('.krx-records-body').innerText();assert.match(before,/파일상 수동 판정 행/);
 await load('mixed.json',mixed);await p.locator('#import-feedback').filter({hasText:'형식과 점검 시각'}).waitFor({state:'attached'});
 assert.equal(await p.locator('.krx-records-body').innerText(),before);
});
