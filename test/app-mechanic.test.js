import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,readFile,readdir,rm,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inspect,main,repair,restore} from '../scripts/app-mechanic.mjs';

async function desk(t){
  const root=await mkdtemp(join(tmpdir(),'mechanic-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'lib'));await mkdir(join(root,'public'));
  const put=(file,text)=>writeFile(join(root,file),text);
  for(const dir of ['lib','public']){await put(dir+'/teams.js','export const a=1;\n');await put(dir+'/competition.js','export const b=1;\n');}
  await put('public/index.html','<!doctype html><script src="/app.js"></script><a href="/">x</a>');
  await put('public/app.js',"import {a} from './teams.js';\nexport {b} from './competition.js?v=2';\nconsole.log(a);\n");
  const git=(...args)=>execFileSync('git',['-c','user.name=t','-c','user.email=t@example.invalid','-c','commit.gpgsign=false',...args],{cwd:root,stdio:'pipe'});
  git('init','-q');git('add','.');git('commit','-qm','base');
  return {root,put,read:file=>readFile(join(root,file),'utf8')};
}
const kinds=r=>r.faults.map(f=>f.kind+' '+f.file);

test('the shipped screens have no missing, stale, broken, or dangling files',async()=>{
  const root=new URL('..',import.meta.url).pathname;
  assert.deepEqual((await inspect(root)).faults,[]);
});

test('every screen loads the self-contained mechanic before any other script',async()=>{
  const dir=new URL('../public/',import.meta.url);
  for(const file of (await readdir(dir)).filter(f=>f.endsWith('.html'))){
    const html=await readFile(new URL(file,dir),'utf8');
    assert.match(html.match(/<(?:script|link)\b[^>]*>/)[0],/^<script src="(?:\/|\.\/)mechanic\.js">$/,file);
  }
  const code=await readFile(new URL('mechanic.js',dir),'utf8');
  assert.doesNotMatch(code,/\bimport\b|fetch\(|sendBeacon|XMLHttpRequest|localStorage|\.clear\(/);
});

test('fix rebuilds generated files and restores deleted ones but never rewrites a broken file',async t=>{
  const {root,put,read}=await desk(t);
  assert.deepEqual((await inspect(root)).faults,[]);
  await put('lib/teams.js','export const a=2;\n');
  await unlink(join(root,'public/app.js'));
  await put('public/index.html','<!doctype html><script src="/app.js"></script><script src="/gone.js"></script>');
  await put('public/work.js','const half = {;\n');
  const before=await inspect(root);
  assert.deepEqual(kinds(before).sort(),['broken public/work.js','link public/index.html','missing public/app.js','stale public/teams.js']);
  assert.deepEqual((await repair(root,before.faults)).length,2);
  assert.deepEqual(kinds(await inspect(root)).sort(),['broken public/work.js','link public/index.html']);
  assert.equal(await read('public/teams.js'),'export const a=2;\n');
  assert.match(await read('public/app.js'),/teams\.js/);
  assert.equal(await read('public/work.js'),'const half = {;\n');
  const lines=[];
  assert.equal(await main(['--fix'],root,line=>lines.push(line)),1);
  assert.match(lines.at(-1),/고장 2건/);
});

test('restore needs a named broken tracked file and keeps the broken copy',async t=>{
  const {root,put,read}=await desk(t);
  await put('public/app.js','console.log("작업 중");\n');
  await assert.rejects(restore(root,'public/app.js'),/깨진 파일이 아니라서/);
  await assert.rejects(restore(root,'lib/teams.js'),/public 안/);
  await assert.rejects(restore(root,'public/../lib/teams.js'),/public 안/);
  await put('public/new.js','const = 1');
  await assert.rejects(restore(root,'public/new.js'),/커밋에 없는/);
  await put('public/app.js','console.log(');
  const backup=await restore(root,'public/app.js');
  assert.equal(await read(backup),'console.log(');
  assert.match(await read('public/app.js'),/teams\.js/);
  await assert.rejects(main(['--fix','--all'],root,()=>{}),/사용법/);
});

test('the mechanic agent stays outside the investment circuit and outside orders',async()=>{
  const md=await readFile(new URL('../.claude/agents/app-mechanic.md',import.meta.url),'utf8');
  assert.match(md,/하지 않는 일: 실주문·취소/);
  const {krxReviewRoles}=await import('../public/krx-review-roles.js');
  assert.ok(!Object.values(krxReviewRoles).some(role=>role.name==='app-mechanic'));
});

const playwright=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('a broken screen reloads once, then explains itself without touching saved records',{skip:!playwright&&'Playwright unavailable',timeout:60_000},async t=>{
  const module=await import(playwright),chromium=module.chromium??module.default.chromium;
  const code=await readFile(new URL('../public/mechanic.js',import.meta.url),'utf8');
  let serves=true,pages=0;
  const server=createServer((req,res)=>{
    const path=req.url.split('?')[0];
    const js=body=>{res.setHeader('content-type','text/javascript');res.end(body);};
    if(path==='/mechanic.js')return js(code);
    if(path==='/part.js'&&serves)return js('export const ok=1;');
    if(path==='/crash.js')return js('setTimeout(()=>{missingName();},0);');
    if(path==='/net.js')return js("fetch('http://127.0.0.1:1/x');Promise.reject(new DOMException('x','AbortError'));");
    if(path.endsWith('.js')&&path!=='/part.js')return js("import {ok} from './part.js';document.title='ok'+ok;");
    if(!path.endsWith('.html')){res.statusCode=404;return res.end();}
    pages++;
    res.setHeader('content-type','text/html');
    res.setHeader('content-security-policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src *");
    res.end(`<!doctype html><meta charset="utf-8"><title>x</title><script src="/mechanic.js"></script><script type="module" src="/${path.slice(1,-5)}.js"></script><body>x`);
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>server.close());
  const browser=await chromium.launch();t.after(()=>browser.close());
  const origin='http://127.0.0.1:'+server.address().port,open=async path=>{
    const page=await (await browser.newContext({viewport:{width:360,height:640}})).newPage();
    await page.goto(origin+path);return page;
  };
  const bar='#desk-mechanic';
  let page=await open('/fine.html');
  assert.equal(await page.title(),'ok1');assert.equal(await page.locator(bar).count(),0);

  // 파일이 계속 없으면 한 번만 다시 열고 멈춘다.
  serves=false;pages=0;
  page=await open('/fine.html?secret=abc');
  await page.locator(bar).waitFor();await page.waitForTimeout(400);
  assert.equal(pages,2);
  assert.match(await page.locator(bar).innerText(),/불러오지 못했어요/);
  const box=await page.locator(bar).boundingBox();
  assert.ok(box.x>=0&&box.x+box.width<=360&&box.y+box.height<=640);

  // 일시적이었다면 다시 연 화면은 정상이고 막대도 없다.
  pages=0;serves=false;
  page=await (await browser.newContext()).newPage();
  page.on('framenavigated',()=>{if(pages>=1)serves=true;});
  await page.goto(origin+'/fine.html');
  await page.waitForFunction(()=>document.title==='ok1');
  assert.equal(await page.locator(bar).count(),0);

  pages=0;
  page=await open('/crash.html?secret=abc');
  await page.locator(bar).waitFor();
  assert.equal(pages,1);
  assert.match(await page.locator(bar).innerText(),/일부가 멈췄어요/);
  await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.copied=s;}}});localStorage.setItem('keep','1');});
  await page.getByRole('button',{name:'증상 복사'}).click();
  const copied=await page.evaluate(()=>window.copied);
  assert.match(copied,/\/crash\.js:1/);assert.match(copied,/missingName/);assert.doesNotMatch(copied,/secret|abc/);
  await page.getByRole('button',{name:'닫기'}).click();
  assert.equal(await page.locator(bar).count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem('keep')),'1');

  // 통신 실패·취소는 앱 고장이 아니다.
  page=await open('/net.html');await page.waitForTimeout(500);
  assert.equal(await page.locator(bar).count(),0);
});
