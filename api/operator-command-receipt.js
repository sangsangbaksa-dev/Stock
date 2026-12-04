import {commandApplyHandler} from '../lib/command-apply-receipt.js';
import {getPasskeySecret} from '../lib/owner-passkey-session.js';
import {ownerPasskeyStore} from '../lib/owner-passkey-store.js';
import {ownerCommandStore,ownerCommandReceiptStore} from '../lib/owner-command-store.js';

export default commandApplyHandler({commandStore:ownerCommandStore,receiptStore:ownerCommandReceiptStore,
  legacyOwnerActive:async()=>!!(await ownerPasskeyStore.read())?.activatedAt,config:()=>({
    owner:process.env.MARKET_DESK_OWNER_HASH,reader:process.env.MARKET_DESK_READER_HASH,
    storage:!!process.env.BLOB_READ_WRITE_TOKEN,passkeySecret:getPasskeySecret(),
  })});
