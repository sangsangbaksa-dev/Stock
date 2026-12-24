import {readFile} from 'node:fs/promises';
import {alphaDecay,auditSamples} from '../public/krx-alpha-decay.js';
import {krxCliMessage} from '../lib/krx-cli-message.js';

try {
  const [file,cutoff,basis,...extra]=process.argv.slice(2);
  if (!file||!cutoff||extra.length) throw Error('사용법: npm run kr:alpha-decay -- kr-audit결과.json 학습기준일(YYYY-MM-DD) [nextSessionOpen|afterDecision]');
  const audit=JSON.parse(await readFile(file,'utf8'));
  const samples=auditSamples(audit,basis||'nextSessionOpen');
  console.log(JSON.stringify(alphaDecay(samples,{cutoff}),null,2));
} catch(error) {
  console.error(krxCliMessage(error));
  process.exitCode=1;
}
