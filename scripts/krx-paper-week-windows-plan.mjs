import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateKrxPaperWeekPlan} from '../lib/krx-paper-week.js';
import {isKrxPaperWeekManifestPath,krxPaperWeekTaskName,krxPaperWeekWindowsTaskXml} from '../lib/krx-paper-week-windows.js';

try{
  const [userSid,manifest,mode,...extra]=process.argv.slice(2);
  if(process.platform!=='win32'||!process.version.startsWith('v24.')||!manifest||
    (mode!==undefined&&mode!=='--registration-envelope')||extra.length)throw Error('unsupported-runtime');
  const manifestPath=resolve(manifest);
  // Reject UNC, device paths and alternate streams before reading from them.
  if(!isKrxPaperWeekManifestPath(manifestPath))throw Error('local-manifest-required');
  const stat=await lstat(manifestPath);
  if(!stat.isFile()||stat.size>16384)throw Error('unsafe-manifest');
  const bytes=await readFile(manifestPath);
  if(bytes.length>16384)throw Error('unsafe-manifest');
  const raw=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  const plan=validateKrxPaperWeekPlan(raw);
  const manifestSha256=createHash('sha256').update(bytes).digest('hex');
  const xml=krxPaperWeekWindowsTaskXml({nodePath:process.execPath,
    workingDirectory:dirname(dirname(fileURLToPath(import.meta.url))),manifestPath,manifestSha256,userSid,plan});
  console.log(mode?JSON.stringify({version:1,kind:'krx-paper-week-registration',taskName:krxPaperWeekTaskName,
    expiryToken:'utc@'+plan.expiresAt,manifestSha256,xml}):xml);
}catch{
  console.error('Could not create the disabled Windows paper week plan. Check Node 24, the local manifest, and remaining time after the final close.');
  process.exitCode=1;
}
