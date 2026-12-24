// 사장실 관제 월: 에이전트 네트워크 구체 + Claude Code 스타일 터미널 + 지표 패널.
// 화면은 승인된 루프백 실행기의 읽기 전용 작업 신호만 표시한다.
import {ROUTES} from './agents-state.js';
import {krxReviewRoles} from './krx-review-roles.js';
import {eventLabels,makeOfficeReplay,officeIsLoopback,officeRole,readOfficeSnapshot,officeStaleMs} from './office-state.js';

const roleKeys=Object.keys(krxReviewRoles);
const roles=roleKeys.map((key,i)=>({key,no:String(i+1).padStart(2,'0'),...krxReviewRoles[key]}));

function el(doc,tag,cls,text){const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}

// 내 PC 관제 서버는 관제 화면만 내준다. 메뉴는 실제 사이트 주소로 바꿔 둔다.
export function linkWallToSite(doc,location){
  if(!officeIsLoopback(location))return;
  for(const link of doc.querySelectorAll('.cw-nav a[href^="/"]'))
    link.setAttribute('href','https://stock-market-desk-phi.vercel.app'+link.getAttribute('href'));
}

// 엔진 화면(파일 불러오기)이 읽는 관측 기록. 역할·시각·신호 종류만 담는다.
export function saveWallReplay(doc,win,snapshot){
  const file=makeOfficeReplay(snapshot);
  if(!file)return false;
  let link,url;
  try{
    url=win.URL.createObjectURL(new win.Blob([JSON.stringify(file,null,2)+'\n'],{type:'application/json'}));
    link=doc.createElement('a');link.href=url;link.download='market-desk-office-replay.json';doc.body.append(link);link.click();
    return true;
  }catch{return false;}
  finally{link?.remove();if(url)win.setTimeout(()=>win.URL.revokeObjectURL(url),1500);}
}

