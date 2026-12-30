// 판단 회로는 엔진이 보낸 한 회차만 읽는다. 화면에서 판단·재시도·주문을 실행하지 않는다.
import {$,add,badge,button,el,finite,hms,isCalendarDay as validDay,isSnapshotTime as isTime,kstDay,modeText,moveFocusFrom,ms,paint,pct,setText,sideText,sideTone} from './dom.js';

const roles=[
  ['evidence','근거 검증','완료 일봉과 뉴스·공시 확인 여부를 살핍니다.'],
  ['cost','비용 심사','과거 등락률을 매수·매도 추정 비용과 비교합니다.'],
  ['risk','위험 검토','당일 반대 거래, 변동성 급등과 위험 신호를 살핍니다.'],
];
const reviewLabel={pass:'통과',hold:'보류',warn:'주의',skip:'대상 아님'};
const filters={all:'전체',deferred:'보류',...sideText};
const repairs={idle:'대기',healthy:'정상 수신',waiting:'수신 대기',repairing:'복구 중',verifying:'복구 확인 중',
  recovered:'수신 안정성 확인 중',blocked:'자동 복구 보류',manual:'직접 확인 필요'};
const waitReasons={reconnect:'재접속 대기',failed:'재구독 실패',backoff:'재시도 대기'};
const links={online:'수신 중',offline:'자동 재연결 중',session:'세션 만료 · 앱을 다시 열어 주세요'};
const peakSell=row=>row.modelAction==='hold'&&row.action==='sell'&&['손절 검토','익절 검토'].includes(row.peakExit);
const category=row=>row.modelAction&&row.modelAction!==row.action&&!peakSell(row)?'deferred':row.action;
const outcome=row=>category(row)==='deferred'?sideText[row.modelAction]+' 보류':sideText[row.action];
const costWarning=row=>row.checks.some(c=>c.key==='cost'&&c.state==='warn');
const warned=row=>[['evidence','근거'],['cost','비용'],['risk','위험']]
  .filter(([key])=>row.checks.some(c=>c.key===key&&c.state==='warn')).map(([,label])=>label);
const caption=row=>outcome(row)+(warned(row).length?' · '+warned(row).join('·')+' 주의':'');
const known=(map,key)=>typeof key==='string'&&Object.hasOwn(map,key);
const timestamp=at=>isTime(at)?kstDay(at)+' '+hms(at)+' KST':'—';
const rate=(v,signed=false)=>!Number.isSafeInteger(v)?'—':signed?pct(v/10000):v>=0?(v/100).toFixed(2)+'%':'—';

function resultCounts(rows){
  const counts={all:rows.length,deferred:0,buy:0,sell:0,hold:0};
  for(const row of rows){
    const key=category(row);
    if(key==='deferred'||known(sideText,key))counts[key]++;
  }
  return counts;
}

function validRow(row,c){
  return row&&typeof row.symbol==='string'&&/^[0-9A-Z]{6}$/.test(row.symbol)&&
    (row.at===c.at||isTime(row.at)&&ms(row.at)===ms(c.at))&&row.reference===c.reference&&
    [row.name,row.modelReason,row.reason].every(s=>typeof s==='string')&&
    known(sideText,row.modelAction)&&known(sideText,row.action)&&(row.action===row.modelAction||row.action==='hold'||peakSell(row))&&
    Array.isArray(row.checks)&&row.checks.length===roles.length&&
    roles.every(([key])=>row.checks.some(check=>check?.key===key&&known(reviewLabel,check.state)&&typeof check.detail==='string'))&&
    (row.action===row.modelAction||row.checks.some(check=>check.state==='hold')||
      (peakSell(row)&&!c.reference&&!c.paper&&row.checks.some(check=>check.key==='risk'&&check.state==='pass'&&check.detail===row.reason)))&&
    !(row.action!=='hold'&&row.checks.some(check=>check.state==='hold'));
}

