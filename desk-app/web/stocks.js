// 종목 차트 탭.
import {$,add,badge,button,changeRatio,el,emptyState,finite,hms,isCalendarDay as dateOK,kstDay,moveFocusFrom,paint,pct,plain,quoteLabel,setText,share,sideText,sideTone,signedWon,staleLabel,tone,when,won,dayLabel} from './dom.js';
import {mountCandleChart} from './candles.js';
import {judgementView} from './circuit.js';

const studyKeys=['cash','passive','trend','prior','guarded','patient'];
function asRate(bps,signed=true){
  // 작은 손실이나 낙폭이 0.00%로 사라지지 않게 한다.
  const n=Math.abs(bps),digits=n===0||n>=.5?2:n>=.005?4:6;
  return signed?pct(bps/10000,digits):(bps/100).toFixed(digits)+'%';
}
const dailyBp=bps=>(bps>0?'+':'')+plain(bps,Math.abs(bps)<.01&&bps!==0?4:2);

// 비교 화면은 서버가 계산한 표를 그대로 읽는다. 전략을 성과순으로 고르거나 신호를 만들지 않는다.
export function portfolioView(data,demo=false){
  if(!data)return null;
  if(data.status==='insufficient')return {summary:'자료 부족',message:'준비 61일과 비교 252일에 해당하는 공통 일봉이 필요합니다.'};
  const unavailable={summary:'비교 보류',message:'감시 종목 비교를 완료하지 못했습니다. 선택 종목의 결과는 위에서 확인하세요.'};
  if(data.status!=='ok'||!dateOK(data.first)||!dateOK(data.last)||data.first>=data.last||
     data.sessions!==252||!Number.isSafeInteger(data.symbols)||data.symbols<1||data.symbols>12||data.costBps!==60||
     typeof data.synthetic!=='boolean'||!Array.isArray(data.rows)||data.rows.length!==studyKeys.length||
     !Array.isArray(data.limitations)||!data.limitations.every(t=>typeof t==='string'))return unavailable;
  const rows=studyKeys.map(key=>data.rows.find(r=>r?.key===key));
  if(rows.some(r=>!r||typeof r.label!=='string'||!r.label.trim()||![r.netBps,r.stressBps,r.drawdownBps].every(finite)||
     r.stressBps>r.netBps||r.drawdownBps<0||!Number.isSafeInteger(r.entries)||r.entries<0))return unavailable;
  const e=data.effect,ci=e?.meanInterval95Bps;
  const prior=rows.find(r=>r.key==='prior'),guarded=rows.find(r=>r.key==='guarded');
  // 두 누적 수익률과 차이를 각각 0.0001bp 단위로 반올림한다.
  if(!finite(e?.netGapBps)||Math.abs(guarded.netBps-prior.netBps-e.netGapBps)>3*.00005||!Number.isSafeInteger(e?.savedCostKrw)||
     ci!==null&&(!Array.isArray(ci)||ci.length!==2||!ci.every(finite)||ci[0]>ci[1]))return unavailable;
  const cost=e.savedCostKrw===0?'비용 차이 없음':'비용 '+won(Math.abs(e.savedCostKrw))+(e.savedCostKrw>0?' 절감':' 증가');
  const loss=prior.netBps<0&&guarded.netBps<0?' · 두 규칙 모두 누적 손실':'';
  const capital=Number.isSafeInteger(data.capitalKrw)&&data.capitalKrw>0?' · 가상 원금 '+won(data.capitalKrw):'';
  return {
    summary:(demo||data.synthetic?'데모 · 가상 시세 · ':'')+data.symbols+'종목 · '+data.sessions+'거래일',
    message:data.first+' ~ '+data.last+capital+' · 체결가 차이 포함 왕복 추정 비용 '+(data.costBps/100).toFixed(2)+'%',
    rows:rows.map(r=>({key:r.key,label:r.label,values:[
      asRate(r.netBps),asRate(r.stressBps),asRate(r.drawdownBps,false),plain(r.entries)+'건',
    ]})),
    difference:'누적 수익률 차이 '+asRate(e.netGapBps)+'p · '+cost+loss,
    interval:ci?'일수익률 차이 평균의 95% 블록 재표집 구간 '+dailyBp(ci[0])+' ~ '+dailyBp(ci[1])+'bp/일'+
      (ci[0]<=0&&ci[1]>=0?' · 0 포함':''):'일수익률 차이 평균의 95% 구간을 계산할 수 없습니다.',
    limitations:data.limitations,
  };
}

