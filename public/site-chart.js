// 크림 판형용 선 그래프. 외부 라이브러리 없이 캔버스 2D로 그린다.
// series: [{points:[{t,v}], color, width, dash, fill}], ref: {v,label}, markers: [{t,v,side}]
// band: {points:[{t,lo,hi}], color, name, axis, format} 예측 구간(선 아래에 칠한다). 첫 점은 마지막 실제 값.
const INK='#161616', MUTE='#8d8983', AXIS='#6b6761', PAPER='#f7f5f1', LINE='#d9d5ce', UP='#d6352b', DOWN='#2f62d9', ORANGE='#e4572a', AHEAD='#a83c18';

export function niceTicks(min,max,count=4,{whole=false}={}){
  if(!(max>min)){const pad=Math.abs(min)*.01||1;min-=pad;max+=pad;}
  const raw=(max-min)/count, mag=10**Math.floor(Math.log10(raw));
  // whole: 원 단위 가격 눈금. 2.5원처럼 반올림하면 틀린 눈금은 건너뛴다.
  const fits=s=>s>=raw&&(!whole||s>=1&&Math.abs(s-Math.round(s))<1e-9);
  const step=[1,2,2.5,5,10].map(m=>m*mag).find(fits)??(whole?Math.max(1,Math.ceil(raw)):10*mag);
  const ticks=[];for(let v=Math.ceil(min/step)*step;v<=max+step*1e-9;v+=step)ticks.push(+v.toFixed(10));
  return ticks;
}

const kstDate=t=>new Date(t+9*3600000).toISOString().slice(5,10).replace('-','.');

// 날짜 눈금: 마지막 거래일부터 거꾸로, gap(px) 이상 떨어진 날만 남긴다.
// ts는 오름차순 시각(ms), x는 시각 → 가로 위치.
export function dayTicks(ts,x,{min=-Infinity,max=Infinity,gap=52}={}){
  const firsts=[];let last='';
  for(const t of ts){const d=new Date(t+9*3600000).toISOString().slice(0,10);if(d!==last){last=d;firsts.push({t,x:x(t),text:kstDate(t)});}}
  const out=[];let next=Infinity;
  for(const f of firsts.reverse()){if(f.x>max||next-f.x<gap)continue;if(f.x<min)break;out.unshift(f);next=f.x;}
  return out;
}

// 화면을 못 보는 사람에게 읽어 줄 요약: 처음·마지막·최고·최저.
export function seriesStats(points){
  const p=(points||[]).filter(q=>Number.isFinite(q?.v)&&Number.isFinite(Date.parse(q.t)));
  if(!p.length)return null;
  let high=p[0],low=p[0];for(const q of p){if(q.v>high.v)high=q;if(q.v<low.v)low=q;}
  return {first:p[0],last:p.at(-1),high,low,count:p.length};
}
export function summaryText(points,format=String,label=t=>t){
  const s=seriesStats(points);
  return s?`처음 ${format(s.first.v)}(${label(s.first.t)}), 마지막 ${format(s.last.v)}(${label(s.last.t)}), 최고 ${format(s.high.v)}(${label(s.high.t)}), 최저 ${format(s.low.v)}(${label(s.low.t)})`:'';
}