// 갱신 중이거나 실패한 분석에 이전 종목·제안이 섞이지 않도록 한다.
export function circuitView(snap,link){
  const empty=(state,detail)=>({state,detail,rows:[]});
  if(link==='offline'||link==='session')return empty('offline','앱 연결을 확인한 뒤 판단을 표시합니다.');
  if(!snap||link!=='online')return empty('waiting','앱에서 분석 상태를 받는 중입니다.');
  const c=snap.circuit;
  if(!c)return empty('unsupported','현재 앱 버전에서는 회로도를 제공하지 않습니다.');
  if(c.state==='running'||snap.analysis?.running)return empty('running','분석 중입니다. 회차가 끝나면 결과를 표시합니다.');
  if(c.state==='error'||snap.analysis?.error)return empty('error','분석에 실패했습니다. 판단·주문에서 원인을 확인하세요.');
  if(c.state==='idle')return empty('idle','분석 전입니다. 판단·주문에서 분석을 시작할 수 있습니다.');
  if(c.state!=='ok'||!isTime(c.at)||typeof c.reference!=='boolean'||typeof c.paper!=='boolean'||!Array.isArray(c.rows)||
    !isTime(snap.analysis?.at)||ms(c.at)!==ms(snap.analysis.at)||
    (typeof snap.analysis?.reference==='boolean'&&snap.analysis.reference!==c.reference)||
    !isTime(snap.now)||ms(c.at)>ms(snap.now)||!c.rows.every(row=>validRow(row,c))||
    new Set(c.rows.map(row=>row.symbol)).size!==c.rows.length)
    return empty('error','회차 또는 검토 결과를 확인할 수 없습니다.');
  if(!c.rows.length)return empty('idle','최근 분석에 표시할 종목이 없습니다.');
  const scope=c.paper?'모의 분석':c.reference?'참고용 · 주문 불가':
    isTime(snap.now)&&kstDay(c.at)!==kstDay(snap.now)?'이전 날짜의 장중 분석':'장중 분석';
  const delayed=snap.connection?.quotes==='stale'?' · 시세 지연 · 분석 시점 기준':'';
  return {state:'ok',detail:(snap.mode==='demo'?'데모 · ':'')+scope+' · '+timestamp(c.at)+' · '+c.rows.length+'종목'+delayed,rows:c.rows};
}

// 앱 재시작 직후 watch에 남은 과거 판단을 새 신호로 쓰지 않는다. 주문 탭과 차트가 같은 회차를 읽는다.
export function judgementView(snap,link){
  const view=circuitView(snap,link),a=snap?.analysis;
  const legacy=view.state==='unsupported'&&isTime(a?.at)&&isTime(snap.now)&&ms(a.at)<=ms(snap.now)&&!a.running&&!a.error;
  const watch=snap?.watch||[];
  const rows=legacy?watch.filter(q=>q.judgement?.at===a.at).map(q=>({symbol:q.symbol,...q.judgement})):view.rows;
  const latest=new Map(rows.map(r=>[r.symbol,{action:r.action,reason:r.reason,at:r.at,
    deferred:category(r)==='deferred'?r.modelAction:null}]));
  const list=watch.map(q=>({...q,judgement:latest.get(q.symbol)||null}));
  const paper=view.state==='ok'&&snap.circuit.paper===true;
  const at=legacy?a.at:view.state==='ok'?snap.circuit.at:null;
  const reference=legacy?a.reference:view.state==='ok'&&snap.circuit.reference;
  const previous=!!at&&isTime(snap.now)&&kstDay(at)!==kstDay(snap.now);
  return {at,reference,paper,previous,list,rows,counts:resultCounts(rows)};
}

// 안내 숫자와 알림용이다. 실제 승인 목록이나 서버의 주문 상태를 바꾸지 않는다.
export function currentProposals(snap,link,now){
  const a=snap?.analysis,c=snap?.circuit,market=snap?.market;
  if(link!=='online'||market?.phase!=='open'||snap.stop?.active||snap.lock||snap.connection?.quotes==='stale'||
    !finite(now)||!isTime(a?.at)||a.running||a.reference||a.error||!Array.isArray(snap.proposals)||
    !isTime(market.approvalUntil)||ms(market.approvalUntil)<=now||kstDay(a.at)!==kstDay(now)||
    (c&&(c.paper||c.reference||ms(c.at)!==ms(a.at)||circuitView(snap,link).state!=='ok')))return [];
  const actions=c&&new Map(c.rows.map(r=>[r.symbol,r.action]));
  return snap.proposals.filter(p=>p&&['ready','blocked'].includes(p.status)&&['buy','sell'].includes(p.side)&&
    isTime(p.createdAt)&&ms(p.createdAt)>=ms(a.at)&&ms(p.createdAt)<=now&&isTime(p.expiresAt)&&ms(p.expiresAt)>now&&
    (p.status!=='ready'||(!p.blocks?.length&&snap.account?.enrolled!==false))&&(!actions||actions.get(p.symbol)===p.side));
}

