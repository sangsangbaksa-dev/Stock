// No project .env. Only the exact preflight form below can provide a network transport.
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';

const help='사용법: npm run kr:kis -- demo | week | coverage | status [검토권별-원장.json] | preflight 검토권별-원장.json --read-vts';
const args=process.argv.slice(2),[command='demo',decisionName,flag]=args;
async function run(){
  if(command==='demo'&&args.length<=1){
    const {rehearseKis}=await import('../lib/krx-kis-demo.js');
    return rehearseKis();
  }
  if(command==='week'&&args.length===1){
    const {rehearseKisWeek}=await import('../lib/krx-kis-week.js');
    return rehearseKisWeek();
  }
  const folder=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
  if(command==='coverage'&&args.length===1){
    const {inspectKisUniverse}=await import('../lib/krx-kis-coverage.js');
    return inspectKisUniverse(folder);
  }
  const status=command==='status'&&args.length<=2;
  const preflight=command==='preflight'&&args.length===3&&flag==='--read-vts';
  if(!status&&!preflight)return null;
  const {inspectKisSetup,runKisVtsPreflight}=await import('../lib/krx-kis-preflight.js');
  const local={folder,privateRoot:join(homedir(),'.market-desk-private'),decisionName};
  if(status)return inspectKisSetup(local);
  return runKisVtsPreflight({...local,readVts:true,fetcher:globalThis.fetch});
}

try{
  const report=await run();
  if(!report){
    console.error(help);
    process.exitCode=1;
  }else{
    console.log(JSON.stringify(report,null,2));
    if(report.state==='blocked')process.exitCode=2;
  }
}catch{
  // Do not echo environment values, local paths, provider details or user inputs.
  console.error('KIS 예비 점검을 완료하지 못했습니다. 로컬 설정과 검증 자료를 확인하세요.');
  process.exitCode=1;
}
