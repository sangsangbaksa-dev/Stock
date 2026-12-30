import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {bindPlanRoster,commands,demoPlan,dilutionRelease,engineGates,planKey,readEnginePlan,remainingChecks,startEngine,symbolBoard} from '../public/upgrade.js';
import {demoInput,readSiteFile,storageKey} from '../public/site-data.js';
import {auditKey,auditStrike,flowColumns,isAudit,replaySummary} from '../public/engine-tools.js';
import {demoAudit} from '../public/agent-workbench-core.js';
import {krxDilutionStatus} from '../public/krx-dilution-guard.js';

const now=Date.parse('2026-12-10T02:10:00Z');
const plan=(extra={})=>({version:1,kind:'krx-agent-review-plan',market:'KRX',mode:'paper-only',noLiveOrders:true,
  route:'ordinary',reason:null,checkedAt:'2026-12-10T02:00:00Z',preparedAt:'2026-12-10T02:05:00Z',
  checkedHoldings:3,expectedHoldings:3,maxDebates:1,threeStrike:{state:'normal',streak:0,scored:4,limit:3},
  candidates:[{symbol:'005930',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}],
  stages:[{name:'debate-triage',label:'일반 토론 선별',model:'Opus',effort:'high'}],...extra});
// 고점 100에서 days일 동안 평가액이 움직인 기록(30분 간격 대신 하루 한 점)
const history=values=>values.map((v,i)=>({t:['2026-12-04','2026-12-07','2026-12-08','2026-12-09'].slice(-values.length)[i]+'T06:30:00.000Z',v}));
const historical=values=>values.map((v,i)=>({t:new Date(Date.parse('2026-12-01T06:30:00Z')+i*86400000).toISOString(),v}));

const currentGate=args=>engineGates({now,...args});

test('only a kr:agent-review plan is accepted, and its timestamps decide freshness',()=>{
  assert.throws(()=>readEnginePlan({kind:'krx-agent-review-plan',market:'KRX',mode:'live',noLiveOrders:true,route:'ordinary'}));
  assert.throws(()=>readEnginePlan({...plan(),route:'trade'}));
  assert.throws(()=>readEnginePlan(plan({preparedAt:'2026-12-10T05:00:00Z'}),{now}),/미래/);
  const p=readEnginePlan(plan(),{now});
  assert.equal(p.stale,false);
  assert.equal(readEnginePlan(plan(),{now:now+30*60000}).stale,true);
  assert.equal(readEnginePlan(plan({checkedAt:undefined}),{now}).stale,null);
  // 형식이 틀린 후보와 알 수 없는 급변 값은 버리거나 미확인으로 둔다
  const q=readEnginePlan(plan({candidates:[{symbol:'abc',scope:'paper-increase-review'},{symbol:'000660',scope:'reduce-only',postEvent:{date:'x'}}]}),{now});
  assert.deepEqual(q.candidates.map(c=>[c.symbol,c.postEvent.status]),[['000660','unknown']]);
});

test('drawdown, three-strike and post-event gates never count missing evidence as a pass',()=>{
  const flat=history([100,101,102,103]);
  const open=currentGate({history:flat,plan:readEnginePlan(plan(),{now})});
  assert.deepEqual(open.list.map(g=>g.state),['ok','ok','ok','unknown'],'a plan without disclosure coverage is not a dilution pass');
  assert.equal(open.verdict.state,'open');
  assert.match(open.verdict.detail,/승인은 아니에요/);

  const none=currentGate({history:flat,plan:null});
  assert.deepEqual(none.list.map(g=>g.state),['ok','unknown','unknown','unknown']);
  assert.equal(none.verdict.state,'unknown');
  assert.equal(currentGate({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'not-provided'}}),{now})}).verdict.state,'unknown');
  assert.equal(currentGate({history:[],plan:readEnginePlan(plan(),{now})}).list[0].headline,'평가 기록 부족');
  assert.equal(currentGate({history:null,plan:readEnginePlan(plan(),{now})}).list[0].headline,'결과 파일 없음');
  assert.equal(currentGate({history:[],plan:readEnginePlan(plan(),{now})}).list[0].state,'unknown');
  // 12/4까지 평가한 기록을 12/10에 보면 그 사이 평가가 없다고 알린다
  assert.match(currentGate({history:historical([100,101,102,103]),plan:null,now}).list[0].detail,/12월 4일 평가 기준이에요\. 그 뒤 거래일 평가/);
  assert.doesNotMatch(currentGate({history:historical([100,101,102,103]),plan:null,now:Date.parse('2026-12-07T02:00:00Z')}).list[0].detail,/평가가 없어/);

  // −11% 낙폭만으로는 멈추지 않지만(검산상 손해, docs/krx-season-edge.md 3절) 연속 하락이라 쉬어 가기, 3연속 손실이면 안전 모드
  assert.equal(currentGate({history:history([100,95,92,89]),plan:null}).verdict.state,'pause');
  const safety=currentGate({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'safety',streak:3,scored:7,limit:3}}),{now})});
  assert.equal(safety.list[1].state,'stop');assert.equal(safety.verdict.headline,'축소·유지만');
  assert.equal(currentGate({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'unreadable'}}),{now})}).verdict.state,'stop');
  assert.equal(currentGate({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'watch',streak:2,scored:5,limit:3}}),{now})}).verdict.state,'pause');

  // 급변 차단은 종목 단위: 후보를 막지만 계좌 판정은 바꾸지 않는다
  const ev=currentGate({history:flat,plan:readEnginePlan(plan({candidates:[
    {symbol:'005930',scope:'reduce-only',postEvent:{date:'20261208',moveBps:-650,volumeRatio:2.4}},
    {symbol:'000660',scope:'reduce-only',postEvent:'unknown'}]}),{now})});
  assert.equal(ev.list[2].state,'pause');
  assert.deepEqual(ev.list[2].blocks.map(b=>b.who+' '+b.what),['005930 12월 8일 −6.5%, 거래량 2.4배','000660 일봉 미확인']);
  // 12/8 급변 → 9·10·11·14·15일 봉이 쌓인 다음 거래일 12/16 점검부터
  assert.match(ev.list[2].blocks[0].release,/12월 16일 점검부터/);
  assert.equal(ev.verdict.state,'open');
});

test('dilution gate names blocked candidates and treats empty disclosure days as unseen, not clean',()=>{
  const flat=history([100,101,102,103]);
  const full={status:'full',from:'2026-06-13',to:'2026-12-10',missingWeekdays:0,sharesSessions:120,lookbackSessions:120,
    backfill:{from:'2026-06-13',to:'2026-12-10',count:41}};
  const candidate={symbol:'005930',scope:'paper-increase-review',postEvent:'clear',dilution:{status:'clear'}};
  const gate=(watch,candidates=[candidate])=>engineGates({now,history:flat,plan:readEnginePlan(plan({dilutionWatch:watch,candidates}),{now})}).list[3];
  const ok=gate(full);
  assert.equal(ok.state,'ok');assert.match(ok.detail,/빈 날 없이/);assert.match(ok.detail,/120\/120거래일/);
  for(const candidatePatch of [{dilution:null},{dilution:{status:'partial'}},{dilution:{status:'unknown'}}])assert.equal(gate(full,[{...candidate,...candidatePatch}]).state,'unknown');
  assert.equal(gate({...full,sharesSessions:3}).state,'unknown');
  assert.equal(gate({...full,missingWeekdays:7}).state,'unknown');
  assert.doesNotMatch(gate({...full,missingWeekdays:7}).detail,/빈 날 없이/);
  for(const patch of [{from:'2026-02-30'},{from:'2026-12-09'},{to:'2026-12-09'},{firstMissing:'2026-06-14'}])assert.equal(gate({...full,...patch}).state,'unknown');
  const gap=currentGate({history:flat,plan:readEnginePlan(plan({dilutionWatch:{...full,status:'partial',missingWeekdays:7,
    firstMissing:'2026-06-15',lastMissing:'2026-07-01'}}),{now})}).list[3];
  assert.equal(gap.state,'unknown');assert.match(gap.detail,/없는 평일이 7일 \(6월 15일~7월 1일\)/);
  assert.ok(gap.commands.some(c=>/--backfill/.test(c)));assert.doesNotMatch(gap.detail,/npm run/,'명령은 문장에 섞지 않는다');
  const none=currentGate({history:flat,plan:readEnginePlan(plan({dilutionWatch:{status:'none',missingWeekdays:129}}),{now})}).list[3];
  assert.equal(none.headline,'공시 기록 없음');
  const hit=currentGate({history:flat,plan:readEnginePlan(plan({dilutionWatch:full,candidates:[
    {symbol:'005930',scope:'reduce-only',postEvent:'clear',dilution:{status:'dilution',source:'filing',date:'2026-11-20'}}]}),{now})});
  assert.equal(hit.list[3].state,'pause');assert.equal(hit.list[3].blocks[0].who+' '+hit.list[3].blocks[0].what,'005930 11월 20일 희석 공시');
  // 공시일 + 180일까지 막히므로 2027-05-20부터
  assert.match(hit.list[3].blocks[0].release,/2027년 5월 20일부터/);
  assert.equal(hit.verdict.state,'open','per-symbol block does not close the whole account');
  const board=symbolBoard([],readEnginePlan(plan({candidates:[{symbol:'005930',scope:'reduce-only',postEvent:'clear',
    dilution:{status:'dilution',source:'shares',date:'2026-11-20'}}]}),{now}));
  assert.equal(board[0].dilution.source,'shares');
});

test('board puts plan candidates first and explains the next step for each',()=>{
  const p=readEnginePlan(plan({candidates:[
    {symbol:'000660',scope:'reduce-only',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}},
    {symbol:'005930',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'missing-pinned-pair',dilution:{status:'clear'}},
    {symbol:'035420',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}],
    holdingAlerts:{unverified:[{symbol:'105560',reason:'시세 누락'}]}}),{now});
  const rows=[{symbol:'105560',name:'KB금융',route:'skip',notes:'유지'},{symbol:'005380',name:'현대차',route:'urgent',notes:'급락'},
    {symbol:'000660',name:'SK하이닉스',route:'debate',notes:'거래량 증가',conditions:'20일선 이탈'}];
  const board=symbolBoard(rows,p);
  assert.deepEqual(board.map(r=>r.symbol),['005930','035420','000660','005380','105560']);
  assert.equal(board[0].result.text,'유지');assert.equal(board[0].next.text,'공시 근거가 없어 이번엔 못 바꿔요');
  assert.equal(board[1].result.text,'보유 전수 확인 보류');assert.match(board[1].next.text,/전체 보유 재점검/);
  assert.equal(board[2].result.text,'보유 전수 확인 보류');assert.match(board[2].next.text,/전체 보유 재점검/);
  assert.equal(board[2].name,'SK하이닉스');
  assert.match(board[3].next.text,/전체 보유 재점검/);
  assert.match(board[4].next.text,/보유 확인 안 됨/);
  const checks=remainingChecks(p);
  assert.equal(checks.length,1);assert.equal(checks[0].cmd,commands.review);
  assert.deepEqual(remainingChecks(readEnginePlan(plan({route:'hold',candidates:[]}),{now})),[]);
});

