import {TextDecoder} from 'node:util';

// The bundled office mesh is not an import of arbitrary records. Validate the
// one public asset before copying it and keep private project inputs out of it.
export const officeBlenderAssetName='office-blender-model.json';
export const officeBlenderAssetLimit=512*1024;
const decoder=new TextDecoder('utf-8',{fatal:true});
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,allowed)=>plain(x)&&Object.keys(x).every(k=>allowed.includes(k));
const int=Number.isSafeInteger;
const invalid=()=>{throw new Error('Invalid Blender office mesh.');};

export function inspectOfficeBlenderAsset(raw) {
  if(!(raw instanceof Uint8Array)||!raw.byteLength||raw.byteLength>officeBlenderAssetLimit)invalid();
  let mesh;
  try{mesh=JSON.parse(decoder.decode(raw));}catch{invalid();}
  if(!keys(mesh,['schema','kind','unitsPerMetre','palette','floors'])||mesh.schema!==1||
      mesh.kind!=='market-desk-blender-mesh'||mesh.unitsPerMetre!==1000||
      !Array.isArray(mesh.palette)||!mesh.palette.length||mesh.palette.length>128||
      mesh.palette.some(c=>typeof c!=='string'||!/^#[0-9a-f]{6}$/i.test(c))||
      !Array.isArray(mesh.floors)||mesh.floors.length!==3)invalid();
  const floors=mesh.floors.map((floor,i)=>{
    if(!keys(floor,['level','positions','triangles','interiorTriangleStart','exteriorTriangleEnd'])||floor.level!==i+1||
        !Array.isArray(floor.positions)||!Array.isArray(floor.triangles)||
        floor.positions.length<9||floor.positions.length%3||floor.positions.length>45000||
        floor.triangles.length<4||floor.triangles.length%4||floor.triangles.length>80000||
        floor.positions.some((v,j)=>!int(v)||Math.abs(v)>(j%3===1?8000:16000)))invalid();
    const vertexCount=floor.positions.length/3,triangleCount=floor.triangles.length/4;
    if(floor.interiorTriangleStart!==undefined&&(!int(floor.interiorTriangleStart)||floor.interiorTriangleStart<1||
        floor.interiorTriangleStart>triangleCount))invalid();
    const exterior=floor.exteriorTriangleEnd;
    if(exterior!==undefined&&(!int(exterior)||exterior<(floor.interiorTriangleStart??triangleCount)||exterior>triangleCount))invalid();
    for(let j=0;j<floor.triangles.length;j+=4){
      const [a,b,c,color]=floor.triangles.slice(j,j+4);
      if(![a,b,c].every(v=>int(v)&&v>=0&&v<vertexCount)||a===b||b===c||a===c||
          !int(color)||color<0||color>=mesh.palette.length)invalid();
    }
    return {level:floor.level,vertices:vertexCount,triangles:triangleCount};
  });
  return {bytes:raw.byteLength,palette:mesh.palette.length,floors};
}
