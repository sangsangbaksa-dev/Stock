// 판단·주문 탭: Astra 분석, 자동 운용 스위치, 주문 제안, 종목별 판단, 모의계좌.
import {$,add,badge,button,downsideRows,el,emptyState,finite,hms,manwon,modeText,moveFocusFrom,ms,paint,pct,plain,quoteLabel,setText,sideText,sideTone,staleLabel,tone,when,won,signedWon} from './dom.js';
import {chartColors,mountLineChart} from './site-chart.js';
import {currentProposals,judgementView as orderJudgements} from './circuit.js';
export {orderJudgements};

const statusText={ready:'승인 가능',blocked:'차단',used:'사용됨',expired:'만료'};
const rank={ready:0,blocked:1,used:2,expired:3};

function costRates(costs){
  if(!costs)return '';
  const {buyBps,sellBps,slippageBps}=costs;
  if(![buyBps,sellBps,slippageBps].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=10000)||
     slippageBps>Math.min(buyBps,sellBps))return '';
  return '매수 '+buyBps/100+'%·매도 '+sellBps/100+'% 비용을 가정합니다. 각각 예상 체결가 차이 '+slippageBps/100+'%가 포함됩니다.';
}

export function paperCostNote(costs){
  const rates=costRates(costs);
  return rates?'새 모의 체결은 '+rates+' 과거 체결 기록은 그대로 유지합니다.':'';
}

const paperRate=ratio=>pct(ratio,!ratio||Math.abs(ratio)>=.00005?2:Math.abs(ratio)>=.0000005?4:5);

// 읽기 실패 뒤 원금으로 초기화된 기본값을 실제로 확인한 모의 잔액으로 보이지 않게 한다.
export function paperStatus(paper){
  const unavailable=paper?.unavailable===true;
  const error=typeof paper?.error==='string'?paper.error.trim():'';
  const warning=unavailable?(error||'모의 원장을 읽지 못했습니다.')+' 모의 잔액과 체결 내역은 표시하지 않습니다.':error;
  return {paper:unavailable?null:paper,unavailable,warning};
}

export function paperLiquidation(paper){
  const net=paper?.liquidation;
  if(paper?.unavailable||!net||![paper.equityKrw,net.equityKrw,net.pnlKrw,net.exitCostKrw].every(Number.isSafeInteger)||
     !finite(net.returnRate)||net.exitCostKrw<0||net.equityKrw<0||net.equityKrw!==paper.equityKrw-net.exitCostKrw||
     Math.sign(net.pnlKrw)!==Math.sign(net.returnRate))return null;
  return {equity:won(net.equityKrw),pnl:signedWon(net.pnlKrw),rate:paperRate(net.returnRate),cost:won(net.exitCostKrw)};
}

export function breakEvenNote(side,estimate){
  if(side!=='buy'||!estimate)return '';
  const {price,moveBps,flatLossKrw}=estimate;
  if(!Number.isSafeInteger(price)||price<=0||!Number.isSafeInteger(moveBps)||moveBps<0||
     !Number.isSafeInteger(flatLossKrw)||flatLossKrw<0)return '';
  return '비용 회수 추정 매도가 '+won(price)+'('+pct(moveBps/10000)+') · 매수 지정가와 같은 가격에 매도 시 왕복 추정 비용 '+won(flatLossKrw);
}

export function downsideNote(proposal){
  return downsideRows(proposal)?.map(r=>r.dropBps/100+'% 하락 시 '+won(r.lossKrw)).join(' · ')||'';
}