test('example plan matches the example result file symbols',()=>{
  const p=demoPlan(now),view=readSiteFile(demoInput(now),{now});
  const held=new Set(view.holdings.map(h=>h.symbol));
  assert.ok(p.candidates.every(c=>held.has(c.symbol)));
  assert.ok(p.stages.length>3);
});

test('review flow marks only the roles this round uses, and urgent skips debate and jury',()=>{
  const nodes=cols=>Object.fromEntries(cols.flatMap(c=>c.nodes).map(n=>[n.id,n.planned]));
  assert.ok(Object.values(nodes(flowColumns(null))).every(v=>v===null));
  const ordinary=nodes(flowColumns(demoPlan(now)));
  assert.equal(ordinary['debate-triage'],true);assert.equal(ordinary['risk-juror'],true);assert.equal(ordinary['krx-urgent-risk'],false);
  const urgent=nodes(flowColumns(readEnginePlan(plan({route:'urgent',stages:[{name:'krx-urgent-risk',label:'긴급 독립 위험'},{name:'final-judge',label:'모의 최종 판단'},{name:'kr:validate',label:'원장 기록 검산'}]}),{now})));
  assert.equal(urgent['krx-urgent-risk'],true);assert.equal(urgent['debate-triage'],false);assert.equal(urgent['evidence-juror'],false);
  const hold=nodes(flowColumns(readEnginePlan(plan({route:'hold',stages:[],candidates:[]}),{now})));
  assert.ok(Object.values(hold).every(v=>v===false));
  // 관측 기록은 정해진 형식만 받고, 대화 내용 없이 역할 상태만 남긴다
  assert.equal(replaySummary({kind:'market-desk-office-replay',events:[]}),null);
});

test('a separate audit cannot be hidden by a conflicting plan',()=>{
  const audit=demoAudit();
  assert.ok(isAudit(audit));assert.equal(isAudit({rows:[],rounds:[]}),false);
  assert.equal(auditStrike(audit).state,'safety');
  const flat=history([100,101,102,103]);
  const g=currentGate({history:flat,plan:readEnginePlan(plan({threeStrike:{state:'not-provided'}}),{now}),audit});
  assert.equal(g.list[1].state,'stop');assert.equal(g.verdict.state,'stop');
  // A permissive older plan must not hide a stricter imported audit.
  const clash=currentGate({history:flat,plan:readEnginePlan(plan(),{now}),audit});assert.equal(clash.list[1].state,'stop');assert.equal(clash.verdict.accountOpen,false);assert.match(clash.list[1].detail,/불일치/);
  const safe=readEnginePlan(plan({threeStrike:{state:'safety',streak:3,scored:7,limit:3}}),{now});
  const reverse=currentGate({history:flat,plan:safe,audit:{rounds:[]}});assert.equal(reverse.list[1].state,'stop');
  const neutral=currentGate({history:flat,plan:readEnginePlan(plan(),{now}),audit:{rounds:[]}});assert.equal(neutral.list[1].state,'unknown');assert.equal(neutral.verdict.accountOpen,false);
  const malformed=readEnginePlan(plan({threeStrike:{state:'normal',streak:3,scored:3,limit:3}}),{now});assert.equal(currentGate({history:flat,plan:malformed}).list[1].state,'stop');
  assert.equal(currentGate({history:flat,plan:null,audit}).list[1].state,'stop');
});

test('verdict lists every tripped guard with when it lifts, and never promises an uncomputable date',()=>{
  const p=readEnginePlan(plan({threeStrike:{state:'watch',streak:2,scored:5,limit:3},candidates:[
    {symbol:'035420',scope:'reduce-only',postEvent:{date:'20261209',moveBps:-640,volumeRatio:2.1}},
    {symbol:'005380',scope:'reduce-only',postEvent:'clear',dilution:{status:'dilution',source:'shares',date:'2026-12-01'}}]}),{now});
  const names=new Map([['035420','NAVER'],['005380','현대차']]);
  const {verdict,list}=currentGate({history:history([100,99,98,97]),plan:p,names});
  assert.deepEqual(verdict.blocks.map(b=>[b.scope,b.who]),[['account','계좌 전체'],['account','계좌 전체'],['symbol','NAVER'],['symbol','현대차']]);
  assert.equal(verdict.headline,'확대 보류');
  // 3거래일 연속 하락은 마지막 평가액 이상이면 끊긴다
  assert.match(verdict.blocks[0].release,/97원 이상이면/);
  assert.match(verdict.blocks[1].release,/0bp 이상/);
  assert.match(verdict.blocks[2].release,/12월 17일 점검부터/);
  assert.doesNotMatch(verdict.blocks[3].release,/월 \d+일/,'신주 상장은 저장된 거래일 수로 세므로 날짜를 만들지 않는다');
  assert.equal(list[0].figure,'−3.0%');
  // 연속 손실 경고만 있으면 아직 닫힌 게 아니다: 계획도 확대 검토를 그대로 준다
  const watch=currentGate({history:history([100,101,102,103]),plan:p}).verdict;
  assert.equal(watch.state,'pause');assert.match(watch.detail,/닫힌 건 아니에요/);
});

test('the cooldown release level is exactly where the circuit turns normal again',()=>{
  const read=values=>currentGate({history:history(values),plan:null}).list[0];
  const level=text=>Number(/([\d,]+)원/.exec(text)[1].replaceAll(',',''));
  // 하루 −4%: 다음 날 다시 3% 빠지지만 않으면 풀린다
  const drop=read([1000000,1010000,969600]),above=level(drop.release);
  assert.match(drop.release,/보다 높으면/);assert.equal(above,940512);
  assert.equal(read([1000000,1010000,969600,above+1]).state,'ok');
  assert.equal(read([1000000,1010000,969600,above-1]).state,'pause');
  // 이틀째 하락이면서 하루 −4%: 하루라도 더 내리면 3거래일 연속이라 마지막 평가액이 기준이다
  const both=read([1000000,990000,950400]),atLeast=level(both.release);
  assert.match(both.release,/이상이면/);assert.equal(atLeast,950400);
  assert.equal(read([1000000,990000,950400,atLeast]).state,'ok');
  assert.equal(read([1000000,990000,950400,atLeast-1]).state,'pause');
  assert.equal(read([100,101]).release,null);
});

test('a dilutive filing lifts on the first day the guard itself stops counting it',()=>{
  const filings=[{publishedDate:'2026-12-01',title:'주요사항보고서(유상증자결정)'}];
  const on=day=>krxDilutionStatus({filings,day}).status;
  const release=dilutionRelease({status:'dilution',source:'filing',date:'2026-12-01'});
  assert.equal(release,'2027-05-31');
  assert.equal(on('2027-05-30'),'dilution');assert.notEqual(on(release),'dilution');
  assert.equal(dilutionRelease({status:'dilution',source:'shares',date:'2026-12-01'}),null);
  assert.equal(dilutionRelease({status:'clear'}),null);
});

test('an old or closed plan never reads as open for increases',()=>{
  const flat=history([100,101,102,103]);
  const stale=currentGate({history:flat,plan:readEnginePlan(plan(),{now:now+40*60000})}).verdict;
  assert.equal(stale.state,'unknown');assert.equal(stale.headline,'새 점검 필요');
  assert.equal(currentGate({history:flat,plan:readEnginePlan(plan({checkedAt:undefined}),{now})}).verdict.state,'unknown');
  const hold=currentGate({history:flat,plan:readEnginePlan(plan({route:'hold',candidates:[],stages:[]}),{now})});
  assert.equal(hold.verdict.state,'unknown');assert.equal(hold.list[2].pill,'대상 없음');
  // 검토를 열지 않은 계획에는 연속 손실 칸이 없다. '파일 없음'이라고 하면 안 된다
  const rules=currentGate({history:flat,plan:readEnginePlan(plan({route:'rules',threeStrike:undefined,candidates:[],stages:[]}),{now})});
  assert.equal(rules.list[1].headline,'계획에 연속 손실 없음');
});

test('a loss-streak warning never hides an unverified account guard or an old plan',()=>{
  const watch={state:'watch',streak:2,scored:5,limit:3},flat=history([100,101,102,103]);
  const fresh=readEnginePlan(plan({threeStrike:watch}),{now});
  // 결과 파일이 없으면 낙폭 차단기를 못 봤다. '지금 닫힌 건 아니에요'라고 하면 안 된다
  const unseen=currentGate({history:null,plan:fresh}).verdict;
  assert.equal(unseen.state,'unknown');assert.match(unseen.detail,/낙폭 차단기/);
  assert.ok(unseen.blocks.some(b=>b.warn),'경고는 목록에 그대로 남는다');
  const old=currentGate({history:flat,plan:readEnginePlan(plan({threeStrike:watch}),{now:now+40*60000})}).verdict;
  assert.equal(old.headline,'새 점검 필요');
  assert.equal(currentGate({history:flat,plan:fresh}).verdict.headline,'확대 주의');
  // 확인 못 한 계좌 장치가 있으면 종목 표도 확대를 초록으로 권하지 않는다
  for(const q of [fresh,readEnginePlan(plan(),{now})]){
    const row=symbolBoard([],q,{verdict:currentGate({history:null,plan:q}).verdict})[0];
    assert.equal(row.result.text,'확대 보류');assert.equal(row.next.text,'확인 안 된 계좌 장치를 확인한 뒤 검토');
  }
  assert.equal(symbolBoard([],fresh,{verdict:currentGate({history:flat,plan:fresh}).verdict})[0].result.text,'확대 검토 가능');
});

test('one conclusion per symbol: proof, account blocks and plan age all override the plan scope',()=>{
  const p=readEnginePlan(plan({candidates:[
    {symbol:'005930',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}},
    {symbol:'000660',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'missing-pinned-pair',dilution:{status:'clear'}},
    {symbol:'035420',scope:'reduce-only',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}]}),{now});
  const read=(q,opts)=>Object.fromEntries(symbolBoard([],q,opts).map(r=>[r.symbol,r.result.text]));
  const verdictOf=(values,audit=null)=>currentGate({history:history(values),plan:p,audit}).verdict;
  assert.deepEqual(read(p,{verdict:verdictOf([100,101,102,103])}),{'005930':'확대 검토 가능','000660':'유지','035420':'축소만 검토'});
  assert.equal(read(p,{verdict:verdictOf([100,99,98,97])})['005930'],'확대 보류');
  const held=symbolBoard([],p,{verdict:verdictOf([100,99,98,97])}).find(r=>r.symbol==='005930');
  assert.equal(held.next.tone,'warn','막힌 동안 초록 할 일로 토론을 권하지 않는다');
  assert.equal(read(readEnginePlan(plan(),{now:now+40*60000}))['005930'],'새 점검 뒤 판단');
  // 보유 확인이 안 된 종목은 결과 파일이 없어도 표에서 빠지지 않는다
  const q=readEnginePlan(plan({candidates:[],holdingAlerts:{unverified:[{symbol:'105560',reason:'시세 누락'}]}}),{now});
  assert.deepEqual(symbolBoard([],q).map(r=>[r.symbol,r.result.text]),[['105560','확인 필요']]);
});

