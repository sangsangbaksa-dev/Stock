import {copyFile,lstat,readFile} from 'node:fs/promises';
import {inspectOfficeBlenderAsset,officeBlenderAssetName,officeBlenderAssetLimit} from './lib/office-blender-asset.js';

import {inspectOfficePeopleAsset,officePeopleAsset,officePeopleLimit} from './lib/office-makehuman-asset.js';

const model='public/'+officeBlenderAssetName;
const info=await lstat(model);
if(!info.isFile()||info.nlink!==1||info.size>officeBlenderAssetLimit)throw Error('Unexpected Blender office asset.');
inspectOfficeBlenderAsset(await readFile(model));
const people='public/'+officePeopleAsset;
const peopleInfo=await lstat(people);
if(!peopleInfo.isFile()||peopleInfo.nlink!==1||peopleInfo.size>officePeopleLimit)throw Error('Unexpected MakeHuman office asset.');
inspectOfficePeopleAsset(await readFile(people));
await Promise.all(['teams.js','competition.js'].map(file=>copyFile('lib/'+file,'public/'+file)));
