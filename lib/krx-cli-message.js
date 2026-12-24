import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {krxSymbol} from '../public/krx-result.js';
import {validKrxCost} from '../public/trade-case.js';

// 메모장이나 PowerShell로 저장한 파일의 BOM은 허용한다. 내용은 고쳐 읽지 않는다.
export function parseKrxJson(raw,file) {
  try { return JSON.parse(raw.replace(/^\uFEFF/,'')); }
  catch { throw Error('JSON 형식이 아니에요: '+basename(file)+'. 따옴표·쉼표·괄호를 확인하세요.'); }
}
export const readKrxJson=async file=>parseKrxJson(await readFile(file,'utf8'),file);
// "npm run ... > 결과.json"으로 저장한 출력. npm의 실행 표시 줄과 Windows PowerShell의 UTF-16 저장을 받아 준다.
export async function readKrxSavedOutput(file) {
  const bytes=await readFile(file);
  const raw=new TextDecoder(bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':'utf-8').decode(bytes);
  return parseKrxJson(raw.replace(/^(?:\s*\n|>[^\n]*\n)+/,''),file);
}

// 터미널에 그대로 보여 줄 한 줄. 파일 이름까지만 쓰고 전체 경로는 남기지 않는다.
export function krxCliMessage(error) {
  const name=typeof error?.path==='string'?': '+basename(error.path):'';
  if(error?.code==='ENOENT')return '파일을 찾지 못했어요'+name+'. 경로와 파일 이름을 확인하세요.';
  if(error?.code==='EISDIR')return '폴더가 아니라 파일을 지정하세요.';
  if(error?.code==='EACCES'||error?.code==='EPERM')return '파일을 열 권한이 없어요'+name+'.';
  if(error?.code==='ERR_ENCODING_INVALID_ENCODED_DATA')return 'UTF-8로 저장한 JSON 파일이 필요해요.';
  if(error instanceof SyntaxError)return 'JSON 형식이 아니에요. 따옴표·쉼표·괄호를 확인하세요.';
  return error.message;
}

const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const codeHelp=key=>'"'+key+'"은 종목코드가 아니에요. 005930처럼 앞의 0까지 6자리로 적으세요.';
// 검증에 떨어진 로컬 파일에서 어디를 고칠지 짚어 준다. 허용 기준은 바꾸지 않는다.
export function krxPositionsHelp(positions) {
  const head='positions.json 보유 비중 오류. ',entries=object(positions)?Object.entries(positions):[];
  const code=entries.find(([symbol])=>!krxSymbol(symbol));
  if(code)return head+codeHelp(code[0]);
  const value=entries.find(([,bps])=>!Number.isInteger(bps)||bps<0||bps>10000);
  if(value)return head+'"'+value[0]+'"의 비중은 % 없이 bp 정수로 적으세요. 8%는 800이에요.';
  return head+'{"005930":800}처럼 적고, 합계는 10000 이하, 보유는 10종목 이하로 맞추세요.';
}
export function krxCostsHelp(costs) {
  const head='costs.json 왕복 비용 오류. ';
  if(!object(costs))return head+'{"default":35,"005930":40}처럼 종목별 bp를 적으세요. 숫자는 계좌에서 확인한 값이어야 해요.';
  const code=Object.keys(costs).find(key=>key!=='default'&&!krxSymbol(key));
  if(code!==undefined)return head+codeHelp(code);
  const value=Object.entries(costs).find(([,bps])=>!validKrxCost(bps));
  return value?head+'"'+value[0]+'"의 비용은 % 없이 정수 1~1000bp로 적으세요. 0.35%는 35예요.':null;
}
