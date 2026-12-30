// 지수 조회는 계좌·주문 및 승인 흐름과 독립적으로 동작한다.
import {$,isCalendarDay,plain,setText} from './dom.js';

const controls=[...document.querySelectorAll('.market-indices button')];
const dialog=$('index-chart'),periods=[...dialog.querySelectorAll('[data-months]')];
let selected=null,months=1,failed=false,attempt=0;
const cache=new Map();
let derivatives=null;
function drawRisk(){
  const node=$('index-risk');
  if(!node)return;
  node.hidden=selected?.dataset.index!=='kospi';
  if(node.hidden)return;
  const {future,call,put,at}=derivatives||{};
  const elapsed=Date.now()-at;
  if(failed||!future||!Number.isFinite(elapsed)||elapsed<0||elapsed>=20*60000){
    setText(node,'코스피200 선물·옵션 · 최근 분석 시세 없음');
    return;
  }
  const stamp=new Date(at+32400000).toISOString().slice(5,16).replace('T',' ');
  const details=[
    '코스피200 선물 '+plain(future.price,2)+' ('+change(future.change)+') · 만기 '+future.date,
    '현물 '+plain(future.spot,2)+' · 선물−현물 '+(future.basis>0?'+':'')+plain(future.basis,2)+'p',
    call&&put?'옵션 '+call.date+' 만기 · 행사가 '+plain(call.strike,2)+' · 콜 '+plain(call.price,2)+' / 풋 '+plain(put.price,2)+'p':'동일 만기·행사가 옵션 확인 불가',
    call&&put?'내재변동성 · 콜 '+plain(call.iv,2)+'% / 풋 '+plain(put.iv,2)+'%':'',
    '한국투자증권 · '+stamp+' 조회 (한국 시각) · 지연 가능 · 현물 판단 참고용'
  ];
  setText(node,details.filter(Boolean).join('\n'));
}
const change=n=>!Number.isFinite(n)?'—':(n>0?'▲ +':n<0?'▼ −':'보합 ')+Math.abs(n).toFixed(2)+'%';
const date=day=>day.slice(5).replace('-','/');
const status=r=>failed?'조회 오류':!r?'조회 중':!r.points.length?'자료 없음':r.stale?'갱신 지연':'';
function range(rows){
  const last=new Date(rows.at(-1).day);
  const start=new Date(Date.UTC(last.getUTCFullYear(),last.getUTCMonth()-months+1,0));
  start.setUTCDate(Math.min(last.getUTCDate(),start.getUTCDate()));
  const from=start.toISOString().slice(0,10);
  return rows.filter(p=>p.day>=from);
}
function chart(rows){
  const svg=(tag,attrs,text)=>{
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
    if(text!=null)node.textContent=text;
    return node;
  };
  const w=Math.max(260,$('index-plot').clientWidth),right=w-8,high=Math.max(...rows.map(p=>p.value)),low=Math.min(...rows.map(p=>p.value));
  const color=rows.at(-1).value>rows[0].value?'var(--s-up)':rows.at(-1).value<rows[0].value?'var(--s-down)':'var(--s-ink)';
  const root=svg('svg',{viewBox:'0 0 '+w+' 210',role:'img','aria-label':'종가 추이 · 최저 '+plain(low,2)+' · 최고 '+plain(high,2)});
  const x=i=>74+i*(right-74)/(rows.length-1),y=v=>high===low?90:16+148*(high-v)/(high-low);
  for(const v of new Set([high,(high+low)/2,low])){
    root.append(svg('line',{x1:74,x2:right,y1:y(v),y2:y(v),stroke:'var(--s-line)'}),
      svg('text',{x:67,y:y(v)+4,'text-anchor':'end',fill:'var(--s-ink-2)'},plain(v,2)));
  }
  root.append(svg('polyline',{points:rows.map((p,i)=>x(i)+','+y(p.value)).join(' '),fill:'none',stroke:color,'stroke-width':2,'stroke-linejoin':'round'}),
    svg('circle',{cx:right,cy:y(rows.at(-1).value),r:4,fill:color}));
  for(const i of new Set([0,Math.floor((rows.length-1)/2),rows.length-1])){
    root.append(svg('text',{x:x(i),y:194,'text-anchor':i===0?'start':i===rows.length-1?'end':'middle',fill:'var(--s-ink-2)'},date(rows[i].day)));
  }
  return root;
}
function draw(){
  for(const button of controls){
    const row=cache.get(button.dataset.index),last=row?.points.at(-1),notice=status(row);
    const value=button.querySelector('strong'),n=row?.changePct;
    value.dataset.direction=n>0?'up':n<0?'down':'flat';
    setText(value,change(n));
    setText(button.querySelector('small'),[last&&date(last.day),notice].filter(Boolean).join(' · '));
    button.setAttribute('aria-label',[button.querySelector('b').textContent,last?.day,n>0?'상승':n<0?'하락':'',
      change(n),notice,'일별 차트 보기'].filter(Boolean).join(' '));
    button.toggleAttribute('data-old',!!notice);
    button.setAttribute('aria-expanded',String(dialog.open&&button===selected));
    button.title=[last&&last.day+' 종가 '+plain(last.value,2),notice,'일별 차트 보기'].filter(Boolean).join(' · ');
  }
  if(!selected||!dialog.open)return;
  drawRisk();
  const row=cache.get(selected.dataset.index),last=row?.points.at(-1);
  const rows=last?range(row.points):[];
  setText($('index-title'),selected.querySelector('b').textContent+' · 일별 종가');
  for(const b of periods)b.setAttribute('aria-pressed',String(Number(b.dataset.months)===months));
  setText($('index-summary'),last?last.day+' · '+plain(last.value,2)+' · 전일 대비 '+change(row.changePct):'종가 자료를 확인할 수 없습니다.');
  $('index-plot').replaceChildren(rows.length>1?chart(rows):'추이를 표시할 자료가 부족합니다.');
  const source=document.body.dataset.mode==='demo'?'데모 가상 자료':'네이버 증권';
  setText($('index-source'),[status(row),last&&'최근 '+months+'개월 · '+rows.length+'거래일',last&&status(row)&&'마지막 수신값',source,'현지 거래일 기준'].filter(Boolean).join(' · '));
}
for(const button of controls)button.addEventListener('click',()=>{
  if(dialog.open&&selected===button){dialog.close();return;}
  selected=button;months=1;
  if(!dialog.open)dialog.show();
  draw();$('index-close').focus({preventScroll:true});
});
for(const b of periods)b.addEventListener('click',()=>{months=Number(b.dataset.months);draw();});
$('index-close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('close',()=>{
  if(dialog.open)return;
  if(document.activeElement===document.body||dialog.contains(document.activeElement))selected?.focus({preventScroll:true});
  selected=null;draw();
});
document.addEventListener('keydown',e=>{if(dialog.open&&e.key==='Escape'&&!document.querySelector('dialog:modal'))dialog.close();});
document.addEventListener('pointerdown',e=>{
  if(dialog.open&&!dialog.contains(e.target)&&!controls.some(b=>b.contains(e.target)))dialog.close();
});
window.addEventListener('resize',()=>{if(dialog.open)draw();});
async function refresh(){
  let wait=300000;
  try{
    const response=await fetch('/api/indices',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
    if(response.status===401&&attempt++<3){wait=1500;return;}
    if(!response.ok)throw Error();
    const data=await response.json(),list=data.indices??data.result?.indices;
    if(!Array.isArray(list))throw Error();
    derivatives=data.derivatives??null;
    for(const button of controls){
      const key=button.dataset.index,row=list.find(r=>r?.id===key);
      if(!Array.isArray(row?.points)||!row.points.length||row.points.length>65||
         !row.points.every((p,i)=>isCalendarDay(p?.day)&&Number.isFinite(p.value)&&p.value>0&&(!i||p.day>row.points[i-1].day))){
        cache.set(key,{...(cache.get(key)||{points:[]}),stale:true});
      }else cache.set(key,row);
    }
    failed=false;attempt=0;
  }catch{failed=true;wait=60000;}
  finally{setTimeout(refresh,wait);draw();}
}
void refresh();
