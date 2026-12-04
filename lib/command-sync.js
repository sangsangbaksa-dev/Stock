import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {parseOperatorCommand} from './krx-operator-command.js';
import {seoulDay} from './krx-universe.js';

export const commandOrigin='https://stock-market-desk-phi.vercel.app';
const cookieName='__Host-market-desk-command';
const lifetime=12*60*60;
const keyHash=/^[a-f0-9]{64}$/;
const credential=/^md_(owner|reader)_[A-Za-z0-9_-]{43}$/;
const equal=(a,b)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export const digest=value=>createHash('sha256').update(value).digest('hex');

function roleForToken(token,keys) {
  const role=credential.exec(token??'')?.[1];
  return role && equal(digest(token),keys[role]) ? role : null;
}
function signature(value,keys) {
  return createHmac('sha256',keys.owner).update(value).update(keys.reader).digest('hex');
}
function roleForCookie(value,keys,now) {
  const cookie=value?.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='));
  const session=cookie?.slice(cookieName.length+1);
  const match=/^(owner|reader)\.(\d{1,13})\.([a-f0-9]{64})$/.exec(session??'');
  if (!match) return null;
  const role=match[1], expiry=Number(match[2]), seconds=Math.floor(now.getTime()/1000);
  if (!(expiry>seconds&&expiry<=seconds+lifetime)) return null;
  return equal(signature(role+'.'+expiry,keys),match[3]) ? role : null;
}
function sessionCookie(role,keys,now) {
  const payload=role?role+'.'+(Math.floor(now.getTime()/1000)+lifetime):'';
  const value=payload?payload+'.'+signature(payload,keys):'';
  return cookieName+'='+value+'; Path=/; Max-Age='+(role?lifetime:0)+'; Secure; HttpOnly; SameSite=Strict';
}
const err=(res,code,error)=>res.status(code).json({error});
function readObject(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')) throw Error('content-type');
  const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
  if (!raw || Buffer.byteLength(raw)>8192) throw Error('body');
  const data=JSON.parse(raw);
  if (!data || typeof data!=='object' || Array.isArray(data)) throw Error('JSON');
  return data;
}
function view(item,role,now) {
  const command=item?.command??null;
  const expired=!!command?.untilDate&&command.untilDate<seoulDay(now);
  return {role,command:expired&&role==='reader'?{version:1,mode:'normal',untilDate:null,note:''}:command,
    updatedAt:item?.updatedAt??null,revision:item?.revision??'empty',
    expired,effectiveMode:!command||expired?'normal':command.mode};
}

export function commandSyncHandler({store,config,clock=()=>new Date(),origin=commandOrigin}) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
    res.setHeader('Vary','Cookie, Authorization');
    const method=req.method;
    if (!['GET','POST','PUT','DELETE'].includes(method)) {
      res.setHeader('Allow','GET, POST, PUT, DELETE');
      return err(res,405,'method');
    }
    const keys=config();
    if (!keyHash.test(keys?.owner??'') || !keyHash.test(keys?.reader??'') || !keys?.storage) return err(res,503,'not-configured');
    const auth=req.headers.authorization;
    const native=typeof auth==='string';
    if (typeof req.headers.origin==='string'&&req.headers.origin!==origin) return err(res,403,'origin');
    if (method!=='GET'&&!native&&req.headers.origin!==origin) return err(res,403,'origin');
    const now=clock();
    if (method==='DELETE') {
      res.setHeader('Set-Cookie',sessionCookie(null,keys,now));
      return res.status(200).json({ok:true});
    }
    if (method==='POST') {
      let candidate;
      try {candidate=readObject(req);}
      catch {return err(res,400,'invalid');}
      const role=Object.keys(candidate).length===1&&typeof candidate.token==='string'&&roleForToken(candidate.token,keys);
      if (!role) return err(res,401,'unauthorized');
      res.setHeader('Set-Cookie',sessionCookie(role,keys,now));
      return res.status(200).json({role});
    }
    const role=native?roleForToken(/^Bearer ([^ ]+)$/.exec(auth)?.[1],keys):roleForCookie(req.headers.cookie,keys,now);
    if (!role) return err(res,401,'unauthorized');
    if (method==='PUT' && role!=='owner') return err(res,403,'read-only');
    let command, revision;
    if (method==='PUT') {
      revision=req.headers['if-match'];
      if (typeof revision!=='string'||!(/^(?:"[\w.-]{1,128}"|[\w.-]{1,128})$/).test(revision)) return err(res,428,'revision-required');
      try {
        command=parseOperatorCommand(JSON.stringify(readObject(req)));
        if (command.mode==='normal'&&command.untilDate!==null || command.untilDate&&command.untilDate<seoulDay(now)) throw Error('date');
      } catch {return err(res,400,'invalid');}
    }
    try {
      if (method==='GET') return res.status(200).json(view(await store.read(),role,now));
      const item=await store.write({command,updatedAt:now.toISOString()},revision);
      return item?res.status(200).json(view(item,role,now)):err(res,409,'conflict');
    } catch {return err(res,503,'store-unavailable');}
  };
}
