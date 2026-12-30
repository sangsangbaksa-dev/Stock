// 패스키(WebAuthn). 옵션을 받고, Windows Hello 를 띄우고, 결과 JSON 만 돌려준다.
export function supported(){
  return typeof PublicKeyCredential!=='undefined'&&typeof PublicKeyCredential.parseRequestOptionsFromJSON==='function'&&!!navigator.credentials;
}
function need(){if(!supported())throw Object.assign(Error('이 창에서는 패스키를 쓸 수 없어요. 최신 Edge 앱 창으로 열어 주세요.'),{code:'unsupported'});}

export async function createPasskey(options){
  need();
  const c=await navigator.credentials.create({publicKey:PublicKeyCredential.parseCreationOptionsFromJSON(options)});
  return c.toJSON();
}
export async function usePasskey(options,signal){
  need();
  const c=await navigator.credentials.get({publicKey:PublicKeyCredential.parseRequestOptionsFromJSON(options),signal});
  return c.toJSON();
}
export function passkeyMessage(error){
  if(error?.name==='NotAllowedError'||error?.name==='AbortError')return '패스키 인증이 취소됐거나 시간이 지났어요. 주문은 전송하지 않았어요.';
  if(error?.name==='InvalidStateError')return '이 PC에 이미 등록된 패스키가 있어요.';
  if(error?.name==='SecurityError')return '패스키는 http://localhost:31847 주소에서만 동작해요. 바탕화면 바로가기로 다시 열어 주세요.';
  return error?.message||'패스키 인증에 실패했어요.';
}
