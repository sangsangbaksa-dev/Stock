import {positionReview} from './position-review.js';
// 대시보드: 총자산, 지표 칸, 자산 추이, 보유 종목, 한도와 위험. 원본 home.js 의 판형과 그리기 방식을 따른다.
import {$,add,button,changeRatio,el,finite,hm,isCalendarDay,isSnapshotTime,kstDay,manwon,modeText,ms,paint,pct,plain,setText,share,signedWon,staleLabel,tone,when,won,dayLabel} from './dom.js';
import {chartColors,mountLineChart} from './site-chart.js';
import {createPasskey,passkeyMessage,usePasskey} from './webauthn.js';
import {orderStatus} from './records.js';
import {currentProposals} from './circuit.js';

const lossNames={daily:'일일 손실',weekly:'주간 손실',cumulative:'누적 손실'};

export function reviewSummary(snap){
  const r=snap?.diagnostics?.review;
  if(!r||!isSnapshotTime(r.at)||kstDay(r.at)!==r.day||kstDay(snap.now)!==r.day||
     ![r.held,r.checked,r.buy,r.sell,r.hold,r.peak].every(v=>Number.isSafeInteger(v)&&v>=0)||
     r.checked>r.held||r.peak>r.sell||r.buy+r.sell+r.hold===0)return '';
  const stopped=Object.keys(lossNames).filter(k=>snap.limits?.[k]?.stopped===true);
  const gate=stopped.length?' · '+stopped.map(k=>lossNames[k]).join('·')+' 기준으로 신규 매수 중단':'';
  return '최근 장중 판단 '+hm(r.at)+' · 보유 '+r.checked+'/'+r.held+'종목 검토 · 매수 '+r.buy+
    ' · 매도 '+r.sell+(r.peak?' (고점 기준 '+r.peak+')':'')+' · 관망 '+r.hold+gate;
}

// 원본을 보존하고, 전날 마지막 값으로 정확히 돌아온 자정 직후의 반복 급등만 표시에서 구분한다.
export function overnightSpikes(points){
  const excluded=new Set();
  for(let i=1;i<points.length;i++){
    const before=points[i-1],start=points[i];
    if(before.v<=0||start.v<before.v*1.5||start.v>before.v*2.1||
       kstDay(before.t)===kstDay(start.t)||hm(start.t)>'00:15'||ms(start.t)-ms(before.t)>1200000)continue;
    let end=i+1;
    while(points[end]?.v===start.v)end++;
    const after=points[end];
    if(end-i>=3&&after?.v===before.v&&ms(after.t)-ms(start.t)<=7200000){
      for(let j=i;j<end;j++)excluded.add(points[j]);
    }
    i=end-1;
  }
  return excluded;
}

const reservation=snap=>snap?.daily?.active?null:snap?.daily?.next;
export function canStartDaily(snap,now=ms(snap?.now)){
  if(snap?.connection?.quotes==='stale'||snap?.daily?.active)return false;
  const next=reservation(snap);
  if(!next)return snap?.daily?.canStart===true&&snap.daily.connected!==false;
  if(next.reserved!==false||next.canStart!==true||snap.daily.connected!==true||
     !isCalendarDay(next.day)||!isSnapshotTime(next.until)||!isSnapshotTime(snap.now))return false;
  const midnight=ms(next.day+'T00:00:00+09:00'),weekday=new Date(next.day).getUTCDay();
  return weekday>0&&weekday<6&&ms(next.until)===midnight+20*3600000&&ms(snap.now)>=midnight-4*3600000&&
    now>=ms(snap.now)&&now<midnight&&!snap.stop?.active&&!snap.lock;
}

// 기간 중 한 번 멈춘 뒤 손실액이 줄더라도 서버의 매수 중단 표시는 유지한다.
export function lossState(view){
  if(view?.stopped===true)return 'over';
  return view?.stopped===false&&Number.isSafeInteger(view.lossKrw)&&view.lossKrw>=0&&
    Number.isSafeInteger(view.limitKrw)&&view.lossKrw<view.limitKrw?'ok':'unknown';
}

// 서버의 단계 표시와 별개로 이 창에서 인증한 한 건만 구분한다.
function approvalText(ctx,snap){
  const flow=ctx.approval.current();
  if(!ctx.online())return '연결 끊김 · 상태 확인 필요';
  if(flow?.phase==='sending')return '전송 결과 확인 중';
  if(snap.stop?.active)return '긴급 정지';
  if(snap.lock)return '주문 잠김';
  if(!snap.account)return '계좌 확인 전';
  if(!snap.account.enrolled)return '패스키 미등록';
  if(flow?.phase==='auth')return '패스키 인증 중';
  if(flow?.phase==='review')return '회차 주문 검토 중';
  if(flow?.phase==='done')return '결과 확인';
  if(snap.daily?.active)return !snap.daily.connected?'당일 승인 · 승인 프로그램 미연결':
    snap.daily.ready?'자동주문 대상 확인 중':'당일 승인 · '+hm(snap.daily.until)+'까지';
  if(snap.daily?.next?.reserved)return snap.daily.next.day+' 예약 · 활성화 전';
  if(!snap.market?.phase)return '장 상태 확인 중';
  if(snap.market.phase!=='open')return '패스키 등록 완료 · 주문 시간 외';
  if(snap.connection?.quotes==='stale')return '시세 지연';
  const active=currentProposals(snap,ctx.state.link,ctx.serverNow());
  const ready=active.filter(p=>p.status==='ready').length;
  if(ready)return '인증 대기 '+ready+'건';
  if(active.some(p=>p.status==='blocked'))return '조건 미충족';
  return snap.analysis?.running?'분석 중':'대기 중인 제안 없음';
}

function orderText(snap){
  const mine=(snap.orders||[]).filter(o=>o.source==='app');
  const pending=mine.filter(o=>['sending','unconfirmed','accepted','open','partial'].includes(o.status));
  const order=pending.find(o=>o.status==='unconfirmed')||pending[0]||mine.find(o=>o.day===snap.market?.day);
  if(!order)return '오늘 주문 없음';
  const qty=['partial','partial-cancelled','filled'].includes(order.status)?(' '+plain(order.filled)+'/'+plain(order.shares)+'주'):'';
  return (order.name||order.symbol)+' '+(orderStatus[order.status]||'상태 확인 필요')+qty+(pending.length>1?' 외 '+(pending.length-1)+'건':'');
}

