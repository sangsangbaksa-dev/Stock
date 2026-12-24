import {confirmPasskeyTransition,passkeyError,requestOwner,runOwnerPasskey,setupNeeded,supportsPasskeys} from './owner-passkey-client.js';

const seoulTime=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'});
export function startAccountPage(doc,win){
  const panel=doc.querySelector('[data-desk-view="account"]');
  if(!panel)return;
  const get=id=>doc.getElementById('account-'+id);
  const register=get('register'),login=get('login'),logout=get('logout'),status=get('status'),details=get('details');
  let busy=false,data;
  const mark=(message,error=false)=>{status.textContent=message;status.dataset.error=String(error);};
  function paint(){
    register.hidden=!data?.canRegister||typeof win.PublicKeyCredential?.parseCreationOptionsFromJSON!=='function'||
      typeof win.navigator?.credentials?.create!=='function';
    register.textContent=data?.active?'백업 패스키 추가':'첫 패스키 등록';
    login.hidden=!!data?.account||!(data?.active||data?.pending)||!supportsPasskeys(win);
    login.textContent=data?.pending?'패스키로 로그인해 계정 전환 완료':'패스키로 로그인';
    logout.hidden=!data?.account;
    details.hidden=!data?.account;
    for(const button of [register,login,logout])button.disabled=busy;
    get('name').textContent=data?.account?.name??'';
    get('expiry').textContent=data?.account?seoulTime.format(new Date(data.account.expiresAt)):'';
    get('keys').textContent=data?.account?data.count+'개':'';
  }
  async function refresh(){
    if(panel.hidden||busy)return;
    busy=true;
    paint();
    try{
      data=await requestOwner(win,'GET');
      if(!data?.enabled)mark(setupNeeded);
      else if(data.account)mark('운영자로 로그인했습니다. '+(data.canRegister?'복구용 패스키를 추가할 수 있습니다.':'패스키를 최대 5개까지 모두 등록했습니다.'));
      else if(!supportsPasskeys(win))mark('최신 Chrome, Edge, Safari 등 패스키를 지원하는 브라우저로 다시 열어 주세요.',true);
      else if(data.pending)mark('등록한 패스키로 로그인하면 기존 관리 코드가 꺼집니다. 로그인 전에는 기존 코드가 유지됩니다.');
      else if(data.active)mark('등록한 패스키로 로그인하세요.');
      else if(data.canRegister)mark('첫 패스키를 등록한 뒤 새 패스키 로그인까지 확인하면 계정 전환이 끝납니다.');
      else mark('처음 한 번만 운용 명령에서 기존 운영자 권한을 확인하고, 이 화면으로 돌아오세요.');
    }catch(error){data=null;mark('계정 상태를 확인하지 못했습니다. '+passkeyError(error),true);}
    finally{busy=false;paint();}
  }
  async function ceremony(registering){
    if(busy||!supportsPasskeys(win))return;
    // A completed initial passkey login irreversibly disables the old owner code. Make that explicit.
    if(!registering&&!confirmPasskeyTransition(win,data))return;
    busy=true;
    paint();
    mark(registering?'패스키 등록 중':'패스키 로그인 중');
    try{
      await runOwnerPasskey(win,registering?'register':'login');
    }catch(error){
      mark(passkeyError(error),true);
      busy=false;
      paint();
      return;
    }
    // Keep the buttons locked until the signed-in page replaces this one.
    if(!registering){mark('로그인했습니다. 화면을 다시 여는 중입니다.');win.location.replace('/?view=account');return;}
    busy=false;
    await refresh();
  }
  register.addEventListener('click',()=>ceremony(true));
  login.addEventListener('click',()=>ceremony(false));
  logout.addEventListener('click',async()=>{
    if(busy)return;
    busy=true;
    paint();
    try{
      await requestOwner(win,'DELETE');
      win.location.replace('/?view=account');
    }catch{mark('로그아웃하지 못했습니다. 다시 시도하세요.',true);busy=false;paint();}
  });
  if(win.MutationObserver)new win.MutationObserver(refresh).observe(panel,{attributes:true,attributeFilter:['hidden']});
  doc.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='visible')refresh();});
  // A failed check has no button of its own, and a 12-hour session can end while this page stays open.
  const outdated=()=>!data||data.account&&Date.parse(data.account.expiresAt)<=Date.now();
  win.setInterval?.(()=>{if(doc.visibilityState!=='hidden'&&outdated())refresh();},30000);
  refresh();
}
if(typeof document!=='undefined'&&typeof window!=='undefined')startAccountPage(document,window);
