import {commandSyncHandler} from '../lib/command-sync.js';
import {getPasskeySecret} from '../lib/owner-passkey-session.js';
import {ownerPasskeyStore} from '../lib/owner-passkey-store.js';
import {ownerCommandStore} from '../lib/owner-command-store.js';

export default commandSyncHandler({store:ownerCommandStore,legacyOwnerActive:async()=>!!(await ownerPasskeyStore.read())?.activatedAt,config:()=>({
  owner:process.env.MARKET_DESK_OWNER_HASH,reader:process.env.MARKET_DESK_READER_HASH,
  storage:!!process.env.BLOB_READ_WRITE_TOKEN,passkeySecret:getPasskeySecret(),
})});
