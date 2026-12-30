// Optional Chromium gate for the rendering/data boundary. These hostnames are
// intercepted in-process; test code never reaches a real deployment or server.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const publicOrigin='https://office.test',localOrigin='http://127.0.0.1:4397';
const url='/office.html?renderer=blender',mesh='/office-blender-model.json',state='/office-state';
const people='/office-makehuman-people.json';
const staticNames=['/office.html','/office.css','/office-scene.css','/office-chat.css','/office-terminal.css','/office-research-stack.css','/office-orbit.css','/ds.css','/mobile.css',
  '/office-command-wall.css','/office-command-wall.js','/assets/icons/clawd.webp','/favicon.svg','/mechanic.js',
  '/office.js','/office-scene.js','/office-state.js','/office-plan.js','/office-terminal.js','/office-chat.js','/krx-review-roles.js',
  '/office-blender.js','/office-blender-gpu.js','/office-ambience.js','/office-makehuman.js',mesh,people];
const mime={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',webp:'image/webp',svg:'image/svg+xml'};
const dir=process.env.MARKET_DESK_OFFICE_TEST_PUBLIC
  ?pathToFileURL(resolve(process.env.MARKET_DESK_OFFICE_TEST_PUBLIC)+'/'):new URL('../public/',import.meta.url);
const secret='SYNTHETIC_TRANSCRIPT_MUST_NOT_APPEAR',role='krx-debate-con';
const waitFor=(page,selector,pattern)=>page.waitForFunction(([selector,source])=>
  new RegExp(source).test(document.querySelector(selector)?.textContent??''),[selector,pattern.source]);

async function fixture(page,origin,{local=false}={}){
  const requests=[],unexpected=[],errors=[];
  let phase='first',release;
  const gate=new Promise(r=>{release=r;});
  const firstAt=new Date(Date.now()-15_000).toISOString(),secondAt=new Date(Date.now()-5_000).toISOString();
  const meta=(at,kind)=>({at,kind,role,run:'synthetic-local-run',transcript_path:secret,prompt:secret});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const request=route.request(),link=new URL(request.url()),path=link.pathname;
    const sameAsset=link.origin===origin&&(staticNames.includes(path)||local&&path==='/office-arrival.js')&&(!link.search||path==='/office.html'&&link.search==='?renderer=blender');
    const allowedLocal=local&&link.origin===origin&&path===state&&!link.search;
    if(request.method()!=='GET'||(!sameAsset&&!allowedLocal)){
      unexpected.push(request.method()+' '+link.href);return route.abort();
    }
    const headers=await request.allHeaders();
    requests.push({path,phase,credentials:headers.cookie??headers.authorization??null});
    if(allowedLocal){
      if(phase==='down')return route.fulfill({status:503,contentType:'application/json',body:'{"error":"synthetic temporarily unavailable"}'});
      return route.fulfill({json:{
        version:1,mode:'live',source:'claude-code-hooks',serverAt:new Date().toISOString(),stale:false,
        events:[meta(firstAt,'work'),...(phase==='recovered'?[meta(secondAt,'end')]:[])],
      }});
    }
    if(local&&path===mesh){await gate;return route.fulfill({contentType:mime.json,body:'{"not-valid-json"'});}
    try{
      return await route.fulfill({contentType:mime[path.split('.').at(-1)],body:await readFile(new URL(path.slice(1),dir))});
    }catch(e){
      if(e?.code!=='ENOENT')throw e;
      return route.fulfill({status:404,body:''});
    }
  });
  return {requests,errors,unexpected,release,firstAt,secondAt,setPhase:next=>{phase=next;}};
}

function checkNoPrivateNetwork(f,{hasPeople=false}={}){
  assert.deepEqual(f.unexpected,[]);
  assert.deepEqual(f.errors,[]);
  assert.ok(f.requests.every(row=>row.credentials===null),'requests carry no cookies or authorization');
  for(const file of [mesh,'/office-blender.js','/office-blender-gpu.js','/office-ambience.js',...(hasPeople?['/office-makehuman.js',people]:[])])
    assert.equal(f.requests.filter(row=>row.path===file).length,1,file+' is requested exactly once');
}