// 앞선 회차의 제안이 남아 있을 수 있다. 승인 가능 여부는 원래의 주문 화면에서만 판단한다.
export function proposalView(snap,row,now){
  const note=(text,state='info')=>({text,state});
  if(!row||!snap?.circuit)return note('제안 확인 전');
  if(snap.circuit.paper)return note('모의 분석 · 실제 주문 없음');
  if(row.reference)return note('참고용 · 주문 불가');
  if(snap.circuit.state!=='ok'||snap.analysis?.running||snap.analysis?.error||ms(row.at)!==ms(snap.circuit.at))
    return note('제안 확인 전');
  if(row.action==='hold')return note('주문 제안 없음');
  if(!Array.isArray(snap.proposals))return note('제안 상태 확인 필요');
  const proposals=snap.proposals;
  const p=proposals.find(item=>item?.symbol===row.symbol&&item.side===row.action&&isTime(item.createdAt)&&
    ms(item.createdAt)>=ms(row.at)&&ms(item.createdAt)<=now);
  if(p?.status==='used')return note('사용된 제안 · 기록에서 체결 확인');
  if(snap.stop?.active)return note('긴급 정지 · 새 주문 차단','blocked');
  if(snap.lock)return note('주문 잠금 · 기록에서 확인','blocked');
  if(!p)return note('이번 회차 제안 없음');
  if(p.status==='expired'||(isTime(p.expiresAt)&&ms(p.expiresAt)<=now)||
    (isTime(snap.market?.approvalUntil)&&ms(snap.market.approvalUntil)<=now))return note('제안 만료');
  if(p.status==='blocked'){
    const blocks=Array.isArray(p.blocks)?p.blocks.filter(b=>typeof b==='string'&&b):[];
    return note('제안 차단'+(blocks.length?' · '+modeText(snap.mode,blocks[0]):'')+(blocks.length>1?' 외 '+(blocks.length-1)+'건':''),'blocked');
  }
  if(snap.connection?.quotes==='stale')return note('시세 지연 · 제안 상태 확인 필요','blocked');
  return note(p.status==='ready'&&isTime(p.expiresAt)&&isTime(snap.market?.approvalUntil)&&snap.market.phase==='open'&&kstDay(row.at)===kstDay(now)?
    '제안 있음 · 승인·체결은 별도 확인':'제안 상태 확인 필요');
}

function facts(node,rows){
  paint(node,rows,box=>box.replaceChildren(...rows.map(([key,value])=>
    add(el('div'),el('dt',null,key),el('dd',null,value)))));
}

const groups=[['all','전체'],['passed','검토 통과'],['costWatch','통과 중 비용 주의'],['deferred','매수 보류']];
const count=n=>Number.isSafeInteger(n)&&n>=0;
function validForward(data){
  if(![data.pending,data.missing,data.costBps].every(count)||!data.groups)return false;
  for(const [key] of groups){
    const g=data.groups[key];
    if(key==='costWatch'&&g===undefined)continue;
    if(!g||![g.samples,g.days,g.positive].every(count)||g.positive>g.samples||g.days>g.samples)return false;
    if(g.samples){
      if(!g.days||![g.meanBps,g.worstBps].every(Number.isSafeInteger)||g.worstBps>g.meanBps)return false;
    }else if(g.meanBps!==null||g.worstBps!==null)return false;
  }
  const {all,passed,deferred,costWatch}=data.groups;
  if(all.samples!==passed.samples+deferred.samples||all.positive!==passed.positive+deferred.positive)return false;
  if(all.days<Math.max(passed.days,deferred.days)||all.days>passed.days+deferred.days)return false;
  if(costWatch&&['samples','days','positive'].some(k=>costWatch[k]>passed[k]))return false;
  if(!all.samples&&!data.pending&&!data.missing)return data.since===null&&data.through===null;
  return validDay(data.since)&&validDay(data.through)&&data.since<=data.through;
}

