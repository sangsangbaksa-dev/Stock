import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';

// 메모장이나 PowerShell로 저장한 파일의 BOM은 허용한다. 내용은 고쳐 읽지 않는다.
export function parseKrxJson(raw,file) {
  try { return JSON.parse(raw.replace(/^\uFEFF/,'')); }
  catch { throw Error('JSON 형식이 아니에요: '+basename(file)+'. 따옴표·쉼표·괄호를 확인하세요.'); }
}
export const readKrxJson=async file=>parseKrxJson(await readFile(file,'utf8'),file);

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
