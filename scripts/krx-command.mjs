import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {getOperatorCommand,installOperatorCommand,publicCommand} from '../lib/krx-operator-command.js';
import {applyTerminalCommand} from '../lib/terminal-command-apply.js';

try {
  const args=process.argv.slice(2), folder=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr');
  if (args.length!==1) throw Error('사용법: npm run kr:command -- 운용-명령.json | --show | --clear');
  let receipt;
  if (args[0]==='--clear') {
    await installOperatorCommand(folder,JSON.stringify({version:1,mode:'normal',untilDate:null,note:''}));
  } else if (args[0]!=='--show') receipt=await applyTerminalCommand(folder,await readFile(resolve(args[0]),'utf8'));
  console.log(JSON.stringify({...publicCommand(await getOperatorCommand(folder)),...(receipt&&receipt.state!=='offline'?{receipt}:{})},null,2));
} catch(error) {
  console.error(error?.code?'운용 명령 파일을 읽거나 설치할 수 없습니다.':error.message);
  process.exitCode=1;
}