export function initOrders(ctx){
  const autoPaper=$('auto-paper'),autoPrepare=$('auto-prepare'),interval=$('auto-interval');
  let autoSig='',paperSig='';
  const paperChart=mountLineChart($('paper-chart'),{tooltip:$('paper-tip'),format:v=>manwon(v),label:t=>when(t)+' KST'});

  $('analyze').addEventListener('click',()=>ctx.run('analyze',{},{button:$('analyze')}));

  async function setAuto(input,payload){
    input.disabled=true;
    const r=await ctx.run('auto',payload);
    input.disabled=false;
    if(!r.ok){autoSig='';if(input.type==='checkbox')input.checked=!input.checked;}
    autoSig='';ctx.approval.check();drawAuto(ctx.state.snap);
    return r.ok;
  }
  autoPaper.addEventListener('change',()=>setAuto(autoPaper,{paper:autoPaper.checked}));
  autoPrepare.addEventListener('change',()=>setAuto(autoPrepare,{prepare:autoPrepare.checked}));
  interval.addEventListener('change',()=>setAuto(interval,{intervalMin:Number(interval.value)}));

  function drawAstra(snap,judged){
    const a=snap?.analysis,b=$('analyze');
    const {at,reference,paper,previous,rows,counts}=judged;
    const coverage=paper?'모의계좌 '+rows.length+'종목 판단':at&&a?.requested!=null?
      '현재가·일봉 '+a.refreshed+'/'+a.requested+'종목 갱신 · 판단 '+rows.length+'종목':'매번 현재가와 일봉을 다시 조회합니다';
    setText($('astra-note'),a?(snap.mode==='demo'?'데모 · 가상 시세':'모델 '+a.model)+' · '+coverage+' · 직접 실행한 분석은 자동주문 대상에서 제외됩니다.':'모델 —');
    const running=!!a?.running;
    if(!b.dataset.busy)b.disabled=running||!ctx.online();
    setText(b,running?'분석 중…':'새 시세로 분석 돌리기');
    b.dataset.running=String(running);
    paint($('astra-facts'),[running,at,reference,paper,previous,a?.error,counts,ctx.today()],node=>{
      const fact=(k,v,note,cls)=>{const d=el('div',cls);add(d,el('dt',null,k),el('dd',null,v),note?el('small',null,note):null);return d;};
      node.replaceChildren(
        fact('마지막 분석',at?when(at,ctx.today()):'—',running?'지금 분석 중':at?'KST':'분석 결과 대기'),
        fact('구분',!at?'—':paper?'모의 전용':reference?'참고용':previous?'지난 판단':'장중 판단',
          paper?'가상계좌 · 실제 주문 없음':previous?'이전 날짜 · 주문 불가':reference?'참고 분석 · 주문 불가':at?'제안은 유효시간 안에만 승인':'',reference||paper||previous?'is-ref':null),
        fact('매수 · 매도',at?counts.buy+' · '+counts.sell:'—',at?'관망 '+counts.hold+' · 보류 '+counts.deferred:'관망 — · 보류 —'));
    });
    const alert=$('astra-alert');
    alert.hidden=!a?.error;setText(alert,a?.error?'분석 실패: '+a.error:'');
  }

  function drawAuto(snap){
    const auto=snap?.auto;
    setText($('auto-prepare-label'),(snap?.mode==='demo'?'데모 ':snap?.mode==='live'?'실전 ':'')+'주문서 자동 준비');
    setText($('auto-daily'),!ctx.online()?'자동주문 상태 확인 필요':snap?.daily?.active?
      (snap.mode==='live'?'실전':'가상')+' 자동주문 승인됨 · '+(snap.daily.connected?'승인 프로그램 연결됨':'승인 프로그램 미연결'):
      '자동주문은 오늘의 패스키 승인이 필요합니다.');
    const sig=JSON.stringify(auto??null)+ctx.online();
    if(sig!==autoSig){
      autoSig=sig;
      if(auto){autoPaper.checked=!!auto.paper;autoPrepare.checked=!!auto.prepare;
        if(![...interval.options].some(o=>o.value===String(auto.intervalMin))){const o=el('option',null,auto.intervalMin+'분');o.value=String(auto.intervalMin);interval.append(o);}
        interval.value=String(auto.intervalMin);}
      for(const i of [autoPaper,autoPrepare,interval])i.disabled=!auto||!ctx.online();
    }
    const on=auto&&(auto.paper||auto.prepare);
    setText($('auto-next'),!auto?'다음 실행 —':!ctx.online()?'연결 후 다음 실행 시각 확인':!on?'자동 실행 꺼짐':
      auto.nextAt?'다음 실행 '+when(auto.nextAt,ctx.today())+' KST':'장중에 '+auto.intervalMin+'분마다 실행해요');
  }

  function whyDisabled(p,snap){
    const flow=ctx.approval.current();
    if(flow)return '회차 확인창에서 진행 중이에요';
    if(!ctx.online())return '앱 서버 연결이 끊겨 있어요';
    if(snap.stop?.active)return '긴급 정지 중이에요';
    if(p.status==='used')return '이미 처리한 제안이에요';
    if(p.status==='expired'||deadline(p)<=ctx.serverNow())return '유효시간이 지났어요 · 다시 분석해 주세요';
    if(snap.connection?.quotes==='stale')return '새 시세와 제안 상태를 확인해 주세요';
    if(p.registrationRequired&&snap.account?.enrolled===false)return '대시보드에서 패스키를 등록해 주세요';
    if(p.status!=='ready')return '차단 사유가 풀려야 승인할 수 있어요';
    return '';
  }

  const deadline=p=>Math.min(ms(p.expiresAt),ms(ctx.state.snap?.market?.approvalUntil)||Infinity);
  function remaining(p){
    if(p.status==='used')return '—';
    const left=deadline(p)-ctx.serverNow();
    if(!Number.isFinite(left))return '—';
    if(left<=0||p.status==='expired')return '만료';
    const s=Math.ceil(left/1000);
    return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
  }

  function review(proposal){
    const {side,review:r}=proposal;
    if(!r)return null;
    const box=el('div','prop-review'),details=el('details'),h=r.history;
    const estimate=breakEvenNote(side,r.breakEven),loss=downsideNote(proposal);
    if(side==='buy'&&typeof r.costWarning==='string'&&r.costWarning.trim())
      box.append(el('p','cost-warning','비용 주의 · '+r.costWarning+'. 이 주의만으로 주문이 승인되거나 차단되지는 않습니다.'));
    const evidence=list=>Array.isArray(list)?list.join(' / ')||'없음':'미확인';
    add(box,el('p',null,'판단과 일치 · '+evidence(r.support)),
      el('p','counter','반대 흐름 · '+evidence(r.counter)));
    const comparison=Number.isSafeInteger(h?.samples)&&h.samples>=0?'과거 5거래일 보유 비교 · '+h.samples+'건':'';
    if(!estimate&&!loss&&!comparison)return box;
    details.append(el('summary',null,[estimate?'비용 회수 추정':'',loss?'하락 손실 예시':'',comparison].filter(Boolean).join(' · ')));
    if(estimate)add(details,el('p','cost-break-even',estimate),
      el('p',null,'제안 지정가·수량과 양쪽 체결가 차이를 가정한 참고치입니다. 매도 주문, 목표가나 수익 전망을 뜻하지 않습니다.'));
    if(loss)details.append(add(el('p','cost-downside'),el('strong',null,'손실 예시 · '+loss),
      el('span',null,'이번 제안의 매수분 '+plain(proposal.shares)+'주만 지정가에 산 뒤 매도 가격은 호가 단위로 내리고 양쪽 추정 비용을 반영했습니다. 예측이나 손실 상한이 아니며 자동 매도하지 않습니다.')));
    if(!comparison)return add(box,details);
    if(finite(r.fromHighBps)&&finite(r.volumeRatioPct))details.append(
      el('p',null,'20일 고점 대비 '+(r.fromHighBps/100).toFixed(2)+'% · 전일 거래량은 20일 평균의 '+r.volumeRatioPct+'%'));
    add(details,
      el('p',null,'과거 5일·20일 모두 '+(side==='buy'?'상승':'하락')+'한 날의 다음 시가에 1주를 사서 5거래일째 종가에 팔았다고 가정합니다. '+(costRates(r.costs)||'매수·매도 추정 비용을 뺐습니다.')),
      el('p',null,h.samples?'평균 보유 수익률 '+(h.averageBps/100).toFixed(2)+'% · 수익 '+h.positive+'건. 소표본이며 Astra의 실적이나 예측값이 아닙니다.':'비교할 완료 구간이 없습니다.'));
    return add(box,details);
  }

  function card(p,snap,current){
    const node=el('article','prop');node.dataset.id=p.id;node.dataset.side=p.side;
    const expired=p.status!=='used'&&deadline(p)<=ctx.serverNow();
    node.dataset.status=expired?'expired':p.status;
    const head=el('header','prop-head');
    const name=el('h3');add(name,el('span',null,p.name),el('small',null,p.symbol));
    const stale=p.status==='ready'&&!current&&!expired;
    if(stale)node.dataset.status='stale';
    add(head,badge(sideText[p.side],sideTone[p.side]),name,el('span','prop-status',stale?'확인 필요':statusText[expired?'expired':p.status]||p.status));
    const reason=el('p','prop-reason',p.reason||'판단 근거 없음');
    const amount=el('p','prop-amount');
    add(amount,el('small',null,p.side==='sell'?'예상 매도 금액':'예상 주문 금액'),el('b',null,won(p.amountKrw)));
    const list=el('dl','prop-terms');
    const row=(k,v,cls)=>{const d=el('div');const dd=el('dd',cls,v);add(d,el('dt',null,k),dd);list.append(d);return dd;};
    row('제안 시세',won(p.price));row('수량',plain(p.shares)+'주');row('지정가',won(p.limitPrice));row('예상 비용',won(p.feeKrw));
    row('남은 시간',remaining(p),'prop-left');
    row('만든 시각',when(p.createdAt,ctx.today()));
    const m=p.minuteStudy;
    const pc=n=>Number.isFinite(n)?(n/100).toFixed(2)+'%':'—';
    const detail=m?el('p','prop-reason','완료 분봉 '+(m.asOf||'대기')+' · 1분 '+pc(m.return1mBps)+' · 5분 '+pc(m.return5mBps)+
      ' · 15분 '+pc(m.return15mBps)+' · 뉴스·공시 제목 '+(m.newsCount==null?'조회 실패':m.newsCount+'건 / 위험 키워드 '+m.highRisk+'건')):null;
    add(node,head,reason,detail,review(p),amount,list);
    if(p.blocks?.length){
      const blocks=el('ul','prop-blocks');blocks.setAttribute('aria-label','차단 사유');
      for(const b of p.blocks)blocks.append(el('li',null,modeText(snap.mode,b)));
      node.append(blocks);
    }
    const why=whyDisabled(p,snap);
    const foot=el('footer','prop-foot');
    add(foot,el('small',null,why||(stale?'현재 회차와 제안 상태를 확인해 주세요.':'이번 회차의 승인 목록에 포함됩니다.')));
    node.append(foot);
    return node;
  }

  const reviewButton=$('batch-review');
  reviewButton.addEventListener('click',event=>{
    if(event.isTrusted&&!reviewButton.disabled)ctx.approval.start(ctx.state.snap.batch);
  });
  function drawBatch(snap){
    const n=snap?.batch?.items?.length||0,now=ctx.serverNow();
    const expired=n?ms(snap.batch.expiresAt)<=now:!!snap?.proposals?.length&&
      snap.proposals.every(p=>p.status==='expired'||(p.status!=='used'&&deadline(p)<=now));
    const offline=snap&&!ctx.online(),stale=snap?.connection?.quotes==='stale';
    setText($('prop-help'),offline?'연결 후 현재 제안을 확인하세요. 아래 목록은 마지막 수신값입니다.':
      stale?'시세 지연으로 회차 승인을 보류합니다. 새 시세와 주문 조건을 확인하세요.':
      expired?'제안 유효시간이 지났습니다. 새 판단을 확인해 주세요.':
      snap?.daily?.ready?
      '이 회차는 자동주문 대상입니다. 다시 승인할 필요가 없습니다.':'직접 승인할 때는 이번 회차의 주문 목록만 패스키로 승인합니다.');
    const flow=ctx.approval.current(),disabled=!n||!ctx.online()||!!flow||expired||stale;
    if(disabled&&!flow)moveFocusFrom(reviewButton,$('prop-title'));
    reviewButton.disabled=disabled;
    setText(reviewButton,offline?'연결 후 확인':stale?'시세 지연 · 승인 보류':expired?'제안 시간 만료':n?'이번 회차 '+n+'건 확인':'승인할 주문 없음');
  }
  function drawProposals(snap,active=currentProposals(snap,ctx.state.link,ctx.serverNow())){
    drawBatch(snap);
    const list=[...(snap?.proposals||[])].sort((a,b)=>(rank[a.status]??9)-(rank[b.status]??9)||ms(b.createdAt)-ms(a.createdAt));
    const current=new Set(active);
    const flow=ctx.approval.current();
    const paper=snap?.circuit?.state==='ok'&&snap.circuit.paper===true;
    const reference=snap?.analysis?.reference;
    paint($('props'),{list,flow,paper,reference,mode:snap?.mode,active:active.map(p=>p.id),why:list.map(p=>snap&&whyDisabled(p,snap)),today:ctx.today()},node=>{
      // 시세와 위험 상태가 바뀌어도 같은 제안의 펼친 근거와 키보드 초점은 유지한다.
      const expanded=new Set([...node.querySelectorAll('.prop details[open]')].map(d=>d.closest('.prop').dataset.id));
      node.replaceChildren(...list.map(p=>{
        const item=card(p,snap,current.has(p)),details=item.querySelector('.prop-review details');
        if(details){
          details.open=expanded.has(p.id);
          details.querySelector('summary').dataset.focusKey='review-'+p.id;
        }
        return item;
      }));
      if(!list.length){
        node.append(emptyState('지금 승인할 주문 제안이 없어요',
          paper?'모의 전용 판단은 주문 제안을 만들지 않습니다.':reference?'참고용 판단은 주문에 사용할 수 없습니다.':'Astra가 매수·매도를 판단하고 리스크 검사를 지나면 여기에 나타나요. 관망이면 제안을 만들지 않습니다.'));
      }
    });
  }

  const verdictQuotes=[];
  function drawVerdicts(judged){
    const order={buy:0,sell:1,hold:2};
    const list=judged.list.sort((a,b)=>(order[a.judgement?.action]??3)-(order[b.judgement?.action]??3));
    setText($('verdict-note'),judged.paper?'모의 전용 판단입니다. 실제 주문에는 쓰지 않습니다.':
      judged.reference?'참고용 판단입니다. 주문에는 쓰지 않아요.':judged.previous?'이전 날짜의 판단입니다. 새로 분석하면 갱신됩니다.':
      '감시 종목의 매수·매도·관망 판단과 근거예요. 누르면 차트로 갑니다.');
    paint($('verdicts'),[ctx.today(),list.map(q=>[q.symbol,q.name,q.judgement])],node=>{
      verdictQuotes.length=0;
      node.replaceChildren(...list.map(q=>{
        const j=q.judgement,symbol=q.symbol;
        const item=button(null,'verdict',()=>{ctx.stocks.select(symbol);ctx.goTab('chart');});
        item.dataset.action=j?.action||'none';item.dataset.focusKey='verdict-'+q.symbol;
        const head=el('span','verdict-head');
        const price=el('span','verdict-price'),move=el('em');
        verdictQuotes.push(quoteLabel(price,move));
        add(head,badge(j?.deferred?'보류':j?sideText[j.action]:'판단 전',j?sideTone[j.action]:'none'),el('b',null,q.name),price,move);
        add(item,head,el('span','verdict-reason',j?.reason||'아직 판단이 없어요.'),el('time',null,j?.at?when(j.at,ctx.today()):''));
        return item;
      }));
      if(!list.length)node.append(emptyState('감시 종목이 없어요','시세를 받으면 시가총액 상위 종목이 표시돼요.'));
    });
    list.forEach((quote,i)=>verdictQuotes[i](quote));
  }

  function drawPaper(snap){
    const {paper:p,unavailable,warning}=paperStatus(snap?.paper);
    const status=staleLabel(snap,ctx.state.link),error=$('paper-error');
    if(!warning)moveFocusFrom(error,$('paper-title'));
    error.hidden=!warning;
    setText(error,warning&&!ctx.online()?'마지막 수신 · '+warning:warning);
    if(unavailable){
      moveFocusFrom($('paper-body'),error);
      $('paper-tip').hidden=true;
      setText($('paper-tip'),'');
    }
    $('paper-facts').hidden=$('paper-body').hidden=unavailable;
    const costs=paperCostNote(p?.costs);
    $('paper-cost-note').hidden=!costs;
    setText($('paper-cost-note'),costs);
    paint($('paper-liquidation'),[p?.equityKrw,p?.liquidation,status],node=>{
      const view=paperLiquidation(p);
      node.hidden=!view;
      $('paper-net-state').hidden=!view||!status;
      setText($('paper-net-state'),view?status:'');
      setText($('paper-net-equity'),view?.equity);
      setText($('paper-net-pnl'),view?.pnl);
      setText($('paper-net-rate'),view?.rate);
      setText($('paper-exit-cost'),view?.cost);
    });
    paint($('paper-facts'),p?[p.equityKrw,p.cashKrw,p.returnRate,p.holdings?.length,p.fills?.length,status]:null,node=>{
      const fact=(k,v,t)=>{const d=el('div');const dd=el('dd',null,v);if(t)dd.dataset.tone=t;add(d,el('dt',null,k),dd);return d;};
      const ratio=finite(p?.returnRate)?p.returnRate:null; // 서버 값은 비율(0.01 = 1%)
      node.replaceChildren(fact(status&&p?'마지막 모의 평가액':'모의 평가액',won(p?.equityKrw)),fact('모의 현금',won(p?.cashKrw)),
        fact('모의 수익률',paperRate(ratio),tone(ratio)),fact('보유 · 최근 체결',p?(p.holdings.length+'종목 · '+p.fills.length+'건'):'—'));
    });
    const points=(p?.equity||[]).filter(q=>finite(q.totalKrw)&&finite(ms(q.at))).map(q=>({t:new Date(ms(q.at)).toISOString(),v:q.totalKrw}));
    const sig=points.length+'|'+(points.at(-1)?.t||'')+'|'+(points.at(-1)?.v||'');
    if(sig!==paperSig){
      paperSig=sig;
      paperChart.set({series:[{name:'모의 평가액',points,color:chartColors.ORANGE,width:1.8,fill:'rgba(228,87,42,.12)'}],
        ref:points[0]?{v:points[0].v,label:'시작 '+manwon(points[0].v)}:null,empty:'모의 자동매매를 켜면 기록이 쌓여요'});
    }
    paint($('paper-holdings'),p?.holdings||null,node=>{
      node.replaceChildren(...(p?.holdings||[]).map(h=>{
        const li=el('li');const pnl=el('em',null,signedWon(h.pnlKrw));pnl.dataset.tone=tone(h.pnlKrw);
        add(li,el('b',null,h.name),el('span',null,plain(h.shares)+'주 · 평단 '+won(h.avgPrice)),pnl);return li;
      }));
      if(!p?.holdings?.length)node.append(el('li','list-empty','모의 보유 없음'));
    });
    const fills=[...(p?.fills||[])].sort((a,b)=>ms(b.at)-ms(a.at)).slice(0,30);
    paint($('paper-fills'),fills,node=>{
      node.replaceChildren(...fills.map(f=>{
        const li=el('li');
        add(li,badge(sideText[f.side],sideTone[f.side]),el('b',null,f.name),el('span',null,plain(f.shares)+'주 × '+won(f.price)),el('time',null,when(f.at,ctx.today())));
        if(finite(f.feeKrw)&&finite(f.slippageKrw))
          li.append(el('small',null,'추정 수수료·세금 '+won(f.feeKrw)+' · 체결가 차이 '+won(f.slippageKrw)));
        return li;
      }));
      if(!fills.length)node.append(el('li','list-empty','모의 체결 없음'));
    });
  }

  function viewCandidates(shortcut=false){
    const enroll=!ctx.state.snap?.account?.enrolled;
    ctx.goTab(enroll?'dashboard':'orders');
    requestAnimationFrame(()=>{
      const first=enroll?document.querySelector('.enroll-go'):
        (shortcut&&document.querySelector('.prop-approve:enabled'))||$('prop-title');
      first?.focus({preventScroll:true});
      (first?.closest('.prop')||$(enroll?'enroll-card':'prop-title'))?.scrollIntoView({block:'center'});
    });
  }
  $('candidate-view').setAttribute('aria-keyshortcuts','Alt+J');
  $('candidate-view').addEventListener('click',()=>viewCandidates());
  window.addEventListener('keydown',event=>{
    if(!event.isTrusted||event.repeat||event.isComposing||event.code!=='KeyJ'||!event.altKey||
       event.ctrlKey||event.shiftKey||event.metaKey||document.hidden||!document.hasFocus()||
       document.querySelector('dialog[open]')||$('candidate-alert').hidden||ctx.approval.current())return;
    event.preventDefault();
    viewCandidates(true);
  });
  function notify(snap,active=currentProposals(snap,ctx.state.link,ctx.serverNow())){
    const list=ctx.state.displayFault?[]:active.filter(p=>p.status==='ready'||p.registrationRequired).sort((a,b)=>deadline(a)-deadline(b));
    setText($('prop-count'),list.filter(p=>p.status==='ready').length);
    if(!list.length)moveFocusFrom($('candidate-alert'),ctx.state.tab==='orders'?$('prop-title'):$('site-main'));
    $('candidate-alert').hidden=!list.length;
    if(!list.length){setText($('candidate-names'),'');setText($('candidate-clock'),'');return;}
    const names=list.slice(0,2).map(p=>p.name+' '+sideText[p.side]).join(' · ');
    setText($('candidate-names'),(snap.mode==='demo'?'[데모] ':'')+(snap.daily?.ready?'[자동주문 대상] ':'')+names+(list.length>2?' 외 '+(list.length-2)+'건':''));
    setText($('candidate-clock'),'남은 시간 '+remaining(list[0])+' · '+hms(deadline(list[0]))+' KST '+(list.length>1?'첫 만료':'만료'));
    setText($('candidate-view'),(snap.account?.enrolled?'후보 보기':'패스키 등록 필요')+' · Alt+J');
  }

  ctx.approval.onChange(()=>{if(ctx.state.snap)drawProposals(ctx.state.snap);});

  return {
    render(snap){
      const active=currentProposals(snap,ctx.state.link,ctx.serverNow());
      notify(snap,active);
      const judged=orderJudgements(snap,ctx.state.link);
      drawAstra(snap,judged);drawAuto(snap);drawProposals(snap,active);drawVerdicts(judged);drawPaper(snap);
    },
    tick(){
      const snap=ctx.state.snap;
      drawBatch(snap);
      notify(snap);
      if(!snap?.proposals?.length)return;
      let expired=false;
      for(const node of $('props').querySelectorAll('.prop')){
        const p=snap.proposals.find(q=>q.id===node.dataset.id);
        if(!p)continue;
        const left=node.querySelector('.prop-left');setText(left,remaining(p));
        if(p.status!=='used'&&deadline(p)<=ctx.serverNow()&&node.dataset.status!=='expired')expired=true;
      }
      if(expired){drawProposals(snap);ctx.approval.check();}
    },
  };
}