export function initDaily(ctx){
  const start=$('daily-start'),stop=$('daily-stop'),toggle=$('daily-intraday');
  let starting=false,stopping=false,pendingStart=null,pendingDay=null,choice=null,optOut=null;
  // 선택은 이 화면의 한 계좌·한 날짜·한 번의 승인 요청에만 사용한다.
  const scope=s=>JSON.stringify([s?.mode,s?.account?.mask,reservation(s)?.day,reservation(s)?.until||s?.daily?.until,
    s?.daily?.intradayDefault,s?.limits?.peakExitPolicy,s?.limits?.daily?.limitKrw]);
  // 구버전 서버는 새 옵션을 무시한다. 명시적으로 꺼진 상태를 확인한 경우에만 선택할 수 있다.
  const selectable=s=>(reservation(s)||s?.daily)?.intraday===false;
  toggle.checked=false;
  toggle.addEventListener('click',event=>{if(!event.isTrusted)event.preventDefault();});
  toggle.addEventListener('change',event=>{
    const snap=ctx.state.snap;
    if(event.isTrusted&&!toggle.disabled&&!starting&&!stopping&&ctx.online()&&
       canStartDaily(snap,ctx.serverNow())&&selectable(snap)&&snap?.account?.enrolled&&start.dataset.day===(reservation(snap)?.day||'')){
      choice=toggle.checked?scope(snap):null;
      optOut=toggle.checked?null:scope(snap);
    }
    drawDaily(snap);
  });
  function drawDaily(snap){
    const card=$('daily-card'),daily=snap?.daily,stale=snap?.connection?.quotes==='stale';
    const next=reservation(snap),reserved=next?.reserved===true;
    const available=canStartDaily(snap,ctx.serverNow());
    // 현재 확인·인증만 중단한다. 이미 제출한 인증 결과와 당일 승인에는 손대지 않는다.
    const changed=choice!==null&&(!ctx.online()||!available||!selectable(snap)||!snap?.account?.enrolled||scope(snap)!==choice);
    if(changed)choice=null;
    if(pendingStart&&!pendingStart.signal.aborted&&(changed||stale||pendingDay&&
      (!ctx.online()||!available||next?.day!==pendingDay))){
      pendingStart.abort();
      ctx.toast(stale?'시세 지연으로 자동주문 승인을 보류합니다. 새 시세와 조건을 확인하세요.':
        '승인 날짜나 계좌, 연결 상태가 바뀌었습니다. 승인 조건을 다시 확인하세요.','warn');
    }
    card.hidden=!daily||!snap.account?.enrolled;
    if(card.hidden){toggle.checked=false;toggle.disabled=true;return;}
    const {active,connected,ready,reason}=daily,live=snap.mode==='live';
    const mode=live?'실전':'가상',until=hm(daily.until);
    card.dataset.active=String(active||reserved);
    start.dataset.day=next?.day||'';
    start.hidden=active||reserved;
    start.disabled=starting||stopping||!ctx.online()||!available;
    const fixed=!!active||reserved;
    toggle.disabled=fixed||start.disabled||!selectable(snap);
    // 새 서버에서만 기본 선택한다. 사용자가 직접 끈 선택은 같은 계좌·거래일에 유지한다.
    if(!toggle.disabled && daily.intradayDefault===true && optOut!==scope(snap))choice=scope(snap);
    toggle.checked=fixed?(next||daily).intraday===true:choice!==null;
    const confirmed=toggle.checked?(reserved?'단타 허용 예약됨':'단타 허용 중'):
      selectable(snap)?'단타 미허용':'단타 허용 여부 미확인';
    const draft=!selectable(snap)?'단타 지원 미확인 · 선택 불가':
      toggle.checked?(starting?'단타 포함 · 승인 확인 중':daily.intradayDefault?'기본 허용 · 승인 전':'선택됨 · 승인 전'):'꺼짐';
    setText($('daily-intraday-status'),fixed?(ctx.online()?'':'마지막 수신 · ')+confirmed:draft);
    stop.hidden=!active&&!reserved;stop.disabled=stopping;
    setText(stop,reserved?(stopping?'예약 취소 중…':'사전 승인 예약 취소'):(stopping?'중지 요청 중…':'자동주문 중지'));
    if(next){
      setText($('daily-title'),next.day+' '+mode+' 자동주문 · '+snap.account.mask);
      setText($('daily-state'),(!ctx.online()?'앱 연결 끊김 · 상태 확인 필요':
        (reserved?'예약됨 · 활성화 전':starting?'사전 승인 확인 중':'사전 승인 대기')+
        (connected?' · 승인 프로그램 연결됨':' · 승인 프로그램 미연결')));
      setText($('daily-scope'),(live?'실제 돈이 움직입니다.':'가상계좌 전용입니다.')+
        ' 한국 시간 07:30부터 08:00 전까지 거래일·계좌·승인 프로그램을 확인하지 못하면 예약이 만료됩니다. 활성화 후 그날 20:00 전까지 새 15분 정기 분석부터 자동으로 매수·매도합니다.');
      const note=!ctx.online()?'연결 후 예약 상태를 확인하세요.':stale?'시세 지연 · 새 시세를 기다립니다.':
        !connected?'승인 프로그램 연결이 필요합니다.':modeText(snap.mode,next.reason)||
        (reserved?'창을 닫아도 서버가 실행 중이면 예약이 유지됩니다.':'오늘 20:00부터 자정 전까지 패스키로 사전 승인합니다.');
      setText($('daily-note'),note+' 서버가 종료되거나 재시작하면 예약이 사라집니다. 긴급 정지 시에도 해제됩니다.');
      setText(start,starting?'승인 확인 중…':'내일 '+mode+' 사전 승인 · 패스키');
      return;
    }
    setText($('daily-title'),'오늘 '+mode+' 자동주문 · '+snap.account.mask);
    setText($('daily-state'),!ctx.online()?'앱 연결 끊김 · 상태 확인 필요':
      (active?until+'까지 승인됨':starting?'승인 확인 중':'승인 대기')+
      (connected?' · 승인 프로그램 연결됨':' · 승인 프로그램 미연결'));
    setText($('daily-scope'),(live?'실제 돈이 움직입니다.':'가상계좌 전용입니다.')+' 인증 후 15분마다 새로 분석한 국내 현물 주식을 SOR 지정가로 매수·매도합니다.'+
      (snap.limits?.peakExitPolicy?' 고점 대비 손절·익절 적용 · 권장 보유 5시간~2주.':live?' 기존 서버 실행 중 · 새 매도 규칙 미적용.':''));
    setText($('daily-note'),!ctx.online()?'창의 연결이 끊겨도 이미 승인한 자동주문은 계속될 수 있습니다.':
      stale?(active?'시세 지연 중에도 기존 승인은 유지됩니다. 시세가 회복되면 자동주문이 계속될 수 있습니다.':
        '시세 지연으로 새 자동주문 승인을 보류합니다. 새 시세와 조건을 확인하세요.'):
      active?(!connected?'프로그램이 다시 연결되면 자동으로 이어집니다.':ready?'이번 정기 회차는 자동주문 대상입니다.':'오늘 새 정기 회차에만 적용됩니다.')+
        (live?' 자동주문 중지 후에도 5분 초과 앱 주문은 잔량 취소 대상입니다.':' 데모 가상계좌의 체결은 기록에서 확인하세요.'):
      modeText(snap.mode,reason)||(!connected?'승인 프로그램이 연결돼야 주문을 보낼 수 있습니다.':'패스키 한 번으로 오늘 '+until+'까지 승인합니다. 서버 재시작 또는 긴급 정지 시 종료됩니다.'));
    setText(start,starting?'승인 확인 중…':'오늘 '+mode+' 자동주문 시작 · 패스키');
  }
  start.addEventListener('click',async event=>{
    if(!event.isTrusted||start.disabled||start.hidden||!document.hasFocus()||document.hidden||ctx.approval.current())return;
    const snap=ctx.state.snap,next=reservation(snap);
    if(!canStartDaily(snap,ctx.serverNow())||start.dataset.day!==(next?.day||'')||!ctx.online()||
       !snap.account?.enrolled||!['demo','live'].includes(snap.mode))return;
    const {account,limits:l,daily}=snap,live=snap.mode==='live',mode=live?'실전':'가상';
    const intraday=choice!==null;
    if(toggle.checked!==intraday||intraday&&(toggle.disabled||!selectable(snap)||choice!==scope(snap))){
      choice=null;drawDaily(snap);ctx.toast('단타 허용 여부와 승인 조건을 다시 확인하세요.','warn');return;
    }
    const date=next?next.day:'오늘',until=next?.until||daily.until;
    const timing=next?next.day+' 하루만 승인합니다. 한국 시간 07:30부터 08:00 전까지 거래일·당일 계좌 조회·승인 프로그램 연결을 확인하지 못하면 예약이 만료됩니다. 활성화 후 그날 20:00 전까지 새 15분 정기 분석에만 적용합니다. 지금 주문이 전송되지는 않습니다.':
      '오늘 '+hm(until)+'(한국 시간)까지 인증 후 시작하는 15분 정기 분석에만 적용합니다.';
    pendingStart=new AbortController();
    pendingDay=next?.day||null;
    const {signal}=pendingStart;
    const sameScope=()=>{
      const s=ctx.state.snap,current=reservation(s);
      return !signal.aborted&&ctx.online()&&!document.hidden&&canStartDaily(s,ctx.serverNow())&&
        toggle.checked===intraday&&(!intraday||selectable(s)&&choice===scope(s))&&
        current?.day===next?.day&&(current?.until||s.daily.until)===until&&s.mode===snap.mode&&
        s.account?.enrolled&&s.account.mask===account.mask&&!s.stop.active&&!s.lock&&!ctx.approval.current();
    };
    starting=true;drawDaily(snap);
    let id,verified=false;
    try{
      const confirmed=await ctx.ask({
        title:date+' '+mode+' 자동주문을 '+(next?'사전 승인':'승인')+'할까요?',
        text:(live?'한국투자증권 실계좌 ':'데모 가상계좌 ')+account.mask+(live?'에서 실제 돈이 움직입니다.':'에서만 작동합니다.')+
          (intraday?'\n\n단타 허용 · 같은 종목의 당일 매수 체결분에서 당일 매도 체결분을 뺀 수량까지만 당일 매도할 수 있습니다. 매도 후 당일 재매수는 금지됩니다. 장 마감 자동 청산은 없으며 보유가 이어질 수 있습니다. 잦은 거래로 수수료·세금 등 비용과 손실이 커질 수 있습니다.':'\n\n단타 미허용 · 같은 종목을 당일 매수한 뒤 매도하거나 매도한 뒤 재매수하지 않습니다.')+
          '\n\n'+timing+' Astra가 정하고 위험 검사를 통과한 국내 현물 주식을 SOR 지정가로 매수·매도합니다. 미체결 종목은 제외하고 미체결 매수 잔액과 예상 비용을 한도에 포함합니다. 직전 주문 응답 후 최소 11초 간격을 두며 매번 다시 묻지 않습니다.'+
          (l.peakExitPolicy?'\n보유 목표는 5시간~2주입니다. 시간만으로 강제 매도하지 않습니다. Astra가 관망해도 관측 고점 대비 하락이 손절·익절 조건에 맞으면 매도 가능 수량까지 매도합니다.'+
            (intraday?' 당일 매수분도 허용 수량 안에서 5시간 전에 매도할 수 있습니다.':' 당일 매수 종목은 제외합니다.'):'')+
          (!next&&l.daily.previousLimitKrw?'\n이전 일일 한도로 중단된 매수는 인증 후 손실을 다시 조회해 새 기준 미만일 때만 잠금을 해제합니다.':'')+
          '\n\n원금 '+won(l.capitalKrw)+' · 종목 '+won(l.perStockKrw)+(l.singleShareKrw?' (고가주 신규 1주 최대 '+won(l.singleShareKrw)+')':'')+' · 업종 '+won(l.perSectorKrw)+(l.adaptiveCash?' · 매도 체결 후 국내 등락률·시장 폭·나스닥에 따라 현금 목표 5~50%':'')+
          '\n신규 매수 중단 기준은 일 손실 '+won(l.daily.limitKrw)+', 주 '+won(l.weekly.limitKrw)+', 누적 '+won(l.cumulative.limitKrw)+'입니다. 자동 청산은 없으며 손실이 이 금액을 넘을 수 있습니다.'+
          (next?'\n\n예약은 실행 중인 서버 메모리에만 남습니다. 서버 종료·재시작이나 긴급 정지 시 해제됩니다. 활성화 전에는 예약을 취소할 수 있습니다.':
            '\n\n승인 프로그램이 다시 연결되면 자동으로 이어집니다. 서버 재시작 또는 정지 시 승인이 끝납니다.')+
          (live?' 접수된 앱 주문은 5분을 초과하면 미체결 잔량 취소를 시도합니다. 긴급 정지 중에는 자동 취소도 중지됩니다.':
            ' 데모는 가상계좌에서만 작동하며 실전의 미체결 잔량 취소 기능은 적용되지 않습니다.'),
        ok:mode+(next?' 사전 승인':' 자동주문')+' 패스키 인증',signal,
      });
      if(!confirmed)return;
      if(!sameScope()){ctx.toast('승인 조건이 바뀌었습니다. 다시 확인하세요.','warn');return;}
      const payload=next?{day:next.day}:{};
      if(intraday)payload.intraday=true;
      const challenge=await ctx.run('daily.options',payload);
      if(!challenge.ok)return;
      id=challenge.result.id;
      if(signal.aborted)return;
      if(!id||!sameScope()){ctx.toast('승인 정보를 다시 확인하세요.','warn');return;}
      const response=await usePasskey(challenge.result.options,signal);
      if(signal.aborted)return;
      if(!sameScope()){ctx.toast('승인 조건이 바뀌어 인증 결과를 보내지 않았습니다.','warn');return;}
      pendingStart=null;
      const result=await ctx.run('daily.verify',{id,response},{success:next?
        date+' '+mode+' 자동주문을 예약했습니다. 당일 조건 확인 후 활성화됩니다.':
        '오늘 '+hm(until)+'까지 '+mode+' 자동주문을 승인했습니다.'});
      verified=result.ok;
      if(result.error?.code==='network')ctx.toast('승인 결과를 받지 못했습니다. 연결이 돌아오면 '+date+' 자동주문 상태를 확인하세요.','warn');
    }catch(error){
      if(!signal.aborted)ctx.toast(passkeyMessage(error),'error');
    }finally{
      pendingStart=null;pendingDay=null;choice=null;
      if(id&&!verified)await ctx.run('daily.cancel',{id},{quiet:true});
      starting=false;drawDaily(ctx.state.snap);
    }
  });
  stop.addEventListener('click',async event=>{
    if(!event.isTrusted||stopping||stop.hidden)return;
    const next=reservation(ctx.state.snap);
    stopping=true;drawDaily(ctx.state.snap);
    try{
      const result=await ctx.run('daily.cancel',{},{success:next?.reserved?
        next.day+' 자동주문 사전 승인을 취소했습니다.':ctx.state.snap?.mode==='demo'?
        '새 가상 자동주문을 중지했습니다. 이미 접수된 가상 주문은 기록에서 확인하세요.':'새 자동주문을 중지했습니다. 기존 앱 주문의 5분 초과 잔량 취소는 유지됩니다.'});
      if(!result.ok)ctx.toast(next?.reserved?'예약 취소 여부를 확인하지 못했습니다. 예약 상태를 다시 확인하세요.':
        '중지 여부를 확인하지 못했습니다. 자동주문이 계속될 수 있습니다.','warn');
    }finally{stopping=false;drawDaily(ctx.state.snap);}
  });
  return drawDaily;
}

