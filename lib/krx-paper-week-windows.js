import {win32 as path} from 'node:path';

export const krxPaperWeekTaskName='MarketDesk-KRX-Paper-5';
const script='scripts/krx-paper-week.mjs';
const minute=60000, closeDelay=2*minute, period=30*minute, grace=6*period;
const minimumEvaluationLead=1000;
const escapes={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'};
const escapeXml=value=>value.replace(/[&<>"']/g,c=>escapes[c]);
const iso=epoch=>new Date(epoch).toISOString().replace('.000Z','Z');
const invalidComponent=part=>part==='..'||part==='.'||/[. ]$/.test(part)||
  /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part);
const isDrivePath=value=>typeof value==='string'&&/^[a-z]:\\/i.test(value)&&path.isAbsolute(value)&&
  !/[\u0000-\u001f"<>|?*]/.test(value)&&!value.slice(2).includes(':')&&
  !value.slice(3).split(/[\\/]/).some(invalidComponent);
export const isKrxPaperWeekManifestPath=value=>isDrivePath(value)&&/[\\/][^\\/]+\.json$/i.test(value);
const directSha256=/^[a-f0-9]{64}$/;
const failed=()=>Error('A validated five-session paper week with future post-close checks is required.');

// The caller supplies the canonical normalized manifest from validateKrxPaperWeekPlan.
// This maps it to wake times only: a Windows trigger is never evidence of a trading day.
export function krxPaperWeekWindowsTriggers(plan,now=new Date()){
  if(!Number.isFinite(+now)||!Array.isArray(plan?.days)||plan.days.length!==5||new Set(plan.days).size!==5||
    !Number.isSafeInteger(plan.expires)||!Number.isFinite(Date.parse(plan.expiresAt))||
    Date.parse(plan.expiresAt)!==plan.expires||plan.expires<=+now)throw failed();
  const closes=plan.days.map(day=>{
    const localClose=plan.calendar?.[day]?.close;
    if(typeof day!=='string'||!/^\d{4}-\d\d-\d\d$/.test(day)||
      typeof localClose!=='string'||!/^\d\d:\d\d$/.test(localClose))throw failed();
    const close=Date.parse(day+'T'+localClose+':00+09:00');
    if(!Number.isFinite(close))throw failed();
    return close;
  });
  if(closes.some((at,i)=>i&&at<=closes[i-1]))throw failed();
  // Keep the validation in sync with the same second of lead time used below.
  // Otherwise a deadline 1–999 ms after the final eligible start can be
  // accepted while silently omitting the final session's evaluation.
  if(plan.expires<closes.at(-1)+closeDelay+minimumEvaluationLead)
    throw Error('Paper week expiry must leave at least one second after the final post-close evaluation start.');
  const ticks=[];
  for(let index=0;index<closes.length;index++){
    const first=closes[index]+closeDelay;
    const next=first+Math.max(0,Math.floor((+now-first)/period)+1)*period;
    const last=Math.min(first+grace,plan.expires-minimumEvaluationLead);
    if(next>last)continue;
    const count=1+Math.floor((last-next)/period);
    ticks.push({day:plan.days[index],startAt:iso(next),endAt:plan.expiresAt,
      repeatMinutes:count>1?30:null,durationMinutes:count>1?(count-1)*30+1:null});
  }
  // One final reconciliation can pick up local evidence that arrived after the final
  // after-close retry group. It cannot extend the trial or make a missing day count.
  const late=Math.floor((plan.expires-2*minute)/1000)*1000;
  if (late>+now&&late>closes.at(-1)+closeDelay+grace) {
    ticks.push({day:null,startAt:iso(late),endAt:plan.expiresAt,repeatMinutes:null,durationMinutes:null});
  }
  // A successful pre-deadline run may still have missing days. An expiry-only
  // wake lets the evaluator freeze its last state; it cannot collect evidence.
  const reconcile=Math.ceil(plan.expires/1000)*1000;
  ticks.push({day:null,startAt:iso(reconcile),endAt:iso(reconcile+4*minute),
    repeatMinutes:null,durationMinutes:null,expiryOnly:true});
  return ticks;
}

export function krxPaperWeekWindowsTaskXml({nodePath,workingDirectory,userSid,manifestPath,manifestSha256,plan,now}){
  if(!isDrivePath(nodePath)||!/[\\/]node\.exe$/i.test(nodePath)||
      !isDrivePath(workingDirectory)||!isKrxPaperWeekManifestPath(manifestPath)||
      typeof manifestSha256!=='string'||manifestSha256.length!==64||!directSha256.test(manifestSha256)||
      typeof userSid!=='string'||!/^S-1-5-(?:21|12)-[0-9]+(?:-[0-9]+){2,5}$/.test(userSid)) {
    throw Error('Use a local Stock folder, Node.js 24, a local JSON file with a SHA-256 digest, and the current Windows SID.');
  }
  const triggers=krxPaperWeekWindowsTriggers(plan,now).map(t=>`<TimeTrigger${t.expiryOnly?' id="PaperExpiryReconcile"':''}>
    ${t.repeatMinutes?`<Repetition><Interval>PT${t.repeatMinutes}M</Interval><Duration>PT${t.durationMinutes}M</Duration><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>`:
      ''}
    <StartBoundary>${escapeXml(t.startAt)}</StartBoundary>
    <EndBoundary>${escapeXml(t.endAt)}</EndBoundary>
    <Enabled>true</Enabled>
  </TimeTrigger>`).join('');
  return `<?xml version="1.0"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <URI>\\${krxPaperWeekTaskName}</URI>
    <Description>Market Desk five-session local paper evidence review (disabled plan)</Description>
  </RegistrationInfo>
  <Triggers>${triggers}</Triggers>
  <Principals><Principal id="Operator">
    <UserId>${escapeXml(userSid)}</UserId>
    <LogonType>InteractiveToken</LogonType>
    <RunLevel>LeastPrivilege</RunLevel>
  </Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>false</StartWhenAvailable>
    <AllowStartOnDemand>false</AllowStartOnDemand>
    <Enabled>false</Enabled>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT4M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Operator"><Exec>
    <Command>${escapeXml(nodePath)}</Command>
    <Arguments>${escapeXml(script+' "'+manifestPath+'" --manifest-sha256='+manifestSha256)}</Arguments>
    <WorkingDirectory>${escapeXml(workingDirectory)}</WorkingDirectory>
  </Exec></Actions>
</Task>`;
}
