import {appendFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const api='https://api.github.com/repos/sangsangbaksa-dev/Stock/pages';
const expected='sangsangbaksa-dev.github.io';

// Absence is an expected setup state, not a failed build. Permission,
// transport and schema errors remain visible rather than claiming a deploy.
export async function pagesPublicationStatus(fetcher=globalThis.fetch,token){
  const headers={Accept:'application/vnd.github+json'};
  if(token)headers.Authorization='Bearer '+token;
  const r=await fetcher(api,{headers,signal:AbortSignal.timeout(10000)});
  if(r.status===404)return {ready:false,reason:'GitHub Pages is not enabled in the Stock repository.'};
  if(!r.ok)throw Error('Could not verify GitHub Pages publishing settings.');
  const value=await r.json();
  if(value?.public!==true||typeof value.html_url!=='string')throw Error('Unexpected GitHub Pages metadata.');
  if(value.build_type!=null&&value.build_type!=='workflow')
    return {ready:false,reason:'GitHub Pages publishing source is not GitHub Actions.'};
  const url=new URL(value.html_url);
  if(url.protocol!=='https:'||url.hostname!==expected||!/^\/stock\/?$/i.test(url.pathname)||url.username||url.password)
    throw Error('Unexpected GitHub Pages destination.');
  return {ready:true,reason:'GitHub Pages is configured for the Stock repository.'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const status=await pagesPublicationStatus(globalThis.fetch,process.env.MARKET_DESK_PAGES_TOKEN);
  if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'ready='+status.ready+'\n');
  console.log(status.reason);
}
