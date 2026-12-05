import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';
import {krxWindowsTaskXml} from '../lib/krx-windows-task.js';

try {
  const [userSid,...rest]=process.argv.slice(2);
  if(process.platform!=='win32'||!process.version.startsWith('v24.')||rest.length)throw Error('Use Windows and Node.js 24.');
  console.log(krxWindowsTaskXml({nodePath:process.execPath,
    workingDirectory:dirname(dirname(fileURLToPath(import.meta.url))),userSid}));
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
}
