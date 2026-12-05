import {execFile} from 'node:child_process';
import {isAbsolute} from 'node:path';

// Deliberately keep keys, gateways, model overrides and project secrets out of the child.
const allowed = new Set(['PATH','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','PROGRAMDATA',
  'SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','LANG','LC_ALL','COMSPEC','PATHEXT','SYSTEMDRIVE']);
export const subscriptionEnv = env => Object.fromEntries(
  Object.entries(env).filter(([key])=>allowed.has(key.toUpperCase())));
const inputs = ['--safe-mode','--restricted','--setting-sources','','--strict-mcp-config','--tools','',
  '--disallowedTools','mcp__*','--no-chrome','--max-turns','1','--permission-mode','dontAsk','--no-session-persistence'];

export function cliPromptArgs(model) {
  if (!/^claude-[a-z0-9-]+$/.test(model)) throw Error('Claude 모델 ID 오류');
  return [...inputs,'--model',model,'--effort','low','--output-format','json','-p'];
}
export function assertSubscription(status) {
  if (status?.loggedIn!==true || status.authMethod!=='claude.ai'
    || (status.apiProvider && status.apiProvider!=='firstParty')) {
    throw Error('공식 Claude Code에 Claude 구독 계정으로 로그인하세요.');
  }
  if (status.loginExpiresAt && Date.parse(status.loginExpiresAt)<=Date.now()) {
    throw Error('Claude 구독 로그인이 만료되었습니다.');
  }
}
export function parseCliReply(stdout) {
  const value=JSON.parse(stdout);
  if (value?.type!=='result' || value.subtype!=='success' || value.is_error!==false
    || typeof value.result!=='string' || !value.result.trim()) throw Error('Claude 분석을 완료하지 못했습니다.');
  return JSON.parse(value.result.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,''));
}
// Only evidence from a local auth-status probe may authorize a deferred retry. Never use
// provider stderr or treat an error after sending a prompt as proof of non-dispatch.
const temporaryProbeErrors=new Set(['EAGAIN','EAI_AGAIN','ETIMEDOUT','ECONNRESET','ECONNREFUSED',
  'ENETUNREACH','EHOSTUNREACH','ENETDOWN']);
class RetryableSubscriptionProbeError extends Error {}
export const isRetryableSubscriptionProbe=error=>error instanceof RetryableSubscriptionProbeError;
export function subscriptionExecutionFailure(phase,error) {
  const text='Claude Code 실행 실패: 로그인·사용량·설치 상태를 확인하세요.';
  return phase==='auth-status'&&(temporaryProbeErrors.has(error?.code)||error?.killed===true&&error?.signal==='SIGTERM')
    ? new RetryableSubscriptionProbeError(text):new Error(text);
}

export function subscriptionClient({binary=process.env.MARKET_DESK_CLAUDE, cwd, env=process.env}={}) {
  if (!binary || !isAbsolute(binary) || (process.platform==='win32' && !/\.exe$/i.test(binary))) {
    throw Error('MARKET_DESK_CLAUDE에 공식 Claude 실행 파일의 전체 경로를 지정하세요.');
  }
  const run = (phase,args,input,timeout,onSpawn) => new Promise((resolve,reject)=>{
    const child=execFile(binary,args,{cwd,env:subscriptionEnv(env),windowsHide:true,timeout,
      maxBuffer:512*1024,encoding:'utf8'},(error,stdout)=>{
      // CLI error output can contain account details. Never publish or log it.
      if (error) reject(subscriptionExecutionFailure(phase,error));
      else resolve(stdout);
    });
    if(typeof onSpawn==='function')child.once?.('spawn',()=>{try{onSpawn();}catch{}});
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
  });
  return {
    async verify() {
      assertSubscription(JSON.parse(await run('auth-status',['--safe-mode','auth','status'],undefined,15000)));
    },
    async ask(model,prompt,onSpawn) {
      return parseCliReply(await run('dispatch',cliPromptArgs(model),JSON.stringify(prompt),90000,onSpawn));
    }
  };
}
