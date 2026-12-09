// 사장실 관제 월: 에이전트 네트워크 구체 + Claude Code 스타일 터미널 + 지표 패널.
// 화면은 승인된 루프백 실행기의 읽기 전용 작업 신호만 표시한다.
import {krxReviewRoles} from './krx-review-roles.js';
import {eventLabels,officeIsLoopback,officeRole,readOfficeSnapshot} from './office-state.js';

const roleKeys=['coordinator','triage','pro','con','evidence','risk','counter','emergency','judge','validate','strategy','report'];
const roles=roleKeys.map((key,i)=>({key,no:String(i+1).padStart(2,'0'),...krxReviewRoles[key]}));

function el(doc,tag,cls,text){const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}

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
  title.append(el(doc,'p','cw-kicker','BOSS ROOM · COMMAND WALL'),el(doc,host.closest('.cw-page')?'h1':'h2',null,'사장실 관제 화면'));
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
  else setup.append(el(doc,'p',null,'작업 상태와 시각만 표시합니다. 프롬프트·답변·계좌 자료는 읽거나 전송하지 않습니다.'));
  term.append(welcome,log,setup);

  // 가운데: 에이전트 구체
  const globe=el(doc,'section','cw-globe');globe.setAttribute('aria-label','에이전트 네트워크 구체');
  const canvas=el(doc,'canvas');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',roles.length+'개 검토 역할이 연결된 회전하는 네트워크');
  const focus=el(doc,'p','cw-focus');
  const motionBtn=button(rotating?'회전 멈춤':'회전 켜기','cw-motion');
  motionBtn.setAttribute('aria-pressed',String(rotating));
  globe.append(canvas,motionBtn,focus);

  // 오른쪽: 지표
  const side=el(doc,'section','cw-side');side.setAttribute('aria-label','관제 지표');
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

  const grid=el(doc,'div','cw-grid');grid.append(term,globe,side);
  host.replaceChildren(head,grid);

  // 구체 기하: 피보나치 점 + 가까운 점 연결 + 역할 노드
  const N=320,pts=[];
  for(let i=0;i<N;i++){const y=1-2*(i+.5)/N,r=Math.sqrt(1-y*y),t=i*2.399963;pts.push([Math.cos(t)*r,y,Math.sin(t)*r]);}
  const links=[];
  for(let i=0;i<N;i++)for(let j=i+1;j<N;j++){const d=Math.hypot(pts[i][0]-pts[j][0],pts[i][1]-pts[j][1],pts[i][2]-pts[j][2]);if(d<.21)links.push([i,j]);}
  const nodes=roles.map((r,i)=>{const y=.78-1.56*i/(roles.length-1),rr=Math.sqrt(1-y*y),t=i*2.1+.6;return {r,p:[Math.cos(t)*rr*1.06,y*1.06,Math.sin(t)*rr*1.06]};});
  const ctx=canvas.getContext?.('2d');

  let active=null,selected=null,angle=0,raf=0,visible=true,last=0,poll=0,disposed=false,logKey='';
  const stamp=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  function updateFocus(){
    const role=roles.find(r=>r.key===(selected??active));
    focus.textContent=role?role.no+' · '+role.label+' — '+role.task:'오른쪽 역할을 선택하면 책임과 검토 범위를 확인할 수 있습니다.';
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
    const events=snapshot.events;
    sKept.textContent=String(events.length);
    sKilled.textContent=String(events.filter(e=>e.kind==='error').length);
    const latest=events.at(-1);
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
  async function readLive(){
    if(disposed)return;
    try{
      const response=await win.fetch('/office-state',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(3500)});
      const record=response.ok?readOfficeSnapshot(await response.json()):null;
      if(!record)throw Error('invalid');
      if(!disposed)paintLive(record);
    }catch{
      if(!disposed){
        active=null;logKey='';sKept.textContent=sKilled.textContent='—';
        log.replaceChildren(el(doc,'li','cw-dim','로컬 실행기 신호를 확인하지 못했습니다.'));
        liveStatus('연결 없음','로컬 작업 신호 · 연결 없음','작업 PC에서 관제 실행 상태를 확인하세요.');
        updateFocus();draw();
      }
    }
    if(!disposed)poll=win.setTimeout(readLive,4000);
  }
  function draw(t=0){
    if(!ctx)return;
    const dpr=Math.min(win.devicePixelRatio||1,2),w=canvas.clientWidth||320,h=canvas.clientHeight||320;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const R=Math.max(12,Math.min(w,h-60)*.37),cx=w/2,cy=(h-48)/2,ca=Math.cos(angle),sa=Math.sin(angle),tilt=.35,ct=Math.cos(tilt),st=Math.sin(tilt);
    const proj=p=>{const x=p[0]*ca+p[2]*sa,z0=-p[0]*sa+p[2]*ca,y=p[1]*ct-z0*st,z=p[1]*st+z0*ct;return [cx+x*R,cy-y*R,z];};
    const glow=ctx.createRadialGradient(cx,cy,R*.1,cx,cy,R*1.35);glow.addColorStop(0,'rgba(164,139,255,.22)');glow.addColorStop(1,'rgba(164,139,255,0)');
    ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
    for(const k of [1,1.18]){ctx.strokeStyle='rgba(164,139,255,'+(k===1?.28:.12)+')';ctx.lineWidth=1;ctx.beginPath();ctx.ellipse(cx,cy,R*k,R*k*.32,-.3,0,Math.PI*2);ctx.stroke();}
    const P=pts.map(proj);
    ctx.lineWidth=.8;
    for(const [i,j] of links){const a=P[i],b=P[j],d=(a[2]+b[2])/2;ctx.strokeStyle='rgba(150,120,255,'+(.1+.55*(d+1)/2).toFixed(3)+')';ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();}
    for(const p of P){const s=.6+1.2*(p[2]+1)/2;ctx.fillStyle='rgba(205,190,255,'+(.3+.6*(p[2]+1)/2).toFixed(3)+')';ctx.fillRect(p[0]-s/2,p[1]-s/2,s,s);}
    const pulse=(Math.sin(t/260)+1)/2;
    const sorted=nodes.map(n=>({n,q:proj(n.p)})).sort((a,b)=>a.q[2]-b.q[2]);
    const on=sorted.find(x=>x.n.r.key===active);
    if(on){ctx.strokeStyle='rgba(110,231,200,.55)';ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(on.q[0],on.q[1]);ctx.stroke();ctx.setLineDash([]);}
    ctx.font='600 11px ui-monospace,SFMono-Regular,Consolas,monospace';ctx.textAlign='center';ctx.textBaseline='middle';
    for(const {n,q} of sorted){
      const front=(q[2]+1)/2,isOn=n.r.key===(selected??active),rad=isOn?15+pulse*3:11;
      ctx.globalAlpha=.35+.65*front;
      ctx.fillStyle=isOn?'rgba(110,231,200,.18)':'rgba(18,22,30,.85)';ctx.beginPath();ctx.arc(q[0],q[1],rad,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle=isOn?'#6ee7c8':'#a48bff';ctx.lineWidth=isOn?2:1.2;ctx.stroke();
      ctx.fillStyle=isOn?'#6ee7c8':'#e5dcff';ctx.fillText(n.r.no,q[0],q[1]+.5);
    }
    ctx.globalAlpha=1;
  }

  function frame(t){
    raf=0;if(!visible)return;
    const dt=last?Math.min(t-last,64):16;last=t;
    if(rotating)angle+=dt*.00026;
    draw(t);
    if(rotating)raf=win.requestAnimationFrame(frame);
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
  const start=()=>{if(!raf&&visible&&rotating)raf=win.requestAnimationFrame(frame);};
  const io=win.IntersectionObserver?new win.IntersectionObserver(es=>{visible=es.some(e=>e.isIntersecting);last=0;start();}):null;
  io?.observe(globe);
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
  return ()=>{disposed=true;win.clearTimeout(poll);if(raf)win.cancelAnimationFrame(raf);io?.disconnect();ro?.disconnect();win.removeEventListener('resize',resize);win.removeEventListener('market-desk-office-device',applyDevice);};
}

const wallHost=globalThis.document?.getElementById('office-command-wall');
if(wallHost)mountOfficeCommandWall(wallHost);