function drawPortfolioStudy(data,demo){
  const panel=$('portfolio-study'),view=portfolioView(data,demo);
  panel.hidden=!view;panel.open=false;
  $('portfolio-rules').open=false;
  $('portfolio-body').hidden=!view?.rows;
  $('portfolio-rows').replaceChildren();
  $('portfolio-limits').replaceChildren();
  setText($('portfolio-summary'),view?.summary);
  setText($('portfolio-message'),view?.message);
  setText($('portfolio-difference'),view?.difference);
  setText($('portfolio-interval'),view?.interval);
  if(!view?.rows)return;
  const headers=['비용 후 누적','비용 2배','최대 낙폭','진입 체결'];
  for(const row of view.rows){
    const th=el('th',null,row.label);th.scope='row';
    const tr=add(el('tr'),th);tr.dataset.rule=row.key;
    for(const [i,text] of row.values.entries()){
      const cell=el('td',null,text);cell.dataset.label=headers[i];
      cell.setAttribute('aria-label',text);
      tr.append(cell);
    }
    $('portfolio-rows').append(tr);
  }
  $('portfolio-limits').append(...view.limitations.map(note=>el('li',null,note)));
}

// watch의 앞부분만 엔진이 확인한 감시 목록이다. 뒤의 추가 보유분은 차트에서만 사용한다.
export function studyScope(symbol,snap,online){
  const day=snap?.market?.day,watch=Array.isArray(snap?.watch)?snap.watch:[];
  const declared=!!snap&&(Object.hasOwn(snap,'watchDay')||Object.hasOwn(snap,'watchCount'));
  const count=declared?snap.watchCount:watch.length;
  const valid=Number.isSafeInteger(count)&&count>0&&count<=watch.length;
  const codes=valid?watch.slice(0,count).map(q=>q?.symbol):[];
  const confirmed=!declared||(valid&&snap.watchDay===day&&new Set(codes).size===count&&
    codes.every(code=>typeof code==='string'&&/^[0-9A-Z]{6}$/.test(code)));
  const reason=!online?'다시 연결되면 비교할 수 있습니다.':
    !dateOK(day)?'거래일을 확인한 뒤 비교할 수 있습니다.':
    !confirmed?'오늘 감시 종목 목록을 확인한 뒤 비교할 수 있습니다.':
    !symbol?'비교할 종목을 선택해 주세요.':
    declared&&!codes.includes(symbol)?'오늘 감시 목록에 없는 보유 종목입니다. 차트는 계속 확인할 수 있습니다.':'';
  const key=JSON.stringify([symbol,day,snap?.mode,online,snap?.stop?.active,snap?.stop?.at,declared,snap?.watchDay,count,codes]);
  return {key,reason,sample:declared&&confirmed?Math.min(count,12):null};
}

