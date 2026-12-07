import {TextDecoder} from 'node:util';
import {createOfficePeople} from '../public/office-makehuman.js';

export const officePeopleAsset='office-makehuman-people.json',officePeopleLimit=64*1024;
const sourcePin={
  tool:'MakeHuman 1.3.0 standalone core',
  base:'hm08',
  revision:'1f508f6083b2f823dab15de924b3bde72e08d77c',
  baseSha256:'8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c',
  sourceAssetLicense:'CC0-1.0',
  meshBake:'Blender 4.3.2',
};
const strictKeys=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));

export function inspectOfficePeopleAsset(raw){
  try{
    if(!(raw instanceof Uint8Array)||!raw.byteLength||raw.byteLength>officePeopleLimit)throw Error();
    const m=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
    const top=['format','units','front','up','source','slots','palettes','indices','materials','optionalRanges','arm','poses','head'];
    const poses=['stand','sit','walkA','walkB'];
    if(!strictKeys(m,top)||!strictKeys(m.source,Object.keys(sourcePin))||
        !Object.entries(sourcePin).every(([key,value])=>m.source[key]===value)||
        !strictKeys(m.poses,poses)||!strictKeys(m.head,poses)||!Array.isArray(m.slots)||
        !Array.isArray(m.palettes)||m.palettes.some(row=>!strictKeys(row,m.slots)))throw Error();
    createOfficePeople(m);
    return {bytes:raw.byteLength,poseCount:poses.length,colorVariants:m.palettes.length,triangles:m.indices.length/3};
  }catch{throw Error('Invalid MakeHuman office asset.');}
}
