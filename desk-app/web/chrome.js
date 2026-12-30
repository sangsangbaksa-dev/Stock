// 머리글(상태 칩·긴급 정지), 프로세스 띠, 최근 이벤트, 데모 띠, 흐르는 시세 띠.
import {$,add,el,hms,kstDay,modeText,ms,paint,quoteLabel,setText,staleLabel,when} from './dom.js';
import {currentProposals} from './circuit.js';
import {passkeyMessage,usePasskey} from './webauthn.js';

const steps=[['quotes','시세 수집'],['analysis','Astra 분석'],['risk','리스크 검사'],['approval','내 승인'],['order','주문'],['fill','체결']];
const stateText={idle:'대기',running:'진행 중',ok:'완료',waiting:'기다리는 중',blocked:'차단'};
const quoteText={stream:'실시간 시세',poll:'시세 주기 조회',stale:'시세 지연',off:'시세 꺼짐'};
export const levelText={info:'안내',ok:'완료',warn:'주의',block:'차단'};
const stageText={quotes:'시세',analysis:'분석',risk:'리스크',approval:'승인',order:'주문',fill:'체결',account:'계좌',system:'앱',stop:'정지',auto:'자동'};
export const stageLabel=s=>stageText[s]||s||'—';

export function eventLine(event,today,mode){
  const li=el('li');li.dataset.level=event.level||'info';
  const message=el('span','ev-msg',modeText(mode,event.message));
  // 이전 경고와 이후의 대조 결과를 구분한다. 화면에서 종목명으로 체결 여부를 추정하지 않는다.
  const resolution=typeof event.resolution==='string'?event.resolution.trim():'';
  const unknown=event.stage==='order'&&/주문 결과를 확인하지 못했습니다|증권사 내역 확인 전 재전송 금지/.test(event.message);
  if(resolution||unknown){
    const path='기록 → 주문·체결'+(kstDay(event.at)===today?' → 체결 동기화':'');
    const note=resolution||'결과 미확인 · '+path+(mode==='live'?' · 한국투자증권 앱이나 HTS에서도 확인하세요.':'');
    const follow=el('strong',resolution?'ev-resolution':'ev-lookup',note);
    if(follow.style)follow.style.whiteSpace='normal';
    add(message,el('br'),follow);
  }
  add(li,el('time',null,when(event.at,today)),el('span','ev-stage',stageLabel(event.stage)),message);
  return li;
}

// 프로세스 띠는 마지막 단계 기록이다. 연결·등록·거래일 변경 후에도 예전 상태가 현재처럼 보이지 않게 한다.
export function stepView(step,snap,link,ready){
  const {key,state,at}=step,detail=modeText(snap?.mode,step.detail)||'';
  const connection=snap?.connection;
  if(snap&&link!=='online')return {state:'idle',label:'미확인',detail:link==='session'?'세션 만료':'연결 복구 대기'};
  if(key==='quotes'&&connection?.quotes==='stale')
    return {state:'waiting',label:'지연',detail:'새 시세 대기',at:connection.lastTickAt};
  if(key==='quotes'&&state==='blocked'&&connection?.quotes==='stream'&&!connection.error&&ms(connection.lastTickAt)>ms(at))
    return {state:'ok',label:'수신',detail:'조회 오류 후 새 체결 수신',at:connection.lastTickAt};
  if(key==='risk'&&state==='blocked'&&step.detail==='실전 주문 패스키가 등록되지 않았습니다'){
    if(snap?.account?.enrolled)return {state:'idle',label:'재확인',detail:'패스키 등록됨 · 제안별 확인'};
    return {state,label:stateText[state],detail,short:(snap?.mode==='demo'?'데모':'실전')+' 패스키 미등록',at};
  }
  if((key==='risk'||key==='approval')&&['ok','waiting'].includes(state)&&snap?.analysis?.running)
    return {state:'idle',label:'대기',detail:'새 분석 진행 중'};
  if(key==='approval'&&state==='waiting'&&!ready&&/패스키 승인 대기|재검사 대기/.test(detail))
    return {state:'idle',label:'대기',detail:connection?.quotes==='stale'?'시세 지연 · 제안 재확인':'현재 승인 대기 제안 없음'};
  if(state==='ok'&&((at&&snap?.market?.day&&kstDay(at)!==snap.market.day)||
    (key==='risk'&&!ready&&/^통과 \d+건 \/ 제안/.test(detail))))
    return {state:'idle',label:'이전 기록',detail,at};
  return {state,label:stateText[state]||state,detail,at};
}

