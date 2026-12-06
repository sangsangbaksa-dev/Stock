import {copyFile,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {pagesMoveTarget} from './pages-move-target.mjs';

const origin='https://stock-market-desk-phi.vercel.app';
const source=fileURLToPath(new URL('../public/',import.meta.url));
const checkFiles=[['/','landing.html'],['/?view=overview','index.html'],['/office.html','office.html'],
  ['/desk-menu.css','desk-menu.css'],['/comparison.js','comparison.js']];

// Never exchange a working fallback for a release Vercel is not serving.
export async function canonicalSiteReady(fetcher=globalThis.fetch,publicDir=source){
  const request=path=>fetcher(origin+path,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  try{
    const results=await Promise.all(checkFiles.map(async ([path,file])=>{
      const [response,expected]=await Promise.all([request(path),readFile(join(publicDir,file))]);
      return response.ok&&expected.equals(Buffer.from(await response.arrayBuffer()));
    }));
    return results.every(Boolean);
  }catch{return false;}
}

export async function buildPagesMove(output){
  await mkdir(output);
  const files=['index.html','landing.html','desk.html','guide.html','office.html','404.html'];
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
  if(!output)throw Error('Supply a new output directory.');
  for(let attempt=0;attempt<8;attempt++){
    if(await canonicalSiteReady()){await buildPagesMove(output);break;}
    if(attempt===7)throw Error('The checked source is not served by Vercel. The existing Pages site was not changed.');
    console.log('Waiting for the verified Vercel release…');
    await sleep(30000);
  }
}
