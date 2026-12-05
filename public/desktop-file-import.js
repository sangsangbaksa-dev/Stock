import {parseFlowImport} from './flow-observation.js';

const legacyKeys=['market-desk.desktop.v1','market-desk.desktop.debates.v1'];
const maxFileBytes=4*1024*1024;
const cleanupNotice='이전 브라우저 저장 기록의 삭제를 확인하지 못했습니다. 공유 기기에서는 이 사이트의 저장 데이터를 지우세요.';

// Never read or migrate the raw prior upload into the new tab.
function removeLegacy(getStorage) {
  let storage, ok=true;
  try {storage=getStorage();} catch {return false;}
  for(const key of legacyKeys) {
    try {storage.removeItem(key);} catch {ok=false;}
  }
  return ok;
}

export function startDesktopFileImport({input,clear,getStorage,feedback,apply,reset}) {
  let revision=0;
  if(!removeLegacy(getStorage)) feedback(cleanupNotice);
  input.addEventListener('change',async()=>{
    const file=input.files?.[0];
    if(!file) return;
    const token=++revision;
    function report(text) {if(token===revision) feedback(text);}
    try {
      if(file.size>maxFileBytes) return report('4MB 이하의 결과 파일을 선택하세요.');
      let content;
      try { content=await file.text(); }
      catch { return report('선택한 파일을 읽을 수 없습니다.'); }
      if(token!==revision) return;
      let value;
      try { value=JSON.parse(content); }
      catch { return report('유효한 JSON 파일인지 확인하세요.'); }
      let parsed;
      try { parsed=parseFlowImport(value); }
      catch { return report('한국장 결과·점검 기록의 형식과 점검 시각을 확인하세요.'); }
      apply(parsed);
      report(parsed.state
        ? '파일 기록을 이 탭에만 불러왔습니다. 새로고침하거나 닫으면 사라집니다.'
        : '이 탭의 연결도에 점검 기록을 추가했습니다. 투자 현황은 그대로입니다.');
    } finally {
      if(token===revision) input.value='';
    }
  });
  clear.addEventListener('click',()=>{
    revision++;
    input.value='';
    reset();
    input.focus();
    feedback(removeLegacy(getStorage)?'이 탭의 터미널 기록을 지웠습니다.':cleanupNotice);
  });
}
