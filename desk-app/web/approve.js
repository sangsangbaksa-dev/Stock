// 이번 회차의 확정 목록을 먼저 검토하고, 본인이 시작한 패스키 인증으로만 최종 승인한다.
import {action} from './api.js';
import {$,add,button,downsideRows,el,hms,isSnapshotTime,kstDay,ms,plain,setText,sideText,won} from './dom.js';
import {passkeyMessage,usePasskey} from './webauthn.js';

export function matchesApproval(p,sent,snap){
  return !!p&&!!sent&&!!snap?.account?.mask&&sent.account===snap.account.mask&&
    sent.day===snap.market?.day&&['id','symbol','side','shares','limitPrice','amountKrw','feeKrw','createdAt','expiresAt']
      .every(k=>p[k]!=null&&p[k]===sent[k]);
}
export function matchesBatch(batch,snap,now){
  if(!batch?.items?.length||snap?.mode!==batch.mode||!snap.account?.enrolled||snap.stop?.active||snap.lock||snap.connection?.quotes==='stale'||
    snap.market?.phase!=='open'||snap.analysis?.at!==batch.at||snap.analysis.reference||snap.analysis.error||
    batch.account!==snap.account.mask||batch.day!==snap.market.day||!(ms(batch.expiresAt)>now)||
    JSON.stringify(batch)!==JSON.stringify(snap.batch))return false;
  const ready=snap.proposals.filter(p=>p.status==='ready');
  return ready.length===batch.items.length&&new Set(batch.items.map(x=>x.id)).size===ready.length&&
    batch.items.every(x=>x.route==='SOR'&&ms(x.expiresAt)>now&&matchesApproval(ready.find(p=>p.id===x.id),x,snap));
}

// 표시 전용. 현재 회차의 매수 한 건이라도 검토값을 확인하지 못하면 부분 합계를 보여주지 않는다.
export function batchDownsidePanel(batch,snap){
  if(!Array.isArray(batch?.items)||!batch.items.every(x=>x?.id&&x.symbol&&['buy','sell'].includes(x.side))||
     !Array.isArray(snap?.proposals)||!snap.proposals.every(p=>p?.id)||!isSnapshotTime(snap.now)||
     !isSnapshotTime(snap.analysis?.at)||snap.analysis.running||batch.day!==kstDay(snap.now)||
     new Set(batch.items.map(x=>x.symbol)).size!==batch.items.length||!matchesBatch(batch,snap,ms(snap.now)))return null;
  const buys=batch.items.filter(x=>x.side==='buy');
  if(!buys.length)return null;
  const drops=[1,3,5],losses=drops.map(()=>0);
  for(const item of buys){
    const matches=snap.proposals.filter(p=>p.id===item.id),p=matches[0];
    if(matches.length!==1||p.registrationRequired||p.blocks?.length||p.amountKrw!==p.limitPrice*p.shares||
       !Number.isSafeInteger(p.feeKrw)||p.feeKrw<0)return null;
    const rows=downsideRows(p);
    if(!rows)return null;
    for(const [i,r] of rows.entries()){
      losses[i]+=r.lossKrw;
      if(!Number.isSafeInteger(losses[i]))return null;
    }
  }
  const values=el('dl','batch-downside-values'),multiple=buys.length>1;
  for(const [i,drop] of drops.entries()){
    values.append(add(el('div'),el('dt',null,drop+(multiple?'% 동반 하락':'% 하락')),el('dd',null,won(losses[i]))));
  }
  const panel=add(el('section','batch-downside'),
    el('strong',null,'이번 매수 '+buys.length+'건 전량 체결 시 '+(multiple?'합산 ':'')+'손실 예시'),values);
  const limit=snap.limits?.daily?.limitKrw;
  if(Number.isSafeInteger(limit)&&limit>0){
    const reached=drops.filter((drop,i)=>losses[i]===limit),above=drops.filter((drop,i)=>losses[i]>limit);
    const parts=['일일 신규 매수 중단 기준 '+won(limit)];
    if(reached.length)parts.push(reached.join('%·')+'% 하락 예시는 기준에 도달');
    if(above.length)parts.push(above.join('%·')+'% 하락 예시는 '+
      (above.length===1?won(losses.at(-1)-limit)+' 초과':'모두 기준 초과'));
    const line=el('p','batch-downside-limit',parts.join(' · '));
    if(parts.length>1)line.dataset.warn='true';
    panel.append(line);
  }
  return add(panel,el('p',null,'왕복 비용·호가 내림 반영, 매도·기보유·다른 손익 제외. 자동 청산은 없습니다. 손실 상한이 아니며 실제 손실은 더 클 수 있습니다.'));
}