test('listed terminal commands are complete and keep npm banners out of saved JSON',()=>{
  const urgent=readEnginePlan(plan({route:'urgent',requiresExplicitUrgentStart:true}),{now});
  const cmds=[...remainingChecks(readEnginePlan(plan(),{now})),...remainingChecks(urgent)].map(c=>c.cmd);
  // desktop-check.mjs와 krx-check.mjs가 요구하는 인자 자리까지 있어야 복사해서 쓸 수 있다
  assert.ok(cmds.includes('npm run kr:claim-fable -- full 점검.json'));
  assert.ok(cmds.includes('npm run kr:start -- 검토권ID 점검.json'));
  assert.ok(cmds.includes('npm run kr:approve-scale -- 점검.json 승인정보.json'));
  assert.ok(cmds.includes('npm run kr:usage -- 세션 주간 Fable주간'));
  for(const c of Object.values(commands).filter(c=>c.includes('>')))assert.match(c,/^npm run --silent /);
});

// 브라우저 없이 화면을 그려 보는 최소 DOM. upgrade.html의 id를 그대로 쓴다.
async function fakePage(files={}){
  class Node{
    constructor(tag){this.tagName=tag;this.childNodes=[];this.dataset={};this.attrs={};this.handlers={};this.style={};this.hidden=false;this.own='';this.className='';}
    append(...xs){for(const x of xs)this.childNodes.push(typeof x==='object'?x:Object.assign(new Node('#text'),{own:String(x)}));}
    replaceChildren(...xs){this.own='';this.childNodes=[];this.append(...xs);}
    get textContent(){return this.own+this.childNodes.map(n=>n.textContent).join('');}
    set textContent(v){this.childNodes=[];this.own=String(v);}
    setAttribute(k,v){this.attrs[k]=v;}
    getAttribute(k){return this.attrs[k]??null;}
    addEventListener(k,f){(this.handlers[k]??=[]).push(f);}
    async fire(k){for(const f of this.handlers[k]||[])await f({preventDefault(){}});}
    getContext(){return null;}
    all(test,out=[]){for(const n of this.childNodes){if(test(n))out.push(n);n.all(test,out);}return out;}
  }
  const html=await readFile(new URL('../public/upgrade.html',import.meta.url),'utf8');
  const nodes=new Map([...html.matchAll(/ id="([\w-]+)"/g)].filter(m=>m[1]!=='spec-form').map(m=>[m[1],new Node('div')]));
  const timers=[];
  const saved=new Map(Object.entries(files).map(([k,v])=>[k,JSON.stringify(v)]));
  const storage={getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)};
  const doc={getElementById:id=>nodes.get(id)??null,querySelectorAll:()=>[],createElement:t=>new Node(t),addEventListener(){},body:new Node('body')};
  const before=globalThis.document;globalThis.document=doc;
  try{startEngine(doc,{sessionStorage:storage,addEventListener(){},setTimeout(f,ms){timers.push(ms);return timers.length;},clearTimeout(){}});}finally{if(before===undefined)delete globalThis.document;else globalThis.document=before;}
  const text=id=>nodes.get(id).textContent;
  return {nodes,text,timers};
}

test('example numbers appear only when no file of mine is loaded',async()=>{
  const demo=await fakePage();
  assert.equal(demo.text('up-plan-chip'),'예시 계획');assert.equal(demo.text('up-perf-tag'),'예시');
  assert.match(demo.text('up-gates'),/NAVER · \d+월 \d+일 −6\.4%, 거래량 2\.1배/);
  assert.match(demo.text('up-gates'),/현대차 · \d+월 1일 희석 공시/);

  // 결과 파일만: 계획 칸은 '없음'이고 예시 계획의 후보·차단이 보이지 않는다
  const {demo:_,...result}=demoInput();
  const only=await fakePage({[storageKey]:result});
  assert.equal(only.text('up-plan-chip'),'계획 없음');assert.equal(only.text('up-route'),'검토 계획 없음');
  assert.equal(only.nodes.get('up-verdict').dataset.state==='open',false);
  assert.doesNotMatch(only.text('up-gates')+only.text('up-verdict-blocks')+only.text('up-board'),/거래량 2\.1배|희석 공시|확대 검토 가능|축소만 검토/);
  assert.equal(only.nodes.get('up-perf-tag').hidden,true);assert.equal(only.nodes.get('mem-demo').hidden,true);

  // 계획만: 예시 보유 종목·평가액·성적이 섞이지 않는다
  const at=new Date().toISOString();
  const mine=await fakePage({[planKey]:plan({checkedAt:at,preparedAt:at})});
  assert.ok(mine.timers.length===1&&mine.timers[0]>29*60000&&mine.timers[0]<=30*60000+500,'계획이 낡는 순간 다시 그린다');
  assert.equal(mine.text('site-chip'),'결과 파일 없음');assert.equal(mine.text('up-board-count'),'1');
  assert.doesNotMatch(mine.text('up-board'),/NAVER|현대차|KB금융/);
  assert.match(mine.text('up-gates'),/낙폭 차단기미확인결과 파일 없음/);
  for(const id of ['p-ai','p-base','p-delta','p-cost','p-dd'])assert.equal(mine.text(id),'—',id);

  // 결과와 계획의 회차가 다르거나 감사 파일이 계획과 다르면 숨기지 않고 알린다. 같은 시각을 다르게 적은 것은 같은 회차다.
  const same=result.checkedAt.replace('.000Z','Z');
  const pair=async checkedAt=>(await fakePage({[storageKey]:result,[planKey]:plan({checkedAt,preparedAt:checkedAt})})).text('up-warn');
  assert.doesNotMatch(await pair(same),/서로 다른 회차/);
  assert.match(await pair(new Date(Date.parse(same)-3600000).toISOString()),/서로 다른 회차/);
  const clash=await fakePage({[planKey]:plan({checkedAt:at,preparedAt:at}),[auditKey]:demoAudit()});
  assert.match(clash.text('up-warn'),/감사 파일은 3건 연속 손실인데 계획은 0건/);assert.equal(clash.nodes.get('up-verdict').dataset.state,'stop');

  // 감사만: 예시 계획의 '2/3'이 아니라 내 감사 파일의 연속 손실이 보인다
  const audited=await fakePage({[auditKey]:demoAudit()});
  assert.equal(audited.text('up-plan-chip'),'계획 없음');assert.match(audited.text('up-gates'),/안전 모드차단/);
});

test('page text has Korean dates, a real minus sign and commands only in copy rows',async()=>{
  const page=await fakePage();
  for(const id of ['up-verdict','up-verdict-blocks','up-verdict-detail','up-gates','up-board','p-dd','mem-out']){
    const flat=page.text(id).replace(/npm run [^복]*복사/g,'');
    assert.doesNotMatch(flat,/npm run|\d{8}|\d{4}-\d{2}-\d{2}|(?:^|\s)-\d/,id+': '+flat);
  }
  const rows=page.nodes.get('up-gates').all(n=>n.className==='up-cmd');
  assert.equal(rows.length,1);
  // 클립보드가 없으면 명령을 선택해 두고 알린다
  const {commandRow}=await import('../public/engine-tools.js');
  const doc=globalThis.document;globalThis.document={createElement:rows[0].constructor?t=>new rows[0].constructor(t):null};
  try{
    let selected=null;const row=commandRow('npm run x',{clipboard:undefined,win:{getSelection:()=>({selectAllChildren:n=>{selected=n.textContent;}})}});
    await row.childNodes[1].fire('click');
    assert.equal(selected,'npm run x');assert.match(row.childNodes[2].textContent,/직접 복사/);
    let sent=null;const good=commandRow('npm run y',{clipboard:{writeText:async t=>{sent=t;}}});
    await good.childNodes[1].fire('click');
    assert.equal(sent,'npm run y');assert.equal(good.childNodes[2].textContent,'복사했어요.');
  }finally{if(doc===undefined)delete globalThis.document;else globalThis.document=doc;}
});

