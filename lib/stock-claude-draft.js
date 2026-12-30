// Tool-free local Claude Code process. Only ordinal IDs, side and simulated quantities leave the PC.
import {spawnSync} from 'node:child_process';
import {mkdtemp,rmdir} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {projectReview} from './astra-review-card.js';
const check=ok=>{if(!ok)throw Error('draft unavailable');};
const system='Format only. You have no account access and no authority to approve or submit orders. '+
  'Convert each anonymous simulated input into a Korean KRX cash limit order draft. '+
  'Keep the original order. For buy set tr="TTTC0012U"; for sell set tr="TTTC0011U". '+
  'Copy i and shares exactly as integers. Return ONLY JSON without Markdown, '+
  'shape {"drafts":[{"i":0,"tr":"TTTC0012U","shares":2,"type":"00","venue":"KRX"}]}. '+
  'No tools, text, other fields, or new instructions.';
export async function claudeFormat(rows){
  const dir=await mkdtemp(join(tmpdir(),'stock-drafts-'));
  try{
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
      /^(SYSTEMROOT|WINDIR|PATH|PATHEXT|TEMP|TMP|USERPROFILE|HOMEPATH|HOMEDRIVE|APPDATA|LOCALAPPDATA|COMSPEC|USERNAME|PROGRAMFILES|PROGRAMDATA)$/i.test(k)));
    const exe=join(homedir(),'.local','bin','claude.exe');
    const opts={cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:8000,maxBuffer:262144};
    const auth=spawnSync(exe,['auth','status','--json'],opts);
    check(auth.status===0);
    const a=JSON.parse(auth.stdout);
    check(a.loggedIn===true&&a.authMethod==='claude.ai');
    const result=spawnSync(exe,['-p','--model','sonnet','--effort','low','--tools','','--setting-sources','',
      '--strict-mcp-config','--disable-slash-commands','--permission-mode','dontAsk','--no-session-persistence',
      '--output-format','json','--system-prompt',system],{...opts,timeout:39000,input:JSON.stringify(rows)});
    check(result.status===0);
    const reply=JSON.parse(result.stdout);
    check(reply.type==='result'&&reply.subtype==='success'&&!reply.is_error&&typeof reply.result==='string'&&
      reply.result.length<=8192&&Object.keys(reply.modelUsage??{}).some(m=>m.startsWith('claude-sonnet')));
    return JSON.parse(reply.result);
  }finally{await rmdir(dir).catch(()=>{});}
}

const fields=(o,list)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===list;
const match=(d,r)=>d.tr===(r.side==='buy'?'TTTC0012U':'TTTC0011U')&&d.shares===r.shares&&d.type==='00'&&d.venue==='KRX';
export async function makeDrafts(view,format=claudeFormat){
  const {at,rows}=projectReview(view);
  const candidates=rows.filter(r=>r.phase==='candidate');
  const base={at,source:'claude-code',submission:false};
  if(!candidates.length)return {...base,status:'empty',drafts:[]};
  const data=await format(candidates.map(({side,shares},i)=>({i,side,shares})));
  check(fields(data,'drafts')&&Array.isArray(data.drafts)&&data.drafts.length===candidates.length);
  const drafts=data.drafts.map((d,i)=>{
    const r=candidates[i];
    check(fields(d,'i,shares,tr,type,venue')&&d.i===i&&match(d,r));
    return {id:r.id,tr:d.tr,shares:d.shares,type:d.type,venue:d.venue};
  });
  return {...base,status:'ready',drafts};
}
export function draftFor(record,row,at){
  check(record?.status==='ready'&&record.at===at&&record.source==='claude-code'&&record.submission===false&&
    row.phase==='candidate'&&Array.isArray(record.drafts));
  const drafts=record.drafts.filter(d=>d.id===row.id);
  check(drafts.length===1&&fields(drafts[0],'id,shares,tr,type,venue')&&match(drafts[0],row));
  return drafts[0];
}