export function initApproval(ctx){
  const dialog=$('sheet'),body=$('sheet-body'),listeners=new Set();
  let flow=null,timer=null;
  const changed=()=>{for(const f of listeners)f();};
  const valid=()=>ctx.online()&&!document.hidden&&matchesBatch(flow?.batch,ctx.state.snap,ctx.serverNow());
  function close(){
    clearInterval(timer);
    flow?.abort.abort();flow=null;
    if(dialog.open)dialog.close();
    changed();
  }
  function cancel(reason){
    if(!flow||!['auth','review'].includes(flow.phase))return;
    const id=flow.batchId;
    flow.confirm.disabled=true;
    close();
    if(id)action('batch.cancel',{batchId:id},{keepalive:true}).catch(()=>{});
    if(reason)ctx.toast(reason,'warn');
  }
  function check(){
    if(!flow||flow.phase==='done')return;
    if(flow.phase==='sending'){
      const count=ctx.state.snap?.orders?.filter(o=>o.orderNo&&flow.batch.items.some(item=>item.id===o.id)).length||0;
      setText(flow.note,'승인 확인 및 순차 처리 중 · 접수 확인 '+count+'/'+flow.batch.items.length+'건');
      return;
    }
    if(!valid()){
      cancel(ctx.state.snap?.connection?.quotes==='stale'?'시세 지연으로 이번 회차 승인을 보류합니다. 새 시세와 목록을 확인하세요.':
        '회차가 바뀌었거나 승인 시간이 끝났어요. 새 목록을 확인하세요.');
      return;
    }
    const seconds=Math.max(0,Math.ceil((ms(flow.batch.expiresAt)-ctx.serverNow())/1000));
    setText(flow.note,(flow.phase==='auth'?'패스키 인증 대기':'승인 가능')+' · '+seconds+'초 남음 · '+hms(flow.batch.expiresAt)+' 마감');
    if(flow.phase==='review'&&performance.now()>=flow.armAt)flow.confirm.disabled=false;
  }
  function finish(kind,title,message){
    clearInterval(timer);flow.phase='done';
    const result=el('div','sheet-result');result.dataset.kind=kind;result.setAttribute('role','alert');
    const h=el('h2',null,title);h.id='sheet-title';
    add(result,h,el('p',null,message));
    const dismiss=button('닫기','site-btn is-ghost',close);
    body.replaceChildren(result,add(el('div','sheet-actions'),dismiss,button('기록 보기','site-btn',()=>{close();ctx.goTab('records');})));
    if(!dialog.open)dialog.showModal();
    dismiss.focus();changed();
  }
  async function authorize(event){
    if(!event.isTrusted||flow?.phase!=='review'||event.currentTarget!==flow.confirm||flow.confirm.disabled||
       !dialog.open||!document.hasFocus()||!valid())return;
    const mine=flow,batch=mine.batch;
    mine.phase='auth';mine.confirm.disabled=true;changed();check();
    try{
      const challenge=await action('batch.options',{batch});
      if(mine!==flow)return;
      mine.batchId=challenge.batchId;
      if(!mine.batchId||!valid()||JSON.stringify(challenge.batch)!==JSON.stringify(batch)){
        cancel('목록이 변경됐습니다. 패스키 인증을 시작하지 않았습니다.');return;
      }
      const response=await usePasskey(challenge.options,mine.abort.signal);
      if(mine!==flow)return;
      if(!valid()||!dialog.open){cancel('승인 조건이 바뀌어 전송하지 않았습니다.');return;}
      mine.phase='sending';clearInterval(timer);mine.confirm.remove();
      const stop=button('긴급 정지 · 남은 전송 중단','site-btn',async e=>{
        if(!e.isTrusted||mine!==flow||mine.phase!=='sending')return;
        await ctx.run('stop',{reason:'회차 전송 긴급 정지'},{button:stop});
      });
      mine.actions.replaceChildren(stop);stop.style.gridColumn='1/-1';
      mine.help.textContent='이미 접수된 주문은 취소되지 않습니다. 기록에서 확인하세요.';
      changed();check();
      const result=await action('go',{batchId:mine.batchId,response});
      const n=result.accepted.length;
      const prefix=batch.mode==='demo'?'데모 ':'실전 ';
      finish(result.unknown?'unknown':result.stopped?'fail':'ok',prefix+'접수 확인 '+n+'/'+batch.items.length+'건',
        [result.accepted.map(o=>o.name+' '+o.orderNo).join(' · '),result.reason,
         result.unknown?(batch.mode==='demo'?'가상 주문 내역을 확인하세요. 재전송하지 않았습니다.':'결과 불명 주문은 한국투자증권에서 확인하세요. 재전송하지 않았습니다.'):
         result.stopped?(batch.mode==='demo'?'남은 가상 주문을 중단했습니다.':'남은 주문은 중단했습니다. 접수 후 5분을 초과하면 앱이 미체결 잔량 취소를 시도합니다.'):
         '접수된 주문의 체결 수량은 기록에서 확인하세요.'].filter(Boolean).join(' '));
    }catch(error){
      if(mine!==flow)return;
      if(mine.phase!=='sending'){cancel(error.name==='ApiError'?error.message:passkeyMessage(error));return;}
      finish('unknown','주문 결과 확인 필요',error.message+(batch.mode==='demo'?' 자동 재전송하지 않습니다. 데모의 기록 탭에서 확인하세요.':
        ' 자동 재전송하지 않습니다. 한국투자증권과 기록 탭에서 확인하세요.'));
    }
  }
  function preview(snap){
    if(flow||snap.mode!=='demo'||location.port!=='31848'||!snap.proposals.length)return;
    show({mode:'demo',account:'미리보기 · 가상 계좌',at:snap.analysis.at,items:snap.proposals},true);
  }
  function start(batch){
    if(flow||!matchesBatch(batch,ctx.state.snap,ctx.serverNow())||!ctx.online()||document.hidden)return;
    show(structuredClone(batch),false);
  }
  function show(batch,example){
    const demo=batch.mode==='demo',count=batch.items.length;
    const title=el('h2',null,'이번 회차 '+count+'건 최종 확인');title.id='sheet-title';
    const list=el('ol','batch-items');
    let buy=0,sell=0,fees=0;
    for(const p of batch.items){
      if(p.side==='buy')buy+=p.amountKrw;else sell+=p.amountKrw;
      fees+=p.feeKrw;
      const row=el('li');row.dataset.side=p.side;
      add(row,el('b',null,sideText[p.side]+' · '+p.name+' ('+p.symbol+')'),el('strong',null,won(p.amountKrw)),
        el('small',null,plain(p.shares)+'주 × 지정가 '+won(p.limitPrice)+' · 추정 비용 '+won(p.feeKrw)));
      list.append(row);
    }
    const note=el('p','sheet-keys');note.setAttribute('role','timer');
    const help=el('p','sheet-foot',demo?
      '패스키 인증은 데모 가상계좌의 최종 승인입니다. 인증하면 가상 주문을 매도부터 순서대로 처리합니다. 미체결 매수 잔액과 예상 비용도 한도에 포함합니다. 같은 종목은 중복 주문하지 않으며 다른 종목은 직전 응답 후 최소 11초 뒤 한도를 다시 확인합니다. 30초가 지나거나 조건이 바뀌면 남은 가상 주문은 중단됩니다. 실제 증권사에 전송하지 않습니다.':
      '패스키 인증이 최종 승인입니다. 인증 즉시 매도부터 순서대로 전송하며 증권사에서 확인한 미체결 매수 잔액과 예상 비용은 한도에 포함합니다. 같은 종목은 중복 주문하지 않으며 다른 종목은 직전 응답 후 최소 11초 뒤 한도를 다시 확인합니다. 30초가 지나거나 조건이 바뀌면 남은 주문은 중단됩니다. 접수 후 5분을 초과하면 앱이 미체결 잔량 취소를 시도합니다.');
    const no=button('취소','site-btn is-ghost sheet-cancel',()=>cancel());
    const confirm=button('패스키로 '+(demo?'데모':'실전')+' '+count+'건 전송','btn-go',authorize);
    confirm.disabled=true;confirm.id='batch-sign';
    const actions=add(el('div','sheet-actions'),no,confirm);
    const downside=example?null:batchDownsidePanel(batch,ctx.state.snap);
    body.replaceChildren(el('p',demo?'sheet-demo':'sheet-eyebrow',demo?'데모 · 가상 계좌 · 실제 주문 아님':'실전 주문 · 실제 돈이 움직입니다'),
      title,el('p','sheet-code',batch.account+' · '+hms(batch.at)+' 회차 · SOR 현금 지정가'),list,
      el('p','batch-total','매수 '+won(buy)+' · 매도 '+won(sell)+' · 비용 약 '+won(fees)),...(downside?[downside]:[]),note,help,actions);
    if(example){
      note.textContent='버튼 미리보기 · 인증 및 전송 없음';
      confirm.disabled=true;
      help.textContent='실전에서는 아래 버튼으로 패스키 인증을 완료하면 표시된 목록을 순서대로 전송합니다. 이 창은 예시입니다.';
      no.textContent='닫고 분석해 보기';
      no.addEventListener('click',()=>dialog.close());
      dialog.showModal();no.focus({preventScroll:true});dialog.scrollTop=0;
      return;
    }
    flow={phase:'review',batch,abort:new AbortController(),armAt:performance.now()+700,confirm,note,actions,help};
    dialog.showModal();no.focus({preventScroll:true});dialog.scrollTop=0;
    timer=setInterval(check,200);changed();check();
  }
  dialog.addEventListener('cancel',e=>{
    if(!flow)return;
    e.preventDefault();
    if(flow?.phase==='done')close();else cancel();
  });
  dialog.addEventListener('close',()=>{
    if(!flow||dialog.open)return;
    if(flow.phase==='sending')dialog.showModal();
    else if(flow.phase==='done')close();else cancel();
  });
  dialog.addEventListener('keydown',e=>{
    if((e.key==='Enter'||e.key===' ')&&(e.repeat||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey))e.preventDefault();
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel('창이 가려져 승인을 취소했어요.');});
  window.addEventListener('pagehide',()=>cancel());
  return {start,preview,cancel,check,current:()=>flow?{phase:flow.phase}:null,onChange(f){listeners.add(f);}};
}
