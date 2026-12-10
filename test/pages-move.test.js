import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pagesMoveTarget} from '../scripts/pages-move-target.mjs';
import {buildPagesMove,canonicalSiteReady,inspectCanonical,canonicalFiles} from '../scripts/build-pages-move.mjs';

const old='https://sangsangbaksa-dev.github.io',prod='https://stock-market-desk-phi.vercel.app';
test('old bookmarks keep supported destinations but never forward arbitrary query data or hashes',()=>{
  const cases={
    '/Stock/':'/',
    '/Stock/desk.html':'/?view=overview',
    '/Stock/desk.html?view=flow&token=private#krx-flow-auto':'/?view=flow#krx-flow-auto',
    '/Stock/#performance':'/?view=overview',
    '/stock/landing.html#member-landing':'/#member-landing',
    '/Stock/office.html?view=terminal&file=sensitive#private':'/office.html?view=terminal',
    '/Stock/office.html?view=plan&token=discard':'/office.html?view=plan',
    '/Stock/office.html?view=stack&token=discard':'/office.html?view=stack',
    '/Stock/office.html?view=https://evil.test':'/office.html',
    '/Stock/guide.html':'/?view=guide',
    '/Stock/research.html?file=private#hidden':'/research.html',
    '/Stock/market-desk-guide.md':'/market-desk-guide.md',
    '/Stock/desk.html?view=//evil.test#private':'/?view=overview',
    '/Stock/unknown?redirect=https://evil.test':'/',
  };
  for(const [from,to] of Object.entries(cases))assert.equal(pagesMoveTarget(old+from),prod+to);
});
test('handoff publishes navigation only, no forms, business data or app copies',async t=>{
  const base=await mkdtemp(join(tmpdir(),'stock-pages-move-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const out=join(base,'out');
  await buildPagesMove(out);
  assert.deepEqual((await readdir(out)).sort(),['.nojekyll','404.html','desk.html','guide.html',
    'index.html','landing.html','office.html','research.html','pages-move-target.js'].sort());
  const html=await readFile(join(out,'office.html'),'utf8');
  assert.match(html,/href="https:\/\/stock-market-desk-phi\.vercel\.app\/office.html"/);
  assert.match(html,/no-referrer/);
  assert.doesNotMatch(html,/<form|<input|<iframe/);
  await assert.rejects(buildPagesMove(out),{code:'EEXIST'});
});
test('a happy HTTP status alone is not enough to replace the Pages fallback',async ()=>{
  const paths=Object.fromEntries(canonicalFiles);
  const fixture=async (href,opts)=>{
    assert.equal(new URL(href).origin,prod);
    assert.equal(opts.redirect,'manual');
    const file=paths[href.slice(prod.length)];
    return new Response(await readFile(new URL('../public/'+file,import.meta.url)));
  };
  assert.equal(await canonicalSiteReady(fixture),true);
  assert.equal(await canonicalSiteReady((url,opts)=>url.endsWith('/office.html')?new Response('stale'):fixture(url,opts)),false);
  assert.equal(await canonicalSiteReady(()=>{throw Error('unreachable');}),false);
  const partial=await inspectCanonical((url,opts)=>url.endsWith('/krx-research-worker.js')?new Response('old worker'):
    url.endsWith('/office-command-wall.js')?new Response('not found',{status:404}):fixture(url,opts));
  assert.equal(partial.ready,false);
  assert.deepEqual(partial.checks.filter(r=>r.status!=='match'),[
    {path:'/office-command-wall.js',status:'http-error',httpStatus:404},
    {path:'/krx-research-worker.js',status:'mismatch'},
  ]);
});

test('a production URL behind Vercel login is reported as protected, never as ready',async ()=>{
  const login=async ()=>new Response('Authentication Required',{status:401});
  const report=await inspectCanonical(login);
  assert.equal(report.ready,false);
  assert.equal(report.protected,true);
  const sso=await inspectCanonical(async ()=>new Response(null,{status:307,headers:{location:'https://vercel.com/sso-api?url=x'}}));
  assert.equal(sso.protected,true);
  const elsewhere=await inspectCanonical(async ()=>new Response(null,{status:302,headers:{location:'https://evil.test/'}}));
  assert.equal(elsewhere.protected,false);
  assert.equal(elsewhere.checks[0].status,'redirect');
  const mixed=await inspectCanonical(async href=>href.endsWith('/office.html')?new Response('x',{status:404}):login());
  assert.equal(mixed.protected,false);
});

test('Pages retains generated guide bookmarks, not unrelated data',()=>{
  const fragment='#'+encodeURIComponent('guide-section-일반-심층-검토-모델-구성');
  const origin='https://stock-market-desk-phi.vercel.app/';
  assert.equal(pagesMoveTarget('https://example.github.io/Stock/guide.html?private=x'+fragment),origin+'?view=guide'+fragment);
  assert.equal(pagesMoveTarget('https://example.github.io/Stock/desk.html?view=guide'+fragment),origin+'?view=guide'+fragment);
  assert.equal(pagesMoveTarget('https://example.github.io/Stock/guide.html#guide-section-%ZZ'),origin+'?view=guide');
});

test('every office stylesheet and its direct/transitive application modules are required for handoff',async()=>{
  const office=['office-command-wall.css','office-command-wall.js','office-state.js','krx-review-roles.js'];
  const byPath=new Map(canonicalFiles);
  const source=new Map(await Promise.all(canonicalFiles.map(async([path,file])=>
    [path,await readFile(new URL('../public/'+file,import.meta.url))])));
  const fixture=(href,stale)=>{
    const path=href.slice(prod.length);
    return new Response(path===stale?'stale office asset':source.get(path));
  };
  assert.equal((await inspectCanonical(fixture)).ready,true);
  for(const item of office){
    const path='/'+item;
    assert.equal(byPath.get(path),item,`missing canonical check for ${item}`);
    const result=await inspectCanonical(href=>fixture(href,path));
    assert.equal(result.ready,false,`accepted old ${item}`);
    assert.deepEqual(result.checks.filter(r=>r.status!=='match'),[{path,status:'mismatch'}]);
  }
});
