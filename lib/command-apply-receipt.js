import {randomBytes} from 'node:crypto';
import {commandOrigin,legacyCommandOwner} from './command-sync.js';
import {getPasskeyOwner,readPasskeySession,sealPasskeySession} from './owner-passkey-session.js';
import {isOperatorCommandExpired} from './krx-operator-command.js';
import {applyClaims,commandApplyKind,commandApplyLifetime,commandApplyPurpose,commandDigest,commandRevision,digestFormat} from './command-apply-format.js';

const fail=(res,status,error)=>res.status(status).json({error});
const respond=(res,value)=>res.status(200).json(value);
const json=(req)=>{
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')) throw Error('media');
  const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
  if(!raw||Buffer.byteLength(raw)>4096) throw Error('body');
  const data=JSON.parse(raw);
  if(!data||typeof data!=='object'||Array.isArray(data)) throw Error('body');
  return data;
};
const fields=(object,keys)=>Object.keys(object).sort().join(',')===keys;
const latest=(record,item)=>!!(record&&item&&record.revision===item.revision&&record.commandDigest===commandDigest(item.command));
const reply=record=>({revision:record.revision,receivedAt:record.receivedAt});

export function commandApplyHandler({commandStore,receiptStore,config,legacyOwnerActive=async()=>false,clock=()=>new Date(),origin=commandOrigin}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
    res.setHeader('Vary','Cookie, Origin');
    const method=req.method;
    if(!['GET','POST'].includes(method)){
      res.setHeader('Allow','GET, POST');
      return fail(res,405,'method');
    }
    const keys=config(), secret=keys?.passkeySecret;
    if(!keys?.storage||!secret)return fail(res,503,'not-configured');
    if(req.headers.origin&&req.headers.origin!==origin)return fail(res,403,'origin');
    let body=null;
    if(method==='POST'){
      try{body=json(req);}catch{return fail(res,400,'invalid');}
    }
    try{
      if(['validate','confirm'].includes(body?.action)){
        if(!fields(body,'action,commandDigest,token')||!digestFormat(body.commandDigest))return fail(res,400,'invalid');
        const now=clock();
        const claims=applyClaims(readPasskeySession(commandApplyPurpose,body.token,secret,now,commandApplyLifetime),now);
        if(!claims||claims.commandDigest!==body.commandDigest)return fail(res,401,'receipt');
        const [current,old]=await Promise.all([commandStore.read(),receiptStore.read()]);
        if(!latest(claims,current)||isOperatorCommandExpired(current?.command,clock()))return fail(res,409,'revision');
        if(old&&old.nonce!==claims.nonce&&old.issuedAt>=claims.issuedAt)return fail(res,409,'newer-receipt');
        if(body.action==='validate')return respond(res,{revision:claims.revision,validated:true});
        if(old?.nonce===claims.nonce)return respond(res,reply(old));
        const received=clock();
        if(!applyClaims(claims,received))return fail(res,401,'receipt');
        const record={version:1,revision:claims.revision,commandDigest:claims.commandDigest,nonce:claims.nonce,
          issuedAt:claims.issuedAt,receivedAt:received.toISOString()};
        if(!await receiptStore.write(record,old?.etag??null))return fail(res,409,'race');
        return respond(res,reply(record));
      }
      const now=clock();
      const owner=getPasskeyOwner(req.headers.cookie,secret,now)||
        legacyCommandOwner(req.headers.cookie,keys,now)&&!await legacyOwnerActive();
      if(!owner)return fail(res,401,'unauthorized');
      if(method==='GET'){
        const [current,old]=await Promise.all([commandStore.read(),receiptStore.read()]);
        return respond(res,{currentRevision:current?.revision??null,lastApplied:old?reply(old):null,verifiedCurrent:latest(old,current)});
      }
      if(req.headers.origin!==origin)return fail(res,403,'origin');
      if(!fields(body,'action,revision')||body.action!=='export'||!commandRevision(body.revision))return fail(res,400,'invalid');
      const item=await commandStore.read(), issued=clock();
      if(!item||item.revision!==body.revision||isOperatorCommandExpired(item.command,issued))return fail(res,409,'revision');
      const claims={revision:item.revision,commandDigest:commandDigest(item.command),nonce:randomBytes(16).toString('hex'),
        issuedAt:issued.getTime()};
      const receiptToken=sealPasskeySession(commandApplyPurpose,claims,secret,issued,commandApplyLifetime);
      return respond(res,{version:1,kind:commandApplyKind,command:item.command,receiptToken});
    }catch{return fail(res,503,'store-unavailable');}
  };
}
