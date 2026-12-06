import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {getOperatorCommand,installOperatorCommand,publicCommand} from '../lib/krx-operator-command.js';
import {applyTerminalCommand} from '../lib/terminal-command-apply.js';
import {checkKrxSharedConnection} from '../lib/krx-shared-instructions.js';
import {readKrxLatestSharedResponse} from '../lib/krx-shared-response.js';

try {
  const args=process.argv.slice(2), folder=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
  if (args.length!==1) throw Error('사용법: npm run kr:command -- 운용-명령.json | --show | --shared-check | --shared-result | --clear');
  let receipt;
  if(args[0]==='--shared-check'){
    const result=await checkKrxSharedConnection(folder);
    console.log(JSON.stringify(result,null,2));
    if(['reader-setup-required','unavailable'].includes(result.state))process.exitCode=1;
  }else if(args[0]==='--shared-result'){
    const result=await readKrxLatestSharedResponse(folder);
    console.log(JSON.stringify(result,null,2));
    if(result.state==='unavailable')process.exitCode=1;
  }else{
    if (args[0]==='--clear') {
      await installOperatorCommand(folder,JSON.stringify({version:1,mode:'normal',untilDate:null,note:''}));
    } else if (args[0]!=='--show') receipt=await applyTerminalCommand(folder,await readFile(resolve(args[0]),'utf8'));
    console.log(JSON.stringify({...publicCommand(await getOperatorCommand(folder)),...(receipt&&receipt.state!=='offline'?{receipt}:{})},null,2));
  }
} catch(error) {
  console.error(error?.code?'운용 명령 파일을 읽거나 설치할 수 없습니다.':error.message);
  process.exitCode=1;
}
