import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

export const accountCookieName='__Host-md-owner-account';
const stateCookieName='__Host-md-owner-state';
const accountLifetime=12*60*60;
const stateLifetime=10*60;
const validPersonId=/^[1-9][0-9]{0,15}$/;
const githubLogin=/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/;
const nonceFormat=/^[A-Za-z0-9_-]{43}$/;
const accountPath='/?view=account';
const defaultOrigin='https://stock-market-desk-phi.vercel.app';
const authorizeUrl='https://github.com/login/oauth/authorize';
const exchangeUrl='https://github.com/login/oauth/access_token';
const profileUrl='https://api.github.com/user';
const nowSeconds=now=>Math.floor(now.getTime()/1000);
const formatCookie=(name,value,age)=>name+'='+value+'; Path=/; Max-Age='+age+'; Secure; HttpOnly; SameSite=Lax';
const cookieValue=(header,name)=>typeof header==='string'?header.split(';').map(value=>value.trim()).find(value=>value.startsWith(name+'='))?.slice(name.length+1):undefined;
const equal=(x,y)=>typeof x==='string'&&typeof y==='string'&&Buffer.byteLength(x)===Buffer.byteLength(y)&&
  timingSafeEqual(Buffer.from(x),Buffer.from(y));

export function githubOwnerConfig(env=process.env) {
  const clientId=env.MARKET_DESK_GITHUB_CLIENT_ID??'';
  const clientSecret=env.MARKET_DESK_GITHUB_CLIENT_SECRET??'';
  const ownerId=env.MARKET_DESK_GITHUB_OWNER_ID??'';
  const sessionSecret=env.MARKET_DESK_SESSION_SECRET??'';
  if (!/^[A-Za-z0-9_]{10,80}$/.test(clientId) || !/^[A-Za-z0-9_]{20,128}$/.test(clientSecret) ||
      !validPersonId.test(ownerId) || !Number.isSafeInteger(Number(ownerId)) || !/^[a-fA-F0-9]{64}$/.test(sessionSecret)) return null;
  return {clientId,clientSecret,ownerId,sessionSecret};
}

export function legacyOwnerEnabled(env=process.env,oauth=githubOwnerConfig(env)) {
  const toggle=env.MARKET_DESK_LEGACY_OWNER_CODE_ENABLED;
  if (toggle==='false') return false;
  if (toggle==='true') return true;
  return !oauth;
}

function seal(purpose,fields,config) {
  const payload=Buffer.from(JSON.stringify(fields)).toString('base64url');
  const signature=createHmac('sha256',Buffer.from(config.sessionSecret,'hex')).update('market-desk:'+purpose+':'+payload).digest('base64url');
  return payload+'.'+signature;
}

function unseal(purpose,cookie,config,now,lifetime) {
  if (!config || typeof cookie!=='string' || cookie.length>1250 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(cookie)) return null;
  const [payload]=cookie.split('.');
  try {
    const decoded=JSON.parse(Buffer.from(payload,'base64url').toString());
    const seconds=nowSeconds(now);
    if (!decoded || !Number.isSafeInteger(decoded.exp) || decoded.exp<=seconds || decoded.exp>seconds+lifetime ||
        !equal(seal(purpose,decoded,config),cookie)) return null;
    return decoded;
  } catch {return null;}
}

export function getOwnerAccount(cookie,config,now) {
  const session=unseal('owner',cookieValue(cookie,accountCookieName),config,now,accountLifetime);
  if (!session || session.sub!==config.ownerId || !githubLogin.test(session.login??'')) return null;
  return {login:session.login,expiresAt:new Date(session.exp*1000).toISOString()};
}

export const clearOwnerCookie=()=>formatCookie(accountCookieName,'',0);
const clearStateCookie=()=>formatCookie(stateCookieName,'',0);
const redirect=(res,location)=>{res.setHeader('Location',location);return res.status(303).end();};
const accountRedirect=(res,result)=>redirect(res,accountPath+'&auth='+result);
const apiHeaders=res=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive');
  res.setHeader('Vary','Cookie');
  res.setHeader('Referrer-Policy','no-referrer');
};

