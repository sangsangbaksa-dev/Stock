import {readFile,stat} from 'node:fs/promises';
import {edgeLabReport,runEdgeLab} from '../public/krx-edge-lab.js';
import {krxCliMessage} from '../lib/krx-cli-message.js';

try {
  const args=process.argv.slice(2);
  const markdown=args.includes('--report');
  const [file,...extra]=args.filter(a=>a!=='--report');
  if (!file||extra.length) throw Error('사용법: npm run kr:edge-lab -- 일별수급입력.json [--report]');
  const info=await stat(file);
  if (!info.isFile()||info.size>160*1024*1024) throw Error('160MB 이하의 일반 JSON 파일을 지정하세요.');
  const lab=runEdgeLab(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readFile(file))));
  console.log(markdown?edgeLabReport(lab):JSON.stringify(lab,null,2));
} catch(error) {
  console.error(krxCliMessage(error));
  process.exitCode=1;
}