function validEffect({effect:e,groups:{all,passed,deferred},pending,missing}){
  if(!e||![e.days,e.changedDays,e.improvedDays,e.worseDays,e.excludedDays].every(count))return false;
  const dates=e.days+e.excludedDays;
  if(e.days>all.days||dates<all.days||dates>all.days+pending+missing||((pending||missing)&&!e.excludedDays)||
    e.changedDays>Math.min(e.days,deferred.days)||e.days-e.changedDays>passed.days||
    e.changedDays+e.excludedDays<deferred.days||e.improvedDays+e.worseDays>e.changedDays)return false;
  const returns=[e.rawMeanBps,e.reviewedMeanBps,e.gapBps];
  if(!e.days)return returns.every(v=>v===null);
  // 평균 두 개와 차이를 각각 반올림하므로 1bp 오차가 생길 수 있다.
  if(!returns.every(Number.isSafeInteger)||Math.abs(e.reviewedMeanBps-e.rawMeanBps-e.gapBps)>1)return false;
  if((e.gapBps>0&&!e.improvedDays)||(e.gapBps<0&&!e.worseDays))return false;
  return e.changedDays>0||e.reviewedMeanBps===e.rawMeanBps;
}

function drawEffect(data){
  const e=data&&validEffect(data)?data.effect:null;
  $('forward-effect').hidden=!e;
  $('forward-effect-method').hidden=!e?.days;
  const gap=e?.days?rate(e.gapBps,true)+'p ('+(e.gapBps>0?'+':e.gapBps<0?'−':'')+Math.abs(e.gapBps)+'bp)':'';
  setText($('forward-effect-values'),!e?'':!e.days?'모든 초안을 같은 기간으로 비교할 수 있는 날짜가 없습니다.':
    '초안대로 매수 '+rate(e.rawMeanBps,true)+' · 검토 후 '+rate(e.reviewedMeanBps,true)+' · 차이 '+gap);
  setText($('forward-effect-counts'),!e?'':'비교 '+e.days+'일 · 제외 '+e.excludedDays+'일'+(e.changedDays?
    ' · 보류한 '+e.changedDays+'일 중 개선 '+e.improvedDays+'일 · 악화 '+e.worseDays+'일 · 동일 '+
      (e.changedDays-e.improvedDays-e.worseDays)+'일':e.days?' · 보류한 날 없음':''));
}

// 초안 전체의 사후 비교다. 위의 종목·검토 필터나 현재 계좌의 체결 기록을 섞지 않는다.
function drawForward(data,demo){
  const details=$('circuit-forward');
  if(!data)moveFocusFrom(details,$('circuit-title'));
  details.hidden=!data;
  paint(details,[data,demo],()=>{
    const body=$('forward-body'),rows=$('forward-groups');
    body.hidden=true;
    rows.replaceChildren();
    const valid=data&&validForward(data);
    drawEffect(valid?data:null);
    if(!valid){
      setText($('forward-summary'),'집계 확인 필요');
      setText($('forward-period'),'완료한 표본과 계산 기준이 확인된 뒤에 표시합니다.');
      return;
    }
    const n=data.groups.all.samples;
    setText($('forward-summary'),(demo?'데모 · ':'')+'완료 '+n+'건 · 대기 '+data.pending+'건 · 미확인 '+data.missing+'건');
    setText($('forward-period'),data.since?'초안일 '+data.since+' ~ '+data.through+' · 대기·미확인 건은 수익률 집계에서 제외합니다.':
      '기록된 매수 초안이 없습니다. 다음 장중 매수 초안부터 관찰합니다.');
    setText($('forward-method'),'다음 거래일 시가에 가상 1주를 매수하고 매수일에서 5거래일 뒤 시가에 매도한다고 가정합니다. '+
      '체결가 차이를 포함한 왕복 추정 비용은 '+rate(data.costBps)+'이며 각 비용은 원 단위로 올림합니다.');
    $('forward-subset').hidden=!data.groups.costWatch;
    for(const [key,title] of groups){
      if(!data.groups[key])continue;
      const g=data.groups[key],th=el('th',null,title);th.scope='row';
      const samples=add(el('td'),el('span',null,g.samples+'건'),el('span',null,g.days+'일'));
      const line=el('tr');line.dataset.group=key;
      rows.append(add(line,th,samples,el('td',null,g.samples?g.positive+'건':'—'),
        el('td',null,rate(g.meanBps,true)),el('td',null,rate(g.worstBps,true))));
    }
    body.hidden=false;
  });
}

