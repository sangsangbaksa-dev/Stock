import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {pagesMoveTarget} from './pages-move-target.mjs';

const origin='https://stock-market-desk-phi.vercel.app';
const source=fileURLToPath(new URL('../public/',import.meta.url));
// These public entry points and critical bundles must all match the pinned source.
export const canonicalFiles=Object.freeze([
  ['/', 'landing.html'], ['/?view=overview','index.html'], ['/office.html','office.html'],
  ...['ds.css','office-command-wall.js','office-command-wall.css','desk-menu.css','desk-menu.js','navigation.js','comparison.js','member.js','commands.css','market-desk-guide.md','guide.html','guide.js','guide.css',
    'krx-health.js','krx-watch-status.js','flow-observation.js','office.js','office-scene.js','office.css','office-scene.css','office-chat.css','office-terminal.css',
    'office-state.js','office-plan.js','office-research-stack.js','office-research-stack.css','office-orbit.js','office-orbit.css','office-chat.js','office-terminal.js','krx-review-roles.js','office-blender.js','office-blender-gpu.js','office-ambience.js','office-arrival.js','office-blender-model.json','office-makehuman.js','office-makehuman-people.json','research.html','research.css','research.js',
    'krx-research-worker.js','krx-research.js','krx-research-format.js','krx-research-demo.js','krx-paper-execution.js','krx-quant-stats.js','krx-factor-check.js','research-quant.js','research-quant.css','agents.html','agents.css','agents.js','agents-state.js','agents-scene.js','agents-map.js'].map(file=>['/'+file,file]),
].map(Object.freeze));

export async function inspectCanonical(fetcher=globalThis.fetch,publicDir=source){
  const check=async ([path,file])=>{
    let expected;
    try{expected=await readFile(join(publicDir,file));}catch{return {path,status:'local-missing'};}
    try{
      const response=await fetcher(origin+path,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok) return {path,status:'http-error',httpStatus:response.status};
      return {path,status:expected.equals(Buffer.from(await response.arrayBuffer()))?'match':'mismatch'};
    }catch{return {path,status:'unreachable'};}
  };
  const checks=await Promise.all(canonicalFiles.map(check));
  return {ready:checks.every(row=>row.status==='match'),checks};
}

export async function canonicalSiteReady(fetcher=globalThis.fetch,publicDir=source){
  return (await inspectCanonical(fetcher,publicDir)).ready;
}

export async function buildPagesMove(output){
  await mkdir(output);
  const files=['index.html','landing.html','desk.html','guide.html','office.html','research.html','404.html'];
  await Promise.all(files.map(file=>{
    const target=pagesMoveTarget('https://sangsangbaksa-dev.github.io/Stock/'+file);
    return writeFile(join(output,file),`<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'">
<title>Market Desk 주소 변경</title>
<script type="module" src="/Stock/pages-move-target.js"></script>
<main><h1>Market Desk 주소가 바뀌었습니다</h1><p><a rel="noreferrer" href="${target}">새 Market Desk 열기</a></p></main>
</html>\n`);
  }));
  await copyFile(new URL('./pages-move-target.mjs',import.meta.url),join(output,'pages-move-target.js'));
  await writeFile(join(output,'.nojekyll'),'');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const output=process.argv[2];
  if(!output)throw Error('Supply a new output directory or --check.');
  if(output==='--check'){
    const report=await inspectCanonical();
    console.log(JSON.stringify(report,null,2));
    if(!report.ready) process.exitCode=1;
  }else for(let attempt=0;attempt<8;attempt++){
    if(await canonicalSiteReady()){await buildPagesMove(output);break;}
    if(attempt===7)throw Error('The checked source is not served by Vercel. The existing Pages site was not changed.');
    console.log('Waiting for the verified Vercel release…');
    await sleep(30000);
  }
}
