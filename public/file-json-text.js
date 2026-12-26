// Use the same BOM-aware input decoding on every local JSON import path.
// Windows PowerShell redirection can produce UTF-16 instead of UTF-8.
export async function readJsonText(file,{fatal=false}={}){
  if(!file.arrayBuffer){if(fatal)throw Error('byte decoding unavailable');return file.text();}
  const b=new Uint8Array(await file.arrayBuffer());
  const encoding=b[0]===0xFF&&b[1]===0xFE?'utf-16le':b[0]===0xFE&&b[1]===0xFF?'utf-16be':'utf-8';
  return new TextDecoder(encoding,{fatal}).decode(b);
}
