// Real browser: a damaged asset is not cached and each recovery receives a
// fresh context; a healthy copy can be reused only inside this office mount.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('a single valid mesh survives graphics switches and genuine context loss, not document reload',{skip:!driver,timeout:45_000},async t=>{
  const {chromium}=await import(driver),browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});t.after(()=>browser.close());
  const p=await browser.newPage({viewport:{width:390,height:700},isMobile:true,hasTouch:true,reducedMotion:'no-preference'}),errors=[];let reads=0;
  p.on('pageerror',e=>errors.push(e.message));await p.addInitScript(()=>{
    const real=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...rest){const c=real.call(this,type,...rest);if(type==='webgl'&&c)window.latestOfficeGL=c;return c;};
  });
  await p.route('**/*',async r=>{const u=new URL(r.request().url()),n=u.pathname.slice(1);if(u.origin!=='https://office.test'||(!/^[a-z0-9-]+\.(css|html|js)$/.test(n)&&!['office-blender-model.json','office-makehuman-people.json','assets/icons/clawd.webp','favicon.svg'].includes(n))){errors.push(n);return r.abort();}
    if(n==='office-blender-model.json'&&++reads===1)return r.fulfill({contentType:'application/json',body:'{"schema":92}'});
    return r.fulfill({contentType:({css:'text/css',html:'text/html',webp:'image/webp',svg:'image/svg+xml',js:'text/javascript',json:'application/json'})[n.split('.').at(-1)],body:await readFile(new URL('../public/'+n,import.meta.url))});
  });
  const mode=m=>p.locator('.md-atelier-stage[data-renderer='+m+']').waitFor(),btn=n=>p.getByRole('button',{name:n,exact:true});
  await p.goto('https://office.test/office.html?renderer=blender');await mode('fallback');assert.equal(reads,1);
  await btn('Blender 3D 보기').click();await mode('blender');assert.equal(reads,2);
  for(let i=0;i<3;i++){await btn('기본 보기로 전환').click();await mode('canvas');await btn('Blender 3D 보기').click();await mode('blender');}
  assert.equal(reads,2);
  await p.evaluate(()=>window.latestOfficeGL.getExtension('WEBGL_lose_context').loseContext());await mode('fallback');
  await btn('Blender 3D 보기').click();await mode('blender');assert.equal(reads,2);
  await p.reload();await p.locator('.md-atelier-stage').scrollIntoViewIfNeeded();await mode('blender');assert.equal(reads,3);assert.deepEqual(errors,[]);
});