// 시세만 갱신되면 보고서를 유지한다. 종목·감시 순서·거래일·연결·정지 상태가 바뀌면 늦은 결과도 무효화한다.
export function initStrategyStudy(ctx){
  const studyButton=$('study-run'),studyOutput=$('study-result');
  let selected='',shown='',requestId=0;
  const percent=v=>finite(v)?(v/100).toFixed(2)+'%':'자료 없음';
  studyButton.addEventListener('click',async()=>{
    const symbol=selected,scope=studyScope(symbol,ctx.state.snap,ctx.online());
    if(studyButton.disabled||scope.reason||shown!==scope.key)return;
    const id=++requestId;
    drawPortfolioStudy(null);
    setText(studyOutput,'완료 일봉과 수급을 대조하고 있습니다…');
    const r=await ctx.run('research',{symbol},{button:studyButton});
    if(id!==requestId||shown!==studyScope(symbol,ctx.state.snap,ctx.online()).key)return;
    if(!r?.ok||!r.result){setText(studyOutput,'비교 자료를 가져오지 못했습니다.');return;}
    const {study:s,flow:f,documents:d,fills:h,comparison:c,portfolioStudy:portfolio}=r.result;
    if(scope.sample&&(s?.market?.n>scope.sample||portfolio?.status==='ok'&&portfolio.symbols!==scope.sample)){
      setText(studyOutput,'오늘 감시 목록과 비교 표본이 다릅니다. 다시 비교해 주세요.');return;
    }
    drawPortfolioStudy(portfolio,ctx.state.snap.mode==='demo');
    if(!Array.isArray(s?.results)||!s.results.length||s.results.some(x=>!x||!Number.isSafeInteger(x.trades))||
       !Array.isArray(c?.reasons)||!h){
      setText(studyOutput,'선택 종목의 비교 자료가 부족합니다.');return;
    }
    const lines=[
      (s.last||'기준일 없음')+' · 완료 일봉 '+s.count+'개 · 감시 상위 표본 '+(s.market?.n??0)+'종목 중 20일 상승 '+(s.market?.pct??'—')+'% · '+(s.market?.regime??'판정 보류'),
      '조회 당시 Astra '+c.action+' / 비교 전략 '+c.label+' · '+(c.reasons.join(' · ')||'연구 조건 충족'),
      finite(f?.foreign)&&finite(f?.institution)?'KRX 5거래일 순매수 · 외국인 '+f.foreign.toLocaleString()+'주 / 기관 '+f.institution.toLocaleString()+'주':'수급 자료 부족',
      d?'24시간 로컬 원문 · 뉴스 '+d.news+'건 / 공시 '+d.filing+'건 · 위험 '+d.risk+' / 긍정 '+d.positive+' / 정정 '+d.correction+' / 불확실 '+d.uncertain+'문장':'원문 파일 형식 확인 필요',
      ...s.results.map((x,i)=>(i?'장세 전환':'기본 추세')+' · '+x.trades+'건 중 '+x.wins+'건 이익 · 누적 '+percent(x.net)+' · 최대 낙폭 '+percent(finite(x.drawdown)?Math.abs(x.drawdown):null)+' · 최근 30% 구간 '+percent(x.late)+' ('+x.lateTrades+'건)'+(x.open?' · 미청산 제외':'')),
      '앱 체결 선입선출 · '+(h.shares?h.shares+'주 추정 손익 '+won(h.net):'매칭 없음')+' · 미매칭 매도 '+h.unmatched+'주',
      '다음 시가 진입 후 5거래일 보유, 이후 시가 청산 가정 · 매수 0.2%, 매도 0.4% 비용에 체결가 차이 각 0.1%를 포함했습니다. 현재 표본 기준이며 Astra 실적이 아닙니다.'
    ];
    studyOutput.replaceChildren(...lines.map(line=>el('p',null,line)));
  });
  return (symbol,snap)=>{
    selected=symbol;
    const {key,reason,sample}=studyScope(symbol,snap,ctx.online());
    if(key!==shown){
      shown=key;requestId++;
      setText(studyOutput,reason||'선택 종목과 감시 상위 '+(sample??12)+'종목의 최대 400일 일봉을 조회합니다.');
      moveFocusFrom($('portfolio-study'),studyOutput);
      drawPortfolioStudy(null);
    }
    if(reason)moveFocusFrom(studyButton,studyOutput);
    if(!studyButton.dataset.busy)studyButton.disabled=!!reason;
  };
}

