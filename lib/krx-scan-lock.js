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
export const acquireKrxDisclosurePollLock=folder=>withLegacyGuard(folder,'.poll','.poll-lock.sqlite');
export const acquireKrxDisclosureBackfillLock=folder=>withLegacyGuard(folder,'.backfill','.backfill-lock.sqlite');
export const acquireKrxSchedulerLock=folder=>acquireSqlLock(folder,'.scheduler-lock.sqlite');
