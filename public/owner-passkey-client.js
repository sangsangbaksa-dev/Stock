const endpoint='/api/owner-passkey';
const address='패스키는 https://stock-market-desk-phi.vercel.app/ 에서만 쓸 수 있습니다. 그 주소로 다시 열어 주세요.';
const alreadyRegistered='이 기기나 패스키 관리자에 이미 등록된 패스키가 있습니다. 백업은 다른 기기나 보안 키에 추가하세요.';
export const setupNeeded='공유 저장소가 아직 설정되지 않았습니다. Vercel 프로젝트에 Blob 저장소와 MARKET_DESK_SESSION_SECRET을 넣고 다시 배포하면 열립니다.';
const errors={
  origin:address,
  registered:alreadyRegistered,
  'not-configured':setupNeeded,
  pending:'첫 패스키를 이미 등록했습니다. 그 패스키로 로그인해 전환을 마치세요.',
  unregistered:'등록된 패스키가 없습니다. 이 화면을 새로 열어 상태를 확인하세요.',
  busy:'확인 요청이 많습니다. 5분 뒤에 다시 시도하세요.',
  network:'서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.',
  timeout:'응답이 늦어 멈췄습니다. 잠시 후 다시 시도하세요.',
  server:'서버가 응답하지 못했습니다. 잠시 후 다시 시도하세요.',
  expired:'패스키 확인 시간이 끝났습니다. 다시 시작하세요.',
  conflict:'다른 기기에서 계정을 먼저 변경했습니다. 잠시 후 다시 시도하세요.',
  used:'이미 확인한 요청입니다. 새로 로그인하세요.',
  verification:'패스키를 확인하지 못했습니다. 등록한 패스키로 다시 시도하세요.',
  'store-unavailable':'계정 저장소에 연결하지 못했습니다. 잠시 후 다시 시도하세요.',
  'owner-required':'먼저 운영자 권한을 확인하세요.',
};

export function supportsPasskeys(win){
  const key=win.PublicKeyCredential;
  return typeof win.navigator?.credentials?.get==='function'&&typeof key?.parseRequestOptionsFromJSON==='function'&&
    typeof key?.prototype.toJSON==='function';
}

export async function requestOwner(win,method,payload){
  const signal=win.AbortSignal?.timeout?.(30000);
  let response,result;
  try{
    response=await win.fetch(endpoint,{method,cache:'no-store',credentials:'same-origin',...(signal?{signal}:{}),
      ...(payload?{headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{}),
    });
    result=await response.json();
  }catch(error){throw Error(error?.name==='TimeoutError'?'timeout':response?'server':'network');}
  if(!response.ok)throw Error(result?.error);
  return result;
}

export function confirmPasskeyTransition(win,account){
  return !account?.pending||win.confirm('등록한 패스키로 로그인하면 기존 관리 코드가 꺼집니다. 계속할까요?');
}

export async function runOwnerPasskey(win,action){
  if(!['register','login'].includes(action))throw Error('invalid');
  const registering=action==='register', key=win.PublicKeyCredential;
  const options=await requestOwner(win,'POST',{action:action+'-options'});
  const credential=registering?
    await win.navigator.credentials.create({publicKey:key.parseCreationOptionsFromJSON(options)}):
    await win.navigator.credentials.get({publicKey:key.parseRequestOptionsFromJSON(options)});
  if(!credential)throw Error('cancelled');
  await requestOwner(win,'POST',{action:action+'-verify',response:credential.toJSON()});
}

export function passkeyError(error){
  if(error.name==='NotAllowedError'||error.message==='cancelled')
    return '패스키 인증을 완료하지 않았습니다. 취소했거나 시간이 지났다면 버튼을 다시 누르세요.';
  if(error.name==='InvalidStateError')return alreadyRegistered;
  if(error.name==='SecurityError')return address;
  return Object.hasOwn(errors,error.message)?errors[error.message]:'패스키 요청을 처리하지 못했습니다. 다시 시도하세요.';
}