function drawRepair(snap,link,now){
  const r=snap?.repair,linked=link==='online';
  setText($('repair-link-state'),known(links,link)?links[link]:'연결 중');
  const available=linked&&r&&known(repairs,r.state);
  // 화면이 연결돼 있어도 엔진 점검 시각이 뒤처지면 예전 '정상'·'복구'를 현재 상태로 표시하지 않는다.
  const lag=isTime(r?.checkedAt)&&isTime(snap?.now)&&ms(r.checkedAt)<=ms(snap.now)?
    Math.max(ms(snap.now),finite(now)?now:0)-ms(r.checkedAt):null;
  const delayed=available&&['healthy','waiting','repairing','verifying','recovered'].includes(r.state)&&
    (lag===null||lag>=20000);
  // 점검 직후 스트림이 끊겼을 때 주기 조회나 과거 체결을 복구 증거로 쓰지 않는다.
  const c=snap?.connection;
  const unconfirmed=available&&['healthy','recovered'].includes(r.state)&&
    (c?.quotes!=='stream'||!isTime(c.lastTickAt)||ms(c.lastTickAt)>ms(snap.now)||
      Math.max(ms(snap.now),finite(now)?now:0)-ms(c.lastTickAt)>=20000);
  const state=delayed?'delayed':unconfirmed?'unconfirmed':available?r.state:'unknown';
  const pending=state==='waiting'&&known(waitReasons,r.code);
  const label=delayed?'점검 시각 확인 필요':unconfirmed?'실시간 수신 재확인':
    pending?waitReasons[r.code]:available?repairs[state]:'확인 전';
  $('repair-state').dataset.state=state;
  setText($('repair-state'),label);
  setText($('repair-detail'),delayed?'최근 20초 내의 점검 결과를 확인할 수 없습니다.':
    unconfirmed?'마지막 점검 이후 실시간 수신 상태를 확인할 수 없습니다. 새 체결과 다음 점검을 기다립니다.':
    available?r.detail:!linked||!snap?'앱 연결 후 시세 수리 상태를 확인합니다.':'시세 수리 상태를 확인할 수 없습니다.');
  const alert=$('repair-alert'),show=['manual','blocked','repairing','verifying','delayed','unconfirmed'].includes(state)||
    pending||state==='waiting'&&c?.quotes==='stale';
  if(!show)moveFocusFrom(alert,$('h-limit'));
  alert.hidden=!show;
  setText(alert,'시세 수리기사 · '+label);
  $('repair-facts').hidden=!available;
  if(!available)return;
  const time=v=>!isTime(v)?'—':isTime(snap.now)&&kstDay(v)===kstDay(snap.now)?hms(v)+' KST':timestamp(v);
  facts($('repair-facts'),[
    ['최근 점검',time(r.checkedAt)],
    ['복구 시도',Number.isInteger(r.attempts)&&Number.isInteger(r.maxAttempts)?r.attempts+' / '+r.maxAttempts+'회':'—'],
    ['최근 시도',time(r.lastAttemptAt)],
    r.nextAt&&!delayed&&!unconfirmed?['다음 확인',time(r.nextAt)]:['최근 복구',time(r.recoveredAt)],
  ]);
}

