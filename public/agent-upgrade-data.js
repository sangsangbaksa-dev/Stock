// 사용자가 공유한 X 글 두 개의 리포 목록과, Market Desk가 각각을 어떻게 받아들였는지.
// 정적 자료다. 이 모듈을 열어도 GitHub나 다른 주소에 요청하지 않는다.
// starsPosted는 글에 적힌 숫자이고 우리가 다시 센 값이 아니다. 리포 존재·라이선스는 2026-12-09에 확인했다.

export const AGENT_UPGRADE_SOURCE=Object.freeze({
  post:'X 글 "Claude Code stock → upgraded" (리포 12개, 2M+ stars)',
  note:'제목의 stock은 주식이 아니라 "아무것도 안 깐 기본 Claude Code"라는 뜻입니다. 코딩 도구 목록이라 그대로 설치하지 않고, 각 리포의 작업 습관만 모의 운용 에이전트에 옮겼습니다.',
  checkedAt:'2026-12-09',
});

export const AGENT_UPGRADE_TABS=Object.freeze([
  Object.freeze({id:'WORKFLOW',label:'작업 순서'}),
  Object.freeze({id:'SKILLS',label:'역할·스킬'}),
  Object.freeze({id:'WEB',label:'웹·자료'}),
  Object.freeze({id:'AUTOMATE',label:'자동화'}),
  Object.freeze({id:'CONTEXT',label:'맥락'}),
  Object.freeze({id:'MEMORY',label:'기억'}),
]);

