import {fileURLToPath} from 'node:url';
import {officeEventFolder,officeInputLimit,recordOfficeHook} from '../lib/krx-office-events.js';

const project=fileURLToPath(new URL('../',import.meta.url));

// Official Claude Code command hooks receive a JSON object via stdin. This hook
// is observation only: never print payloads, change decisions, or expose errors.
try{
  const chunks=[];
  let bytes=0;
  for await(const chunk of process.stdin){
    bytes+=chunk.length;
    if(bytes>officeInputLimit)break;
    chunks.push(chunk);
  }
  if(bytes>0&&bytes<=officeInputLimit){
    const payload=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
    await recordOfficeHook(officeEventFolder(project,process.env.MARKET_DESK_DIR),payload);
  }
}catch{}
