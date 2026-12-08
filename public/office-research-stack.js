// Local, read-only atlas of candidate research tools. Opening this view never contacts an API.
const GROUPS = [
  ['agents', '분석 에이전트', 'Agents'], ['research', '리서치', 'Research'],
  ['signals', '데이터·신호', 'Signals'], ['backtest', '모의 검증', 'Backtest'],
  ['orders', '주문 인프라', 'Orders'],
];
// Static, source-pinned review. Opening or selecting a card never loads remote content.
const entries = [
  [0,"TauricResearch/TradingAgents","토론·위험 검토","647ae8b7dde9571767a466cae08fe4290ef58f22","docs/usage.md","Apache-2.0","기존 적용","연구를 계획하고 위험·계량 전문가에 위임하며 결과에 출처와 기준일을 남김.","일반·긴급 역할 및 근거 검산이 이미 분리됨. 팀 계획은 호출 증거가 아님.","외부 모델·데이터 설정과 구판 찬반 구조를 가져오지 않음."],
  [0,"virattt/ai-hedge-fund","다중 관점 분석","5c553b5222044f6a5527bd377b4104c50ee0ad28","hedge_fund/paper/ledger.py","MIT","이번 개선","모의 원장을 체크포인트 또는 기록 재생으로 복원.","결정 적용과 가격 평가를 별도로 세고 적용 시각을 기록.","외부 원장 복사·미국 데이터·전체 시스템의 해시 연결 주장 제외."],
  [0,"HKUDS/Vibe-Trading","연구 작업 흐름","9aeed407cff2bce20b30c926843d79d447716eb6","guides/research-lab.md","MIT","기존 적용","훈련 내 후보 선택, 고정 표본 밖 평가, 비용 민감도를 분리.","사전 관찰 기간과 시간순 평가 구간, 동일 조건 비교 및 1×·2× 비용 적용 중.","시세 출처를 인증한 것은 아니며 중국·미국 체결 규칙 제외."],
  [0,"roan-maverick/ai-trading-strategy-agents","전략 후보 연구","545c1767c5605ab9bc8cdde696065fae2785a0cc","atsa.example.yaml","MIT","이번 개선","표본 안팎 Sharpe와 비용 스트레스, 다중 탐색 보정 기준을 구분.","전략 실험실에 DSR(시도 수 보정)·5일 블록 부호 순열검정·4구간 워크포워드·BH 보정·비용 2배 조건을 모두 넘겨야 통과하는 탈락 검사를 추가. 원작보다 엄격한 DSR 95%·워크포워드 3/4 기준.","24시간 탐색, 승자 자동 연결, 원금·수익 보장 제외."],
  [0,"AI4Finance-Foundation/FinRobot","금융 연구 역할","27c21a27fc38b3c15adf912a76e3188310c812ae","finrobot_desktop/README.md","Apache-2.0","기존 적용","결정론적 수치 계산과 생성 모델의 설명을 구분.","비용·제한·증거를 운용 코드가 판단하고 모델 서술을 계산값으로 쓰지 않음.","UI 자료·상표·해외 데이터 복사 제외."],
  [0,"virattt/dexter","자료 조사","534f6be455523c5926eba72bdaf4f914555be5c9","src/evals/run.ts","MIT (README 표기)","기존 적용","도구 호출을 구조화해 남기고 고른 평가 입력을 반복 실행.","필요한 요청·응답 근거만 가려 기록; 누락·오래된 입력은 검산에서 구분.","별도 LICENSE 원문 미확인. 유료 도구나 원격 수집 제외."],
  [1,"stefan-jansen/machine-learning-for-trading","연구 절차","9f1f645aef3c8c93cadb495246f9769556d31c66","16_strategy_simulation/README.md","MIT","기존 적용","같은 입력에서 체결 시각·비용·성과 계산을 따로 대조.","국내 모의 실행 시가·거래비용·공통 종가의 관측 범위를 검산.","책·외부 데이터·브로커 연결 없음."],
  [1,"google-research/timesfm","시계열 예측","918df02c9d366b2145bc5876135fa2131d3ed2a6","README.md","Apache-2.0 (코드)","연구 참고","시간 범위별 점추정과 분위수 예측을 지원.","외부 모델 없이 고정 기준선을 유지. 미래 실험은 예측 범위와 단순 기준을 고정.","3.0 자체 호스팅 가중치는 별도 비상업·비프로덕션 조건. 다운로드 제외."],
  [1,"roan-maverick/MIT-trader-skill","연구 지침","44d1eccd513a32d509ef348116e75458dbd88e81","mit-trader/scripts/hunt.py","MIT (코드)","이번 개선","기간 분할과 다중 시도 보정, 비용 반영을 구분.","팩터 검증을 앞 절반 탐색·뒤 절반 확인으로 나누고 팩터×기간 12개 시험 전체에 BH 보정. 겹치는 기간의 t값은 겹침 비율만큼 축소.","강의 노트 CC BY-NC-SA 4.0 별도, 강의·스킬 미복제."],
  [2,"roan-maverick/tradingview-indicator-for-ai-agents","신호 구조화","f1aa6ce185f943f1e825f638c10b1201ef0e1e0a","docs/PACKET_SCHEMA.md","MIT","기존 적용","완료 봉 시간에 맞춰 신호를 기록하며 결측은 null.","완료된 봉과 판단 시각을 분리. 누락을 가격 또는 거래량 0으로 간주하지 않음.","TradingView 웹훅·매매 점수·시세 재배포 제외."],
  [2,"dgunning/edgartools","공시 자료","257213538fa3200b739a8fdc9a3e3c00f9d753dd","edgar/_filings.py","MIT","원리만 참고","미국 공시의 원본 접수번호와 발행인 식별자로 근거를 찾음.","국내 공시 접수 식별자와 당시 알려진 시각을 분리. 정정 후 자료로 과거를 덮지 않음.","미국 공시 직접 연결 및 OpenDART 신규 호출 없음."],
  [2,"TA-Lib/ta-lib-python","기술 지표","47f855c53b4174350a369e3bc4722f15a888ed29","tests/test_func.py","BSD-2-Clause","기존 적용","선행 준비 기간과 결측 지표값을 별도 시험.","63일 가격 중 하나라도 없으면 신호에서 제외하며 없는 수익을 0으로 넣지 않음.","래퍼 설치나 모든 기술 지표가 예측력을 가진다는 주장 제외."],
  [2,"roan-maverick/tradingview-mathematical-indicator","지표 기록","8a537190d1e3ed9f59835ed5e6c7f6f87d1cb65d","docs/PACKET_SCHEMA.md","MIT","원리만 참고","확정 봉, 진입·종료·취소를 구분하되 거래비용은 계산하지 않는 패킷.","체결·미체결·평가 누락을 별도 모의 상태로 남김.","방향 신호와 비용 없는 예제 성과 미도입."],
  [3,"kernc/backtesting.py","전략 백테스트","ca2e2611621e472542ba90f7243a1fa06a7d7108","backtesting/backtesting.py","AGPL-3.0","기존 적용","다음 시가·스프레드·수수료를 분리한 백테스트.","KRX에는 기존 별도 체결량·부분체결·만료 기준을 유지하고 독립 산식으로 검산.","AGPL 구현 미복제. 단일 종목 결과를 포트폴리오 증거로 쓰지 않음."],
  [3,"stefan-jansen/alphalens-reloaded","팩터 평가","60755d1cc7d9d36a4c70c8344cbdb168fe99df24","src/alphalens/performance.py","Apache-2.0","이번 개선","신호 순위와 이후 수익률의 날짜별 상관을 계좌 손익과 분리.","4개 팩터×1·5·20거래일 순위 IC, 5분위 평균 수익률, Q5−Q1 차이, 상위 분위 교체율을 독립 구현. 다음 장 시가부터 계산하고 누락은 보류.","미래 수익률 기반 이상치 제거·신호 자동 변경 제외."],
  [3,"ranaroussi/quantstats","위험 보고서","d1a214fb906e76f974f45cdccf923b601c67a756","quantstats/stats.py","Apache-2.0","이번 개선","성과와 낙폭에 공통 관측과 시작 기준이 필요하고 일부 수익 변환은 결측을 유지.","전략 실험실에 CAGR·소르티노·칼마·VaR/CVaR·베타·정보비율 등 성과 지표표를 추가. QuantStats 0.0.86과 같은 수열로 대조해 샤프·소르티노·낙폭·베타·PSR 일치 확인.","자료 누락=수익 0 또는 간격 무시 연율화 제외."],
  [4,"AI4Finance-Foundation/FinRL-Trading","실행 구조 참고","4409abe925c904e570be78ebfb5e77ac3491dff8","src/strategies/ml_strategy.py","Apache-2.0","기존 적용","FinRL-X가 목표 비중과 위험 검사를 분리.","종목·업종 합산 제약을 별도로 검사하고 미배분 잔액은 현금으로 둠.","해외 종목·Alpaca·잔액 강제 배분 제외."],
  [4,"QuantConnect/mcp-server","도구 인터페이스","ddb05ab0b0c2e4d1f4f680e96e8cce28a7ab9abc","README.md","Apache-2.0","연결 제외","현재 원격 MCP는 유료 노드를 요구하며 읽기·쓰기·배포가 다른 작업.","자료실은 로컬 화면일 뿐이며 MCP 등록·실행 권한을 주지 않음.","원격 서비스·호스티드 데이터·유료 사용 미도입."],
  [4,"hyperliquid-dex/hyperliquid-python-sdk","시장 범위 밖","8d8e554faf30b53be91deb69679aba4ee8cdf626","hyperliquid/exchange.py","MIT","연결 제외","가상자산 시장 조회와 서명된 주문을 나누는 SDK.","한국 현물 주식 운용 범위에 속하지 않아 조회·지갑·주문 모두 제외.","상품 적격성에 종목 코드 모양만으로 확신하지 않음."],
  [4,"ib-api-reloaded/ib_async","비동기 상태","144674883fadc9215e567b01aa0962eb8c3017d1","tests/test_account_summary_subscription.py","BSD-2-Clause","기존 적용","연결 복구 시 유지된 구독과 상실된 구독을 구분하고 중복 요청을 막음.","발송 증거 후에는 재호출하지 않고 로컬 복구 또는 불명확으로 남김.","브로커 미연결. 원격 정확히 한 번 전달을 보장하지 않음."],
];
export const RESEARCH_STACK_REPOS = Object.freeze(entries.map(([g,slug,topic,revision,path,license,status,mechanism,note,boundary], i) => Object.freeze({
  id:i+1, slug, name:slug.split('/')[1], group:GROUPS[g][0], category:GROUPS[g][1], topic,
  revision, license, status, mechanism, note, boundary, url:'https://github.com/'+slug+'/blob/'+revision+'/'+path,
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
  const mascot=svgEl('g',{transform:'translate(170 140) scale(3.75 -3.75)','shape-rendering':'crispEdges'});
  mascot.append(svgEl('path',{d:'M-6 4H6V1H8V-1H6V-3H5V-5H4V-3H2V-5H1V-3H-1V-5H-2V-3H-4V-5H-5V-3H-6V-1H-8V1H-6Z',fill:'#f6ad69'}),
    svgEl('path',{d:'M-4.5 2.6h1.15V.95h-1.15zM3.35 2.6H4.5V.95H3.35z',fill:'#291d16'}));
  svg.append(mascot);
  return {svg,select(id){for(const [k,nodes] of points) nodes.forEach(n=>n.classList.toggle('ors-active',k===id));}};
}

/** A 3D renderer is optional; it receives the stage and current selection. Return an optional
 * disposer (or Promise thereof). The stage emits researchstackselect on further selections.
 * The returned unmount function only removes DOM owned by this instance. */
export function mountOfficeResearchStack(host, {mount3D,initialView} = {}){
  if(!host?.append) throw new TypeError('Research Stack requires a host element');
  const root=make('section','root'); root.setAttribute('aria-label','리서치 스택');
  const header=make('header','header'), name=make('div','intro');
  name.append(make('p','eyebrow','MARKET DESK   /   RESEARCH LAB'),make('h2','title','리서치 스택'),
    make('p','subtitle','저장소 20개의 원문과 한국 주식 모의 운용에 적용할 범위를 비교합니다. 항목을 골라 근거와 제외한 기능을 확인하세요.'));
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
  const infoName=make('h3','repo-title'),infoTopic=make('p','topic');
  const facts=make('dl','facts'), detailRows=[['원문','mechanism'],['운용 적용','note'],['제외·한계','boundary']];
  const link=make('a','link','검토한 원문 ↗');link.target='_blank';link.rel='noopener noreferrer';
  const infoFoot=make('div','info-foot'),licenseLine=make('span','license'),statusBadge=make('span','badge');
  infoFoot.append(licenseLine,link);infoTop.append(statusBadge);
  info.append(infoTop,infoName,infoTopic,facts,infoFoot); middle.append(info);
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
    infoName.textContent=repo.name;infoTopic.textContent=repo.topic;
    statusBadge.textContent=repo.status;licenseLine.textContent='코드 · '+repo.license;
    facts.replaceChildren(...detailRows.flatMap(([label,key])=>[make('dt','',label),make('dd','',repo[key])]));
    link.href=repo.url;link.setAttribute('aria-label', repo.slug+' 검토한 GitHub 원문 (새 창)');
    mobileDetail.replaceChildren(make('strong','',repo.topic),statusBadge.cloneNode(true),facts.cloneNode(true),
      licenseLine.cloneNode(true),link.cloneNode(true));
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
  if(initialView==='3d')void setMode('3d');
  const dispose=()=>{if(disposed)return;disposed=true;gen++;reset3D();root.remove();};
  dispose.dispose=dispose;dispose.setMode=setMode;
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