export function mountLineChart(canvas,{tooltip=null,format=v=>String(v),label=t=>t,whole=false}={}){
  const ctx=canvas.getContext('2d');
  const title=canvas.getAttribute?.('aria-label')||'';
  let model=null,hover=-1,geom=null,ts=[],index=new Map(),bandPts=[],lastReal=-1;
  const textW=s=>ctx.measureText?.(s)?.width||s.length*6.6;
  const attr=(k,v)=>v===null?canvas.removeAttribute?.(k):canvas.setAttribute?.(k,v);
  // 마우스 말고 손가락·키보드로도 값을 읽는다. 읽어 주기는 aria-valuetext가 맡는다.
  tooltip?.setAttribute?.('aria-hidden','true');

  function rowsAt(i){
    const at=ts[i];
    const rows=(model?.series||[]).map(s=>({s,p:s.points.find(p=>Date.parse(p.t)===at)})).filter(r=>r.p);
    const band=bandPts.find(p=>Date.parse(p.t)===at);
    const show=model?.band?.format||((lo,hi)=>format(lo)+' ~ '+format(hi));
    return {ahead:bandPts.length>1&&at>Date.parse(bandPts[0].t),rows,
      band:band&&band.hi>band.lo?(model.band.name||'예측 범위')+' '+show(band.lo,band.hi):null};
  }
  function describe(){
    const ready=ts.length>1&&!model?.compact;
    if(!title&&!ready)return;
    const main=(model?.series||[]).find(s=>s.fill)||model?.series?.[0];
    const text=summaryText(main?.points,format,label);
    if(title)attr('aria-label',title+(text?'. '+text:model?.empty?'. '+model.empty:''));
    if(!tooltip)return;
    attr('role',ready?'slider':'img');attr('tabindex',ready?'0':null);
    attr('aria-valuemin',ready?'0':null);attr('aria-valuemax',ready?String(ts.length-1):null);
    speak();
  }
  function speak(){
    if(!tooltip||ts.length<2||model?.compact){attr('aria-valuenow',null);attr('aria-valuetext',null);return;}
    const i=hover>=0?hover:lastReal,{ahead,rows,band}=rowsAt(i);
    attr('aria-valuenow',String(i));
    attr('aria-valuetext',[label(new Date(ts[i]).toISOString())+(ahead?' 예측':''),...rows.map(({s,p})=>(s.name?s.name+' ':'')+format(p.v)),band].filter(Boolean).join(', '));
  }
  function prepare(){
    bandPts=(model?.band?.points||[]).filter(p=>Number.isFinite(p.lo)&&Number.isFinite(p.hi));
    const all=[...(model?.series||[]).flatMap(s=>s.points),...bandPts];
    ts=[...new Set(all.map(p=>Date.parse(p.t)))].filter(Number.isFinite).sort((a,b)=>a-b);
    index=new Map(ts.map((t,i)=>[t,i]));
    lastReal=bandPts.length?index.get(Date.parse(bandPts[0].t))??ts.length-1:ts.length-1;
  }

  function draw(){
    const W=canvas.clientWidth,H=canvas.clientHeight,dpr=Math.min(3,window.devicePixelRatio||1);
    if(!W||!H)return;
    const bw=Math.round(W*dpr),bh=Math.round(H*dpr);
    if(canvas.width!==bw)canvas.width=bw;if(canvas.height!==bh)canvas.height=bh;
    ctx.setTransform(bw/W,0,0,bh/H,0,0);ctx.clearRect(0,0,W,H);
    ctx.font='11px "JetBrains Mono","IBM Plex Mono",ui-monospace,SFMono-Regular,Consolas,"Apple SD Gothic Neo","Malgun Gothic",monospace';
    if(ts.length<2){ctx.fillStyle=AXIS;ctx.textAlign='center';ctx.fillText(model?.empty||'기록이 두 번 이상 쌓이면 그래프를 그려요',W/2,H/2,W-16);geom=null;if(tooltip)tooltip.hidden=true;return;}
    const values=[...model.series.flatMap(s=>s.points.map(p=>p.v)),...bandPts.flatMap(p=>[p.lo,p.hi])].filter(Number.isFinite);
    if(Number.isFinite(model.ref?.v))values.push(model.ref.v);
    for(const m of model.markers||[])if(index.has(Date.parse(m.t))&&Number.isFinite(m.v))values.push(m.v);
    const lo=Math.min(...values),hi=Math.max(...values);
    const ticks=niceTicks(lo,hi,H<160?3:4,{whole});
    // 오른쪽 칸은 가장 긴 눈금 글자에 맞춘다(백만 원대 종목이 잘리지 않게).
    const padL=8,padR=model.compact?6:Math.max(44,Math.ceil(Math.max(0,...ticks.map(v=>textW(format(v)))))+14),padT=model.compact?6:14,padB=model.compact?6:24;
    const floor=lo===hi?lo-1:lo,span=lo===hi?2:hi-lo;
    // 거래 시간만 이어 붙인다(밤·주말 공백 없이 봉 순서대로)
    const at=t=>padL+(index.get(t)/Math.max(1,ts.length-1))*(W-padL-padR),x=t=>at(Date.parse(t));
    const y=v=>padT+(1-(v-floor)/span)*(H-padT-padB);
    geom={padL,padR,W,H};
    if(!model.compact){
      ctx.strokeStyle=LINE;ctx.lineWidth=1;ctx.fillStyle=AXIS;ctx.textAlign='left';
      for(const v of ticks){const yy=Math.round(y(v))+.5;ctx.beginPath();ctx.moveTo(padL,yy);ctx.lineTo(W-padR,yy);ctx.stroke();ctx.fillText(format(v),W-padR+8,yy+4);}
      ctx.textAlign='center';
      const half=textW('00.00')/2;let max=W-half-4,real=ts;
      if(bandPts.length>1){
        // 예측 구간은 아직 없는 날이라 거래일 날짜와 다르게 적는다.
        const text=model.band.axis||kstDate(Date.parse(bandPts.at(-1).t))+' 예측',w=textW(text)/2;
        const xx=Math.min(W-w-2,(x(bandPts[0].t)+x(bandPts.at(-1).t))/2);
        ctx.fillStyle=AHEAD;ctx.fillText(text,xx,H-7);ctx.fillStyle=AXIS;
        max=xx-w-half-10;real=ts.slice(0,lastReal+1);
      }
      for(const d of dayTicks(real,at,{min:half+2,max,gap:half*2+18})){
        const xx=Math.round(d.x)+.5;ctx.beginPath();ctx.moveTo(xx,H-padB+1);ctx.lineTo(xx,H-padB+5);ctx.stroke();
        ctx.fillText(d.text,d.x,H-7);
      }
    }
    if(bandPts.length>1){
      ctx.fillStyle=model.band.color||'rgba(228,87,42,.14)';ctx.beginPath();
      bandPts.forEach((p,i)=>i?ctx.lineTo(x(p.t),y(p.hi)):ctx.moveTo(x(p.t),y(p.hi)));
      for(const p of [...bandPts].reverse())ctx.lineTo(x(p.t),y(p.lo));
      ctx.closePath();ctx.fill();
      const xx=Math.round(x(bandPts[0].t))+.5;ctx.strokeStyle=LINE;ctx.lineWidth=1;ctx.setLineDash([2,3]);
      ctx.beginPath();ctx.moveTo(xx,padT);ctx.lineTo(xx,H-padB);ctx.stroke();ctx.setLineDash([]);
    }
    for(const s of model.series){
      if(s.points.length<2)continue;
      if(s.fill){
        const g=ctx.createLinearGradient(0,padT,0,H-padB);g.addColorStop(0,s.fill);g.addColorStop(1,'rgba(239,237,233,0)');
        ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(x(s.points[0].t),H-padB);
        for(const p of s.points)ctx.lineTo(x(p.t),y(p.v));ctx.lineTo(x(s.points.at(-1).t),H-padB);ctx.closePath();ctx.fill();
      }
      ctx.strokeStyle=s.color;ctx.lineWidth=s.width||1.6;ctx.setLineDash(s.dash||[]);ctx.lineJoin='round';
      ctx.beginPath();s.points.forEach((p,i)=>i?ctx.lineTo(x(p.t),y(p.v)):ctx.moveTo(x(p.t),y(p.v)));ctx.stroke();ctx.setLineDash([]);
    }
    if(Number.isFinite(model.ref?.v)){
      const yy=Math.round(y(model.ref.v))+.5;ctx.strokeStyle=INK;ctx.setLineDash([3,4]);ctx.lineWidth=1;
      ctx.beginPath();ctx.moveTo(padL,yy);ctx.lineTo(W-padR,yy);ctx.stroke();ctx.setLineDash([]);
      if(model.ref.label&&!model.compact){
        // 가격 선과 겹쳐도 읽히게 바탕색 테두리를 먼저 두른다.
        const ty=yy-5<padT+6?yy+13:yy-5;
        ctx.textAlign='left';ctx.lineJoin='round';ctx.strokeStyle=PAPER;ctx.lineWidth=4;ctx.strokeText?.(model.ref.label,padL+4,ty);
        ctx.fillStyle=INK;ctx.fillText(model.ref.label,padL+4,ty);
      }
    }
    for(const m of model.markers||[]){
      if(!index.has(Date.parse(m.t)))continue;
      const xx=x(m.t),yy=y(m.v),up=m.side==='buy';
      ctx.fillStyle=up?UP:DOWN;ctx.beginPath();
      if(up){ctx.moveTo(xx,yy+4);ctx.lineTo(xx-5,yy+12);ctx.lineTo(xx+5,yy+12);}else{ctx.moveTo(xx,yy-4);ctx.lineTo(xx-5,yy-12);ctx.lineTo(xx+5,yy-12);}
      ctx.closePath();ctx.fill();
    }
    if(hover>=0&&!model.compact){
      const t=new Date(ts[hover]).toISOString(),xx=Math.round(x(t))+.5;
      ctx.strokeStyle='rgba(22,22,22,.35)';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(xx,padT);ctx.lineTo(xx,H-padB);ctx.stroke();
      const {ahead,rows,band}=rowsAt(hover);
      for(const {s,p} of rows){ctx.fillStyle=s.color;ctx.beginPath();ctx.arc(xx,y(p.v),3.2,0,Math.PI*2);ctx.fill();}
      if(tooltip){
        tooltip.hidden=false;tooltip.replaceChildren();
        const head=document.createElement('b');head.textContent=label(t)+(ahead?' · 예측':'');tooltip.append(head);
        for(const {s,p} of rows){const line=document.createElement('span');line.textContent=(s.name?s.name+' ':'')+format(p.v);line.style.setProperty('--c',s.color);tooltip.append(line);}
        if(band){const line=document.createElement('span');line.textContent=band;line.style.setProperty('--c',model.band.line||ORANGE);tooltip.append(line);}
        // 오른쪽에 자리가 없으면 십자선 왼쪽으로 넘긴다.
        const w=tooltip.offsetWidth||0,left=Math.max(4,xx+12+w>W-4?xx-12-w:xx+12);tooltip.style.transform=`translate(${left}px,8px)`;
      }
    }else if(tooltip)tooltip.hidden=true;
  }
  function move(next){
    const i=next<0?-1:Math.max(0,Math.min(ts.length-1,next));
    if(i===hover)return;
    hover=i;draw();speak();
  }
  function pick(e){
    if(!geom||model?.compact)return;
    const px=e.clientX-canvas.getBoundingClientRect().left;
    move(Math.max(0,Math.round((px-geom.padL)/(geom.W-geom.padL-geom.padR)*(ts.length-1))));
  }
  const hide=()=>move(-1);
  canvas.addEventListener('pointermove',pick);
  canvas.addEventListener('pointerdown',pick);
  // 손가락은 떼도 값이 남아 있어야 읽는다. 다른 곳을 누르거나 화면을 밀면 닫는다.
  canvas.addEventListener('pointerleave',e=>{if(e?.pointerType!=='touch')hide();});
  canvas.addEventListener('pointercancel',hide);
  canvas.addEventListener('blur',hide);
  canvas.addEventListener('keydown',e=>{
    if(ts.length<2||model?.compact||e.altKey||e.ctrlKey||e.metaKey)return;
    const from=hover>=0?hover:lastReal,far=e.shiftKey?13:1;
    const next={ArrowLeft:()=>Math.max(0,from-far),ArrowRight:()=>from+far,PageDown:()=>Math.max(0,from-13),PageUp:()=>from+13,Home:()=>0,End:()=>lastReal}[e.key];
    if(next){e.preventDefault();move(next());}
    else if(e.key==='Escape'&&hover>=0){e.preventDefault();hide();}
  });
  if(typeof document!=='undefined')document.addEventListener?.('pointerdown',e=>{if(hover>=0&&e.target!==canvas)hide();});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>draw()).observe(canvas);
  else if(typeof window!=='undefined')window.addEventListener?.('resize',()=>draw());
  // 배율이 다른 모니터로 옮기거나 확대하면 칸 크기가 같아도 다시 그려야 선이 또렷하다.
  (function watchScale(){
    const q=typeof window!=='undefined'&&window.matchMedia?.(`(resolution: ${window.devicePixelRatio||1}dppx)`);
    q?.addEventListener?.('change',()=>{draw();watchScale();},{once:true});
  })();
  return {set(next){model=next?{...next,series:next.series||[]}:null;hover=-1;prepare();draw();describe();},draw};
}

export const chartColors={INK,MUTE,UP,DOWN,ORANGE,GREY:'#a7a29a'};
