// 2D views of the same agent activity: a pipeline map and a swimlane timeline.
// SVG only. Positions come from agents-state.js so 2D and 3D always agree.
import {STATIONS,ROUTES,STAGES,stationById,STATUS_TEXT,formatClock} from './agents-state.js';

const NS='http://www.w3.org/2000/svg';
const svg=(tag,attrs={},parent)=>{const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));parent?.append(n);return n;};
const W=1000,H=430,X0=62,DX=125,Y0=92,DY=88,NW=108,NH=50;
const center=s=>[X0+s.col*DX,Y0+s.row*DY];
const kindText={start:'시작',work:'작업',idle:'대기',handoff:'인계',end:'종료',error:'오류'};

export function createAgentMap(host,{onSelect}={}){
  const root=svg('svg',{viewBox:`0 0 ${W} ${H}`,class:'ag-map',role:'img','aria-label':'에이전트 파이프라인 2D 관제도'});
  const defs=svg('defs',{},root);
  const grad=svg('linearGradient',{id:'ag-edge-hot',x1:0,x2:1},defs);
  svg('stop',{offset:0,'stop-color':'#6ee7c8','stop-opacity':0.2},grad);svg('stop',{offset:1,'stop-color':'#ffd98e','stop-opacity':0.95},grad);
  const glow=svg('filter',{id:'ag-glow',x:'-50%',y:'-50%',width:'200%',height:'200%'},defs);
  svg('feGaussianBlur',{stdDeviation:4,result:'b'},glow);const merge=svg('feMerge',{},glow);svg('feMergeNode',{in:'b'},merge);svg('feMergeNode',{in:'SourceGraphic'},merge);

  // stage columns
  const stages=svg('g',{class:'ag-stages'},root);
  STAGES.forEach((label,i)=>{
    const x=X0+i*DX;
    svg('rect',{x:x-DX/2+4,y:22,width:DX-8,height:H-34,rx:14,class:'ag-stage-bg'},stages);
    const t=svg('text',{x,y:44,'text-anchor':'middle',class:'ag-stage-label'},stages);t.textContent=String(i+1).padStart(2,'0')+' '+label;
  });
  const urgentLane=svg('g',{class:'ag-urgent-lane'},root);
  svg('line',{x1:20,x2:W-20,y1:Y0+2.5*DY+6,y2:Y0+2.5*DY+6,class:'ag-lane-divider'},urgentLane);
  const ul=svg('text',{x:W-26,y:Y0+2.5*DY-2,'text-anchor':'end',class:'ag-lane-label'},urgentLane);ul.textContent='긴급 경로 · 일반 토론·배심과 분리';

  const edges=svg('g',{class:'ag-edges'},root);
  const edgePaths=new Map();
  for(const [a,b] of ROUTES){
    const A=stationById.get(a),B=stationById.get(b);if(!A||!B)continue;
    let [x1,y1]=center(A),[x2,y2]=center(B);
    const forward=x2>x1;
    if(forward){x1+=NW/2;x2-=NW/2;}else{y1+=NH/2;y2+=NH/2;}
    const mx=(x1+x2)/2;
    const d=forward?`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`:`M${x1},${y1} C${x1},${y1+60} ${x2},${y2+60} ${x2},${y2}`;
    const p=svg('path',{d,class:'ag-edge'},edges);
    edgePaths.set(a+'>'+b,p);
  }
  const packets=svg('g',{class:'ag-packets'},root);

  const nodes=new Map();
  const nodeLayer=svg('g',{class:'ag-nodes'},root);
  for(const s of STATIONS){
    const [x,y]=center(s);
    const g=svg('g',{class:'ag-node',transform:`translate(${x-NW/2},${y-NH/2})`,tabindex:0,role:'button','data-team':s.team,'data-id':s.id},nodeLayer);
    const title=svg('title',{},g);title.textContent=s.label+' · '+s.model;
    svg('rect',{width:NW,height:NH,rx:12,class:'ag-node-bg'},g);
    svg('rect',{width:4,height:NH-16,x:8,y:8,rx:2,fill:s.color,class:'ag-node-stripe'},g);
    const ring=svg('circle',{cx:NW-14,cy:14,r:5,fill:s.color,class:'ag-node-dot'},g);
    const name=svg('text',{x:20,y:22,class:'ag-node-name'},g);name.textContent=s.short;
    const meta=svg('text',{x:20,y:38,class:'ag-node-meta'},g);meta.textContent=s.model;
    const pick=()=>onSelect?.(s.id);
    g.addEventListener('click',pick);
    g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick();}});
    nodes.set(s.id,{g,ring,meta,s});
  }
  host.replaceChildren(root);

  let selected=null;
  return {
    update(state){
      for(const [id,{g,meta,s}] of nodes){
        const info=state?.status.get(id),status=info?.status??'idle';
        g.dataset.status=status;
        const text=status==='idle'?s.model:STATUS_TEXT[status]+(info.work?` ×${info.work}`:'');
        if(meta.textContent!==text)meta.textContent=text;
      }
      const hot=new Set();
      packets.replaceChildren();
      for(const f of state?.flights??[]){
        const key=f.from+'>'+f.to,path=edgePaths.get(key);
        hot.add(key);
        const from=stationById.get(f.from),to=stationById.get(f.to);
        let point;
        if(path){const len=path.getTotalLength();point=path.getPointAtLength(len*Math.min(1,f.progress));}
        else{const [x1,y1]=center(from),[x2,y2]=center(to);const t=Math.min(1,f.progress);point={x:x1+(x2-x1)*t,y:y1+(y2-y1)*t};}
        svg('circle',{cx:point.x,cy:point.y,r:9,fill:from.color,opacity:0.25,filter:'url(#ag-glow)'},packets);
        svg('circle',{cx:point.x,cy:point.y,r:4.5,fill:'#fff'},packets);
      }
      for(const [key,p] of edgePaths)p.classList.toggle('is-hot',hot.has(key));
    },
    select(id){
      selected=id;
      for(const [nid,{g}] of nodes)g.toggleAttribute('data-selected',nid===selected);
    },
  };
}

