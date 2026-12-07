import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildPages} from '../scripts/build-pages.mjs';

const driver=process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('mirrored Blender office loads its fixed mesh and behaviors under the Pages prefix only',{
  skip:!driver,timeout:60_000
},async t=>{
  const root=await mkdtemp(join(tmpdir(),'office-blender-mirror-')),out=join(root,'Stock');
  t.after(()=>rm(root,{recursive:true,force:true}));
  await buildPages(out);
  const {chromium}=await import(driver);
  const browser=await chromium.launch({...(process.env.MARKET_DESK_CHROMIUM?{executablePath:process.env.MARKET_DESK_CHROMIUM}:{}),
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:700},hasTouch:true,deviceScaleFactor:2});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),name=url.pathname.slice('/Stock/'.length);
    requests.push([route.request().method(),url.origin,url.pathname]);
    if(url.origin!=='https://mirror.test'||!url.pathname.startsWith('/Stock/')||
        !(/^[a-z0-9-]+\.(?:js|css|html)$/.test(name)||['office-blender-model.json','office-makehuman-people.json'].includes(name)))return route.abort();
    const mime={js:'text/javascript',css:'text/css',html:'text/html',json:'application/json'}[name.split('.').at(-1)];
    try{return route.fulfill({contentType:mime,body:await readFile(join(out,name))});}
    catch{return route.abort();}
  });
  await page.goto('https://mirror.test/Stock/office.html?renderer=blender');
  await page.locator('.md-atelier-stage[data-renderer=blender][data-people=makehuman]').waitFor();
  const button=(name)=>page.getByRole('button',{name,exact:true});
  await page.getByRole('button',{name:/2층/}).first().click();
  await button('모니터 열기').click();
  assert.match(await page.locator('.md-atelier-monitor h3').textContent(),/^2F/);
  await button('모니터 닫기').click();
  await button('사장 1인칭').click();
  assert.equal(await page.locator('.md-atelier canvas[tabindex="0"]').count(),1);
  const paths=requests.map(row=>row[2]);
  for(const name of ['office-blender.js','office-blender-gpu.js','office-ambience.js','office-blender-model.json','office-makehuman.js','office-makehuman-people.json'])
    assert.equal(paths.filter(p=>p==='/Stock/'+name).length,1);
  assert.deepEqual(requests.filter(row=>row[0]!=='GET'||row[1]!=='https://mirror.test'||!row[2].startsWith('/Stock/')),[]);
  assert.ok(!paths.some(p=>p.includes('office-state')&&!p.endsWith('.js')));
  assert.ok(!paths.some(p=>p.endsWith('office-arrival.js')||p.endsWith('/office-presence')));
  assert.deepEqual(errors,[]);
});
