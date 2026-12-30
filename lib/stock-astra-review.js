// No symbols, account information, free text, raw prices or credentials in the prompt.
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

export const model='gpt-6.3-astra';
const check=ok=>{if(!ok)throw Error('unverified Astra review');};
export function features(quotes,weights,units){
  return [...new Set([...Object.keys(weights),...Object.keys(units)])].sort().map((symbol,id)=>{
    const {price,bars}=quotes[symbol];
    check(bars.length===20&&[price,...bars.map(b=>b.c)].every(x=>Number.isSafeInteger(x)&&x>0));
    const move=p=>Math.round((price/p-1)*10000);
    return {id,held:!!units[symbol],eligible:weights[symbol]===800,
      dayBps:move(bars.at(-1).c),weekBps:move(bars.at(-5).c),monthBps:move(bars[0].c),
      fromHighBps:move(Math.max(price,...bars.map(b=>b.c)))};
  });
}
const schema={type:'object',additionalProperties:false,required:['actions'],properties:{actions:{type:'array',
  items:{type:'string',enum:['buy','sell','hold']}}}};
const instructions='Paper simulation only. No tools. No real trades. Return exactly one action in input order per row. '+
  'Only multi-day swing, medium or long-term investing in Korean cash shares. No day trading. Buy only on sustained multi-session strength and limited drawdown. '+
  'For held positions sell on loss of eligibility or deterioration over multiple sessions. Ignore intraday noise. Otherwise hold. Values are basis points.';
export function validateActions(rows,answer){
  check(answer&&Object.keys(answer).length===1&&Array.isArray(answer.actions)&&answer.actions.length===rows.length);
  answer.actions.forEach((a,i)=>check(a==='hold'||a==='sell'&&rows[i].held||a==='buy'&&!rows[i].held&&rows[i].eligible));
  return answer.actions;
}
async function codex(prompt){
  const dir=await mkdtemp(join(tmpdir(),'stock-astra-'));
  try{
    const spec=join(dir,'schema.json'),out=join(dir,'answer.json');
    await writeFile(spec,JSON.stringify(schema),{mode:0o600});
    const exe=join(homedir(),'AppData','Local','Programs','OpenAI','Codex','bin','codex.exe');
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
      /^(SYSTEMROOT|WINDIR|PATH|PATHEXT|TEMP|TMP|USERPROFILE|HOMEPATH|HOMEDRIVE|APPDATA|LOCALAPPDATA|COMSPEC|USERNAME|PROGRAMFILES|PROGRAMDATA)$/i.test(k)));
    const result=spawnSync(exe,['exec','--ignore-user-config','--no-subagents','--ephemeral','--skip-git-repo-check',
      '--sandbox','read-only','-m',model,'-c','model_reasoning_effort="low"','--output-schema',spec,
      '--output-last-message',out,'-'],{cwd:dir,env,input:prompt,encoding:'utf8',windowsHide:true,timeout:50000});
    check(result.status===0&&/^model:\s+gpt-6\.3-astra\s*$/m.test(result.stderr+'\n'+result.stdout));
    return JSON.parse(await readFile(out,'utf8'));
  }finally{await rm(dir,{recursive:true,force:true});}
}
// Explicit opt-in only. The Windows simulation uses the existing Codex login instead.
export async function responses(prompt,key,fetcher=fetch){
  check(typeof key==='string'&&key.length>0);
  const res=await fetcher('https://api.openai.com/v1/responses',{method:'POST',redirect:'error',signal:AbortSignal.timeout(50000),
    headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({model,store:false,input:prompt,
      max_output_tokens:2048,text:{format:{type:'json_schema',name:'paper_actions',schema,strict:true}}})});
  check(res.ok);
  const data=await res.json();
  check(data.status==='completed'&&!data.error&&/^gpt-6\.3-astra(?:-\d{4}-\d\d-\d\d)?$/.test(data.model));
  const items=data.output.filter(x=>x.type!=='reasoning');
  check(items.length===1&&items[0].type==='message'&&items[0].role==='assistant'&&items[0].content.length===1&&
    items[0].content[0].type==='output_text');
  return JSON.parse(items[0].content[0].text);
}
export async function review(quotes,weights,units,{apiKey}={}){
  const rows=features(quotes,weights,units);
  check(rows.length>0&&rows.length<=20);
  const prompt=instructions+'\n'+JSON.stringify(rows);
  const actions=validateActions(rows,await (apiKey?responses(prompt,apiKey):codex(prompt)));
  const symbols=[...new Set([...Object.keys(weights),...Object.keys(units)])].sort();
  return {model,via:apiKey?'responses':'codex',digest:createHash('sha256').update(prompt).digest('hex'),
    decisions:Object.fromEntries(symbols.map((s,i)=>[s,actions[i]]))};
}
