import {copyFile,lstat,readFile} from 'node:fs/promises';
import {inspectOfficeBlenderAsset,officeBlenderAssetName,officeBlenderAssetLimit} from './lib/office-blender-asset.js';

const model='public/'+officeBlenderAssetName;
const info=await lstat(model);
if(!info.isFile()||info.nlink!==1||info.size>officeBlenderAssetLimit)throw Error('Unexpected Blender office asset.');
inspectOfficeBlenderAsset(await readFile(model));
await Promise.all(['teams.js','competition.js'].map(file=>copyFile('lib/'+file,'public/'+file)));