export function mountOfficeCommandWall(host,{doc=host.ownerDocument,win=doc.defaultView}={}){
  if(!host)return ()=>{};
  const motion=win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced=()=>motion?.matches===true;
  const local=Boolean(host.closest('.cw-page'))&&officeIsLoopback(win.location);
  let rotating=!reduced();
  const button=(label,cls)=>{const n=el(doc,'button',cls,label);n.type='button';return n;};
  host.classList.add('cw');
  const head=el(doc,'header','cw-head');
  const title=el(doc,'div','cw-title');
  title.append(el(doc,'p','cw-kicker','WALDO  /  MARKET INTELLIGENCE'),el(doc,host.closest('.cw-page')?'h1':'h2',null,'사장실 관제 화면'));
  const badge=el(doc,'p','cw-badge',local?'실시간 연결 확인 중':'연결되지 않음');
  const modeLabel=el(doc,'span','cw-mode',local?'같은 PC의 Claude Code 작업 신호를 읽기만 합니다.':'실제 신호는 Claude Code가 실행 중인 PC에서만 볼 수 있습니다.');
  title.append(modeLabel);
  head.append(title,badge);

  // 왼쪽: Claude Code 터미널
  const term=el(doc,'section','cw-term');term.setAttribute('aria-label','Claude Code 작업 로그');
  const welcome=el(doc,'div','cw-welcome');
  const mascot=el(doc,'img','cw-mascot');mascot.src=new URL('./assets/icons/clawd.webp',import.meta.url).href;mascot.alt='';mascot.width=mascot.height=28;
  welcome.append(mascot,el(doc,'span','cw-star','✻'),el(doc,'strong',null,'Claude Code'),el(doc,'span','cw-dim',' · Market Desk 본사'));
  const log=el(doc,'ol','cw-log');log.setAttribute('aria-live','off');log.setAttribute('aria-label','최근 관제 로그');log.tabIndex=0;
  const setup=el(doc,'aside','cw-live-note');
  setup.append(el(doc,'strong',null,'읽기 전용 관제'));
  if(!local)setup.append(el(doc,'p',null,'실행 PC에서 관제 서버를 켠 다음 아래 주소를 여세요.'),
    el(doc,'code',null,'npm run kr:office'),el(doc,'code',null,'http://127.0.0.1:4397/office.html'));
  else{
    setup.append(el(doc,'p',null,'작업 상태와 시각만 표시합니다. 프롬프트·답변·계좌 자료는 읽거나 전송하지 않습니다.'));
    const saveBtn=button('관측 기록 저장','cw-save'),saved=el(doc,'p');
    saved.setAttribute('role','status');
    saveBtn.addEventListener('click',()=>{
      saved.textContent=saveWallReplay(doc,win,latestSnapshot)?'역할·시각·신호만 담아 저장했습니다. 엔진 화면의 파일 불러오기로 열 수 있습니다.':'저장할 신호가 아직 없습니다.';
    });
    setup.append(saveBtn,saved);
  }
  term.append(el(doc,'p','cw-section-label','02   /   EVENT LOG'),welcome,log,setup);

  // 가운데: 에이전트 구체
  const globe=el(doc,'section','cw-globe');globe.setAttribute('aria-label','에이전트 네트워크 구체');
  const canvas=el(doc,'canvas');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',roles.length+'개 검토 역할이 연결된 회전하는 네트워크');
  const focus=el(doc,'p','cw-focus');
  const motionBtn=button(rotating?'회전 멈춤':'회전 켜기','cw-motion');
  motionBtn.setAttribute('aria-pressed',String(rotating));
  const vizHead=el(doc,'div','cw-viz-head');
  const vizTitle=el(doc,'div');
  vizTitle.append(el(doc,'p','cw-section-label','01   /   OBSERVATORY'),el(doc,'h2',null,'궤도 관측실'));
  const plate=el(doc,'span','cw-plate','MD / 03');
  vizHead.append(vizTitle,plate);
  const stage=el(doc,'div','cw-stage'), frameTag=el(doc,'span','cw-stage-tag','FIG. 01   /   STRUCTURAL PATHS');
  frameTag.setAttribute('aria-hidden','true');
  canvas.tabIndex=0;canvas.setAttribute('aria-label','3D 역할 궤도. 좌우 방향키로 회전하며 역할은 아래 목록에서도 선택할 수 있습니다.');
  const fallback=el(doc,'p','cw-fallback','이 브라우저에서는 3D 렌더링을 지원하지 않습니다. 아래 역할 목록은 그대로 사용할 수 있습니다.');fallback.hidden=true;
  const wireKey=el(doc,'div','cw-wire-key');
  wireKey.append(el(doc,'span','cw-wire-in','들어오는 길'),el(doc,'span','cw-wire-out','나가는 길'));
  stage.append(canvas,frameTag,wireKey,fallback);
  const tools=el(doc,'div','cw-viz-tools'),viewBtn=button('위에서 보기','cw-view');
  viewBtn.setAttribute('aria-pressed','false');tools.append(viewBtn,motionBtn);
  const routeCard=el(doc,'section','cw-route-card');routeCard.hidden=true;
  routeCard.setAttribute('aria-label','선택 역할의 구조상 연결');
  const routeTitle=el(doc,'h3','cw-route-title');routeTitle.tabIndex=-1;
  const routeDetail=el(doc,'div','cw-route-detail');
  routeCard.append(routeTitle,routeDetail);
  globe.append(vizHead,stage,tools,focus,routeCard);

  // 오른쪽: 지표
  const side=el(doc,'section','cw-side');side.setAttribute('aria-label','관제 지표');
  side.append(el(doc,'p','cw-section-label','03   /   ROLE INDEX'));
  const stat=(label)=>{const box=el(doc,'div','cw-stat'),v=el(doc,'strong','cw-num','—');box.append(el(doc,'span',null,label),v);side.append(box);return v;};
  const sRoles=stat('검토 역할'),sKept=stat('수신한 신호'),sKilled=stat('오류 신호'),sStep=stat('연결 상태');
  sRoles.textContent=String(roles.length);
  const legend=el(doc,'ol','cw-legend');
  for(const r of roles){
    const li=el(doc,'li');li.dataset.key=r.key;
    const control=button('', 'cw-role');
    control.setAttribute('aria-pressed','false');
    control.append(el(doc,'b',null,r.no),el(doc,'span',null,r.label));
    control.addEventListener('click',()=>{selected=selected===r.key?null:r.key;updateFocus();draw();});
    li.append(control);legend.append(li);
  }
  side.append(legend);

  const grid=el(doc,'div','cw-grid');grid.append(globe,term,side);
  host.replaceChildren(head,grid);

  // Geometry exists even offline. Only paintLive may set an active role.
  let ctx=null;try{ctx=canvas.getContext?.('2d')??null;}catch{}
  if(!ctx){fallback.hidden=false;canvas.hidden=true;tools.hidden=true;}
  const scene=makeInstrument(roles);
  let active=null,selected=null,angle=.55,raf=0,visible=true,last=0,nextPaint=0,drawCost=0,poll=0,disposed=false,logKey='';
  let pitch=.44,topView=false,picked=[],pointer=null;
  let latestSnapshot=null,expiryTimer=0;
  const stamp=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  let inspectedKey;
  function inspectRoutes(){
    if(inspectedKey===selected)return;
    inspectedKey=selected;
    const current=roles.find(r=>r.key===selected);
    routeCard.hidden=!current;
    routeDetail.replaceChildren();
    if(!current)return;
    routeTitle.textContent=current.label+' · 연결 역할';
    for(const [field,other,heading,cls] of [['to','from','받는 곳','cw-wire-in'],['from','to','보내는 곳','cw-wire-out']]){
      const group=el(doc,'div','cw-route-group');
      const neighbors=scene.wires.filter(e=>e[field]===selected);
      const label=el(doc,'strong',cls,heading+' '+neighbors.length);
      group.append(label);
      for(const e of neighbors){
        const next=roles.find(r=>r.key===e[other]);
        const b=button(next.no+' '+next.label,'cw-neighbor');
        b.setAttribute('aria-label',next.label+' 연결 보기');
        b.addEventListener('click',()=>{selected=next.key;updateFocus();draw();routeTitle.focus({preventScroll:true});});
        group.append(b);
      }
      if(!neighbors.length)group.append(el(doc,'span','cw-no-route','표시된 역할 간 경로 없음'));
      routeDetail.append(group);
    }
  }
  function updateFocus(){
    inspectRoutes();
    const role=roles.find(r=>r.key===(selected??active));
    focus.textContent=role?role.no+' · '+role.label+' — '+role.task:'궤도의 번호나 역할 목록을 선택하면 담당 업무가 표시됩니다. 화살표는 구조상 전달 방향이며 실시간 작업 신호는 아닙니다.';
    wireKey.hidden=!selected||!ctx;
    if(role){
      const incoming=scene.wires.filter(e=>e.to===role.key).length,outgoing=scene.wires.filter(e=>e.from===role.key).length;
      focus.textContent+=' · 구조상 입력 '+incoming+' / 출력 '+outgoing;
    }
    for(const li of legend.children){
      li.classList.toggle('on',li.dataset.key===active);
      li.firstChild.setAttribute('aria-pressed',String(li.dataset.key===selected));
    }
  }
  motionBtn.addEventListener('click',()=>{
    rotating=!rotating;last=0;
    motionBtn.textContent=rotating?'회전 멈춤':'회전 켜기';
    motionBtn.setAttribute('aria-pressed',String(rotating));
    if(rotating)start();else if(raf){win.cancelAnimationFrame(raf);raf=0;}
    draw();
  });
  function liveStatus(status,title,detail){
    sStep.textContent=status;badge.textContent=title;modeLabel.textContent=detail;
  }
  function paintLive(snapshot){
    latestSnapshot=snapshot;win.clearTimeout(expiryTimer);
    const events=snapshot.events;
    sKept.textContent=String(events.length);
    sKilled.textContent=String(events.filter(e=>e.kind==='error').length);
    const latest=events.at(-1);
    if(latest&&!snapshot.stale)expiryTimer=win.setTimeout(expireLive,Math.max(0,Date.parse(latest.at)+officeStaleMs-Date.now()));
    active=!snapshot.stale&&latest&&['start','work','handoff'].includes(latest.kind)?roles.find(r=>r.name===latest.role)?.key??null:null;
    const tail=events.slice(-8),key=JSON.stringify(tail);
    if(key!==logKey){
      const atEnd=log.scrollHeight-log.scrollTop-log.clientHeight<8;
      logKey=key;log.replaceChildren();
      for(const e of tail){
      const li=el(doc,'li','cw-line');
      li.append(el(doc,'span','cw-dim',stamp.format(new Date(e.at))+' '),el(doc,'span','cw-agent',officeRole.get(e.role)?.label??e.role),
        el(doc,'span',null,' · '+eventLabels[e.kind]));
      if(e.target)li.append(el(doc,'span',null,' → '+(officeRole.get(e.target)?.label??e.target)));
        log.append(li);
      }
      if(!latest)log.append(el(doc,'li','cw-dim','기록된 로컬 신호가 아직 없습니다.'));
      if(atEnd)log.scrollTop=log.scrollHeight;
    }
    liveStatus(latest?(snapshot.stale?'오래된 기록':'수신 확인'):'신호 없음', '로컬 작업 신호 · 읽기 전용', latest?'마지막 확인 '+stamp.format(new Date(latest.at))+' KST':'신호가 수신되기 전에는 활동을 표시하지 않습니다.');
    updateFocus();draw();
  }
  function expireLive(){
    const latest=latestSnapshot?.events.at(-1);
    if(disposed||!latest||latestSnapshot.stale)return;
    const remaining=Date.parse(latest.at)+officeStaleMs-Date.now();
    if(remaining<=0)paintLive({...latestSnapshot,stale:true});
    else{win.clearTimeout(expiryTimer);expiryTimer=win.setTimeout(expireLive,remaining);}
  }
  async function readLive(){
    if(disposed)return;
    try{
      const response=await win.fetch('/office-state',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(3500)});
      const record=response.ok?readOfficeSnapshot(await response.json()):null;
      if(!record)throw Error('invalid');
      if(!disposed)paintLive(record);
    }catch{
      if(!disposed){
        latestSnapshot=null;win.clearTimeout(expiryTimer);
        active=null;logKey='';sKept.textContent=sKilled.textContent='—';
        log.replaceChildren(el(doc,'li','cw-dim','로컬 실행기 신호를 확인하지 못했습니다.'));
        liveStatus('연결 없음','로컬 작업 신호 · 연결 없음','작업 PC에서 관제 실행 상태를 확인하세요.');
        updateFocus();draw();
      }
    }
    if(!disposed)poll=win.setTimeout(readLive,4000);
  }
  function draw(){
    if(!ctx||disposed)return;
    const w=canvas.clientWidth||320,h=canvas.clientHeight||320;
    const dpr=Math.min(win.devicePixelRatio||1,w<520?1.5:1.75);
    const px=Math.round(w*dpr),py=Math.round(h*dpr);
    if(canvas.width!==px||canvas.height!==py){canvas.width=px;canvas.height=py;}
    ctx.setTransform(dpr,0,0,dpr,0,0);
    picked=paintInstrument(ctx,scene,w,h,angle,pitch,selected,active);
  }
  function inspect(x,y){
    const rect=canvas.getBoundingClientRect();
    let closest=null,best=18;
    for(const node of picked){const d=Math.hypot(x-rect.left-node.x,y-rect.top-node.y);if(d<best){closest=node;best=d;}}
    if(closest){selected=selected===closest.key?null:closest.key;updateFocus();draw();}
  }
  function down(e){if(e.button!==0||e.isPrimary===false)return;
    pointer={id:e.pointerId,x:e.clientX,y:e.clientY,from:angle,drag:false,vertical:false};
  }
  function move(e){if(!pointer||e.pointerId!==pointer.id)return;
    const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
    if(!pointer.drag&&!pointer.vertical){
      if(Math.abs(dy)>8&&Math.abs(dy)>Math.abs(dx))pointer.vertical=true;
      else if(Math.abs(dx)>6){pointer.drag=true;canvas.setPointerCapture?.(e.pointerId);}
    }
    if(pointer.drag){angle=pointer.from+dx*.012;draw();}
  }
  function up(e){if(!pointer||e.pointerId!==pointer.id)return;
    const click=!pointer.drag&&!pointer.vertical&&Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y)<8;
    pointer=null;
    if(canvas.hasPointerCapture?.(e.pointerId))canvas.releasePointerCapture(e.pointerId);
    if(click)inspect(e.clientX,e.clientY);
  }
  function cancel(){pointer=null;}
  function arrow(e){if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
    e.preventDefault();angle+=e.key==='ArrowLeft'?-.18:.18;draw();
  }
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);
  canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',cancel);canvas.addEventListener('keydown',arrow);
  viewBtn.addEventListener('click',()=>{topView=!topView;pitch=topView?1.32:.44;
    viewBtn.setAttribute('aria-pressed',String(topView));viewBtn.textContent=topView?'사선으로 보기':'위에서 보기';draw();});
  function frame(t){
    raf=0;if(disposed||doc.hidden||!visible||!ctx||!rotating)return;
    if(t>=nextPaint){
      const dt=last?Math.min(t-last,100):0;last=t;
      if(!pointer)angle=(angle+dt*.00058)%TAU;
      const before=win.performance.now();
      draw();
      drawCost=.86*drawCost+.14*(win.performance.now()-before);
      const phone=canvas.clientWidth<520;
      const fps=phone?(drawCost>13?24:30):(drawCost>11?30:60);
      nextPaint=t+1000/fps-2;
    }
    start();
  }
  function applyDevice(event){
    const setting=event.detail;
    if(!setting||!['system','off'].includes(setting.motion)||!(setting.role==='auto'||roles.some(r=>r.key===setting.role)))return;
    selected=setting.role==='auto'?null:setting.role;
    rotating=setting.motion==='system'&&!reduced();last=0;
    motionBtn.textContent=rotating?'회전 멈춤':'회전 켜기';
    motionBtn.setAttribute('aria-pressed',String(rotating));
    if(!rotating&&raf){win.cancelAnimationFrame(raf);raf=0;}
    updateFocus();draw();start();
  }
  const start=()=>{if(!disposed&&!doc.hidden&&ctx&&!raf&&visible&&rotating)raf=win.requestAnimationFrame(frame);};
  const io=win.IntersectionObserver?new win.IntersectionObserver(es=>{visible=es.some(e=>e.isIntersecting);last=0;start();}):null;
  io?.observe(globe);
  function visibility(){last=0;nextPaint=0;if(doc.hidden&&raf){win.cancelAnimationFrame(raf);raf=0;}else if(!doc.hidden){expireLive();start();}}
  function mediaChange(){if(reduced()){rotating=false;motionBtn.textContent='회전 켜기';motionBtn.setAttribute('aria-pressed','false');if(raf){win.cancelAnimationFrame(raf);raf=0;}draw();}}
  motion?.addEventListener?.('change',mediaChange);
  doc.addEventListener('visibilitychange',visibility);
  const resize=()=>{draw();};
  const ro=win.ResizeObserver?new win.ResizeObserver(resize):null;
  ro?.observe(canvas);
  win.addEventListener('resize',resize);
  win.addEventListener('market-desk-office-device',applyDevice);
  updateFocus();
  if(local)void readLive();
  else{
    log.append(el(doc,'li','cw-dim','연결된 작업 신호가 없습니다.'));
    sStep.textContent='연결 없음';
  }
  draw();start();
  return ()=>{disposed=true;win.clearTimeout(poll);win.clearTimeout(expiryTimer);if(raf)win.cancelAnimationFrame(raf);io?.disconnect();ro?.disconnect();motion?.removeEventListener?.('change',mediaChange);doc.removeEventListener('visibilitychange',visibility);win.removeEventListener('resize',resize);win.removeEventListener('market-desk-office-device',applyDevice);};
}



