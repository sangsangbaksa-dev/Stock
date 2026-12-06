import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pagesMoveTarget} from '../scripts/pages-move-target.mjs';
import {buildPagesMove,canonicalSiteReady} from '../scripts/build-pages-move.mjs';

const old='https://sangsangbaksa-dev.github.io',prod='https://stock-market-desk-phi.vercel.app';
test('old bookmarks keep supported destinations but never forward arbitrary query data or hashes',()=>{
  const cases={
    '/Stock/':'/',
    '/Stock/desk.html':'/?view=overview',
    '/Stock/desk.html?view=flow&token=private#krx-flow-auto':'/?view=flow#krx-flow-auto',
    '/Stock/#performance':'/?view=overview',
    '/stock/landing.html#member-landing':'/#member-landing',
    '/Stock/office.html?view=terminal&file=sensitive#private':'/office.html?view=terminal',
    '/Stock/office.html?view=https://evil.test':'/office.html',
    '/Stock/guide.html':'/?view=guide',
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
    'index.html','landing.html','office.html','pages-move-target.js'].sort());
  const html=await readFile(join(out,'office.html'),'utf8');
  assert.match(html,/href="https:\/\/stock-market-desk-phi\.vercel\.app\/office.html"/);
  assert.match(html,/no-referrer/);
  assert.doesNotMatch(html,/<form|<input|<iframe/);
  await assert.rejects(buildPagesMove(out),{code:'EEXIST'});
});
test('a happy HTTP status alone is not enough to replace the Pages fallback',async ()=>{
  const paths={'/':'landing.html','/?view=overview':'index.html','/office.html':'office.html',
    '/desk-menu.css':'desk-menu.css','/comparison.js':'comparison.js'};
  const fixture=async (href,opts)=>{
    assert.equal(new URL(href).origin,prod);
    assert.equal(opts.redirect,'error');
    const file=paths[href.slice(prod.length)];
    return new Response(await readFile(new URL('../public/'+file,import.meta.url)));
  };
  assert.equal(await canonicalSiteReady(fixture),true);
  assert.equal(await canonicalSiteReady((url,opts)=>url.endsWith('/office.html')?new Response('stale'):fixture(url,opts)),false);
  assert.equal(await canonicalSiteReady(()=>{throw Error('unreachable');}),false);
});
