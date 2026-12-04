const authResult={
  cancelled:'GitHub 로그인이 취소됐습니다.',
  expired:'로그인 확인 시간이 끝났습니다. 다시 시도하세요.',
  failed:'GitHub 로그인을 확인하지 못했습니다. 잠시 뒤 다시 시도하세요.',
  forbidden:'이 GitHub 계정은 등록된 운영자 계정이 아닙니다.',
  unavailable:'이 배포에는 운영자 로그인이 아직 설정되지 않았습니다.',
};
const seoulTime=new Intl.DateTimeFormat('ko-KR',{
  timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short',
});
const endpoint='/api/owner-auth';

export function startAccountPage(doc,win){
  const panel=doc.querySelector('[data-desk-view="account"]');
  if (!panel) return;
  const get=id=>doc.getElementById('account-'+id);
  const signin=get('signin'),signout=get('signout'),status=get('status'),profile=get('profile');
  const mark=(message,error=false)=>{
    status.textContent=message;
    status.dataset.error=String(error);
  };
  let busy=false;
  let lastResult=null;
  function render(data){
    const account=data?.account;
    signin.hidden=!data?.enabled||!!account;
    signout.hidden=!account;
    profile.hidden=!account;
    get('identity').textContent=account?'@'+account.login:'';
    get('expiry').textContent=account?seoulTime.format(new Date(account.expiresAt))+' KST':'';
  }
  function reportLocation(){
    const url=new URL(win.location.href);
    const result=url.searchParams.get('auth');
    if (url.searchParams.get('view')==='account' && result) {
      url.searchParams.delete('auth');
      win.history.replaceState(null,'',url);
      lastResult=Object.hasOwn(authResult,result)?authResult[result]:null;
    }
  }
  async function refresh(){
    if(panel.hidden||busy) return;
    reportLocation();
    busy=true;
    signout.disabled=true;
    try {
      const response=await win.fetch(endpoint,{cache:'no-store',credentials:'same-origin'});
      if(!response.ok) throw Error('request');
      const data=await response.json();
      render(data);
      if(data.account) mark('운영자로 로그인했습니다.');
      else if(lastResult){mark(lastResult,true);lastResult=null;}
      else if(data.enabled) mark('GitHub 계정으로 로그인하세요.');
      else mark('이 배포에는 운영자 로그인이 아직 설정되지 않았습니다.',true);
    } catch {render(null);mark('계정 상태를 확인하지 못했습니다. 잠시 뒤 다시 시도하세요.',true);}
    finally {busy=false;signout.disabled=false;}
  }
  signout.addEventListener('click',async()=>{
    if(busy) return;
    busy=true;
    signout.disabled=true;
    try {
      const response=await win.fetch(endpoint,{method:'DELETE',cache:'no-store',credentials:'same-origin'});
      if(!response.ok) throw Error('request');
      // Full navigation clears any in-memory command/account details in hidden panels.
      win.location.replace('/?view=account');
    } catch {mark('로그아웃하지 못했습니다. 다시 시도하세요.',true);busy=false;signout.disabled=false;}
  });
  if(win.MutationObserver) new win.MutationObserver(refresh).observe(panel,{attributes:true,attributeFilter:['hidden']});
  doc.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='visible') refresh();});
  refresh();
}
if(typeof document!=='undefined'&&typeof window!=='undefined') startAccountPage(document,window);
