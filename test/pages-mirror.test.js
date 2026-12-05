import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,readdir,rm,symlink,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPages} from '../scripts/build-pages.mjs';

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
  for(const forbidden of ['latest-export.json','.env','api','account.js','commands.js','owner-passkey-client.js'])
    assert.equal(names.has(forbidden),false);
  assert.ok(names.has('.nojekyll'));
  for(const file of ['index.html','desk.html','guide.html']){
    const html=await text(target,file);
    assert.match(html,/GitHub Pages 미러 · 정적 읽기 전용/);
    assert.match(html,/form-action 'none'; connect-src 'self'/);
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
    for(const [,fileRef] of js.matchAll(/(?:from\s*|import\()(['"]\.\/[^'"]+\.js)['"]/g))
      assert.ok(names.has(fileRef.slice(3)),fileRef);
  }
  const landing=await text(target,'index.html'),desk=await text(target,'desk.html');
  assert.equal((landing.match(/href="\/Stock\/desk.html\?view=/g)||[]).length>=11,true);
  assert.match(desk,/https:\/\/stock-market-desk-phi\.vercel\.app\/\?view=commands/);
  assert.match(desk,/https:\/\/stock-market-desk-phi\.vercel\.app\/\?view=account/);
  assert.doesNotMatch(desk,/<form|type="password"|id="command-unlock"/);
  assert.match(await text(target,'market-desk-guide.md'),/\]\(\/Stock\/desk.html\?view=flow\)/);
  assert.equal(await text(source,'latest-export.json'),'PRIVATE_TEST_EXPORT');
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
