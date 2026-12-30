import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {readFile,writeFile,rename,lstat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {homedir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {approvals,origin} from '../lib/stock-desk-auth.js';
import {requireDesk as check,candidate,settle,evaluate,sendOnce} from '../lib/stock-live-desk.js';
import {approvalView,separateDeskActive} from '../lib/stock-alerts.js';
import {localBroker} from '../lib/stock-desk-broker.js';
import {kisBalanceConfig,inquireKisBalance} from '../lib/krx-broker.js';
import {readKrxOperatingCalendar} from '../lib/krx-market-calendar.js';
import {getOperatorCommand} from '../lib/krx-operator-command.js';
import {validOrderLimits} from '../lib/krx-kis-order-risk.js';
import {screen} from '../lib/stock-market-screen.js';
import {latestSnapshot,draftStatus} from '../lib/stock-handoff.js';
import {draftFor} from '../lib/stock-claude-draft.js';
import {seoulDay} from '../lib/krx-universe.js';

const defaultRoot=join(homedir(),'.market-desk-private');
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const digest=s=>createHash('sha256').update(s).digest('hex');
export {separateDeskActive};
export async function setup({root=defaultRoot,folder=resolve('.market-desk/kr'),clock=()=>new Date(),
    connect=localBroker,balance=inquireKisBalance}={}){
  const file=join(root,'desktop-live.json'),envFile=join(root,'kis-vts','account.env');
  const save=async state=>{
    const tmp=join(root,randomUUID()+'.tmp');
    await writeFile(tmp,JSON.stringify(state),{flag:'wx',flush:true,mode:0o600});
    await rename(tmp,file);
  };
  const info=await lstat(envFile);
  check(info.isFile()&&info.nlink===1&&info.size<8192);
  const raw=await readFile(envFile,'utf8'),binding=digest(raw);
  check(binding===(await readFile(join(root,'readonly.binding'),'utf8')).trim());
  const values=Object.fromEntries(raw.trim().split(/\r?\n/).map(s=>[s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
  // Enrollment creates a separate opt-in binding. Never change the VTS configuration.
  const config=kisBalanceConfig({...values,KIS_MODE:'real'},{allowReal:true});
  const broker=connect(config),auth=approvals(),mask='****'+config.account.slice(-4)+'-01';
  const planPath=join(root,'stock-risk-plan.json'),plan=await read(planPath);
  check(validOrderLimits(plan));
  let state,ticket;
  try{state=await read(file);check(state.binding===binding&&state.key.id&&Array.isArray(state.orders));}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const dir=join(root,'paper-sync');
  const latest=()=>latestSnapshot(dir);
  async function fresh(id){
    check(!await separateDeskActive(root));
    const row=candidate(await latest(),id,clock());
    const draft=draftFor(await draftStatus(dir,row.at),row,row.at);
    try{await lstat(join(folder,'KIS.STOP'));throw Error();}catch(e){check(e.code==='ENOENT');}
    check((await readKrxOperatingCalendar(folder))[row.day]!==null&&
      (await getOperatorCommand(folder,clock())).mode==='normal'&&
      digest(await readFile(envFile))===binding&&JSON.stringify(await read(planPath))===JSON.stringify(plan));
    return {...row,draft};
  }
  return async({action,id,response})=>{
    if(action==='cancel'){auth.revoke();ticket=null;return {ok:true};}
    if(action==='view'){
      const view=await approvalView({root,folder,state,now:clock()});
      const last=state?.orders.at(-1);
      return {...view,mask,enrolled:!!state,last:last&&{name:last.name,number:last.orderNo,fill:last.fill}};
    }
    if(action==='settle'){
      check(state);
      await settle(state,broker,clock());
      await save(state);
      return {ok:true};
    }
    if(!state){
      check(id==='enroll'&&!await separateDeskActive(root));
      if(action==='options')return auth.options(null,id,binding);
      check(action==='verify');
      const key=await auth.verify(null,id,binding,response);
      await balance(config);
      const initial={key,binding,orders:[],equity:plan.capitalKrw,limits:{}};
      await writeFile(file,JSON.stringify(initial),{flag:'wx',flush:true,mode:0o600});
      state=initial;
      return {ok:true};
    }
    const row=await fresh(id);
    check(!state.orders.some(o=>!o.fill||o.id===id));
    if(action==='options')return auth.options(state.key,id,binding);
    if(action==='verify'){
      state.key=await auth.verify(state.key,id,binding,response);
      try{await save(state);}catch(e){auth.revoke();throw e;}
      ticket=randomUUID();
      return {ok:true,ticket};
    }
    check(action==='go'&&ticket&&response===ticket);
    ticket=null;
    const expires=auth.consume(id,binding);
    const ok=await evaluate(state,plan,row,broker.freshQuote);
    await save(state);
    check(ok);
    const guard=async()=>{
      check(JSON.stringify(await fresh(id))===JSON.stringify(row)&&Date.now()<expires);
    };
    return sendOnce({state,row,broker,save,guard});
  };
}
async function run(){
  const scheduled=process.argv[2]==='--scheduled-window';
  if(scheduled){
    if(await separateDeskActive(defaultRoot))return;
    const now=new Date(),day=seoulDay(now),folder=resolve('.market-desk/kr');
    if(day<'2026-12-28'||[0,6].includes(new Date(day).getUTCDay())||
      +now<Date.parse(day+'T09:40:00+09:00')||+now>=Date.parse(day+'T15:10:00+09:00')||
      (await readKrxOperatingCalendar(folder))[day]===null||(await getOperatorCommand(folder,now)).mode!=='normal')return;
    try{await lstat(join(folder,'KIS.STOP'));return;}catch(e){if(e.code!=='ENOENT')return;}
  }
  const handle=await setup(),nonce=randomUUID();
  if(process.argv[2]==='--check'){
    const data=await handle({action:'view'});
    console.log(JSON.stringify({configured:true,enrolled:data.enrolled,hasCard:!!data.data,ordersSent:0}));return;
  }
  check(scheduled||process.argv[2]==='--app');
  const server=await createDeskServer(handle,nonce,defaultRoot);
  server.on('error',()=>{console.error('Stock Desk unavailable');process.exitCode=1;});
  server.listen(31847,'127.0.0.1',()=>{
    if(scheduled){
      const closeAt=Date.parse(seoulDay(new Date())+'T15:45:00+09:00');
      setTimeout(()=>server.close(),Math.max(1,closeAt-Date.now())).unref();
    }
    spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      ['--app='+origin+'/#'+nonce],{windowsHide:false,stdio:'ignore'}).unref();
  });
}
export async function createDeskServer(handle,nonce,root){
  const template=await readFile(new URL('../desk/index.html',import.meta.url),'utf8');
  const panel=template.slice(template.indexOf('<header>'),template.indexOf('</html>'));
  const css=(await Promise.all(['site','home'].map(f=>readFile(new URL('../public/'+f+'.css',import.meta.url),'utf8')))).join('\n');
  let busy=false,last=Date.now(),session=null;
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    let acquired=false;
    try{
      check(req.headers.host==='localhost:31847');
      const known=session&&req.headers.cookie?.split(/;\s*/).includes('stock_handoff='+session);
      if(req.method==='GET'&&['/','/app.js'].includes(req.url)){
        res.setHeader('Content-Type',req.url==='/'?'text/html; charset=utf-8':'text/javascript; charset=utf-8');
        if(req.url==='/app.js')return res.end(await readFile(new URL('../desk/app.js',import.meta.url)));
        const quotes=await read(join(root,'desk-quotes.json'));
        const view=await read(join(root,'paper-sync','astra-view.json')).catch(()=>null);
        return res.end(screen(quotes,view,css,Date.now()-Date.parse(quotes.at)>60000,panel));
      }
      const boot=!session&&Date.now()-last<60000&&req.headers['x-desk']===nonce;
      if(!boot&&!known){res.statusCode=401;return res.end('{}');}
      check(req.method==='POST'&&req.url==='/desk'&&req.headers.origin===origin&&(boot||known&&req.headers['x-desk']==='local')&&
        req.headers['content-type']==='application/json'&&!busy);
      busy=acquired=true;last=Date.now();
      let body='';
      for await(const chunk of req){body+=chunk;check(body.length<32768);}
      res.setHeader('Content-Type','application/json');
      const input=JSON.parse(body);
      if(boot){
        check(input.action==='view');
        session=randomUUID();
        res.setHeader('Set-Cookie','stock_handoff='+session+'; HttpOnly; SameSite=Strict; Path=/desk');
      }
      res.end(JSON.stringify(await handle(input)));
    }catch{res.statusCode=409;res.end('{}');}
    finally{if(acquired)busy=false;}
  });
  const timer=setInterval(()=>{if(!busy&&Date.now()-last>1800000)server.close();},30000).unref();
  server.on('close',()=>clearInterval(timer));
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  run().catch(()=>{console.error('Stock Desk configuration blocked');process.exitCode=1;});
