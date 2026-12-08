// Architectural 2D projection; the controller supplies the same already-sanitised,
// replay-clipped state as the 3D view. No scheduler, polling, model or network here.
import {officeRole,statusLabels} from './office-state.js';

const NS='http://www.w3.org/2000/svg';
const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const zones=[
  ['운영 관제','OPERATIONS','안내 로비','session','scheduled-normal','scheduled-urgent','krx-urgent-risk'],
  ['리서치 스튜디오','RESEARCH','자료 열람실','debate-triage','krx-debate-pro','krx-debate-con','krx-review-coordinator'],
  ['의사결정실','BOARDROOM','배심 회의실','evidence-juror','risk-juror','countercase-juror','final-judge','closing-reporter'],
];
const locations=[[125,96],[285,96],[445,96],[537,282],[220,282]];
const active=new Set(['working','talking','walking']);
const shortNames=['세션','일반 관찰','긴급 관찰','긴급 위험','토론 선별','찬성','반대','검토 총괄','증거 배심','위험 배심','반론 배심','최종 판단','선택 보고'];
const rooms=zones.map(([name,en,room,...roles],i)=>({name,en,room,floor:i+1,roles}));
const seats=new Map(rooms.flatMap(r=>r.roles.map((id,i)=>[id,{floor:r.floor,xy:locations[i]}])));
const names=new Map([...seats.keys()].map((id,i)=>[id,shortNames[i]]));
const write=(n,s)=>{if(n.textContent!==s)n.textContent=s;};

