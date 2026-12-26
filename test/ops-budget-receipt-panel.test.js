import test from 'node:test';
import assert from 'node:assert/strict';
import {createKrxBudgetReceiptPanel} from '../public/ops-budget-receipt-panel.js';

const now=Date.parse('2027-01-02T07:00:00.000Z');
const example={version:1,kind:'krx-observation-budget-receipt',market:'KRX',scope:'local-reservations',
  readAt:'2026-12-31T14:54:00.000Z',day:'2026-12-31',slotAt:'2026-12-31T14:30:00.000Z',
  usageRecordAt:'2026-12-31T14:48:00.000Z',guardState:'normal',
  counts:{dayAutomatic:{ordinary:3,urgent:1},slotAll:{ordinary:2,urgent:1},slotAutomatic:{ordinary:1,urgent:0}}};
const file=value=>{const raw=JSON.stringify(value);return {size:Buffer.byteLength(raw),text:async()=>raw};};

function fixture() {
  const element=tag=>({tag,textContent:'',children:[],events:{},attributes:{},
    append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=nodes;},
    setAttribute(key,value){this.attributes[key]=String(value);},
    addEventListener(key,fn){this.events[key]=fn;},focus(){this.focused=true;}});
  const view=createKrxBudgetReceiptPanel({createElement:element},{clock:()=>now});
  const [heading,hint,actions,feedback,list]=view.panel.children;
  const [label,input,reset]=actions.children;
  return {...view,heading,hint,label,input,reset,feedback,list,
    rows:()=>list.children.map(row=>row.textContent)};
}

test('selected file shows distinct historical reservation scopes and KST rollover, not execution totals',async()=>{
  const p=fixture();
  assert.equal(p.list.hidden,true);
  assert.equal(p.label.htmlFor,p.input.id);
  assert.equal(p.input.attributes['aria-describedby'],p.hint.id);
  assert.equal(p.feedback.attributes.role,'status');
  assert.match(p.hint.textContent,/실제 호출·응답 횟수나 현재 PC 상태가 아닙니다/);
  p.input.files=[file(example)];
  await p.input.events.change();
  assert.deepEqual(p.rows().slice(-3),[
    '거래일 자동 검토권: 일반 3건 · 긴급 1건','30분 전체 검토권 (자동+수동): 일반 2건 · 긴급 1건',
    '위 30분 기록 중 예약 자동: 일반 1건 · 긴급 0건',
  ]);
  assert.match(p.rows()[0],/^터미널에서 읽은 시각:/);
  assert.equal(p.rows()[1],'30분 기록 범위: 2026-12-31 23:30–2027-01-01 00:00 KST');
  assert.match(p.rows()[2],/^로컬 사용량을 입력한 시각:/);
  assert.match(p.rows()[3],/실행을 보장하지 않음/);
  assert.match(p.feedback.textContent,/새로고침하거나 접으면 사라집니다/);
  assert.equal(p.list.hidden,false);
  assert.equal(p.reset.hidden,false);
});

test('unavailable budget evidence is not zero; raw CLI and future files cannot replace the chosen report',async()=>{
  const p=fixture();
  const no={...example,usageRecordAt:null,guardState:'unknown',counts:null};
  await p.openFile(file(no));
  assert.equal(p.rows().at(-1),'자료가 부족해 검토권 수를 알 수 없습니다.');
  assert.doesNotMatch(p.rows().join(' '),/0건|0회/);
  assert.match(p.rows()[2],/파일에 기록 없음/);
  const earlier=p.rows();

  await p.openFile(file({mode:'budget',operator:{reason:'PRIVATE_MARKER'},manualUrgentReservations:[{claimId:'PRIVATE_CLAIM'}]}));
  assert.equal(p.feedback.textContent,'안전한 검토권 상태 JSON 형식이 아닙니다.');
  assert.deepEqual(p.rows(),earlier);

  const ahead={...no,readAt:'2027-01-02T07:00:01.000Z',day:'2027-01-02',slotAt:'2027-01-02T07:00:00.000Z'};
  await p.openFile(file(ahead));
  assert.match(p.feedback.textContent,/시각이 이 기기보다 앞서/);
  assert.deepEqual(p.rows(),earlier);
  await p.openFile({size:10,async text(){return 'PRIVATE_JSON';}});
  assert.doesNotMatch(p.feedback.textContent,/PRIVATE/);
  assert.deepEqual(p.rows(),earlier);
});

test('a delayed file cannot bring a dismissed memory-only receipt back',async()=>{
  const p=fixture();
  await p.openFile(file(example));
  let finish;
  const waiting=p.openFile({size:512,text:()=>new Promise(resolve=>{finish=resolve;})});
  p.reset.events.click();
  finish(JSON.stringify(example));
  await waiting;
  assert.equal(p.input.focused,true);
  assert.equal(p.list.hidden,true);
  assert.equal(p.reset.hidden,true);
  assert.deepEqual(p.rows(),[]);
  assert.match(p.feedback.textContent,/기록을 닫았습니다/);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('actual mobile ops rejects permissive stale or pre-reservation meter without replacing verified evidence',{skip:!driver,timeout:40000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const {readFile}=await import('node:fs/promises'),{makeKrxObservationBudgetReceipt:make}=await import('../lib/krx-budget-receipt.js');
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const at=new Date('2026-12-24T02:05:00.000Z');await p.clock.setFixedTime(at);
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();const file=u.pathname==='/'?'/index.html':u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(file))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[file.split('.').at(-1)];const body=await readFile(new URL('../public'+file,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:''});});
 const meter=checkedAt=>({checkedAt,sessionPct:10,weeklyPct:10,fableWeeklyPct:10,observedBps:0}),claim={claimedAt:'2026-12-24T02:01:00.000Z',role:'full',automatic:true,slot:Math.floor(Date.parse('2026-12-24T02:01:00.000Z')/1800000),reserveBps:80,protectedUsedBps:80};
 const good=make(at,{claims:[claim],usage:meter('2026-12-24T02:04:00.000Z')});
 const stale=make(at,{claims:[],usage:meter('2026-12-24T01:00:00.000Z')}),before=make(at,{claims:[claim],usage:meter('2026-12-24T01:55:00.000Z')});
 await p.goto('https://desk.test/?view=ops');await p.locator('#ops-budget-receipt summary').click();
 const input=p.locator('#ops-budget-evidence-file'),panel=p.locator('section[aria-labelledby="ops-budget-evidence-title"]');
 const upload=raw=>input.setInputFiles({name:'synthetic-budget.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await upload(good);await panel.getByText(/기록 당시 사용량 보호 기준: 여유 있음/).waitFor();assert.match(await panel.innerText(),/개별 예약 시각은 파일에 없어/);
 for(const raw of [stale,before]){await upload({...raw,guardState:'normal'});await panel.getByText('안전한 검토권 상태 JSON 형식이 아닙니다.').waitFor();assert.match(await panel.innerText(),/11:04:00/);}
 await upload(before);await panel.getByText(/기록 당시 사용량 보호 기준: 규칙 관찰만/).waitFor();assert.doesNotMatch(await panel.innerText(),/여유 있음/);assert.deepEqual(errors,[]);
});
