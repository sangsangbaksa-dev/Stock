import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
const origin='https://member-guide.test';
const sample=(text,revision)=>({status:'member',id:'fixture-only',text,revision,updatedAt:'2025-12-05T08:00:00Z'});
const mime={js:'text/javascript',css:'text/css',html:'text/html'};
async function setup(t,width,get){
  const {chromium}=await import(driver);
  const browser=await chromium.launch({headless:true,...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width,height:780}}), writes=[];
  page.setDefaultTimeout(10000);
  await page.clock.install();
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)throw Error('unexpected external request');
    if(url.pathname==='/api/member-account'){
      const body=route.request().postDataJSON();
      if(body){writes.push(body);return route.fulfill({json:body.action==='logout'?{status:'signed-out'}:sample(body.text,'saved')});}
      return route.fulfill({json:await get()}).catch(()=>{});
    }
    const file=url.pathname==='/'?'index.html':url.pathname.slice(1);
    if(!/^[a-z0-9-]+\.(?:js|css|html)$/.test(file))return route.fulfill({status:404,body:''});
    const data=await readFile(new URL('../public/'+file,import.meta.url)).catch(()=>null);
    return route.fulfill(data?{body:data,contentType:mime[file.split('.').at(-1)]}:{status:404,body:''});
  });
  await page.goto(origin+'/?view=human-guide',{waitUntil:'domcontentloaded'});
  return {page,writes,errors};
}

for(const width of [375,1440]){
  test('slow cross-device reads make progress without overlap ('+width+'px)',{skip:!driver,timeout:45_000},async t=>{
    let reads=0,finish,start;
    const started=new Promise(r=>{start=r;});
    const delayed=new Promise(r=>{finish=r;});
    const {page,writes,errors}=await setup(t,width,()=>{reads++;start();return delayed;});
    await started;
    await page.clock.fastForward(30100);
    finish(sample('다른 기기의 저장본','r1'));
    await page.locator('#human-guide-text').waitFor({state:'visible'});
    assert.equal(await page.locator('#human-guide-text').inputValue(),'다른 기기의 저장본');
    assert.equal(reads,1,'timer must not invalidate or duplicate an in-flight GET');
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  });

  test('an older in-flight read cannot overwrite a save or resurrect logout ('+width+'px)',{skip:!driver,timeout:45_000},async t=>{
    const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {resolve,promise};};
    let data=sample('처음 저장본','r1'),nextRead,started;
    const {page,writes,errors}=await setup(t,width,()=>{
      started?.resolve();
      return nextRead?.promise??data;
    });
    const text=page.locator('#human-guide-text');
    await text.waitFor();
    const startRead=async()=>{
      nextRead=deferred();started=deferred();
      await page.locator('#human-guide-refresh').click();
      await started.promise;
    };
    const settle=async()=>{
      const done=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/member-account'&&r.request().method()==='GET');
      nextRead.resolve(data);nextRead=null;
      await (await done).finished();
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    };
    await startRead();
    await text.fill('새로 저장할 지침');
    await page.locator('#human-guide-save').click();
    await page.waitForFunction(()=>document.querySelector('#human-guide-save').disabled&&document.querySelector('#human-guide-status').textContent.includes('마지막 저장'));
    await settle();
    assert.equal(await text.inputValue(),'새로 저장할 지침');
    await startRead();
    await text.fill('버릴 초안');
    const dialogs=[];
    page.on('dialog',async d=>{dialogs.push(d.type());await d.accept();});
    await page.locator('#human-guide-logout').click();
    await text.waitFor({state:'hidden'});
    await settle();
    assert.equal(await text.inputValue(),'');assert.equal(await text.isHidden(),true);
    assert.deepEqual(writes.map(w=>w.action),['guide-save','logout']);
    assert.deepEqual(dialogs,['confirm']);assert.deepEqual(errors,[]);
  });

  test('dirty guidance survives canceled logout and external navigation; no warning after save ('+width+'px)',{skip:!driver,timeout:45_000},async t=>{
    const {page,writes,errors}=await setup(t,width,()=>sample('저장본','r1'));
    const edit=page.locator('#human-guide-text');
    await edit.fill('미저장 초안');
    const dialogs=[];
    const handler=async d=>{dialogs.push(d.type());await d.dismiss();};
    page.on('dialog',handler);
    await page.locator('#human-guide-logout').click();
    assert.deepEqual(dialogs,['confirm'],'logout must first confirm discarding a dirty draft');
    assert.deepEqual(writes,[]);assert.equal(await edit.inputValue(),'미저장 초안');
    // A user gesture is required before Chromium permits native unload protection.
    await page.evaluate(()=>location.href='/landing.html');
    await page.waitForFunction(()=>document.getElementById('human-guide-text')?.value==='미저장 초안');
    assert.deepEqual(dialogs,['confirm','beforeunload']);
    await page.locator('#human-guide-save').click();
    await page.waitForFunction(()=>document.querySelector('#human-guide-save').disabled&&document.querySelector('#human-guide-status').textContent.includes('마지막 저장'));
    await page.goto(origin+'/landing.html');assert.equal(new URL(page.url()).pathname,'/landing.html');
    assert.deepEqual(dialogs,['confirm','beforeunload']);assert.equal(writes.length,1);assert.deepEqual(errors,[]);
  });
}
