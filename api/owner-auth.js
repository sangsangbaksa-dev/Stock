import {githubOwnerConfig,legacyOwnerEnabled,ownerAuthHandler} from '../lib/owner-auth.js';

export default ownerAuthHandler({
  config:()=>githubOwnerConfig(),
  canUseLegacy:()=>legacyOwnerEnabled()&&[process.env.MARKET_DESK_OWNER_HASH,process.env.MARKET_DESK_READER_HASH]
    .every(hash=>/^[a-f0-9]{64}$/.test(hash??'')),
});
