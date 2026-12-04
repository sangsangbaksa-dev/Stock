import * as webauthn from '@simplewebauthn/server';
import {createHash} from 'node:crypto';
import {
  challengeLifetime,clearPasskeyOwner,cookieValue,getPasskeyOwner,loginLifetime,ownerAccountName,ownerHandle,
  passkeyHost,passkeyOrigin,passkeySession,passkeyTransaction,readPasskeySession,sealPasskeySession,setPasskeyCookie,
} from './owner-passkey-session.js';

const pendingTime=30*60*1000;
const fail=(res,status,error)=>res.status(status).json({error});
const txClear=()=>setPasskeyCookie(passkeyTransaction,'',0);
const fingerprint=challenge=>createHash('sha256').update(challenge).digest('hex');
const trimUsed=(record,now)=>(record?.used??[]).filter(entry=>entry.exp>now);
const allowedTransports=new Set(['ble','cable','hybrid','internal','nfc','smart-card','usb']);

export function ownerPasskeyHandler({store,config,legacyOwner,clock=()=>new Date(),origin=passkeyOrigin,rpID=passkeyHost,adapter=webauthn}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
    res.setHeader('Vary','Cookie');
    const method=req.method;
    if(!['GET','POST','DELETE'].includes(method)){
      res.setHeader('Allow','GET, POST, DELETE');
      return fail(res,405,'method');
    }
    if(req.headers.origin&&req.headers.origin!==origin || method!=='GET'&&req.headers.origin!==origin) return fail(res,403,'origin');
    if(method==='DELETE'){
      res.setHeader('Set-Cookie',[clearPasskeyOwner(),txClear()]);
      return res.status(200).json({ok:true});
    }
    const secret=config();
    if(!secret) return method==='GET'?res.status(200).json({enabled:false}):fail(res,503,'not-configured');
    const now=clock(),time=now.getTime();
    const account=getPasskeyOwner(req.headers.cookie,secret,now);
    let payload;
    if(method==='POST'){
      const mime=req.headers['content-type']??'';
      try{
        if(!/^application\/json(?:\s*;|$)/i.test(mime)) return fail(res,415,'media');
        const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
        if(!raw||Buffer.byteLength(raw)>32768) return fail(res,400,'request');
        payload=JSON.parse(raw);
        if(!payload||!['register-options','register-verify','login-options','login-verify'].includes(payload.action))return fail(res,400,'request');
        if(payload.action.endsWith('verify')&&!payload.response?.id)return fail(res,400,'request');
      }catch{return fail(res,400,'request');}
    }
    try{
      const record=await store.read();
      const active=!!record?.activatedAt;
      const pending=!!record&&!active&&record.pendingUntil>time;
      const canRegister=active?!!account&&record.credentials.length<5:!!legacyOwner(req.headers.cookie,now)&&!pending;
      if(method==='GET')return res.status(200).json({
        enabled:true,active,pending,canRegister,account,
        ...(account&&active?{count:record.credentials.length}:{}),
      });
      const registering=payload.action.startsWith('register');
      if(registering&&!canRegister)return fail(res,403,pending?'pending':'owner-required');
      if(!registering&&!active&&!pending)return fail(res,404,'unregistered');
      if(payload.action.endsWith('options')){
        const options=registering?await adapter.generateRegistrationOptions({
          rpName:'Market Desk',rpID,userName:ownerAccountName,userDisplayName:ownerAccountName,userID:ownerHandle,
          attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'},
          excludeCredentials:active?record.credentials.map(c=>({id:c.id,transports:c.transports})):[],
        }):await adapter.generateAuthenticationOptions({rpID,userVerification:'required'});
        const data=sealPasskeySession('tx',{challenge:options.challenge,registering},secret,now,challengeLifetime);
        res.setHeader('Set-Cookie',setPasskeyCookie(passkeyTransaction,data,challengeLifetime));
        return res.status(200).json(options);
      }
      res.setHeader('Set-Cookie',txClear());
      const tx=readPasskeySession('tx',cookieValue(req.headers.cookie,passkeyTransaction),secret,now,challengeLifetime);
      if(!tx||tx.registering!==registering||typeof tx.challenge!=='string')return fail(res,400,'expired');
      const digest=fingerprint(tx.challenge);
      const used=trimUsed(record,time);
      if(used.some(entry=>entry.digest===digest))return fail(res,409,'used');
      // At most 100 consumed challenges fit in the per-account rolling five-minute window.
      if(used.length>=100)return fail(res,429,'busy');
      used.push({digest,exp:tx.exp*1000});
      const common={expectedChallenge:tx.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true};
      if(registering){
        let credential;
        try{
          const checked=await adapter.verifyRegistrationResponse({...common,response:payload.response});
          if(!checked.verified||!checked.registrationInfo) return fail(res,401,'verification');
          credential=checked.registrationInfo.credential;
        }catch{return fail(res,401,'verification');}
        const entry={id:credential.id,publicKey:Buffer.from(credential.publicKey).toString('base64url'),
          counter:credential.counter,createdAt:time,transports:(credential.transports??[]).filter(t=>allowedTransports.has(t))};
        const previous=active?record.credentials:[];
        if(previous.some(c=>c.id===entry.id))return fail(res,409,'registered');
        const saved=await store.save({version:1,credentials:[...previous,entry],activatedAt:record?.activatedAt??null,
          pendingUntil:active?record.pendingUntil:time+pendingTime,used},record?.revision??'empty');
        return saved?res.status(200).json({registered:true,active}):fail(res,409,'conflict');
      }
      const credentials=record.credentials;
      const key=credentials.find(c=>c.id===payload.response.id);
      const userHandle=payload.response.response?.userHandle;
      if(!key||userHandle&&userHandle!==ownerHandle.toString('base64url')) return fail(res,401,'verification');
      let newCounter;
      try{
        const checked=await adapter.verifyAuthenticationResponse({...common,response:payload.response,
          credential:{...key,publicKey:new Uint8Array(Buffer.from(key.publicKey,'base64url'))}});
        if(!checked.verified)return fail(res,401,'verification');
        newCounter=checked.authenticationInfo.newCounter;
      }catch{return fail(res,401,'verification');}
      const committed=await store.save({version:1,credentials:credentials.map(c=>c===key?{...c,counter:newCounter}:c),
        activatedAt:record.activatedAt??time,pendingUntil:record.pendingUntil,used},record.revision);
      if(!committed)return fail(res,409,'conflict');
      const cookie=sealPasskeySession('owner',{sub:ownerHandle.toString('base64url')},secret,now,loginLifetime);
      res.setHeader('Set-Cookie',[txClear(),setPasskeyCookie(passkeySession,cookie,loginLifetime)]);
      return res.status(200).json({loggedIn:true,activated:!active});
    }catch{return fail(res,503,'store-unavailable');}
  };
}
