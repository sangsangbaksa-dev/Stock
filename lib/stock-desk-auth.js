import * as webauthn from '@simplewebauthn/server';
import {randomBytes,createHash} from 'node:crypto';
import {requireDesk as check} from './stock-live-desk.js';

export const origin='http://localhost:31847';
export function approvals(adapter=webauthn,clock=Date.now){
  let pending,grant;
  const common={expectedOrigin:origin,expectedRPID:'localhost',requireUserVerification:true};
  return {
    revoke(){pending=grant=null;},
    async options(key,id,binding){
      pending=grant=null;
      const challenge=createHash('sha256').update(randomBytes(32)).update(JSON.stringify({id,binding})).digest();
      const options=key?await adapter.generateAuthenticationOptions({rpID:'localhost',challenge,
        allowCredentials:[{id:key.id}],userVerification:'required',timeout:60000}):
        await adapter.generateRegistrationOptions({rpID:'localhost',rpName:'Stock KIS 실전',userName:'Stock Owner',
          challenge,timeout:60000,attestationType:'none',authenticatorSelection:{userVerification:'required'}});
      pending={challenge:options.challenge,id,binding,expires:clock()+60000};
      return options;
    },
    async verify(key,id,binding,response){
      const tx=pending;
      pending=null;
      check(tx&&tx.id===id&&tx.binding===binding&&tx.expires>clock());
      const args={...common,response,expectedChallenge:tx.challenge};
      if(!key){
        check(id==='enroll');
        const result=await adapter.verifyRegistrationResponse(args);
        check(result.verified);
        const c=result.registrationInfo.credential;
        return {id:c.id,publicKey:Buffer.from(c.publicKey).toString('base64url'),counter:c.counter};
      }
      check(id!=='enroll'&&response.id===key.id);
      const result=await adapter.verifyAuthenticationResponse({...args,credential:{...key,publicKey:Buffer.from(key.publicKey,'base64url')}});
      check(result.verified);
      grant={id,binding,expires:clock()+30000};
      return {...key,counter:result.authenticationInfo.newCounter};
    },
    consume(id,binding){
      const g=grant;
      grant=null;
      check(g&&id===g.id&&binding===g.binding&&clock()<g.expires);
      return g.expires;
    }
  };
}
