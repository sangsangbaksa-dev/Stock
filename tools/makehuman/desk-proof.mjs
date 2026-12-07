// Offline A/B proof against a complete local office checkout (one fake event fixture).
// Usage: node desk-proof.mjs /path/to/public /path/to/previous-adapter.js output-directory
import {readFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const {chromium}=await import(process.env.PW_MODULE||'playwright-core');
const [site,before,out]=process.argv.slice(2);await mkdir(out,{recursive:true});
const here=new URL('../../public/',import.meta.url),sha=x=>createHash('sha256').update(x).digest('hex');
const old=await readFile(before),current=await readFile(new URL('office-makehuman.js',here));
const data=await readFile(new URL('office-makehuman-people.json',here));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  for(const width of [1280,390]){
    const hashes={};
    for(const signal of ['work','idle'])for(const [name,adapter] of [['before',old],['after',current]]){
      const p=await browser.newPage({viewport:{width,height:760},hasTouch:width<500,reducedMotion:'reduce'}),errors=[];
      p.on('pageerror',e=>errors.push(e.message));let count=0;
      await p.route('**/*',async route=>{
        const u=new URL(route.request().url()),file=u.pathname.slice(1);
        // Playwright intercepts and fulfills EVERY request here. Do not contact a real server.
        if(u.origin!=='http://127.0.0.1:4397')return route.abort();
        if(file==='office-state'){
          count++;const at='2026-01-12T00:00:00.000Z';
          return route.fulfill({json:{version:1,source:'claude-code-hooks',mode:'live',serverAt:at,events:['session','scheduled-normal','scheduled-urgent','krx-urgent-risk'].map(role=>({at,role,kind:signal,run:'synthetic-desk-check'}))}});
        }
        if(!/^[\w-]+\.(css|html|js|json)$/.test(file)){errors.push(file);return route.abort();}
        const body=file==='office-makehuman.js'?adapter:file==='office-makehuman-people.json'?data:await readFile(join(site,file));
        return route.fulfill({contentType:({css:'text/css',html:'text/html',js:'text/javascript',json:'application/json'})[file.split('.').pop()],body});
      });
      await p.goto('http://127.0.0.1:4397/office.html?renderer=blender');
      await p.locator('.md-atelier-stage[data-renderer=blender][data-people=makehuman]').waitFor();
      await p.getByRole('button',{name:'사장 1인칭',exact:true}).click();
      const step=async(label,n)=>p.getByRole('button',{name:label,exact:true}).evaluate((b,n)=>{for(let k=0;k<n;k++)b.click()},n);
      await step('오른쪽 이동',18);await step('오른쪽 회전',1);await step('앞으로',8);await step('왼쪽 회전',13);
      const stage=p.locator('.md-atelier-stage');await stage.scrollIntoViewIfNeeded();await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
      const shot=await stage.screenshot({path:join(out,'desk-'+width+'-'+signal+'-'+name+'.png')});hashes[signal+name]=sha(shot);
      // The screenshot shows a test fixture, not actual activity; no personal data enters it.
      assert(count>0);assert.deepEqual(errors,[]);await p.close();
    }
    assert.equal(hashes.idlebefore,hashes.idleafter,'neutral screenshots must remain pixel-identical');
    assert.notEqual(hashes.workbefore,hashes.workafter,'an observed work signal must change the pictured hands');
    console.log(width,hashes);
  }
}finally{await browser.close();}
