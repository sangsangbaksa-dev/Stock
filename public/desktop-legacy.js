const legacyKeys=['market-desk.desktop.v1','market-desk.desktop.debates.v1'];
export const cleanupNotice='이전 브라우저 저장 기록의 삭제를 확인하지 못했습니다. 공유 기기에서는 이 사이트의 저장 데이터를 지우세요.';

// Never read or migrate the raw prior upload into the new tab.
export function removeLegacy(getStorage) {
  let storage, ok=true;
  try {storage=getStorage();} catch {return false;}
  for(const key of legacyKeys) {
    try {storage.removeItem(key);} catch {ok=false;}
  }
  return ok;
}