test('role buttons say whether the round uses them, and pressing toggles the description',async()=>{
  const page=await fakePage();
  const buttons=page.nodes.get('up-flow').all(n=>n.tagName==='button');
  assert.equal(buttons.length,14);
  const by=id=>buttons.find(b=>b.dataset.id===id);
  assert.match(by('risk-juror').textContent,/이번에 거침/);assert.match(by('krx-urgent-risk').textContent,/안 거침/);
  const intro=page.text('up-flow-detail');
  await by('risk-juror').fire('click');
  assert.equal(by('risk-juror').getAttribute('aria-pressed'),'true');assert.notEqual(page.text('up-flow-detail'),intro);
  await by('final-judge').fire('click');
  assert.equal(by('risk-juror').getAttribute('aria-pressed'),'false');
  await by('final-judge').fire('click');
  assert.equal(page.text('up-flow-detail'),intro);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('engine page shows route, gates, board and cost-adjusted record on desktop and phone',{skip:!driver,timeout:40_000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});
  t.after(()=>browser.close());
  for(const width of [390,1440]){
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.route('https://desk.test/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(path))return route.abort();
      const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[path.split('.').at(-1)];
      await route.fulfill({body:await readFile(new URL('../public'+path,import.meta.url)),contentType:type});
    });
    await page.goto('https://desk.test/upgrade.html');
    await page.waitForSelector('#up-gates > li');
    assert.equal(await page.locator('#up-gates > li').count(),5);
    assert.match(await page.locator('#up-route').textContent(),/일반 심층 검토/);
    assert.equal(await page.locator('#up-plan-chip').textContent(),'예시 계획');
    assert.equal(await page.locator('#up-board tr').count(),5);
    assert.equal(await page.locator('#up-board tr[data-candidate]').count(),3);
    assert.match(await page.locator('#p-delta').textContent(),/원/);
    assert.ok(await page.locator('#up-flow [data-planned=on]').count()>3);
    assert.equal(await page.locator('#up-flow .up-flow-node').count(),14);
    assert.equal(await page.locator('#up-flow .up-flow-node[data-id="krx-midterm-analyst"]').count(),1);
    // 예시 버튼은 '가상'이라고 밝히고, 결과 파일이 없으면 점검을 지어내지 않는다
    assert.match(await page.locator('#pf-out').textContent(),/결과 파일/);
    await page.locator('[data-pf-demo=fail]').click();
    assert.match(await page.locator('#pf-out .up-pf-overall').textContent(),/보류/);
    assert.match(await page.locator('#pf-out').textContent(),/가상 결과/);
    await page.locator('#mem-demo').click();
    assert.match(await page.locator('#mem-out').textContent(),/안전 모드/);
    assert.equal(await page.locator('#mem-chip').textContent(),'예시 기록');
    await page.locator('#spec-demo').evaluate(b=>b.closest('details').open=true);
    await page.locator('#spec-demo').click();
    assert.equal(await page.locator('#spec-download').isDisabled(),false);
    await page.setInputFiles('#site-file',{name:'audit.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(demoAudit()))});
    await page.waitForFunction(()=>document.getElementById('mem-chip').dataset.source==='file');
    const conflicting=demoAudit(),round=structuredClone(conflicting.rounds[0]);
    round.rows[0].nextSessionOpen.netBps=-round.rows[0].nextSessionOpen.netBps;
    conflicting.rounds.push(round);
    await page.setInputFiles('#site-file',{name:'audit-conflict.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(conflicting))});
    await page.waitForFunction(()=>document.querySelector('#mem-out .up-mem-strike')?.textContent.includes('감사 근거 확인 필요'));
    assert.equal(await page.locator('#mem-out .up-mem-strike').getAttribute('data-state'),'stop');
    assert.equal(await page.locator('#mem-out .up-mem-table').count(),0);
    await page.setInputFiles('#site-file',{name:'audit.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(demoAudit()))});
    await page.waitForFunction(()=>document.querySelector('#mem-out .up-mem-strike')?.textContent.includes('안전 모드'));

    // 실제 계획 파일을 올리면 예시 계획 대신 그 파일로 바뀐다
    await page.setInputFiles('#site-file',{name:'plan.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(plan({checkedAt:new Date().toISOString(),preparedAt:new Date().toISOString(),route:'hold',reason:'적격 종목이 없어 유지합니다.',candidates:[],stages:[]})))});
    await page.waitForFunction(()=>document.getElementById('up-plan-chip').dataset.source==='file');
    assert.match(await page.locator('#up-route').textContent(),/유지/);
    assert.equal(await page.locator('#up-reason').textContent(),'적격 종목이 없어 유지합니다.');
    assert.equal(await page.locator('#up-flow [data-planned=on]').count(),0);
    await page.locator('#up-plan-forget').click();
    // 감사 파일이 남아 있으니 예시 계획으로 돌아가지 않는다. 감사까지 지워야 예시 화면이다.
    assert.equal(await page.locator('#up-plan-chip').textContent(),'계획 없음');
    await page.locator('#mem-forget').click();
    assert.equal(await page.locator('#up-plan-chip').textContent(),'예시 계획');

    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no sideways scroll');
    assert.equal(await page.evaluate(()=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i.naturalWidth/i.naturalHeight);i.onerror=()=>ok(0);i.src='/assets/engine-sprite.webp';})),1.5);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});

test('missing exchange-day evidence is not an open account circuit gate',()=>{
  const result=currentGate({history:[{t:'2026-12-21T06:30:00.000Z',v:100},{t:'2026-12-24T06:30:00.000Z',v:96}],plan:null});
  const circuit=result.list[0];
  assert.equal(circuit.state,'unknown');
  assert.equal(circuit.headline,'기록 부족');
  assert.equal(circuit.release,null);
  assert.equal(result.verdict.state,'unknown');
});

test('engine plan rejects future or reversed check times and impossible calendar dates',()=>{
  assert.throws(()=>readEnginePlan(plan({checkedAt:'2027-01-04T03:00:00.000Z'}),{now}),/미래/);
  assert.throws(()=>readEnginePlan(plan({checkedAt:'2026-12-10T02:07:00Z'}),{now}),/먼저/);
  assert.throws(()=>readEnginePlan(plan({checkedAt:'2026-02-30T02:00:00Z'}),{now}),/형식/);
  const at=readEnginePlan(plan({checkedAt:new Date(now).toISOString(),preparedAt:new Date(now).toISOString()}),{now});
  assert.equal(at.stale,false);
  const old=readEnginePlan(plan({checkedAt:new Date(now-30*60000).toISOString()}),{now});
  assert.equal(old.stale,true);
  assert.equal(readEnginePlan(plan({checkedAt:undefined}),{now}).stale,null);
  const invalid=readEnginePlan(plan({candidates:[{symbol:'005930',scope:'reduce-only',postEvent:{date:'20260230',moveBps:450,volumeRatio:2}}]}),{now});
  assert.equal(invalid.candidates[0].postEvent.status,'unknown');
});

test('stale or incomplete account valuation does not pass a fresh review plan',()=>{
  const p=readEnginePlan(plan(),{now}),old=historical([100,101,102,103]);
  const stale=currentGate({history:old,plan:p,initialCapital:100});
  assert.equal(stale.list[0].state,'unknown');assert.equal(stale.list[0].headline,'최근 평가 미확인');
  assert.equal(stale.verdict.state,'unknown');assert.match(stale.list[0].detail,/평가.*없어/);
  const current=currentGate({history:history([100,101,102,103]),plan:p,initialCapital:100});
  assert.equal(current.list[0].state,'ok');assert.equal(current.verdict.state,'open');
  const incomplete=history([100,101,102,103]);incomplete.at(-1).t='2026-12-09T06:00:00Z';
  assert.equal(currentGate({history:incomplete,plan:p}).list[0].state,'unknown');
  // A known old halt/cooldown is not converted to an open verdict by age.
  assert.equal(currentGate({history:historical([100,99,98,97]),plan:p}).list[0].state,'pause');
  const capital=currentGate({history:history([8500000,8500000]),plan:p,initialCapital:10000000});
  assert.equal(capital.list[0].figure,'−15.0%');assert.equal(capital.list[0].figureNote,'고점 대비');
});

test('a recorded session end cannot finish another active run or sibling reviewer actor',()=>{
 const time=i=>new Date(Date.parse('2026-12-10T02:00:00.000Z')+i*1000).toISOString();
 const event=(i,run,role,kind,actor)=>({at:time(i),run,role,kind,...(actor?{actor}:{})});
 const input={version:1,kind:'market-desk-office-replay',recordedAt:time(5),events:[
  event(0,'run-a','session','start'),event(1,'run-b','session','start'),
  event(2,'run-b','risk-juror','work','actor-1'),event(3,'run-a','session','end'),
  event(4,'run-b','risk-juror','end','actor-2')
 ]};
 const r=replaySummary(input);assert.ok(r);assert.equal(r.count,5);assert.equal(r.status.get('risk-juror').status,'working');
 const node=flowColumns(null,r.status).flatMap(c=>c.nodes).find(n=>n.id==='risk-juror');
 assert.equal(node.live,'working');
});

test('actual mobile conflicting audit closes the expansion verdict and candidate; a consistent fresh plan remains open',{skip:!process.env.MARKET_DESK_PLAYWRIGHT_MODULE,timeout:45000},async t=>{
 const {chromium}=await import(process.env.MARKET_DESK_PLAYWRIGHT_MODULE),b=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>b.close());
 const p=await b.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const symbol='005930',checkedAt='2026-12-10T02:00:00Z',result={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,name:'가상 종목',sector:'가상 업종',route:'skip',currentBps:800,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[symbol],initialKrw:1000000,initialWeights:{[symbol]:800},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:['2026-12-08','2026-12-09'].map(d=>({at:d+'T06:00:00.000Z',quotes:{[symbol]:{open:10000,close:10000,openVolume:100000,halted:false,corporateAction:false}}}))}};
 const audit={rounds:['2026-12-04','2026-12-07','2026-12-08'].map((d,i)=>{const entryDay=['2026-12-07','2026-12-08','2026-12-09'][i],entryPrice=10000,exitPrice=9800-i*100,netBps=(exitPrice/entryPrice-1)*10000-10;return {checkedAt:d+'T00:00:00Z',recordedAt:d+'T00:01:00Z',rows:[{symbol,decision:'change',currentBps:0,comparisonBps:1000,horizonSessions:1,roundTripCostBps:10,nextSessionOpen:{state:'scored',entryDay,exitDay:entryDay,entryAt:entryDay+'T00:00:00Z',exitAt:entryDay+'T06:30:00Z',entryPrice,exitPrice,netBps,portfolioBps:netBps*.1}}]};})};
 const rawPlan=plan({checkedAt,checkedHoldings:1,expectedHoldings:1,threeStrike:{state:'normal',streak:0,scored:3,limit:3},candidates:[{symbol,scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}]});
 await p.clock.setFixedTime(new Date('2026-12-10T02:10:00Z'));
 await p.addInitScript(({result,rawPlan})=>{sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(rawPlan));},{result,rawPlan});
 await p.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();const pathname=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(pathname))return route.fulfill({status:404,body:''});const body=await readFile(new URL('../public'+pathname,import.meta.url)).catch(()=>null);return body?route.fulfill({body,contentType:({html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'})[pathname.split('.').at(-1)]}):route.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.locator('#up-verdict-head').filter({hasText:'검토 가능'}).waitFor();assert.match(await p.locator('#up-board').innerText(),/확대 검토 가능/);
 await p.evaluate(({audit,key})=>{sessionStorage.setItem(key,JSON.stringify(audit));dispatchEvent(new StorageEvent('storage',{key:null}));},{audit,key:auditKey});
 await p.locator('#up-verdict-head').filter({hasText:'축소·유지만'}).waitFor();assert.match(await p.locator('#up-gates').innerText(),/안전 모드/);assert.match(await p.locator('#up-board').innerText(),/확대 보류/);assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.match(await p.locator('#up-warn').innerText(),/감사 파일은 3건 연속 손실/);
 // A file cannot redefine the fixed three-loss threshold; unclear audit counts also block.
 for(const threeStrike of [{state:'normal',streak:3,scored:3,limit:99},{state:'normal',streak:2,scored:3,limit:99},{state:'normal',streak:0,scored:3,limit:3,unresolvedOutcomes:-1}]){
   await p.evaluate(({auditKey,planKey,rawPlan,threeStrike})=>{sessionStorage.removeItem(auditKey);sessionStorage.setItem(planKey,JSON.stringify({...rawPlan,threeStrike}));dispatchEvent(new StorageEvent('storage',{key:null}));},{auditKey,planKey,rawPlan,threeStrike});
   await p.locator('#up-verdict-head').filter({hasText:'축소·유지만'}).waitFor();assert.match(await p.locator('#up-gates').innerText(),/감사 파일 읽기 실패/);assert.doesNotMatch(await p.locator('#up-gates').innerText(),/\/99/);assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale/);
 }
 await p.evaluate(({planKey,rawPlan})=>{sessionStorage.setItem(planKey,JSON.stringify({...rawPlan,threeStrike:{...rawPlan.threeStrike,unresolvedOutcomes:1}}));dispatchEvent(new StorageEvent('storage',{key:null}));},{planKey,rawPlan});
 await p.locator('#up-gates').filter({hasText:'감사 결과 근거 부족'}).waitFor();assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale/);
 // Imported demo evidence is labelled, never combined with this real plan, even at matching time.
 await p.evaluate(({result,rawPlan,planKey,storageKey})=>{sessionStorage.setItem(planKey,JSON.stringify(rawPlan));sessionStorage.setItem(storageKey,JSON.stringify({...result,demo:true}));dispatchEvent(new StorageEvent('storage',{key:null}));},{result,rawPlan,planKey,storageKey});
 await p.locator('#up-warn').filter({hasText:'예시 결과 파일은 실제 계좌'}).waitFor();assert.equal(await p.locator('#up-verdict').getAttribute('data-state'),'unknown');assert.equal(await p.locator('#up-perf-tag').innerText(),'예시');assert.match(await p.locator('#site-note').innerText(),/실제 사용자 계좌 기록이 아닙니다/);assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale|claim-fable/);assert.match(await p.locator('#pf-out').innerText(),/예시 파일 검산/);assert.match(await p.locator('#up-gates').innerText(),/결과 파일 없음/);
 await p.evaluate(({result,storageKey})=>{sessionStorage.setItem(storageKey,JSON.stringify(result));dispatchEvent(new StorageEvent('storage',{key:null}));},{result,storageKey});
 await p.locator('#up-verdict-head').filter({hasText:'검토 가능'}).waitFor();assert.equal(await p.locator('#up-perf-tag').isVisible(),false);
 // A conflicting symbol-level increase scope cannot advertise approval even when the account is otherwise open.
 await p.evaluate(({auditKey,planKey,rawPlan})=>{sessionStorage.removeItem(auditKey);rawPlan.candidates[0].postEvent={date:'20261208',moveBps:-650,volumeRatio:2.4};sessionStorage.setItem(planKey,JSON.stringify(rawPlan));dispatchEvent(new StorageEvent('storage',{key:null}));},{auditKey,planKey,rawPlan});
 await p.locator('#up-verdict-head').filter({hasText:'확대할 후보 없음'}).waitFor();assert.match(await p.locator('#up-gates').innerText(),/1종목 확대 차단/);assert.match(await p.locator('#up-board').innerText(),/확대 보류/);assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능|approve-scale/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale/);
 // Same timestamp, different validated result roster. Don't link to a fallback detail for another symbol.
 await p.evaluate(({planKey,rawPlan})=>{rawPlan.candidates[0].symbol='900002';rawPlan.candidates[0].name='가상 누락 후보';rawPlan.candidates[0].postEvent='clear';sessionStorage.setItem(planKey,JSON.stringify(rawPlan));dispatchEvent(new StorageEvent('storage',{key:null}));},{planKey,rawPlan});
 await p.locator('#up-verdict-head').filter({hasText:'후보 근거 미확인'}).waitFor();const missing=p.locator('#up-board tr').filter({hasText:'가상 누락 후보'});assert.equal(await missing.locator('a').count(),0);assert.match(await missing.innerText(),/결과 파일에 없는 후보/);assert.doesNotMatch(await missing.innerText(),/확대 검토 가능|approve-scale/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale/);assert.match(await p.locator('#up-warn').innerText(),/결과 파일에 없습니다/);assert.deepEqual(errors,[]);
});

test('symbol-level risk overrides a conflicting increase scope while unrelated clear candidates remain eligible',()=>{
 const flat=history([100,101,102,103]),clear={symbol:'005930',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}};
 for(const patch of [{postEvent:{date:'20261208',moveBps:-650,volumeRatio:2.4}},{postEvent:'unknown'},{dilution:{status:'dilution',source:'filing',date:'2026-11-20'}},{dilution:{status:'partial'}},{dilution:null},{paperChangeProof:undefined}]){
   const p=readEnginePlan(plan({candidates:[{...clear,...patch}]}),{now}),g=currentGate({history:flat,plan:p});
   assert.equal(g.verdict.accountOpen,true,'symbol block must not close other clear names');assert.equal(g.verdict.headline,'확대할 후보 없음');
   const row=symbolBoard([],p,{verdict:g.verdict})[0];assert.equal(row.result.text,'확대 보류');assert.doesNotMatch(row.next.text,/approve-scale/);assert.ok(!remainingChecks(p,g.verdict).some(x=>/approve-scale/.test(x.cmd)));
   const mixed=readEnginePlan(plan({candidates:[{...clear,...patch},{...clear,symbol:'000660'}]}),{now}),v=currentGate({history:flat,plan:mixed}).verdict;
   assert.equal(v.headline,'검토 가능');assert.equal(symbolBoard([],mixed,{verdict:v}).find(x=>x.symbol==='000660').result.text,'확대 검토 가능');assert.ok(remainingChecks(mixed,v).some(x=>/approve-scale/.test(x.cmd)));
 }
});

