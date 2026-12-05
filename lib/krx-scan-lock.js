import {DatabaseSync} from 'node:sqlite';
import {lstat,open} from 'node:fs/promises';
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

// Lock the ledger like the established scheduler/scan paths. Keep the old
// round-name guard separate: a legacy writer cannot mkdir over a new regular
// sentinel, and an old directory can never become a new lock file.
export async function acquireKrxDecisionRoundLock(folder,stamp){
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z$/.test(stamp))throw decisionUnavailable();
  const marker=join(folder,'.round-'+stamp),dbName='.decision-lock.sqlite',dbFile=join(folder,dbName);
  const checkMarker=async()=>{
    const entry=await decisionLockEntry(marker);
    if(entry?.isDirectory())throw decisionLegacy();
    if(entry&&(!entry.isFile()||entry.nlink!==1||entry.size!==0))throw decisionUnavailable();
    return entry;
  };
  await checkMarker();
  // Metadata checks finish before taking the transaction. Unlike the legacy
  // filename, this dedicated DB is never opened by other ledger file paths.
  const base=await decisionLockEntry(dbFile),journal=await decisionLockEntry(dbFile+'-journal');
  if(base&&(!base.isFile()||base.nlink!==1||base.size!==0)||
    journal&&(!journal.isFile()||journal.nlink!==1)||
    await decisionLockEntry(dbFile+'-wal')||await decisionLockEntry(dbFile+'-shm'))throw decisionUnavailable();
  let release;
  try{release=await acquireSqlLock(folder,dbName);}
  catch{throw decisionUnavailable();}
  if(!release)return null;
  try {
    if(!await checkMarker()){
      try {const sentinel=await open(marker,'wx',0o600);await sentinel.close();}
      catch(error){
        if(error.code!=='EEXIST')throw decisionUnavailable();
        // A legacy process may have won the name just before exclusive open.
        if(!await checkMarker())throw decisionUnavailable();
      }
    }
    return release;
  }catch(error){release();throw error;}
}
