// 로컬에 저장된 공개 일봉만 읽는다. 주문과 네트워크 접근은 없다.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {studyExits} from '../desk-app/lib/exit-study.js';

const [file,...args]=process.argv.slice(2);
if(!file||args.some(arg=>!['--json','--recheck','--csv'].includes(arg))||
   (args.includes('--csv')&&args.length!==1))throw Error(
  '사용법: node tools/desk-exit-study.mjs <거래일과 종목별 일봉.json> [--json] [--recheck] 또는 [--csv]');
const input=await readFile(file),data=JSON.parse(input.toString('utf8').replace(/^\uFEFF/,''));
const report={sha256:createHash('sha256').update(input).digest('hex'),runs:[]};
const csv=args.includes('--csv');
const periods=[['2017-01-01','2021-01-01'],['2021-01-01','2026-01-01'],['2026-01-01','2026-07-01']];
for(const recheck of csv?[false,true]:[args.includes('--recheck')]){
  for(const [start,before] of periods){
    for(const horizon of [1,5,10,20,60]){
      const run=studyExits(data,{start,before,horizon,recheck});
      report.runs.push(run);
      if(!csv&&!args.includes('--json')){
        console.log(start,before,horizon+'거래일',run.paths+'건',run.recheck?'시가 재확인 후 종가 가정':'다음 시가 가정');
        console.table(run.summary,['grossBps','netBps','doubleCostBps','tail10Bps','days','earlyPct','better','worse']);
      }
    }
  }
}
if(csv){
  const fields=Object.keys(report.runs[0].summary.hold);
  console.log(['start','before','horizon','execution','sample','rule','excluded',...fields].join(','));
  for(const run of report.runs){
    const {start,before,horizon,excluded,recheck}=run;
    for(const sample of ['summary','nonOverlapping']){
      for(const [rule,values] of Object.entries(run[sample])){
        console.log([start,before,horizon,recheck?'confirm-close':'next-open',sample,rule,
          sample==='summary'?excluded:'',...fields.map(f=>values[f])].join(','));
      }
    }
  }
}else if(args.includes('--json'))console.log(JSON.stringify(report));
else console.log('한 종목의 가상 진입별 평균 bp, 기간 중복 포함. 계좌 누적 수익률과 SOR 체결 성과가 아닙니다.');
