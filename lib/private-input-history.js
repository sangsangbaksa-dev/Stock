const deskOrigin='https://stock-market-desk-phi.vercel.app';
const table='/rest/v1/market_desk_input_history';
const idOk=s=>typeof s==='string'&&/^[1-9][0-9]{0,15}$/.test(s)&&Number.isSafeInteger(Number(s));
const uuidOk=s=>typeof s==='string'&&/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(s);
const kind='human-guide',fields='id,body,created_at';

export function privateHistoryConfig(env=process.env){
  const origin=env.MARKET_DESK_SUPABASE_URL,key=env.MARKET_DESK_SUPABASE_SECRET;
  // Enable this only on a production deployment protected at every host by Vercel.
  if(env.MARKET_DESK_HISTORY_ENABLED!=='true'||env.VERCEL_ENV!=='production'||
    !/^https:\/\/[a-z]{20}\.supabase\.co$/.test(origin??'')||!/^sb_secret_[\w-]{10,}$/.test(key??''))return null;
  return {origin,key};
}

function publicRow(row){
  if(!row||!idOk(String(row.id))||typeof row.body!=='string'||row.body.length>16000||
    typeof row.created_at!=='string'||!Number.isFinite(Date.parse(row.created_at)))throw Error('invalid-record');
  return {id:String(row.id),body:row.body,createdAt:row.created_at};
}

export function privateInputHistory({config=privateHistoryConfig,fetcher=globalThis.fetch}={}){
  return async function handler(req,res){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const reply=(status,value)=>res.status(status).json(value);
    if(req.headers?.host!==new URL(deskOrigin).host)return reply(404,{error:'not-found'});
    if(!['GET','POST','DELETE'].includes(req.method))return reply(405,{error:'method'});
    if(req.headers?.['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')return reply(403,{error:'origin'});
    if(req.method!=='GET'&&req.headers?.origin!==deskOrigin)return reply(403,{error:'origin'});
    const settings=config();
    if(!settings)return reply(503,{error:'not-configured'});
    async function rows(method,args,body,prefer){
      const target=new URL(settings.origin+table), headers={apikey:settings.key,Accept:'application/json'};
      for(const [k,v] of Object.entries(args))target.searchParams.set(k,v);
      if(body!==undefined)headers['Content-Type']='application/json';
      if(prefer)headers.Prefer=prefer;
      const r=await fetcher(target,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
        redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000)});
      if(!r.ok)throw Error('upstream');
      const rs=await r.json();
      if(!Array.isArray(rs)||rs.length>26)throw Error('result');
      return rs;
    }
    try {
      if(req.method==='GET'){
        const query=new URL(req.url,deskOrigin).searchParams,before=query.get('before');
        if(before!==null&&!idOk(before))return reply(400,{error:'cursor'});
        const rs=await rows('GET',{kind:'eq.'+kind,select:fields,order:'id.desc',limit:'26',...(before?{id:'lt.'+before}:{})});
        const records=rs.slice(0,25).map(publicRow);
        return reply(200,{records,before:rs.length>25?records.at(-1).id:null});
      }
      if(!/^application\/json(?:;|$)/i.test(req.headers?.['content-type']??''))return reply(415,{error:'json'});
      const input=req.body;
      if(!input||typeof input!=='object'||Array.isArray(input))return reply(400,{error:'invalid'});
      if(req.method==='DELETE'){
        if(!idOk(input.id))return reply(400,{error:'invalid'});
        const rs=await rows('DELETE',{kind:'eq.'+kind,id:'eq.'+input.id,select:'id'},undefined,'return=representation');
        return reply(200,{deleted:rs.length===1});
      }
      if(typeof input.body!=='string'||input.body.length>16000||!input.body.trim()||
        input.body.includes('\u0000')||!uuidOk(input.requestId))return reply(400,{error:'invalid'});
      const entry={kind,body:input.body,request_id:input.requestId};
      const fresh=await rows('POST',{select:fields,on_conflict:'request_id'},entry,'resolution=ignore-duplicates,return=representation');
      if(fresh.length===1)return reply(201,{record:publicRow(fresh[0])});
      const retry=await rows('GET',{select:fields,kind:'eq.'+kind,request_id:'eq.'+input.requestId,limit:'1'});
      if(retry.length===1&&retry[0].body===input.body)return reply(200,{record:publicRow(retry[0])});
      return reply(409,{error:'duplicate'});
    } catch {
      return reply(502,{error:'storage'});
    }
  };
}
