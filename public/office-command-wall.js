// 사장실 관제 월: 에이전트 네트워크 구체 + Claude Code 스타일 터미널 + 지표 패널.
// 실제 기록이 아닌 데모 화면이며, 화면에도 그렇게 표시한다. 외부 자원은 쓰지 않는다.
import {krxReviewRoles} from './krx-review-roles.js';
import {eventLabels,officeIsLoopback,officeRole,readOfficeSnapshot} from './office-state.js';

const roleKeys=['coordinator','triage','pro','con','evidence','risk','counter','emergency','judge','validate','report'];
const roles=roleKeys.map((key,i)=>({key,no:String(i+1).padStart(2,'0'),...krxReviewRoles[key]}));

// 데모 로그: 전략 가설을 검토하고 유지/폐기를 기록하는 흐름. 숫자는 예시다.
const script=[
  ['cmd','오늘 보유 전체와 후보를 점검해 줘'],
  ['run','krx-review-coordinator','검토권 확인 · 일반 1 · 긴급 0'],
  ['run','debate-triage','후보 5종목 중 3종목 토론 대상으로 선별'],
  ['hyp','거래량 50%↑ 후 종가 돌파','상관 0.87 · 비용 차감 후 +34bp','keep'],
  ['hyp','장 초반 갭 메우기 역추세','표본 부족 · 비용 미달','kill'],
  ['run','krx-debate-pro','변경안 근거 3건 · 무효화 조건 2건'],
  ['run','krx-debate-con','유지안 반론: 같은 공시 재인용'],
  ['hyp','공시 직후 30분 모멘텀','상관 0.62 · 업종 집중 30% 초과','kill'],
  ['run','risk-juror','하방 위험 허용 범위 안 · 매수 동의 보류'],
  ['hyp','업종 순환 상대강도','상관 0.81 · 비용 차감 후 +18bp','keep'],
  ['run','final-judge','유지 · 근거가 비용 기준에 못 미침'],
  ['run','kr:validate','원장 검산 통과 · 모의 기록만 저장'],
];

function el(doc,tag,cls,text){const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}

// The official Remote Control surface owns the Claude sign-in and live session.
// This draft never sends data automatically or joins the demonstration log.
export function mountOfficePrompt(doc,win){
  const form=el(doc,'form','cw-compose');
  form.setAttribute('aria-label','Claude 입력 초안');
  const help=el(doc,'p','cw-compose-help','구독 원격 연결은 Claude에서 열립니다. 여기서는 초안을 복사할 수 있습니다.');
  help.id='cw-prompt-help';
  const row=el(doc,'label','cw-prompt');
  const caret=el(doc,'span','cw-caret','>');caret.setAttribute('aria-hidden','true');
  const draft=el(doc,'textarea','cw-input');
  draft.setAttribute('aria-label','Claude에게 보낼 내용');
  draft.setAttribute('aria-describedby',help.id);
  draft.placeholder='Claude에게 보낼 내용';draft.rows=2;draft.maxLength=4000;
  draft.spellcheck=false;draft.autocomplete='off';
  row.append(caret,draft);
  const actions=el(doc,'div','cw-compose-actions');
  const copy=el(doc,'button','cw-compose-copy','복사');copy.type='submit';
  const open=el(doc,'a','cw-compose-open','Claude 원격 세션 열기');
  open.href='https://claude.ai/code';open.target='_blank';open.rel='noopener noreferrer';
  const status=el(doc,'p','cw-compose-status');status.setAttribute('role','status');
  form.append(help,row,actions,status);actions.append(copy,open);
  draft.addEventListener('input',()=>{status.textContent='';});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const value=draft.value.trim();if(!value){draft.focus();return;}
    copy.disabled=true;
    try{
      await win.navigator.clipboard.writeText(value);
      status.textContent='복사했습니다. Claude 원격 세션에 붙여넣으세요. 아직 전송되지 않았습니다.';
    }catch{
      draft.focus();draft.select();
      status.textContent='자동 복사를 할 수 없습니다. 선택한 초안을 직접 복사하세요.';
    }finally{copy.disabled=false;}
  });
  return form;
}

