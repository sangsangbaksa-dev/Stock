// 서버와의 통신: 1회용 nonce 로 세션 쿠키를 받고, 이후 POST /api 와 SSE 만 쓴다.
const headers={'Content-Type':'application/json','X-Desk':'1'};

export class ApiError extends Error{
  constructor(message,code){super(message);this.name='ApiError';this.code=code;}
}

export async function openSession(nonce){
  if(!nonce)return false;
  try{
    const r=await fetch('/api/session',{method:'POST',headers,credentials:'same-origin',body:JSON.stringify({nonce})});
    return r.ok;
  }catch{return false;}
}

// 거부는 ApiError(code), 연결 실패는 code 'network'. 어떤 경우에도 다시 보내지 않는다.
export async function action(name,payload,{keepalive=false}={}){
  let response,body;
  try{
    response=await fetch('/api',{method:'POST',headers,credentials:'same-origin',cache:'no-store',keepalive,
      body:JSON.stringify(payload===undefined?{action:name}:{action:name,payload})});
  }catch{throw new ApiError('앱 서버와 연결이 끊겼어요.','network');}
  try{body=await response.json();}
  catch{throw new ApiError(response.status===401?'세션이 만료됐어요.':'서버 응답을 읽지 못했어요.',response.status===401?'session':'network');}
  if(!body?.ok){
    if(response.status===401)throw new ApiError('세션이 만료됐어요. 앱을 다시 열어 주세요.','session');
    throw new ApiError(body?.error?.message||'요청이 거부됐어요.',body?.error?.code||'rejected');
  }
  return body.result;
}

// 서버는 5초마다 전체 상태를 보낸다. 화면 수신만 복구하며 다른 요청을 실행하지 않는다.
const events='/api/events',heartbeat=5000,silence=4*heartbeat,delays=[2000,4000,8000,16000,30000];

export function connect({onSnapshot,onState},{
  EventSourceImpl=globalThis.EventSource,fetcher=globalThis.fetch,now=()=>performance.now(),
  setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=id=>clearTimeout(id)
}={}){
  let source=null,probe=null,alarm=null,failures=0,expired=false,lastStamp=null;

  // 수신 감시·세션 확인·재접속은 서로 겹치지 않는다. 취소 전에 대기열에 든 콜백도 무시한다.
  function disarm(){
    if(alarm)clearTimer(alarm.id);
    alarm=null;
  }
  function after(ms,run){
    disarm();
    const task={};
    alarm=task;
    task.id=setTimer(()=>{
      if(alarm!==task)return;
      alarm=null;
      run();
    },ms);
  }
  function close(){
    disarm();
    const old=source,request=probe;
    source=probe=null;
    if(old){old.onmessage=old.onerror=null;old.close();}
    request?.abort();
  }
  function retry(){
    after(delays[failures],open);
    failures=Math.min(failures+1,delays.length-1);
  }
  // EventSource에서 HTTP 상태를 알 수 없어 종료 시에만 같은 경로의 응답 헤더를 확인한다.
  async function checkSession(){
    const request=new AbortController();
    probe=request;
    const finish=invalid=>{
      if(request!==probe)return;
      close();
      if(invalid){expired=true;onState('session');}
      else retry();
    };
    after(5000,()=>finish(false));
    let response;
    try{
      response=await fetcher(events,{method:'GET',credentials:'same-origin',redirect:'error',
        signal:request.signal,cache:'no-store'});
    }catch{}
    finish(response?.status===401);
  }
  function open(){
    if(expired)return;
    const replacing=!!source;
    close();
    let current;
    try{current=new EventSourceImpl(events);}
    catch{retry();onState('offline');return;}
    source=current;
    let last=now(),since=null;
    const lost=(check=false)=>{
      if(source!==current)return;
      close(); // 브라우저 자체 재시도와 앱의 재접속이 중복되지 않게 한다.
      if(check)void checkSession();else retry();
      onState('offline');
    };
    const applySnapshot=data=>{
      // 수신은 되지만 화면에 적용할 수 없는 상태를 정상 연결로 유지하지 않는다.
      try{onSnapshot(data);}
      catch{lost();return false;}
      return source===current;
    };
    after(silence,lost);
    current.onerror=()=>lost(current.readyState===(EventSourceImpl.CLOSED??2));
    current.onmessage=e=>{
      if(source!==current)return;
      let data;try{data=JSON.parse(e.data);}catch{return;}
      if(!(data?.market&&typeof data.market==='object'&&!Array.isArray(data.market))&&
          !Array.isArray(data?.pipeline))return;
      let stamp=null;
      if(data.now!==undefined){
        if(typeof data.now!=='string')return;
        stamp=Date.parse(data.now);
        if(!Number.isFinite(stamp))return;
      }else if(lastStamp!==null)return;
      const received=now(),gap=received-last;
      if(gap>=silence||gap<0||since!==null&&lastStamp!==null&&stamp<lastStamp){lost();return;}
      // 같은 밀리초의 상태 변경은 반영하되 멈춘 서버 시각으로 감시를 연장하지 않는다.
      if(stamp!==null&&stamp===lastStamp){
        if(since!==null&&gap<heartbeat)applySnapshot(data);
        return;
      }
      lastStamp=stamp;
      last=received;
      since??=received;
      after(silence,lost);
      // 재접속 시 직전 회차가 온라인 상태로 잠시 표시되는 것을 막는다.
      if(!applySnapshot(data))return;
      if(received-since>=2*heartbeat)failures=0;
      onState('online');
    };
    if(replacing)onState('offline');
  }
  open();
  return {reconnect:open,close};
}
