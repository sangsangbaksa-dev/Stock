import {isAbsolute} from 'node:path/win32';
import {nextKrxScheduledTick} from './krx-scheduled-tick.js';

export const krxWindowsTaskArguments='--env-file-if-exists=.env scripts/krx-schedule.mjs';
export const krxWindowsTaskInterval='PT30M';
export const krxWindowsTaskExecutionLimit='PT13M';

const escapes={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'};
const xml=value=>value.replace(/[&<>"']/g,c=>escapes[c]);
const localAbsolute=path=>typeof path==='string'&&/^[a-z]:\\/i.test(path)&&
  isAbsolute(path)&&!/["\u0000-\u001f]/.test(path);

export function krxWindowsTaskXml({nodePath,workingDirectory,userSid,now=new Date()}) {
  if(!localAbsolute(nodePath)||!localAbsolute(workingDirectory)||!/[\\/]node\.exe$/i.test(nodePath)||
    typeof userSid!=='string'||!/^S-1-5-(?:21|12)-[0-9]+(?:-[0-9]+){2,5}$/.test(userSid)||!Number.isFinite(+now)) {
    throw Error('Use a local Stock folder, Node.js 24 and a signed-in Windows user account.');
  }
  const start=nextKrxScheduledTick(now).toISOString().replace('.000Z','Z');
  return `<?xml version="1.0"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Market Desk KRX observation only</Description></RegistrationInfo>
  <Triggers><TimeTrigger>
    <Repetition><Interval>${krxWindowsTaskInterval}</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>
    <StartBoundary>${start}</StartBoundary>
    <Enabled>true</Enabled>
  </TimeTrigger></Triggers>
  <Principals><Principal id="Operator">
    <UserId>${xml(userSid)}</UserId>
    <LogonType>InteractiveToken</LogonType>
    <RunLevel>LeastPrivilege</RunLevel>
  </Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>${krxWindowsTaskExecutionLimit}</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Operator"><Exec>
    <Command>${xml(nodePath)}</Command>
    <Arguments>${krxWindowsTaskArguments}</Arguments>
    <WorkingDirectory>${xml(workingDirectory)}</WorkingDirectory>
  </Exec></Actions>
</Task>`;
}
