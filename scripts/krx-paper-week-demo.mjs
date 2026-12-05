import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runKrxPaperWeek,validateKrxPaperWeekPlan,krxPaperWeekPlanDigest} from '../lib/krx-paper-week.js';
import {readCommittedKrxPaperMetrics} from '../lib/krx-paper-metrics-commit.js';

if(process.argv.length!==2){console.error('사용법: npm run kr:paper-week-demo');process.exitCode=1;}
else {
  const root=await mkdtemp(join(tmpdir(),'krx-paper-demo-'));
  try {
    const days=['2025-02-03','2025-02-04','2025-02-05','2025-02-06','2025-02-07'], symbol='000001';
    const plan={version:1,kind:'krx-paper-week-plan',weekId:'synthetic-demo',evidenceDirectory:'sample',
      expiresAt:'2025-02-08T00:00:00.000Z',calendar:Object.fromEntries(days.map(day=>[day,{open:'09:00',close:'15:30'}]))};
    const dir=join(root,'sample');await mkdir(dir);
    for(const [i,day] of days.entries()){
      const start=Date.parse(day+'T00:00:00Z'),at=n=>new Date(start+n*1800000).toISOString();
      const data={version:1,kind:'krx-paper-week-day',day,source:'synthetic',recordedAt:at(13),
        replay:{initialKrw:1000000,feeBps:10,slippageBps:15,participationBps:100,sellTaxBps:{[symbol]:10},
          snapshots:[{observedAt:new Date(start+60000).toISOString(),universeAsOf:at(0),
            holdings:[{symbol,sector:'synthetic',paperBps:800}]}],
          frames:Array.from({length:13},(_,j)=>({at:at(j),closeAt:at(j+1),quotes:{[symbol]:{open:10000+i*100,close:10000+i*100,
            openVolume:1000,halted:false,corporateAction:false}}}))}};
      await writeFile(join(dir,day+'.json'),JSON.stringify(data));
    }
    const now=new Date('2025-02-07T07:00:00.000Z'),normalized=validateKrxPaperWeekPlan(plan);
    const status=await runKrxPaperWeek(root,plan,{now});
    const metrics=await readCommittedKrxPaperMetrics(root,{plan:normalized,digest:krxPaperWeekPlanDigest(normalized),now});
    console.log(JSON.stringify({sample:'synthetic',status,metrics},null,2));
  }catch{console.error('합성 모의 검증을 완료하지 못했습니다.');process.exitCode=1;}
  finally {await rm(root,{recursive:true,force:true});}
}
