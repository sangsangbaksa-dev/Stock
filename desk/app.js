const $=id=>document.getElementById(id);
const openPanel=location.hash==='#order-panel';
let nonce=openPanel?'local':location.hash.slice(1)||'local';
history.replaceState(null,'','/');
let busy=false,pending=null,expires=0,mask='';
async function api(action,id,response){
  const r=await fetch('/desk',{method:'POST',headers:{'Content-Type':'application/json','X-Desk':nonce},
    body:JSON.stringify({action,id,response})});
  if(!r.ok)throw Error(r.status===401?'session':action);
  nonce='local';
  return r.json();
}
const won=n=>n.toLocaleString('ko-KR')+'원';
const originalTitle=document.title;
let alertUntil=0,alertText='',dismissedAt=0;
function hideAlert(){
  $('candidate-alert').hidden=true;
  document.title=originalTitle;
}
function alertClock(){
  if(!alertUntil)return;
  const left=Math.ceil((alertUntil-Date.now())/1000);
  if(left<=0){
    alertUntil=0;hideAlert();
    for(const b of $('list').querySelectorAll('button'))b.disabled=true;
    $('status').textContent='승인 시간 만료 · 다음 판단 대기 중';
    return;
  }
  if(pending||dismissedAt===alertUntil)return hideAlert();
  const timer=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
  $('candidate-time').textContent='남은 시간 '+timer+' · '+new Date(alertUntil).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour12:false})+' 마감';
  $('candidate-alert').hidden=false;
  document.title='['+timer+'] '+alertText+' · Stock';
}
function showAlert(v){
  const rows=v.data?.rows.filter(r=>r.enabled)??[];
  if(!rows.length){alertUntil=0;return hideAlert();}
  alertUntil=v.deadline??Date.parse(v.data.at)+300000;
  const text=rows.slice(0,3).map(r=>r.name+' '+(r.side==='buy'?'매수':'매도')).join(' · ')+
    (rows.length>3?' 외 '+(rows.length-3)+'건':'');
  if(text!==alertText||$('candidate-alert').hidden)$('candidate-summary').textContent='승인 후보 '+rows.length+'건 · '+text;
  alertText=text;
  alertClock();
}
$('candidate-alert').querySelector('a').onclick=()=>{dismissedAt=alertUntil;hideAlert();};
const terms=r=>r.name+' ('+r.symbol+') '+({buy:'매수',sell:'매도',hold:'관망'})[r.side]+
  ' · '+(r.shares?r.shares+'주 × 지정가 '+won(r.price)+' = '+won(r.shares*r.price):'기준가 '+won(r.price));
