// 기록 탭: 주문·체결, 판단 기록, 이벤트 기록.
import {$,add,badge,button,el,finite,moveFocusFrom,ms,paint,plain,setText,sideText,sideTone,when,won} from './dom.js';
import {eventLine} from './chrome.js';
import {passkeyMessage,usePasskey} from './webauthn.js';

export const orderStatus={
  sending:'전송 중',unconfirmed:'결과 불명',accepted:'접수',open:'미체결',partial:'부분체결',filled:'체결',
  cancelled:'취소','partial-cancelled':'일부 체결 후 취소',rejected:'거부',
};

export function initRecords(ctx){
  let judgeFilter='all',busyUnlock='';
  $('sync').addEventListener('click',()=>ctx.run('sync',{},{button:$('sync'),success:ctx.state.snap?.mode==='demo'?
    '데모 가상계좌의 주문·체결 상태를 다시 받았어요.':'증권사 주문·체결 상태를 다시 받았어요.'}));
  for(const b of document.querySelectorAll('[data-judge]'))b.addEventListener('click',()=>{
    judgeFilter=b.dataset.judge;
    for(const o of document.querySelectorAll('[data-judge]'))o.setAttribute('aria-pressed',String(o===b));
    draw(ctx.state.snap);
  });

  async function unlock(order){
    const sure=await ctx.ask({
      title:'결과 불명 주문 잠금 해제',
      text:order.name+' '+sideText[order.side]+' '+plain(order.shares)+'주 × '+won(order.price)+' 주문이 접수·체결됐는지 한국투자증권 앱이나 HTS의 주문 내역에서 직접 확인해 주세요. 잠금을 풀어도 이 앱은 주문을 다시 전송하지 않아요.',
      check:'한국투자증권에서 이 주문의 실제 상태를 직접 확인했어요',
      ok:'패스키로 잠금 해제',
    });
    if(!sure)return;
    busyUnlock=order.id;draw(ctx.state.snap);
    try{
      const options=await ctx.run('unlock.options',{id:order.id});
      if(!options.ok)return;
      let response;
      try{response=await usePasskey(options.result);}catch(e){ctx.toast(passkeyMessage(e),'error');return;}
      await ctx.run('unlock.verify',{id:order.id,response},{success:'잠금을 해제했어요. 주문은 다시 전송하지 않았습니다.'});
    }finally{busyUnlock='';draw(ctx.state.snap);}
  }

  function drawOrders(snap){
    const list=[...(snap?.orders||[])].sort((a,b)=>String(b.day).localeCompare(String(a.day))||String(b.time).localeCompare(String(a.time)));
    setText($('orders-count'),list.length);
    if(!ctx.online())moveFocusFrom($('sync'),$('orders-title'));
    if(!$('sync').dataset.busy)$('sync').disabled=!ctx.online();
    paint($('order-rows'),{list,busyUnlock,online:ctx.online(),today:ctx.today()},node=>{
      node.replaceChildren();
      for(const o of list){
        const tr=el('tr');tr.dataset.status=o.status;
        const cell=(label,text,cls)=>{const td=el('td',cls,text);td.dataset.label=label;tr.append(td);return td;};
        const time=orderTime(o,ctx.today());
        cell('시각',time,'o-time');
        const name=cell('종목',null,'o-name');add(name,badge(sideText[o.side],sideTone[o.side]),el('b',null,o.name),el('small',null,o.symbol));
        cell('구분',null,'o-source').append(el('span','tag',o.source==='app'?'이 앱':'외부'));
        cell('수량 × 가격',plain(o.shares)+'주 × '+won(o.price),'o-qty');
        const fill=cell('체결',null,'o-fill');
        add(fill,el('b',null,finite(o.filled)?plain(o.filled)+'주':'—'),o.filled>0&&finite(o.filledAmount)?el('small',null,won(o.filledAmount)):null);
        const status=cell('상태',null,'o-status');
        const s=el('span','order-state',orderStatus[o.status]||o.status);s.dataset.status=o.status;status.append(s);
        if(o.note)status.append(el('small','o-note',o.note));
        cell('주문번호',o.orderNo||'—','o-no');
        node.append(tr);
        if(o.status==='unconfirmed'){
          const extra=el('tr','o-locked'),td=el('td');td.colSpan=7;
          const b=button(busyUnlock===o.id?'확인 중…':'증권사에서 확인 후 잠금 해제(패스키)','site-btn',()=>unlock(o));
          b.disabled=!!busyUnlock||!ctx.online();b.dataset.focusKey='unlock-'+o.id;
          add(td,el('span',null,'전송 결과를 알 수 없어 잠갔어요. 자동으로 다시 보내지 않습니다. 한국투자증권에서 접수 여부를 먼저 확인하세요.'),b);
          extra.append(td);node.append(extra);
        }
      }
      if(!list.length){const tr=el('tr'),td=el('td','h-empty','주문 기록이 없어요.');td.colSpan=7;tr.append(td);node.append(tr);}
    });
  }

  function draw(snap){
    drawOrders(snap);
    const all=snap?.judgements||[],list=all.filter(j=>judgeFilter==='all'||j.action===judgeFilter);
    setText($('judge-count'),all.length);
    paint($('judge-log'),{list,today:ctx.today()},node=>{
      node.replaceChildren(...list.map(j=>{
        const li=el('li');
        const head=el('div','log-head');
        add(head,badge(sideText[j.action],sideTone[j.action]),el('b',null,j.name),el('span',null,won(j.price)),j.reference?el('span','tag','참고 · 주문 불가'):null,j.paper?el('span','tag','모의'):null,el('time',null,when(j.at,ctx.today())));
        add(li,head,el('p',null,j.reason));return li;
      }));
      if(!list.length)node.append(el('li','list-empty',all.length?'이 조건의 판단이 없어요.':'아직 판단 기록이 없어요.'));
    });
    const events=snap?.events||[];
    setText($('event-count'),events.length);
    paint($('event-log'),{events,mode:snap?.mode,today:ctx.today()},node=>{
      node.replaceChildren(...events.map(e=>eventLine(e,ctx.today(),snap?.mode)));
      if(!events.length)node.append(el('li','list-empty','아직 이벤트가 없어요.'));
    });
  }

  return {render:draw};
}

// 증권사 시각(HHMMSS 또는 HH:MM:SS)과 ISO 를 모두 읽는다.
function orderTime(o,today){
  const t=String(o.time??'');
  const m=t.match(/^(\d{2}):?(\d{2})(?::?\d{2})?$/);
  const day=String(o.day??'').replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
  if(m)return (day&&day!==today?day.slice(5).replace('-','.')+' ':'')+m[1]+':'+m[2];
  if(Number.isFinite(ms(t)))return when(t,today);
  return day||'—';
}
