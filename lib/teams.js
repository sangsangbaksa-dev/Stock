const models = {
  Sonnet:{model:'claude-sonnet-5-5',color:'#87d4ff',input:2,output:10,tokens:600},
  Opus:{model:'claude-opus-5-5',color:'#e8aa7b',input:4,output:20,tokens:950},
  Fable:{model:'claude-fable-5-2',color:'#c3afff',input:8,output:40,tokens:1250}
};

const stage = (id,name,label,dependencies,roles)=>({id,name,label,dependencies,roles,...models[name]});

export const stages = [
  stage('quality','Sonnet','시세 점검',[],[
    ['시세 무결성','봉의 누락·신선도·OHLCV 이상 여부만 확인하고 자료가 충분하면 watch로 표시'],
    ['가격 요약','제공된 시가·종가와 최근 가격 범위를 사실 위주로 요약'],
    ['거래량 요약','같은 시간대의 과거 거래량 중앙값과 비교해 요약'],
    ['입력 범위 확인','포함 종목과 봉 수를 정리하고 해당 시장의 기준 지수 자료가 없으면 명시']]),
  stage('research','Fable','시장 가설 분석',[],[
    ['시장 가설 분석','추세와 거래량, 상대 강도 및 시장 국면을 종합해 관찰 가설과 무효화 조건 제시']]),
  stage('audit','Opus','독립 증거 감사',[],[
    ['독립 증거 감사','다른 모델 결론을 받지 않고 데이터와 가설의 오류, 대안 설명을 독립 검토']]),
  stage('news','Fable','뉴스 분석',[],[
    ['뉴스 분석','제공된 기사 제목과 출처에 근거해 관심 종목에 영향을 줄 실적·공시·규제 등 사건과 불확실성을 요약. 출처를 명시하고 제목을 그대로 인용하지 말 것. 기사가 없으면 확인 불가로 표시']]),
  stage('triage','Fable','토론 선별',['quality','news'],[
    ['토론 선별','시세와 뉴스로 집중 검토 종목을 토론·긴급 직행·유지로 분류. 근거가 뚜렷하거나 의견 충돌이 중요한 종목만 토론에 배정. 일반 토론은 우선순위 기준 최대 5종목']]),
  stage('debate','Opus','구조화 토론',['quality','research','audit','news','triage'],[
    ['찬성 토론','각 종목에서 매수·매도 조정을 지지하는 근거와 무효화 조건 제시'],
    ['반대 토론','각 종목에서 반대 방향 또는 기존 비중 유지를 지지하는 가장 강한 근거 제시'],
    ['대안 시나리오','양측이 놓친 경쟁 가설을 제시하고 원자료로 비교'],
    ['토론 진행','양측 주장과 남아 있는 불일치를 정리하고 결론은 배심과 판단에 위임']]),
  stage('jury','Opus','독립 배심',['quality','research','audit','debate'],[
    ['증거 배심원','토론 주장의 출처와 재현 가능성을 기준으로 독립 투표'],
    ['위험 배심원','하방 위험과 무효화 조건의 명확성을 기준으로 독립 투표'],
    ['반론 배심원','반론에 충분히 답했는지를 기준으로 독립 투표']]),
  stage('risk','Fable','위험 재검토',['audit','news','triage'],[
    ['위험 재검토','선별 종목과 긴급 직행 종목의 반례 및 위험을 독립적으로 점검하고 종목별 매수·매도·유지 의견 제시']]),
  stage('strategy','Fable','전략 분석·복기',['quality','research','news','triage'],[
    ['전략 분석·복기','우리 모의 체결의 당시 판단 근거와 후속 시세를 비교해 성공·실패 요인을 복기하고 다음 판단에 반영한다. 대회 전략, 학술 연구, 공개 실전 전략 중 현재 자료에 맞는 방법을 검토한다. 관측 결과와 원인 가설을 구분한다.']]),
  stage('sentiment','Fable','시장 심리 분석',['quality','news','triage'],[
    ['시장 심리 분석','가격 반응·거래량·뉴스의 일치와 괴리로 집단적 추격 매수, 투매, 관망 가설을 검토한다. 관측 근거와 반례를 쓰고 데이터 부족 시 보류한다. 개인의 감정이나 의도를 단정하지 않는다.']]),
  stage('judge','Fable','최종 판단',['quality','research','audit','news','triage','debate','jury','risk','strategy','sentiment'],[
    ['판단 전용','종목별 표결 또는 긴급 위험 의견을 근거로 모의 매수·매도·유지 최종 판정. 유지 종목의 비중은 조정하지 않음']]),
  stage('report','Opus','최종 보고',['debate','jury','risk','strategy','sentiment','judge'],[
    ['최종 보고','확정된 판정을 그대로 인용하고 근거와 반대 의견을 요약. 판정을 변경하지 말 것']])
];

export const teams = Object.entries(models).map(([name,model])=>({
  name,...model,roles:stages.filter(item=>item.name===name).flatMap(item=>item.roles)
}));
