// Windows session launcher. No credential values or account data in process arguments.
import {spawnSync} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {handoff} from '../lib/stock-handoff.js';
import {update} from './stock-viewer.mjs';
const project=fileURLToPath(new URL('../',import.meta.url)),dir=join(homedir(),'.market-desk-private','paper-sync');
const script=file=>join(project,'scripts',file);
async function run(){
  const verify=process.argv[2]==='--verify';
  if(!verify&&process.argv[2]!=='--scheduled')throw Error();
  if(!verify){
    const tick=spawnSync(process.execPath,[script('stock-paper.mjs'),'--tick'],{
      cwd:project,windowsHide:true,encoding:'utf8',timeout:130000});
    if(tick.status!==0)throw Error();
    if(!tick.stdout.includes('paper-only: snapshot ready'))return;
    // Same Windows task, strictly after a successful tick. Never call a broker from this stage.
    const status=await handoff({dir,folder:join(project,'.market-desk','kr')}).catch(()=>'blocked');
    console.log('Claude draft: '+status);
    await update().catch(()=>{});
  }
  if(JSON.parse(await readFile(join(dir,'.vercel','project.json'),'utf8')).projectName!=='stock-market-desk')throw Error();
  const cli=join(process.env.APPDATA,'npm','node_modules','vercel','dist','vc.js');
  const env={...process.env,VERCEL_TELEMETRY_DISABLED:'1',COMPUTERNAME:'stock-local'};
  delete env.NODE_OPTIONS;
  const result=spawnSync(process.execPath,['--require',script('stock-hostname.cjs'),cli,'env','run','-e','production',
    '--',process.execPath,script('stock-paper-upload.mjs')],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:45000});
  if(result.status!==0||!result.stdout.includes('paper-only: published'))throw Error();
  console.log('paper-only: synchronized');
}
run().catch(()=>{console.error('paper-only: no update');process.exitCode=2;});