export function ownerAuthHandler({config,canUseLegacy=()=>false,clock=()=>new Date(),fetcher=fetch,origin=defaultOrigin}) {
  // The public hostname is fixed server-side, never taken from a request header.
  const callback=origin+'/api/owner-auth?action=callback';
  return async (req,res)=>{
    apiHeaders(res);
    const method=req.method;
    if (method!=='GET' && method!=='DELETE') {
      res.setHeader('Allow','GET, DELETE');
      return res.status(405).json({error:'method'});
    }
    if (req.headers.origin && req.headers.origin!==origin || method==='DELETE' && req.headers.origin!==origin) {
      return res.status(403).json({error:'origin'});
    }
    const settings=config();
    const now=clock();
    if (method==='DELETE') {
      res.setHeader('Set-Cookie',[clearOwnerCookie(),clearStateCookie()]);
      return res.status(200).json({ok:true});
    }
    let params;
    try {params=new URL(req.url||'/api/owner-auth',origin).searchParams;}
    catch {return res.status(400).json({error:'invalid'});}
    const action=params.get('action');
    if (!action) return res.status(200).json({
      enabled:!!settings,legacyOwner:canUseLegacy(),account:getOwnerAccount(req.headers.cookie,settings,now),
    });
    if (action!=='start' && action!=='callback' || params.getAll('action').length!==1) return res.status(400).json({error:'invalid'});
    if (!settings) return accountRedirect(res,'unavailable');
    if (action==='start') {
      const state=randomBytes(32).toString('base64url');
      const verifier=randomBytes(32).toString('base64url');
      const challenge=createHash('sha256').update(verifier).digest('base64url');
      const cookie=seal('oauth-state',{state,verifier,exp:nowSeconds(now)+stateLifetime},settings);
      res.setHeader('Set-Cookie',formatCookie(stateCookieName,cookie,stateLifetime));
      return redirect(res,authorizeUrl+'?'+new URLSearchParams({
        client_id:settings.clientId,redirect_uri:callback,scope:'',state,code_challenge:challenge,
        code_challenge_method:'S256',allow_signup:'false',
      }));
    }
    res.setHeader('Set-Cookie',clearStateCookie());
    const transaction=unseal('oauth-state',cookieValue(req.headers.cookie,stateCookieName),settings,now,stateLifetime);
    const state=params.get('state'),code=params.get('code');
    if (!transaction || !nonceFormat.test(transaction.verifier??'') || params.getAll('state').length!==1 ||
        !equal(transaction.state,state)) return accountRedirect(res,'expired');
    if (params.has('error')) return accountRedirect(res,'cancelled');
    if (params.getAll('code').length!==1 || !/^[A-Za-z0-9_-]{8,128}$/.test(code??'')) return accountRedirect(res,'expired');
    try {
      const tokenResponse=await fetcher(exchangeUrl,{method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),
        headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({
          client_id:settings.clientId,client_secret:settings.clientSecret,code,
          redirect_uri:callback,code_verifier:transaction.verifier,
        }),
      });
      if (!tokenResponse.ok) return accountRedirect(res,'failed');
      const token=await tokenResponse.json();
      if (token.error || token.scope || !/^[A-Za-z0-9_]{16,512}$/.test(token.access_token??'')) return accountRedirect(res,'failed');
      const profileResponse=await fetcher(profileUrl,{redirect:'error',signal:AbortSignal.timeout(7000),headers:{
        Accept:'application/vnd.github+json',Authorization:'Bearer '+token.access_token,'User-Agent':'Market-Desk-Owner-Login',
      }});
      if (!profileResponse.ok) return accountRedirect(res,'failed');
      const profile=await profileResponse.json();
      if (!Number.isSafeInteger(profile.id) || String(profile.id)!==settings.ownerId || profile.type!=='User' ||
          !githubLogin.test(profile.login??'')) return accountRedirect(res,'forbidden');
      const session=seal('owner',{sub:settings.ownerId,login:profile.login,exp:nowSeconds(clock())+accountLifetime},settings);
      res.setHeader('Set-Cookie',[clearStateCookie(),formatCookie(accountCookieName,session,accountLifetime)]);
      return accountRedirect(res,'ok');
    } catch {return accountRedirect(res,'failed');}
  };
}
