// Local, read-only atlas of candidate research tools. Opening this view never contacts an API.
const GROUPS = [
  ['agents', '분석 에이전트', 'Agents'], ['research', '리서치', 'Research'],
  ['signals', '데이터·신호', 'Signals'], ['backtest', '모의 검증', 'Backtest'],
  ['orders', '주문 인프라', 'Orders'],
];
const entries = [
  [0,'TauricResearch/TradingAgents','토론·위험 검토','상반된 분석이 같은 근거를 되풀이하는지 비교할 후보.'],
  [0,'virattt/ai-hedge-fund','다중 관점 분석','서로 다른 투자 관점의 의견과 당시 근거를 나눠 기록하는 방식 검토.'],
  [0,'HKUDS/Vibe-Trading','연구 작업 흐름','자료 수집에서 모의 검증까지 단계별 입출력을 구분하는 방식 검토.'],
  [0,'roan-maverick/ai-trading-strategy-agents','전략 후보 연구','후보 생성과 표본 밖 평가를 분리할 때 참고할 항목.'],
  [0,'AI4Finance-Foundation/FinRobot','금융 연구 역할','금융 분석 역할 사이에 자료 출처가 보존되는지 살펴볼 후보.'],
  [0,'virattt/dexter','자료 조사','질문별 조사 경로와 원문 근거를 결론에 연결하는 방식 검토.'],
  [1,'stefan-jansen/machine-learning-for-trading','연구 절차','시계열 분할과 거래비용을 반영한 평가 절차 검토.'],
  [1,'google-research/timesfm','시계열 예측','예측 기준선과 단순 비교군을 같은 기간에서 대조할 후보.'],
  [1,'roan-maverick/MIT-trader-skill','연구 지침','지침 출처와 재사용 조건을 먼저 확인할 항목.'],
  [2,'roan-maverick/tradingview-indicator-for-ai-agents','신호 구조화','시간·종목·단위가 빠지지 않는 신호 형식 검토.'],
  [2,'dgunning/edgartools','공시 자료','미국 공시 파싱을 자료 추적의 참고로만 검토. 국내 공시 원문을 대체하지 않음.'],
  [2,'TA-Lib/ta-lib-python','기술 지표','지표 초기 구간과 결측 시 출력 처리 비교.'],
  [2,'roan-maverick/tradingview-mathematical-indicator','지표 기록','같은 시각의 신호를 재현하는 데 필요한 입력을 점검할 항목.'],
  [3,'kernc/backtesting.py','전략 백테스트','체결 시점·수수료 가정에 따라 모의 결과가 어떻게 달라지는지 검토.'],
  [3,'stefan-jansen/alphalens-reloaded','팩터 평가','팩터와 이후 수익률의 관계를 표본 밖에서도 확인하는 방식 검토.'],
  [3,'ranaroussi/quantstats','위험 보고서','낙폭과 기간 수익률의 계산 기준을 명시하는 방식 검토.'],
  [4,'AI4Finance-Foundation/FinRL-Trading','실행 구조 참고','모의 실행 기록의 상태 전이를 검토. 주문 연결은 설치하지 않음.'],
  [4,'QuantConnect/mcp-server','도구 인터페이스','연구 요청과 외부 실행 권한을 분리하는 경계 검토.'],
  [4,'hyperliquid-dex/hyperliquid-python-sdk','시장 범위 밖','한국 현물 주식 운용 대상이 아님. 주문·파생상품 기능은 연결하지 않음.'],
  [4,'ib-api-reloaded/ib_async','비동기 상태','사건 수신·연결 복구 개념을 검토. 실계좌 주문은 연결하지 않음.'],
];
export const RESEARCH_STACK_REPOS = Object.freeze(entries.map(([g,slug,topic,note], i) => Object.freeze({
  id:i+1, slug, name:slug.split('/')[1], group:GROUPS[g][0], category:GROUPS[g][1], topic, note,
  status:'검토 예정', url:'https://github.com/'+slug,
})));
const fmt = n => String(n).padStart(2,'0');
const make = (tag, cls, txt) => {
  const e = document.createElement(tag); if(cls) e.className='ors-'+cls;
  if(txt !== undefined) e.textContent=txt; return e;
};
function btn(cls, txt){ const b=make('button',cls,txt); b.type='button'; return b; }
const NS='http://www.w3.org/2000/svg';
function svgEl(tag, attrs) {
  const node=document.createElementNS(NS,tag);
  for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
  return node;
}
function drawNetwork(){
  const svg=svgEl('svg',{viewBox:'0 0 340 280',class:'ors-network','aria-hidden':'true',focusable:'false'});
  const cx=170,cy=140; const point=(deg,r) => {
    const a=(deg-90)*Math.PI/180; return [cx+Math.cos(a)*r,cy+Math.sin(a)*r];
  };
  for(const r of [40,76,118]) svg.append(svgEl('circle',{cx,cy,r,class:'ors-ring'}));
  const points=new Map();
  GROUPS.forEach(([group],g)=>{
    const mid=g*72, [gx,gy]=point(mid,70);
    svg.append(svgEl('path',{d:'M '+cx+' '+cy+' L '+gx+' '+gy,class:'ors-spoke'}));
    const repos=RESEARCH_STACK_REPOS.filter(r=>r.group===group);
    repos.forEach((repo,i)=>{
      const angle=mid+(i-(repos.length-1)/2)*(52/Math.max(1,repos.length-1));
      const [x,y]=point(angle,116);
      const line=svgEl('path',{d:'M '+gx+' '+gy+' L '+x+' '+y,class:'ors-wire'});
      const dot=svgEl('circle',{cx:x,cy:y,r:3.8,class:'ors-dot'});
      svg.append(line,dot); points.set(repo.id,[line,dot]);
    });
    svg.append(svgEl('rect',{x:gx-3,y:gy-3,width:6,height:6,class:'ors-node'}));
  });
  // Original geometric desk owl: not a third-party logo.
  const owl=svgEl('g',{transform:'translate(142 113)',class:'ors-owl','shape-rendering':'crispEdges'});
  const blocks=[
    ['M4 0h8v4h32V0h8v36h-4v8h-8v6H16v-6H8v-8H4z','#ca814d'],
    ['M8 6h12v4h16V6h12v16H8z','#e6a268'],
    ['M9 14h15v3h8v-3h15v15H32v-8h-8v8H9z','#352923'],
    ['M13 17h8v8h-8zm22 0h8v8h-8z','#ffdd9a'],
    ['M24 29h8v4h-4v4h-4z','#844329'],
    ['M16 39h24v4H16z','#a9613e'],
    ['M14 48h9v3h-9zm19 0h9v3h-9z','#f2ae77'],
  ];
  for(const [d,fill] of blocks) owl.append(svgEl('path',{d,fill}));
  svg.append(owl);
  return {svg,select(id){for(const [k,nodes] of points) nodes.forEach(n=>n.classList.toggle('ors-active',k===id));}};
}

