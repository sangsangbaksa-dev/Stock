import {createHash,createHmac,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {cookieValue,readPasskeySession,sealPasskeySession,setPasskeyCookie,passkeyOrigin} from './owner-passkey-session.js';

const derive=promisify(scrypt),sessionCookie='__Host-md-member';
const sessionSeconds=12*3600,windowMs=5*60*1000, attemptsPerWindow=120,attemptsPerSource=8;
const idPattern=/^[a-z0-9][a-z0-9._-]{2,31}$/;
const forbidden=new Set(['waldo','admin','administrator','operator','root']);
const iso=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const hex=(value,n)=>typeof value==='string'&&value.length===n&&/^[a-f0-9]+$/.test(value);
const utf8=value=>Buffer.byteLength(value,'utf8');
const noteLimit=16000;
const keyFor=id=>'members/'+createHash('sha256').update(id).digest('hex')+'.json';
const rateFile='member-auth-rate-v1.json';
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
function username(value){
  if(typeof value!=='string'||value.length>64)return null;
  const id=value.trim().toLowerCase();
  return idPattern.test(id)&&!forbidden.has(id)?id:null;
}
function password(value){
  return typeof value==='string'&&value.length<=128&&value.length>=12&&utf8(value)<=512&&
    !/[\u0000-\u001f\u007f]/u.test(value)&&value.trim().length>=12;
}
function validText(value){
  return typeof value==='string'&&value.length<=noteLimit&&utf8(value)<=noteLimit&&
    !/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value);
}
function account(value,id){
  if(!exact(value,['version','id','salt','hash','createdAt','guide','updatedAt'])||
    value.version!==1||value.id!==id||!hex(value.salt,32)||!hex(value.hash,128)||!iso(value.createdAt)||
    !validText(value.guide)||!iso(value.updatedAt)||value.updatedAt<value.createdAt)throw Error('member-record');
  return value;
}
function passBytes(value,salt){
  // Session signing can rotate without changing or clearing credentials.
  return derive(Buffer.from(value,'utf8'),Buffer.from(salt,'hex'),64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
}
const purpose='member-account-v1';
function session(secret,header,now){
  const claims=readPasskeySession(purpose,cookieValue(header,sessionCookie),secret,now,sessionSeconds);
  return claims&&username(claims.member)===claims.member?claims.member:null;
}
const online=(req,origin)=>req.headers?.origin===origin;
function keyForSource(req,secret){
  // On the configured Vercel deployment this is platform-set, not X-Forwarded-For.
  // Unknown sources share one bucket rather than bypassing throttling.
  const text=req.headers?.['x-vercel-forwarded-for'];
  const source=typeof text==='string'&&/^[0-9a-fA-F:.]{1,64}$/.test(text)?text:'unknown';
  return createHmac('sha256',Buffer.from(secret,'hex')).update('market-desk member rate v1\0').update(source).digest('hex');
}
function rateState(record,window){
  if(!record)return {version:1,window,total:0,sources:{}};
  if(!exact(record,['version','window','total','sources'])||record.version!==1||
    !Number.isSafeInteger(record.window)||record.window>window||
    !Number.isSafeInteger(record.total)||record.total<0||record.total>attemptsPerWindow||
    !record.sources||typeof record.sources!=='object'||Array.isArray(record.sources)||
    Object.keys(record.sources).length>attemptsPerWindow||
    !Object.entries(record.sources).every(([k,v])=>hex(k,64)&&Number.isSafeInteger(v)&&v>=1&&v<=attemptsPerSource))
    throw Error('member-rate');
  if(Object.values(record.sources).reduce((a,b)=>a+b,0)!==record.total)throw Error('member-rate');
  return record.window===window?record:{version:1,window,total:0,sources:{}};
}
async function takeAttempt(store,source,now){
  const window=Math.floor(+now/windowMs);
  for(let n=0;n<4;n++){
    const raw=await store.read(rateFile),old=rateState(raw?.value,window);
    const count=old.sources[source]??0;
    if(old.total>=attemptsPerWindow||count>=attemptsPerSource)return false;
    const saved=await store.write(rateFile,{...old,total:old.total+1,sources:{...old.sources,[source]:count+1}},raw?.revision??null);
    if(saved)return true;
  }
  return false;
}
function bodyOf(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers?.['content-type']??''))return null;
  // Vercel parses req.body on access and throws there for malformed JSON.
  try{
    const body=req.body;
    if(typeof body!=='string')return body??null;
    return utf8(body)>40000?null:JSON.parse(body);
  }catch{return null;}
}
function publication(record,revision){
  return {status:'member',id:record.id,text:record.guide,updatedAt:record.updatedAt,revision};
}

