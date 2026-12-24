import {createHash} from 'node:crypto';
import {getPasskeyOwner} from './owner-passkey-session.js';
import {officeDeviceDefaults,officeDeviceOrigin,officeDeviceRevision,officeDeviceSettings} from '../public/office-device-schema.js';

const stampOK=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s));
const revision=etag=>createHash('sha256').update(etag??'market-desk-office-settings-initial-v1').digest('base64url');
function current(entry){
  if(!entry)return {settings:{...officeDeviceDefaults},updatedAt:null,revision:revision(null)};
  const settings=officeDeviceSettings(entry.value?.settings);
  if(entry.value?.version!==1||!settings||!stampOK(entry.value.updatedAt)||typeof entry.etag!=='string'||!entry.etag)throw Error('invalid setting record');
  return {settings,updatedAt:entry.value.updatedAt,revision:revision(entry.etag)};
}
export function officeDeviceHandler({store,config,clock=()=>new Date()}){
  return async(req,res)=>{
    const send=(status,value)=>res.status(status).json(value);
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Vary','Cookie, Origin, Sec-Fetch-Site');
    const method=req.method,h=req.headers??{};
    if(!['GET','POST'].includes(method)){
      res.setHeader('Allow','GET, POST');return send(405,{error:'method'});
    }
    if((h.origin!==undefined&&h.origin!==officeDeviceOrigin)||(method==='POST'&&h.origin!==officeDeviceOrigin)||
      ![undefined,'same-origin','none'].includes(h['sec-fetch-site']))return send(403,{error:'origin'});
    const secret=config(),now=clock();
    if(!secret)return send(503,{error:'unavailable'});
    if(!getPasskeyOwner(h.cookie,secret,now))return send(401,{error:'sign-in'});
    try{
      if(method==='GET')return send(200,current(await store.read()));
      if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']??''))return send(415,{error:'content-type'});
      if(Number(h['content-length']??0)>1024)return send(413,{error:'too-large'});
      let raw,body;
      // Vercel parses req.body on access and throws there for malformed JSON.
      try{raw=typeof req.body==='string'?req.body:JSON.stringify(req.body??null);}catch{return send(400,{error:'invalid'});}
      if(Buffer.byteLength(raw)>1024)return send(413,{error:'too-large'});
      try{body=JSON.parse(raw);}catch{return send(400,{error:'invalid'});}
      const settings=officeDeviceSettings(body?.settings);
      if(!body||Object.keys(body).length!==2||!settings||!officeDeviceRevision(body.revision))return send(400,{error:'invalid'});
      const entry=await store.read(),base=current(entry);
      if(base.revision!==body.revision)return send(409,{error:'conflict'});
      if(base.settings.role===settings.role&&base.settings.motion===settings.motion)return send(200,base);
      const value={version:1,settings,updatedAt:now.toISOString()};
      const saved=await store.write(value,entry?.etag??null);
      if(!saved)return send(409,{error:'conflict'});
      return send(200,current({value,etag:saved}));
    }catch{return send(503,{error:'unavailable'});}
  };
}
