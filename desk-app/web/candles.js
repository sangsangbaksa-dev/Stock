// 일봉 캔들/선 + 거래량 캔버스. 선 그래프(site-chart.js)와 같은 글꼴·눈금·색을 쓴다.
import {niceTicks,chartColors} from './site-chart.js';

const LINE='#d0dad4',AXIS='#52625b',PAPER='#f6f9f7';
const price=v=>Math.round(v).toLocaleString('ko-KR');
const volume=v=>!Number.isFinite(v)?'—':v>=1e8?(v/1e8).toFixed(1)+'억':v>=1e4?Math.round(v/1e4).toLocaleString('ko-KR')+'만':Math.round(v).toLocaleString('ko-KR');
const md=d=>d.slice(5).replace('-','.');

export function mountCandleChart(canvas,tooltip){
  const ctx=canvas.getContext('2d');
  let model={bars:[],kind:'candle',marks:[]},hover=-1,geom=null;

  function draw(){
    const W=canvas.clientWidth,H=canvas.clientHeight,dpr=Math.min(3,window.devicePixelRatio||1);
    if(!W||!H)return;
    canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
    ctx.font='11px "JetBrains Mono","IBM Plex Mono",ui-monospace,SFMono-Regular,Consolas,"Malgun Gothic",monospace';
    const bars=model.bars;
    if(!bars.length){ctx.fillStyle=AXIS;ctx.textAlign='center';ctx.fillText(model.empty||'일봉 자료가 없어요',W/2,H/2,W-16);geom=null;tooltip.hidden=true;return;}
    const values=bars.flatMap(b=>[b.high,b.low]).concat(model.marks.map(m=>m.v)).filter(Number.isFinite);
    let lo=Math.min(...values),hi=Math.max(...values);
    if(hi===lo){hi+=1;lo-=1;}
    const pad=(hi-lo)*.04;lo-=pad;hi+=pad;
    const ticks=niceTicks(lo,hi,H<280?3:5,{whole:true});
    const tags=model.marks.map(m=>price(m.v)).concat(ticks.map(price));
    const padL=8,padR=Math.ceil(Math.max(40,...tags.map(t=>ctx.measureText(t).width)))+16,padT=10,padB=22;
    const volH=Math.max(36,Math.round((H-padT-padB)*.2)),gap=12,priceH=H-padT-padB-volH-gap;
    const slot=(W-padL-padR)/Math.max(bars.length,5),x=i=>padL+slot*(i+.5);
    const y=v=>padT+(1-(v-lo)/(hi-lo))*priceH;
    geom={padL,slot,n:bars.length};
    ctx.lineWidth=1;ctx.textAlign='left';
    for(const v of ticks){const yy=Math.round(y(v))+.5;ctx.strokeStyle=LINE;ctx.beginPath();ctx.moveTo(padL,yy);ctx.lineTo(W-padR,yy);ctx.stroke();ctx.fillStyle=AXIS;ctx.fillText(price(v),W-padR+8,yy+4);}
    const maxVol=Math.max(1,...bars.map(b=>b.volume||0)),volTop=padT+priceH+gap,body=Math.max(1,Math.min(16,slot*.64));
    const color=(b,i)=>{const d=b.close-b.open||(i?b.close-bars[i-1].close:0);return d>0?chartColors.UP:d<0?chartColors.DOWN:chartColors.INK;};
    bars.forEach((b,i)=>{
      if(!Number.isFinite(b.volume))return;
      const h=b.volume/maxVol*volH;ctx.globalAlpha=.42;ctx.fillStyle=color(b,i);
      ctx.fillRect(x(i)-body/2,volTop+volH-h,body,h);ctx.globalAlpha=1;
    });
    ctx.fillStyle=AXIS;ctx.textAlign='left';ctx.fillText('거래량 '+volume(maxVol),padL,volTop+9);
    if(model.kind==='line'){
      const g=ctx.createLinearGradient(0,padT,0,padT+priceH);g.addColorStop(0,'rgba(228,87,42,.16)');g.addColorStop(1,'rgba(239,237,233,0)');
      ctx.beginPath();ctx.moveTo(x(0),padT+priceH);bars.forEach((b,i)=>ctx.lineTo(x(i),y(b.close)));ctx.lineTo(x(bars.length-1),padT+priceH);ctx.closePath();ctx.fillStyle=g;ctx.fill();
      ctx.strokeStyle=chartColors.ORANGE;ctx.lineWidth=2;ctx.lineJoin='round';ctx.beginPath();bars.forEach((b,i)=>i?ctx.lineTo(x(i),y(b.close)):ctx.moveTo(x(i),y(b.close)));ctx.stroke();ctx.lineWidth=1;
    }else bars.forEach((b,i)=>{
      const c=color(b,i),xx=Math.round(x(i))+.5;
      ctx.strokeStyle=c;ctx.beginPath();ctx.moveTo(xx,y(b.high));ctx.lineTo(xx,y(b.low));ctx.stroke();
      const top=y(Math.max(b.open,b.close)),h=Math.max(1,y(Math.min(b.open,b.close))-top);
      // 아직 끝나지 않은 오늘 봉은 속을 비워 구분한다.
      if(b.live){ctx.fillStyle=PAPER;ctx.fillRect(xx-body/2,top,body,h);ctx.strokeRect(xx-body/2,top,body,h);}
      else{ctx.fillStyle=c;ctx.fillRect(xx-body/2,top,body,h);}
    });
    ctx.textAlign='center';ctx.fillStyle=AXIS;
    let edge=Infinity;
    for(let i=bars.length-1;i>=0;i--){
      const xx=x(i),w=ctx.measureText(bars[i].time||md(bars[i].date)).width;
      if(edge-xx<w+14||xx-w/2<0)continue;
      edge=xx;ctx.fillText(bars[i].time||md(bars[i].date),Math.min(xx,W-padR-w/2),H-6);
    }
    for(const m of model.marks){
      const yy=Math.round(y(m.v))+.5;ctx.strokeStyle=m.color;ctx.setLineDash(m.dash);ctx.beginPath();ctx.moveTo(padL,yy);ctx.lineTo(W-padR,yy);ctx.stroke();ctx.setLineDash([]);
      ctx.fillStyle=m.color;ctx.fillRect(W-padR+2,yy-8,padR-4,16);ctx.fillStyle='#fff';ctx.textAlign='left';ctx.fillText(price(m.v),W-padR+8,yy+4);
      ctx.fillStyle=m.color;ctx.lineJoin='round';ctx.strokeStyle=PAPER;ctx.lineWidth=4;const ty=m.below?yy+13:yy-5;
      ctx.strokeText(m.label,padL+4,ty);ctx.fillText(m.label,padL+4,ty);ctx.lineWidth=1;
    }
    if(hover>=0&&hover<bars.length){
      const b=bars[hover],xx=Math.round(x(hover))+.5;
      ctx.strokeStyle='rgba(22,22,22,.35)';ctx.beginPath();ctx.moveTo(xx,padT);ctx.lineTo(xx,padT+priceH+gap+volH);ctx.stroke();
      tooltip.hidden=false;tooltip.replaceChildren();
      const head=document.createElement('b');head.textContent=b.date+(b.time?' '+b.time+'–'+b.end:'')+(b.live?' · 진행 중':'');tooltip.append(head);
      for(const [k,v] of [['시',price(b.open)],['고',price(b.high)],['저',price(b.low)],['종',price(b.close)],['거래량',volume(b.volume)]]){
        const line=document.createElement('span');line.textContent=k+' '+v;line.style.setProperty('--c',color(b,hover));tooltip.append(line);
      }
      const w=tooltip.offsetWidth,left=Math.max(4,xx+12+w>W-4?xx-12-w:xx+12);tooltip.style.transform=`translate(${left}px,8px)`;
    }else tooltip.hidden=true;
  }
  const move=i=>{const next=i<0?-1:Math.min(model.bars.length-1,i);if(next!==hover){hover=next;draw();}};
  const pick=e=>{if(geom)move(Math.max(0,Math.floor((e.clientX-canvas.getBoundingClientRect().left-geom.padL)/geom.slot)));};
  canvas.addEventListener('pointermove',pick);
  canvas.addEventListener('pointerdown',pick);
  canvas.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch')move(-1);});
  canvas.addEventListener('blur',()=>move(-1));
  canvas.addEventListener('keydown',e=>{
    const from=hover>=0?hover:model.bars.length-1;
    const next={ArrowLeft:from-1,ArrowRight:from+1,Home:0,End:model.bars.length-1}[e.key];
    if(next!==undefined){e.preventDefault();move(Math.max(0,next));}
    else if(e.key==='Escape')move(-1);
  });
  new ResizeObserver(draw).observe(canvas);
  return {set(next){const same=next.key===model.key;model=next;if(!same||hover>=next.bars.length)hover=-1;draw();}};
}
