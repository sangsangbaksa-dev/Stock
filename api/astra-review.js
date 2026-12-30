import {reviewHandler} from '../lib/astra-review-handler.js';
import {getPasskeyOwner,getPasskeySecret,passkeyOrigin} from '../lib/owner-passkey-session.js';
import {ownerPasskeyStore} from '../lib/owner-passkey-store.js';
import {privateBlob} from '../lib/private-blob.js';
export default reviewHandler({
  origin:passkeyOrigin,blob:privateBlob(),
  owner:async cookie=>!!getPasskeyOwner(cookie,getPasskeySecret())&&!!(await ownerPasskeyStore.read())?.activatedAt
});