// Swimlane: one lane per station, events as marks, handoffs as connectors.
export function createTimeline(host,{onSeek}={}){
  const order=[...STATIONS].sort((a,b)=>a.col-b.col||a.row-b.row);
  const lane=22,top=26,left=96,right=16,height=top+order.length*lane+14;
  const root=svg('svg',{class:'ag-timeline',viewBox:`0 0 1000 ${height}`,preserveAspectRatio:'none',role:'img','aria-label':'역할별 시간 흐름'});
  host.replaceChildren(root);
  const laneY=new Map(order.map((s,i)=>[s.id,top+i*lane+lane/2]));
  let duration=1,events=[];
  const x=t=>left+(1000-left-right)*Math.min(1,t/duration);
  const marks=svg('g',{},root),head=svg('g',{class:'ag-playhead'},root);
  const headLine=svg('line',{y1:top-6,y2:height-8,class:'ag-playhead-line'},head);
  const headText=svg('text',{y:14,'text-anchor':'middle',class:'ag-playhead-text'},head);
  root.addEventListener('pointerdown',e=>{
    const r=root.getBoundingClientRect(),px=(e.clientX-r.left)/r.width*1000;
    if(px<left)return;
    onSeek?.(Math.max(0,Math.min(duration,(px-left)/(1000-left-right)*duration)));
  });
  function draw(){
    marks.replaceChildren();
    order.forEach((s,i)=>{
      const y=top+i*lane;
      svg('rect',{x:0,y,width:1000,height:lane,class:i%2?'ag-lane-odd':'ag-lane-even'},marks);
      const t=svg('text',{x:8,y:y+lane/2+4,class:'ag-lane-name'},marks);t.textContent=s.short;
      svg('circle',{cx:left-10,cy:y+lane/2,r:3,fill:s.color},marks);
    });
    // active spans: from start to end per role
    const open=new Map();
    for(const e of events){
      if(e.kind==='start')open.set(e.role,e.t);
      if(e.kind==='end'&&open.has(e.role)){
        const s=stationById.get(e.role),y=laneY.get(e.role);
        if(s)svg('rect',{x:x(open.get(e.role)),y:y-4,width:Math.max(2,x(e.t)-x(open.get(e.role))),height:8,rx:4,fill:s.color,class:'ag-span'},marks);
        open.delete(e.role);
      }
    }
    for(const [role,start] of open){const s=stationById.get(role),y=laneY.get(role);
      if(s)svg('rect',{x:x(start),y:y-4,width:Math.max(2,x(duration)-x(start)),height:8,rx:4,fill:s.color,class:'ag-span is-open'},marks);}
    for(const e of events){
      const s=stationById.get(e.role),y=laneY.get(e.role);if(!s||y===undefined)continue;
      if(e.kind==='handoff'&&laneY.has(e.target)){
        const y2=laneY.get(e.target),xx=x(e.t);
        svg('path',{d:`M${xx},${y} C${xx+14},${y} ${xx+14},${y2} ${xx+22},${y2}`,class:'ag-handoff',stroke:s.color},marks);
      }else if(e.kind==='work')svg('rect',{x:x(e.t)-1.5,y:y-7,width:3,height:14,rx:1.5,class:'ag-tick',fill:'#fff'},marks);
      else if(e.kind==='error')svg('circle',{cx:x(e.t),cy:y,r:5,class:'ag-error'},marks);
    }
  }
  return {
    setEvents(next,total){events=next;duration=Math.max(1,total);draw();},
    setTime(t){const xx=x(t);headLine.setAttribute('x1',xx);headLine.setAttribute('x2',xx);headText.setAttribute('x',Math.min(1000-30,Math.max(left+20,xx)));headText.textContent=formatClock(t);},
  };
}

export function renderFeed(list,events,t,limit=14){
  const seen=events.filter(e=>e.t<=t).slice(-limit).reverse();
  const key=seen.length+':'+(seen[0]?.t??'');
  if(list.dataset.key===key)return;
  list.dataset.key=key;
  list.replaceChildren(...seen.map((e,i)=>{
    const li=document.createElement('li');li.dataset.kind=e.kind;if(i===0)li.className='is-new';
    const s=stationById.get(e.role),target=stationById.get(e.target);
    const time=document.createElement('time');time.textContent=formatClock(e.t);
    const who=document.createElement('strong');who.textContent=s?.short??e.role;who.dataset.team=s?.team??'';
    const what=document.createElement('span');what.className='ag-feed-kind';what.textContent=kindText[e.kind]+(target?' → '+target.short:'');
    const note=document.createElement('p');note.textContent=e.note||s?.label||'';
    li.append(time,who,what,note);
    return li;
  }));
}
