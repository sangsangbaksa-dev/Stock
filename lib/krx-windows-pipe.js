const maximum=16384;
const maxFrame=4*Math.ceil(maximum/3)+16;
const failure=stage=>Object.assign(new Error('Invalid Windows preflight snapshot.'),{stage:'snapshot-'+stage});

export async function readKrxWindowsSnapshot(stream){
  let count=0;
  const chunks=[];
  for await(const chunk of stream){
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    count+=bytes.length;
    if(count>maxFrame)throw failure('oversize');
    chunks.push(bytes);
  }
  // The outer text is ASCII but some Windows stream encodings emit a BOM.
  const envelope=Buffer.concat(chunks,count).toString('utf8').trim();
  if(!envelope)throw failure('empty');
  const match=/^KRX1:([A-Za-z0-9+/]+={0,2})$/.exec(envelope);
  if(!match)throw failure('frame');
  const bytes=Buffer.from(match[1],'base64');
  if(bytes.length>maximum)throw failure('oversize');
  if(bytes.length===0||bytes.toString('base64')!==match[1])throw failure('frame');
  try{
    const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if(!value||typeof value!=='object'||Array.isArray(value))throw failure('json');
    return value;
  }catch{throw failure('json');}
}
