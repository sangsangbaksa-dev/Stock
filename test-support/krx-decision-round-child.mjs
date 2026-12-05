import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {basename,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';

// Only the test worker uses this synthetic decision; the parent also imports
// the fixture constants without starting a worker or opening any files.
export const checkedAt='2026-12-04T00:32:00.000Z',stamp=checkedAt.replaceAll(':','-');
export const now=new Date('2026-12-04T00:36:00.000Z');
export const result={checkedAt,claimId:'100-1',rows:[{symbol:'000001',quoteAt:'2026-12-04T00:30:00.000Z',
  currentBps:500,targetBps:750,route:'debate',sector:'synthetic'}]};
export const receipt={claimId:'100-1',packetHash:'a'.repeat(64),claimedSymbols:['000001']};

if(process.argv[2]==='krx-decision-crash-fixture'){
  const [folder,phase]=process.argv.slice(3);
  try {
    if(!process.send||!['pending','committed'].includes(phase)||
      !/^krx-decision-round-[a-z0-9]+$/i.test(basename(folder))||
      await fs.realpath(dirname(folder))!==await fs.realpath(tmpdir()))throw Error('invalid-disposable-fixture');
    let parked=false;
    const pause=()=>{
      parked=true;
      process.send({event:'ready',phase});
      // Keep the exact stack, including its closing finally, alive until the
      // test terminates this worker. IPC proves it is alive at contention.
      return new Promise(()=>{setInterval(()=>{},1000);});
    };
    process.on('message',message=>{
      if(parked&&message?.event==='ping'&&['before','after'].includes(message.step))
        process.send({event:'pong',phase,step:message.step});
    });
    if(phase==='committed'){
      const destination=join(folder,stamp+'.claim-'+receipt.claimId+'.json'),publish=fs.link;
      fs.link=async(from,to,...rest)=>{
        await publish(from,to,...rest);
        if(to===destination)await pause();
      };
      syncBuiltinESMExports();
    }
    const {recordDecision}=await import('../lib/decision-audit.js');
    await recordDecision(folder,result,now,{freshOnly:true,claimScoped:true,beforeRecord:async()=>{
      if(phase==='pending')await pause();
      return receipt;
    }});
    throw Error('worker-did-not-park');
  }catch{
    if(process.connected)process.send({event:'worker-error',phase},()=>process.disconnect());
    process.exitCode=1;
  }
}
