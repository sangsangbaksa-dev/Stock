import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,readdir,rm,symlink,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildPages} from '../scripts/build-pages.mjs';
import {pagesPublicationStatus} from '../scripts/market-desk-pages-status.mjs';

async function sandbox(t){
  const folder=await mkdtemp(join(tmpdir(),'market-desk-pages-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  return folder;
}
const text=(folder,name)=>readFile(join(folder,name),'utf8');

test('static mirror keeps navigable project-prefixed assets, offline panels and no server handlers',async t=>{
  const folder=await sandbox(t),source=join(folder,'public'),target=join(folder,'pages');
  await cp(new URL('../public/',import.meta.url),source,{recursive:true});
  await writeFile(join(source,'latest-export.json'),'PRIVATE_TEST_EXPORT');
  await writeFile(join(source,'.env'),'PRIVATE_TEST_FILE');
  await buildPages(target,source);
  const names=new Set(await readdir(target));
  for(const forbidden of ['latest-export.json','.env','api','account.js','commands.js','owner-passkey-client.js','member.js','office-state','krx-office.mjs','krx-office-hook.mjs'])
    assert.equal(names.has(forbidden),false);
  assert.ok(names.has('.nojekyll'));
  for(const file of ['index.html','desk.html','guide.html','office.html']){
    const html=await text(target,file);
    assert.match(html,/GitHub Pages 미러 · 정적 읽기 전용/);
    assert.match(html,/form-action 'none'; connect-src 'self'/);
    assert.match(html,/<meta name="referrer" content="no-referrer">/);
    const prefix='/Stock/';
    for(const [,link] of html.matchAll(/(?:href|src)="([^"]+)"/g)){
      if(!link.startsWith('/'))continue;
      assert.ok(link.startsWith(prefix),link);
      const asset=link.slice(prefix.length).split(/[?#]/)[0]||'index.html';
      assert.ok(names.has(asset),asset);
    }
  }
  for(const file of names)if(file.endsWith('.js')){
    const js=await text(target,file);
    assert.doesNotMatch(js,/['"]\/api\//,file);
    assert.doesNotMatch(js,/\b(?:localStorage|sessionStorage|indexedDB|sendBeacon)\b/,file);
    for(const [,fileRef] of js.matchAll(/(?:from\s*|import\()(['"]\.\/[^'"]+\.js)['"]/g))
      assert.ok(names.has(fileRef.slice(3)),fileRef);
  }
  const landing=await text(target,'index.html'),desk=await text(target,'desk.html');
  const menu=landing.match(/<nav[^>]*aria-label="데스크 메뉴"[^>]*>(.*?)<\/nav>/s)[1];
  assert.equal([...menu.matchAll(/href="\/Stock\/(?:desk.html\?view=[a-z-]+|office.html)"/g)].length,7);
  const routes=[...desk.matchAll(/data-desk-view="([^"]+)"/g)].map(m=>m[1]);
  for(const route of routes)assert.ok(desk.includes('href="/Stock/desk.html?view='+route+'"'),route);
  assert.match(desk,/https:\/\/stock-market-desk-phi\.vercel\.app\/\?view=commands/);
  assert.match(desk,/https:\/\/stock-market-desk-phi\.vercel\.app\/\?view=account/);
  assert.doesNotMatch(desk+landing,/<form|type="password"|id="command-unlock"/);
  assert.match(desk,/\?view=human-guide/);
  assert.match(landing,/href="\/Stock\/office.html"/);
  assert.match(desk,/href="\/Stock\/office.html"/);
  const office=await text(target,'office.html');
  assert.match(office,/href="\.\/office-chat\.css"/);
  assert.match(office,/id="office-chat"/);
  assert.match(office,/href="\.\/office-terminal\.css"/);
  assert.match(await text(target,'office-terminal.js'),/export function mountOfficeTerminal/);
  assert.match(await text(target,'office-plan.js'),/export /);
  assert.match(await text(target,'office.js'),/from '\.\/office-chat\.js'/);
  assert.match(await text(target,'office-chat.js'),/export function mountOfficeChat/);
  assert.doesNotMatch(await text(target,'office.html'),/href="http:\/\/127\.0\.0\.1/);
  assert.match(await text(target,'market-desk-guide.md'),/\]\(\/Stock\/office.html\)/);
  assert.match(desk,/불러온 상태는 이 탭의 메모리에만 표시합니다/);
  assert.match(await text(target,'app.js'),/server=\{mode:'setup',market:'KRX'\};/);
  assert.match(await text(target,'market-desk-guide.md'),/\]\(\/Stock\/desk.html\?view=flow\)/);
  assert.equal(await text(source,'latest-export.json'),'PRIVATE_TEST_EXPORT');
});

test('Pages health receipts stay in one panel and clear without touching any browser storage',async t=>{
  const folder=await sandbox(t),target=join(folder,'pages');
  await buildPages(target);
  const {startKrxHealthPanel}=await import(pathToFileURL(join(target,'krx-health.js')));
  const eventNode=()=>({dataset:{},events:{},addEventListener(key,fn){this.events[key]=fn;},focus(){}});
  let browserTouches=0;
  const win={get localStorage(){browserTouches++;throw Error('must not touch origin storage');}};
  const at='2026-12-04T00:32:00.000Z', clock=()=>Date.parse(at)+1000;
  const upload=JSON.stringify({version:1,kind:'krx-auto-health',market:'KRX',source:'scheduled',
    state:'feed-blocked',startedAt:at,finishedAt:at});
  function panel(){
    const ui=Object.fromEntries(['file','clear','message','scheduled'].map(key=>['ops-health-'+key,eventNode()]));
    const doc={getElementById:id=>ui[id]};
    startKrxHealthPanel(doc,win,{clock});
    return {ui,input:ui['ops-health-file'],clear:ui['ops-health-clear'],status:ui['ops-health-scheduled'],
      message:ui['ops-health-message']};
  }
  const opened=panel();
  opened.input.files=[{size:Buffer.byteLength(upload),text:async()=>upload}];
  await opened.input.events.change();
  assert.match(opened.status.textContent,/시세원 자동 이용 권한 미확인/);
  assert.match(opened.message.textContent,/이 탭에만 불러왔습니다.*새로고침/);
  assert.equal(opened.clear.hidden,false);
  const independent=panel();
  assert.match(independent.status.textContent,/불러온 기록 없음/);
  assert.equal(independent.clear.hidden,true);
  opened.clear.events.click();
  assert.match(opened.status.textContent,/불러온 기록 없음/);
  assert.match(opened.message.textContent,/불러온 점검 상태를 지웠습니다/);
  assert.equal(opened.clear.hidden,true);
  assert.equal(browserTouches,0);
});

test('mirror refuses an existing output or an untrusted projected public file',async t=>{
  const folder=await sandbox(t),source=join(folder,'assets');
  await cp(new URL('../public/',import.meta.url),source,{recursive:true});
  const marker=join(folder,'keep');
  await writeFile(marker,'my file');
  await assert.rejects(buildPages(folder,source),{code:'EEXIST'});
  assert.equal(await readFile(marker,'utf8'),'my file');
  // A directory is not a distributable asset; the production check rejects links too.
  const asset=join(source,'account.css');
  await unlink(asset);
  if(process.platform==='win32')await (await import('node:fs/promises')).mkdir(asset);
  else await symlink(marker,asset);
  await assert.rejects(buildPages(join(folder,'new'),source),/Unexpected public asset/);
  assert.equal(await readFile(marker,'utf8'),'my file');
});

test('disabled Pages still builds, and publication only accepts the authorized public project',async()=>{
  const source='https://sangsangbaksa-dev.github.io/Stock/';
  const response=(status,body)=>async()=>new Response(JSON.stringify(body),{status});
  assert.equal((await pagesPublicationStatus(response(404,{}))).ready,false);
  assert.equal((await pagesPublicationStatus(response(200,{public:true,html_url:source,build_type:'legacy'}))).ready,false);
  assert.equal((await pagesPublicationStatus(response(200,{public:true,html_url:source,build_type:'workflow'}))).ready,true);
  await assert.rejects(pagesPublicationStatus(response(403,{})),/Could not verify/);
  await assert.rejects(pagesPublicationStatus(response(200,{public:true,html_url:'https://different.github.io/Stock/'})),/Unexpected GitHub Pages destination/);
});


test('the static office and navigation build identically from a CRLF checkout',async t=>{
  const temp=await sandbox(t),source=join(temp,'source'),lf=join(temp,'lf'),crlf=join(temp,'crlf');
  await cp(new URL('../public/',import.meta.url),source,{recursive:true});
  await buildPages(lf,source);
  for(const file of await readdir(source)){
    if(!/\.(html|md|css|js)$/.test(file))continue;
    const path=join(source,file),data=(await readFile(path,'utf8')).replace(/\r?\n/g,'\r\n');
    await writeFile(path,data);
  }
  await buildPages(crlf,source);
  for(const file of ['index.html','desk.html','landing.js','office.html','office.js','market-desk-guide.md'])
    assert.equal(await text(crlf,file),await text(lf,file),file);
});
