import {runKrxPaperSyntheticFixture} from '../lib/krx-paper-synthetic-fixture.js';

const fail=message=>{console.error(message);process.exitCode=1;};
if(process.argv.length!==2){
  fail('사용법: node scripts/krx-paper-self-check.mjs (인수 없음)');
}else if(process.platform!=='win32'){
  fail('Windows 로컬 환경에서만 실행할 수 있습니다.');
}else{
  try{
    const syntheticSessions=await runKrxPaperSyntheticFixture();
    console.log(JSON.stringify({kind:'krx-paper-windows-self-check',state:'pass',sample:'synthetic',
      mode:'paper-only',syntheticSessions,schedulerChecked:false,noLiveOrders:true}));
  }catch(error){
    const messages={
      'non-local-path':'로컬 Windows 임시 폴더를 확인하지 못했습니다.',
      'fixture-timeout':'합성 모의 검증이 제한 시간 안에 끝나지 않았습니다.',
      'fixture-cleanup-failed':'방금 만든 합성 임시 파일을 정리하지 못했습니다.',
    };
    fail(Object.hasOwn(messages,error?.message)?messages[error.message]:'Windows 합성 모의 검증을 통과하지 못했습니다.');
  }
}
