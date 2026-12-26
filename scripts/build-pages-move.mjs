import {appendFile,copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {pagesMoveTarget} from './pages-move-target.mjs';

const origin='https://stock-market-desk-phi.vercel.app';
const source=fileURLToPath(new URL('../public/',import.meta.url));
// These public entry points and critical bundles must all match the pinned source.
export const canonicalFiles=Object.freeze([
  ['/', 'home.html'], ['/landing.html','landing.html'], ['/?view=overview','index.html'], ['/office.html','command-center.html'],
  ...['ds.css','office-command-wall.js','office-command-wall.css','office-device-panel.css','office-device-panel.js','office-device-schema.js','desk-menu.css','desk-menu.js','navigation.js','comparison.js','member.js','commands.css','market-desk-guide.md','guide.html','guide.js','guide.css',
    'krx-health.js','krx-watch-status.js','flow-observation.js','office-orbit.css','office-orbit.js','office-state.js','krx-review-roles.js','research.html','research.css','research.js','research-evidence.js',
    'krx-research-worker.js','krx-research.js','krx-research-format.js','krx-research-demo.js','krx-paper-execution.js','krx-quant-stats.js','krx-factor-check.js','research-quant.js','research-quant.css','agents-state.js','upgrade.html','upgrade.css','upgrade.js','engine-tools.js','agent-upgrade-data.js','site.css','site-data.js','site-risk.js','site-chart.js','site-forecast.js','site-shell.js','file-json-text.js','home.css','home.js','market-live.js','detail.html','detail.css','detail.js','stocks.html','stocks.css','stocks.js','krx-sessions.js','krx-disclosure-classify.js','krx-dilution-guard.js','krx-event-guard.js','research-season.js','krx-season.js'].map(file=>['/'+file,file]),
].map(Object.freeze));

export async function inspectCanonical(fetcher=globalThis.fetch,publicDir=source){
  const check=async ([path,file])=>{
    let expected;
    try{expected=await readFile(join(publicDir,file));}catch{return {path,status:'local-missing'};}
    try{
      const response=await fetcher(origin+path,{cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(10000)});
      // Vercel 로그인 보호(Deployment Protection)가 운영 주소를 덮으면 401이나 vercel.com 로그인으로 보내는 3xx가 온다.
      if(response.status===401) return {path,status:'protected',httpStatus:401};
      if(response.status>=300&&response.status<400){
        let host='';try{host=new URL(response.headers.get('location')||'',origin+path).hostname;}catch{}
        if(host==='vercel.com'||host.endsWith('.vercel.com'))return {path,status:'protected',httpStatus:response.status};
        return {path,status:'redirect',httpStatus:response.status};
      }
      if(!response.ok) return {path,status:'http-error',httpStatus:response.status};
      return {path,status:expected.equals(Buffer.from(await response.arrayBuffer()))?'match':'mismatch'};
    }catch(error){return {path,status:'unreachable',reason:String(error?.cause?.code||error?.name||'error').slice(0,40)};}
  };
  const checks=await Promise.all(canonicalFiles.map(check));
  return {ready:checks.every(row=>row.status==='match'),protected:checks.every(row=>row.status==='protected'),checks};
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
  }else await moveWhenServed(output);
}

async function setOutput(moved){
  if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,`moved=${moved}\n`);
}

async function moveWhenServed(output){
  for(let attempt=0;attempt<8;attempt++){
    const report=await inspectCanonical();
    if(report.ready){await buildPagesMove(output);await setOutput(true);return;}
    if(report.protected){
      // 운영 주소가 로그인 뒤에 있으면 옛 북마크를 넘겨도 로그인 화면만 보인다. Pages는 그대로 두고 성공으로 끝낸다.
      console.log('::warning::Vercel Authentication protects the production URL (HTTP 401). The existing Pages site was left unchanged.');
      await setOutput(false);
      return;
    }
    const off=report.checks.filter(row=>row.status!=='match');
    console.log(`Waiting for the verified Vercel release… ${off.length} not matching: `+off.slice(0,6).map(row=>row.path+' '+row.status+(row.httpStatus?' '+row.httpStatus:'')+(row.reason?' '+row.reason:'')).join(', '));
    if(attempt===7)throw Error('The checked source is not served by Vercel. The existing Pages site was not changed.');
    await sleep(30000);
  }
}
