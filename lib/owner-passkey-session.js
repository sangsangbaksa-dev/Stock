import {createHmac,timingSafeEqual} from 'node:crypto';

export const passkeyHost='stock-market-desk-phi.vercel.app';
export const passkeyOrigin='https://'+passkeyHost;
export const passkeySession='__Host-md-passkey';
export const passkeyTransaction='__Host-md-passkey-tx';
export const ownerHandle=Buffer.from('market-desk-operator-v1');
export const ownerAccountName='Waldo';
export const loginLifetime=12*3600;
export const challengeLifetime=5*60;
const keyPattern=/^[a-fA-F0-9]{64}$/;
const seconds=now=>Math.floor(now.getTime()/1000);
export const getPasskeySecret=(env=process.env)=>keyPattern.test(env.MARKET_DESK_SESSION_SECRET??'')?env.MARKET_DESK_SESSION_SECRET:null;
export const cookieValue=(header,name)=>typeof header==='string'?header.split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1):null;
export const setPasskeyCookie=(name,value,ttl)=>name+'='+value+'; Path=/; Max-Age='+ttl+'; Secure; HttpOnly; SameSite=Strict';

export function sealPasskeySession(purpose,value,secret,now,ttl) {
  const data=Buffer.from(JSON.stringify({...value,exp:seconds(now)+ttl})).toString('base64url');
  const digest=createHmac('sha256',Buffer.from(secret,'hex')).update('market-desk:'+purpose+':'+data).digest('base64url');
  return data+'.'+digest;
}

export function readPasskeySession(purpose,cookie,secret,now,ttl) {
  if(!keyPattern.test(secret??'')||typeof cookie!=='string'||cookie.length>1500||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]{43}$/.test(cookie)) return null;
  const [payload,provided]=cookie.split('.');
  const mac=createHmac('sha256',Buffer.from(secret,'hex')).update('market-desk:'+purpose+':'+payload).digest('base64url');
  if(!timingSafeEqual(Buffer.from(mac),Buffer.from(provided))) return null;
  try{
    const parsed=JSON.parse(Buffer.from(payload,'base64url').toString());
    return parsed.exp>seconds(now)&&parsed.exp<=seconds(now)+ttl&&Number.isSafeInteger(parsed.exp)?parsed:null;
  }catch{return null;}
}

export function getPasskeyOwner(header,secret,now=new Date()){
  const claims=readPasskeySession('owner',cookieValue(header,passkeySession),secret,now,loginLifetime);
  return claims?.sub===ownerHandle.toString('base64url') ?
    {name:ownerAccountName,expiresAt:new Date(claims.exp*1000).toISOString()}:null;
}
export const clearPasskeyOwner=()=>setPasskeyCookie(passkeySession,'',0);