export function memberAccountHandler({store,config,clock=()=>new Date(),origin=passkeyOrigin,allowSignup=false}){
  return async(req,res)=>{
    const send=(status,body)=>res.status(status).json(body);
    res.setHeader('Cache-Control','no-store, private');
    res.setHeader('Vary','Cookie, Origin');
    if(!['GET','POST'].includes(req.method))return send(405,{error:'method'});
    if(req.method==='POST'&&!online(req,origin))return send(403,{error:'origin'});
    const secret=config();
    if(!hex(secret?.toLowerCase?.(),64))return send(503,{error:'not-configured'});
    const now=clock();
    let id;
    try{
      id=session(secret,req.headers?.cookie,now);
      if(req.method==='GET'){
        if(!id)return send(200,{status:'signed-out'});
        const entry=await store.read(keyFor(id));
        if(!entry)return send(200,{status:'signed-out'});
        return send(200,publication(account(entry.value,id),entry.revision));
      }
      const data=bodyOf(req),action=data?.action;
      if(action==='logout'&&exact(data,['action'])){
        res.setHeader('Set-Cookie',setPasskeyCookie(sessionCookie,'',0));
        return send(200,{status:'signed-out'});
      }
      if(action==='guide-save'){
        if(!id)return send(401,{error:'sign-in'});
        if(!exact(data,['action','accountId','text','revision'])||username(data.accountId)!==data.accountId||
          !validText(data.text)||typeof data.revision!=='string'||
          data.revision.length<1||data.revision.length>256)return send(400,{error:'guide-input'});
        // A second tab can switch the host cookie while this tab is editing.
        // Bind intent to the account as well as the store's opaque version.
        if(data.accountId!==id)return send(409,{error:'account-changed'});
        const file=keyFor(id),entry=await store.read(file);
        if(!entry)return send(401,{error:'sign-in'});
        const record=account(entry.value,id);
        // Retrying an already accepted, identical guide creates no newer revision.
        if(record.guide===data.text)return send(200,publication(record,entry.revision));
        if(entry.revision!==data.revision)return send(409,{error:'guide-conflict'});
        const next={...record,guide:data.text,updatedAt:new Date(Math.max(+now,Date.parse(record.updatedAt))).toISOString()};
        const saved=await store.write(file,next,entry.revision);
        if(!saved)return send(409,{error:'guide-conflict'});
        return send(200,publication(next,saved.revision));
      }
      if(action==='signup'&&!allowSignup)return send(403,{error:'signup-closed'});
      if(!['signup','login'].includes(action)||!exact(data,['action','id','password']))return send(400,{error:'invalid'});
      const wanted=username(data.id),candidate=data.password;
      if(!wanted||!password(candidate))return send(400,{error:'credentials-input'});
      if(!await takeAttempt(store,keyForSource(req,secret),now)){
        res.setHeader('Retry-After','300');
        return send(429,{error:'rate'});
      }
      const file=keyFor(wanted);
      let record,rev;
      if(action==='signup'){
        const salt=randomBytes(16).toString('hex');
        const hash=(await passBytes(candidate,salt)).toString('hex');
        record={version:1,id:wanted,salt,hash,createdAt:now.toISOString(),guide:'',updatedAt:now.toISOString()};
        const created=await store.write(file,record,null);
        if(!created)return send(409,{error:'id-taken'});
        rev=created.revision;
      } else {
        const entry=await store.read(file);
        record=entry?account(entry.value,wanted):null;
        const actual=await passBytes(candidate,record?.salt??'0'.repeat(32));
        const matched=timingSafeEqual(actual,Buffer.from(record?.hash??'0'.repeat(128),'hex'));
        if(!record||!matched)return send(401,{error:'credentials'});
        rev=entry.revision;
      }
      res.setHeader('Set-Cookie',setPasskeyCookie(sessionCookie,sealPasskeySession(purpose,{member:wanted},secret,now,sessionSeconds),sessionSeconds));
      return send(action==='signup'?201:200,publication(record,rev));
    }catch{
      return send(503,{error:'unavailable'});
    }
  };
}
