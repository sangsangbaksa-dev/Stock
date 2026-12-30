import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {defaultSymbols} from '../lib/performance.js';

// The child runs both normal CLIs. Every broker request is intercepted before transport.
test('broker execution verifies cash-only settings and bounds submissions in both modes',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'desk-cash-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const preload=join(folder,'broker.mjs'),ordersFile=join(folder,'requests');
  await writeFile(preload,`
    import {appendFileSync} from 'node:fs';
    const {scenario,symbols,ordersFile}=JSON.parse(process.env.MOCK_BROKER);
    let configs=0;
    globalThis.fetch=async (url,options)=>{
      const path=new URL(url).pathname;
      let out;
      if(path==='/v2/account') out={id:'fixture',currency:'USD',status:'ACTIVE',trading_blocked:false,
        account_blocked:false,multiplier:scenario==='margin'?'2':'1',equity:'10000',cash:'3000',
        non_marginable_buying_power:scenario==='unknown-cash'?null:'15'};
      else if(path==='/v2/account/configurations') out={
        max_margin_multiplier:scenario==='unknown-limit'?undefined:'1',
        no_shorting:scenario!=='shortable' && !(scenario==='settings-changed' && ++configs>1)};
      else if(path==='/v2/clock') out={is_open:true,next_close:new Date(Date.now()+3600000).toISOString()};
      else if(path==='/v2/positions') out=symbols.map(symbol=>({symbol,qty:'5',qty_available:'5',side:'long',asset_class:'us_equity'}));
      else if(path.endsWith('/quotes/latest')) out={quote:{bp:100,ap:100,t:new Date().toISOString()}};
      else if(path==='/v2/orders' && options.method==='GET') out=[];
      else if(path==='/v2/orders' && options.method==='POST') {
        appendFileSync(ordersFile,options.body+'\\n');out={status:'accepted'};
      } else throw Error('Unexpected mocked request '+path);
      return Response.json(out);
    };
  `);
  for (const [i,scenario] of ['margin','shortable','unknown-limit','unknown-cash','leveraged-etf','settings-changed','ok'].entries()){
    const symbols=[...defaultSymbols];
    if(scenario==='leveraged-etf') symbols[0]='TQQQ';
    const checkedAt=new Date().toISOString();
    const rows=symbols.map((symbol,i)=>({symbol,currentBps:700,route:i<2?'debate':'skip',
      quoteAt:checkedAt,sources:[]}));
    const draft={market:'US',version:1,state:'complete',checkedAt,rows};
    const result={...draft,rows:rows.map((row,i)=>i>=2?row:{...row,targetBps:800,
      reason:'fixture',invalidate:'fixture',votes:['a','b'].map(voter=>({voter,action:'buy'}))})};
    const packet={draft,mode:'full',review:symbols,facts:[],daily:symbols.map(symbol=>({symbol,sessions:20}))};
    const resultFile=join(folder,'result.json'),packetFile=join(folder,'packet.json');
    await Promise.all([writeFile(resultFile,JSON.stringify(result)),writeFile(packetFile,JSON.stringify(packet)),writeFile(ordersFile,'')]);
    const response=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,'scripts/alpaca-execute.mjs',resultFile,packetFile],{
      encoding:'utf8',env:{...process.env,MARKET_DESK_DIR:join(folder,String(i)),
        EXECUTION_ACCOUNT:i%2?'paper':'live',EXECUTION_SUBMIT:'true',EXECUTION_ALPACA_KEY:'mock',EXECUTION_ALPACA_SECRET:'mock',
        MOCK_BROKER:JSON.stringify({scenario,symbols,ordersFile})}
    });
    const received=(await readFile(ordersFile,'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
    if(scenario==='ok'||scenario==='settings-changed'){
      assert.deepEqual(received.map(order=>[order.symbol,order.side,Number(order.qty)*Number(order.limit_price)]),
        [[symbols[0],'buy',15]],response.stderr);
    } else assert.deepEqual(received,[],scenario);
    assert.equal(response.status,scenario==='ok'?0:1,response.stderr||scenario);
  }
});