function step(auth,send){
  if($('auth-step'))$('auth-step').textContent='05　'+auth;
  if($('send-step'))$('send-step').textContent='06　'+send;
}
function reset(revoke=true){
  if(pending&&revoke){
    api('cancel',pending.id).catch(()=>{});
    step('재인증 필요','전송 안 함');
  }
  pending=null;$('stage').hidden=true;$('go').disabled=true;$('list').hidden=false;
}
async function run(fn){
  if(busy)return;
  busy=true;
  try{await fn();}
  catch(e){
    reset();
    alertUntil=0;hideAlert();
    if(e.message==='session'||e.message==='view'||e.name==='TypeError'){
      $('list').replaceChildren();$('setup').hidden=true;
      $('status').textContent='주문 앱 연결을 확인하세요.';
      step('세션 없음','연결 필요');
    }
    $('message').textContent=e.message==='session'?'이 PC에서 실행한 Stock 실전 앱의 최초 창에서 연결해 주세요.':
      e.name==='NotAllowedError'?'패스키 인증이 취소되었거나 시간이 지났습니다. 주문은 전송하지 않았습니다.':
      e.message==='settle'?'체결 대조 대기 중 · 미체결 내역은 한국투자증권에서 확인하세요.':
      '진행 중단 · 인증, 장 운영 시간, 한도 및 연결 상태를 확인하세요. 전송을 시도했다면 재시도 전에 한국투자증권 주문 내역을 확인하세요.';
  }
  finally{busy=false;}
}
let nextCheck=0;
async function refresh(){
  let v=await api('view');
  if(v.last?.number&&!v.last.fill&&Date.now()>=nextCheck){
    nextCheck=Date.now()+30000;
    try{await api('settle');v=await api('view');}catch{/* Remain locked while the broker result is incomplete. */}
  }
  const phase={ready:'주문안 준비',preparing:'검증 중',empty:'후보 없음',expired:'기한 만료',blocked:'준비 보류'};
  if($('claude-step'))$('claude-step').textContent='04　Claude '+(phase[v.claude]??'대기');
  mask=v.mask;$('account').textContent='실계좌 '+mask;
  $('setup').hidden=v.enrolled||v.conflict;
  step(v.enrolled?'패스키 등록됨':'패스키 등록 필요',v.last&&!v.last.fill?'체결 확인 필요':
    !v.enrolled?'계좌 연결 전':v.data?.rows.some(r=>r.enabled)?'종목별 승인 대기':'유효 후보 없음');
  if(v.conflict){
    step('다른 앱 확인 필요','중복 경로 차단');
    $('message').textContent='별도 Stock 앱의 등록·주문·정지 상태를 먼저 확인하세요. 이 창에서는 추가 등록과 신규 주문을 차단했습니다.';
  }
  $('history').hidden=!v.last;
  if(v.last){
    const {name,number,fill}=v.last;
    $('receipt').textContent=name+' · '+(number?'접수 '+number:'결과 불명 · 증권사 확인 필요')+
      (fill?' · 체결 '+fill.filled+'주 / '+won(fill.amount):' · 추가 주문 잠금');
    $('sync').hidden=!number||!!fill;
  }
  $('list').replaceChildren();
  showAlert(v);
  $('status').textContent=v.data?new Date(v.data.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST · 가격은 판단 시점 기준':'첫 장중 판단 대기 중 · 유효한 매수·매도 후보가 나오면 종목별 인증 버튼이 나타납니다.';
  for(const row of v.data?.rows??[]){
    const el=document.createElement('article');el.className='line';
    const title=document.createElement('strong');title.textContent=terms(row);el.append(title);
    if(row.enabled){
      const button=document.createElement('button');button.textContent='이 건 패스키 인증';
      button.onclick=()=>run(()=>approve({...row,at:v.data.at}));el.append(button);
    }else{
      const text=document.createElement('small');
      text.textContent={hold:'관망',blocked:'제한',simulated:'모의 체결',candidate:'현재 승인 불가'}[row.phase];el.append(text);
    }
    $('list').append(el);
  }
}
async function approve(row){
  reset();
  const id=row?.id??'enroll',opts=await api('options',id);
  const c=row?await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(opts)}):
    await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(opts)});
  const start=Date.now();
  const verification=await api('verify',id,c.toJSON());
  if(!row){$('message').textContent='패스키 등록 및 실계좌 조회 완료 · 주문 없음';return refresh();}
  if(document.hidden)return api('cancel',id);
  step('본인 인증 완료','최종 확인 대기');
  pending={...row,ticket:verification.ticket};expires=Math.min(start+30000,Date.parse(row.at)+300000,alertUntil||Infinity);
  hideAlert();
  $('message').textContent='';$('terms').textContent=mask+' · '+terms(row)+' (수수료·세금 별도)';
  $('stage').hidden=false;$('list').hidden=true;$('go').disabled=false;
  $('stage').scrollIntoView();countdown();
}
function countdown(){
  if(!pending)return;
  const seconds=Math.ceil((expires-Date.now())/1000);
  if(seconds<=0){reset();$('message').textContent='승인 만료 · 다시 인증하세요.';}
  else $('timer').textContent=seconds+'초 이내에 GO!를 누르면 위 1건이 실계좌로 전송됩니다.';
}
$('register').onclick=()=>run(()=>approve());
$('refresh').onclick=()=>run(async()=>{reset();await refresh();});
$('sync').onclick=()=>run(async()=>{await api('settle');$('message').textContent='체결 대조 완료';await refresh();});
$('cancel').onclick=reset;
$('go').onclick=()=>run(async()=>{
  if(!pending||Date.now()>=expires)return reset();
  const {id,ticket}=pending;alertUntil=0;hideAlert();reset(false);step('승인 사용됨','주문 확인 중');$('message').textContent='실전 주문 확인 및 전송 중';
  const result=await api('go',id,ticket);
  $('message').textContent='실전 주문 접수 '+result.orderNo+' · 체결 여부를 확인하세요.';
  await refresh();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();else run(refresh);});
setInterval(countdown,500);
setInterval(alertClock,1000);
async function refreshMarket(){
  if(document.hidden||!$('quotes'))return;
  try{
    const r=await fetch('/',{cache:'no-store'});
    if(!r.ok)throw Error();
    const doc=new DOMParser().parseFromString(await r.text(),'text/html');
    for(const id of ['ticker','breadth','quotes','astra-step','trend']){
      const el=doc.getElementById(id);
      if(el&&$(id))$(id).replaceWith(el);
    }
  }catch{if($('ticker'))$('ticker').textContent='시세 갱신 실패 · 마지막 수집 자료입니다.';}
}
setInterval(refreshMarket,15000);
setInterval(()=>{if(!pending&&!document.hidden)run(refresh);},3000);
run(async()=>{await refresh();if(openPanel)$('order-panel')?.scrollIntoView();});
