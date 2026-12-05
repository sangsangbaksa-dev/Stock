// Static wiring regression; this test never starts any app, scheduler, provider, or CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const text=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
async function names(dir){return (await readdir(new URL('../'+dir+'/',import.meta.url),{recursive:true,withFileTypes:true})).filter(e=>e.isFile()&&/\.(?:js|mjs|ps1|html)$/.test(e.name)).map(e=>pathToFileURL(join(e.parentPath,e.name)));}
test('only the opt-in local capture command imports the provider store; public/observation/weekly code must not launch it',async()=>{
 for(const dir of ['public','api','scripts','lib'])for(const file of await names(dir)){
    const src=await readFile(file,'utf8');
    if(file.pathname.endsWith('/lib/krx-kis-capture-store.js')||file.pathname.endsWith('/scripts/krx-kis-readonly-capture.mjs')||file.pathname.endsWith('/lib/krx-kis-readonly-capture.js'))continue;
    assert.doesNotMatch(src,/\bcollectLocalKisCapture\s*\(|\bfetchKisQuoteCapture\s*\(|(?:from\s*|import\s*\()\s*['"][^'"]*krx-kis-capture-store|--use-authorized-kis/,file.pathname);
 }
 const cli=await text('scripts/krx-kis-readonly-capture.mjs');
 assert.match(cli,/mode==='plan'\?tail.length!==0:tail.length!==1\|\|tail\[0\]!=='--use-authorized-kis'/);
});
test('npm manual offline paper week command and its isolated Windows action do not load all project secrets',async()=>{
 const pkg=JSON.parse(await text('package.json'));
 assert.equal(pkg.scripts['kr:paper-week'],'node scripts/krx-paper-week.mjs');
 const xml=await text('lib/krx-paper-week-windows.js');assert.doesNotMatch(xml,/--env-file|krx-kis-readonly-capture\.mjs/);
});
