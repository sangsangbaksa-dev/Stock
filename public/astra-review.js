import {requestOwner,runOwnerPasskey,confirmPasskeyTransition,passkeyError} from './owner-passkey-client.js';

const panel=document.querySelector('#astra-content'),status=document.querySelector('#astra-status');
const fmt=n=>n.toLocaleString('ko-KR')+'원';
const node=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
function button(text,action){
  const b=node('button',text);
  b.type='button';b.className='site-btn';b.onclick=action;
  return b;
}
let busy=false,authenticated=false;
async function login(account){
  if(busy||!confirmPasskeyTransition(window,account))return;
  busy=true;
  try{
    await runOwnerPasskey(window,account.active||account.pending?'login':'register');
  }catch(e){status.textContent=passkeyError(e);return;}
  finally{busy=false;}
  await refresh();
}
async function locked(){
  const a=await requestOwner(window,'GET');
  if(document.hidden)return;
  status.textContent='소유자 패스키로 인증하면 최근 판단을 볼 수 있습니다.';
  if(a.active||a.pending||a.canRegister){
    panel.append(button(a.active||a.pending?'패스키 로그인':'패스키 등록',()=>login(a)));
  }else{
    const link=node('a','운영자 인증 후 여기로 돌아와 패스키 등록');
    link.href='/?view=commands';panel.append(link);
  }
}
function render({data,fresh,reviewed}){
  const stamp=new Date(data.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
  status.textContent=stamp+' KST · '+(fresh?'판단 후 5분간 검토 확인 가능':'검토 시간 만료 · 과거 기록');
  for(const r of data.rows){
    const line=node('div','');
    line.className='astra-line';
    const label={buy:'매수',sell:'매도',hold:'관망'}[r.side];
    line.append(node('strong',r.name+' · '+r.symbol),node('span',label+' · 기준가 '+fmt(r.price)));
    if(r.shares)line.append(node('span',r.shares+'주 · '+fmt(r.price*r.shares)));
    if(r.phase!=='candidate')line.append(node('span',{simulated:'모의 체결',blocked:'제한',hold:'대기'}[r.phase]));
    else if(reviewed.includes(r.id))line.append(node('span','검토 완료'));
    else if(!fresh)line.append(node('span','만료'));
    else{
      const b=button('GO!',()=>refresh(r.id));
      b.setAttribute('aria-label',r.name+' '+label+' 모의 판단 검토 확인 GO!');
      line.append(b);
    }
    panel.append(line);
  }
}
async function refresh(id){
  if(busy||document.hidden)return;
  busy=true;
  try{
    let message='';
    if(id){
      panel.replaceChildren();status.textContent='검토 확인 저장 중';
      const ack=await fetch('/api/astra-review',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'acknowledge-simulation',id})});
      message=ack.ok?'검토 확인 저장됨 · ':'저장되지 않았습니다. 최신 상태를 확인하세요. ';
    }
    const res=await fetch('/api/astra-review',{cache:'no-store'});
    panel.replaceChildren();
    if(document.hidden)return;
    authenticated=res.ok;
    if(res.status===401)return await locked();
    if(!res.ok)throw Error();
    const result=await res.json();
    if(result.state==='waiting')status.textContent='첫 장중 판단을 기다리고 있습니다.';
    else render(result);
    status.textContent=message+status.textContent;
  }catch{
    panel.replaceChildren(button('다시 조회',()=>refresh()));
    status.textContent='검토 상태를 확인할 수 없습니다.';
  }finally{busy=false;}
}
function clear(){panel.replaceChildren();status.textContent='인증 상태 확인 중';}
window.addEventListener('pagehide',clear);
window.addEventListener('pageshow',()=>refresh());
document.addEventListener('visibilitychange',()=>document.hidden?clear():refresh());
setInterval(()=>{if(authenticated)refresh();},30000);
refresh();
