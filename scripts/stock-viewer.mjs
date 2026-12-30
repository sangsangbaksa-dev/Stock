import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {screen} from '../lib/stock-market-screen.js';
import {draftStatus} from '../lib/stock-handoff.js';
const dir=join(homedir(),'.market-desk-private');
const load=async name=>JSON.parse(await readFile(join(dir,name),'utf8'));
export async function update(delayed=false){
  const view=await load('paper-sync/astra-view.json').catch(()=>null);
  const css=(await Promise.all(['site','home'].map(f=>readFile(new URL('../public/'+f+'.css',import.meta.url),'utf8')))).join('\n');
  const draft=view&&await draftStatus(join(dir,'paper-sync'),view.at);
  const html=screen(await load('desk-quotes.json'),view,css,delayed,'',draft?.status);
  const path=join(homedir(),'Desktop','Stock Astra.html');
  const tmp=path+'.'+randomUUID()+'.tmp';
  await writeFile(tmp,html,{flag:'wx'});await rename(tmp,path);
}
if(process.argv[1]?.endsWith('stock-viewer.mjs'))await update();
