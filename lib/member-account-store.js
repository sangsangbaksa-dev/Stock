import {privateBlob} from './private-blob.js';

const name=file=>'market-desk/member-accounts-v1/'+file;
const limit=40000;
const blob=privateBlob();

export const memberAccountStore={
  async read(file){
    const found=await blob.read(name(file),{limit});
    return found&&{value:found.value,revision:found.etag};
  },
  async write(file,value,revision){
    // 시도 횟수 파일은 두 요청의 내용이 똑같을 수 있다. 계정 기록만 응답 유실을 저장 완료로 본다.
    const etag=await blob.write(name(file),value,revision,{limit,sameIsSaved:file.startsWith('members/')});
    return etag===null?null:{revision:etag};
  },
};