/** A 3D renderer is optional; it receives the stage and current selection. Return an optional
 * disposer (or Promise thereof). The stage emits researchstackselect on further selections.
 * The returned unmount function only removes DOM owned by this instance. */
export function mountOfficeResearchStack(host, {mount3D} = {}){
  if(!host?.append) throw new TypeError('Research Stack requires a host element');
  const root=make('section','root'); root.setAttribute('aria-label','리서치 스택');
  const header=make('header','header'), name=make('div','intro');
  name.append(make('p','eyebrow','MARKET DESK   /   RESEARCH LAB'),make('h2','title','리서치 스택'),
    make('p','subtitle','참고 저장소 20개를 역할별로 살펴보는 지도입니다. 항목을 누르면 검토할 내용이 열립니다.'));
  const count=make('div','status'); count.append(make('span','pulse'),make('span','', '참고 자료실 · 주문 미연결'));
  header.append(name,count);
  const board=make('div','board'), left=make('div','rail'), right=make('div','rail');
  left.classList.add('ors-left');right.classList.add('ors-right');
  const middle=make('div','middle'), scope=make('div','scope');
  const cap=make('div','scopebar'), stamp=make('span','label','FIG. 01 / 역할 지도'), modes=make('div','modes');
  const flat=btn('mode','2D 회로'), space=btn('mode','3D 궤도');
  modes.setAttribute('role','group'); modes.setAttribute('aria-label','지도 보기'); modes.append(flat);
  if(typeof mount3D==='function') modes.append(space);
  cap.append(stamp,modes); const stage=make('div','stage'), network=drawNetwork();
  const stageLabel=make('p','axis','WALDO   /   5개 역할 · 20개 자료'); stage.append(network.svg);
  scope.append(cap,stage,stageLabel); middle.append(scope);
  const info=make('article','info'), counter=make('span','serial'), classification=make('span','label');
  const infoTop=make('div','info-top'); infoTop.append(counter,classification);
  const infoName=make('h3','repo-title'),infoTopic=make('p','topic'),infoNote=make('p','note');
  const link=make('a','link','GitHub 원문 ↗');link.target='_blank';link.rel='noopener noreferrer';
  const infoFoot=make('div','info-foot'); infoFoot.append(make('span','pending','검토 예정'),link);
  info.append(infoTop,infoName,infoTopic,infoNote,infoFoot); middle.append(info);
  const meter=make('div','meter');meter.setAttribute('aria-label','역할별 자료 수');
  const meterBars=make('div','meter-bars');
  for(const [key,ko] of GROUPS){
    const n=RESEARCH_STACK_REPOS.filter(r=>r.group===key).length;
    const bucket=make('div','bucket'); const blocks=make('span','cells');
    for(let i=0;i<n;i++) blocks.append(make('i','cell'));
    bucket.append(blocks,make('span','bucket-name',ko+' '+n)); meterBars.append(bucket);
  }
  meter.append(make('p','label','분류 현황 / 자료 수'),meterBars); middle.append(meter);
  const filterLabel=make('label','filter');filterLabel.append(make('span','label','자료 분류'));
  const filter=make('select','select');for(const [id,text] of [['all','전체 자료'],...GROUPS]){
    const option=make('option','',text);option.value=id;filter.append(option);
  }filterLabel.append(filter); left.append(filterLabel);
  const telemetry=make('section','telemetry');telemetry.setAttribute('aria-label','운영 기록');
  const teleBar=make('div','tele-bar'),teleMode=make('span','tele-mode','기록 없음');
  teleBar.append(make('h3','label','운영 기록'),teleMode);const eventList=make('ol','events');
  const empty=make('p','empty','연결된 회차 기록이 없습니다.');telemetry.append(teleBar,eventList,empty);left.append(telemetry);
  const mobileDetail=make('div','mobile-detail');
  const cardMap=new Map(); const log=make('ol','log');const logWrap=make('div','log-wrap');
  logWrap.append(make('span','log-label','열람 기록 · 이 탭'),log);
  const live=make('div','sr');live.setAttribute('aria-live','polite');
  let current,selection=0,disposed=false,mode='2d',gen=0,cleanup=null,spaceHost=null;
  const lineLog=(msg)=>{
    log.prepend(make('li','log-item',msg)); while(log.children.length>3) log.lastChild.remove();
  };
  const notice=msg=>{live.textContent=msg;};
  const setSelected=(repo,announce=true)=>{
    if(disposed||repo.id===current?.id)return;
    current=repo;selection++;
    for(const [id,card] of cardMap){ card.setAttribute('aria-pressed',String(id===repo.id)); }
    counter.textContent=fmt(repo.id)+' / 20';classification.textContent=repo.category;
    infoName.textContent=repo.name;infoTopic.textContent=repo.topic;infoNote.textContent=repo.note;
    link.href=repo.url;link.setAttribute('aria-label', repo.slug+' GitHub 원문 (새 창)');
    mobileDetail.replaceChildren(make('strong','',repo.topic),make('span','',repo.note),link.cloneNode(true));
    cardMap.get(repo.id).after(mobileDetail);network.select(repo.id);
    if(announce){lineLog(fmt(repo.id)+' '+repo.name);notice(repo.name+' · '+repo.category+' · '+repo.status);}
    if(spaceHost)spaceHost.dispatchEvent(new CustomEvent('researchstackselect',{detail:repo}));
  };
  function populate(rail,items){
    let wrap,prev=null;
    for(const repo of items){
      if(repo.group!==prev){
        prev=repo.group;
        const g=GROUPS.find(x=>x[0]===repo.group);
        wrap=make('section','group');wrap.dataset.group=repo.group; const t=make('h3','group-title');
        t.append(make('span','',g[1]),make('small','group-en',g[2]));
        if(items[0].id>1 && repo.id===items[0].id && RESEARCH_STACK_REPOS[repo.id-2].group===repo.group) t.lastChild.textContent+=' / 계속';
        wrap.append(t);rail.append(wrap);
      }
      const b=btn('card');b.append(make('span','id',fmt(repo.id)),make('span','card-name',repo.name));
      b.setAttribute('aria-label',fmt(repo.id)+' '+repo.name+', '+repo.category); b.onclick=()=>setSelected(repo);
      b.onkeydown=e=>{
        const offsets={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1};
        if(!(e.key in offsets)&&e.key!=='Home'&&e.key!=='End')return;
        e.preventDefault();const view=RESEARCH_STACK_REPOS.filter(r=>filter.value==='all'||r.group===filter.value);
        const index=view.indexOf(repo);const id=(e.key==='Home'?view[0]:e.key==='End'?view.at(-1):view[Math.max(0,Math.min(view.length-1,index+offsets[e.key]))]).id;
        setSelected(RESEARCH_STACK_REPOS[id-1]);cardMap.get(id).focus();
      };
      cardMap.set(repo.id,b);wrap.append(b);
    }
  }
  populate(left,RESEARCH_STACK_REPOS.slice(0,10));populate(right,RESEARCH_STACK_REPOS.slice(10));
  filter.onchange=()=>{
    const cat=filter.value;
    for(const part of board.querySelectorAll('.ors-group'))part.hidden=cat!=='all'&&part.dataset.group!==cat;
    if(cat!=='all'&&current.group!==cat)setSelected(RESEARCH_STACK_REPOS.find(r=>r.group===cat));
  };
  function reset3D(){if(typeof cleanup==='function'){try{cleanup();}catch{} }cleanup=null;spaceHost?.remove();spaceHost=null;}
  const setMode=async next=>{
    if(disposed||next===mode||(next==='3d'&&typeof mount3D!=='function'))return;
    const token=++gen;mode=next;reset3D();
    flat.setAttribute('aria-pressed',String(next==='2d')); space.setAttribute('aria-pressed',String(next==='3d'));
    network.svg.style.display=next==='2d'?'':'none';
    stageLabel.textContent=next==='2d'?'WALDO   /   5개 역할 · 20개 자료':'ORBIT   /   자료 탐색용 시각화';
    if(next==='2d'){notice('2D 회로 보기');return;}
    spaceHost=make('div','orbit');stage.append(spaceHost);
    try{
      const initAt=selection;const fn=await mount3D(spaceHost,current);
      if(disposed||gen!==token){if(typeof fn==='function')fn();return;}
      cleanup=typeof fn==='function'?fn:null;
      if(selection!==initAt)spaceHost.dispatchEvent(new CustomEvent('researchstackselect',{detail:current}));
      notice('3D 궤도 보기');
    }catch{
      if(!disposed&&gen===token){await setMode('2d');stageLabel.textContent='3D를 열 수 없어 2D 회로를 표시합니다.';notice(stageLabel.textContent);}
    }
  };
  flat.setAttribute('aria-pressed','true');space.setAttribute('aria-pressed','false');
  flat.onclick=()=>setMode('2d');space.onclick=()=>setMode('3d');
  board.append(left,middle,right);root.append(header,board,logWrap,live);host.append(root);
  setSelected(RESEARCH_STACK_REPOS[0],false);lineLog('자료 지도 열림');
  const dispose=()=>{if(disposed)return;disposed=true;gen++;reset3D();root.remove();};
  dispose.dispose=dispose;
  dispose.update=({modeLabel='',events=[]}={})=>{
    if(disposed)return;
    const recent=Array.isArray(events)?events.filter(e=>typeof e?.label==='string'&&e.label.trim()).slice(0,4):[];
    teleMode.textContent=String(modeLabel|| (recent.length?'회차 기록':'기록 없음')).slice(0,65);
    eventList.replaceChildren();empty.hidden=recent.length>0;
    for(const e of recent){
      const row=make('li','event');if(e.kind==='warning'||e.kind==='error')row.classList.add('ors-alert');
      if(e.time)row.append(make('span','event-time',String(e.time).slice(0,40)));
      row.append(make('span','event-name',e.label.slice(0,140)));eventList.append(row);
    }
  };return dispose;
}