function drawMap(row,demo){
  const label=row?outcome(row):'확인 전';
  setText($('circuit-source-title'),demo?'데모 초안':'Astra 초안');
  setText($('circuit-name'),row?(row.name||'종목')+' · '+row.symbol:'판단 대기');
  setText($('circuit-path'),row?sideText[row.modelAction]+' 초안 → '+caption(row):'초안 → 규칙 검토 → 결과');
  const verdict=(id,text,action,reason)=>$(id).replaceChildren(
    badge(text,sideTone[action]||'none'),el('p',null,reason||'근거 미확인'));
  verdict('circuit-source',row?sideText[row.modelAction]:'확인 전',row?.modelAction,row?row.modelReason:'종목별로 매수·매도·관망 의견을 냅니다.');
  $('circuit-checks').replaceChildren(...roles.map(([key,title,description])=>{
    const check=row?.checks.find(c=>c.key===key);
    const item=el('li');
    item.dataset.check=key;item.dataset.state=check?.state||'idle';
    return add(item,add(el('h3',null,typeof check?.label==='string'?check.label:title),el('span',null,reviewLabel[check?.state]||'대기')),
      el('p',null,check?check.detail||'검토 내역 미확인':description));
  }));
  const reason=typeof row?.reason==='string'&&row.reason.startsWith(label+' · ')?row.reason.slice(label.length+3):row?.reason;
  verdict('circuit-final',label,row?.action,row?reason:'검토가 끝나면 최종 의견과 그 이유를 표시합니다.');
  $('circuit-facts').hidden=!row;
  if(row)facts($('circuit-facts'),[
    ['5일 등락률',rate(row.trend5,true)],['20일 등락률',rate(row.trend20,true)],
    ['20일 일간 변동성',rate(row.vol20Bps)],['왕복 추정 비용',rate(row.costBps)],
  ]);
}

function drawComparison(list,selected,onSelect){
  const details=$('circuit-compare');
  details.hidden=!list.length;
  setText($('circuit-compare-title'),'종목별 검토표 · '+list.length+'종목');
  const rows=list.map(row=>({
    symbol:row.symbol,name:row.name,model:sideText[row.modelAction],result:outcome(row),
    states:roles.map(([key])=>row.checks.find(c=>c.key===key).state),
  }));
  const counts=roles.map((_,i)=>rows.filter(r=>r.states[i]==='hold').length);
  setText($('circuit-compare-counts'),'보류 사유 · 근거 '+counts[0]+' · 비용 '+counts[1]+' · 위험 '+counts[2]);
  setText($('circuit-warnings'),'비용 주의 '+list.filter(costWarning).length+'건');
  if(!details.open&&list.length)return;
  const table=$('circuit-rows'),active=document.activeElement?.dataset?.focusKey;
  if(active?.startsWith('circuit-')&&!rows.some(r=>'circuit-'+r.symbol===active))moveFocusFrom(table,$('circuit-title'));
  const rebuilt=paint(table,rows,node=>node.replaceChildren(...rows.map(row=>{
    const pick=button(null,'circuit-open',()=>onSelect(row.symbol));
    pick.dataset.focusKey='circuit-'+row.symbol;
    pick.setAttribute('aria-pressed',String(selected===row.symbol));
    add(pick,el('b',null,row.name),el('small',null,row.symbol));
    const th=add(el('th'),pick);th.scope='row';
    const cells=row.states.map(state=>{
      const td=el('td',null,reviewLabel[state]);td.dataset.state=state;return td;
    });
    return add(el('tr'),th,el('td',null,row.model),...cells,el('td',null,row.result));
  })));
  // 선택만 바뀌면 직전·현재 종목 두 곳만 갱신한다.
  if(!rebuilt&&table.dataset.selected!==selected){
    table.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
    table.querySelector('[data-focus-key="circuit-'+selected+'"]')?.setAttribute('aria-pressed','true');
  }
  table.dataset.selected=selected;
}

// 현 감시 목록과 해당 회차의 교집합만 집계한다. 과거 judgement는 사용하지 않는다.
const reasons={all:'모든 사유',evidence:'근거 보류',cost:'비용 보류',risk:'위험 보류',warn:'비용 주의',
  missing:'미평가 전체',quote:'미평가 · 시세 미확인',history:'미평가 · 일봉 부족',other:'미평가 · 사유 미확인'};