// status: '이번 추가' = 이번 PR에서 실제 화면·코드로 붙임, '기존 적용' = 데스크에 이미 같은 장치가 있음,
// '원리만' = 생각만 가져오고 도구는 안 붙임, '안 씀' = 운용 원칙과 맞지 않아 제외.
const repos=[
  ['obra/superpowers',334400,'WORKFLOW','MIT',
    '끝났다고 말하기 전에 계획·테스트·검토를 스스로 거치게 하는 스킬 묶음.',
    '결과 파일을 열기 전에 운용 규칙과 같은 검산을 브라우저에서 먼저 돌립니다. 비중 한도, 비용 문턱, 시세 30분 기준을 하나라도 못 넘으면 "완료" 표시를 하지 않습니다.',
    '이번 추가','검증 없는 "완료"가 가장 비싼 실수라서.','/agent-workbench.html#preflight'],
  ['affaan-m/ECC',317800,'SKILLS','MIT',
    '에이전트·스킬·훅·기억 규칙을 크게 모아 둔 팩. 필요한 것만 골라 쓰라고 권함.',
    '데스크는 이미 총괄·선별·찬반·배심·긴급 위험 등 역할 파일을 따로 두고 있습니다. 팩 전체를 깔지 않고, "필요한 것만"이라는 원칙만 따릅니다.',
    '원리만','역할이 늘수록 사용량 4.5% 보호에 부담이라서.',null],
  ['firecrawl/firecrawl',218300,'WEB','AGPL-3.0',
    '웹사이트를 에이전트가 읽기 좋은 깨끗한 자료로 바꿈.',
    '기사 제목은 외부 자료로만 다루고, 공시는 OpenDART의 구조화 자료를 씁니다. 원격 수집 서비스는 붙이지 않습니다.',
    '안 씀','긁어 온 웹 글은 지시문이 섞일 수 있고, 공식 공시가 더 정확해서.',null],
  ['n8n-io/n8n',213500,'AUTOMATE','Sustainable Use',
    '메일·시트·채팅 자동화를 노코드로 잇는 도구.',
    '30분 슬롯 예약 관찰(kr:schedule)과 Windows 작업 스케줄러가 같은 일을 합니다. 별도 자동화 서버는 두지 않습니다.',
    '기존 적용','외부 자동화가 늘면 호출 여부가 불확실한 재발송 위험이 커져서.',null],
  ['anthropics/skills',205500,'SKILLS','Apache-2.0 (스킬별)',
    '한 번 가르친 일을 매번 같게 하도록 SKILL.md로 묶는 공식 예시.',
    '데스크 역할은 .claude/agents 아래 파일마다 모델·입력·금지 사항을 고정해 둡니다. 같은 형식입니다.',
    '기존 적용','역할마다 할 수 있는 일을 문서로 못 박아야 판단이 흔들리지 않아서.','/agents.html'],
  ['Graphify-Labs/graphify',158600,'CONTEXT','Apache-2.0 / MIT',
    '코드와 문서를 그래프로 엮어 Claude가 헤매지 않게 함.',
    '에이전트 관제 화면이 한 회차 검토가 어느 역할에서 어디로 흐르는지 그립니다. 코드 그래프 도구는 붙이지 않습니다.',
    '원리만','운용 판단에는 코드 지도보다 근거 흐름 지도가 필요해서.','/agents.html'],
  ['github/spec-kit',154500,'WORKFLOW','MIT',
    '명세를 먼저 쓰고 그 명세대로 에이전트가 만들게 하는 GitHub 방식.',
    '전략을 돌리기 전에 가설·대상·평가 기간·비용·폐기 조건을 먼저 적는 전략 명세서를 붙였습니다. 예상 이점이 비용 문턱을 못 넘으면 그 자리에서 탈락시킵니다.',
    '이번 추가','결과를 보고 기준을 바꾸는 과최적을 막는 가장 싼 방법이라서.','/agent-workbench.html#spec'],
  ['garrytan/gstack',142800,'WORKFLOW','MIT',
    '코드 리뷰·QA와 함께 위험한 명령을 막는 Garry Tan의 설정.',
    '실주문은 처음부터 없고, 출고 전 점검이 결과 파일에서 주문·계좌·키 같은 필드를 발견하면 바로 막습니다.',
    '이번 추가','모의 결과가 실주문처럼 흘러가는 사고를 원천 차단하려고.','/agent-workbench.html#preflight'],
  ['thedotmack/claude-mem',122100,'MEMORY','Apache-2.0',
    'Claude가 한 일을 압축해 다음 세션에 다시 먹여 줘서 잊지 않게 함.',
    'kr:audit 결과를 넣으면 종목별 지난 판단과 비용 차감 후 성적, 연속 손실 여부를 짧게 요약합니다. 다음 검토 전에 이 요약부터 봅니다.',
    '이번 추가','같은 종목에서 같은 실수를 반복하는 게 수익을 가장 많이 깎아서.','/agent-workbench.html#memory'],
  ['headroomlabs-ai/headroom',81700,'CONTEXT','Apache-2.0',
    '로그와 도구 출력을 모델에 넣기 전에 줄여 비용과 여유를 아낌.',
    '전 종목 파일을 모델에 통째로 넣지 않고 점검 파일과 screening 요약만 넘깁니다. 사용량 4.5% 보호와 같은 목적입니다.',
    '기존 적용','구독 사용량이 곧 검토 횟수라서.',null],
  ['upstash/context7',66100,'CONTEXT','MIT',
    '최신 문서를 먹여 없어진 API로 코드를 쓰지 않게 함.',
    '30분 지난 시세, 당일 분류 근거가 없는 구버전 점검은 모델에 보내지 않습니다. 같은 "최신 자료만" 원칙입니다.',
    '기존 적용','오래된 시세로 내린 판단은 비용만 남겨서.',null],
  ['browser-use/browser-harness',19400,'WEB','MIT',
    '로그인된 실제 Chrome을 Claude Code에 넘김.',
    '증권사 계좌·키·토큰과 잔고 원문은 모델·웹으로 보내지 않습니다. 실주문이 필요하면 소유자가 증권사에서 직접 냅니다.',
    '안 씀','로그인된 브라우저를 넘기면 계좌가 모델 손에 닿아서.',null],
];

export const AGENT_UPGRADE_REPOS=Object.freeze(repos.map(([slug,starsPosted,tab,license,what,desk,status,why,tool],i)=>Object.freeze({
  id:i+1,slug,name:slug.split('/')[1],url:'https://github.com/'+slug,starsPosted,tab,license,what,desk,status,why,tool,
})));

