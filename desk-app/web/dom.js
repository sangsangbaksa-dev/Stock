// DOM 만들기와 표시 형식. 서버 문자열은 항상 textContent 로만 들어간다.
export const $=id=>document.getElementById(id);

export function el(tag,cls,text){
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(text!==null&&text!==undefined)n.textContent=String(text);
  return n;
}
export function add(parent,...children){
  for(const c of children)if(c!==null&&c!==undefined&&c!==false)parent.append(c);
  return parent;
}
export function setText(node,text){
  const t=String(text??'');
  if(node&&node.textContent!==t)node.textContent=t;
}
// 엔진의 차단 사유 원문은 판정용이다. 데모의 사용자 안내만 가상 주문으로 구분한다.
export function modeText(mode,text){
  return mode==='demo'&&typeof text==='string'?text
    .replaceAll('실전 주문 패스키','데모 주문 패스키')
    .replaceAll('실전 주문서 준비','데모 주문서 준비'):text;
}
export function staleLabel(snap,link){
  if(!snap)return '';
  if(link==='session')return '세션 만료 · 마지막 수신값';
  if(link!=='online')return '연결 끊김 · 마지막 수신값';
  return snap.connection?.quotes==='stale'?'시세 지연 · 마지막 수신값':'';
}
// 초점이 있는 영역이 사라질 때만 가까운 제목으로 이동한다. 재연결 후 실행 버튼으로 돌리지 않는다.
export function moveFocusFrom(node,heading){
  const active=document.activeElement;
  if(!document.hidden&&active&&(node===active||node?.contains(active)))heading?.focus();
}
export function button(text,cls,onClick){
  const b=el('button',cls,text);b.type='button';
  if(onClick)b.addEventListener('click',onClick);
  return b;
}

