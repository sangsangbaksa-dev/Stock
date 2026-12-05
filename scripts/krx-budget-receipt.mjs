import {resolve} from 'node:path';
import {readKrxObservationBudgetReceipt} from '../lib/krx-budget-receipt.js';
import {checkKrxWindowsPaperLocalRoot} from '../lib/krx-paper-windows-preflight.js';
try{
  if(process.argv.length!==2)throw Error('usage');
  const configured=process.env.MARKET_DESK_DIR||'.market-desk';
  const root=process.platform==='win32'?await checkKrxWindowsPaperLocalRoot(configured,{allowMissing:true,child:'kr'}):resolve(configured,'kr');
  const receipt=await readKrxObservationBudgetReceipt(root);
  console.log(JSON.stringify(receipt,null,2));
  if(receipt.counts===null)process.exitCode=2;
}catch(error){
  console.error(error.message==='usage'?'사용법: node scripts/krx-budget-receipt.mjs':'로컬 검토권 기록을 확인하지 못했습니다.');
  process.exitCode=1;
}