test('same-time plan candidates must belong to the validated result roster',()=>{
 const flat=history([100,101,102,103]),clear={symbol:'005930',scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}};
 const p=readEnginePlan(plan({candidates:[clear]}),{now}),missing=bindPlanRoster(p,[{symbol:'000660'}]),g=currentGate({history:flat,plan:missing});
 assert.equal(g.verdict.headline,'후보 근거 미확인');assert.equal(symbolBoard([{symbol:'000660'}],missing,{verdict:g.verdict}).find(r=>r.symbol==='005930').result.text,'후보 근거 미확인');assert.ok(!remainingChecks(missing,g.verdict).some(x=>/approve-scale/.test(x.cmd)));
 const matched=bindPlanRoster(p,[{symbol:'005930'}]),valid=currentGate({history:flat,plan:matched}).verdict;assert.equal(valid.headline,'검토 가능');assert.equal(symbolBoard([],matched,{verdict:valid})[0].result.text,'확대 검토 가능');
 const failed=bindPlanRoster(p,[{symbol:'005930',stop:'시세 반응 대기'}]);assert.equal(currentGate({history:flat,plan:failed}).verdict.headline,'확대할 후보 없음');
 assert.throws(()=>readEnginePlan(plan({candidates:[clear,{...clear,scope:'reduce-only'}]}),{now}),/중복/);
});

test('three-strike imports use fixed policy; unknown or invalid unresolved counts never open review',()=>{
 const flat=history([100,101,102,103]);
 for(const strike of [{state:'normal',streak:3,scored:3,limit:99},{state:'normal',streak:2,scored:3,limit:99},{state:'normal',streak:0,scored:3,limit:3,unresolvedOutcomes:'1'},{state:'normal',streak:0,scored:3,limit:3,unresolvedOutcomes:-1}]){
  const p=readEnginePlan(plan({threeStrike:strike}),{now}),g=currentGate({history:flat,plan:p});
  assert.equal(p.strike.state,'unreadable');assert.equal(g.list[1].figure,'—');assert.equal(g.verdict.accountOpen,false);assert.ok(!remainingChecks(p,g.verdict).some(x=>/approve-scale/.test(x.cmd)));
 }
 for(const [state,streak,gate] of [['normal',0,'ok'],['watch',2,'pause'],['safety',3,'stop']]){
  const p=readEnginePlan(plan({threeStrike:{state,streak,scored:3,limit:3,unresolvedOutcomes:0}}),{now});
  assert.equal(currentGate({history:flat,plan:p}).list[1].state,gate);
 }
 const p=readEnginePlan(plan({threeStrike:{state:'normal',streak:0,scored:3,limit:3,unresolvedOutcomes:1}}),{now});assert.equal(currentGate({history:flat,plan:p}).list[1].state,'unknown');
});

test('historical account pass cannot authorize current review when a newer ledger has no common mark',()=>{
 const flat=history([100,101,102,103]),p=readEnginePlan(plan(),{now});
 for(const incomplete of [{valuationGap:true},{fillsAfterMark:1}]){
  const g=currentGate({history:flat,plan:p,...incomplete});assert.equal(g.list[0].state,'unknown');assert.match(g.list[0].detail,/새 공통 평가가 없습니다/);assert.equal(g.verdict.accountOpen,false);assert.ok(!remainingChecks(p,g.verdict).some(x=>/approve-scale/.test(x.cmd)));
  assert.equal(currentGate({history:history([100,96,92,88]),plan:p,...incomplete}).list[0].state,'pause');
 }
 assert.equal(currentGate({history:flat,plan:p}).verdict.accountOpen,true);
});
test('actual newer ledger fill without common mark withholds engine expansion until the mark arrives',{skip:!process.env.MARKET_DESK_PLAYWRIGHT_MODULE,timeout:30000},async t=>{
 const {chromium}=await import(process.env.MARKET_DESK_PLAYWRIGHT_MODULE),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const symbol='900001',checkedAt='2026-12-10T01:30:00Z',bar=(at,close,more={})=>({at,quotes:{[symbol]:{open:10000,close,openVolume:100000,halted:false,corporateAction:false}},...more});
 const result={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,name:'가상 종목',sector:'가상 업종',route:'skip',currentBps:1600,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[symbol],initialKrw:1000000,initialWeights:{[symbol]:800},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:[bar('2026-12-08T06:00:00Z',10000),bar('2026-12-09T06:00:00Z',10000),bar('2026-12-10T00:00:00Z',10000,{decidedAt:'2026-12-10T00:31:00Z',ai:{[symbol]:1600}}),bar('2026-12-10T01:00:00Z',null)]}};
 const rawPlan=plan({checkedAt,checkedHoldings:1,expectedHoldings:1,preparedAt:checkedAt,candidates:[{symbol,scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}]});
 const v=readSiteFile(result,{now:Date.parse('2026-12-10T01:35:00Z')});assert.equal(v.valuationGap,true);assert.equal(v.fillsAfterMark,1);
 await page.clock.setFixedTime(new Date('2026-12-10T01:35:00Z'));
 await page.addInitScript(({result,rawPlan})=>{sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(rawPlan));},{result,rawPlan});
 await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.fulfill({status:404,body:''});const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?route.fulfill({body,contentType:({html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'})[f.split('.').at(-1)]}):route.fulfill({status:404,body:''});});
 await page.goto('https://desk.test/upgrade.html');await page.locator('#up-gates').filter({hasText:'새 공통 평가가 없습니다'}).waitFor();assert.match(await page.locator('#site-note').innerText(),/그 뒤 체결 1건/);assert.equal(await page.locator('#up-verdict-head').innerText(),'확인 부족');assert.doesNotMatch(await page.locator('#up-board').innerText(),/확대 검토 가능/);assert.doesNotMatch(await page.locator('#up-checks').innerText(),/approve-scale/);
 await page.evaluate(({result,symbol})=>{result.comparison.frames.at(-1).quotes[symbol].close=10000;sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));dispatchEvent(new StorageEvent('storage',{key:null}));},{result,symbol});await page.locator('#up-verdict-head').filter({hasText:'검토 가능'}).waitFor();assert.match(await page.locator('#up-board').innerText(),/확대 검토 가능/);assert.deepEqual(errors,[]);
});