// 같은 내용이면 다시 만들지 않는다. 버튼 포커스와 스크롤 위치가 화면 갱신 때마다 사라지지 않게 한다.
const signatures=new WeakMap();
export function paint(node,data,build){
  const sig=JSON.stringify(data??null);
  if(signatures.get(node)===sig)return false;
  // 도중에 실패하면 다음 스냅샷의 내용이 같아도 처음부터 다시 그린다.
  signatures.delete(node);
  const focused=node.contains(document.activeElement)?document.activeElement.dataset?.focusKey:null;
  build(node);
  if(focused)node.querySelector('[data-focus-key="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
  signatures.set(node,sig);
  return true;
}

const num=v=>typeof v==='number'&&Number.isFinite(v);
export const finite=num;
const minus=s=>s.replace(/^-/,'−');
const wonFmt=new Intl.NumberFormat('ko-KR',{maximumFractionDigits:0});
export const won=n=>num(n)?minus(wonFmt.format(Math.round(n)))+'원':'—';
// 개별 제안과 회차 합계에서 같은 매수 검토값만 쓴다. 누락·상충한 예시를 추정해 채우지 않는다.
export function downsideRows(proposal){
  const {side,shares,limitPrice,review}=proposal||{},rows=review?.downside;
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  if(side!=='buy'||!positive(shares)||!positive(limitPrice)||!positive(limitPrice*shares*10000)||
     !Array.isArray(rows)||rows.length!==3)return null;
  for(const [i,drop] of [100,300,500].entries()){
    const r=rows[i],prior=rows[i-1];
    if(r?.dropBps!==drop||!positive(r.price)||!positive(r.lossKrw)||
       r.price*10000>limitPrice*(10000-drop)||r.lossKrw<(limitPrice-r.price)*shares||
       (prior&&(r.price>prior.price||r.lossKrw<prior.lossKrw)))return null;
  }
  return rows;
}
export const signedWon=n=>!num(n)?'—':(Math.round(n)>0?'+':Math.round(n)<0?'−':'')+wonFmt.format(Math.abs(Math.round(n)))+'원';
export const plain=(n,d=0)=>num(n)?minus(n.toLocaleString('ko-KR',{maximumFractionDigits:d,minimumFractionDigits:d})):'—';
// 비율은 0.0123 = +1.23%
export const pct=(n,d=2)=>{
  if(!num(n))return '—';
  const text=Math.abs(n*100).toFixed(d);
  return (Number(text)===0?'':n>0?'+':'−')+text+'%';
};
export const share=n=>num(n)?(n*100).toFixed(1)+'%':'—';
export const tone=n=>!num(n)||Math.round(n*1e6)===0?'flat':n>0?'up':'down';
const short=(n,min,max)=>n.toLocaleString('ko-KR',{minimumFractionDigits:min,maximumFractionDigits:max});
export const manwon=n=>!num(n)?'—':Math.abs(n)>=1e8?short(n/1e8,2,3)+'억':short(n/1e4,0,Math.abs(n)<1e7?2:0)+'만';

const kstParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function parts(t){return Object.fromEntries(kstParts.formatToParts(t).map(p=>[p.type,p.value]));}
export const ms=v=>typeof v==='number'?v:Date.parse(v);
// 서버와 같은 달력 날짜를 확인한다. JS가 없는 날짜를 다음 달로 이월해도 새 회차로 취급하지 않는다.
export const isCalendarDay=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&num(ms(v))&&new Date(v).toISOString().slice(0,10)===v;
export const isSnapshotTime=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&
  isCalendarDay(v.slice(0,10))&&num(ms(v));
export const kstDay=v=>{const t=ms(v);if(!num(t))return '';const p=parts(t);return `${p.year}-${p.month}-${p.day}`;};
export const hm=v=>{const t=ms(v);if(!num(t))return '—';const p=parts(t);return `${p.hour}:${p.minute}`;};
export const hms=v=>{const t=ms(v);if(!num(t))return '—';const p=parts(t);return `${p.hour}:${p.minute}:${p.second}`;};
// '12. 28.(월) 09:31'
export function when(v,today){
  const t=ms(v);if(!num(t))return '—';
  const p=parts(t),day=`${p.year}-${p.month}-${p.day}`;
  if(today&&day===today)return `${p.hour}:${p.minute}`;
  return dayLabel(day)+' '+p.hour+':'+p.minute;
}
export function dayLabel(day,weekday=true){
  if(!/^\d{4}-\d{2}-\d{2}/.test(day||''))return day||'—';
  const d=new Date(day.slice(0,10)+'T00:00:00Z');
  return `${d.getUTCMonth()+1}. ${d.getUTCDate()}.`+(weekday?`(${'일월화수목금토'[d.getUTCDay()]})`:'');
}

export const sideText={buy:'매수',sell:'매도',hold:'관망'};
export const sideTone={buy:'up',sell:'down',hold:'flat'};

// 종목의 등락률은 전일 대비 금액과 현재가에서 다시 계산한다(서버가 %·비율 어느 쪽으로 주든 같게).
export function changeRatio(q){
  if(num(q?.price)&&num(q?.change)&&q.price-q.change>0)return q.change/(q.price-q.change);
  return num(q?.changeRate)?q.changeRate/100:null;
}

// 한 종목의 시세만 바뀌어도 목록과 키보드 초점은 유지한다. 등락률만 따로 오는 경우도 반영한다.
export function quoteLabel(price,move,prefix=''){
  let lastPrice=NaN,lastRatio=NaN;
  return quote=>{
    const ratio=changeRatio(quote);
    if(quote.price!==lastPrice){setText(price,prefix+won(quote.price));lastPrice=quote.price;}
    if(ratio!==lastRatio){setText(move,pct(ratio));move.dataset.tone=tone(ratio);lastRatio=ratio;}
  };
}

export function badge(text,kind){const b=el('span','badge',text);b.dataset.kind=kind;return b;}

export function emptyState(title,detail,action){
  const box=el('div','empty');
  add(box,el('b',null,title),detail?el('p',null,detail):null,action||null);
  return box;
}
