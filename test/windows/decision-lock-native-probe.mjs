// Scratch only. Run on a disposable runner: node this-file.mjs <verified Stock checkout>.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

const childMode=process.argv[2]==='worker',checkout=resolve(process.argv[childMode?3:2]||'.');
const lockModule=await import(pathToFileURL(join(checkout,'lib','krx-scan-lock.js')));
const checkedAt='2026-12-04T00:32:00.000Z',stamp=checkedAt.replaceAll(':','-'),decisionDb='.decision-lock.sqlite';
const now=new Date('2026-12-04T00:36:00.000Z'),file=stamp+'.claim-100-1.json';
const result={checkedAt,claimId:'100-1',rows:[{symbol:'000001',quoteAt:'2026-12-04T00:30:00.000Z',
  currentBps:500,targetBps:750,route:'debate',sector:'synthetic'}]};
const receipt={claimId:'100-1',packetHash:'a'.repeat(64),claimedSymbols:['000001']};

function bareLock(path,initialized=false){
  const db=new DatabaseSync(path,{timeout:0});
  try{
    db.exec('BEGIN IMMEDIATE');
    if(initialized)db.exec('UPDATE fixture_lock SET flag=1');
    return {active:()=>db.isTransaction,release:()=>{try{db.exec('ROLLBACK');}finally{db.close();}}};
  }catch(e){db.close();if(e.errcode===5||e.errcode===6)return null;throw e;}
}
const classify=async acquire=>{
  try{
    const state=await acquire();
    if(!state)return 'busy';
    if(typeof state==='function')state();
    else if(typeof state.release==='function')state.release();
    return 'acquired';
  }catch(e){
    if(e.message==='fixture-reached-approval')return 'approval-reached';
    if(/저장 중입니다/.test(e.message))return 'busy';
    return 'refused';
  }
};

if(childMode){
  const [mode,folder]=process.argv.slice(4);
  let active=()=>null;
  let ready=false;
  const park=()=>{
    ready=true;process.send({event:'ready'});
    return new Promise(()=>{setInterval(()=>{},500);});
  };
  process.on('message',query=>{
    if(query?.event==='ping')process.send({event:'ping-confirmed',round:query.round,ready,transaction:active()});
  });
  try{
    if(mode==='scan'){
      const unlock=await lockModule.acquireKrxScanLock(folder);
      if(!unlock)throw Error('not-owning-scan-lock');
      await park();unlock();
    }else if(mode==='helper'){
      const unlock=await lockModule.acquireKrxDecisionRoundLock(folder,stamp);
      if(!unlock)throw Error('not-owning-helper-lock');
      await park();unlock();
    }else if(mode==='ledger-pending'||mode==='ledger-committed'){
      if(mode==='ledger-committed'){
        const publish=fs.link;
        fs.link=async (from,to,...rest)=>{
          await publish(from,to,...rest);
          if(to===join(folder,file))await park();
        };
        syncBuiltinESMExports();
      }
      const {recordDecision}=await import(pathToFileURL(join(checkout,'lib','decision-audit.js')));
      await recordDecision(folder,result,now,{freshOnly:true,claimScoped:true,beforeRecord:async()=>{
        if(mode==='ledger-pending')await park();
        return receipt;
      }});
    }else{
      const raw=bareLock(join(folder,decisionDb),mode==='raw-initialized');
      if(!raw)throw Error('not-owning-raw-lock');
      active=raw.active;
      if(mode==='raw-plus-fs'){
        const sentinel=await fs.open(join(folder,'.round-'+stamp),'wx',0o600);
        await sentinel.close();
        await fs.readFile(join(folder,'missing.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});
        await fs.readdir(folder);
      }
      await park();raw.release();
    }
  }catch{process.send({event:'worker-error'});process.disconnect();process.exitCode=1;}
}else{
  const {recordDecision}=await import(pathToFileURL(join(checkout,'lib','decision-audit.js')));
  const root=await fs.mkdtemp(join(tmpdir(),'krx-decision-lock-diagnose-'));
  async function interact(child,exit,event,round){
    const listened=new Promise((ok,fail)=>{
      const listen=message=>{
        if(message?.event==='worker-error'){child.off('message',listen);fail(Error('diagnostic-worker-refused'));}
        else if(message?.event===event&&(round===undefined||message.round===round)){
          child.off('message',listen);ok(message);
        }
      };
      child.on('message',listen);
    });
    if(round!==undefined)child.send({event:'ping',round});
    return Promise.race([listened,exit.then(()=>{throw Error('diagnostic-worker-exited');}),
      sleep(7000,null,{ref:false}).then(()=>{throw Error('diagnostic-worker-timeout');})]);
  }
  const rows=[];
  try{
    for(const mode of ['scan','helper','ledger-pending','ledger-committed','raw-empty','raw-plus-fs','raw-initialized']){
      const folder=join(root,mode);await fs.mkdir(folder);
      if(mode==='raw-initialized'){
        const db=new DatabaseSync(join(folder,decisionDb));
        db.exec('CREATE TABLE fixture_lock (flag INTEGER NOT NULL); INSERT INTO fixture_lock VALUES (0)');
        db.close();
      }
      const child=fork(new URL(import.meta.url),['worker',checkout,mode,folder],
        {stdio:['ignore','ignore','ignore','ipc'],execArgv:[],windowsHide:true});
      const exit=once(child,'exit');
      try{
        await interact(child,exit,'ready');
        const pre=await interact(child,exit,'ping-confirmed','before');
        const first=await classify(mode==='scan'?()=>lockModule.acquireKrxScanLock(folder):
          ()=>bareLock(join(folder,decisionDb),mode==='raw-initialized'));
        const helper=mode==='helper'||mode.startsWith('ledger-')?await classify(
          ()=>lockModule.acquireKrxDecisionRoundLock(folder,stamp)):null;
        const exact=mode.startsWith('ledger-')?await classify(()=>recordDecision(folder,result,now,{freshOnly:true,
          claimScoped:true,beforeRecord:()=>{throw Error('fixture-reached-approval');}})):null;
        const post=await interact(child,exit,'ping-confirmed','after');
        rows.push({mode,ownerAcknowledgedBoth:pre.ready&&post.ready,rawTransactionBefore:pre.transaction,
          rawTransactionAfter:post.transaction,first,helper,exact});
      }finally{
        if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
        await exit;
      }
      const retry=await classify(mode==='scan'?()=>lockModule.acquireKrxScanLock(folder):
        ()=>bareLock(join(folder,decisionDb),mode==='raw-initialized'));
      assert.equal(retry,'acquired');rows.at(-1).reacquiredAfterKill=true;
    }
    console.log(JSON.stringify({platform:process.platform,nativeSqlite:process.versions.sqlite??'unknown',rows}));
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:50});}
}
