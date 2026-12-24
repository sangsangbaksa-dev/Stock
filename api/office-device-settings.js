import {officeDeviceHandler} from '../lib/office-device-settings.js';
import {getPasskeySecret} from '../lib/owner-passkey-session.js';
import {privateBlob} from '../lib/private-blob.js';

const path='market-desk/office-device-settings-v1.json';
const saving={limit:1024,sameIsSaved:true};
const blob=privateBlob();
const store={
  read:()=>blob.read(path,saving),
  write:(value,etag)=>blob.write(path,value,etag,saving),
};
export default officeDeviceHandler({store,config:()=>process.env.BLOB_READ_WRITE_TOKEN?getPasskeySecret():null});
