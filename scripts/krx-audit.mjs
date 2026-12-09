import {readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {auditDecisionRecords,prepareKrxAuditEvidence} from '../lib/krx-audit-evidence.js';
import {decisionEdge} from '../public/krx-quant-stats.js';
import {threeStrike} from '../public/krx-three-strike.js';

const [file,...rest]=process.argv.slice(2);
if(rest.length) throw Error('사용법: npm run kr:audit -- [검증한-감사-근거.json]');
const folder=resolve(process.env.MARKET_DESK_DIR||'.market-desk','kr','decisions');
const names=(await readdir(folder).catch(e=>{if(e.code==='ENOENT') return [];throw e;})).filter(f=>f.endsWith('.json')).sort();
const records=[];
for(const name of names) records.push(JSON.parse(await readFile(join(folder,name),'utf8')));
const raw=file?JSON.parse(await readFile(resolve(file),'utf8')):null;
if(file&&!raw) throw Error('감사 근거 JSON을 확인하세요.');
const evidence=prepareKrxAuditEvidence(raw);
const audit=auditDecisionRecords(records,evidence);
// Summary only: a significance check of scored decisions vs their alternatives.
audit.decisionEdge={nextSessionOpen:decisionEdge(audit.rounds),afterDecision:decisionEdge(audit.rounds,{basis:'afterDecision'})};
// Advisory only: consecutive net losses do not change the ledger, claims or validation.
audit.threeStrike=threeStrike(audit.rounds);
console.log(JSON.stringify(audit,null,2));
