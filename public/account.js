const endpoint='/api/owner-passkey';
const seoulTime=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'});
const errors={
  expired:'패스키 확인 시간이 끝났습니다. 다시 시작하세요.',
  conflict:'다른 기기에서 계정을 먼저 변경했습니다. 잠시 후 다시 시도하세요.',
  used:'이미 확인한 요청입니다. 새로 로그인하세요.',
  verification:'패스키를 확인하지 못했습니다. 등록한 패스키로 다시 시도하세요.',
  'store-unavailable':'계정 저장소에 연결하지 못했습니다. 잠시 후 다시 시도하세요.',
  'owner-required':'먼저 운영자 권한을 확인하세요.',
};
export function startAccountPage(doc,win){
  const panel=doc.querySelector('[data-desk-view="account"]');
  if(!panel)return;
  const get=id=>doc.getElementById('account-'+id);
  const register=get('register'),login=get('login'),logout=get('logout'),status=get('status'),details=get('details');
  let busy=false,data;
  const supported=()=>!!win.navigator.credentials&&typeof win.PublicKeyCredential?.parseCreationOptionsFromJSON==='function'&&
    typeof win.PublicKeyCredential?.parseRequestOptionsFromJSON==='function'&&typeof win.PublicKeyCredential?.prototype.toJSON==='function';
  const mark=(message,error=false)=>{status.textContent=message;status.dataset.error=String(error);};
  function paint(){
    register.hidden=!data?.canRegister;
    register.textContent=data?.active?'백업 패스키 추가':'첫 패스키 등록';
    login.hidden=!!data?.account||!(data?.active||data?.pending);
    login.textContent=data?.pending?'패스키로 로그인해 계정 전환 완료':'패스키로 로그인';
    logout.hidden=!data?.account;
    details.hidden=!data?.account;
    for(const button of [register,login,logout])button.disabled=busy;
    get('expiry').textContent=data?.account?seoulTime.format(new Date(data.account.expiresAt)):'';
    get('keys').textContent=data?.account?data.count+'개':'';
  }
  async function request(method,payload){
    const response=await win.fetch(endpoint,{method,cache:'no-store',credentials:'same-origin',
      ...(payload?{headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{}),
    });
    const result=await response.json();
    if(!response.ok)throw Error(result.error);
    return result;
  }
  async function refresh(){
    if(panel.hidden||busy)return;
    busy=true;
    paint();
    try{
      data=await request('GET');
      if(!data?.enabled)mark('이 배포에는 운영자 계정이 아직 설정되지 않았습니다.',true);
      else if(data.account)mark('운영자로 로그인했습니다. 복구용 패스키를 추가할 수 있습니다.');
      else if(!supported())mark('최신 Chrome, Edge, Safari 등 패스키를 지원하는 브라우저로 다시 열어 주세요.',true);
      else if(data.pending)mark('등록한 패스키로 로그인하면 기존 관리 코드가 꺼집니다. 로그인 전에는 기존 코드가 유지됩니다.');
      else if(data.active)mark('등록한 패스키로 로그인하세요.');
      else if(data.canRegister)mark('첫 패스키를 등록한 뒤 새 패스키 로그인까지 확인하면 계정 전환이 끝납니다.');
      else mark('처음 한 번만 운용 명령에서 기존 운영자 권한을 확인하고, 이 화면으로 돌아오세요.');
    }catch{data=null;mark('계정 상태를 확인하지 못했습니다. 잠시 후 다시 시도하세요.',true);}
    finally{busy=false;paint();}
  }
  async function ceremony(registering){
    if(busy||!supported())return;
    // A completed initial passkey login irreversibly disables the old owner code. Make that explicit.
    if(!registering&&data?.pending&&!win.confirm('등록한 패스키로 로그인하면 기존 관리 코드가 꺼집니다. 계속할까요?'))return;
    busy=true;
    paint();
    mark(registering?'패스키 등록 중':'패스키 로그인 중');
    const action=registering?'register':'login';
    try{
      const options=await request('POST',{action:action+'-options'});
      const credential=registering ?
        await win.navigator.credentials.create({publicKey:win.PublicKeyCredential.parseCreationOptionsFromJSON(options)}) :
        await win.navigator.credentials.get({publicKey:win.PublicKeyCredential.parseRequestOptionsFromJSON(options)});
      if(!credential)throw Error('cancelled');
      await request('POST',{action:action+'-verify',response:credential.toJSON()});
      if(!registering){win.location.replace('/?view=account');return;}
      busy=false;
      await refresh();
    }catch(error){
      mark(error.name==='NotAllowedError'||error.message==='cancelled'?'패스키 인증을 완료하지 않았습니다.':
        errors[error.message]??'패스키 요청을 처리하지 못했습니다. 다시 시도하세요.',true);
    }finally{busy=false;paint();}
  }
  register.addEventListener('click',()=>ceremony(true));
  login.addEventListener('click',()=>ceremony(false));
  logout.addEventListener('click',async()=>{
    if(busy)return;
    busy=true;
    paint();
    try{
      await request('DELETE');
      win.location.replace('/?view=account');
    }catch{mark('로그아웃하지 못했습니다. 다시 시도하세요.',true);busy=false;paint();}
  });
  if(win.MutationObserver)new win.MutationObserver(refresh).observe(panel,{attributes:true,attributeFilter:['hidden']});
  doc.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='visible')refresh();});
  refresh();
}
if(typeof document!=='undefined'&&typeof window!=='undefined')startAccountPage(document,window);
