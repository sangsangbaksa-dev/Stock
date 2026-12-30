// Runs the existing offline readiness command in the separate Astra working copy.
import {join} from 'node:path';
import {tmpdir,homedir} from 'node:os';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {syntheticKisCycle} from '../lib/krx-kis-demo.js';
import {parseKisJson} from '../lib/krx-kis-input.js';
import {reviewCashIntent,validOrderLimits} from '../lib/krx-kis-order-risk.js';

const stock=join(homedir(),'Desktop','Stock');
const blockers=[];
let report;
try{
  const r=spawnSync(process.execPath,['--env-file-if-exists=.env','scripts/krx-astra-status.mjs'],
    {cwd:stock,windowsHide:true,encoding:'utf8',timeout:15000});
  report=JSON.parse(r.stdout);
  if(r.status!==0||report.localConfig.state!=='configured'||!report.scheduled.policyVerified)blockers.push('roles-unverified');
  if(report.scheduled.state==='unconfigured')blockers.push('api-unconfigured');
  if(!report.scheduled.automaticEnabled)blockers.push('automatic-review-off');
  if(!report.scheduled.responseVerified)blockers.push('response-unverified');
  if(!report.deepReview.paperAllocationAllowed)blockers.push('claim-unverified');
}catch{blockers.push('astra-status-unavailable');}
let simulation=false;
try{
  const plan=parseKisJson(await readFile(join(homedir(),'.market-desk-private','stock-risk-plan.json'),'utf8'));
  if(!validOrderLimits(plan))throw Error();
  const root=await mkdtemp(join(tmpdir(),'stock-risk-'));
  try{
    const {input}=await syntheticKisCycle(root,'buy',{cash:plan.capitalKrw});
    const {day,queriedAt}=input.snapshot;
    const history=Object.fromEntries(Object.entries({daily:day,weekly:'2026-11-30',cumulative:'inception'}).map(([k,start])=>
      [k,{start,asOf:queriedAt,complete:true,openKrw:plan.capitalKrw,netInKrw:0,worstLossKrw:0}]));
    const baseline=reviewCashIntent(input,plan,history);
    simulation=baseline.state==='preview'&&baseline.submission===false&&Object.keys(history).every(k=>{
      const changed=structuredClone(history);
      changed[k].worstLossKrw=plan.stopNewPurchasesKrw[k];
      return reviewCashIntent(input,plan,changed).reason===k+'-stop';
    });
  }finally{await rm(root,{recursive:true,force:true});}
}catch{blockers.push('plan-unavailable');}
if(!simulation)blockers.push('limits-not-verified');
blockers.push('observation-only','live-order-adapter-not-connected');
console.log(JSON.stringify({state:'blocked',verifiedRoles:report?.localConfig?.verifiedRoles,
  syntheticLimitChecks:simulation,submission:false,blockers},null,2));
process.exitCode=2;
