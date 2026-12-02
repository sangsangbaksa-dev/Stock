import {copyFile} from 'node:fs/promises';
await Promise.all(['teams.js','competition.js'].map(file=>copyFile('lib/'+file,'public/'+file)));