test('Blender public assets do not open a feed; loopback receipts survive renderer fallback separately',
  {skip:!driver,timeout:65_000},async t=>{
    const {chromium}=await import(driver);
    const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
      args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    t.after(()=>browser.close());
    await t.test('public opt-in GETs only the known static assets without polling or demo claims',async()=>{
      const p=await browser.newPage({viewport:{width:375,height:740},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
      p.setDefaultTimeout(6000);
      const f=await fixture(p,publicOrigin);
      try{
        await p.context().addCookies([{name:'mesh_probe',value:secret,domain:'office.test',path:mesh,secure:true}]);
        await p.context().addCookies([{name:'people_probe',value:secret,domain:'office.test',path:people,secure:true}]);
        await p.clock.install();
        await p.goto(publicOrigin+url,{waitUntil:'commit'});
        await p.locator('.md-atelier-stage[data-renderer="blender"][data-people="makehuman"]').waitFor();
        await waitFor(p,'#office-mode',/^공개 화면 · 데모 대기$/);
        // Two complete cycles of the loopback 2s polling interval pass while
        // the public office remains visible and opted in to Blender.
        await p.clock.runFor(4200);
        assert.equal(await p.locator('#office-mode').getAttribute('data-mode'),'waiting');
        assert.equal(await p.locator('#office-mode').textContent(),'공개 화면 · 데모 대기');
        assert.equal(await p.locator('#office-log-summary').textContent(),'');
        assert.ok(await p.locator('#office-live').isHidden());
        assert.deepEqual(f.requests.filter(row=>[state,'/office-arrival.js','/office-presence'].includes(row.path)),[]);
        checkNoPrivateNetwork(f,{hasPeople:true});
      }finally{f.release();await p.close();}
    });
    await t.test('127.0.0.1 validated signals survive 503 and corrupt asset, then resume',async()=>{
      const p=await browser.newPage({viewport:{width:1280,height:760},reducedMotion:'reduce'});
      p.setDefaultTimeout(6000);
      const f=await fixture(p,localOrigin,{local:true});
      try{
        await p.context().addCookies([mesh,people,state].map(path=>({name:'local_probe',value:secret,domain:'127.0.0.1',path})));
        await p.goto(localOrigin+url,{waitUntil:'commit'});
        await p.locator('.md-atelier-stage[data-renderer="loading"]').waitFor();
        await waitFor(p,'#office-mode',/^실시간 · 로컬 Claude Code$/);
        await p.getByLabel('사무실 역할 선택').selectOption(role);
        await p.getByRole('button',{name:'모니터 열기',exact:true}).click();
        await waitFor(p,'.md-atelier-monitor .md-at-source',/^로컬 관측 · 컴퓨터 작업$/);
        const rows=p.locator('.md-atelier-monitor ol li'),clock=p.locator('#office-events time');
        assert.equal(await rows.count(),1);
        assert.equal(await clock.getAttribute('datetime'),f.firstAt);
        assert.equal(await p.locator('#office-mode').getAttribute('data-mode'),'live');
        f.setPhase('down');
        await waitFor(p,'.md-atelier-monitor .md-at-source',/^로컬 관측 · 신호 지연$/);
        assert.equal(await p.locator('#office-mode').getAttribute('data-mode'),'waiting');
        assert.match(await p.locator('#office-source').textContent(),/새 신호 없음 · 마지막 관측/);
        assert.equal(await clock.getAttribute('datetime'),f.firstAt);
        f.release();
        await p.locator('.md-atelier-stage[data-renderer="fallback"]').waitFor();
        assert.equal(await rows.count(),1);
        assert.equal(await clock.getAttribute('datetime'),f.firstAt);
        assert.match(await rows.first().textContent(),/ · 작업$/);
        assert.ok(await p.getByRole('button',{name:'모니터 닫기',exact:true}).evaluate(n=>document.activeElement===n));
        f.setPhase('recovered');
        await waitFor(p,'.md-atelier-monitor .md-at-source',/^로컬 관측 · 종료$/);
        await waitFor(p,'#office-mode',/^실시간 · 로컬 Claude Code$/);
        assert.equal(await p.locator('#office-mode').getAttribute('data-mode'),'live');
        assert.deepEqual(await clock.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('datetime'))),[f.secondAt,f.firstAt]);
        assert.equal(await rows.count(),2);
        assert.match(await p.locator('#office-log-summary').textContent(),/수신한 신호 2건 · 작업 1 · 인계 0 · 오류 0/);
        assert.ok(!(await p.locator('body').innerText()).includes(secret));
        assert.equal(await p.locator('.md-atelier-stage').getAttribute('data-renderer'),'fallback');
        assert.deepEqual([...new Set(f.requests.filter(row=>row.path===state).map(row=>row.phase))],['first','down','recovered']);
        assert.ok(f.requests.every(row=>row.path!==people&&row.path!=='/office-makehuman.js'));
        checkNoPrivateNetwork(f);
      }finally{f.release();await p.close();}
    });
  });
