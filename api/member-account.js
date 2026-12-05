import {getPasskeySecret} from '../lib/owner-passkey-session.js';
import {memberAccountHandler} from '../lib/member-account.js';
import {memberAccountStore} from '../lib/member-account-store.js';

export default memberAccountHandler({
  config:()=>process.env.BLOB_READ_WRITE_TOKEN?getPasskeySecret():null,
  store:memberAccountStore,
});
