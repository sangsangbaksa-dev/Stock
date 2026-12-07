// Synthetic controls in an offline, real Chromium scene. Step only the scene's
// scheduler so counts measure redundant full clears, not machine-specific FPS.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('stationary first-person input settles without freezing a subsequent valid movement or a visible worker',{skip:!driver,timeout:45000},async t=>{
  const {chromium}=await import(driver);
  const browser=await chromium.launch({executablePath:process.env.MARKET_DESK_CHROMIUM,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(()=>browser.close());
  for(const mode of ['blender','canvas'])await t.test(mode,async()=>{
    const p=await browser.newPage({viewport:{width:1024,height:850},reducedMotion:'no-preference'});
    try{
      await p.route('**/*',async route=>{
        const u=new URL(route.request().url()),file=u.pathname.slice(1);
        if(u.origin!=='https://office.test')return route.abort();
        if(!file)return route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/office-scene.css"><main></main>'});
        if(!/^(?:krx-review-roles|office-[a-z-]+)\.(?:js|css|json)$/.test(file))return route.abort();
        return route.fulfill({contentType:({js:'text/javascript',css:'text/css',json:'application/json'})[file.split('.').pop()],body:await readFile(new URL('../public/'+file,import.meta.url))});
      });
      await p.goto('https://office.test/?renderer='+mode);
      await p.evaluate(async()=>{const {mountOfficeScene}=await import('/office-scene.js');window.fixture=mountOfficeScene(document.querySelector('main'));});
      await p.waitForFunction(m=>{const s=document.querySelector('.md-atelier-stage');return s?.dataset.renderer===m&&(m!=='blender'||s.dataset.people==='makehuman');},mode);
      await p.getByRole('button',{name:'사장 1인칭',exact:true}).click();
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
      const value=await p.evaluate(()=>{
        const canvas=document.querySelector('.md-atelier-stage canvas'),ctx=canvas.getContext('2d'),needle=document.querySelector('.plan-you'),pos=()=>needle.getAttribute('transform');
        const original=ctx.clearRect;let clears=0,now=performance.now(),id=0;const queue=new Map();
        ctx.clearRect=function(...args){clears++;return original.apply(this,args);};
        Object.defineProperty(performance,'now',{configurable:true,value:()=>now});
        window.requestAnimationFrame=fn=>{queue.set(++id,fn);return id;};
        window.cancelAnimationFrame=n=>queue.delete(n);
        const ticks=n=>{while(n--){now+=50;const batch=[...queue.values()];queue.clear();for(const fn of batch)fn(now);}};
        const key=(name,on,repeat=false)=>canvas.dispatchEvent(new KeyboardEvent(on?'keydown':'keyup',{code:name,repeat,bubbles:true,cancelable:true}));
        const result={};
        key('KeyA',true);key('KeyD',true);ticks(2);const start=pos();clears=0;ticks(12);result.opposing=clears;
        for(let i=0;i<6;i++){key('KeyD',true,true);ticks(1);}
        result.withKeyRepeat=clears;result.noDrift=pos()===start;
        key('KeyD',false);ticks(4);result.resumed=pos()!==start;key('KeyA',false);ticks(2);
        // Elevator hall faces due north; walking directly backwards hits a
        // solid southern wall, without a tangent that could still slide.
        [...document.querySelectorAll('.md-at-transit button')].find(b=>b.textContent==='엘리베이터 호출').click();
        canvas.focus({preventScroll:true});const hall=pos();key('KeyS',true);ticks(28);const atWall=pos();
        clears=0;ticks(16);result.wallClears=clears;result.blocked=atWall===pos()&&hall!==atWall;
        key('KeyW',true);key('KeyS',false);ticks(4);result.leftWall=atWall!==pos();key('KeyW',false);ticks(2);
        // An unrelated active role on the visible floor still needs frames.
        window.fixture.update({mode:'live',agents:[{role:'session',status:'working'}]});
        key('KeyA',true);key('KeyD',true);ticks(2);clears=0;ticks(8);result.actor=clears;
        window.fixture.dispose();return result;
      });
      t.diagnostic(mode+': '+JSON.stringify(value));
      assert.equal(value.noDrift,true);assert.equal(value.blocked,true);
      assert.equal(value.opposing,0,'no repeated draws for a stationary camera with opposed keys');
      assert.equal(value.withKeyRepeat,0,'native key repeats must not dirty an unchanged direction');
      assert.equal(value.wallClears,0,'a solid wall must not redraw the same scene forever');
      assert.equal(value.resumed,true);assert.equal(value.leftWall,true);assert.ok(value.actor>1);
    }finally{await p.close();}
  });
});
