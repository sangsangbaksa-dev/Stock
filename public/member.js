const endpoint='/api/member-account';
const guideView='/?view=human-guide';
const reservedId=/^(waldo|admin|administrator|operator|root)$/i;
export const humanGuideMarkdown=text=>'# Made by human\n\n'+text+(text.endsWith('\n')?'':'\n');
const messages={
  unavailable:'동기화 저장소를 연결하지 못했습니다. 잠시 후 다시 확인하세요.',
  'not-configured':'동기화 저장소가 아직 설정되지 않았습니다. Vercel 프로젝트에 Blob 저장소와 MARKET_DESK_SESSION_SECRET을 넣고 다시 배포하면 로그인할 수 있습니다.',
  origin:'이 주소에서는 로그인할 수 없습니다. 먼저 https://stock-market-desk-phi.vercel.app/ 을 열어 주세요.',
  'id-taken':'이미 사용 중인 아이디입니다. 로그인하거나 다른 아이디를 입력하세요.',
  'credentials-input':'아이디는 영문·숫자 3–32자(점·밑줄·하이픈 포함), 비밀번호는 12자 이상입니다. 운영자 아이디는 별도입니다.',
  credentials:'아이디 또는 비밀번호를 확인하세요.',
  rate:'잠시 동안 시도 횟수를 초과했습니다. 5분 후 다시 시도하세요.',
  'sign-in':'로그인 세션이 끝났습니다. 다시 로그인하세요.',
  'guide-input':'지침의 글자 수나 형식을 확인하세요.',
  'account-changed':'다른 계정으로 로그인했습니다. 이전 계정의 초안은 적용하지 않았습니다.',
  'guide-conflict':'다른 기기에서 지침을 저장했습니다. 새 저장본을 확인한 뒤 다시 저장하세요.',
};
async function request(body,fetcher,signal){
  try{
    // Without a limit a stalled save or login leaves every button locked.
    signal??=globalThis.AbortSignal?.timeout?.(30000);
    const r=await fetcher(endpoint,{method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',...(signal?{signal}:{}),
      ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const value=await r.json();
    return r.ok?value:{error:typeof value?.error==='string'?value.error:'unavailable'};
  }catch{return {error:'unavailable'};}
}
const copy=error=>messages[error]??'처리하지 못했습니다. 다시 확인하세요.';
const current=value=>value?.status==='member'&&typeof value.id==='string'&&typeof value.text==='string'&&
  typeof value.revision==='string'&&Number.isFinite(Date.parse(value.updatedAt));
const kst=stamp=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(stamp));

export function startMemberLanding(doc,win,fetcher=win.fetch.bind(win)){
  const form=doc.getElementById('member-form'),id=doc.getElementById('member-id'),pass=doc.getElementById('member-password'),
    status=doc.getElementById('member-form-state'),link=doc.getElementById('member-open-guide');
  if(!form||!id||!pass||!status||!link)return;
  const controls=doc.getElementById('member-form-controls');
  if(controls)controls.disabled=false;
  const buttons=[...form.querySelectorAll('button[type=submit]')];
  let seq=0,busy=false;
  const operatorNotice=()=>{
    if(!reservedId.test(id.value.trim()))return false;
    status.textContent='운영자 아이디입니다. 아래 ‘Waldo 운영자 패스키 로그인’을 이용하세요. 리서치 계정과는 별개입니다.';
    return true;
  };
  id.addEventListener('blur',operatorNotice);
  async function login(){
    if(busy||operatorNotice())return;
    seq++;
    busy=true;buttons.forEach(b=>b.disabled=true);
    status.textContent='로그인 중입니다.';
    const result=await request({action:'login',id:id.value,password:pass.value},fetcher);
    pass.value='';busy=false;buttons.forEach(b=>b.disabled=false);
    if(current(result)){
      form.hidden=true;link.hidden=false;status.textContent='로그인했습니다.';
      win.location.assign(guideView);
    }else status.textContent=copy(result.error);
  }
  form.addEventListener('submit',e=>{e.preventDefault();void login();});
  const initial=seq;
  void request(null,fetcher).then(result=>{
    if(seq!==initial||!current(result))return;
    form.hidden=true;link.hidden=false;status.textContent=result.id+' 계정으로 로그인했습니다.';
  });
}

export function startHumanGuide(doc,win,fetcher=win.fetch.bind(win)){
  const el=id=>doc.getElementById('human-guide-'+id);
  const editor=el('editor'),status=el('status'),text=el('text'),signIn=el('signin'),save=el('save'),refresh=el('refresh'),
    latest=el('use-latest'),keep=el('keep-draft'),logout=el('logout'),copyBtn=el('copy'),download=el('download');
  const conflictPanel=el('conflict'),remoteText=el('remote-text'),remoteTime=el('remote-time'),restore=el('restore-draft');
  if(!editor||!status||!text||!signIn||!save||!refresh||!latest||!keep||!logout||!copyBtn||!download||
    !conflictPanel||!remoteText||!remoteTime||!restore)return;
  let stored=null,remote=null,previousDraft=null,dirty=false,busy=false,exporting=false,seq=0,conflicted=false;
  let read=null,guarded=false,saving=false;
  const message=value=>{status.textContent=value;};
  const warnLeaving=event=>{event.preventDefault();event.returnValue=true;};
  const guardDraft=()=>{
    // Keep private drafts in this tab's memory only. Clean pages should remain eligible for bfcache.
    const needed=!!stored&&(dirty||saving||!!previousDraft);
    if(needed===guarded)return;
    guarded=needed;
    if(needed)win.addEventListener?.('beforeunload',warnLeaving);
    else win.removeEventListener?.('beforeunload',warnLeaving);
  };
  const paint=()=>{
    guardDraft();
    editor.hidden=!stored;signIn.hidden=!!stored;
    save.disabled=!dirty||conflicted||busy;logout.disabled=busy;refresh.disabled=busy;
    download.disabled=busy||exporting;
    const comparable=!!remote&&remote.id===stored?.id;
    conflictPanel.hidden=!comparable;
    remoteText.textContent=comparable?(remote.text||'(빈 저장본)'):'';
    remoteTime.textContent=comparable?'저장 '+kst(remote.updatedAt)+' (한국시간)':'';
    latest.disabled=keep.disabled=restore.disabled=busy;
    restore.hidden=!previousDraft||previousDraft.id!==stored?.id||comparable;
  };
  const accept=value=>{
    if(stored?.id!==value.id)previousDraft=null;
    stored=value;remote=null;dirty=false;conflicted=false;text.value=value.text;paint();
    message(value.id+' · 마지막 저장 '+kst(value.updatedAt)+' (한국시간)');
  };
  const clear=msg=>{stored=null;remote=null;previousDraft=null;dirty=false;conflicted=false;text.value='';paint();message(msg);};
  async function load({announce=false}={}){
    if(busy)return;
    // A slow read must survive the next poll. Writes, logout and explicit
    // conflict choices still invalidate older reads via the sequence number.
    if(read?.turn===seq){if(announce)read.announce=true;return read.promise;}
    const pending={turn:++seq,announce};read=pending;
    pending.promise=(async()=>{
      const signal=win.AbortSignal?.timeout?.(60000);
      const result=await request(null,fetcher,signal);
      if(pending.turn!==seq)return;
      if(current(result)){
        if(!stored||stored.id!==result.id||!dirty||result.text===text.value){accept(result);return;}
        if(result.revision!==stored.revision){
          remote=result;conflicted=true;paint();message(copy('guide-conflict'));
        }else if(pending.announce){
          message('새 저장본은 없습니다. 편집 중인 초안은 그대로 두었습니다.');
        }
      }else if(result.status==='signed-out')clear('로그인하면 같은 계정의 지침을 불러옵니다.');
      else if(!stored||pending.announce)message(copy(result.error));
    })().finally(()=>{if(read===pending)read=null;});
    return pending.promise;
  }
  text.addEventListener('input',()=>{previousDraft=null;dirty=!stored||text.value!==stored.text;paint();});
  refresh.addEventListener('click',()=>{void load({announce:true});});
  latest.addEventListener('click',()=>{
    if(busy||!remote||remote.id!==stored?.id)return;
    seq++;
    previousDraft=text.value===remote.text?null:{id:stored.id,text:text.value};
    accept(remote);text.focus();
    message('최신 저장본을 열었습니다. 바꾸기 전 초안은 편집하기 전까지 이 탭에서 되돌릴 수 있습니다.');
  });
  restore.addEventListener('click',()=>{
    if(busy||!previousDraft||previousDraft.id!==stored?.id||remote)return;
    text.value=previousDraft.text;previousDraft=null;dirty=text.value!==stored.text;
    paint();text.focus();message('바꾸기 전 내 초안을 되돌렸습니다. 아직 저장하지 않았습니다.');
  });
  keep.addEventListener('click',()=>{
    if(busy||!remote||remote.id!==stored?.id)return;
    seq++;previousDraft=null;stored=remote;remote=null;conflicted=false;dirty=text.value!==stored.text;
    paint();message('내 초안을 유지했습니다. 저장할 때만 모든 기기에 반영됩니다.');
  });
  save.addEventListener('click',async()=>{
    if(!stored||!dirty||conflicted||busy)return;
    const draft=text.value,turn=++seq;
    busy=saving=true;paint();message('모든 기기에 저장하는 중입니다.');
    const result=await request({action:'guide-save',accountId:stored.id,text:draft,revision:stored.revision},fetcher);
    busy=saving=false;
    if(turn!==seq){paint();return;}
    if(current(result)){
      const fresh=text.value;previousDraft=null;accept(result);
      if(fresh!==draft){text.value=fresh;dirty=fresh!==stored.text;paint();message('이전 초안을 저장했습니다. 새 편집분은 아직 저장되지 않았습니다.');}
    }else if(result.error==='sign-in')clear(copy(result.error));
    else if(result.error==='account-changed'){
      clear(copy(result.error));
      await load({announce:true});
      if(stored)message(copy(result.error)+' 현재 계정: '+stored.id);
    } else {
      if(result.error==='guide-conflict')conflicted=true;
      paint();message(copy(result.error));
      if(conflicted)await load({announce:true});
    }
  });
  copyBtn.addEventListener('click',async()=>{
    try{await win.navigator.clipboard.writeText(text.value);message('현재 지침을 복사했습니다.');}
    catch{message('복사하지 못했습니다. 지침 칸에서 직접 복사하세요.');}
  });
  download.addEventListener('click',async()=>{
    if(!stored||busy||exporting)return;
    const expected=stored.id;
    exporting=true;paint();
    const latestSaved=await request(null,fetcher);
    exporting=false;
    if(!current(latestSaved)){
      if(latestSaved.status==='signed-out')clear('저장본을 받으려면 다시 로그인하세요.');
      else {paint();message(copy(latestSaved.error));}
      return;
    }
    if(!stored||stored.id!==expected||latestSaved.id!==expected){
      // Never hand an old tab a different account's guide as a download.
      clear(copy('account-changed'));
      await load({announce:true});
      if(stored)message(copy('account-changed')+' 현재 계정: '+stored.id);
      return;
    }
    let url,link;
    try{
      url=win.URL.createObjectURL(new win.Blob([humanGuideMarkdown(latestSaved.text)],{type:'text/markdown;charset=utf-8'}));
      link=doc.createElement('a');
      link.href=url;link.download='market-desk-made-by-human.md';
      doc.body.append(link);link.click();
      message(dirty?'이전 저장본을 받았습니다. 편집 중인 초안은 내려받지 않았습니다.':'계정의 최신 저장본을 받았습니다.');
    }catch{message('파일을 내려받을 수 없습니다. 저장본을 확인한 뒤 지침 복사를 이용하세요.');}
    finally{
      link?.remove();
      if(url)win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
      paint();
    }
  });
  logout.addEventListener('click',async()=>{
    if(busy)return;
    if((dirty||previousDraft)&&!win.confirm('로그아웃하면 이 탭에만 있는 미저장 초안이 사라집니다. 로그아웃할까요?'))return;
    seq++;busy=true;paint();
    const result=await request({action:'logout'},fetcher);
    busy=false;
    if(result.status==='signed-out'){clear('로그아웃했습니다.');return;}
    paint();message(copy(result.error));
  });
  const pane=editor.closest?.('[data-desk-view]');
  const active=()=>!pane?.hidden&&doc.visibilityState!=='hidden';
  paint();
  if(active())void load();
  if(pane&&typeof win.MutationObserver==='function'){
    const watch=new win.MutationObserver(()=>{if(active())void load();});
    watch.observe(pane,{attributes:true,attributeFilter:['hidden']});
  }
  win.setInterval(()=>{if(active())void load();},30000);
}
if(typeof document!=='undefined'&&typeof window!=='undefined'){
  startMemberLanding(document,window);
  startHumanGuide(document,window);
}