export function mountOfficeCommandWall(host,{doc=host.ownerDocument,win=doc.defaultView}={}){
  if(!host)return ()=>{};
  const motion=win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced=()=>motion?.matches===true;
  const local=Boolean(host.closest('.cw-page'))&&officeIsLoopback(win.location);
  let playing=!reduced()&&!local,rotating=!reduced();
  const button=(label,cls)=>{const n=el(doc,'button',cls,label);n.type='button';return n;};
  host.classList.add('cw');
  const head=el(doc,'header','cw-head');
  const title=el(doc,'div','cw-title');
  title.append(el(doc,'p','cw-kicker','BOSS ROOM · COMMAND WALL'),el(doc,host.closest('.cw-page')?'h1':'h2',null,'사장실 관제 화면'));
  const badge=el(doc,'p','cw-badge',local?'로컬 작업 신호 · 확인 중':'데모 화면 · 실제 기록 아님');
  const modeLabel=el(doc,'span','cw-mode',local?'같은 PC에서 읽기만 합니다.':'예시 재생 · 실제 Claude 미연결');
  title.append(modeLabel);
  head.append(title,badge);

  // 왼쪽: Claude Code 터미널
  const term=el(doc,'section','cw-term');term.setAttribute('aria-label','Claude Code 작업 로그');
  const welcome=el(doc,'div','cw-welcome');
  const mascot=el(doc,'img','cw-mascot');mascot.src=new URL('./assets/icons/clawd.webp',import.meta.url).href;mascot.alt='';mascot.width=mascot.height=28;
  welcome.append(mascot,el(doc,'span','cw-star','✻'),el(doc,'strong',null,'Claude Code'),el(doc,'span','cw-dim',' · Market Desk 본사'));
  const log=el(doc,'ol','cw-log');log.setAttribute('aria-live','off');log.setAttribute('aria-label','최근 관제 로그');log.tabIndex=0;
  const prompt=mountOfficePrompt(doc,win);
  const controls=el(doc,'div','cw-playback');
  const play=button('일시정지','cw-control'),reset=button('처음부터','cw-control'),next=button('다음 단계','cw-control');
  controls.append(play,reset,next);controls.hidden=local;
  term.append(welcome,controls,log,prompt);

  // 가운데: 에이전트 구체
  const globe=el(doc,'section','cw-globe');globe.setAttribute('aria-label','에이전트 네트워크 구체');
  const canvas=el(doc,'canvas');canvas.setAttribute('role','img');canvas.setAttribute('aria-label','11개 검토 역할이 연결된 회전하는 네트워크');
  const focus=el(doc,'p','cw-focus');
  const motionBtn=button(rotating?'회전 멈춤':'회전 켜기','cw-motion');
  motionBtn.setAttribute('aria-pressed',String(rotating));
  globe.append(canvas,motionBtn,focus);

  // 오른쪽: 지표
  const side=el(doc,'section','cw-side');side.setAttribute('aria-label','관제 지표');
  const stat=(label)=>{const box=el(doc,'div','cw-stat'),v=el(doc,'strong','cw-num','—');box.append(el(doc,'span',null,label),v);side.append(box);return v;};
  const sRoles=stat('검토 역할'),sKept=stat(local?'수신한 신호':'유지된 가설'),sKilled=stat(local?'오류 신호':'폐기된 가설'),sStep=stat(local?'갱신 상태':'진행 단계');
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

  let step=0,kept=0,killed=0,active=null,selected=null,angle=0,raf=0,timer=0,visible=true,last=0,poll=0,disposed=false;
  const stamp=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  function updateFocus(){
    const role=roles.find(r=>r.key===(selected??active));
    focus.textContent=role?role.no+' · '+role.label+' — '+role.task:'오른쪽 역할을 선택하면 책임과 검토 범위를 확인할 수 있습니다.';
    for(const li of legend.children){
      li.classList.toggle('on',li.dataset.key===active);
      li.firstChild.setAttribute('aria-pressed',String(li.dataset.key===selected));
    }
  }
  function syncPlay(){
    play.textContent=playing?'일시정지':'재생';
    play.setAttribute('aria-pressed',String(playing));
  }
  play.addEventListener('click',()=>{playing=!playing;syncPlay();});
  reset.addEventListener('click',()=>{
    step=0;kept=0;killed=0;active=null;selected=null;push();draw();
  });
  next.addEventListener('click',()=>{playing=false;syncPlay();push();draw();});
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
    active=!snapshot.stale&&latest&&!['end','error'].includes(latest.kind)?roles.find(r=>r.name===latest.role)?.key??null:null;
    log.replaceChildren();
    for(const e of events.slice(-8)){
      const li=el(doc,'li','cw-line');
      li.append(el(doc,'span','cw-dim',stamp.format(new Date(e.at))+' '),el(doc,'span','cw-agent',officeRole.get(e.role)?.label??e.role),
        el(doc,'span',null,' · '+eventLabels[e.kind]));
      if(e.target)li.append(el(doc,'span',null,' → '+(officeRole.get(e.target)?.label??e.target)));
      log.append(li);
    }
    if(!latest)log.append(el(doc,'li','cw-dim','기록된 로컬 신호가 아직 없습니다.'));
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
        active=null;sKept.textContent=sKilled.textContent='—';
        log.replaceChildren(el(doc,'li','cw-dim','로컬 실행기 신호를 확인하지 못했습니다.'));
        liveStatus('연결 없음','로컬 작업 신호 · 연결 없음','예시 기록으로 바꾸지 않습니다.');
        updateFocus();draw();
      }
    }
    if(!disposed)poll=win.setTimeout(readLive,4000);
  }
  function push(){
    const wasAtEnd=log.scrollHeight-log.scrollTop-log.clientHeight<8;
    const line=script[step%script.length];
    if(step%script.length===0){log.replaceChildren();kept=0;killed=0;active=null;}
    const li=el(doc,'li','cw-line cw-'+line[0]);
    if(line[0]==='cmd'){li.append(el(doc,'span','cw-caret','>'),el(doc,'span',null,' '+line[1]));}
    else if(line[0]==='run'){
      li.append(el(doc,'span','cw-dot',''),el(doc,'span','cw-agent',' '+line[1]),el(doc,'span','cw-dim',' — '+line[2]));
      const role=roles.find(r=>r.name===line[1]);if(role)active=role.key;
    }else{
      const ok=line[3]==='keep';ok?kept++:killed++;
      li.append(el(doc,'span','cw-dim','  ⎿ 가설 '),el(doc,'span',null,line[1]),el(doc,'span','cw-dim',' · '+line[2]+' '),el(doc,'span','cw-tag '+(ok?'cw-kept':'cw-killed'),ok?'유지 KEPT':'폐기 KILLED'));
    }
    log.append(li);while(log.children.length>9)log.firstChild.remove();
    if(wasAtEnd)log.scrollTop=log.scrollHeight;
    sKept.textContent=String(kept);sKilled.textContent=String(killed);sStep.textContent=(step%script.length+1)+' / '+script.length;
    updateFocus();
    step++;
  }

  function draw(t){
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
    draw();
    if(rotating)raf=win.requestAnimationFrame(frame);
  }
  const start=()=>{if(!raf&&visible&&rotating)raf=win.requestAnimationFrame(frame);};
  const io=win.IntersectionObserver?new win.IntersectionObserver(es=>{visible=es.some(e=>e.isIntersecting);last=0;start();}):null;
  io?.observe(globe);
  const resize=()=>{draw();};
  const ro=win.ResizeObserver?new win.ResizeObserver(resize):null;
  ro?.observe(canvas);
  win.addEventListener('resize',resize);
  syncPlay();
  if(local){updateFocus();void readLive();}
  else{
    push();
    timer=win.setInterval(()=>{if(visible&&playing){push();if(!rotating)draw();}},1800);
  }
  draw();start();
  return ()=>{disposed=true;win.clearTimeout(poll);win.clearInterval(timer);if(raf)win.cancelAnimationFrame(raf);io?.disconnect();ro?.disconnect();win.removeEventListener('resize',resize);};
}

const wallHost=globalThis.document?.getElementById('office-command-wall');
if(wallHost)mountOfficeCommandWall(wallHost);