export function initDashboard(ctx){
  const prefs=ctx.state.prefs;
  prefs.days??=0;prefs.sort??='value';
  const chart=mountLineChart($('h-equity-chart'),{tooltip:$('h-equity-tip'),format:v=>manwon(v),label:t=>when(t)+' KST'});
  let chartSig='', showRaw=false;

  function choice(attr,key,redraw){
    const all=[...document.querySelectorAll('[data-'+attr+']')];
    const show=()=>{for(const b of all)b.setAttribute('aria-pressed',String(b.dataset[attr]===String(prefs[key])));};
    for(const b of all)b.addEventListener('click',()=>{prefs[key]=key==='days'?Number(b.dataset[attr]):b.dataset[attr];ctx.savePrefs();show();redraw();});
    show();
  }
  choice('days','days',()=>drawChart(ctx.state.snap));
  choice('sort','sort',()=>drawHoldings(ctx.state.snap));
  $('h-limit-more').addEventListener('click',e=>{e.preventDefault();$('h-risk-title').focus();$('h-risk-title').scrollIntoView({block:'start'});});

  const progress=el('div','h-progress');
  progress.setAttribute('role','status');
  const approval=el('a'),orders=el('a');
  approval.href='#orders';orders.href='#records';
  add(progress,approval,orders);
  $('h-status').append(progress);
  function drawProgress(){
    const snap=ctx.state.snap;
    progress.hidden=!snap;
    if(!snap)return;
    setText(approval,'승인 · '+approvalText(ctx,snap));
    setText(orders,'앱 주문 · '+(ctx.online()?orderText(snap):'연결 확인 필요'));
    orders.classList.toggle('is-unknown',snap.orders?.some(o=>o.source==='app'&&o.status==='unconfirmed')===true);
  }
  ctx.approval.onChange(drawProgress);

  let enrollNote='';
  function noteEnroll(text){
    enrollNote=text||'';
    const n=$('enroll-note');
    if(n){n.textContent=enrollNote;n.hidden=!enrollNote;}
  }
  async function enroll(b){
    b.disabled=true;
    noteEnroll('');
    try{
      const options=await ctx.run('enroll.options',{});
      if(!options.ok){noteEnroll(options.error?.message);return;}
      let response;
      try{response=await createPasskey(options.result);}catch(e){
        ctx.toast(passkeyMessage(e),'error');
        const logged=await ctx.run('enroll.failed',{reason:e?.code==='unsupported'?'unsupported':e?.name},{quiet:true});
        noteEnroll(logged.result?.message||passkeyMessage(e));
        return;
      }
      noteEnroll('PIN 확인 완료. 계좌를 조회하고 저장하는 중이에요…');
      const saved=await ctx.run('enroll.verify',{response},{success:'패스키를 등록하고 계좌 조회를 확인했어요. 주문은 전송하지 않았습니다.'});
      noteEnroll(saved.ok?'':saved.error?.message);
    }finally{b.disabled=false;}
  }

  function drawEnroll(snap){
    const card=$('enroll-card'),account=snap?.account;
    card.hidden=!account||account.enrolled!==false;
    if(card.hidden)return;
    paint(card,{mask:account.mask,mode:snap.mode},node=>{
      const head=el('div','enroll-head');
      const h=el('h2',null,'이 PC에 패스키를 등록해 주세요');h.id='enroll-title';
      add(head,el('p','enroll-eyebrow','시작하기 · 한 번만'),h,el('p',null,(snap.mode==='demo'?'가상계좌 ':'실계좌 ')+account.mask+' 주문을 승인할 본인 확인 수단이에요. Vercel 사이트의 패스키와는 별개입니다.'));
      const list=el('ol','enroll-steps');
      for(const [title,text] of [
        ['Windows 보안 창이 열려요','얼굴·지문·PIN(Windows Hello)으로 이 PC 전용 패스키를 만듭니다. 비밀번호는 앱에 저장되지 않아요.'],
        snap.mode==='demo'?['데모 가상계좌를 확인해요','가상계좌용 패스키를 등록합니다. 실제 증권사 계좌는 조회하지 않습니다.']:
          ['증권사 계좌를 조회해 확인해요','등록할 때 한국투자증권 잔고 조회가 성공해야 완료됩니다.'],
        ['등록만으로는 주문이 없어요','패스키로 한 회차만 승인하거나 대시보드에서 오늘의 자동주문을 승인할 수 있습니다.'],
      ]){const li=el('li');add(li,el('b',null,title),el('span',null,text));list.append(li);}
      const go=button('패스키 등록','site-btn enroll-go',()=>enroll(go));go.dataset.focusKey='enroll';
      const note=el('p','enroll-note',enrollNote);note.id='enroll-note';note.setAttribute('role','status');note.hidden=!enrollNote;
      node.replaceChildren(head,list,go,note);
    });
  }

  const drawDaily=initDaily(ctx);

  function drawDiagnostics(snap){
    const panel=$('desk-watch'),report=snap?.diagnostics;
    if(!panel)return;
    panel.hidden=!report;
    if(!report)return;
    const issues=report.active||[],recent=report.lastResolved;
    const stale=!ctx.online()||report.failed||!report.checkedAt||ctx.serverNow()-ms(report.checkedAt)>30000;
    panel.dataset.state=issues[0]?.level||(stale?'warn':'ok');
    setText($('desk-watch-state'),issues.length?'이상 감시 · '+issues.length+'건 확인 필요':stale?'이상 감시 · 확인 대기':'이상 감시 · 감지된 이상 없음');
    setText($('desk-watch-time'),(stale?'마지막 점검 ':'점검 ')+(report.checkedAt?hm(report.checkedAt)+' KST':'—')+
      (stale?' · 최신 상태 확인 필요':issues.length?' · 의사 에이전트 진단':' · 의사 에이전트 대기'));
    const summary=$('desk-review');
    if(summary){
      const text=stale?'':reviewSummary(snap);
      summary.hidden=!text;
      setText(summary,text);
    }
    paint($('desk-diagnosis'),[issues,recent,stale],node=>{
      node.replaceChildren();
      for(const issue of issues){
        const article=el('article');
        add(article,el('b',null,issue.title+' · '+hm(issue.at)+(issue.confirming?' · 정상 지속 여부 확인 중':'')),
          el('p',null,issue.reason+' '+issue.advice));
        node.append(article);
      }
      if(issues.length)node.append(el('p',null,'진단은 읽기 전용입니다. 주문이나 승인 상태를 바꾸지 않습니다.'));
      if(recent)node.append(el('p',null,'최근 정상 확인 · '+recent.title+' · '+when(recent.at,ctx.today())));
    });
  }

  function drawHero(snap){
    const p=snap?.portfolio,limits=snap?.limits,demo=snap?.mode==='demo';
    const status=staleLabel(snap,ctx.state.link);
    setText($('h-total-kind'),(demo?'· 데모 가상계좌':'· 한국투자증권 계좌 · 예수금 + 주식')+(status?' · '+status:''));
    setText($('h-total'),won(p?.totalAssetKrw));
    const rate=evalRate(p);
    setText($('h-return'),pct(rate));$('h-return').dataset.tone=tone(rate);
    setText($('h-total-path'),p?'평가손익 '+signedWon(p.evalPnlKrw):'평가손익 —');
    $('h-single-note').hidden=$('h-single-risk').hidden=!limits?.singleShareKrw;
    setText($('h-live-limits'),limits?.daily?'손실 일 '+won(limits.daily.limitKrw)+' / 주 '+won(limits.weekly?.limitKrw)+
      ' / 누적 '+won(limits.cumulative?.limitKrw):'손실 한도 확인 중');
    const comparison=snap?.benchmark, line=$('h-benchmark');
    line.hidden=!comparison;
    if(comparison){
      const {account,market,gap,price,day,at}=comparison;
      for(const [id,value] of [['h-net',account],['h-kospi',market],['h-gap',gap]]){
        const field=$(id);
        setText(field,finite(value)?pct(value)+(id==='h-gap'?'p':''):'—');
        field.dataset.tone=tone(value);
      }
      line.title='2026년 12월 29일 기준 · 계좌 1,000만 원 대비 총자산 변동률(입출금 포함) · 코스피 시가 5,181.18 대비\n'+
        (day?'네이버 증권 · '+day+' 코스피 '+price.toFixed(2)+' · 조회 '+when(at,ctx.today())+' KST':'코스피 조회 대기');
    }
    const daily=limits?.daily,loss=daily?.lossKrw;
    const day=$('h-day');
    setText(day,finite(loss)?(loss>0?won(loss):'0원'):'확인 전');
    day.dataset.tone=finite(loss)&&loss>0?'down':'flat';
    setText($('h-day-note'),!daily?'일 한도 —':(status?'마지막 기준 · ':'')+'일 한도 '+won(daily.limitKrw)+
      (daily.previousLimitKrw?' · 이전 한도 도달 · 재인증 대기':daily.stopped?' 도달 · 신규 매수 중단':lossState(daily)==='ok'?' 중 '+share(loss/daily.limitKrw)+' 사용':' · 사용액 확인 필요'));
    const at=snap?.connection?.accountAt;
    setText($('h-asof'),at?(status?'마지막 ':'')+'계좌 조회 '+when(at,ctx.today())+' KST':'계좌 조회 시각 —');

    const empty=$('h-empty-account');
    empty.hidden=!!p;
    if(!p)paint(empty,{e:snap?.connection?.error,has:!!snap,online:ctx.online(),demo},node=>{
      const b=button('계좌 새로고침','site-btn is-ghost',()=>ctx.run('refresh',{},{button:b}));
      b.disabled=!ctx.online();b.dataset.focusKey='refresh';
      node.replaceChildren(el('span',null,!snap?'앱 서버에서 첫 상태를 받는 중이에요. ':demo?'데모 가상계좌 조회를 기다리고 있어요. ':
        '아직 증권사 계좌를 조회하지 못했어요. 값이 없으면 비워 둡니다. '),...(snap?[b]:[]));
    });

    setText($('k-pnl'),signedWon(p?.evalPnlKrw));$('k-pnl').dataset.tone=tone(p?.evalPnlKrw);
    setText($('k-pnl-sub'),'수익률 '+pct(rate));
    setText($('k-deposit'),won(p?.depositKrw));
    setText($('k-orderable'),won(p?.orderableKrw));
    setText($('k-stock'),won(p?.stockValueKrw));
    setText($('k-stock-sub'),p?'보유 '+p.holdings.length+'종목':'보유 —');
    setText($('k-realized'),signedWon(p?.realizedTodayKrw));$('k-realized').dataset.tone=tone(p?.realizedTodayKrw);
    setText($('k-invested'),won(limits?.investedKrw));
    const reserved=limits?.reservedBuyKrw>0?' · 미체결 매수 '+won(limits.reservedBuyKrw)+' 포함':'';
    setText($('k-invested-sub'),limits?(finite(limits.investedKrw)?'원금 '+manwon(limits.capitalKrw)+'원의 '+share(limits.investedKrw/limits.capitalKrw)+reserved+(limits.cashPlan?(limits.cashPlan.percent?' · 현금 목표 '+limits.cashPlan.percent+'%':' · 현금 목표 확인 중'):''):'원금 한도 '+manwon(limits.capitalKrw)+'원'):'원금 한도 —');
  }

  function drawStatus(snap){
    const limits=snap?.limits,box=$('h-status');
    let text='한도 확인 전 — 확인 못 한 값은 통과로 치지 않아요',state='unknown';
    if(limits){
      const hit=Object.keys(lossNames).filter(k=>lossState(limits[k])==='over');
      const unknown=Object.keys(lossNames).filter(k=>lossState(limits[k])==='unknown');
      if(hit.length){state='over';text=hit.map(k=>lossNames[k]+(limits[k].previousLimitKrw?' 이전 한도':' 한도')).join('·')+' 도달 — 신규 매수를 중단했어요';}
      else if(unknown.length===0){state='ok';text='일·주·누적 손실 한도 안이에요';}
    }
    if(snap?.stop?.active){text='긴급 정지 중 — 새 주문이 모두 차단돼요'+(state==='over'?' · '+text:'');state='over';}
    if(snap&&!ctx.online()){
      text='연결 후 한도와 정지 상태를 다시 확인하세요.'+(snap.stop?.active?' 마지막 수신 시 긴급 정지 상태였습니다.':
        state==='over'?' 마지막 수신 시 손실 한도에 도달했습니다.':'');
      if(state!=='over')state='unknown';
    }else if(snap?.connection?.quotes==='stale'&&state==='ok'){
      state='unknown';text='시세 지연 · 새 시세가 들어오면 손실 한도를 다시 확인하세요.';
    }
    box.dataset.state=state;setText($('h-limit'),text);
  }

  function drawChart(snap){
    const all=(snap?.equity||[]).filter(p=>finite(p.totalKrw)&&Number.isFinite(ms(p.at))).map(p=>({t:new Date(ms(p.at)).toISOString(),v:p.totalKrw}));
    let points=all;
    if(prefs.days){const keep=new Set([...new Set(all.map(p=>kstDay(p.t)))].slice(-prefs.days));points=all.filter(p=>keep.has(kstDay(p.t)));}
    const spikes=overnightSpikes(all);
    const omitted=points.filter(p=>spikes.has(p)).length;
    if(omitted&&!showRaw)points=points.filter(p=>!spikes.has(p));
    const sig=[prefs.days,points.length,points.at(-1)?.t,points.at(-1)?.v,showRaw,omitted].join('|');
    if(sig===chartSig)return;
    chartSig=sig;
    const first=points[0],last=points.at(-1),up=last&&first&&last.v>=first.v;
    chart.set({series:[{name:'총자산',points,color:chartColors.ORANGE,width:2,fill:up?'rgba(228,87,42,.16)':'rgba(47,98,217,.12)'}],
      ref:first?{v:first.v,label:'기간 시작 '+manwon(first.v)}:null,
      empty:points.length?'계좌 기록이 두 번 이상 쌓이면 그래프를 그려요':'아직 계좌 기록이 없어요'});
    const line=$('h-period');line.replaceChildren();
    if(points.length>1){
      const diff=last.v-first.v,sessions=new Set(points.map(p=>kstDay(p.t))).size;
      const b=el('b',null,signedWon(diff)+' ('+pct(first.v?diff/first.v:null)+')');b.dataset.tone=tone(diff);
      add(line,el('span',null,prefs.days?'최근 '+sessions+'거래일':'전체 '+sessions+'거래일'),b,el('small',null,dayLabel(kstDay(first.t))+' 첫 기록 대비 · 마지막 '+won(last.v)));
    }else line.append(el('span',null,'기간 변화 —'));
    if(omitted){
      add(line,el('span',null,'자정 무렵 일시 급등 '+omitted+'건 '+(showRaw?'포함':'제외')),
        button(showRaw?'급등 구간 제외':'원본 보기','site-btn is-ghost',()=>{
          showRaw=!showRaw;
          drawChart(ctx.state.snap);
        }));
    }
    $('h-equity-chart').setAttribute('aria-label','계좌 총자산 추이'+(last?' 마지막 '+won(last.v):''));
  }

  function sparkline(values){
    const c=el('canvas','h-spark');c.setAttribute('aria-hidden','true');
    const g=c.getContext('2d');c.width=240;c.height=68;
    if(values.length<2||!g)return c;
    g.scale(2,2);
    const lo=Math.min(...values),hi=Math.max(...values),move=values.at(-1)-values[0];
    const color=move>0?chartColors.UP:move<0?chartColors.DOWN:chartColors.INK;
    const x=i=>2+i/(values.length-1)*116,y=v=>3+(1-(v-lo)/(hi-lo||1))*28;
    g.strokeStyle=color;g.lineWidth=1.3;g.lineJoin='round';g.beginPath();
    values.forEach((v,i)=>i?g.lineTo(x(i),y(v)):g.moveTo(x(i),y(v)));g.stroke();
    g.fillStyle=color;g.beginPath();g.arc(x(values.length-1),y(values.at(-1)),2.2,0,Math.PI*2);g.fill();
    return c;
  }

  function drawHoldings(snap){
    const p=snap?.portfolio,limits=snap?.limits,body=$('h-rows');
    const watch=new Map((snap?.watch||[]).map(q=>[q.symbol,q]));
    const list=(p?.holdings||[]).map(h=>{
      const q=watch.get(h.symbol),bars=(q?.bars||[]).slice(-19).map(b=>b.close);
      if(finite(h.price)&&bars.length)bars.push(h.price);
      return {h,bars,review:positionReview(q,h,ctx.today()),ratio:q?changeRatio(q):null,change:q?.change};
    });
    const order={value:x=>x.h.valueKrw,pl:x=>x.h.pnlKrw,day:x=>x.ratio??-Infinity};
    list.sort((a,b)=>(order[prefs.sort](b)??-Infinity)-(order[prefs.sort](a)??-Infinity));
    for(const th of document.querySelectorAll('.h-holdings [data-col]')){if(th.dataset.col===prefs.sort)th.setAttribute('aria-sort','descending');else th.removeAttribute('aria-sort');}
    setText($('h-holdings-count'),list.length);
    paint(body,{list:list.map(x=>[x.h,x.bars,x.ratio,x.review]),per:limits?.perStockKrw,has:!!p},node=>{
      node.replaceChildren();
      const cell=(cls,text,label)=>{const td=el('td',cls,text);if(label)td.dataset.label=label;return td;};
      for(const {h,bars,ratio,change,review} of list){
        const tr=el('tr');
        const th=el('th');th.scope='row';
        const a=el('a','h-name');a.href='#chart';a.dataset.focusKey='h-'+h.symbol;
        add(a,el('b',null,h.name),el('small',null,h.symbol+(h.sector?' · '+h.sector:'')));
        a.addEventListener('click',e=>{e.preventDefault();ctx.stocks.select(h.symbol);ctx.goTab('chart');});
        const signal=el('small',null,review);
        signal.title='완료 일봉과 평가손익 기반 참고 지표 · 주문과 무관';
        a.append(signal);
        const exit=h.exitReview;
        if(exit){
          const detail=el('small',null,(limits?.peakExitPolicy?'':'모의 ')+exit.signal+' · 최고 '+pct(exit.peakBps/10000)+' · 하락 '+(exit.dropBps/100).toFixed(2)+'%p');
          detail.title='평단 기준 · '+when(exit.since,ctx.today())+'부터 관측한 최고 수익률 대비 하락폭'+
            (limits?.peakExitPolicy?' · 매도 조건과 위험 검사를 다시 확인한 후 승인 범위에서만 주문':' · 모의 검토');
          detail.style.whiteSpace='normal';
          a.append(detail);
          if([0,1,2].includes(h.holdingStage))a.append(el('small',null,
            ['체결 확인 후 5시간 미만','목표 보유 구간 · 5시간~2주','2주 경과 · 보유 근거 재검토'][h.holdingStage]));
        }
        th.append(a);
        const spark=cell('c-spark');spark.append(sparkline(bars));
        const units=cell('c-units',plain(h.shares)+'주');
        if(finite(h.sellable)&&h.sellable<h.shares)units.append(el('small','sellable','매도 가능 '+plain(h.sellable)));
        const day=cell('c-day',null,'전일'),rate=el('b',null,pct(ratio)),diff=el('small',null,finite(change)?signedWon(change):'—');
        rate.dataset.tone=tone(ratio);diff.dataset.tone=tone(change);add(day,rate,diff);
        const weight=cell('c-weight',null,'한도'),bar=el('span','h-bar'),fill=el('i');
        const use=limits?.perStockKrw&&finite(h.valueKrw)?h.valueKrw/(h.stockLimitKrw??limits.perStockKrw):null;
        fill.style.width=Math.min(100,(use??0)*100)+'%';if(use>1+1e-9)bar.dataset.over='true';bar.append(fill);
        add(weight,bar,el('span',null,share(use)));weight.title='종목당 한도 대비 사용률';
        const pnlRate=finite(h.pnlKrw)&&h.avgPrice*h.shares>0?h.pnlKrw/(h.avgPrice*h.shares):null;
        const pl=cell('c-pl');pl.dataset.tone=tone(h.pnlKrw);add(pl,el('b',null,signedWon(h.pnlKrw)),el('small',null,pct(pnlRate)));
        add(tr,th,spark,units,cell('c-avg',won(h.avgPrice)),cell('c-mark',won(h.price)),pl,cell('c-value',won(h.valueKrw),'평가액'),weight,day);
        tr.addEventListener('click',e=>{if(!e.target.closest('a')&&!String(window.getSelection()??'')){ctx.stocks.select(h.symbol);ctx.goTab('chart');}});
        node.append(tr);
      }
      if(!list.length){
        const tr=el('tr'),td=cell('h-empty',p?'보유 종목이 없어요.':'계좌를 조회하면 보유 종목이 여기에 표시돼요.');td.colSpan=9;tr.append(td);node.append(tr);
      }
    });
    setText($('h-cash-value'),won(p?.depositKrw));
    setText($('h-cash-weight'),p&&p.totalAssetKrw>0&&finite(p.depositKrw)?'총자산의 '+share(p.depositKrw/p.totalAssetKrw):'');
  }

  function gauge({label,value,note,ratio,state,tag}){
    const d=el('div'),status=staleLabel(ctx.state.snap,ctx.state.link);
    d.dataset.state=state==='ok'&&status?'unknown':state;
    const dt=el('dt',null,label);if(tag)dt.append(el('em',null,tag));
    const meter=el('span','meter'),fill=el('i');
    fill.style.width=Math.min(100,Math.max(0,(ratio??0)*100))+'%';meter.append(fill);
    meter.setAttribute('role','img');meter.setAttribute('aria-label',(status?status+' · ':'')+label+' 사용률 '+share(ratio));
    add(d,dt,el('dd',null,value),meter,el('small',null,note));
    return d;
  }

  function drawRisk(snap){
    const limits=snap?.limits,loss=$('h-loss'),risk=$('h-risk'),p=snap?.portfolio;
    const status=staleLabel(snap,ctx.state.link);
    paint(loss,[snap?.mode,limits?.daily,limits?.weekly,limits?.cumulative,status],node=>{
      node.replaceChildren(...Object.entries(lossNames).map(([key,label])=>{
        const l=limits?.[key],used=Number.isSafeInteger(l?.lossKrw)&&l.lossKrw>=0?l.lossKrw:null;
        const ratio=used!==null&&l.limitKrw>0?used/l.limitKrw:null;
        const check=lossState(l),state=check==='ok'&&ratio>=0.7?'near':check;
        return gauge({label,value:won(used)+' / '+won(l?.limitKrw),ratio:state==='over'&&ratio===null?1:ratio,state,
          tag:state==='over'?'매수 중단':state==='unknown'?'미확인':state==='near'?'주의':null,
          note:l?.previousLimitKrw?'이전 '+won(l.previousLimitKrw)+' 기준 도달 · 오늘 패스키 재인증 후 재확인':
            state==='over'?(l.hitKrw?'중단 당시 '+won(l.hitKrw)+' · ':'')+'회복해도 기간 내 매수 중단 유지':check==='ok'?(status?'당시 여유 ':'남은 여유 ')+won(l.limitKrw-used):
            snap?.mode==='demo'?'가상계좌 기록이 확인되면 표시해요':'실제 계좌 기록으로 확인되면 표시해요'});
      }));
    });
    const holdings=p?.holdings||[];
    paint(risk,{limits,holdings:holdings.map(h=>[h.symbol,h.name,h.valueKrw,h.stockLimitKrw]),has:!!p,status},node=>{
      const cells=[];
      const inv=limits?.investedKrw,capital=limits?.capitalKrw;
      cells.push(gauge({label:'원금 사용',value:share(finite(inv)&&capital?inv/capital:null),ratio:finite(inv)&&capital?inv/capital:null,
        state:!finite(inv)?'unknown':inv>capital?'over':'ok',tag:!finite(inv)?'미확인':inv>capital?'한도 밖':null,note:won(inv)+' / '+won(capital)}));
      const top=[...holdings].sort((a,b)=>b.valueKrw-a.valueKrw)[0],per=top?.stockLimitKrw??limits?.perStockKrw;
      const topRatio=p&&per?(top?top.valueKrw/per:0):null;
      cells.push(gauge({label:'가장 큰 종목',value:share(topRatio),ratio:topRatio,state:topRatio===null?'unknown':topRatio>1?'over':'ok',tag:topRatio===null?'미확인':topRatio>1?'한도 밖':null,
        note:(top?top.name+' '+won(top.valueKrw):p?'보유 없음':'계좌 확인 전')+' · 한도 '+won(per)}));
      const sectors=[...(limits?.sectors||[])].sort((a,b)=>b.valueKrw-a.valueKrw);
      for(const s of sectors.slice(0,6)){
        const ratio=limits.perSectorKrw?s.valueKrw/limits.perSectorKrw:null;
        cells.push(gauge({label:'업종 · '+s.name,value:share(ratio),ratio,state:ratio>1?'over':'ok',tag:ratio>1?'한도 밖':null,note:won(s.valueKrw)+' / '+won(limits.perSectorKrw)}));
      }
      if(!sectors.length)cells.push(gauge({label:'업종 사용',value:p?'0.0%':'—',ratio:0,state:p?'ok':'unknown',tag:p?null:'미확인',note:'업종당 한도 '+won(limits?.perSectorKrw)}));
      // 빈 칸이 회색 바탕으로 남지 않게 네 칸 단위를 채운다.
      cells.push(gauge({label:'보유 종목 수',value:p?holdings.length+'종목':'—',ratio:p&&capital&&per?holdings.length/(capital/per):null,state:p?'ok':'unknown',tag:p?null:'미확인',note:limits?.singleShareKrw?'기본 100만 원 · 고가주 신규 1주 최대 120만 원':'종목당 100만 원'}));
      node.replaceChildren(...cells);
      node.dataset.count=cells.length;
    });
  }

  // 혼천의는 장식이다. 불러오기나 그리기에 실패해도 승인을 막는 화면 오류로 번지지 않게 한다.
  let machine=null;
  const machineOff=()=>{machine=null;$('machine').dataset.still='true';};
  const drawMachine=snap=>{try{machine?.render(snap);}catch{machineOff();}};
  import('./machine.js').then(m=>{machine=m.initMachine(ctx);drawMachine(ctx.state.snap);}).catch(machineOff);

  return {
    render(snap){
      drawEnroll(snap);drawDaily(snap);drawDiagnostics(snap);drawHero(snap);drawStatus(snap);drawProgress();
      drawChart(snap);drawHoldings(snap);drawRisk(snap);drawMachine(snap);
    },
    tick(){drawProgress();drawMachine(ctx.state.snap);},
  };
}

// 평가손익률은 평가손익과 평가액에서 다시 계산한다(서버 단위에 의존하지 않는다).
function evalRate(p){
  if(!p||!finite(p.evalPnlKrw)||!finite(p.stockValueKrw))return null;
  const cost=p.stockValueKrw-p.evalPnlKrw;
  return cost>0?p.evalPnlKrw/cost:p.stockValueKrw===0?0:null;
}
