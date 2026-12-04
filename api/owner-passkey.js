import {legacyCommandOwner} from '../lib/command-sync.js';
import {getPasskeySecret} from '../lib/owner-passkey-session.js';
import {ownerPasskeyHandler} from '../lib/owner-passkey.js';
import {ownerPasskeyStore} from '../lib/owner-passkey-store.js';

export default ownerPasskeyHandler({
  config:()=>process.env.BLOB_READ_WRITE_TOKEN?getPasskeySecret():null,
  store:ownerPasskeyStore,
  legacyOwner:(cookie,now)=>legacyCommandOwner(cookie,{
    owner:process.env.MARKET_DESK_OWNER_HASH,reader:process.env.MARKET_DESK_READER_HASH,
  },now),
});
