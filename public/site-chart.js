// 크림 판형용 선 그래프. 외부 라이브러리 없이 캔버스 2D로 그린다.
// series: [{points:[{t,v}], color, width, dash, fill}], ref: {v,label}, markers: [{t,v,side}]
// band: {points:[{t,lo,hi}], color, name} 예측 구간(선 아래에 칠한다)
const INK='#161616', MUTE='#8d8983', LINE='#d9d5ce', UP='#d6352b', DOWN='#2f62d9', ORANGE='#e4572a';

export function niceTicks(min,max,count=4){
  if(!(max>min)){const pad=Math.abs(min)*.01||1;min-=pad;max+=pad;}
  const raw=(max-min)/count, mag=10**Math.floor(Math.log10(raw)), step=[1,2,2.5,5,10].map(m=>m*mag).find(s=>s>=raw);
  const ticks=[];for(let v=Math.ceil(min/step)*step;v<=max+step*1e-9;v+=step)ticks.push(+v.toFixed(10));
  return ticks;
}

export function mountLineChart(canvas,{tooltip=null,format=v=>String(v),label=t=>t}={}){
  const ctx=canvas.getContext('2d');
  let model=null,hover=-1,geom=null;
  function draw(){
    const W=canvas.clientWidth,H=canvas.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);
    if(!W||!H)return;
    canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
    const bandPts=(model?.band?.points||[]).filter(p=>Number.isFinite(p.lo)&&Number.isFinite(p.hi));
    const all=[...(model?.series||[]).flatMap(s=>s.points),...bandPts.flatMap(p=>[{t:p.t,v:p.lo},{t:p.t,v:p.hi}])];
    ctx.font='10px "JetBrains Mono","IBM Plex Mono",ui-monospace,monospace';
    if(all.length<2){ctx.fillStyle=MUTE;ctx.textAlign='center';ctx.fillText(model?.empty||'기록이 두 번 이상 쌓이면 그래프를 그려요',W/2,H/2);geom=null;return;}
    const ts=[...new Set(all.map(p=>Date.parse(p.t)))].sort((a,b)=>a-b);
    const index=new Map(ts.map((t,i)=>[t,i]));
    let lo=Math.min(...all.map(p=>p.v)),hi=Math.max(...all.map(p=>p.v));
    if(Number.isFinite(model.ref?.v)){lo=Math.min(lo,model.ref.v);hi=Math.max(hi,model.ref.v);}
    const ticks=niceTicks(lo,hi,H<160?3:4);lo=Math.min(lo,ticks[0]);hi=Math.max(hi,ticks.at(-1));
    const padL=8,padR=model.compact?6:64,padT=10,padB=model.compact?6:22;
    // 거래 시간만 이어 붙인다(밤·주말 공백 없이 봉 순서대로)
    const x=t=>padL+(index.get(Date.parse(t))/(Math.max(1,ts.length-1)))*(W-padL-padR);
    const y=v=>padT+(1-(v-lo)/(hi-lo||1))*(H-padT-padB);
    geom={ts,x,y,padL,padR,W,H};
    if(!model.compact){
      ctx.strokeStyle=LINE;ctx.lineWidth=1;ctx.fillStyle=MUTE;ctx.textAlign='left';
      for(const v of ticks){const yy=Math.round(y(v))+.5;ctx.beginPath();ctx.moveTo(padL,yy);ctx.lineTo(W-padR,yy);ctx.stroke();ctx.fillText(format(v),W-padR+8,yy+3);}
      // 날짜 눈금: 하루의 첫 봉
      ctx.textAlign='center';let lastDay='',lastX=-99;
      for(const t of ts){const d=new Date(t+9*3600000).toISOString().slice(5,10);if(d===lastDay)continue;lastDay=d;const xx=x(new Date(t).toISOString());
        if(xx-lastX<46||xx<padL+16||xx>W-padR-16)continue;lastX=xx;ctx.fillText(d.replace('-','.'),xx,H-6);}
    }
    if(Number.isFinite(model.ref?.v)){
      const yy=Math.round(y(model.ref.v))+.5;ctx.strokeStyle=INK;ctx.setLineDash([3,4]);ctx.lineWidth=1;
      ctx.beginPath();ctx.moveTo(padL,yy);ctx.lineTo(W-padR,yy);ctx.stroke();ctx.setLineDash([]);
      if(model.ref.label&&!model.compact){ctx.fillStyle=INK;ctx.textAlign='right';ctx.fillText(model.ref.label,W-padR-6,yy-5);}
    }
    if(bandPts.length>1){
      ctx.fillStyle=model.band.color||'rgba(228,87,42,.14)';ctx.beginPath();
      bandPts.forEach((p,i)=>i?ctx.lineTo(x(p.t),y(p.hi)):ctx.moveTo(x(p.t),y(p.hi)));
      for(const p of [...bandPts].reverse())ctx.lineTo(x(p.t),y(p.lo));
      ctx.closePath();ctx.fill();
      const xx=Math.round(x(bandPts[0].t))+.5;ctx.strokeStyle=LINE;ctx.setLineDash([2,3]);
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
    for(const m of model.markers||[]){
      if(!index.has(Date.parse(m.t)))continue;
      const xx=x(m.t),yy=y(m.v),up=m.side==='buy';
      ctx.fillStyle=up?UP:DOWN;ctx.beginPath();
      if(up){ctx.moveTo(xx,yy+4);ctx.lineTo(xx-5,yy+12);ctx.lineTo(xx+5,yy+12);}else{ctx.moveTo(xx,yy-4);ctx.lineTo(xx-5,yy-12);ctx.lineTo(xx+5,yy-12);}
      ctx.closePath();ctx.fill();
    }
    if(hover>=0&&!model.compact){
      const t=new Date(ts[hover]).toISOString(),xx=Math.round(x(t))+.5;
      ctx.strokeStyle='rgba(22,22,22,.35)';ctx.beginPath();ctx.moveTo(xx,padT);ctx.lineTo(xx,H-padB);ctx.stroke();
      const rows=model.series.map(s=>({s,p:s.points.find(p=>Date.parse(p.t)===ts[hover])})).filter(r=>r.p);
      for(const {s,p} of rows){ctx.fillStyle=s.color;ctx.beginPath();ctx.arc(xx,y(p.v),3.2,0,Math.PI*2);ctx.fill();}
      if(tooltip){
        tooltip.hidden=false;tooltip.replaceChildren();
        const head=document.createElement('b');head.textContent=label(t);tooltip.append(head);
        for(const {s,p} of rows){const line=document.createElement('span');line.textContent=(s.name?s.name+' ':'')+format(p.v);line.style.setProperty('--c',s.color);tooltip.append(line);}
        const b=bandPts.find(p=>Date.parse(p.t)===ts[hover]);
        if(b&&b.hi>b.lo){const line=document.createElement('span');line.textContent=(model.band.name||'예측 범위')+' '+format(b.lo)+' ~ '+format(b.hi);line.style.setProperty('--c',model.band.line||ORANGE);tooltip.append(line);}
        const left=Math.min(W-tooltip.offsetWidth-4,Math.max(4,xx+12));tooltip.style.transform=`translate(${left}px,8px)`;
      }
    }else if(tooltip)tooltip.hidden=true;
  }
  function pick(e){
    if(!geom||model?.compact)return;
    const r=canvas.getBoundingClientRect(),px=e.clientX-r.left;
    const f=(px-geom.padL)/(geom.W-geom.padL-geom.padR);
    const next=Math.max(0,Math.min(geom.ts.length-1,Math.round(f*(geom.ts.length-1))));
    if(next!==hover){hover=next;draw();}
  }
  canvas.addEventListener('pointermove',pick);
  canvas.addEventListener('pointerdown',pick);
  canvas.addEventListener('pointerleave',()=>{hover=-1;draw();});
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>draw()).observe(canvas);
  return {set(next){model=next;hover=-1;draw();},draw};
}

export const chartColors={INK,MUTE,UP,DOWN,ORANGE,GREY:'#a7a29a'};
