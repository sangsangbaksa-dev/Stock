import {readFile,writeFile,mkdir,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {seoulDay} from './krx-universe.js';

const fileName='operator-command.json';
const modes=new Set(['normal','urgent-only','observe-only']);
const allowed=new Set(['version','mode','untilDate','note']);
const base={version:1,mode:'normal',untilDate:null,note:''};
const bad=()=>Error('운용 명령 형식을 확인하세요.');
const date=value=>typeof value==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

export function parseOperatorCommand(raw) {
  if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>8192) throw bad();
  let input;
  try{input=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{throw bad();}
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.has(key))||
    input.version!==1||!modes.has(input.mode)||!(input.untilDate===null||date(input.untilDate))||
    input.mode!=='normal'&&!input.untilDate||typeof input.note!=='string'||input.note.length>600||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(input.note)) throw bad();
  return {version:1,mode:input.mode,untilDate:input.untilDate,note:input.note.trim()};
}

export const isOperatorCommandExpired=(command,now)=>!!command?.untilDate&&command.untilDate<seoulDay(now);

export async function getOperatorCommand(folder,now) {
  try {
    const command=parseOperatorCommand(await readFile(join(folder,fileName),'utf8'));
    if(isOperatorCommandExpired(command,now??new Date())) return {...base,active:false,untilDate:command.untilDate,reason:'저장된 운용 명령 기간이 끝났습니다.'};
    return {...command,active:true,
      reason:command.mode==='observe-only'?'운용 명령: 규칙 관찰만':command.mode==='urgent-only'?'운용 명령: 확인된 긴급 신호만':null};
  } catch(error) {
    if(error.code==='ENOENT') return {...base,active:false,reason:null};
    return {...base,mode:'observe-only',active:false,reason:'운용 명령 파일을 읽을 수 없어 Claude를 중지했습니다.'};
  }
}

export function commandAllows(command,role) {
  return command.mode==='normal'||command.mode==='urgent-only'&&role==='urgent';
}

export function publicCommand(command) {
  return {active:command.active,mode:command.mode,untilDate:command.untilDate,hasNote:!!command.note,reason:command.reason};
}

export async function installOperatorCommand(folder,raw) {
  const command=parseOperatorCommand(raw);
  await mkdir(folder,{recursive:true,mode:0o700});
  const target=join(folder,fileName), temp=target+'.'+randomUUID()+'.tmp';
  try{
    await writeFile(temp,JSON.stringify(command,null,2)+'\n',{mode:0o600,flag:'wx'});
    await rename(temp,target);
  }finally{await rm(temp,{force:true});}
  return command;
}
