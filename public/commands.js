const key='market-desk-command-draft-v1';
const modes=new Set(['normal','urgent-only','observe-only']);
const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const blank=()=>({version:1,mode:'normal',untilDate:null,note:''});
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
  let draft=blank();
  let healthyStorage=true;
  const setStatus=(message,error=false)=>{
    status.textContent=message;
    status.dataset.error=String(error);
  };
  try {
    draft=restoreCommandDraft(win.localStorage.getItem(key));
  } catch {
    healthyStorage=false;
    setStatus('저장된 명령을 열 수 없습니다. 새로 작성하거나 JSON으로 내려받으세요.',true);
  }
  mode.value=draft.mode;
  until.value=draft.untilDate||'';
  note.value=draft.note;
  function dates() {
    const restricted=mode.value!=='normal';
    until.disabled=!restricted;
    until.required=restricted;
    until.min=koreanCommandDay();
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
  form.addEventListener('submit',event=>event.preventDefault());
  form.addEventListener('input',()=>{
    dates();
    setStatus('변경사항이 아직 저장되지 않았습니다.');
  });
  mode.addEventListener('change',dates);
  save.addEventListener('click',()=>{
    const record=read();
    if (!record) return;
    try {
      win.localStorage.setItem(key,JSON.stringify(record));
      setStatus('이 브라우저에만 저장했습니다. 터미널에는 아직 적용되지 않았습니다.');
    } catch {
      setStatus('이 브라우저에서 저장하지 못했습니다. JSON 다운로드는 사용할 수 있습니다.',true);
    }
  });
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