test('account exposure breach or missing evidence blocks every increase, exact boundary passes',()=>{
 const flat=history([100,101,102,103]),p=readEnginePlan(plan(),{now});
 const limits=['count','symbol','sector','cash'].map(key=>({key,label:key,state:'ok',text:'정상'}));
 const over=limits.map(x=>x.key==='sector'?{...x,state:'over',text:'30.1%'}:x),g=currentGate({history:flat,plan:p,exposureLimits:over});
 assert.equal(g.verdict.accountOpen,false);assert.equal(g.verdict.state,'stop');assert.ok(!remainingChecks(p,g.verdict).some(x=>/approve-scale/.test(x.cmd)));
 assert.equal(symbolBoard([],p,{verdict:g.verdict})[0].result.text,'확대 보류');
 const missing=limits.map(x=>x.key==='sector'?{...x,state:'unknown',text:'—'}:x);assert.equal(currentGate({history:flat,plan:p,exposureLimits:missing}).verdict.state,'unknown');
 assert.equal(currentGate({history:flat,plan:p,exposureLimits:limits}).verdict.accountOpen,true);
});
test('actual held stock exposure over 30% bars even another clear candidate until de-risked',{skip:!process.env.MARKET_DESK_PLAYWRIGHT_MODULE,timeout:30000},async t=>{
 const {chromium}=await import(process.env.MARKET_DESK_PLAYWRIGHT_MODULE),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const symbol='900001',other='900002',checkedAt='2026-12-10T00:30:00Z',quote=close=>({open:10000,close,openVolume:100000,halted:false,corporateAction:false});
 const result={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,name:'가상 보유',sector:'가상 업종 A',route:'skip',currentBps:3021,quoteAt:checkedAt},{symbol:other,name:'가상 후보',sector:'가상 업종 B',route:'skip',currentBps:0,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[symbol,other],initialKrw:1000000,initialWeights:{[symbol]:3000,[other]:0},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0,[other]:0},participationBps:100,frames:['2026-12-08T06:00:00Z','2026-12-09T06:00:00Z','2026-12-10T00:00:00Z'].map((at,i)=>({at,quotes:{[symbol]:quote(i===2?10100:10000),[other]:quote(10000)}}))}};
 const rawPlan=plan({checkedAt,checkedHoldings:1,expectedHoldings:1,preparedAt:checkedAt,candidates:[{symbol:other,scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}]});
 await p.clock.setFixedTime(new Date('2026-12-10T00:35:00Z'));await p.addInitScript(({result,rawPlan})=>{sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(rawPlan));},{result,rawPlan});
 await p.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.fulfill({status:404,body:''});const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?route.fulfill({body,contentType:({html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'})[f.split('.').at(-1)]}):route.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.locator('#up-gates').filter({hasText:'보유 한도 초과'}).waitFor();assert.equal(await p.locator('#up-verdict-head').innerText(),'축소·유지만');assert.match(await p.locator('#up-gates').innerText(),/가장 큰 종목 30\.2%/);assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale/);
 await p.evaluate(({result,symbol})=>{result.rows[0].currentBps=3000;result.comparison.frames.at(-1).quotes[symbol].close=10000;sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));dispatchEvent(new StorageEvent('storage',{key:null}));},{result,symbol});await p.locator('#up-verdict-head').filter({hasText:'검토 가능'}).waitFor();assert.match(await p.locator('#up-gates').innerText(),/보유 한도 이내/);assert.match(await p.locator('#up-board').innerText(),/확대 검토 가능/);
 await p.evaluate(({result})=>{result.rows[0].sector=null;result.rows[0].currentBps=3000;result.comparison.frames.at(-1).quotes[result.rows[0].symbol].close=10000;sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));dispatchEvent(new StorageEvent('storage',{key:null}));},{result});await p.locator('#up-gates').filter({hasText:'보유 한도 미확인'}).waitFor();assert.equal(await p.locator('#up-verdict-head').innerText(),'확인 부족');assert.deepEqual(errors,[]);
});

test('review flow uses the imported planned model, never a static or observed execution claim',()=>{
 const raw=plan({stages:[{name:'debate-triage',label:'선별',model:'GPT-6.3 Astra',effort:'high'},{name:'final-judge',label:'판정',model:'GPT-6.3 Astra Persistent',effort:'high'},{name:'kr:validate',label:'검산',model:'local'}]});
 const nodes=flowColumns(readEnginePlan(raw,{now})).flatMap(c=>c.nodes),by=id=>nodes.find(n=>n.id===id);
 assert.equal(by('debate-triage').model,'GPT-6.3 Astra');assert.equal(by('debate-triage').modelSource,'plan');
 assert.equal(by('final-judge').model,'GPT-6.3 Astra Persistent');assert.equal(by('krx-review-coordinator').modelSource,'unknown');assert.equal(by('krx-urgent-risk').modelSource,'unknown');
 assert.equal(by('kr:validate').model,'로컬 검산');assert.equal(by('session').model,'터미널');
 assert.throws(()=>readEnginePlan({...raw,stages:[...raw.stages,{...raw.stages[0],model:'Opus'}]},{now}),/서로 다른 모델/);
 const legacy=flowColumns(readEnginePlan(plan(),{now})).flatMap(c=>c.nodes).find(n=>n.id==='debate-triage');assert.equal(legacy.model,'Opus');assert.equal(legacy.modelSource,'plan');
});
test('actual mobile planned Astra roles display exact model and no legacy fallback',{skip:!driver,timeout:40000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.clock.setFixedTime(new Date(now));
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(u.pathname))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[u.pathname.split('.').at(-1)];const body=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.locator('#up-flow .up-flow-node').first().waitFor();
 const astra=plan({stages:['debate-triage','krx-debate-pro','final-judge'].map((name,i)=>({name,label:name,model:i===2?'GPT-6.3 Astra Persistent':'GPT-6.3 Astra',effort:'high'})),candidates:[]});
 await p.locator('#site-file').setInputFiles({name:'plan.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(astra))});
 await p.waitForFunction(()=>document.querySelector('#up-plan-chip').dataset.source==='file');
 const tri=p.locator('#up-flow [data-id="debate-triage"]');assert.match(await tri.innerText(),/계획 모델: GPT-6.3 Astra/);
 assert.doesNotMatch(await p.locator('#up-flow').innerText(),/Opus|Sonnet|Fable/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/claim-fable|approve-scale|kr:usage|Fable/);assert.match(await p.locator('#up-flow-detail').innerText(),/실제 실행 여부/);
 await p.locator('#up-flow [data-id="final-judge"]').click();assert.match(await p.locator('#up-flow-detail').innerText(),/계획 모델: GPT-6.3 Astra Persistent/);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
});

test('future observation is quarantined; actual past snapshot dates are retained',()=>{
 const make=d=>({version:1,kind:'market-desk-office-replay',recordedAt:d+'T02:02:03.000Z',events:[{at:d+'T02:02:00.000Z',run:'run-1',role:'session',kind:'start'},{at:d+'T02:02:01.000Z',run:'run-1',role:'risk-juror',kind:'work'}]});
 const time=Date.parse('2026-12-24T02:10:00Z');
 const future=replaySummary(make('2026-12-25'),{now:time});assert.equal(future.future,true);assert.equal(future.status,null);assert.equal(future.recent.length,0);
 const old=replaySummary(make('2026-12-23'),{now:time});assert.equal(old.future,false);assert.match(old.recordedAt,/2026-12-23/);assert.equal(old.status.get('risk-juror').status,'working');
});
test('actual mobile replay import blocks future, dates older observations and quarantines cached future after clock reset',{skip:!driver,timeout:40000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));const time=Date.parse('2026-12-24T02:10:00Z');await p.clock.install({time:new Date(time)});
 const rawPlan=plan({checkedAt:'2026-12-24T02:00:00Z',preparedAt:'2026-12-24T02:05:00Z',route:'hold',stages:[],candidates:[]});
 await p.addInitScript(({planKey,rawPlan})=>sessionStorage.setItem(planKey,JSON.stringify(rawPlan)),{planKey,rawPlan});
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(u.pathname))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[u.pathname.split('.').at(-1)];const body=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:''});});
 const raw=d=>({version:1,kind:'market-desk-office-replay',recordedAt:d+'T02:02:03.000Z',events:[{at:d+'T02:02:00.000Z',run:'run-1',role:'session',kind:'start'},{at:d+'T02:02:01.000Z',run:'run-1',role:'risk-juror',kind:'work'}]});
 const file=d=>({name:'observation.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw(d)))});
 await p.goto('https://desk.test/upgrade.html');const risk=p.locator('#up-flow [data-id="risk-juror"]');await risk.waitFor();
 await p.locator('#site-file').setInputFiles(file('2026-12-25'));await p.locator('#site-note').filter({hasText:'기기 현재 시각보다 뒤'}).waitFor();assert.equal(await risk.getAttribute('data-live'),null);
 await p.locator('#site-file').setInputFiles(file('2026-12-23'));await p.locator('#up-live').filter({hasText:'2026-12-23'}).waitFor();
 assert.match(await risk.innerText(),/별도 관측 2026-12-23: 작업 중/);assert.match(await p.locator('#up-live').innerText(),/현재 검토 계획과 동일 회차인지 확인되지 않았/);
 await risk.click();assert.match(await p.locator('#up-flow-detail').innerText(),/계획 회차 연관 미확인/);
 await p.locator('#site-file').setInputFiles(file('2026-12-25'));await p.locator('#site-note').filter({hasText:'기기 현재 시각보다 뒤'}).waitFor();assert.match(await risk.innerText(),/2026-12-23/);
 await p.clock.setSystemTime(new Date('2026-12-22T02:10:00Z'));await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await p.locator('#up-live').filter({hasText:'역할 상태 표시를 보류'}).waitFor();assert.equal(await risk.getAttribute('data-live'),null);
 assert.equal(await p.locator('#up-plan-chip').innerText(),'계획 확인 보류');assert.match(await p.locator('#up-warn').innerText(),/파일은 보존/);
 assert.ok(await p.evaluate(key=>!!sessionStorage.getItem(key),planKey));
 await p.clock.setSystemTime(new Date(time));await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await p.locator('#up-live').filter({hasText:'2026-12-23'}).waitFor();assert.match(await p.locator('#up-plan-chip').innerText(),/계획 ·/);
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
});