const missingKeys=['missing','quote','history','other'];
export function circuitSearch(rows,watch,filter='all',reason='all',query=''){
  const needle=query.trim().toLowerCase(),matches=values=>!needle||values.some(value=>String(value||'').toLowerCase().includes(needle));
  const symbols=new Set(rows.map(r=>r.symbol)),seen=new Set(),missing=[];
  const counts=Object.fromEntries(Object.keys(reasons).map(key=>[key,0]));
  const day=rows.length?kstDay(rows[0].at):null;
  for(const q of Array.isArray(watch)?watch:[]){
    if(!day||typeof q?.symbol!=='string'||!/^[0-9A-Z]{6}$/.test(q.symbol)||seen.has(q.symbol))continue;
    seen.add(q.symbol);
    if(symbols.has(q.symbol))continue;
    const bars=Array.isArray(q.bars)?q.bars:null;
    let complete=0;
    if(bars&&finite(q.price)&&q.price>0){
      for(let i=bars.length-1;i>=0&&complete<20;i--){
        if(bars[i]?.date<day&&bars[i].close>0)complete++;
      }
    }
    const key=!finite(q.price)||q.price<=0?'quote':bars&&complete<20?'history':'other';
    counts.missing++;counts[key]++;
    const note=key==='quote'?'현재 시세 미확인':key==='history'?'완료 일봉 20개 미만':'개별 사유 미확인';
    if((reason==='missing'||reason===key||needle&&filter==='all'&&reason==='all')&&matches([q.name,q.symbol,note]))
      missing.push([typeof q.name==='string'?q.name:'',q.symbol,note]);
  }
  const list=rows.filter(row=>{
    if(filter!=='all'&&category(row)!==filter)return false;
    counts.all++;
    let include=reason==='all';
    for(const check of row.checks){
      const key=check.state==='hold'?check.key:check.key==='cost'&&check.state==='warn'?'warn':null;
      if(key){counts[key]++;if(key===reason)include=true;}
    }
    return include&&(!needle||matches([row.symbol,row.name,row.reason,row.modelReason,...row.checks.map(c=>c.detail)]));
  });
  return {list,missing,counts,watched:seen.size,evaluated:seen.size-counts.missing};
}

