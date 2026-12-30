import {readJsonText} from './file-json-text.js';
import {parseFlowImport,isDemoFlowInput} from './flow-observation.js';

import {cleanupNotice,removeLegacy} from './desktop-legacy.js';

const maxFileBytes=4*1024*1024;
// 새 사이트(site-data.js)가 같은 탭에 보관하는 결과 파일의 키.
export const sharedFileKey='market-desk:site-file';

// 새 사이트에서 연 파일을 읽기만 한다. 직접 고른 파일과 같은 검증기를 통과해야 한다.
// 없거나 예시면 null, 검증에 실패하면 {parsed:null}.
export function readSharedFile(getSession,{now=Date.now()}={}) {
  let content;
  try {content=getSession()?.getItem(sharedFileKey);} catch {return null;}
  if(!content) return null;
  if(content.length>maxFileBytes) return {parsed:null};
  try {
    const value=JSON.parse(content);
    if(isDemoFlowInput(value)) return null;
    const parsed=parseFlowImport(value,{now});
    return parsed.state?{parsed}:null;
  } catch {return {parsed:null};}
}
export function forgetSharedFile(getSession) {
  try {
    const session=getSession();
    if(!session?.getItem(sharedFileKey)) return false;
    const removed=session.removeItem(sharedFileKey);
    return removed!==false&&session.getItem(sharedFileKey)===null;
  } catch {return false;}
}

export function startDesktopFileImport({input,clear,getStorage,feedback,apply,reset}) {
  let revision=0;
  if(!removeLegacy(getStorage)) feedback(cleanupNotice);
  const importSelected=async()=>{
    const file=input.files?.[0];
    if(!file) return;
    const token=++revision;
    function report(text) {if(token===revision) feedback(text);}
    try {
      if(file.size>maxFileBytes) return report('4MB 이하의 결과 파일을 선택하세요.');
      let content;
      try { content=await readJsonText(file); }
      catch { return report('선택한 파일을 읽을 수 없습니다.'); }
      if(token!==revision) return;
      let value;
      try { value=JSON.parse(content); }
      catch { return report('유효한 JSON 파일인지 확인하세요.'); }
      // The old desk cannot maintain a separate example ledger/history.
      // Never blend example files with the user's paper record.
      if(isDemoFlowInput(value))return report('예시 파일은 기존 투자 기록 화면에 불러오지 않습니다. 새 대시보드에서 예시로 확인해 주세요.');
      let parsed;
      try { parsed=parseFlowImport(value); }
      catch(error) {
        const contradiction=/^(\d{4}-\d{2}-\d{2}) (거래일 표가 확인된 개장·휴장일과 다릅니다\.|확인된 개장 시각과 다릅니다\.)$/.exec(error?.message||'');
        return report(contradiction?contradiction[0]:'한국장 결과·점검 기록의 형식과 점검 시각을 확인하세요.');
      }
      apply(parsed);
      report(parsed.state
        ? '파일 기록을 이 탭에만 불러왔습니다. 새로고침하거나 닫으면 사라집니다.'
        : '이 탭의 연결도에 점검 기록을 추가했습니다. 투자 현황은 그대로입니다.');
    } finally {
      if(token===revision) input.value='';
    }
  };
  input.addEventListener('change',importSelected);
  clear.addEventListener('click',()=>{
    revision++;
    input.value='';
    const note=reset();
    input.focus();
    feedback(removeLegacy(getStorage)?['이 탭의 터미널 기록을 지웠습니다.',note].filter(Boolean).join(' '):cleanupNotice);
  });
  // Navigation loads the desk runtime lazily. A file may already have been
  // selected before this module registers its listener. Consume it once.
  if(input.files?.[0])void importSelected();
}