test('actual mobile preflight blocks unpinned urgent target and market quote stale at record time',{skip:!driver,timeout:40000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM&&{executablePath:process.env.MARKET_DESK_CHROMIUM}});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const at=Date.parse('2026-12-24T01:05:00Z');await p.clock.setFixedTime(new Date(at));
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(u.pathname))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[u.pathname.split('.').at(-1)];const body=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.waitForSelector('#pf-out');
 const base={version:1,market:'KRX',state:'complete',reviewPolicy:4,checkedAt:'2026-12-24T01:01:00Z',rows:[{symbol:'900001',name:'가상',sector:'가상',route:'urgent',trigger:'price',currentBps:1000,targetBps:500,quoteAt:'2026-12-24T01:00:00Z',reason:'가상 확인',invalidate:'조건',votes:[],riskReview:{role:'독립 위험',verdict:'allow',origin:'krx:price:900001',note:'독립 확인',targetBps:500},tradeCase:{horizonSessions:5,roundTripCostBps:20,grossEdgeBps:50,basis:'가상'}}]};
 const missing=structuredClone(base);delete missing.rows[0].riskReview.targetBps;
 const stale=structuredClone(base);stale.checkedAt='2026-12-24T00:59:00Z';stale.rows[0].quoteAt='2026-12-24T00:30:00Z';
 const upload=raw=>p.locator('#site-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 for(const [raw,reason] of [[missing,'승인한 목표 비중'],[stale,'기록 시점에 30분 이상 지난 시세']]){
   await upload(raw);await p.locator('#pf-out').filter({hasText:reason}).waitFor();
   assert.equal(await p.locator('#pf-out .up-pf-overall').getAttribute('data-state'),'stop');assert.match(await p.locator('#pf-out .up-pf-overall').innerText(),/보류/);
 }
 await upload(base);await p.locator('#pf-out .up-pf-overall[data-state="ok"]').waitFor();assert.match(await p.locator('#pf-out').innerText(),/검토권 확인은 별도/);
 const failed={version:1,market:'KRX',state:'error',reviewPolicy:4,checkedAt:base.checkedAt,rows:[{symbol:'900001',sector:'합성',route:'skip',currentBps:800,quoteAt:null,reason:'합성 시세 점검 실패'}]};
 await upload(failed);await p.locator('#pf-out').filter({hasText:'완료된 결과만'}).waitFor();assert.equal(await p.locator('#pf-out .up-pf-overall').getAttribute('data-state'),'stop');assert.match(await p.locator('#up-board').innerText(),/점검 실패/);
 await upload({...failed,state:'complete',rows:[{...failed.rows[0],reason:'가상 유지'}]});await p.locator('#pf-out .up-pf-overall[data-state="ok"]').waitFor();assert.deepEqual(errors,[]);
});

test('incomplete whole-account holding evidence blocks both manual paths, including a different candidate',()=>{
 const flat=history([100,101,102,103]); const unverified=[{symbol:'900002',reason:'가상 완료 일봉 누락'}];
 for(const patch of [{checkedHoldings:1,expectedHoldings:2,holdingAlerts:{unverified}},{checkedHoldings:undefined},{expectedHoldings:undefined},{checkedHoldings:4,expectedHoldings:3},
  {checkedHoldings:2,expectedHoldings:2,holdingAlerts:{unverified}},{holdingAlerts:{unverified:[{symbol:'invalid'}]}},{holdingAlerts:{source:'paper',unverified:[]}}]){
  for(const route of ['ordinary','urgent']){
   const p=readEnginePlan(plan({...patch,route}),{now}),g=currentGate({history:flat,plan:p});
   assert.equal(g.verdict.state,'unknown');assert.equal(g.verdict.accountOpen,false);assert.equal(g.list.find(x=>x.key==='holding-sweep').state,'unknown');
   const row=symbolBoard([],p,{verdict:g.verdict}).find(r=>r.symbol==='005930');assert.equal(row.result.text,'보유 전수 확인 보류');
   assert.deepEqual(remainingChecks(p,g.verdict).map(x=>x.cmd),[commands.review]);
  }
 }
 for(const n of [0,2]){const p=readEnginePlan(plan({checkedHoldings:n,expectedHoldings:n,holdingAlerts:{source:'configured',unverified:[]}}),{now}),g=currentGate({history:flat,plan:p});assert.equal(g.verdict.accountOpen,true);assert.ok(remainingChecks(p,g.verdict).some(x=>/approve-scale/.test(x.cmd)));}
});
test('actual 390px engine withholds incomplete whole-book review and restores only after complete plan',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const a='900001',b='900002',checkedAt='2026-12-10T02:00:00Z',quote={open:10000,close:10000,openVolume:100000,halted:false,corporateAction:false};
 const result={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol:a,sector:'가상 A',route:'skip',currentBps:800,quoteAt:checkedAt},{symbol:b,sector:'가상 B',route:'skip',currentBps:800,quoteAt:checkedAt}],comparison:{market:'KRX',symbols:[a,b],initialKrw:1000000,initialWeights:{[a]:800,[b]:800},feeBps:0,slippageBps:0,sellTaxBps:{[a]:0,[b]:0},participationBps:100,frames:['2026-12-08T06:00:00Z','2026-12-09T06:00:00Z'].map(at=>({at,quotes:{[a]:quote,[b]:quote}}))}};
 const rawPlan=plan({checkedAt,checkedHoldings:1,expectedHoldings:2,holdingAlerts:{unverified:[{symbol:b,reason:'완료 일봉 미확인'}]},candidates:[{symbol:a,scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}],dilutionWatch:{status:'full',from:'2026-06-13',to:'2026-12-10',missingWeekdays:0,sharesSessions:120,lookbackSessions:120}});
 await p.clock.setFixedTime(new Date(now));await p.addInitScript(({result,rawPlan})=>{sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(rawPlan));},{result,rawPlan});
 await p.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.fulfill({status:404,body:''});const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?route.fulfill({body,contentType:({html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'})[f.split('.').at(-1)]}):route.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.locator('#up-gates').filter({hasText:'보유 전수 확인 미완료'}).waitFor();assert.equal(await p.locator('#up-verdict-head').innerText(),'확인 부족');assert.match(await p.locator('#up-meta').innerText(),/보유 확인 1\/2/);assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능|approve-scale/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale|claim-fable/);
 for(const n of [0,1,11]){
   await p.evaluate(({rawPlan,n})=>{rawPlan.checkedHoldings=n;rawPlan.expectedHoldings=n;rawPlan.holdingAlerts.unverified=[];sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(rawPlan));dispatchEvent(new StorageEvent('storage',{key:null}));},{rawPlan,n});
   await p.locator('#up-gates').filter({hasText:'실제 보유 2종목'}).waitFor();assert.equal(await p.locator('#up-verdict-head').innerText(),'확인 부족');assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale|claim-fable/);
 }
 await p.evaluate(rawPlan=>{rawPlan.checkedHoldings=2;rawPlan.expectedHoldings=2;rawPlan.holdingAlerts.unverified=[];sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(rawPlan));dispatchEvent(new StorageEvent('storage',{key:null}));},rawPlan);await p.locator('#up-verdict-head').filter({hasText:'검토 가능'}).waitFor();assert.match(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.deepEqual(errors,[]);
});

test('actual 390px preflight expires at earliest changed quote with no plan or comparison',{skip:!driver,timeout:40000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const at=Date.parse('2026-12-24T01:29:30Z');await p.clock.install({time:new Date(at)});
 await p.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://desk.test')return r.abort();if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(u.pathname))return r.abort();const type={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',webp:'image/webp'}[u.pathname.split('.').at(-1)];const body=await readFile(new URL('../public'+u.pathname,import.meta.url)).catch(()=>null);return body?r.fulfill({body,contentType:type}):r.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.waitForSelector('#pf-out');
 const base={version:1,market:'KRX',state:'complete',reviewPolicy:4,checkedAt:'2026-12-24T01:01:00Z',rows:[{symbol:'900001',name:'가상',sector:'가상',route:'urgent',trigger:'price',currentBps:1000,targetBps:500,quoteAt:'2026-12-24T01:00:00Z',reason:'가상 확인',invalidate:'조건',votes:[],riskReview:{role:'독립 위험',verdict:'allow',origin:'krx:price:900001',note:'독립 확인',targetBps:500},tradeCase:{horizonSessions:5,roundTripCostBps:20,grossEdgeBps:50,basis:'가상'}}]};
 const upload=raw=>p.locator('#site-file').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(raw))});
 await upload(base);const head=p.locator('#pf-out .up-pf-overall');await p.locator('#pf-out .up-pf-overall[data-state="ok"]').waitFor();assert.equal(await p.locator('#up-plan-chip').innerText(),'계획 없음');
 await p.clock.fastForward(40000);await p.locator('#pf-out').filter({hasText:'기록 시점에 30분 이상 지난 시세'}).waitFor();assert.equal(await head.getAttribute('data-state'),'stop');
 // Replacing the file cancels its earlier deadline; a clock jump while visible
 // is caught when the engine regains focus, not only on page reload.
 const fresh=structuredClone(base);fresh.checkedAt='2026-12-24T01:29:00Z';fresh.rows[0].quoteAt='2026-12-24T01:28:00Z';
 await upload(fresh);await p.locator('#pf-out .up-pf-overall[data-state="ok"]').waitFor();await p.clock.fastForward(70000);assert.equal(await head.getAttribute('data-state'),'ok');
 await p.clock.setSystemTime(new Date('2026-12-24T02:00:00Z'));await p.evaluate(()=>dispatchEvent(new Event('focus')));await p.locator('#pf-out .up-pf-overall[data-state="stop"]').waitFor();assert.deepEqual(errors,[]);
});