export function initCircuit(ctx){
  let filter='all',symbol='',selection=null;
  const buttons=[...$('circuit-filters').querySelectorAll('button')];
  const select=$('circuit-list');
  const tools=$('circuit-tools'),summary=el('strong'),query=el('input'),reason=el('select'),found=el('span');
  const missing=el('div','circuit-missing'),items=el('ul');
  query.type='search';query.placeholder='종목명·코드·사유 검색';query.setAttribute('aria-label',query.placeholder);
  query.autocomplete='off';query.maxLength=120;
  items.tabIndex=0;items.setAttribute('aria-label','미평가 종목과 현재 자료 상태');
  reason.setAttribute('aria-label','보류 사유 또는 미평가 상태');
  found.setAttribute('role','status');
  const options=Object.entries(reasons).map(([key,label])=>{
    const option=el('option',null,label);option.value=key;reason.append(option);return option;
  });
  reason.value='all';query.value='';
  const reset=button('초기화','circuit-reset',()=>{
    filter='all';reason.value='all';query.value='';render(ctx.state.snap);query.focus();
  });
  add(missing,el('p',null,'미평가 종목은 이번 회차에 판단이 없습니다. 회차 한도나 자료 부족이 원인일 수 있습니다. 목록에는 현재 자료 상태를 표시하며, 실제 제외 사유는 확인되지 않았습니다.'),items);
  add(tools,add(el('div','circuit-search'),summary,reason,query,reset,found),missing);
  query.addEventListener('input',()=>render(ctx.state.snap));
  query.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.isComposing||event.repeat)return;
    if(selection)select.focus();
    else if(!missing.hidden)items.focus();
  });
  reason.addEventListener('change',()=>{
    if(missingKeys.includes(reason.value))filter='all';
    render(ctx.state.snap);
  });
  for(const b of buttons)b.addEventListener('click',()=>{
    filter=b.dataset.filter;
    if(filter==='all'||missingKeys.includes(reason.value))reason.value='all';
    render(ctx.state.snap);
  });
  select.addEventListener('change',()=>{symbol=select.value;render(ctx.state.snap);});
  $('circuit-compare').addEventListener('toggle',()=>{if($('circuit-compare').open)render(ctx.state.snap);});
  $('repair-alert').addEventListener('click',event=>{
    event.preventDefault();ctx.goTab('circuit');
    $('repair-title').focus();
    $('repair-title').scrollIntoView({block:'start'});
  });

  function drawProposal(snap){
    const p=proposalView(snap,selection,ctx.serverNow());
    $('circuit-proposal').dataset.state=p.state;
    setText($('circuit-proposal'),p.text);
  }

  function render(snap){
    const view=circuitView(snap,ctx.state.link);
    const counts=resultCounts(view.rows);
    const warnings=view.rows.filter(costWarning).length;
    setText($('circuit-link'),counts.all?'판단 회로 보기 · '+counts.all+'종목 중 보류 '+counts.deferred+'건'+
      (warnings?' · 비용 주의 '+warnings+'건':''):'판단 회로에서 근거·비용·위험 확인하기');
    drawRepair(snap,ctx.state.link,ctx.serverNow());
    drawForward(ctx.state.link==='online'?snap?.forward:null,snap?.mode==='demo');
    $('circuit-state').dataset.state=view.state;
    setText($('circuit-state'),view.detail);
    if(!counts.all){
      moveFocusFrom($('circuit-tools'),$('circuit-title'));
      moveFocusFrom($('circuit-compare'),$('circuit-title'));
      moveFocusFrom($('circuit-map'),$('circuit-title'));
    }
    $('circuit-map').hidden=view.state==='unsupported';
    $('circuit-tools').hidden=!counts.all;
    if(counts.all&&!counts[filter])filter='all';
    for(const b of buttons){
      const key=b.dataset.filter;
      if(!counts[key])moveFocusFrom(b,$('circuit-title'));
      b.disabled=!counts[key];
      b.setAttribute('aria-pressed',String(filter===key));
      setText(b,filters[key]+' '+counts[key]);
    }
    const result=circuitSearch(view.rows,snap?.watch,filter,reason.value,query.value);
    const {list,watched,evaluated}=result;
    setText(summary,watched?'감시 '+watched+' · 판단 '+evaluated+' · 미평가 '+result.counts.missing+
      (counts.all>evaluated?' · 목록 밖 판단 '+(counts.all-evaluated):''):'판단 '+counts.all+' · 감시 목록 미확인');
    for(const option of options)setText(option,reasons[option.value]+' '+result.counts[option.value]);
    const matches=[list.length?'판단 '+list.length+'종목':'',result.missing.length?'미평가 '+result.missing.length+'종목':''].filter(Boolean);
    setText(found,matches.join(' · ')||'일치하는 종목이 없습니다.');
    if(!result.missing.length)moveFocusFrom(missing,query);
    missing.hidden=!result.missing.length;
    paint(items,result.missing,node=>node.replaceChildren(...result.missing.map(([name,code,note])=>
      add(el('li'),el('b',null,(name||'종목')+' · '+code),el('span',null,note)))));
    if(!list.length)moveFocusFrom(select,query);
    select.disabled=!list.length;
    if(counts.all&&!list.length){
      moveFocusFrom($('circuit-map'),query);moveFocusFrom($('circuit-compare'),query);
      $('circuit-map').hidden=true;
    }
    selection=list.find(row=>row.symbol===symbol)||list.find(row=>category(row)==='deferred')||list[0]||null;
    if(selection)symbol=selection.symbol;
    const choices=list.map(r=>[r.symbol,(r.name||'종목')+' · '+r.symbol+' · '+caption(r)]);
    if(counts.all&&!list.length)choices.push(['','해당하는 판단 없음']);
    paint(select,choices,node=>node.replaceChildren(...choices.map(([code,label])=>{
      const option=el('option',null,label);
      option.value=code;
      return option;
    })));
    if(selection&&select.value!==symbol)select.value=symbol;
    paint($('circuit-map'),[selection,snap?.mode],()=>drawMap(selection,snap?.mode==='demo'));
    drawComparison(list,symbol,value=>{
      symbol=value;render(ctx.state.snap);
      $('circuit-name').focus();
      $('circuit-name').scrollIntoView({block:'start'});
    });
    drawProposal(snap);
  }

  return {render,tick(){
    if(ctx.state.tab==='circuit'&&selection)drawProposal(ctx.state.snap);
    if(ctx.state.tab==='circuit'||ctx.state.tab==='dashboard')drawRepair(ctx.state.snap,ctx.state.link,ctx.serverNow());
  }};
}
