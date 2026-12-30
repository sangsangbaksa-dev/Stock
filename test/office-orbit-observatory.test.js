import test from 'node:test';
import assert from 'node:assert/strict';
import {makeInstrument,paintInstrument} from '../public/office-command-wall.js';
import {krxReviewRoles} from '../public/krx-review-roles.js';

const roles=Object.entries(krxReviewRoles).map(([key,r],i)=>({...r,key,no:String(i+1)}));
const scene=makeInstrument(roles);
const ctx=new Proxy({createRadialGradient(){return {addColorStop(){}};}},{get(obj,k){return k in obj?obj[k]:()=>{};}});

test('observatory uses real projection and gives every roster station reachable screen coordinates',()=>{
  for(const [w,h] of [[272,237],[788,405],[440,330]]){
    const side=paintInstrument(ctx,scene,w,h,.55,.44,null,null);
    const top=paintInstrument(ctx,scene,w,h,.55,1.32,null,null);
    const turned=paintInstrument(ctx,scene,w,h,1.15,.44,null,null);
    assert.equal(new Set(side.map(n=>n.key)).size,roles.length);
    assert.notDeepEqual(side.map(n=>[n.x,n.y]),top.map(n=>[n.x,n.y]));
    assert.notDeepEqual(side.map(n=>[n.x,n.y]),turned.map(n=>[n.x,n.y]));
    for(const n of [...side,...top,...turned])assert.ok(n.x>=8&&n.x<=w-8&&n.y>=8&&n.y<=h-8);
  }
});

test('ornamental model animation changes no role data and exposes no fake events',()=>{
  assert.ok(scene.faces.some(x=>x.group==='claw'&&x.decals?.length===4));
  assert.ok(scene.tracks.some(x=>x.group==='rotor'));
  const snapshot=JSON.stringify(scene);
  for(const args of [[.51,.44,null,null],[.52,.44,'risk',null],[.53,1.32,'risk','evidence']])
    paintInstrument(ctx,scene,400,300,...args);
  assert.equal(JSON.stringify(scene),snapshot);
});

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('3D inspection changes the rendered camera without fabricating activity; no-canvas fallback remains readable',{
  skip:!driver,timeout:30000,
},async t=>{
  const {chromium}=await import(driver);
  const {readFile}=await import('node:fs/promises');
  const browser=await chromium.launch({...process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}});
  t.after(()=>browser.close());
  for(const [width,bypass] of [[390,false],[1280,true]]){
    const page=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    if(bypass)await page.addInitScript(()=>{HTMLCanvasElement.prototype.getContext=()=>null;});
    await page.route('**/*',async route=>{
      const {origin,pathname}=new URL(route.request().url());
      if(origin!=='https://orbit.test')return route.abort();
      if(pathname.startsWith('/api/'))return route.fulfill({status:401,json:{error:'sign-in'}});
      if(!/^\/[a-z/.0-9-]+$/.test(pathname))return route.abort();
      try{
        const filename=pathname==='/office.html'?'command-center.html':pathname.slice(1);
        const blob=await readFile(new URL('../public/'+filename,import.meta.url));
        const type={js:'text/javascript',html:'text/html',css:'text/css',webp:'image/webp',svg:'image/svg+xml'}[filename.split('.').at(-1)];
        return route.fulfill({contentType:type,body:blob});
      }catch{return route.abort();}
    });
    await page.goto('https://orbit.test/office.html');
    await page.getByRole('heading',{name:'궤도 관측실'}).waitFor();
    if(bypass){
      assert.equal(await page.locator('.cw-fallback').isVisible(),true);
      assert.equal(await page.locator('.cw-viz-tools').isVisible(),false);
      await page.getByRole('button',{name:/반대 토론/}).click();
      assert.match(await page.locator('.cw-focus').textContent(),/반론/);
    }else{
      const canvas=page.locator('.cw-globe canvas');
      const pixels=()=>canvas.evaluate(n=>n.toDataURL());
      const target=await canvas.evaluate(async canvas=>{
        const {makeInstrument,paintInstrument}=await import('./office-command-wall.js');
        const {krxReviewRoles}=await import('./krx-review-roles.js');
        const rs=Object.keys(krxReviewRoles).map((key,i)=>({key,no:String(i+1)}));
        const tmp=document.createElement('canvas'),rect=canvas.getBoundingClientRect();
        const nodes=paintInstrument(tmp.getContext('2d'),makeInstrument(rs),canvas.clientWidth,canvas.clientHeight,.55,.44,null,null);
        const node=nodes.reduce((best,n)=>n.x>best.x?n:best);
        return {x:rect.x+node.x,y:rect.y+node.y,key:node.key};
      });
      await page.mouse.click(target.x,target.y);
      assert.equal(await page.locator('.cw-legend li[data-key="'+target.key+'"] button').getAttribute('aria-pressed'),'true');
      const start=await pixels();
      await canvas.focus();await page.keyboard.press('ArrowRight');
      assert.notEqual(start,await pixels());
      const side=await pixels();
      await page.getByRole('button',{name:'위에서 보기'}).click();
      assert.notEqual(side,await pixels());
      assert.equal(await page.getByRole('button',{name:'사선으로 보기'}).getAttribute('aria-pressed'),'true');
      assert.equal(await page.getByRole('button',{name:'회전 켜기'}).getAttribute('aria-pressed'),'false');
    }
    assert.deepEqual(errors,[]);
    assert.equal(await page.getByText('연결되지 않음',{exact:true}).isVisible(),true);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.close();
  }
});

test('orbit cables use real role names and never imply research is run automatically',()=>{
  const pairs=scene.wires.map(e=>e.from+'>'+e.to);
  for(const juror of ['evidence','risk','counter'])assert.ok(pairs.includes('triage>'+juror));
  assert.ok(!pairs.includes('triage>pro'));
  assert.ok(pairs.includes('risk>judge'));
  assert.ok(!pairs.some(pair=>/scenario|news|outcome|strategy/.test(pair)));
  for(const {from,to,samples} of scene.wires){
    assert.deepEqual(samples[0],scene.nodes.find(n=>n.r.key===from).p);
    const end=scene.nodes.find(n=>n.r.key===to).p;
    samples.at(-1).forEach((v,i)=>assert.ok(Math.abs(v-end[i])<1e-12));
  }
});