export function initStocks(ctx){
  const prefs=ctx.state.prefs;
  // 이전 5일 설정과 처음 여는 차트는 40거래일로 표시한다.
  if(![20,40,60].includes(prefs.bars)){
    prefs.bars=40;
    ctx.savePrefs();
  }
  prefs.kind??='candle';
  if(!['session','1','5','15','daily'].includes(prefs.frame))prefs.frame='session';
  let selected='',loading=false,source='',revision=0;
  const cache=new Map();
  function getDetail(snap){
    const mode=snap?.mode,day=snap?.market?.day;
    const next=[mode,day,selected,ctx.online()].join('|');
    if(next!==source){source=next;revision++;}
    if(!selected||!dateOK(day)||!snap.hasIntraday||ctx.state.tab!=='chart'||document.hidden)return null;
    const symbol=selected,now=ctx.serverNow();
    const existing=cache.get(symbol);
    const current=existing?.day===day&&existing.mode===mode?existing:null;
    const due=!current||now-current.at>=(current.error?15000:snap.market.analysisActive?60000:600000);
    if(ctx.online()&&!loading&&due&&!ctx.approval?.current()){
      const id=revision;
      loading=true;
      ctx.run('intraday',{symbol},{quiet:true}).then(r=>{
        if(id===revision&&ctx.online()&&day===ctx.state.snap?.market?.day&&mode===ctx.state.snap?.mode){
          const data=r?.ok&&r.result&&(r.result.day===undefined||r.result.day===day)?r.result:null;
          cache.set(symbol,{day,mode,at:ctx.serverNow(),error:!data,data});
        }
        loading=false;draw(ctx.state.snap);
      });
    }
    return current;
  }
  const chart=mountCandleChart($('stock-chart'),$('stock-tip'));

  function choice(attr,key){
    const all=[...document.querySelectorAll('[data-'+attr+']')];
    const show=()=>{for(const b of all)b.setAttribute('aria-pressed',String(b.dataset[attr]===String(prefs[key])));};
    for(const b of all)b.addEventListener('click',()=>{prefs[key]=key==='bars'?Number(b.dataset[attr]):b.dataset[attr];ctx.savePrefs();show();draw(ctx.state.snap);});
    show();
  }
  choice('bars','bars');choice('kind','kind');choice('frame','frame');

  // 감시 종목 + 감시 목록에 없는 보유 종목
  function symbols(snap,judged){
    const list=judged.list;
    for(const h of snap?.portfolio?.holdings||[])if(!list.some(q=>q.symbol===h.symbol))list.push({symbol:h.symbol,name:h.name,sector:h.sector,price:h.price,bars:[],judgement:null});
    return list;
  }

  // 오늘 현재가를 마지막 봉에 반영한다.
  function liveBars(q,snap){
    const bars=(q.bars||[]).filter(b=>[b.open,b.high,b.low,b.close].every(finite)).map(b=>({...b}));
    if(staleLabel(snap,ctx.state.link))return bars;
    const day=snap.market?.day,quoteDay=q.at?kstDay(q.at):day;
    if(!bars.length||!finite(q.price)||!(q.price>0)||quoteDay!==day||!['open','closing'].includes(snap.market?.phase))return bars;
    const last=bars.at(-1);
    if(last.date===day)Object.assign(last,{open:q.open||last.open,close:q.price,high:Math.max(last.high,q.high||0,q.price),low:Math.min(last.low,q.low||Infinity,q.price),volume:q.volume??last.volume,live:true});
    else if(last.date<day&&q.open>0&&q.volume>0)bars.push({date:day,open:q.open,high:Math.max(q.high||q.open,q.price),low:Math.min(q.low||q.open,q.price),close:q.price,volume:q.volume,live:true});
    return bars;
  }

  const drawStudy=initStrategyStudy(ctx);
  const symbolRows=[];
  function draw(snap){
    const judged=judgementView(snap,ctx.state.link);
    const status=staleLabel(snap,ctx.state.link);
    const scope=judged.paper?'모의':judged.reference?'참고':judged.previous?'이전':'';
    const list=symbols(snap,judged),holdings=snap?.portfolio?.holdings||[];
    setText($('symbols-count'),list.length);
    if(!list.some(q=>q.symbol===selected))selected=list[0]?.symbol||'';
    const held=new Set(holdings.map(h=>h.symbol));
    paint($('symbol-list'),{scope,list:list.map(q=>[q.symbol,q.name,q.judgement?.action,q.judgement?.deferred,held.has(q.symbol)])},node=>{
      symbolRows.length=0;
      node.replaceChildren(...list.map(q=>{
        const symbol=q.symbol,li=el('li'),b=button(null,'symbol',()=>api.select(symbol));
        b.dataset.focusKey='symbol-'+symbol;
        const name=el('span','symbol-name');
        add(name,el('b',null,q.name),el('small',null,symbol+(held.has(symbol)?' · 보유':'')));
        const amount=el('b'),move=el('em'),price=add(el('span','symbol-price'),amount,move);
        symbolRows.push({button:b,update:quoteLabel(amount,move)});
        const j=q.judgement;
        add(b,name,price,j?badge(scope||(j.deferred?'보류':sideText[j.action]),scope?'flat':sideTone[j.action]):el('span','badge-space'));
        li.append(b);return li;
      }));
      if(!list.length)node.append(el('li','list-empty','시세를 받으면 종목이 표시돼요.'));
    });
    list.forEach((quote,i)=>{
      const cell=symbolRows[i],current=quote.symbol===selected;
      if(cell.selected!==current){cell.button.setAttribute('aria-pressed',String(current));cell.selected=current;}
      cell.update(quote);
    });

    const q=list.find(x=>x.symbol===selected);
    drawStudy(selected,snap);
    const holding=holdings.find(h=>h.symbol===selected);
    setText($('stock-name'),q?q.name:'종목을 골라 주세요');
    setText($('stock-meta'),q?[q.symbol,q.market,q.sector,q.at?when(q.at,ctx.today())+' 시세':'',status].filter(Boolean).join(' · '):'—');
    setText($('stock-price'),won(q?.price));
    const ratio=q?changeRatio(q):null,change=$('stock-change');
    setText(change,q&&finite(q.change)?signedWon(q.change)+' ('+pct(ratio)+')':'전일 대비 —');change.dataset.tone=tone(ratio);

    const info=getDetail(snap),detail=info?.data,frame=prefs.frame;
    const daily=frame==='daily',session=frame==='session';
    $('daily-range').hidden=!daily;
    const bars=daily?(q?liveBars(q,snap):[]).slice(-prefs.bars):detail?.frames?.[frame]||[];
    const unit=daily?'일봉':session?'정규장 5구간':frame+'분봉';
    const message=!ctx.online()?'앱 연결 후 분봉을 확인할 수 있습니다.':
      !snap?.hasIntraday?'분봉이 제공되지 않습니다. 일봉을 선택할 수 있습니다.':
      info?.error||detail?.failed?'분봉 조회 실패 · 다음 갱신 대기':!detail?'분봉 조회 중…':'해당 시간의 체결 자료 없음';
    const m=detail?.study;
    const pc=n=>Number.isFinite(n)?(n/100).toFixed(2)+'%':'—';
    setText($('stock-minute'),m?[
      '완료 1분봉 '+(m.asOf?m.asOf+' 기준':'대기')+' · 1분 '+pc(m.return1mBps)+' · 5분 '+pc(m.return5mBps)+' · 15분 '+pc(m.return15mBps),
      '거래량 가중 평균가 대비 '+pc(m.vwapDistanceBps)+' · 직전 5분 대비 거래량 '+(m.volume5mPct==null?'—':m.volume5mPct+'%'),
      '직전 15분 고가 대비 '+pc(m.priorHighBps)+' · 저가 대비 '+pc(m.priorLowBps)+' · 직전 15분 평균 대비 1분 거래량 '+(m.volume1mPct==null?'—':m.volume1mPct+'%'),
      '조회 '+hms(detail.at)+' KST'+(detail.failed?' · 분봉 갱신 실패':'')
    ].join('\n'):'');
    const items=Array.isArray(detail?.items)?detail.items:[];
    paint($('stock-news'),[selected,detail?.at,items,m,status],node=>{
      node.replaceChildren();
      if(!m)return;
      node.append(el('b',null,(status?'마지막 조회 전 ':'최근 ')+'24시간 뉴스·공시 제목 · '+
        (m.newsCount==null?'조회 실패':m.newsCount+'건 · 직전 1시간 '+m.recentNews+'건 · 출처 '+m.newsSources+'곳')));
      if(m.newsCount)node.append(el('p',null,'제목 키워드 · 위험 '+m.highRisk+' · 부정 '+m.negative+' · 긍정 '+m.positive+' · 불확실 '+m.uncertain+(m.conflict?' · 상반된 제목 주의':'')+' · 본문 미확인'));
      for(const n of items)node.append(el('p',null,when(n.at,ctx.today())+' · '+(n.source||'출처 미상')+' · '+n.title));
    });
    const s=q?.study;
    const result=x=>x.samples?x.samples+'회 평균 '+(x.averageBps/100).toFixed(2)+'%':'표본 없음';
    setText($('stock-study'),s?'완료 일봉 기준 · 5일선 '+won(s.ma5)+' · 20일선 '+won(s.ma20)+' · 20일 저가 '+won(s.low)+' / 고가 '+won(s.high)+
      '\n5일·20일 동반 상승 후 '+result(s.up)+' · 동반 하락 후 '+result(s.down)+
      '\n다음 시가 매수 후 5거래일째 종가 매도 가정 · 추정 비용 반영 · Astra 실적과 별개':'완료 일봉 자료 대기');
    const marks=[];
    if(!session&&q&&finite(q.price)&&q.price>0&&bars.length&&(daily||bars.at(-1).live))marks.push({v:q.price,label:status?'마지막 시세':'현재가',color:'#10241f',dash:[3,4]});
    const inView=price=>daily||bars.length&&price>=Math.min(...bars.map(b=>b.low))&&price<=Math.max(...bars.map(b=>b.high));
    if(holding&&finite(holding.avgPrice)&&bars.length&&inView(holding.avgPrice))marks.push({v:holding.avgPrice,label:'내 평단',color:'#75500f',dash:[6,3],below:holding.avgPrice<q.price});
    chart.set({key:selected+'|'+frame+'|'+prefs.bars,bars,kind:prefs.kind,marks,empty:q?(daily?'일봉 자료가 아직 없어요':message):'종목을 골라 주세요'});

    const period=$('stock-period');period.replaceChildren();
    if(!daily){
      add(period,el('span',null,unit+' · '+bars.length+'개'),el('small',null,(detail?.day||'')+(session?' · 09:00 / 10:15 / 11:30 / 12:45 / 14:00 시작 · 15:30 종료':' · 통합 체결 기준')+' · 속이 빈 봉은 진행 중'));
    }else if(bars.length>1){
      const diff=bars.at(-1).close-bars[0].close,r=bars[0].close?diff/bars[0].close:null;
      const b=el('b',null,signedWon(diff)+' ('+pct(r)+')');b.dataset.tone=tone(diff);
      add(period,el('span',null,bars.length+'거래일'),b,el('small',null,dayLabel(bars[0].date)+' 종가 대비 · 최고 '+won(Math.max(...bars.map(x=>x.high)))+' · 최저 '+won(Math.min(...bars.map(x=>x.low)))));
    }else period.append(el('span',null,'기간 변화 —'));
    $('stock-chart').setAttribute('aria-label',q?q.name+' '+unit+' '+(prefs.kind==='line'?'선':'캔들')+' 차트와 거래량'+(bars.length?'. 마지막 종가 '+won(bars.at(-1).close):''):'종목 일봉 차트');

    const history=(snap?.judgements||[]).filter(j=>j.symbol===selected&&j.at!==q?.judgement?.at).slice(0,5);
    paint($('stock-judgement'),{s:selected,j:q?.judgement,history,scope,status,online:ctx.online(),today:ctx.today()},node=>{
      node.replaceChildren();
      const j=q?.judgement;
      if(!j){node.append(ctx.online()?emptyState('현재 회차의 판단이 없어요','판단·주문 탭에서 분석 상태를 확인할 수 있습니다.'):
        emptyState('현재 판단 확인 대기','앱 연결이 복구되면 이번 회차의 판단을 표시합니다.'));}
      else{
        const head=el('p','judge-now');add(head,badge(j.deferred?sideText[j.deferred]+' 보류':sideText[j.action],sideTone[j.action]),
          scope?el('span','tag',scope+' 판단 · 주문 불가'):status?el('span','tag','시세 지연 · 판단 시점 기준'):null,el('time',null,when(j.at,ctx.today())));
        add(node,head,el('p','judge-reason',j.reason));
      }
      if(history.length){
        const ol=el('ol','judge-history');
        for(const h of history){const li=el('li');add(li,el('time',null,when(h.at,ctx.today())),badge(sideText[h.action],sideTone[h.action]),el('span',null,won(h.price)+(h.reference?' · 참고':h.paper?' · 모의':'')));li.title=h.reason||'';ol.append(li);}
        add(node,el('h3',null,'지난 판단'),ol);
      }
    });
    paint($('stock-holding'),{s:selected,h:holding||null,per:snap?.limits?.perStockKrw,has:!!snap?.portfolio},node=>{
      if(!holding){node.replaceChildren(el('p','muted',snap?.portfolio?'보유하지 않은 종목이에요.':'계좌를 아직 조회하지 못했어요.'));return;}
      const list=el('dl','facts');
      const row=(k,v,t)=>{const d=el('div'),dd=el('dd',null,v);if(t)dd.dataset.tone=t;add(d,el('dt',null,k),dd);list.append(d);};
      row('수량',plain(holding.shares)+'주'+(holding.sellable<holding.shares?' (매도 가능 '+plain(holding.sellable)+')':''));
      row('평단',won(holding.avgPrice));row('평가액',won(holding.valueKrw));
      row('평가손익',signedWon(holding.pnlKrw),tone(holding.pnlKrw));
      row('종목 한도 사용',share(snap.limits?.perStockKrw?holding.valueKrw/(holding.stockLimitKrw??snap.limits.perStockKrw):null));
      node.replaceChildren(list);
    });
  }

  const api={
    select(symbol){selected=symbol;if(ctx.state.snap)draw(ctx.state.snap);},
    render:draw,
  };
  return api;
}
