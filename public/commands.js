import {confirmPasskeyTransition,passkeyError,requestOwner,runOwnerPasskey,setupNeeded,supportsPasskeys} from './owner-passkey-client.js';

const key='market-desk-command-draft-v1';
const modes=new Set(['normal','urgent-only','observe-only']);
const modeText={normal:'기본 정책대로','urgent-only':'긴급만 허용','observe-only':'시세 관찰만'};
const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const kstReadTime=new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'});
const lastDay='2099-12-31';
const blank=()=>({version:1,mode:'normal',untilDate:null,note:''});
const commandRevision=value=>typeof value==='string'&&value!=='empty'&&/^(?:"[\w.-]{1,128}"|[\w.-]{1,128})$/.test(value);
const sameCommand=(a,b)=>!!a&&!!b&&a.mode===b.mode&&(a.untilDate??null)===(b.untilDate??null)&&a.note.trim()===b.note.trim();
export const koreanCommandDay=(now=new Date())=>formatter.format(now);
function calendarDay(day) {
  if (typeof day!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000-')) return false;
  const date=new Date(day+'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10)===day;
}

export function commandRecord(mode,untilDate,note,{today=koreanCommandDay(),allowExpired=false}={}) {
  if (!modes.has(mode)) throw Error('운용 모드를 선택하세요.');
  if (typeof note!=='string' || note.length>600) throw Error('메모는 600자까지 입력할 수 있습니다.');
  if (mode==='normal') return {version:1,mode,untilDate:null,note};
  if (!calendarDay(untilDate)) throw Error('한국시간 기준 종료일을 선택하세요.');
  if (!allowExpired && untilDate<today) throw Error('종료일은 오늘 또는 이후여야 합니다.');
  // The server and the terminal accept 20xx dates only.
  if (!allowExpired && untilDate>lastDay) throw Error('종료일은 2099년까지 고를 수 있습니다.');
  return {version:1,mode,untilDate,note};
}

export function restoreCommandDraft(raw) {
  if (raw===null) return blank();
  const value=JSON.parse(raw);
  if (value?.version!==1) throw Error('지원하지 않는 명령 형식입니다.');
  return commandRecord(value.mode,value.untilDate,value.note,{allowExpired:true});
}

function offerCommandDownload(record,doc,win) {
  const url=win.URL.createObjectURL(new Blob([JSON.stringify(record,null,2)+'\n'],{type:'application/json'}));
  const link=doc.createElement('a');
  try {
    link.href=url;
    link.download='market-desk-command.json';
    doc.body.append(link);
    link.click();
  } finally {
    link.remove();
    win.setTimeout(()=>win.URL.revokeObjectURL(url),1000);
  }
}

export function startCommandForm(doc,win) {
  const form=doc.getElementById('desk-command-form');
  if (!form) return;
  const el=name=>doc.getElementById('command-'+name);
  const mode=el('mode'), until=el('until'), note=el('note'), save=el('save'), download=el('download'),status=el('status');
  const publish=el('publish'), unlockForm=el('unlock-form'), credential=el('access-code'),
    unlock=el('unlock'), connected=el('connected'), sync=el('sync-status'), version=el('version');
  let session=null, syncing=false, dirty=false, staleDraft=false, editRevision=null, lastChecked=0, polling=false;
  let draft=blank(), editBase=null;
  let healthyStorage=true, hasLocalDraft=false;
  // Listen only while an edit is unsaved, so that a clean page stays eligible for the back/forward cache.
  let guarded=false;
  const warnLeaving=event=>{event.preventDefault();event.returnValue=true;};
  const guardEdits=()=>{
    if(dirty===guarded)return;
    guarded=dirty;
    if(dirty)win.addEventListener?.('beforeunload',warnLeaving);
    else win.removeEventListener?.('beforeunload',warnLeaving);
  };
  const setStatus=(message,error=false)=>{
    status.textContent=message;
    status.dataset.error=String(error);
  };
  try {
    const raw=win.localStorage.getItem(key);
    draft=restoreCommandDraft(raw);
    hasLocalDraft=raw!==null;
  } catch {
    healthyStorage=false;
    setStatus('저장된 명령을 열 수 없습니다. 새로 작성하거나 JSON으로 내려받으세요.',true);
  }
  mode.value=draft.mode;
  until.value=draft.untilDate||'';
  note.value=draft.note;
  function dates() {
    const restricted=mode.value!=='normal';
    until.disabled=!restricted || session?.role==='reader';
    until.required=restricted;
    until.min=koreanCommandDay();
    until.max=lastDay;
  }
  dates();
  if (healthyStorage && draft.untilDate && draft.untilDate<until.min) {
    setStatus('저장된 제한의 종료일이 지났습니다. 새 종료일을 정하거나 기본 모드를 선택하세요.',true);
  }
  save.disabled=false;
  download.disabled=false;
  function read() {
    dates();
    if (!form.reportValidity()) return null;
    try {
      return commandRecord(mode.value,until.value,note.value);
    } catch(error) {
      setStatus(error.message,true);
      return null;
    }
  }
  function rememberEditBase() {
    editRevision=session?.role==='owner'?session.revision:null;
    editBase=editRevision!==null?session.command??blank():null;
  }
  function clearEditBase() {
    editRevision=null;
    editBase=null;
  }
  form.addEventListener('submit',event=>event.preventDefault());
  form.addEventListener('input',()=>{
    dates();
    if(!dirty) rememberEditBase();
    dirty=true;
    guardEdits();
    setStatus('변경사항이 아직 저장되지 않았습니다.');
  });
  mode.addEventListener('change',dates);
  save.addEventListener('click',()=>{
    const record=read();
    if (!record) return;
    try {
      win.localStorage.setItem(key,JSON.stringify(record));
      draft=record;
      hasLocalDraft=true;
      dirty=false;
      guardEdits();
      clearEditBase();
      staleDraft=false;
      setStatus('이 브라우저에만 저장했습니다. 터미널에는 아직 적용되지 않았습니다.');
    } catch {
      setStatus('이 브라우저에서 저장하지 못했습니다. JSON 다운로드는 사용할 수 있습니다.',true);
    }
  });
  if (publish && unlockForm && credential && unlock && connected && sync && version) {
    const updateSync=(message,error=false)=>{
      sync.textContent=message;
      sync.dataset.error=String(error);
    };
    const show=(record)=>{
      mode.value=record.mode;
      until.value=record.untilDate||'';
      note.value=record.note;
      dates();
    };
    const summary=el('summary'), loadDraft=el('load-draft'), keepLocal=el('keep-local'), accountEntry=el('account-entry'),
      accountHelp=el('account-help'), passkey=el('passkey'), code=el('code'), codeTitle=el('code-title'),
      credentialLabel=el('credential-label'), credentialHelp=el('credential-help'),
      pcStatus=el('pc-status'), pcDetail=el('pc-detail'), pcExport=el('pc-export'),
      lastRead=el('last-read'), readState=el('read-state');
    let pcReceipt=null, pcGeneration=0, sharedRead=null, sharedReadFailed=false, sharedRevisionMismatch=false;
    // A save whose outcome is unknown: the reply was lost after the request left this device.
    let unconfirmed=null, retryLater=false;
    let accountInfo;
    async function loadAccount(){
      if (!accountEntry) return;
      try {accountInfo=await requestOwner(win,'GET');}
      catch {/* The existing account settings and reader paths remain available. */}
    }
    const canSignIn=()=>!!(accountInfo?.enabled&&(accountInfo.active||accountInfo.pending)&&supportsPasskeys(win));
    function recordRead(next) {
      sharedRead={at:Date.now(),revision:next.revision};
      sharedReadFailed=false;
    }
    function earlierLimit(){
      const command=session?.command;
      return command?.mode!=='normal'&&calendarDay(command?.untilDate)&&
        command.untilDate<koreanCommandDay(new Date(Date.now()));
    }
    function paintRead(endPassed){
      if(lastRead)lastRead.textContent=session&&sharedRead?'마지막 공유본 읽기: '+kstReadTime.format(new Date(sharedRead.at))+' KST':'';
      const state=!session?'':[
        sharedReadFailed?'공유 상태 재확인 실패 · 이전 기록 표시 중':null,
        sharedRevisionMismatch?'서버가 다른 공유본 버전을 보고했습니다. 마지막 확인본을 표시 중입니다.':null,
        endPassed&&!session.expired?'이 기기 한국시간 기준으로 제한 종료일이 지났습니다.':null,
        !sharedReadFailed&&sharedRead?.revision!==session.revision?'저장 뒤 이 공유본을 다시 읽지 않았습니다.':null,
      ].filter(Boolean).join(' ');
      if(readState&&readState.textContent!==state)readState.textContent=state;
    }
    function paintPc(){
      if(!pcStatus||!pcDetail||!pcExport)return;
      const owner=session?.role==='owner', listed=pcReceipt?.onRevision===session?.revision?pcReceipt:null;
      pcStatus.hidden=!owner;
      pcExport.hidden=!owner||!session.command||!!session.expired;
      pcExport.disabled=syncing||pcExport.hidden||sharedRevisionMismatch;
      let message='';
      if(owner){
        if(!listed)message='PC 반영 보고를 확인하는 중입니다.';
        else if(listed.failed)message='웹에서 PC 반영 보고를 확인하지 못했습니다.';
        else if(!listed.lastApplied)message='웹에서 확인된 PC 반영 보고가 아직 없습니다.';
        else{
          const appliedAt=kstReadTime.format(new Date(listed.lastApplied.receivedAt));
          const version=listed.lastApplied.revision;
          const confirmed=listed.verifiedCurrent&&!sharedReadFailed&&!sharedRevisionMismatch&&!session.expired&&!earlierLimit()&&
            sharedRead?.revision===session.revision;
          message=(confirmed?'확인한 공유본 버전의 마지막 PC 반영 보고: ':
            '현재 PC 적용 상태는 확인되지 않았습니다. 마지막 PC 반영 보고: ')+version+' · '+appliedAt+' KST';
        }
      }
      if(pcDetail.textContent!==message)pcDetail.textContent=message;
    }
    function paint(){
      const reader=session?.role==='reader';
      const editing=session?.role==='owner';
      unlockForm.hidden=!!session;
      connected.hidden=!session;
      if(accountEntry){
        const transition=accountInfo?.enabled ? !accountInfo.active : accountInfo?.enabled===false;
        const codeName=transition?'초기 계정 설정 또는 에이전트 읽기 코드':'에이전트 읽기 코드';
        accountEntry.hidden=editing;
        if (code) {
          code.hidden=!!session;
          if(session) code.open=false;
        }
        if (codeTitle) codeTitle.textContent=codeName;
        if (credentialLabel) credentialLabel.textContent=transition?'공유 접근 코드':'에이전트 읽기 코드';
        if (credentialHelp) credentialHelp.textContent=transition?'첫 패스키를 등록할 때만 기존 운영 코드를 사용합니다. 에이전트 코드는 읽기 전용입니다.':
          '별도 브라우저에서 읽기 전용으로 열 때만 입력합니다.';
        unlock.textContent=transition?'코드로 열기':'읽기 전용 열기';
        if (accountHelp) accountHelp.textContent=editing?'이 계정으로 로그인한 기기에서 최신 공유 명령을 자동으로 불러옵니다.':
          reader?'읽기 전용입니다. 수정하려면 계정에 로그인하세요.':
          '같은 계정으로 로그인하면 별도 코드 없이 공유 명령을 바로 열 수 있습니다.';
        if (passkey) {
          passkey.hidden=editing||!canSignIn();
          passkey.disabled=syncing;
          passkey.textContent=accountInfo?.pending?'패스키로 로그인해 계정 전환 완료':'패스키로 로그인';
        }
      }
      mode.disabled=reader||syncing;
      dates();
      if (syncing) until.disabled=true;
      note.readOnly=reader||syncing;
      save.hidden=!!session;
      publish.hidden=!editing;
      publish.disabled=!editing||syncing||staleDraft;
      if(loadDraft){
        loadDraft.hidden=!editing||!hasLocalDraft;
        loadDraft.disabled=!editing||syncing||staleDraft||!hasLocalDraft;
      }
      if(keepLocal){
        keepLocal.hidden=!editing||!staleDraft;
        keepLocal.disabled=!editing||!staleDraft||syncing;
      }
      unlock.disabled=syncing;
      el('refresh').disabled=syncing;
      el('lock').disabled=syncing;
      const endPassed=earlierLimit(),command=session?.command;
      const expired=Boolean(session?.expired||endPassed);
      version.textContent=!session?'':session.updatedAt?
        (sharedRevisionMismatch?'마지막 확인본 저장: ':'공유본 저장: ')+kstReadTime.format(new Date(session.updatedAt))+' KST':
        '아직 공유된 명령이 없습니다.';
      if(summary){
        summary.hidden=!command;
        el('live-mode').textContent=!command?'':expired?'이전 제한: '+modeText[command.mode]+' · 종료일 경과':
          (sharedReadFailed||sharedRevisionMismatch?'마지막 확인: ':'')+modeText[session.effectiveMode];
        el('live-until').textContent=command?.untilDate??(command?'제한 없음':'');
        el('live-note').textContent=command?(!session.expired&&command.note||'없음'):'';
      }
      paintRead(endPassed);
      paintPc();
      guardEdits();
    }
    const timed=()=>{
      const signal=win.AbortSignal?.timeout?.(30000);
      return signal?{signal}:{};
    };
    async function rejected(response,label){
      const code=await response.json().then(value=>value?.error,()=>undefined);
      return Object.assign(Error(label),{status:response.status,code});
    }
    async function query(method,body,etag) {
      const response=await win.fetch('/api/operator-command',{
        method,cache:'no-store',credentials:'same-origin',...timed(),
        headers:{...(body?{'Content-Type':'application/json'}:{}),...(etag?{'If-Match':etag}:{})},
        ...(body?{body:JSON.stringify(body)}:{})
      });
      if(!response.ok) throw await rejected(response,'sync');
      return response.json();
    }
    async function pcQuery(method,body){
      const response=await win.fetch('/api/operator-command-receipt',{method,cache:'no-store',credentials:'same-origin',...timed(),
        ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
      if(!response.ok)throw await rejected(response,'receipt');
      return response.json();
    }
    async function refreshPc(){
      if(!pcStatus||session?.role!=='owner')return;
      const requested=session.revision,generation=++pcGeneration;
      const stillCurrent=()=>session?.role==='owner'&&session.revision===requested&&generation===pcGeneration;
      try{
        const info=await pcQuery('GET');
        if(!stillCurrent())return;
        const applied=info?.lastApplied;
        // The two independent reads can straddle another device's save. A command read alone
        // must not clear a known mismatch while its corresponding receipt check is outstanding.
        const current=info?.currentRevision===null?'empty':info?.currentRevision;
        if(current==='empty'||commandRevision(current)){
          if(current!==requested) sharedRevisionMismatch=true;
          else if(sharedRead?.revision===requested) sharedRevisionMismatch=false;
        }
        if(applied&&(!commandRevision(applied.revision)||!Number.isFinite(Date.parse(applied.receivedAt))))throw Error('receipt');
        pcReceipt={onRevision:requested,lastApplied:applied,
          verifiedCurrent:info?.verifiedCurrent===true&&requested===info.currentRevision&&requested===applied?.revision};
      }catch{if(stillCurrent())pcReceipt={onRevision:requested,failed:true};}
      finally{if(stillCurrent())paint();}
    }
    const failure=(error)=>error.code==='not-configured'?setupNeeded+' 이 기기의 초안과 JSON은 지금도 쓸 수 있습니다.':
      error.unconfirmed?'저장됐는지 확인하지 못했습니다. 편집한 내용은 그대로 있고, 연결되면 공유본을 다시 확인합니다.':
      error.status===401?'계정으로 로그인하세요. 입력한 읽기 코드가 있다면 다시 확인하세요.':
      error.status===409?'다른 기기에서 먼저 저장했습니다. 공유본을 다시 불러온 뒤 수정하세요.':
      error.status===403&&error.code==='origin'?'이 주소에서는 저장하거나 로그인할 수 없습니다. https://stock-market-desk-phi.vercel.app/ 에서 여세요.':
      error.status>=500?'공유 저장소가 응답하지 않습니다. 잠시 후 다시 시도하세요. 이 기기의 초안과 JSON은 사용할 수 있습니다.':
      error.status===400?'명령 형식과 종료일을 확인하세요.':
      '공유 명령에 연결하지 못했습니다. 인터넷 연결을 확인하세요.';
    function loseSession(){
      const keep=session?.role==='owner'&&dirty;
      session=null;
      pcReceipt=null;
      pcGeneration++;
      sharedRead=null;
      sharedReadFailed=false;
      sharedRevisionMismatch=false;
      staleDraft=false;
      if(!keep) {
        show(draft);
        dirty=false;
        clearEditBase();
      }
      updateSync('이 기기의 연결이 끝났습니다. 계정에 다시 로그인하면 공유본을 열 수 있습니다.',true);
    }
    async function busy(action){
      if(syncing) return;
      syncing=true;
      paint();
      try {await action();}
      catch(error){
        if(error.status===401&&session){
          loseSession();
          await loadAccount();
        } else {
          if(error.status===409) staleDraft=true;
          updateSync(failure(error),error.code!=='not-configured');
        }
      }
      finally {syncing=false;paint();}
    }
    function applySession(next,{keepDraft=false}={}){
      session=next;
      if(session.role!=='owner')sharedRevisionMismatch=false;
      let keep=keepDraft&&dirty&&session.role==='owner', settled=false;
      if(keep&&sameCommand(unconfirmed,session.command)) {
        // Our own save did arrive. Edits made since then continue from that version.
        rememberEditBase();
        settled=true;
      }
      unconfirmed=null;
      if(keep&&sameCommand({mode:mode.value,untilDate:mode.value==='normal'?null:until.value||null,note:note.value},session.command)) {
        keep=false;
        settled=true;
      }
      // Keep the revision the draft was based on separate from the current shared revision.
      if(keep&&editRevision===null) editRevision=session.revision;
      staleDraft=!!keep&&editRevision!==session.revision;
      if (!keep) {
        show(session.command??blank());
        dirty=false;
        clearEditBase();
        setStatus('');
      } else if (!staleDraft) {
        setStatus('이 기기에서 편집 중인 내용은 아직 공유되지 않았습니다.');
      }
      if (settled) updateSync(keep?'앞서 보낸 저장이 완료됐습니다. 그 뒤에 고친 내용은 아직 공유되지 않았습니다.':
        '편집한 내용이 공유본에 저장돼 있습니다.');
      else if (staleDraft) updateSync('다른 기기에서 공유 명령을 변경했습니다. 현재 공유 명령을 확인하세요. 편집 중인 내용은 그대로 두었습니다.',true);
      else updateSync(session.role==='owner'?'계정이 연결되었습니다. 공유 저장을 누르면 다른 기기에서 읽을 수 있습니다.':
        '읽기 전용입니다. 공유 명령을 수정할 수 없습니다.');
      return settled;
    }
    async function refresh(options){
      lastChecked=Date.now();
      let next;
      try {next=await query('GET');}
      catch(error) {
        if(session&&error.status!==401)sharedReadFailed=true;
        throw error;
      }
      if(options?.keepDraft&&dirty&&session?.role==='owner'&&next.role==='reader') loseSession();
      else {
        recordRead(next);
        applySession(next,options);
      }
      if (next.role==='reader') await loadAccount();
      else void refreshPc();
    }
    pcExport?.addEventListener('click',()=>{
      if(syncing||session?.role!=='owner'||!session.command||session.expired||sharedRevisionMismatch)return;
      busy(async()=>{
        try{
          const exported=await pcQuery('POST',{action:'export',revision:session.revision});
          offerCommandDownload(exported,doc,win);
          setStatus('저장된 공유본을 받았습니다. 20분 안에 Stock 터미널에서 적용하세요.');
        }catch(error){
          if(error.status===401)throw error;
          if(error.status===409)await refresh({keepDraft:true});
          setStatus('PC 반영 확인 파일을 받지 못했습니다. 최신 공유본과 종료일을 확인하세요.',true);
        }
      });
    });
    passkey?.addEventListener('click',()=>{
      if(!canSignIn()||!confirmPasskeyTransition(win,accountInfo)) return;
      busy(async()=>{
        updateSync('패스키 로그인 중');
        try {await runOwnerPasskey(win,'login');}
        catch(error){updateSync(passkeyError(error),true);return;}
        // Load the shared record with the new session cookie. Keep unsubmitted local changes, if any.
        await refresh({keepDraft:true});
      }).then(()=>{if(session?.role==='owner') el('refresh').focus?.();});
    });
    unlockForm.addEventListener('submit',event=>{
      event.preventDefault();
      const token=credential.value.trim();
      credential.value='';
      if(!token) return;
      busy(async()=>{
        await query('POST',{token});
        await refresh({keepDraft:true});
      });
    });
    el('refresh').addEventListener('click',()=>{
      if(dirty&&!win.confirm('이 기기에서 편집 중인 내용을 버리고 최신 공유본을 불러올까요?')) return;
      busy(()=>refresh());
    });
    el('lock').addEventListener('click',()=>{
      if(dirty&&!win.confirm('저장하지 않은 내용을 버리고 이 기기를 잠글까요?')) return;
      busy(async()=>{
        await query('DELETE');
        session=null;
        pcReceipt=null;
        pcGeneration++;
        sharedRead=null;
        sharedReadFailed=false;
        sharedRevisionMismatch=false;
        dirty=false;
        staleDraft=false;
        unconfirmed=null;
        clearEditBase();
        show(draft);
        await loadAccount();
        updateSync('이 기기를 잠갔습니다. 공유본을 열려면 다시 로그인하세요.');
      });
    });
    loadDraft?.addEventListener('click',()=>{
      if(session?.role!=='owner'||syncing||staleDraft||!hasLocalDraft) return;
      if(dirty&&!win.confirm('편집 중인 내용을 이 기기에 저장한 초안으로 바꿀까요?')) return;
      show(draft);
      rememberEditBase();
      dirty=true;
      guardEdits();
      const expired=draft.untilDate&&draft.untilDate<koreanCommandDay();
      setStatus(expired?'이 기기의 초안이 만료됐습니다. 종료일을 고친 뒤 공유 저장하세요.':
        '이 기기의 초안을 편집기에 불러왔습니다. 공유 저장 전에는 다른 기기에 보이지 않습니다.',!!expired);
    });
    keepLocal?.addEventListener('click',()=>{
      if(session?.role!=='owner'||!staleDraft||!dirty||syncing) return;
      const reviewed=session.revision;
      busy(async()=>{
        await refresh({keepDraft:true});
        if(session?.role!=='owner') return;
        if(session.revision!==reviewed){
          updateSync('공유본이 다시 바뀌었습니다. 새 공유 명령을 확인한 뒤 편집본 유지를 다시 선택하세요.',true);
          return;
        }
        const latest=session.command??blank();
        const localUntil=mode.value==='normal'?null:until.value||null;
        // Mode and date form a single rule: never combine one from each draft.
        const modeChanged=!editBase||mode.value!==editBase.mode||localUntil!==editBase.untilDate;
        const noteChanged=!editBase||note.value!==editBase.note;
        show({...latest,
          ...(modeChanged?{mode:mode.value,untilDate:localUntil}:{}),
          ...(noteChanged?{note:note.value}:{}),
        });
        rememberEditBase();
        staleDraft=false;
        setStatus('편집한 항목은 유지했고, 나머지는 최신 공유본으로 맞췄습니다. 확인 후 공유 저장을 누르세요.');
        updateSync('최신 공유본을 확인했습니다. 편집 중인 내용은 아직 공유되지 않았습니다.');
      });
    });
    publish.addEventListener('click',()=>{
      if(session?.role!=='owner'||staleDraft||syncing) return;
      const record=read();
      if(!record) return;
      busy(async()=>{
        if(!dirty) {
          rememberEditBase();
          dirty=true;
        }
        try {session=await query('PUT',record,editRevision);}
        catch(error){
          if(error.status!==409) {
            if(!error.status||error.status>=500&&error.code!=='not-configured') {
              unconfirmed=record;
              error.unconfirmed=true;
            }
            throw error;
          }
          staleDraft=true;
          try {await refresh({keepDraft:true});}
          catch(reloadError) {if(reloadError.status===401) throw reloadError;updateSync(failure(error),true);}
          return;
        }
        dirty=false;
        unconfirmed=null;
        clearEditBase();
        show(session.command);
        sharedReadFailed=false;
        setStatus('웹에 공유 저장했습니다. 운영 PC의 조회와 Claude 반영은 별도입니다.');
        updateSync('같은 계정으로 로그인한 다른 기기에도 반영됩니다.');
        void refreshPc();
      });
    });
    const panel=form.closest?.('[data-desk-view="commands"]');
    const visible=()=>!panel?.hidden&&doc.visibilityState!=='hidden';
    function checkVisible(){
      if(!visible()) return;
      if(session)paint();
      if(polling||(!session&&dirty)||Date.now()-lastChecked<15000) return;
      busy(async()=>{
        retryLater=false;
        try {await refresh({keepDraft:true});}
        catch(error) {
          if(error.status!==401||session) {
            retryLater=error.code!=='not-configured';
            throw error;
          }
          await loadAccount();
          updateSync(canSignIn()?'패스키로 로그인하면 최신 공유본이 열립니다.':
            (accountInfo?.active||accountInfo?.pending)&&!supportsPasskeys(win)?
              '이 브라우저는 패스키를 지원하지 않습니다. 최신 Chrome, Edge, Safari에서 열어 주세요.':
              '공유 명령을 열려면 운영자 계정에 로그인하세요.');
        }
      });
    }
    async function poll(){
      if(!visible()||syncing||polling) return;
      if(!session) {
        // There is no refresh button before the first successful read.
        if(retryLater) checkVisible();
        return;
      }
      paint();
      if(Date.now()-lastChecked<25000)return;
      const previous=session;
      const stillCurrent=()=>session===previous&&!syncing&&visible();
      polling=true;
      lastChecked=Date.now();
      try {
        const next=await query('GET');
        if(!stillCurrent()) return;
        recordRead(next);
        if(next.revision!==previous.revision||next.role!==previous.role||next.effectiveMode!==previous.effectiveMode||next.expired!==previous.expired){
          if(dirty&&previous.role==='owner'&&next.role==='reader'){
            await busy(async()=>{loseSession();await loadAccount();});
            return;
          }
          const settled=applySession(next,{keepDraft:true});
          if(!staleDraft&&!settled) updateSync('다른 기기의 변경사항 또는 만료 상태를 반영했습니다.');
        } else if(unconfirmed) {
          updateSync('앞서 보낸 저장은 공유본에 반영되지 않았습니다. 공유 저장을 다시 누르세요.',true);
        }
        paint();
        void refreshPc();
      }catch(error) {
        if(!stillCurrent())return;
        if(error.status===401)await busy(async()=>{loseSession();await loadAccount();});
        else {
          // Keep the last verified snapshot, but mark that it is not current.
          sharedReadFailed=true;
          paint();
        }
      }finally{polling=false;}
    }
    paint();
    checkVisible();
    if(panel&&win.MutationObserver) new win.MutationObserver(checkVisible).observe(panel,{attributes:true,attributeFilter:['hidden']});
    doc.addEventListener('visibilitychange',checkVisible);
    win.setInterval?.(poll,30000);
    win.addEventListener?.('online',()=>{
      lastChecked=0;
      void poll();
    });
  }
  download.addEventListener('click',()=>{
    const record=read();
    if (!record) return;
    try {
      offerCommandDownload(record,doc,win);
      setStatus('JSON 다운로드를 시작했습니다. 터미널에서 파일을 직접 가져오세요.');
    } catch {
      setStatus('다운로드를 시작하지 못했습니다. 브라우저의 다운로드 설정을 확인하세요.',true);
    }
  });
}

if (typeof document!=='undefined' && typeof window!=='undefined') startCommandForm(document,window);