export function mountOfficePlan(host,{onSelect,onOffice}){
  const doc=host.ownerDocument;
  const el=(tag,parent,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;parent.append(n);return n;};
  const svg=(tag,parent,attrs={},text)=>{const n=doc.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
    if(text)n.textContent=text;parent.append(n);return n;};
  const button=(parent,cls,label,action)=>{const b=el('button',parent,cls,label);b.type='button';b.addEventListener('click',action);return b;};
  const head=el('div',host,'md-plan-head'),titleBox=el('div',head);
  el('p',titleBox,'office-kicker','MARKET DESK / FLOOR ATLAS');
  el('h2',titleBox,'','2D 사무실');const source=el('p',head,'md-plan-source');
  const board=el('div',host,'md-plan-body'),left=el('div',board,'md-plan-drawing'),tabs=el('div',left,'md-plan-tabs');
  tabs.setAttribute('role','group');tabs.setAttribute('aria-label','표시할 층');
  let state=null,level=1,selection=null,sourceText='',lastKey='';
  const floorTabs=rooms.map(r=>button(tabs,'',r.floor+'층',()=>{if(level===r.floor)return;onSelect(r.roles[0]);}));
  const view=svg('svg',left,{viewBox:'0 0 720 395',class:'md-plan-sheet','aria-hidden':'true',focusable:'false'});
  const footer=el('div',left,'md-plan-plate'),plate=el('strong',footer),section=el('span',footer);
  const side=el('aside',board,'md-plan-index');el('p',side,'office-kicker','SEAT DIRECTORY');const floorTitle=el('h3',side);
  const list=el('div',side,'md-plan-rows');const detail=el('div',side,'md-plan-detail');
  const title=el('h4',detail),task=el('p',detail),last=el('p',detail,'md-plan-last');
  const jump=button(detail,'md-plan-jump','3D에서 이 좌석 보기',()=>onOffice(selection));
  const pathText=el('p',host,'md-plan-handoff');
  el('p',host,'md-plan-note','좌석은 배치도입니다. 색과 인계선은 선택한 회차에서 확인된 신호만 표시합니다.');
  const path=(p,d,c)=>svg('path',p,{d,class:c});
  const txt=(p,x,y,s,c)=>svg('text',p,{x,y,class:c},s);
  const rect=(p,x,y,width,height,cls,rx=0)=>svg('rect',p,{x,y,width,height,rx,class:cls});
  let deskNodes=new Map(),rowNodes=new Map(),wire,handoff=null,eventsSeen=null,recordedHandoff=null;
  function draw(){
    view.replaceChildren();list.replaceChildren();deskNodes=new Map();rowNodes=new Map();const r=rooms[level-1];
    for(const [i,b] of floorTabs.entries())b.setAttribute('aria-pressed',String(i+1===level));
    write(plate,String(level).padStart(2,'0')+' / '+r.en);write(section,'N ↑  ·  배치 개요');write(floorTitle,r.name+' · '+r.roles.length+'석');
    const defs=svg('defs',view),pattern=svg('pattern',defs,{id:'md-plan-grid',width:16,height:16,patternUnits:'userSpaceOnUse'});
    path(pattern,'M16 0H0V16','md-plan-gridline');
    const marker=svg('marker',defs,{id:'md-plan-arrow',viewBox:'0 0 8 8',refX:7,refY:4,markerWidth:4,markerHeight:4,orient:'auto-start-reverse'});
    path(marker,'M0 0L8 4 0 8Z','md-plan-arrowhead');
    rect(view,0,0,720,395,'md-plan-paper');svg('rect',view,{width:720,height:395,fill:'url(#md-plan-grid)'});
    path(view,'M32 36H688V350H385M319 350H32V36M32 186H81M119 186H566M618 36V186M618 215V350','md-plan-wall');
    for(let i=0;i<8;i++)path(view,'M'+(61+i*74)+' 36h48','md-plan-window');
    path(view,'M320 350v-31a31 31 0 0 1 31 31m34 0v-31a31 31 0 0 0-31 31M81 186v-30a30 30 0 0 1 30 30','md-plan-doors');
    // Elevator shaft, stair treads and the level-specific reception/library/council bay.
    rect(view,632,58,42,62,'md-plan-core');path(view,'M653 63v52m-14-34 4-4 4 4m10 10 4 4 4-4','md-plan-sign');
    txt(view,653,146,'승강기','md-plan-caption');
    rect(view,632,222,42,77,'md-plan-core');for(let j=1;j<9;j++)path(view,'M633 '+(223+j*8)+'h40','md-plan-step');
    txt(view,653,323,'계단','md-plan-caption');
    txt(view,310,216,'C O R R I D O R','md-plan-dim');
    if(level===1){rect(view,92,252,132,21,'md-plan-furn',5);rect(view,92,272,27,23,'md-plan-furn',3);txt(view,160,325,r.room,'md-plan-caption');}
    if(level===2){for(let i=0;i<3;i++)rect(view,72+i*47,251,30,41,'md-plan-furn',2);txt(view,140,325,r.room,'md-plan-caption');}
    if(level===3){rect(view,66,249,76,44,'md-plan-furn',15);txt(view,104,325,r.room,'md-plan-caption');}
    for(const [x,y] of [[60,60],[602,328]]){svg('circle',view,{cx:x,cy:y,r:9,class:'md-plan-green'});path(view,'M'+(x-4)+' '+(y+4)+'l8-8m-4 4v-5','md-plan-leaf');}
    txt(view,351,374,level===1?'ENTRY / 정문':'LANDING / 층 출입구','md-plan-dim');
    wire=svg('path',view,{class:'md-plan-wire','marker-end':'url(#md-plan-arrow)'});wire.setAttribute('display','none');
    r.roles.forEach((id,i)=>{
      const [x,y]=locations[i],g=svg('g',view,{class:'md-plan-station',transform:'translate('+x+' '+y+')','data-plan-role':id});
      rect(g,-48,-32,96,85,'md-plan-hit',5);rect(g,-31,-15,62,31,'md-plan-desk',5);
      rect(g,-14,-11,28,8,'md-plan-screen',2);rect(g,-12,15,24,10,'md-plan-chair',3);
      txt(g,0,44,names.get(id),'md-plan-seatname');svg('circle',g,{cx:23,cy:-7,r:4,class:'md-plan-light'});
      g.addEventListener('click',()=>onSelect(id));deskNodes.set(id,g);
      const b=button(list,'md-plan-row','',()=>onSelect(id));const number=el('span',b,'md-plan-number',level+'·'+(i+1));
      number.setAttribute('aria-hidden','true');el('span',b,'md-plan-name',officeRole.get(id).label);
      const flag=el('small',b,'md-plan-flag');rowNodes.set(id,{b,flag});
    });
  }
  function refresh(){
    if(!state)return;const r=rooms[level-1],agents=new Map(state.agents.map(a=>[a.role,a]));
    write(source,sourceText);
    for(const id of r.roles){
      const a=agents.get(id),observed=!!a?.at,status=!observed?'신호 없음':a.error?'오류':statusLabels[a.status]??'대기';
      const tone=!observed?'none':a.error?'error':active.has(a.status)?'active':a.status;
      const {b,flag}=rowNodes.get(id),g=deskNodes.get(id);
      b.dataset.signal=g.dataset.signal=tone;b.setAttribute('aria-pressed',String(selection===id));g.dataset.selected=String(selection===id);write(flag,status);
    }
    const role=officeRole.get(selection),a=agents.get(selection);
    write(title,role?.label??'좌석 선택');write(task,role?.task??'역할을 선택하세요.');
    write(last,a?.at?'최근 신호 '+time.format(new Date(a.at))+' KST':'이 역할에서 관측된 신호가 없습니다.');
    jump.hidden=!role;
    const from=seats.get(handoff?.from),to=seats.get(handoff?.to);
    wire.setAttribute('display','none');
    if(from&&to&&(from.floor===level||to.floor===level)){
      const h=handoff,label=id=>seats.get(id).floor+'층 '+officeRole.get(id).label;
      wire.classList.toggle('md-plan-wire-recorded',!state.lastHandoff);
      write(pathText,(state.lastHandoff?'관측된 인계: ':'기록된 인계: ')+label(h.from)+' → '+label(h.to)+' · '+time.format(new Date(h.at))+' KST');
      // A cross-floor signal terminates at the labelled lift, not a guessed workstation.
      const [x1,y1]=from.floor===level?from.xy:[653,89],[x2,y2]=to.floor===level?to.xy:[653,89];
      const dock=y=>y<171?y+57:y-36;
      const d='M'+x1+' '+dock(y1)+'V171H'+x2+'V'+dock(y2);wire.setAttribute('d',d);wire.removeAttribute('display');
    }else write(pathText,'이 층에서 표시할 인계 신호가 없습니다.');
  }
  draw();
  return {update(next,id,badge){const changed=id!==selection;selection=id;state=next;sourceText=badge;
    if(changed&&seats.has(id)&&seats.get(id).floor!==level){level=seats.get(id).floor;draw();}
    if(eventsSeen!==next.events){
      eventsSeen=next.events;
      const past=next.events.findLast(e=>e.kind==='handoff'&&e.role!==e.target&&seats.has(e.role)&&seats.has(e.target));
      recordedHandoff=past?{from:past.role,to:past.target,at:past.at}:null;
    }
    handoff=next.lastHandoff??recordedHandoff;
    const key=JSON.stringify([level,id,badge,!!next.lastHandoff,handoff,next.agents.map(a=>[a.role,a.at,a.status,a.error])]);
    if(key!==lastKey){lastKey=key;refresh();}}};
}
