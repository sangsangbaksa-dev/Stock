import {DatabaseSync} from 'node:sqlite';
import {lstat} from 'node:fs/promises';
import {dirname,join} from 'node:path';

// An OS-owned SQLite lock disappears when the owning process exits. No PID guesses
// or age-based deletion. Keep the old marker fail-closed during an upgrade.
async function acquireSqlLock(folder,file) {
  const db=new DatabaseSync(join(folder,file),{timeout:0});
  try { db.exec('BEGIN IMMEDIATE'); }
  catch(error) {
    db.close();
    if(error.errcode===5||error.errcode===6) return null;
    throw error;
  }
  let held=true;
  return ()=>{
    if(!held)return;
    held=false;
    try { db.exec('ROLLBACK'); } finally { db.close(); }
  };
}

async function withLegacyGuard(folder,legacy,file,lockFolder=folder) {
  try { await lstat(join(folder,legacy)); return null; }
  catch(error) { if(error.code!=='ENOENT') throw error; }
  return acquireSqlLock(lockFolder,file);
}
export const acquireKrxScanLock=folder=>withLegacyGuard(folder,'.checking','.scan-lock.sqlite');
export const acquireKrxClaimLock=folder=>withLegacyGuard(folder,'.claiming','.claim-lock.sqlite',dirname(folder));
export const acquireKrxUsageLock=folder=>withLegacyGuard(folder,'.usage-lock','.usage-lock.sqlite');
export const acquireKrxSchedulerLock=folder=>acquireSqlLock(folder,'.scheduler-lock.sqlite');


const decisionLegacy=()=>Error('legacy-decision-round-lock');
const decisionUnavailable=()=>Error('decision-round-lock-unavailable');
async function decisionLockEntry(file){
  try {return await lstat(file);}
  catch(e){if(e.code==='ENOENT')return null;throw decisionUnavailable();}
}

// Use the legacy directory's exact name. An old writer cannot mkdir over the
// new SQLite file, and a new writer cannot overwrite an old writer's directory.
export async function acquireKrxDecisionRoundLock(folder,stamp){
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z$/.test(stamp))throw decisionUnavailable();
  const name='.round-'+stamp,file=join(folder,name);
  const check=async(required=false)=>{
    const base=await decisionLockEntry(file);
    if(base?.isDirectory())throw decisionLegacy();
    // This DB only holds a transaction; it never writes a table or data.
    if((!base&&required)||(base&&(!base.isFile()||base.nlink!==1||base.size!==0)))throw decisionUnavailable();
    const journal=await decisionLockEntry(file+'-journal');
    if(journal&&(!journal.isFile()||journal.nlink!==1))throw decisionUnavailable();
    // This lock uses the default rollback mode, not WAL.
    if(await decisionLockEntry(file+'-wal')||await decisionLockEntry(file+'-shm'))throw decisionUnavailable();
    return base;
  };
  const before=await check();
  let release;
  try{release=await acquireSqlLock(folder,name);}
  catch{
    // An old mkdir may have won between lstat and SQLite's native open.
    await check();
    throw decisionUnavailable();
  }
  if(!release)return null;
  try {
    const after=await check(true);
    if(before&&(after.dev!==before.dev||after.ino!==before.ino))throw decisionUnavailable();
    return release;
  }catch(error){release();throw error;}
}