export function initChrome(ctx){
  const pipe=$('pipe');
  const modeLabels=[...document.querySelectorAll('[data-demo-label]')].map(node=>({node,live:node.textContent}));
  const lastValues=[...document.querySelectorAll('[data-last-value]')];
  const nodes=steps.map(([key,label],i)=>{
    const li=el('li','pipe-step');li.dataset.state='idle';li.dataset.key=key;
    const mark=el('span','pipe-dot',i+1);mark.setAttribute('aria-hidden','true');
    const title=el('b',null,label),status=el('em','pipe-state','대기'),detail=el('small',null,'—'),time=el('time',null,'');
    add(li,mark,add(el('div','pipe-text'),add(el('div','pipe-head'),title,status),detail,time));
    pipe.append(li);
    return {key,li,status,detail,time};
  });

  $('stop').addEventListener('click',async()=>{
    ctx.approval.cancel('긴급 정지를 눌러 승인을 버렸어요.');
    await ctx.run('stop',{reason:'화면에서 긴급 정지'},{button:$('stop'),success:ctx.state.snap?.mode==='demo'?
      '데모에서 긴급 정지했습니다. 새 가상 주문을 모두 차단합니다.':'긴급 정지했어요. 새 주문을 모두 차단합니다. 이미 접수된 주문은 한국투자증권에서 취소해 주세요.'});
  });
  $('resume').addEventListener('click',async()=>{
    const b=$('resume');b.disabled=true;
    try{
      const options=await ctx.run('resume.options',{});
      if(!options.ok)return;
      let response;
      try{response=await usePasskey(options.result);}catch(e){ctx.toast(passkeyMessage(e),'error');return;}
      await ctx.run('resume.verify',{response},{success:'긴급 정지를 해제했어요.'});
    }finally{b.disabled=false;}
  });

  // 종목 띠
  const bar=$('h-ticker-bar'),run=$('h-ticker'),pause=$('h-ticker-stop');
  let tickerKey='',cells=[];
  const paintPause=()=>{
    bar.dataset.paused=String(!!ctx.state.prefs.still||document.hidden);
    pause.textContent=ctx.state.prefs.still?'흐르기':'멈춤';
    pause.setAttribute('aria-label',ctx.state.prefs.still?'종목 띠 다시 흐르게 하기':'흐르는 종목 띠 멈추기');
  };
  pause.addEventListener('click',()=>{ctx.state.prefs.still=!ctx.state.prefs.still;ctx.savePrefs();paintPause();});
  document.addEventListener('visibilitychange',paintPause);paintPause();
  function drawTicker(watch){
    const list=watch.filter(q=>Number.isFinite(q.price));
    bar.hidden=!list.length;
    if(!list.length)return;
    const key=list.map(q=>q.symbol).join();
    if(key!==tickerKey){
      tickerKey=key;cells=[];run.replaceChildren();
      const reps=Math.ceil(12/list.length);
      for(let k=0;k<reps*2;k++)for(const q of list){
        const s=el('span');if(k)s.dataset.copy='true';
        const name=el('b'),price=el('i'),move=el('em');
        add(s,name,price,' ',move);run.append(s);
        cells.push({symbol:q.symbol,name,update:quoteLabel(price,move,' ')});
      }
      run.style.setProperty('--run',reps*list.length*6+'s');
    }
    const by=new Map(list.map(q=>[q.symbol,q]));
    for(const c of cells){
      const q=by.get(c.symbol);
      setText(c.name,q.name);c.update(q);
    }
  }

  function chip(id,text,state){const n=$(id);setText(n,text);n.dataset.state=state;}

  function drawSignals(snap){
    const link=ctx.state.link,today=ctx.today();
    const ready=ctx.state.displayFault?0:currentProposals(snap,link,ctx.serverNow()).filter(p=>p.status==='ready').length;
    const list=new Map((snap?.pipeline||[]).map(p=>[p.key,p]));
    for(const n of nodes){
      const p=stepView(list.get(n.key)||{key:n.key,state:'idle'},snap,link,ready);
      if(n.li.dataset.state!==p.state)n.li.dataset.state=p.state;
      setText(n.status,p.label);
      setText(n.detail,p.short||p.detail||'—');
      if(n.detail.title!==p.detail)n.detail.title=p.detail;
      setText(n.time,p.at?when(p.at,today):'');
    }
    const count=$('nav-count');
    count.hidden=!ready;setText(count,ready);
    count.title=ready?'현재 검토할 제안 '+ready+'건':'';
  }

  return {
    tick(){if(ctx.state.snap?.proposals?.length)drawSignals(ctx.state.snap);},
    render(snap){
      const link=ctx.state.link,mode=snap?.mode,demo=mode==='demo';
      // 장 상태·연결·계좌
      const market=snap?.market,disconnected=snap&&link!=='online';
      const open=market?.nextOpen&&market.phase!=='open'?' · 다음 개장 '+when(market.nextOpen,ctx.today()):'';
      if(disconnected)chip('chip-market','장 상태 미확인','unknown');
      else chip('chip-market',market?(market.label||market.phase)+open:'장 상태 확인 중',market?.phase||'unknown');
      $('chip-market').title=market&&!disconnected?'기준일 '+market.day:'';
      const c=snap?.connection;
      if(link==='offline')chip('chip-conn','앱 연결 끊김','off');
      else if(link==='session')chip('chip-conn','세션 없음','off');
      else if(!c)chip('chip-conn','연결 중','off');
      else {
        const outside=['closed','holiday','pre'].includes(snap.market?.phase);
        const label=outside&&c.lastTickAt?'최근 시세':demo&&c.quotes==='stream'?'가상 시세':quoteText[c.quotes]||c.quotes;
        chip('chip-conn',label+(c.lastTickAt?' · '+when(c.lastTickAt,ctx.today()):''),outside?'off':c.quotes);
      }
      const account=snap?.account;
      chip('chip-account',account?.mask?(snap.mode==='demo'?'가상계좌 ':'실계좌 ')+account.mask:'계좌 —',account?.enrolled===false?'unenrolled':'ok');
      $('chip-account').title=account?.enrolled===false?'패스키 미등록':'';

      // 안내 줄
      const note=$('site-note');let text='',kind='error';
      if(link==='session')text='이 창의 세션이 만료됐거나 없어요. 바탕화면의 Stock Desk 바로가기로 다시 열어 주세요.';
      else if(link==='offline')text=snap?'앱 서버와 연결이 끊겼어요. 아래 값은 마지막으로 받은 정보입니다. 이미 승인한 자동주문은 계속될 수 있어요. 다시 연결하는 중…':'앱 서버에 연결하는 중이에요. 서버가 꺼져 있으면 바로가기로 앱을 다시 열어 주세요.';
      else if(c?.error)text=modeText(mode,c.error);
      else if(c?.quotes==='stale'){text='시세가 지연되고 있어요. 아래 값은 마지막 조회 결과입니다. 새 시세와 주문 상태를 확인하세요.';kind='stale';}
      if(disconnected&&kstDay(snap.now))text+=' 마지막 수신값 기준 '+kstDay(snap.now)+' '+hms(snap.now)+' KST';
      note.hidden=!text;setText(note,text);note.dataset.tone=kind;

      $('demo-ribbon').hidden=snap?.mode!=='demo';
      document.body.dataset.mode=snap?.mode||'';
      for(const {node,live} of modeLabels)setText(node,demo?node.dataset.demoLabel:live);
      const status=staleLabel(snap,link);
      for(const node of lastValues){
        // 시세 한 가지만 늦는 동안에도 주문·체결 정보는 별도로 수신할 수 있다.
        const warning=node.dataset.lastValue==='orders'&&!disconnected?'':status;
        node.hidden=!warning;setText(node,warning);
      }

      // 긴급 정지
      const stopped=!!snap?.stop?.active;
      $('stop-banner').hidden=!stopped;
      document.body.dataset.stopped=String(stopped);
      const stop=$('stop');
      setText($('stop-label'),stopped?(disconnected?'정지 확인 필요':'정지 중'):'긴급 정지');
      if(!stop.dataset.busy)stop.disabled=stopped||link==='session';
      setText($('stop-title'),disconnected?'마지막 수신 · 긴급 정지':'긴급 정지 중');
      if(stopped)setText($('stop-detail'),disconnected?'연결 후 현재 정지·주문 상태를 다시 확인하세요.':
        (demo?'새 가상 주문이 모두 차단됩니다.':'새 주문이 모두 차단됩니다.')+
        (snap.stop.reason?' 사유: '+snap.stop.reason:'')+(snap.stop.at?' · '+when(snap.stop.at,ctx.today()):'')+
        (demo?' · 접수된 가상 주문은 기록에서 확인하세요.':' · 이미 접수된 주문은 한국투자증권에서 취소하세요.'));
      $('resume').hidden=snap?.account?.enrolled===false;

      drawSignals(snap);

      // 최근 이벤트
      const events=snap?.events||[],today=ctx.today();
      paint($('events-peek'),[mode,today,events.slice(0,3)],node=>{
        node.replaceChildren(...events.slice(0,3).map(e=>eventLine(e,today,mode)));
        if(!events.length)node.append(el('li','ev-none','아직 이벤트가 없어요.'));
      });
      const recent=events.slice(0,100);
      paint($('events-full'),[mode,today,recent],node=>node.replaceChildren(...recent.map(e=>eventLine(e,today,mode))));

      drawTicker(link==='online'&&!ctx.state.displayFault&&c?.quotes!=='stale'?snap?.watch||[]:[]);
    },
  };
}
