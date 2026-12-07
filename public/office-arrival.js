import {officeIsLoopback} from './office-state.js';

const path='/office-presence', payload='{"event":"lobby-enter"}', responseLimit=4096;
// The official Desktop URL only prefills a draft; it never sends a prompt.
const desktopPrompt='office_latest_arrival 연결 도구로 가장 최근 마켓 데스크 로비 입장 기록을 읽어줘. 확인된 시각만 알려주고, 도구를 쓸 수 없거나 기록이 없으면 그 사실을 말해줘.';
const desktopHref='claude://claude.ai/new?q='+encodeURIComponent(desktopPrompt);
const stageSelector='.md-atelier-stage[data-office-view]';

async function readReply(res){
  if(!res?.ok||res.redirected||!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??'')||
    Number(res.headers.get('content-length'))>responseLimit)return null;
  const reader=res.body?.getReader();
  if(!reader)return null;
  const bytes=new Uint8Array(responseLimit);
  let used=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used)));
      if(used+value.byteLength>responseLimit){void reader.cancel().catch(()=>{});return null;}
      bytes.set(value,used);used+=value.byteLength;
    }
  }finally{reader.releaseLock();}
}

function greeting(reply){
  if(!['greeted','local'].includes(reply?.state)||typeof reply.message!=='string')return '';
  const text=reply.message.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
  return [...text].length<=160?text:'';
}

/** Presence is separate from observations, badges, private chat and order handling. */
export function mountOfficeArrival(host,{win,fetcher,ready}){
  if(!host||!officeIsLoopback(win.location))return null;
  const doc=host.ownerDocument,status=doc.createElement('p');
  status.className='office-caption office-floor-note';status.id='office-presence-status';
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;
  const action=doc.createElement('p');action.className='office-caption office-floor-note';action.hidden=true;
  const link=doc.createElement('a'),hint=doc.createElement('span');
  link.textContent='Claude Desktop에서 열기';
  link.rel='noreferrer';
  hint.id='office-desktop-handoff-hint';
  hint.textContent=' · 입장 확인 문구를 초안으로 엽니다. 전송은 직접 눌러야 합니다.';
  link.setAttribute('aria-describedby',hint.id);
  action.append(link,hint);
  host.after(status,action);
  let pending=null,disposed=false;
  const canShow=()=>!disposed&&!doc.hidden&&host.isConnected&&ready();
  link.addEventListener('click',event=>{
    if(!event.isTrusted||!canShow()||action.hidden)event.preventDefault();
  });
  function clear(){
    status.hidden=true;status.textContent='';
    action.hidden=true;link.removeAttribute('href');
  }
  function sync(){
    if(canShow())return;
    pending?.abort();clear();
  }
  async function send(){
    if(!canShow()||pending)return;
    clear();
    const request=new AbortController();pending=request;
    const opts={cache:'no-store',mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:request.signal};
    const timeout=win.setTimeout(()=>request.abort(),8500);
    try{
      const capability=await readReply(await fetcher(path,{...opts,method:'GET'}));
      if(capability?.enabled!==true||request.signal.aborted||!canShow())return;
      const result=await readReply(await fetcher(path,{...opts,method:'POST',headers:{'Content-Type':'application/json'},body:payload}));
      const text=greeting(result);
      if(text&&!request.signal.aborted&&canShow()){
        status.textContent='로비 인사 · '+text;status.hidden=false;
        link.setAttribute('href',desktopHref);action.hidden=false;
      }
    }catch{
      // A missing or busy local greeting must not interrupt entering the lobby.
    }finally{
      win.clearTimeout(timeout);if(pending===request)pending=null;
    }
  }
  function onClick(event){
    if(!event.isTrusted||!canShow()||pending)return;
    const button=event.target?.closest?.('button[data-office-lobby-enter]');
    const stage=host.querySelector(stageSelector);
    if(!button||!host.contains(button)||button.disabled||button.closest('[hidden]')||stage?.dataset.officeView!=='entry')return;
    // Native click dispatch may run a microtask between capture and target
    // listeners. Wait one task for the scene to consume the entry marker.
    win.setTimeout(()=>{
      if(event.defaultPrevented||!stage.isConnected||stage.dataset.officeView!=='walk'||
        stage.dataset.officeFloor!=='1'||button.hasAttribute('data-office-lobby-enter'))return;
      void send();
    },0);
  }
  host.addEventListener('click',onClick,true);
  return {sync,dispose(){
    disposed=true;host.removeEventListener('click',onClick,true);sync();status.remove();action.remove();
  }};
}