// A small painter's-algorithm renderer rather than a full game engine. Geometry
// is model space, not a pre-rendered video; the controls change its camera.
const TAU=Math.PI*2;
const C={iron:[48,71,70],edge:[96,128,121],brass:[196,135,77],gold:[255,193,112],ceramic:[182,202,192],body:[219,131,79],dark:[44,47,41],mint:[158,224,204]};
const lit=(c,k)=>'rgb('+c.map(v=>Math.min(255,Math.round(v*k))).join(',')+')';
const rail=(r,a,y)=>[r*Math.cos(a),y,r*Math.sin(a)];
export function makeInstrument(roles){
  const faces=[];
  function face(v,shade,group='deck',stroke=false){faces.push({v,shade,group,stroke});}
  function box(x,y,z,w,h,d,c,g='claw'){
    const a=x-w/2,b=x+w/2,l=y-h/2,u=y+h/2,n=z-d/2,f=z+d/2;
    face([[a,l,n],[b,l,n],[b,u,n],[a,u,n]],lit(c,.72),g);
    face([[a,l,f],[a,u,f],[b,u,f],[b,l,f]],lit(c,1.04),g);
    face([[a,l,n],[a,u,n],[a,u,f],[a,l,f]],lit(c,.70),g);
    face([[b,l,n],[b,l,f],[b,u,f],[b,u,n]],lit(c,.85),g);
    face([[a,u,n],[b,u,n],[b,u,f],[a,u,f]],lit(c,1.20),g);
    face([[a,l,n],[a,l,f],[b,l,f],[b,l,n]],lit(c,.52),g);
  }
  function band(inner,outer,y,h,mat,n=48,g='deck'){
    for(let i=0;i<n;i++){
      const a=i*TAU/n,b=(i+1)*TAU/n,shade=.8+.24*Math.cos(a-1.3);
      face([rail(outer,a,y),rail(outer,b,y),rail(inner,b,y),rail(inner,a,y)],lit(mat,shade+0.15),g);
      face([rail(outer,a,y-h),rail(outer,b,y-h),rail(outer,b,y),rail(outer,a,y)],lit(mat,shade*.70),g);
    }
  }
  band(.57,.88,-.38,.12,C.iron);band(.70,.83,-.35,.026,C.brass);
  band(.35,.62,-.265,.09,C.edge);band(.05,.48,-.19,.09,C.iron,40);
  band(.43,.49,-.174,.018,C.gold,40);
  // A small mechanical clamp in tangerine enamel, its stepped silhouette
  // hovering above the spindle. Eyes, segmented legs and the twin grabbers
  // are solids so the top camera reveals the same object from another view.
  const bodyFront=faces.length+1;
  box(0,.15,0,.63,.35,.39,C.body);
  // Paint tiny inset eye details as decals on their host face. Independently
  // sorting a small coplanar mesh can swallow one eye at oblique angles.
  const ink=(x,y,w,h,color)=>({color,p:[[x,y,.195],[x+w,y,.195],[x+w,y+h,.195],[x,y+h,.195]]});
  faces[bodyFront].decals=[-1,1].flatMap(s=>[ink(s*.136-.030,.153,.060,.09,'#32382f'),ink(s*.136-.016,.209,.016,.020,'#e0e5d0')]);
  box(0,.345,0,.51,.047,.32,C.gold);
  for(const s of [-1,1]){
    box(s*.196,-.095,.065,.086,.15,.11,C.body);
    box(s*.19,-.145,-.119,.073,.070,.082,C.brass);
    box(s*.389,.092,0,.147,.093,.12,C.brass);
    box(s*.465,.15,0,.082,.19,.148,C.body);
    box(s*.427,.256,0,.15,.065,.14,C.gold);
  }
  const rotor=(a,r,y)=>{const p=rail(r,a,y),tilt=.88,ca=Math.cos(tilt),sa=Math.sin(tilt);return [p[0],p[1]*ca-p[2]*sa+.13,p[1]*sa+p[2]*ca];};
  const tracks=[];
  function line(v,color,width=1,g='deck'){tracks.push({v,color,width,group:g});}
  const segments=72;
  for(let i=0;i<segments;i++){
    const a=i*TAU/segments,b=(i+1)*TAU/segments;
    line([rotor(a,.64,0),rotor(b,.64,0)],i%12<9?'#ae7645':'#f6c887',1.1,'rotor');
    if(i%3===0)line([rotor(a,.642,0),rotor(a,.69,0)],'#f6c887',1.2,'rotor');
    line([rail(1.22,a,-.15),rail(1.22,b,-.15)],'#4c726c',.85);
    line([rail(.91,a,-.351),rail(i%6===0?.991:.947,a,-.351)],i%6===0?'#c89a66':'#5a746e',i%6===0?1.5:.9);
  }
  const nodes=roles.map((r,i)=>{
    const a=-.36+i*TAU/roles.length;
    const p=rail(1.22,a,-.15);
    const h=-.035+(i%3)*.069;
    line([p,rail(1.22,a,h)],'#70998b',1);
    return {r,p:rail(1.22,a,h)};
  });
  const byName=new Map(nodes.map(n=>[n.r.name,n]));
  const wires=ROUTES.flatMap(([a,b],i)=>{
    const from=byName.get(a),to=byName.get(b);
    // Optional strategy research is deliberately not a workflow hand-off.
    if(!from||!to||b==='krx-strategy-analyst')return [];
    const samples=Array.from({length:19},(_,j)=>{
      const t=j/18,k=Math.sin(t*Math.PI),w=k*(.32+(i%5)*.07);
      return [from.p[0]*(1-t)+to.p[0]*t,from.p[1]*(1-t)+to.p[1]*t+w+.04*k,to.p[2]*t+from.p[2]*(1-t)];
    });
    return [{from:from.r.key,to:to.r.key,samples,urgent:a==='krx-urgent-risk'||b==='krx-urgent-risk'}];
  });
  return {faces,tracks,nodes,wires};
}
export function paintInstrument(ctx,scene,w,h,angle,pitch,selected,active){
  const radius=Math.min(w*.32,h*(pitch>1?.35:.435)),cx=w*.5,cy=h*(pitch>1?.50:.54),ct=Math.cos(pitch),st=Math.sin(pitch);
  const transform=(theta)=>{
    const ca=Math.cos(theta),sa=Math.sin(theta);
    return p=>{
      const x=p[0]*ca+p[2]*sa,z=-p[0]*sa+p[2]*ca;
      const depth=p[1]*st+z*ct,scale=radius*3.6/(3.6-depth*.34);
      return [cx+x*scale,cy+(-p[1]*ct+z*st)*scale,depth];
    };
  };
  const project={deck:transform(angle),rotor:transform(angle*1.8),claw:transform(angle*.52)};
  ctx.clearRect(0,0,w,h);
  const halo=ctx.createRadialGradient(cx,cy,0,cx,cy,radius*1.5);
  halo.addColorStop(0,'rgba(218,159,89,.20)');halo.addColorStop(.55,'rgba(108,154,142,.07)');halo.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle=halo;ctx.fillRect(0,0,w,h);
  const queue=[];
  const add=(item,p,kind)=>queue.push({item,p,kind,z:p.reduce((n,v)=>n+v[2],0)/p.length});
  for(const f of scene.faces)add(f,f.v.map(project[f.group]),0);
  for(const s of scene.tracks)add(s,s.v.map(project[s.group]),1);
  for(const wire of scene.wires){
    const isOut=selected===wire.from,isIn=selected===wire.to,lit=isOut||isIn;
    const color=isOut?'#ffe0a8':isIn?'#a2ffe4':wire.urgent?'#dc9967':'#89beab';
    const p=wire.samples.map(project.deck);
    const opacity=lit?.95:selected?.16:.53;
    for(let i=0;i<p.length-1;i++)add({color,width:lit?1.65:.9,opacity},p.slice(i,i+2),1);
    const [a,b]=p.slice(-4,-2),theta=Math.atan2(b[1]-a[1],b[0]-a[0]),length=lit?8:5;
    add({color,width:lit?1.6:1,opacity},[
      [b[0]-length*Math.cos(theta-.53),b[1]-length*Math.sin(theta-.53),b[2]],
      b,[b[0]-length*Math.cos(theta+.53),b[1]-length*Math.sin(theta+.53),b[2]]
    ],1);
  }
  for(const n of scene.nodes)add(n,[project.deck(n.p)],2);
  queue.sort((a,b)=>a.z-b.z);
  ctx.lineJoin='round';
  const hits=[];
  for(const {item,p,kind,z} of queue){
    if(kind===2){
      const [x,y]=p[0],isSelected=item.r.key===selected,isActive=item.r.key===active,r=w<370?8:9;
      ctx.beginPath();ctx.arc(x,y,r,0,TAU);ctx.fillStyle=isSelected?'#422c1d':'#142224';ctx.fill();
      ctx.lineWidth=isActive||isSelected?1.8:.9;ctx.strokeStyle=isActive?'#81f4c6':isSelected?'#ffd092':'#83a99f';ctx.stroke();
      if(isActive||isSelected){ctx.beginPath();ctx.arc(x,y,r+3,0,TAU);ctx.strokeStyle=isActive?'#81f4c6':'#cf985e';ctx.lineWidth=.75;ctx.stroke();}
      ctx.font='600 '+(w<370?8:9)+'px ui-monospace,monospace';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=isSelected?'#ffe5bf':'#d8e6df';ctx.fillText(item.r.no,x,y+.5);
      hits.push({x,y,key:item.r.key});
    }else{
      ctx.beginPath();ctx.moveTo(p[0][0],p[0][1]);for(let i=1;i<p.length;i++)ctx.lineTo(p[i][0],p[i][1]);
      if(kind===0){ctx.closePath();ctx.fillStyle=item.shade;ctx.fill();ctx.strokeStyle=item.shade;ctx.lineWidth=.42;ctx.stroke();
        for(const decal of item.decals??[]){const d=decal.p.map(project[item.group]);ctx.beginPath();ctx.moveTo(d[0][0],d[0][1]);for(let j=1;j<d.length;j++)ctx.lineTo(d[j][0],d[j][1]);ctx.closePath();ctx.fillStyle=decal.color;ctx.fill();}
      }
      else{ctx.globalAlpha=(item.opacity??1)*Math.max(.3,Math.min(1,.72+z*.22));ctx.lineWidth=item.width;ctx.strokeStyle=item.color;ctx.stroke();ctx.globalAlpha=1;}
    }
  }
  return hits;
}

const wallHost=globalThis.document?.getElementById('office-command-wall');
if(wallHost){linkWallToSite(document,window.location);mountOfficeCommandWall(wallHost);}