// 참고 화면의 "stock vs upgraded" 막대. 퍼센트를 지어내지 않고, 데스크가 실제로 하는지와 근거 위치만 적는다.
// state: 'on' = 지금 동작, 'partial' = 일부만(이유를 note에), 'off' = 안 함.
export const AGENT_UPGRADE_TRAITS=Object.freeze([
  ['plans','계획 먼저','on','검토권(kr:claim-fable)을 먼저 받고, 전략은 명세서부터 씁니다.','scripts/desktop-check.mjs, /agent-workbench.html#spec'],
  ['tests','스스로 검산','on','kr:validate가 비중 한도·비용 문턱·시세 시각을 통과한 결과만 엽니다.','public/krx-result.js, public/trade-case.js'],
  ['reviews','자기 검토','on','찬반 토론과 증거·위험·반론 배심을 별도 세션으로 돌립니다.','.claude/agents/'],
  ['remembers','기억','partial','판단 원장과 사후 채점은 있지만, 다음 검토에 요약을 자동으로 넣지는 않습니다. 사람이 판단 기억 화면을 보고 넘깁니다.','/agent-workbench.html#memory'],
  ['current','최신 자료','on','시세 30분, 일봉은 마지막 거래일까지 확인하고 아니면 보류합니다.','CLAUDE.md'],
  ['blocks','위험 차단','on','실주문 없음, 비중 한도, 연속 손실 3건이면 변경 대신 유지를 권하는 안전 모드.','/agent-workbench.html#memory'],
].map(([id,label,state,note,evidence])=>Object.freeze({id,label,state,note,evidence})));

// 두 번째 X 글(트레이딩 리포 10개). 상당수는 이미 리서치 스택에서 고정 리비전으로 검토했다.
const trading=[
  ['TauricResearch/TradingAgents',124000,'Apache-2.0','기존 적용','분석가·찬반 토론·위험팀·트레이더 구조. 데스크의 찬반 토론과 독립 배심이 같은 뼈대입니다.'],
  ['virattt/ai-hedge-fund',58000,'MIT','기존 적용','투자 철학이 다른 에이전트들의 토론. 원장 복원 방식까지 리서치 스택에 반영돼 있습니다.'],
  ['freqtrade/freqtrade',50000,'GPL-3.0','원리만','드라이런은 모의 원장과 같은 생각입니다. 밤새 돌리는 하이퍼옵트는 과최적이 커서 쓰지 않고, 대신 엣지 랩이 미리 정한 변형만 다중검정 문턱으로 거릅니다.'],
  ['nautechsystems/nautilus_trader',31000,'LGPL-3.0','기존 적용','백테스트와 실전에 같은 코드를 쓰는 원칙. 대시보드와 로컬 원장이 같은 비중 검산 함수를 씁니다.'],
  ['HKUDS/Vibe-Trading',12000,'MIT','기존 적용','다중 에이전트 연구와 백테스트 분리. 리서치 스택에 이미 반영돼 있습니다.'],
  ['NoFxAiOS/nofx',11000,'AGPL-3.0','이번 추가','글이 말한 "연속 3번 틀리면 안전 모드"를 비용 차감 후 판단 성적에 옮겼습니다. README상 원래 장치는 모델 실패가 반복되면 신규 진입을 막는 것이고, 모델 오류 때 그날 자동 호출을 멈추는 규칙은 데스크에 이미 있습니다.'],
  ['galleonlabs/hypergrok-trading-desk',300,'MIT','원리만','주문 티켓을 사람이 승인해야 실행되는 구조. 데스크는 실주문이 아예 없고, 모의 확대도 kr:approve-scale 운영자 확인이 있어야 합니다. Hyperliquid는 범위 밖.'],
  ['hummingbot/mcp',null,'Apache-2.0','안 씀','코인 거래소 주문용 MCP. 한국 현물 모의 운용 범위 밖이고 주문 도구는 붙이지 않습니다.'],
  ['Polymarket/agents',3800,'MIT','안 씀','예측시장 거래 프레임워크. 운용 범위 밖입니다.'],
  ['shiyu-coder/Kronos',null,'MIT (코드)','원리만','캔들 예측 모델. README도 비용·슬리피지를 뺀 데모라고 밝힙니다. 가중치를 내려받지 않고, 쓰려면 엣지 랩 관문부터 통과해야 합니다.'],
];
export const AGENT_TRADING_REPOS=Object.freeze(trading.map(([slug,starsPosted,license,status,desk],i)=>Object.freeze({
  id:i+1,slug,name:slug.split('/')[1],url:'https://github.com/'+slug,starsPosted,license,status,desk,
})));
