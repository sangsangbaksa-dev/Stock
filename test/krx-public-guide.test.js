import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderGuide} from '../public/guide.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const guide=read('public/market-desk-guide.md');
const scripts=JSON.parse(read('package.json')).scripts;

function element(tag,value=''){
  return {tag,value,childNodes:[],attributes:{},
    append(...nodes){this.childNodes.push(...nodes);},
    set textContent(text){this.value=text;this.childNodes=[];},
    get textContent(){return this.value+this.childNodes.map(node=>node.textContent).join('');},
    setAttribute(name,value){this.attributes[name]=value;},
  };
}
const doc={createDocumentFragment:()=>element('#fragment'),createElement:element,
  createTextNode:value=>element('#text',value)};
const all=node=>[node,...node.childNodes.flatMap(all)];
const rendered=renderGuide(doc,guide);
const sections=rendered.childNodes;
function section(title) {
  const index=sections.findIndex(el=>el.tag==='h3'&&el.textContent.startsWith(title));
  assert.ok(index>=0,'missing section: '+title);
  const end=sections.findIndex((el,i)=>i>index&&['h2','h3'].includes(el.tag));
  return sections.slice(index,end<0?undefined:end);
}
function textFor(items){return items.map(el=>el.textContent).join('\n');}

test('the site guide starts with the synthetic paper path and keeps install out of pasted diagnostics',()=>{
  const startup=section('시작');
  const onboarding=startup.find(el=>el.tag==='pre');
  assert.ok(onboarding);
  assert.match(onboarding.textContent,/^npm run kr:paper-week-demo$/m);
  assert.doesNotMatch(onboarding.textContent,/kr:universe|kr:check|kr:auto|\bclaude\b|Install/);
  assert.ok(scripts['kr:paper-week-demo']);
  assert.ok(scripts['kr:paper-week']);

  const paper=section('5거래일 모의 검증');
  const plan=paper.find(el=>el.tag==='pre');
  assert.ok(plan);
  assert.match(plan.textContent,/krx-paper-week-windows-plan\.ps1 -Mode Plan -Manifest /);
  assert.match(plan.textContent,/krx-paper-week-windows-plan\.ps1 -Mode Status$/m);
  assert.doesNotMatch(plan.textContent,/-Mode Install|krx-schedule\.ps1/);
  assert.match(textFor(paper),/비활성화 상태/);
  assert.match(textFor(paper),/PaperEvaluationProven=false/);
  assert.match(textFor(paper),/만료 뒤에는 새 파일을 읽어 누락을 성공으로 바꾸지 않는다/);
  assert.match(textFor(paper),/paper-week-status\.json/);
  assert.match(textFor(paper),/paper-week-metrics\.json.*이 화면에 올리지 않는다/);
});

test('local health, license, and selected graph evidence are documented as separate claims',()=>{
  const automatic=section('30분 자동 관찰');
  const copy=textFor(automatic);
  assert.match(copy,/feed-access\.json/);
  assert.match(copy,/claudeUseApproved/);
  assert.match(copy,/feed-blocked/);
  assert.match(copy,/krx-schedule\.ps1 -Mode Status/);
  assert.match(copy,/예정 회차나 성공한 실행기 종료만으로 시세·모델·모의 검증을 확인했다고 보지 않는다/);
  assert.match(copy,/scheduler-status\.json/);
  assert.match(copy,/브라우저는 Windows PC를 실시간 확인하지 않는다/);
  const recorded=textFor(section('대시보드에 표시할 판단 기록'));
  assert.match(recorded,/불러온 실행 기록.*회차.*종목/);
  assert.match(recorded,/배정만으로 실제 실행을 증명하지 않는다/);
  assert.match(recorded,/실제 제공 모델.*실시간 PC 상태를 증명하지 않는다/);
  const market=textFor(section('증권사 연결 범위'));
  assert.match(market,/실주문·정정·취소 기능이 없/);
  assert.doesNotMatch(guide,/국내 증권사 주문 연동|모의 계좌에서 주문·정정·취소와 체결 조회/);

  const links=all(rendered).filter(el=>el.tag==='a').map(el=>el.attributes.href);
  assert.ok(links.includes('/?view=ops'));
  assert.ok(links.includes('/?view=flow'));
  assert.ok(links.includes('/?view=latest-decision'));
});

test('guide headings have deterministic Korean fragments without duplicate IDs',()=>{
  const body=renderGuide(doc,'# Document\n## 일반 *토론*\n## 일반 토론 2\n### 일반 토론\n#### 안 내!\n## 안 내');
  assert.deepEqual(body.childNodes.map(el=>el.id),[
    'guide-section-일반-토론','guide-section-일반-토론-2','guide-section-일반-토론-3',
    'guide-section-안-내','guide-section-안-내-2',
  ]);
  assert.ok(body.childNodes.every(el=>el.tabIndex===-1));
  assert.equal(new Set(sections.filter(el=>el.id).map(el=>el.id)).size,sections.filter(el=>el.id).length);
});


test('public guide puts scoped Discord pairing in the first prompt and keeps the command wall read-only',()=>{
  const first=textFor(section('첫 실행'));
  assert.match(first,/discord@claude-plugins-official/);
  assert.match(first,/비공개 DM.*discord:access policy allowlist/);
  assert.match(first,/봇 토큰과 페어링 코드는 내가 로컬에서 입력/);
  assert.match(first,/자동 게시하지 마/);
  const wall=guide.split('## 사장실 관제와 Claude Code 연결')[1]?.split('## 전략 실험실')[0]??'';
  assert.match(wall,/예시 로그와 프롬프트 입력·전송 기능은 없습니다/);
  assert.match(wall,/확인된 작업 신호를 갱신/);
  assert.match(wall,/프롬프트, 답변, 계좌 자료는 전송되지 않습니다/);
  const normal=textFor(section('일반 심층 검토의 단계별 종료 조건'));
  assert.match(normal,/공식 공시를 함께 확인한 후보가 없으면.*검토권도 예약하지 않는다/);
});
