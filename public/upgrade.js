// STOCK → UPGRADED: 가운데에서 도는 Claude 엔진 주위로 리포 12개를 점 구름으로 배치하고
// 하나씩 "설치"되는 과정을 연출한다. 외부 라이브러리·네트워크 요청 없이 캔버스 2D로 3D 투영한다.
import {AGENT_UPGRADE_REPOS as REPOS,AGENT_UPGRADE_TABS as TABS,AGENT_UPGRADE_TRAITS as TRAITS,AGENT_TRADING_REPOS as TRADING} from './agent-upgrade-data.js';

const STEP_MS=5200, HOLD_MS=4200;
const ORANGE=[228,87,42], INK=[34,33,31], GREY=[150,146,140], PALE=[196,192,186];
const fmtK=n=>n==null?'—':n>=1e6?(n/1e6).toFixed(3)+'M':(n/1e3).toFixed(1)+'K';
const fmtInt=n=>Math.round(n).toLocaleString('en-US');
const skipped=r=>r.status==='안 씀';
const statusTag={'이번 추가':'이번에 붙임','기존 적용':'이미 있음','원리만':'원리만 차용','안 씀':'쓰지 않음'};

export function mulberry(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

// 장면 데이터: 엔진(구), 엔진 궤도 고리, 리포 군집, 배경 먼지, 군집 내부 연결선.
export function buildScene(repos,seed=154){
  const rnd=mulberry(seed), gauss=()=>{let u=0,v=0;while(!u)u=rnd();while(!v)v=rnd();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
  const engine=[], rings=[], clusters=[], dust=[], links=[];
  const EN=640, ER=128;
  for(let i=0;i<EN;i++){const y=1-2*(i+.5)/EN, r=Math.sqrt(1-y*y), a=i*2.399963;engine.push({x:Math.cos(a)*r*ER,y:y*ER,z:Math.sin(a)*r*ER,s:2.4+rnd()*2.8,hot:rnd()<.72});}
  for(let k=0;k<3;k++){const tilt=[.35,-.55,1.1][k], R=ER*[1.45,1.75,2.1][k], pts=[];for(let i=0;i<90;i++){const a=i/90*Math.PI*2;pts.push({a,R,tilt,s:1.6+(i%9===0?2.4:0)});}rings.push(pts);}
  const N=repos.length, shell=430;
  repos.forEach((repo,i)=>{
    const y=1-2*(i+.5)/N, r=Math.sqrt(1-y*y), a=i*2.399963+.6;
    const cx=Math.cos(a)*r*shell*(1+rnd()*.25), cy=y*shell*.62, cz=Math.sin(a)*r*shell*(1+rnd()*.25);
    const count=Math.round(70+(repo.starsPosted||0)/2200), sigma=30+Math.sqrt(repo.starsPosted||0)/12;
    const pts=[];
    for(let j=0;j<count;j++){const hub=j<6;const d=hub?.45:1;pts.push({x:cx+gauss()*sigma*d,y:cy+gauss()*sigma*.8*d,z:cz+gauss()*sigma*d,s:hub?8+rnd()*6:1.6+rnd()*rnd()*7,hub});}
    const start=links.length;
    for(let j=1;j<pts.length;j++){
      let best=-1,bd=Infinity;
      for(let t=0;t<4;t++){const k=Math.floor(rnd()*j);const p=pts[k],q=pts[j];const dd=(p.x-q.x)**2+(p.y-q.y)**2+(p.z-q.z)**2;if(dd<bd){bd=dd;best=k;}}
      links.push([i,best,j]);if(rnd()<.35)links.push([i,Math.floor(rnd()*6),j]);
    }
    clusters.push({repo,center:{x:cx,y:cy,z:cz},pts,links:[start,links.length]});
  });
  for(let i=0;i<760;i++){const u=rnd(),v=rnd(),R=300+Math.cbrt(rnd())*620;const th=u*Math.PI*2,ph=Math.acos(2*v-1);dust.push({x:R*Math.sin(ph)*Math.cos(th),y:R*Math.cos(ph)*.7,z:R*Math.sin(ph)*Math.sin(th),s:1.2+rnd()*rnd()*6});}
  const nodes=engine.length+rings.reduce((n,r)=>n+r.length,0)+clusters.reduce((n,c)=>n+c.pts.length,0)+dust.length;
  return {engine,rings,clusters,dust,links,nodes,ER};
}

// 상태: 몇 번째 리포까지 끝났는지와 현재 진행률만 가진다.
export function installState(elapsed,total){
  const cycle=total*STEP_MS+HOLD_MS, t=elapsed%cycle;
  if(t>=total*STEP_MS)return {done:total,current:-1,progress:1};
  const current=Math.floor(t/STEP_MS);
  return {done:current,current,progress:(t%STEP_MS)/STEP_MS};
}

function sprite(rgb,size=64){
  const c=document.createElement('canvas');c.width=c.height=size;const g=c.getContext('2d');
  const h=size/2, gr=g.createRadialGradient(h*.7,h*.62,h*.08,h,h,h);
  const lift=v=>Math.min(255,v+70), dim=v=>Math.max(0,v*.55);
  gr.addColorStop(0,`rgb(${rgb.map(lift)})`);gr.addColorStop(.55,`rgb(${rgb})`);gr.addColorStop(1,`rgb(${rgb.map(dim)})`);
  g.fillStyle=gr;g.beginPath();g.arc(h,h,h-.5,0,Math.PI*2);g.fill();return c;
}

function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}

export function startUpgrade(doc=document,win=window){
  const canvas=doc.getElementById('up-graph');if(!canvas)return;
  const ctx=canvas.getContext('2d');
  const scene=buildScene(REPOS);
  const reduce=win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Blender로 렌더한 엔진(tools/blender/render_engine.py). 못 불러오면 점으로 그린 엔진을 그대로 쓴다.
  const engineImg=new Image();let engineReady=false;
  engineImg.decoding='async';engineImg.onload=()=>{engineReady=true;if(paused)draw(0);};
  engineImg.src=new URL('./assets/engine-sprite.webp',import.meta.url).href;
  const sprites={ink:sprite(INK),grey:sprite(GREY),pale:sprite(PALE),orange:sprite(ORANGE),ember:sprite([240,130,80])};
  const $=id=>doc.getElementById(id);
  const total=REPOS.length;
  const adopted=REPOS.filter(r=>!skipped(r));

  // 정적 영역
  $('up-total').textContent=String(total).padStart(2,'0');
  $('up-meta').textContent=`SRC X 게시물 · ${total} REPOS · 2M+ STARS · ${fmtInt(scene.nodes)} NODES · ${fmtInt(scene.links.length)} LINKS`;
  $('up-graph-meta').textContent=`GRAPH · ${fmtInt(scene.nodes)} RECORDS · ${fmtInt(scene.links.length)} LINKS`;
  const seg=$('up-seg');REPOS.forEach(()=>seg.append(el('i')));

  const tabs=$('up-tabs');
  const tabButtons=TABS.map(tab=>{const b=el('button');b.type='button';b.dataset.tab=tab.id;b.title=tab.label;b.append(tab.id,' ',el('small'));
    b.addEventListener('click',()=>jumpTo(REPOS.findIndex(r=>r.tab===tab.id)));tabs.append(b);return b;});
  const add=el('a','up-add','> add');add.href='/agent-workbench.html';tabs.append(add);

  const queue=$('up-queue');
  const cells=REPOS.map((r,i)=>{const li=el('li');const b=el('button');b.type='button';
    b.append(el('span','q-no',String(i+1).padStart(2,'0')),el('span','q-name',r.name),el('span','q-star',(skipped(r)?'skip · ':'★ ')+fmtK(r.starsPosted)),el('i','q-ring'));
    b.setAttribute('aria-label',`${r.name}, ${statusTag[r.status]||r.status}. 이 리포로 이동`);
    b.addEventListener('click',()=>jumpTo(i));li.append(b);if(skipped(r))li.classList.add('is-skip');queue.append(li);return li;});

  const traits=$('up-traits');
  TRAITS.forEach(t=>{const li=el('li');li.title=`${t.note}\n근거: ${t.evidence}`;
    const bar=el('span','tr-bar');const stock=el('i','tr-stock');stock.style.width='0%';const now=el('i','tr-now');now.style.width=t.state==='on'?'100%':t.state==='partial'?'50%':'0%';
    if(t.state==='partial')now.style.background='repeating-linear-gradient(135deg,#e4572a 0 4px,#f1a585 4px 7px)';
    bar.append(stock,now);li.append(el('span',null,t.label),bar,el('b',null,t.state==='on'?'ON':t.state==='partial'?'일부':'OFF'));traits.append(li);});

  const sorted=[...REPOS].map((r,i)=>({r,i})).sort((a,b)=>(b.r.starsPosted||0)-(a.r.starsPosted||0));
  const max=sorted[0].r.starsPosted;
  const bars=$('up-bars');
  const barRows=new Map(sorted.map(({r,i})=>{const li=el('li');const track=el('span','b-track');const fill=el('i','b-fill');fill.style.width=(r.starsPosted/max*100)+'%';track.append(fill);
    li.append(el('span',null,r.name),track,el('b',null,fmtK(r.starsPosted)));bars.append(li);return [i,li];}));
  const sumAll=REPOS.reduce((n,r)=>n+(r.starsPosted||0),0);
  $('up-bars-foot').textContent=`${fmtInt(sumAll)} total · ${total} repos · 글 표기 기준`;

  const tick=$('up-ticker');
  const tickItems=[...REPOS.map(r=>`${r.slug.toUpperCase()} ★${fmtK(r.starsPosted)}`),...TRADING.map(r=>`${r.slug.toUpperCase()} ${r.starsPosted?'★'+fmtK(r.starsPosted):''} · ${r.status}`)];
  for(let k=0;k<2;k++)tickItems.forEach(t=>{const s=el('span');const [name,...rest]=t.split(' ');s.append(el('b',null,name),' '+rest.join(' '));tick.append(s);});

  const labels=$('up-labels');
  const labelEls=scene.clusters.map(c=>{const s=el('span',null,c.repo.name);labels.append(s);return s;});
  const engineLabel=el('span','is-engine','CLAUDE ENGINE');labels.append(engineLabel);

  // 터미널
  const term=$('up-term');
  const termLines=[];
  const pushLine=(cls,text)=>{termLines.push([cls,text]);while(termLines.length>15)termLines.shift();};
  const shortDesk=t=>{const s=t.split(/(?<=[.다요])\s/)[0];return s.length>58?s.slice(0,56)+'…':s;};
  function resetTerm(){termLines.length=0;pushLine('t-cmd','claude   # stock');pushLine('t-no','<b>no</b> plan · no memory · no rules');}
  function termFor(i){const r=REPOS[i];
    if(skipped(r)){pushLine('t-cmd',`/skip ${r.slug}`);pushLine('t-skip',r.why);return;}
    pushLine('t-cmd',`/install ${r.slug}`);
    pushLine(r.status==='이번 추가'?'t-plan':'t-out',shortDesk(r.desk));
    pushLine('t-ok',`${statusTag[r.status]} · ${r.tool||'tab '+r.tab.toLowerCase()}`);
  }
  function renderTerm(caret){term.replaceChildren(...termLines.map(([cls,text],k)=>{const li=el('li',cls);
    if(cls==='t-no'){li.append(el('b',null,'no'),text.replace('<b>no</b>',''));}else li.textContent=text;
    if(caret&&k===termLines.length-1)li.classList.add('t-caret');return li;}));}

  // 시간·상태
  let paused=!!reduce, clock=reduce?STEP_MS*4.4:0, last=performance.now(), shown=-2, fps=60, fpsAcc=0, fpsN=0;
  let yaw=.4, pitch=-.24, dragYaw=0, dragPitch=0, cam={x:0,y:0,z:0}, dist=980;
  function jumpTo(i){if(i<0)return;clock=i*STEP_MS+STEP_MS*.02;shown=-2;draw(0);}
  const pause=$('up-pause');
  const setPaused=v=>{paused=v;pause.setAttribute('aria-pressed',String(v));pause.textContent=v?'재생':'일시정지';};
  setPaused(paused);
  pause.addEventListener('click',()=>setPaused(!paused));

  // 끌어서 돌리기
  let drag=null;
  canvas.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,yaw:dragYaw,pitch:dragPitch};canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener('pointermove',e=>{if(!drag)return;dragYaw=drag.yaw+(e.clientX-drag.x)*.005;dragPitch=Math.max(-.9,Math.min(.9,drag.pitch+(e.clientY-drag.y)*.004));if(paused)draw(0);});
  const end=()=>{drag=null;};canvas.addEventListener('pointerup',end);canvas.addEventListener('pointercancel',end);

  let W=0,H=0,dpr=1;
  function resize(){const r=canvas.getBoundingClientRect();dpr=Math.min(2,win.devicePixelRatio||1);W=r.width;H=r.height;canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);if(paused)draw(0);}
  win.addEventListener('resize',resize);

  function updateUi(st){
    const key=st.current+':'+st.done;
    const {current,done}=st;
    $('up-step').textContent=String(current<0?total:current+1).padStart(2,'0');
    const doneSet=new Set(REPOS.map((_,i)=>i).filter(i=>i<done));
    const installedStars=REPOS.reduce((n,r,i)=>n+(doneSet.has(i)&&!skipped(r)?r.starsPosted||0:0),0)+(current>=0&&!skipped(REPOS[current])?(REPOS[current].starsPosted||0)*st.progress:0);
    $('up-stars').textContent=fmtK(installedStars);
    $('up-stars-total').textContent=fmtInt(installedStars);
    const pct=current<0?100:Math.round(st.progress*100);
    const r=REPOS[current]||null;
    $('up-progress-text').textContent=r?`${r.name} :: ${r.tab.toLowerCase()} → ${(r.tool||'desk').replace(/^\//,'')} } ${pct}%\\#`:`all ${total} processed · ${adopted.length} adopted · ${total-adopted.length} skipped`;
    $('up-progress-time').textContent=((clock%STEP_MS)/1000).toFixed(2)+'s';
    if(key===shown)return;
    shown=key;
    [...seg.children].forEach((s,i)=>{s.className=i===current?'is-now':i<done?'':'is-wait';});
    cells.forEach((li,i)=>{li.classList.toggle('is-done',i<done);li.classList.toggle('is-now',i===current);});
    barRows.forEach((li,i)=>{li.classList.toggle('is-done',i<done&&!skipped(REPOS[i]));li.classList.toggle('is-now',i===current);});
    $('up-queue-count').textContent=`${Math.min(done+(current>=0?1:0),total)} / ${total}`;
    $('up-term-count').textContent=`${REPOS.slice(0,done).filter(x=>!skipped(x)).length}/${total} plugins`;
    tabButtons.forEach(b=>{const inTab=REPOS.map((x,i)=>[x,i]).filter(([x])=>x.tab===b.dataset.tab);
      b.querySelector('small').textContent=`${inTab.filter(([,i])=>i<done).length}/${inTab.length}`;
      b.setAttribute('aria-current',String(!!r&&r.tab===b.dataset.tab));});
    resetTerm();for(let i=0;i<done;i++)termFor(i);if(current>=0)termFor(current);else pushLine('t-cmd','every 9am: kr:check');renderTerm(true);
    const call=$('up-callout');call.replaceChildren();
    const show=r||REPOS[total-1];
    const h=el('h3');h.append(el('span',null,show.name),el('b',null,show.starsPosted?'★ '+fmtK(show.starsPosted):''));
    const dl=el('dl');
    const row=(k,v)=>{dl.append(el('dt',null,k));const dd=el('dd');if(typeof v==='string')dd.textContent=v;else dd.append(v);dl.append(dd);};
    row('WHAT IT DOES',show.what);row('MARKET DESK',show.desk);
    const src=el('span','up-src');const a=el('a',null,show.slug);a.href=show.url;a.rel='noopener noreferrer';a.target='_blank';
    src.append(a,el('span','up-status',statusTag[show.status]||show.status));
    if(show.tool){const t=el('a',null,'화면 열기 →');t.href=show.tool;src.append(t);}
    row('SOURCE · '+show.license,src);
    call.append(h,dl);
  }

  function project(p){
    // 카메라 기준 회전 후 원근 투영
    const x=p.x-cam.x,y=p.y-cam.y,z=p.z-cam.z;
    const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
    const x1=x*cy-z*sy,z1=x*sy+z*cy;
    const y2=y*cp-z1*sp,z2=y*sp+z1*cp+dist;
    const f=Math.min(W,H)*1.05/z2;
    return {sx:W/2+x1*f,sy:H/2+y2*f,z:z2,f};
  }

  const buf=[];
  function draw(dt){
    if(!W)return;
    const st=installState(clock,total);
    const t=clock/1000;
    // 카메라: 천천히 돌면서 활성 군집 쪽으로 조금 끌려간다
    yaw=.4+t*.045+dragYaw;pitch=-.22+Math.sin(t*.13)*.06+dragPitch;
    const target=st.current>=0?scene.clusters[st.current].center:{x:0,y:0,z:0};
    const k=Math.min(1,dt*1.6);
    cam.x+=(target.x*.08-cam.x)*(dt?k:1);cam.y+=(target.y*.08-cam.y)*(dt?k:1);cam.z+=(target.z*.08-cam.z)*(dt?k:1);
    dist=W<700?1320:1120;
    $('up-angle').textContent=`AZ ${((yaw*180/Math.PI)%360+360).toFixed(1)}° · Z ${Math.round(dist)}`;

    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
    buf.length=0;
    const spin=t*.55;
    // 엔진 구: 자체 축으로 회전
    const cs=Math.cos(spin),ss=Math.sin(spin);
    if(!engineReady)for(const p of scene.engine){const q={x:p.x*cs-p.z*ss,y:p.y,z:p.x*ss+p.z*cs};const pr=project(q);buf.push([pr,p.s,p.hot?(Math.sin(t*2.4+p.y*.05)>-.3?'orange':'ember'):'ink',1]);}
    if(!engineReady)scene.rings.forEach((ring,ri)=>{const rs=t*(ri%2?-.8:.6);const ct=Math.cos(ring[0].tilt),st2=Math.sin(ring[0].tilt);
      for(const d of ring){const a=d.a+rs;const x=Math.cos(a)*d.R,z0=Math.sin(a)*d.R;const q={x,y:z0*st2,z:z0*ct};buf.push([project(q),d.s,d.s>2?'orange':'grey',.85]);}});
    scene.clusters.forEach((c,i)=>{const kind=i===st.current?'active':i<st.done?'done':'wait';
      c.pts.forEach((p,j)=>{const pr=project(p);let col=kind==='done'?'ink':kind==='wait'?'pale':(j%3===0||p.hub?'orange':'ink');if(kind==='active'&&j/c.pts.length>st.progress)col=j%2?'grey':'pale';buf.push([pr,p.s,col,1]);});});
    for(const p of scene.dust)buf.push([project(p),p.s,'grey',.55]);
    buf.sort((a,b)=>b[0].z-a[0].z);

    // 연결선: 끝난 군집은 옅게, 진행 중 군집은 주황
    ctx.lineWidth=.6;
    scene.clusters.forEach((c,i)=>{if(i>st.current&&i>=st.done)return;const active=i===st.current;
      ctx.strokeStyle=active?'rgba(228,87,42,.35)':'rgba(40,38,35,.09)';ctx.beginPath();
      const [a,b]=c.links;const lim=active?a+Math.floor((b-a)*st.progress):b;
      for(let n=a;n<lim;n++){const [,u,v]=scene.links[n];const p=project(c.pts[u]),q=project(c.pts[v]);ctx.moveTo(p.sx,p.sy);ctx.lineTo(q.sx,q.sy);}ctx.stroke();});
    // 엔진에서 군집으로 가는 선
    const o=project({x:0,y:0,z:0});
    scene.clusters.forEach((c,i)=>{if(i>=st.done&&i!==st.current)return;const p=project(c.center);
      ctx.strokeStyle=i===st.current?'rgba(228,87,42,.85)':'rgba(40,38,35,.16)';ctx.lineWidth=i===st.current?1.1:.6;ctx.beginPath();ctx.moveTo(o.sx,o.sy);ctx.lineTo(p.sx,p.sy);ctx.stroke();});

    // 엔진 코어 빛
    const coreR=scene.ER*o.f;
    const glow=ctx.createRadialGradient(o.sx,o.sy,0,o.sx,o.sy,coreR*1.9);
    glow.addColorStop(0,'rgba(255,170,120,.55)');glow.addColorStop(.35,'rgba(228,87,42,.18)');glow.addColorStop(1,'rgba(228,87,42,0)');
    ctx.fillStyle=glow;ctx.beginPath();ctx.arc(o.sx,o.sy,coreR*1.9,0,Math.PI*2);ctx.fill();

    // 엔진 궤도 고리: 점 사이를 얇은 주황 선으로 이어 회전하는 기관처럼 보이게 한다
    if(!engineReady)scene.rings.forEach((ring,ri)=>{const rs=t*(ri%2?-.8:.6);const ct=Math.cos(ring[0].tilt),st2=Math.sin(ring[0].tilt);
      ctx.strokeStyle=`rgba(228,87,42,${.22+ri*.06})`;ctx.lineWidth=ri===1?1.2:.8;ctx.beginPath();
      ring.forEach((d,n)=>{const a=d.a+rs;const x=Math.cos(a)*d.R,z0=Math.sin(a)*d.R;const pr=project({x,y:z0*st2,z:z0*ct});n?ctx.lineTo(pr.sx,pr.sy):ctx.moveTo(pr.sx,pr.sy);});
      ctx.closePath();ctx.stroke();});
    let engineDrawn=false;
    const drawEngine=()=>{engineDrawn=true;if(!engineReady)return;const size=coreR*2.45,n=Math.floor(t*.55/(Math.PI*2)*24)%24,fw=engineImg.naturalWidth/6;
      ctx.globalAlpha=1;ctx.drawImage(engineImg,(n%6)*fw,Math.floor(n/6)*fw,fw,fw,o.sx-size,o.sy-size,size*2,size*2);};
    for(const [pr,s,col,alpha] of buf){if(pr.z<120)continue;if(!engineDrawn&&pr.z<o.z)drawEngine();const r=Math.min(11,Math.max(.6,s*pr.f));const fog=Math.max(.25,Math.min(1,1.55-pr.z/1700));
      ctx.globalAlpha=alpha*fog;ctx.drawImage(sprites[col],pr.sx-r,pr.sy-r,r*2,r*2);}
    if(!engineDrawn)drawEngine();
    ctx.globalAlpha=1;

    // 엔진 중심의 회전하는 별 모양(8갈래): 렌더 이미지가 없을 때만
    if(!engineReady){ctx.save();ctx.translate(o.sx,o.sy);ctx.rotate(t*.9);ctx.fillStyle='#e4572a';
    const R=coreR*.34;for(let n=0;n<8;n++){ctx.rotate(Math.PI/4);ctx.beginPath();ctx.moveTo(0,-R*.12);ctx.quadraticCurveTo(R*.16,-R*.55,0,-R*(n%2?.78:1));ctx.quadraticCurveTo(-R*.16,-R*.55,0,-R*.12);ctx.fill();}
    ctx.beginPath();ctx.arc(0,0,R*.16,0,Math.PI*2);ctx.fill();ctx.restore();}

    // 활성 군집 표시: 가로 기준선, 원, 모서리 괄호
    if(st.current>=0){const p=project(scene.clusters[st.current].center);const rr=Math.max(46,150*p.f);
      ctx.strokeStyle='rgba(22,22,22,.55)';ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(0,p.sy);ctx.lineTo(W,p.sy);ctx.stroke();
      ctx.strokeStyle='rgba(22,22,22,.28)';ctx.beginPath();ctx.arc(p.sx,p.sy,rr*1.25,0,Math.PI*2);ctx.stroke();
      ctx.strokeStyle='rgba(22,22,22,.45)';const b=rr*.9,l=14;ctx.beginPath();
      for(const [dx,dy] of [[-1,-1],[1,-1],[1,1],[-1,1]]){ctx.moveTo(p.sx+dx*b,p.sy+dy*b+(-dy)*l);ctx.lineTo(p.sx+dx*b,p.sy+dy*b);ctx.lineTo(p.sx+dx*b+(-dx)*l,p.sy+dy*b);}ctx.stroke();
      ctx.fillStyle='#161616';ctx.beginPath();ctx.arc(p.sx,p.sy,3,0,Math.PI*2);ctx.fill();}

    // 라벨
    scene.clusters.forEach((c,i)=>{const s=labelEls[i];const p=project(c.center);const active=i===st.current;
      const show=active||i<st.done||i===st.current+1;s.style.opacity=show?'1':'0';s.className=active?'is-active':'';
      s.textContent=active?`${c.repo.name} / ${skipped(c.repo)?'SKIPPING':'INSTALLING'}`:c.repo.name;
      s.style.left=p.sx+'px';s.style.top=p.sy+'px';});
    engineLabel.style.left=o.sx+'px';engineLabel.style.top=(o.sy-coreR*(engineReady?2.35:1.5))+'px';
    updateUi(st);
  }

  function frame(now){
    const dt=Math.min(.1,(now-last)/1000);last=now;
    if(!paused){clock+=dt*1000;draw(dt);
      fpsAcc+=dt;fpsN++;if(fpsAcc>.5){fps=Math.round(fpsN/fpsAcc);fpsAcc=0;fpsN=0;$('up-fps').textContent=fps+'FPS';}
      const ms=clock/1000;$('up-clock').textContent=`${String(Math.floor(ms/60)).padStart(2,'0')}:${(ms%60).toFixed(2).padStart(5,'0')}`;
      $('up-term-stat').textContent=`nodes ${fmtInt(scene.nodes)} · links ${fmtInt(scene.links.length)} · ${fps}fps`;}
    win.requestAnimationFrame(frame);
  }
  resize();draw(0);
  win.requestAnimationFrame(frame);
}

if(typeof document!=='undefined'&&typeof window!=='undefined')startUpgrade(document,window);
