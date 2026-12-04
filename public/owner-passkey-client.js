const endpoint='/api/owner-passkey';
const errors={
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
  const response=await win.fetch(endpoint,{method,cache:'no-store',credentials:'same-origin',
    ...(payload?{headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{}),
  });
  const result=await response.json();
  if(!response.ok)throw Error(result.error);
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
  return error.name==='NotAllowedError'||error.message==='cancelled'?'패스키 인증을 완료하지 않았습니다.':
    errors[error.message]??'패스키 요청을 처리하지 못했습니다. 다시 시도하세요.';
}