test('actual 390px audit import never releases safety using a Saturday or skipped-session profit',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const make=(d,e,exit)=>{const net=(exit/100-1)*10000-20;return {checkedAt:d+'T01:00:00Z',recordedAt:d+'T01:01:00Z',rows:[{symbol:'900001',decision:'change',currentBps:0,comparisonBps:1000,horizonSessions:1,roundTripCostBps:20,nextSessionOpen:{state:'scored',entryDay:e,exitDay:e,entryAt:e+'T00:00:00Z',exitAt:e+'T06:30:00Z',entryPrice:100,exitPrice:exit,netBps:net,portfolioBps:net*.1}}]};};
 const base={version:2,market:'KRX',evidenceAsOf:'2026-12-24T07:00:00Z',rounds:[make('2026-12-14','2026-12-15',99),make('2026-12-15','2026-12-16',99),make('2026-12-16','2026-12-17',99)]};
 await p.clock.setFixedTime(new Date('2026-12-24T07:01:00Z'));
 await p.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.fulfill({status:404,body:''});const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?route.fulfill({body,contentType:({html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'})[f.split('.').at(-1)]}):route.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.waitForSelector('#site-file');const upload=data=>p.locator('#site-file').setInputFiles({name:'synthetic-audit.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
 await upload(base);const card=p.locator('#mem-out .up-mem-strike');await card.filter({hasText:'안전 모드'}).waitFor();assert.equal(await card.getAttribute('data-state'),'stop');
 for(const day of ['2026-12-19','2026-12-22']){await upload({...base,rounds:[...base.rounds,make('2026-12-18',day,102)]});await card.filter({hasText:'감사 근거 확인 필요'}).waitFor();assert.equal(await card.getAttribute('data-state'),'stop');}
 await upload({...base,rounds:[...base.rounds,make('2026-12-18','2026-12-21',102)]});await card.filter({hasText:'정상'}).waitFor();assert.equal(await card.getAttribute('data-state'),'ok');assert.deepEqual(errors,[]);
});
test('actual roster count must match both plan counts; all cash remains valid',()=>{
 const fresh='2026-12-10T02:00:00Z',a='900001',b='900002',rows=[{symbol:a},{symbol:b}];
 for(const current of [0,800]){
  const routing=rows.map(r=>({...r,currentBps:current,quoteAt:fresh}));
  for(const n of [0,1,2,11]){
   const p=readEnginePlan(plan({checkedHoldings:n,expectedHoldings:n}),{now});
   const bound=bindPlanRoster(p,rows,{routing,now});assert.equal(bound.actualHoldings,current?2:0);assert.equal(bound.holdingRosterMismatch,n!==(current?2:0));
  }
 }
});
test('unexpired plan cannot override expired holdings or candidate quotes from the validated result',()=>{
 const flat=history([100,101,102,103]),a='900001',b='900002',fresh='2026-12-10T02:00:00.000Z',old='2026-12-10T01:39:59.000Z';
 const p=readEnginePlan(plan({checkedHoldings:1,expectedHoldings:1,candidates:[{symbol:a,scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}]}),{now});
 const rows=[{symbol:a},{symbol:b}],bind=routing=>bindPlanRoster(p,rows,{routing,now}),r=(symbol,currentBps,quoteAt)=>({symbol,currentBps,quoteAt});
 for(const holdings of [r(b,800,old),r(b,null,fresh)]){
   const held=bind([r(a,0,fresh),holdings]),gate=currentGate({history:flat,plan:held});assert.equal(gate.verdict.accountOpen,false);assert.match(gate.list.find(g=>g.key==='holding-sweep').detail,/시세/);assert.ok(!remainingChecks(held,gate.verdict).some(x=>/approve-scale/.test(x.cmd)));
 }
 const candidate=bind([r(a,0,old),r(b,800,fresh)]),gate=currentGate({history:flat,plan:candidate});assert.equal(gate.verdict.accountOpen,true);assert.equal(gate.verdict.headline,'확대할 후보 없음');assert.match(symbolBoard(rows,candidate,{verdict:gate.verdict}).find(r=>r.symbol===a).result.text,/후보 시세 미확인/);
 const valid=bind([r(a,0,fresh),r(b,800,fresh)]);assert.equal(currentGate({history:flat,plan:valid}).verdict.headline,'검토 가능');
});
test('actual engine expires unchanged held quote earlier than saved plan even without a preflight change',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const symbol='900001',checkedAt='2026-12-10T01:39:00.000Z',quoteAt='2026-12-10T01:30:00.000Z',quote={open:10000,close:10000,openVolume:100000,halted:false,corporateAction:false};
 const result={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,sector:'가상 A',route:'skip',currentBps:800,quoteAt}],comparison:{market:'KRX',symbols:[symbol],initialKrw:1000000,initialWeights:{[symbol]:800},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:['2026-12-08T06:00:00Z','2026-12-09T06:00:00Z'].map(at=>({at,quotes:{[symbol]:quote}}))}};
 const rawPlan=plan({checkedAt,preparedAt:'2026-12-10T01:40:00Z',checkedHoldings:1,expectedHoldings:1,candidates:[{symbol,scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}],dilutionWatch:{status:'full',from:'2026-06-13',to:'2026-12-10',missingWeekdays:0,sharesSessions:120,lookbackSessions:120}});
 await p.clock.install({time:new Date('2026-12-10T01:59:50Z')});
 await p.addInitScript(({result,rawPlan})=>{if(sessionStorage.getItem('fixture-ready'))return;sessionStorage.setItem('fixture-ready','1');sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(rawPlan));},{result,rawPlan});
 await p.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.fulfill({status:404,body:''});const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?route.fulfill({body,contentType:({html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'})[f.split('.').at(-1)]}):route.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.locator('#up-verdict-head').filter({hasText:'검토 가능'}).waitFor();assert.match(await p.locator('#up-board').innerText(),/확대 검토 가능/);
 await p.clock.fastForward(20000);await p.locator('#up-verdict-head').filter({hasText:'확인 부족'}).waitFor();assert.match(await p.locator('#up-gates').innerText(),/최신 30분 이내 시세/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/approve-scale|claim-fable/);
 await p.reload();await p.locator('#up-verdict-head').filter({hasText:'확인 부족'}).waitFor();
 assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.deepEqual(errors,[]);
});

test('ordinary review capacity must agree with evidence; urgent zero remains valid',()=>{
 for(const bad of [{maxDebates:0,evidenceReadyDebates:0},{maxDebates:null},{maxDebates:2,evidenceReadyDebates:2},{maxDebates:1,evidenceReadyDebates:0}]){
  const parsed=readEnginePlan(plan(bad),{now}),gate=currentGate({history:history([100,100]),plan:parsed});
  assert.equal(parsed.capacityInvalid,true);assert.equal(gate.verdict.accountOpen,false);assert.match(parsed.reason,/일반 토론 가능 종목 수/);
  assert.ok(!remainingChecks(parsed,gate.verdict).some(x=>/claim-fable|approve-scale|kr:start/.test(x.cmd)));
  assert.doesNotMatch(symbolBoard([],parsed,{verdict:gate.verdict})[0].result.text,/확대 검토 가능/);
 }
 const valid=readEnginePlan(plan({maxDebates:1,evidenceReadyDebates:1}),{now});assert.equal(valid.capacityInvalid,false);
 const urgent=readEnginePlan(plan({route:'urgent',maxDebates:0}),{now});assert.equal(urgent.capacityInvalid,false);assert.ok(remainingChecks(urgent).some(x=>/claim-fable -- urgent/.test(x.cmd)));
});

test('actual mobile zero-capacity ordinary plan cannot offer claim or approval while valid plan can',{skip:!driver,timeout:30000},async t=>{
 const {chromium}=await import(driver),browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM});t.after(()=>browser.close());
 const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 const symbol='900001',checkedAt='2026-12-10T02:00:00.000Z',quoteAt=checkedAt,quote={open:10000,close:10000,openVolume:100000,halted:false,corporateAction:false};
 const result={version:1,market:'KRX',state:'complete',checkedAt,rows:[{symbol,sector:'가상 A',route:'skip',currentBps:800,quoteAt}],comparison:{market:'KRX',symbols:[symbol],initialKrw:1000000,initialWeights:{[symbol]:800},feeBps:0,slippageBps:0,sellTaxBps:{[symbol]:0},participationBps:100,frames:['2026-12-08T06:00:00Z','2026-12-09T06:00:00Z'].map(at=>({at,quotes:{[symbol]:quote}}))}};
 const good=plan({checkedAt,preparedAt:'2026-12-10T02:05:00Z',checkedHoldings:1,expectedHoldings:1,maxDebates:1,evidenceReadyDebates:1,candidates:[{symbol,scope:'paper-increase-review',postEvent:'clear',paperChangeProof:'pinned-pair',dilution:{status:'clear'}}],dilutionWatch:{status:'full',from:'2026-06-13',to:'2026-12-10',missingWeekdays:0,sharesSessions:120,lookbackSessions:120}}),bad={...good,maxDebates:0,evidenceReadyDebates:0,stages:[]};
 await p.clock.setFixedTime(new Date(now));await p.addInitScript(({result,bad})=>{if(sessionStorage.getItem('fixture-ready'))return;sessionStorage.setItem('fixture-ready','1');sessionStorage.setItem('market-desk:site-file',JSON.stringify(result));sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(bad));},{result,bad});
 await p.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://desk.test')return route.abort();const f=u.pathname;if(!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|svg|webp)$/.test(f))return route.fulfill({status:404,body:''});const body=await readFile(new URL('../public'+f,import.meta.url)).catch(()=>null);return body?route.fulfill({body,contentType:({html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',webp:'image/webp'})[f.split('.').at(-1)]}):route.fulfill({status:404,body:''});});
 await p.goto('https://desk.test/upgrade.html');await p.locator('#up-verdict-head').filter({hasText:'확인 부족'}).waitFor();
 assert.match(await p.locator('#up-reason').innerText(),/토론 가능 종목 수/);assert.doesNotMatch(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.doesNotMatch(await p.locator('#up-checks').innerText(),/claim-fable|approve-scale/);
 await p.evaluate(good=>sessionStorage.setItem('market-desk:engine-plan',JSON.stringify(good)),good);await p.reload();await p.locator('#up-verdict-head').filter({hasText:'검토 가능'}).waitFor();assert.match(await p.locator('#up-board').innerText(),/확대 검토 가능/);assert.deepEqual(errors,[]);
});

test('Astra/GPT plan names do not authorize legacy Fable commands or claim actual execution',()=>{
 const raw=plan({stages:[{name:'debate-triage',label:'선별',model:'GPT-6.3 Astra Persistent',effort:'high'}]}),p=readEnginePlan(raw,{now}),gate=currentGate({history:history([100,100]),plan:p});
 assert.equal(p.alternateModel,true);assert.equal(gate.verdict.accountOpen,false);assert.match(gate.list.find(g=>g.key==='planned-model-route').detail,/실행 경로와 검토권/);
 assert.doesNotMatch(JSON.stringify(remainingChecks(p,gate.verdict)),/claim-fable|approve-scale|kr:usage|Fable/);
 assert.match(symbolBoard([],p,{verdict:gate.verdict})[0].result.text,/모델 실행 미확인/);
 const legacy=readEnginePlan(plan(),{now});assert.equal(legacy.alternateModel,false);assert.ok(remainingChecks(legacy).some(x=>/claim-fable/.test(x.cmd)));
});
